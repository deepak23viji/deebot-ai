import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {
  StoredBotSnapshot,
  StoredChatMessage,
  deleteStoredBot as deleteLocalBot,
  getStoredBot as getLocalBot,
  saveStoredBot as saveLocalBot,
} from './localDb.ts';

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
  apiKey?: string;
}

interface ServiceAccountCreds {
  project_id?: string;
  client_email: string;
  private_key: string;
  token_uri?: string;
}

export interface VerifiedUser {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
}

export interface CloudPublishedBot extends StoredBotSnapshot {
  ownerId: string;
}

export interface CloudStorageStatus {
  mode: 'firestore' | 'local-fallback';
  projectId: string;
  databaseId: string;
  configured: boolean;
  reason?: string;
}

function readAppletConfig(): FirebaseAppletConfig {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      return JSON.parse(fs.readFileSync(cfgPath, 'utf-8')) as FirebaseAppletConfig;
    }
  } catch (err) {
    console.warn('[cloudDb] Could not read firebase-applet-config.json:', err);
  }
  return {};
}

const appletConfig = readAppletConfig();

function loadServiceAccount(): ServiceAccountCreds | null {
  const inline = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (inline) {
    try {
      const decoded = inline.startsWith('{')
        ? inline
        : Buffer.from(inline, 'base64').toString('utf-8');
      const parsed = JSON.parse(decoded) as ServiceAccountCreds;
      if (parsed.client_email && parsed.private_key) {
        return {
          ...parsed,
          private_key: parsed.private_key.replace(/\\n/g, '\n'),
        };
      }
    } catch (err) {
      console.error('[cloudDb] Invalid FIREBASE_SERVICE_ACCOUNT_JSON:', err);
    }
  }

  const credPath = process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim();
  if (credPath && fs.existsSync(credPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(credPath, 'utf-8')) as ServiceAccountCreds;
      if (parsed.client_email && parsed.private_key) {
        return {
          ...parsed,
          private_key: parsed.private_key.replace(/\\n/g, '\n'),
        };
      }
    } catch (err) {
      console.error('[cloudDb] Failed reading GOOGLE_APPLICATION_CREDENTIALS:', err);
    }
  }

  return null;
}

const serviceAccount = loadServiceAccount();
const PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID?.trim() ||
  process.env.GOOGLE_CLOUD_PROJECT?.trim() ||
  serviceAccount?.project_id ||
  appletConfig.projectId ||
  '';
const DATABASE_ID =
  process.env.FIRESTORE_DATABASE_ID?.trim() ||
  appletConfig.firestoreDatabaseId ||
  '(default)';

const FIRESTORE_BASE = PROJECT_ID
  ? `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(PROJECT_ID)}/databases/${encodeURIComponent(DATABASE_ID)}/documents`
  : '';

const IS_PROD = process.env.NODE_ENV === 'production';
const ALLOW_LOCAL_FALLBACK = process.env.ALLOW_LOCAL_FALLBACK === 'true';

// --- OAuth2 Access Token Cache (Service Account JWT or GCP Metadata Server ADC) ---
let cachedAccessToken: { token: string; expiresAt: number } | null = null;
let metadataUnavailableUntil = 0;
let lastStorageReason = serviceAccount
  ? ''
  : 'Using local fallback until Google Cloud ADC or FIREBASE_SERVICE_ACCOUNT_JSON is available.';

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function fetchServiceAccountToken(sa: ServiceAccountCreds): Promise<string | null> {
  const tokenUri = sa.token_uri || 'https://oauth2.googleapis.com/token';
  const nowSec = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/datastore',
      aud: tokenUri,
      iat: nowSec,
      exp: nowSec + 3600,
    })
  );
  const unsigned = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  const signature = base64UrlEncode(signer.sign(sa.private_key));
  const assertion = `${unsigned}.${signature}`;

  const body = new URLSearchParams({
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    assertion,
  });

  const res = await fetch(tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
    signal: AbortSignal.timeout(5000),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Token exchange failed (${res.status}): ${errText.slice(0, 180)}`);
  }

  const data = (await res.json()) as { access_token?: string; expires_in?: number };
  if (!data.access_token) return null;
  const ttlMs = Math.max(60, (data.expires_in || 3600) - 120) * 1000;
  cachedAccessToken = { token: data.access_token, expiresAt: Date.now() + ttlMs };
  lastStorageReason = '';
  return data.access_token;
}

async function fetchMetadataToken(): Promise<string | null> {
  if (Date.now() < metadataUnavailableUntil) return null;
  try {
    const res = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token',
      {
        headers: { 'Metadata-Flavor': 'Google' },
        signal: AbortSignal.timeout(1200),
      }
    );
    if (!res.ok) {
      metadataUnavailableUntil = Date.now() + 60_000;
      return null;
    }
    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) {
      metadataUnavailableUntil = Date.now() + 60_000;
      return null;
    }
    const ttlMs = Math.max(60, (data.expires_in || 1800) - 120) * 1000;
    cachedAccessToken = { token: data.access_token, expiresAt: Date.now() + ttlMs };
    lastStorageReason = '';
    return data.access_token;
  } catch {
    metadataUnavailableUntil = Date.now() + 60_000;
    return null;
  }
}

async function getAccessToken(): Promise<string | null> {
  if (!FIRESTORE_BASE) {
    lastStorageReason = 'FIREBASE_PROJECT_ID is not configured.';
    return null;
  }
  if (cachedAccessToken && Date.now() < cachedAccessToken.expiresAt) {
    return cachedAccessToken.token;
  }
  if (serviceAccount) {
    try {
      return await fetchServiceAccountToken(serviceAccount);
    } catch (err) {
      lastStorageReason = err instanceof Error ? err.message : 'Service account auth failed.';
      console.error('[cloudDb]', lastStorageReason);
      return null;
    }
  }
  // Automatically supports Google Cloud Run / Firebase App Hosting / GKE ADC
  const adcToken = await fetchMetadataToken();
  if (adcToken) return adcToken;
  return null;
}

export async function getCloudStorageStatus(): Promise<CloudStorageStatus> {
  const token = await getAccessToken();
  if (token && FIRESTORE_BASE) {
    return {
      mode: 'firestore',
      projectId: PROJECT_ID,
      databaseId: DATABASE_ID,
      configured: true,
    };
  }
  return {
    mode: 'local-fallback',
    projectId: PROJECT_ID,
    databaseId: DATABASE_ID,
    configured: false,
    reason: lastStorageReason || 'Firestore credentials unavailable.',
  };
}

// --- Firestore REST Value Serialization ---
type FsValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { timestampValue: string }
  | { arrayValue: { values?: FsValue[] } }
  | { mapValue: { fields?: Record<string, FsValue> } };

function encodeValue(val: unknown): FsValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (val instanceof Date) return { timestampValue: val.toISOString() };
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => encodeValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FsValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) fields[k] = encodeValue(v);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function decodeValue(val: FsValue | undefined): unknown {
  if (!val) return undefined;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return val.doubleValue;
  if ('stringValue' in val) return val.stringValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) return (val.arrayValue.values || []).map((v) => decodeValue(v));
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields || {})) {
      out[k] = decodeValue(v);
    }
    return out;
  }
  return undefined;
}

function decodeDocument(docJson: { fields?: Record<string, FsValue> }): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(docJson.fields || {})) {
    out[k] = decodeValue(v);
  }
  return out;
}

function encodeFields(obj: Record<string, unknown>): Record<string, FsValue> {
  const fields: Record<string, FsValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) fields[k] = encodeValue(v);
  }
  return fields;
}

function encodeDocPath(docPath: string): string {
  return docPath
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

async function fsGet(docPath: string): Promise<Record<string, unknown> | null> {
  const token = await getAccessToken();
  if (!token) return null;
  const res = await fetch(`${FIRESTORE_BASE}/${encodeDocPath(docPath)}`, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(5000),
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Firestore GET ${docPath} failed (${res.status}): ${text.slice(0, 180)}`);
  }
  const json = (await res.json()) as { fields?: Record<string, FsValue> };
  return decodeDocument(json);
}

async function fsSet(docPath: string, data: Record<string, unknown>): Promise<void> {
  const token = await getAccessToken();
  if (!token) throw new Error('Firestore credentials unavailable.');
  const res = await fetch(`${FIRESTORE_BASE}/${encodeDocPath(docPath)}`, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ fields: encodeFields(data) }),
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Firestore SET ${docPath} failed (${res.status}): ${text.slice(0, 180)}`);
  }
}

async function fsDelete(docPath: string): Promise<void> {
  const token = await getAccessToken();
  if (!token) throw new Error('Firestore credentials unavailable.');
  const res = await fetch(`${FIRESTORE_BASE}/${encodeDocPath(docPath)}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(5000),
  });
  if (res.status === 404) return;
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Firestore DELETE ${docPath} failed (${res.status}): ${text.slice(0, 180)}`);
  }
}

// --- Short TTL cache for high-traffic widget reads ---
const botCache = new Map<string, { value: CloudPublishedBot | null; expiresAt: number }>();
const BOT_CACHE_TTL_MS = 30_000;

function toPublishedBot(raw: Record<string, unknown>, fallbackBotId: string): CloudPublishedBot {
  return {
    botId: String(raw.botId || fallbackBotId),
    ownerId: String(raw.ownerId || 'local-preview'),
    name: String(raw.name || 'Support Assistant'),
    brandName: String(raw.brandName || 'Customer Support'),
    domain: String(raw.domain || 'yourwebsite.com'),
    industry: String(raw.industry || 'custom'),
    greeting: String(raw.greeting || 'Hi! How can I help you today?'),
    systemPrompt: String(raw.systemPrompt || ''),
    primaryColor: /^#[0-9a-fA-F]{6}$/.test(String(raw.primaryColor))
      ? String(raw.primaryColor)
      : '#2563EB',
    themeMode: raw.themeMode === 'light' ? 'light' : 'dark',
    position: raw.position === 'bottom-left' ? 'bottom-left' : 'bottom-right',
    launcherLabel: String(raw.launcherLabel || 'Support'),
    escalationEmail: String(raw.escalationEmail || 'support@yourwebsite.com'),
    collectVisitorInfo: false,
    showQuickReplies: raw.showQuickReplies !== false,
    enableHandoff: raw.enableHandoff !== false,
    quickReplies: Array.isArray(raw.quickReplies)
      ? raw.quickReplies.map((q) => String(q).slice(0, 48)).filter(Boolean).slice(0, 6)
      : [],
    knowledge: Array.isArray(raw.knowledge)
      ? raw.knowledge
          .slice(0, 24)
          .map((k) => {
            const entry = (k || {}) as Record<string, unknown>;
            return {
              title: String(entry.title || '').slice(0, 120),
              category: String(entry.category || 'General').slice(0, 40),
              content: String(entry.content || '').slice(0, 1200),
            };
          })
          .filter((k) => k.title && k.content)
      : [],
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
  };
}

export async function getPublishedBot(botId: string): Promise<CloudPublishedBot | null> {
  const cached = botCache.get(botId);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.value;
  }

  const token = await getAccessToken();
  if (token) {
    try {
      const doc = await fsGet(`published_widgets/${botId}`);
      const result = doc ? toPublishedBot(doc, botId) : null;
      botCache.set(botId, { value: result, expiresAt: Date.now() + BOT_CACHE_TTL_MS });
      return result;
    } catch (err) {
      console.error('[cloudDb] Failed reading published bot from Firestore:', err);
    }
  }

  if (!IS_PROD || ALLOW_LOCAL_FALLBACK) {
    const local = getLocalBot(botId);
    if (local) {
      return { ...local, ownerId: 'local-preview' };
    }
  }
  return null;
}

export async function savePublishedBot(
  snapshot: CloudPublishedBot
): Promise<{ storageMode: 'firestore' | 'local-fallback'; cloudSynced: boolean }> {
  const token = await getAccessToken();
  if (token) {
    await fsSet(`published_widgets/${snapshot.botId}`, {
      botId: snapshot.botId,
      ownerId: snapshot.ownerId,
      name: snapshot.name,
      brandName: snapshot.brandName,
      domain: snapshot.domain,
      industry: snapshot.industry,
      greeting: snapshot.greeting,
      systemPrompt: snapshot.systemPrompt,
      primaryColor: snapshot.primaryColor,
      themeMode: snapshot.themeMode,
      position: snapshot.position,
      launcherLabel: snapshot.launcherLabel,
      escalationEmail: snapshot.escalationEmail,
      showQuickReplies: snapshot.showQuickReplies,
      enableHandoff: snapshot.enableHandoff,
      quickReplies: snapshot.quickReplies,
      knowledge: snapshot.knowledge,
      updatedAt: new Date(snapshot.updatedAt),
    });
    botCache.set(snapshot.botId, { value: snapshot, expiresAt: Date.now() + BOT_CACHE_TTL_MS });
    return { storageMode: 'firestore', cloudSynced: true };
  }

  if (!IS_PROD || ALLOW_LOCAL_FALLBACK) {
    saveLocalBot(snapshot);
    botCache.set(snapshot.botId, { value: snapshot, expiresAt: Date.now() + BOT_CACHE_TTL_MS });
    return { storageMode: 'local-fallback', cloudSynced: false };
  }

  throw new Error(
    'Cloud Firestore credentials are not configured on the server. Set FIREBASE_SERVICE_ACCOUNT_JSON or run on Google Cloud Run with ADC.'
  );
}

export async function deletePublishedBot(
  botId: string
): Promise<{ storageMode: 'firestore' | 'local-fallback' }> {
  botCache.delete(botId);
  const token = await getAccessToken();
  if (token) {
    await fsDelete(`published_widgets/${botId}`);
    return { storageMode: 'firestore' };
  }
  if (!IS_PROD || ALLOW_LOCAL_FALLBACK) {
    deleteLocalBot(botId);
    return { storageMode: 'local-fallback' };
  }
  throw new Error('Cloud Firestore credentials are not configured on the server.');
}

// --- Non-blocking cloud conversation logging for live embedded widgets ---
export async function logEmbeddedWidgetTurn(params: {
  bot: CloudPublishedBot;
  conversationId: string;
  userMessage: string;
  assistantReply: string;
  shouldEscalate: boolean;
  deviceType: 'desktop' | 'android';
  visitorName?: string;
}): Promise<void> {
  if (!params.bot.ownerId || params.bot.ownerId === 'local-preview') return;
  const token = await getAccessToken();
  if (!token) return;

  const convPath = `chatbots/${params.bot.botId}/conversations/${params.conversationId}`;
  const now = new Date();
  const existing = await fsGet(convPath).catch(() => null);
  const prevCount = typeof existing?.messageCount === 'number' ? existing.messageCount : 0;

  const msgBase: Omit<StoredChatMessage, 'id' | 'role' | 'content'> = {
    shouldEscalate: false,
    createdAt: now.toISOString(),
  };

  await fsSet(convPath, {
    ownerId: params.bot.ownerId,
    botId: params.bot.botId,
    visitorName:
      (typeof existing?.visitorName === 'string' && existing.visitorName) ||
      params.visitorName ||
      'Website Visitor',
    channel: 'embedded-widget',
    deviceType: params.deviceType,
    status: params.shouldEscalate ? 'escalated' : 'open',
    lastMessagePreview: params.assistantReply.slice(0, 240),
    messageCount: Math.min(5000, prevCount + 2),
    escalated: Boolean(existing?.escalated) || params.shouldEscalate,
    createdAt:
      typeof existing?.createdAt === 'string' ? new Date(existing.createdAt) : now,
    updatedAt: now,
  });

  const ts = now.getTime().toString(36);
  await fsSet(`${convPath}/messages/wu-${ts}`, {
    ownerId: params.bot.ownerId,
    role: 'user',
    content: params.userMessage.slice(0, 2400),
    shouldEscalate: msgBase.shouldEscalate,
    createdAt: now,
  });

  await fsSet(`${convPath}/messages/wa-${ts}`, {
    ownerId: params.bot.ownerId,
    role: 'assistant',
    content: params.assistantReply.slice(0, 2400),
    shouldEscalate: params.shouldEscalate,
    createdAt: new Date(now.getTime() + 1),
  });
}

// --- Firebase ID Token Verification (zero external dependencies) ---
const CERT_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';
let certCache: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getGooglePublicCerts(): Promise<Record<string, string>> {
  if (certCache && Date.now() < certCache.expiresAt) {
    return certCache.certs;
  }
  const res = await fetch(CERT_URL, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) {
    throw new Error(`Unable to fetch Firebase auth certificates (${res.status})`);
  }
  const cc = res.headers.get('cache-control') || '';
  const maxAgeMatch = cc.match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.min(Number(maxAgeMatch[1]), 86400) : 3600;
  const certs = (await res.json()) as Record<string, string>;
  certCache = { certs, expiresAt: Date.now() + maxAgeSec * 1000 };
  return certs;
}

function base64UrlDecode(str: string): Buffer {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

export async function verifyFirebaseIdToken(
  authHeader: string | undefined
): Promise<VerifiedUser | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  if (!PROJECT_ID) return null;

  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;

  try {
    const header = JSON.parse(base64UrlDecode(parts[0]).toString('utf-8')) as {
      alg?: string;
      kid?: string;
    };
    const payload = JSON.parse(base64UrlDecode(parts[1]).toString('utf-8')) as {
      aud?: string;
      iss?: string;
      sub?: string;
      exp?: number;
      iat?: number;
      email?: string;
      email_verified?: boolean;
      name?: string;
    };

    if (header.alg !== 'RS256' || !header.kid) return null;
    if (payload.aud !== PROJECT_ID) return null;
    if (payload.iss !== `https://securetoken.google.com/${PROJECT_ID}`) return null;
    if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) return null;

    const nowSec = Math.floor(Date.now() / 1000);
    if (!payload.exp || payload.exp <= nowSec) return null;
    if (!payload.iat || payload.iat > nowSec + 300) return null;

    const certs = await getGooglePublicCerts();
    const cert = certs[header.kid];
    if (!cert) return null;

    const verifier = crypto.createVerify('RSA-SHA256');
    verifier.update(`${parts[0]}.${parts[1]}`);
    const valid = verifier.verify(cert, base64UrlDecode(parts[2]));
    if (!valid) return null;

    return {
      uid: payload.sub,
      email: typeof payload.email === 'string' ? payload.email : '',
      emailVerified: Boolean(payload.email_verified),
      name: typeof payload.name === 'string' ? payload.name : '',
    };
  } catch (err) {
    console.warn('[cloudDb] ID token verification failed:', err);
    return null;
  }
}
