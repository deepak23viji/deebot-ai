import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import {
  CloudPublishedBot,
  deletePublishedBot,
  getCloudStorageStatus,
  getPublishedBot,
  logEmbeddedWidgetTurn,
  savePublishedBot,
  verifyFirebaseIdToken,
} from './server/cloudDb.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const ALLOW_UNAUTH_PUBLISH = process.env.ALLOW_UNAUTH_PUBLISH === 'true';
const PRIMARY_MODEL = process.env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash';
const FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL?.trim() || 'gemini-2.5-flash-lite';
const STARTED_AT = Date.now();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  next();
});
app.use(express.json({ limit: '10mb' }));

// Shared server-side Gemini client
const getGeminiClient = () => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
};

// Bounded sliding-window rate limiter per IP
const rateBuckets = new Map<string, number[]>();
const RATE_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 45;

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const key = ip || 'unknown';
  const prev = rateBuckets.get(key) || [];
  const active = prev.filter((ts) => now - ts < RATE_WINDOW_MS);
  if (active.length >= RATE_LIMIT_MAX) {
    rateBuckets.set(key, active);
    return true;
  }
  active.push(now);
  rateBuckets.set(key, active);
  if (rateBuckets.size > 5000) {
    for (const [k, list] of rateBuckets.entries()) {
      const pruned = list.filter((ts) => now - ts < RATE_WINDOW_MS);
      if (pruned.length === 0) rateBuckets.delete(k);
      else rateBuckets.set(k, pruned);
    }
  }
  return false;
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function sanitizeText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, maxLen);
}

function sanitizeColor(val: unknown): string {
  if (typeof val === 'string' && HEX_COLOR_RE.test(val.trim())) {
    return val.trim();
  }
  return '#2563EB';
}

function getOrigin(req: express.Request): string {
  const configured = process.env.APP_URL;
  const forwardedHost = req.headers['x-forwarded-host'];
  const host = (Array.isArray(forwardedHost) ? forwardedHost[0] : forwardedHost) || req.headers.host;
  const forwardedProto = req.headers['x-forwarded-proto'];
  const proto =
    (Array.isArray(forwardedProto) ? forwardedProto[0] : forwardedProto)?.split(',')[0]?.trim() ||
    (host && host.includes('localhost') ? 'http' : 'https');

  if (host) return `${proto}://${host}`;
  if (configured && /^https?:\/\//i.test(configured)) return configured.replace(/\/+$/, '');
  return `http://localhost:${PORT}`;
}

interface ChatTurnInput {
  role: 'user' | 'assistant';
  content: string;
}

interface IncomingAttachment {
  name?: string;
  mimeType?: string;
  data?: string;
}

function buildInputTranscript(history: ChatTurnInput[]): string {
  const trimmed = history
    .slice(-18)
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: sanitizeText(m.content, 4000) }))
    .filter((m) => m.content.length > 0);

  if (trimmed.length === 0) return '';
  if (trimmed.length === 1) return trimmed[0].content;

  const prior = trimmed.slice(0, -1);
  const latest = trimmed[trimmed.length - 1];
  const priorText = prior
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
    .join('\n\n');

  return `Previous conversation:\n${priorText}\n\nLatest user message:\n${latest.content}`;
}

function buildAssistantSystemPrompt(deviceType?: string): string {
  const deviceHint =
    deviceType === 'android' || deviceType === 'mobile'
      ? 'The user is on a mobile screen; keep paragraphs crisp and easy to scan.'
      : 'The user is on a desktop screen; provide thorough, clearly structured responses.';

  return [
    'You are Deebot AI, a capable, fast, general-purpose AI assistant similar to ChatGPT and Gemini.',
    deviceHint,
    'Answer every type of question directly, accurately, and practically:',
    '- General knowledge, science, history, math, logic, and daily life advice.',
    '- Software engineering and coding in any language (provide complete, clean, working fenced code blocks with the language tag).',
    '- Writing, editing, summarizing, translating, emails, resumes, essays, and business plans.',
    '- Creative media help: detailed video scripts, storyboards, shot lists, image generation prompts, and clean SVG diagrams when requested.',
    '- Image and document analysis whenever the user attaches a photo, screenshot, PDF, or file.',
    'Style:',
    '- Start directly with the answer; no unnecessary filler.',
    '- Use clear Markdown headings, bullet lists, numbered steps, and tables when helpful.',
    '- If the user specifically asks you to generate/render a new raster photo or MP4 video file, give them a detailed creative prompt or script immediately and mention honestly that direct photo/video file generation requires enabling a billing-enabled media model.',
  ].join('\n');
}

function buildSupportSystemPrompt(params: {
  name: string;
  brandName: string;
  industry: string;
  systemPrompt: string;
  escalationEmail: string;
  deviceType?: string;
  visitorPage?: string;
  knowledge: Array<{ title: string; category: string; content: string }>;
}): string {
  const kbBlock =
    params.knowledge.length > 0
      ? params.knowledge
          .slice(0, 24)
          .map(
            (entry, i) =>
              `[${i + 1}] ${sanitizeText(entry.category, 40)} — ${sanitizeText(entry.title, 120)}\n${sanitizeText(entry.content, 1200)}`
          )
          .join('\n\n')
      : 'No FAQ entries added yet.';

  return [
    `You are "${sanitizeText(params.name, 80) || 'Support Assistant'}", the customer support AI for "${sanitizeText(params.brandName, 100) || 'our website'}" (${sanitizeText(params.industry, 60) || 'general'}).`,
    params.systemPrompt ? `Business rules: ${sanitizeText(params.systemPrompt, 1500)}` : '',
    `Support email for human help: ${sanitizeText(params.escalationEmail, 120) || 'support@yourwebsite.com'}.`,
    params.deviceType === 'android' || params.deviceType === 'mobile'
      ? 'Keep replies concise for mobile screens.'
      : 'Keep replies clear and helpful.',
    params.visitorPage ? `Current page: ${sanitizeText(params.visitorPage, 160)}.` : '',
    'Rules:',
    '1. Ground factual policies, prices, hours, shipping, and refunds in the Knowledge Base below.',
    '2. If the customer asks for private order/account lookup or info missing from the Knowledge Base, be honest and set shouldEscalate to true.',
    '3. Never invent fake tracking numbers, order statuses, or promo codes.',
    '4. Provide 2 to 3 short follow-up quickReplies (under 36 characters each).',
    '',
    'Knowledge Base:',
    kbBlock,
  ]
    .filter(Boolean)
    .join('\n');
}

const SUPPORT_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string' },
    shouldEscalate: { type: 'boolean' },
    escalationReason: { type: 'string' },
    quickReplies: { type: 'array', items: { type: 'string' } },
  },
  required: ['reply', 'shouldEscalate', 'escalationReason', 'quickReplies'],
};

function isRetryableModelOrServerError(err: unknown): boolean {
  const msg = String((err as { message?: string })?.message || '').toLowerCase();
  const status = (err as { status?: number; statusCode?: number })?.status || (err as { statusCode?: number })?.statusCode;
  return (
    status === 429 ||
    status === 503 ||
    status === 500 ||
    status === 404 ||
    msg.includes('429') ||
    msg.includes('404') ||
    msg.includes('not found') ||
    msg.includes('rate limit') ||
    msg.includes('quota') ||
    msg.includes('temporarily') ||
    msg.includes('overloaded')
  );
}

const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const ALLOWED_DOC_MIMES = new Set(['application/pdf', 'text/plain', 'text/csv', 'text/markdown']);

function buildMultimodalInput(
  transcript: string,
  rawAttachments: unknown
): string | Array<Record<string, string>> {
  if (!Array.isArray(rawAttachments) || rawAttachments.length === 0) {
    return transcript;
  }

  const blocks: Array<Record<string, string>> = [];
  for (const raw of rawAttachments.slice(0, 4)) {
    const att = raw as IncomingAttachment;
    const mime = typeof att?.mimeType === 'string' ? att.mimeType.trim().toLowerCase() : '';
    const data = typeof att?.data === 'string' ? att.data.trim() : '';
    if (!data || data.length > 6_500_000) continue;

    if (ALLOWED_IMAGE_MIMES.has(mime)) {
      blocks.push({ type: 'image', mime_type: mime, data });
    } else if (ALLOWED_DOC_MIMES.has(mime)) {
      blocks.push({ type: 'document', mime_type: mime, data });
    }
  }

  if (blocks.length === 0) return transcript;
  blocks.push({ type: 'text', text: transcript || 'Please analyze the attached file(s).' });
  return blocks;
}

// Health check (safe for Cloud Run / load balancer readiness probes)
app.get('/api/health', async (_req, res) => {
  const storage = await getCloudStorageStatus();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    status: 'ok',
    service: 'Deebot AI',
    model: PRIMARY_MODEL,
    aiConfigured: Boolean(getGeminiClient()),
    storageMode: storage.mode,
    projectId: storage.projectId,
    databaseId: storage.databaseId,
    cloudStorageReady: storage.configured,
    authRequiredForPublish: IS_PROD && !ALLOW_UNAUTH_PUBLISH,
    uptimeSeconds: Math.floor((Date.now() - STARTED_AT) / 1000),
  });
});

// Fast SSE Streaming endpoint for AI Chat (supports text, code, images, PDFs, Web Search)
app.post('/api/chat/stream', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (isRateLimited(req.ip || 'stream')) {
    res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: 'AI key is not configured. Check Settings > Secrets.',
    });
    return;
  }

  const body = req.body || {};
  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (messages.length === 0) {
    res.status(400).json({ error: 'Please enter a message.' });
    return;
  }

  const cleanedHistory: ChatTurnInput[] = messages.map((m: Record<string, unknown>) => ({
    role: m?.role === 'assistant' ? 'assistant' : 'user',
    content: sanitizeText(m?.content, 4000),
  }));

  const transcript = buildInputTranscript(cleanedHistory);
  const inputPayload = buildMultimodalInput(transcript, body.attachments);
  if (typeof inputPayload === 'string' && !inputPayload) {
    res.status(400).json({ error: 'Message content is required.' });
    return;
  }

  const systemInstruction = buildAssistantSystemPrompt(sanitizeText(body.deviceType, 20));
  const thinkingLevel = body.speed === 'smart' ? 'low' : 'minimal';
  const useWebSearch = Boolean(body.useWebSearch);

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  let clientClosed = false;
  res.on('close', () => {
    if (!res.writableEnded) clientClosed = true;
  });

  const sendEvent = (event: string, data: unknown) => {
    if (clientClosed) return;
    res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const tryStream = async (model: string, enableSearch: boolean) => {
    const stream = await ai.interactions.create(
      {
        model,
        input: inputPayload as Parameters<typeof ai.interactions.create>[0]['input'],
        system_instruction: systemInstruction,
        generation_config: { thinking_level: thinkingLevel },
        stream: true,
        store: false,
        ...(enableSearch ? { tools: [{ type: 'google_search' as const }] } : {}),
      },
      { maxRetries: 0 }
    );

    const sourcesByUrl = new Map<string, { url: string; title?: string }>();
    let emittedAny = false;

    for await (const event of stream) {
      if (clientClosed) break;
      if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
        emittedAny = true;
        sendEvent('token', { text: event.delta.text });
      } else if (event.event_type === 'interaction.completed' && event.interaction?.steps) {
        for (const step of event.interaction.steps) {
          if (step.type === 'model_output') {
            for (const block of step.content ?? []) {
              if (block.type === 'text') {
                for (const ann of block.annotations ?? []) {
                  if (ann.type === 'url_citation' && ann.url) {
                    sourcesByUrl.set(ann.url, { url: ann.url, title: ann.title });
                  }
                }
              }
            }
          }
        }
      }
    }

    return { emittedAny, sources: Array.from(sourcesByUrl.values()).slice(0, 6) };
  };

  try {
    let result: { emittedAny: boolean; sources: Array<{ url: string; title?: string }> };
    let searchFallbackNotice: string | undefined;

    try {
      result = await tryStream(PRIMARY_MODEL, useWebSearch);
    } catch (firstErr) {
      if (useWebSearch && isRetryableModelOrServerError(firstErr) && !clientClosed) {
        // Web Search grounding may be quota-limited; retry cleanly on PRIMARY_MODEL without search
        try {
          result = await tryStream(PRIMARY_MODEL, false);
          searchFallbackNotice = 'Live Web Search is unavailable on this tier; answered directly.';
        } catch (secondErr) {
          if (isRetryableModelOrServerError(secondErr) && !clientClosed) {
            result = await tryStream(FALLBACK_MODEL, false);
          } else {
            throw secondErr;
          }
        }
      } else if (isRetryableModelOrServerError(firstErr) && !clientClosed) {
        result = await tryStream(FALLBACK_MODEL, false);
      } else {
        throw firstErr;
      }
    }

    sendEvent('done', {
      sources: result.sources,
      ...(searchFallbackNotice ? { notice: searchFallbackNotice } : {}),
    });
    res.end();
  } catch (err: unknown) {
    const error = err as { message?: string };
    console.error('[api/chat/stream error]', error.message);
    sendEvent('error', {
      error: error.message || 'Unable to generate a response right now. Please try again.',
    });
    res.end();
  }
});

// Support bot structured chat endpoint (with automatic fallback model)
async function runSupportCompletion(params: {
  bot: {
    name: string;
    brandName: string;
    industry: string;
    systemPrompt: string;
    escalationEmail: string;
  };
  knowledge: Array<{ title: string; category: string; content: string }>;
  messages: ChatTurnInput[];
  deviceType?: string;
  visitorPage?: string;
}) {
  const ai = getGeminiClient();
  if (!ai) {
    throw Object.assign(new Error('AI key is not configured. Check Settings > Secrets.'), {
      statusCode: 503,
    });
  }

  const systemInstruction = buildSupportSystemPrompt({
    ...params.bot,
    knowledge: params.knowledge,
    deviceType: params.deviceType,
    visitorPage: params.visitorPage,
  });

  const inputPrompt = buildInputTranscript(params.messages);
  if (!inputPrompt) {
    throw Object.assign(new Error('Message content is required.'), { statusCode: 400 });
  }

  const callModel = (model: string) =>
    ai.interactions.create(
      {
        model,
        input: inputPrompt,
        system_instruction: systemInstruction,
        generation_config: { thinking_level: 'minimal' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: SUPPORT_RESPONSE_SCHEMA,
        },
      },
      { maxRetries: 0 }
    );

  let interaction;
  try {
    interaction = await callModel(PRIMARY_MODEL);
  } catch (firstErr) {
    if (isRetryableModelOrServerError(firstErr)) {
      interaction = await callModel(FALLBACK_MODEL);
    } else {
      throw firstErr;
    }
  }

  const raw = interaction.output_text?.trim() || '{}';
  let parsed: {
    reply?: string;
    shouldEscalate?: boolean;
    escalationReason?: string;
    quickReplies?: string[];
  };

  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = {
      reply: raw || 'I am sorry, please try again.',
      shouldEscalate: false,
      escalationReason: '',
      quickReplies: [],
    };
  }

  return {
    reply: sanitizeText(parsed.reply, 2400) || 'How else can I help you today?',
    shouldEscalate: Boolean(parsed.shouldEscalate),
    escalationReason: sanitizeText(parsed.escalationReason, 220),
    quickReplies: Array.isArray(parsed.quickReplies)
      ? parsed.quickReplies.map((q) => sanitizeText(q, 48)).filter(Boolean).slice(0, 3)
      : [],
  };
}

app.post('/api/chat', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    if (isRateLimited(req.ip || 'studio')) {
      res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
      return;
    }

    const body = req.body || {};
    const bot = body.bot || {};
    const messages = Array.isArray(body.messages) ? body.messages : [];
    const knowledge = Array.isArray(body.knowledge) ? body.knowledge : [];

    if (messages.length === 0) {
      res.status(400).json({ error: 'Please include at least one message.' });
      return;
    }

    const result = await runSupportCompletion({
      bot: {
        name: sanitizeText(bot.name, 80) || 'Support Assistant',
        brandName: sanitizeText(bot.brandName, 100) || 'Your Business',
        industry: sanitizeText(bot.industry, 60) || 'custom',
        systemPrompt: sanitizeText(bot.systemPrompt, 1500),
        escalationEmail: sanitizeText(bot.escalationEmail, 120) || 'support@yourwebsite.com',
      },
      knowledge: knowledge.slice(0, 30).map((k: Record<string, unknown>) => ({
        title: sanitizeText(k?.title, 120),
        category: sanitizeText(k?.category, 40) || 'General',
        content: sanitizeText(k?.content, 1200),
      })),
      messages: messages.map((m: Record<string, unknown>) => ({
        role: m?.role === 'assistant' ? 'assistant' : 'user',
        content: sanitizeText(m?.content, 2000),
      })),
      deviceType: sanitizeText(body.deviceType, 20),
      visitorPage: sanitizeText(body.visitorPage, 160),
    });

    res.json(result);
  } catch (err: unknown) {
    const error = err as { statusCode?: number; status?: number; message?: string };
    const status = error.statusCode || error.status || 500;
    console.error('[api/chat error]', error.message);
    res.status(status >= 400 && status < 600 ? status : 500).json({
      error: error.message || 'Unable to generate reply.',
    });
  }
});

// Persist published bot configs in Cloud Firestore so external widgets work across restarts & instances
app.post('/api/widget/publish', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const body = req.body || {};
  const botId = sanitizeText(body.botId, 128);
  if (!SAFE_ID_RE.test(botId)) {
    res.status(400).json({ error: 'Valid botId is required.' });
    return;
  }

  const verifiedUser = await verifyFirebaseIdToken(req.headers.authorization);
  if (IS_PROD && !ALLOW_UNAUTH_PUBLISH && !verifiedUser) {
    res.status(401).json({
      error: 'Please sign in with Google to publish your bot to the cloud.',
    });
    return;
  }

  try {
    const existing = await getPublishedBot(botId);
    if (existing && existing.ownerId && existing.ownerId !== 'local-preview') {
      if (!verifiedUser || verifiedUser.uid !== existing.ownerId) {
        res.status(403).json({ error: 'You do not have permission to modify this bot.' });
        return;
      }
    }

    const snapshot: CloudPublishedBot = {
      botId,
      ownerId: verifiedUser?.uid || 'local-preview',
      name: sanitizeText(body.name, 80) || 'Support Assistant',
      brandName: sanitizeText(body.brandName, 100) || 'Customer Support',
      domain: sanitizeText(body.domain, 120) || 'yourwebsite.com',
      industry: sanitizeText(body.industry, 60) || 'general',
      greeting: sanitizeText(body.greeting, 400) || 'Hi! How can I help you today?',
      systemPrompt: sanitizeText(body.systemPrompt, 1500),
      primaryColor: sanitizeColor(body.primaryColor),
      themeMode: body.themeMode === 'light' ? 'light' : 'dark',
      position: body.position === 'bottom-left' ? 'bottom-left' : 'bottom-right',
      launcherLabel: sanitizeText(body.launcherLabel, 32) || 'Support',
      escalationEmail: sanitizeText(body.escalationEmail, 120) || 'support@yourwebsite.com',
      collectVisitorInfo: false,
      showQuickReplies: body.showQuickReplies !== false,
      enableHandoff: body.enableHandoff !== false,
      quickReplies: Array.isArray(body.quickReplies)
        ? body.quickReplies.map((q: unknown) => sanitizeText(q, 48)).filter(Boolean).slice(0, 6)
        : [],
      knowledge: Array.isArray(body.knowledge)
        ? body.knowledge.slice(0, 24).map((k: Record<string, unknown>) => ({
            title: sanitizeText(k?.title, 120),
            category: sanitizeText(k?.category, 40) || 'General',
            content: sanitizeText(k?.content, 1200),
          }))
        : [],
      updatedAt: new Date().toISOString(),
    };

    const saved = await savePublishedBot(snapshot);
    res.json({
      ok: true,
      botId,
      storageMode: saved.storageMode,
      cloudSynced: saved.cloudSynced,
      embedUrl: `${getOrigin(req)}/api/embed.js`,
    });
  } catch (err: unknown) {
    console.error('[api/widget/publish error]', err);
    res.status(503).json({
      error: err instanceof Error ? err.message : 'Unable to save bot to cloud storage.',
    });
  }
});

app.delete('/api/widget/:botId', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const botId = sanitizeText(req.params.botId, 128);
  if (!SAFE_ID_RE.test(botId)) {
    res.status(400).json({ error: 'Invalid bot ID.' });
    return;
  }

  const verifiedUser = await verifyFirebaseIdToken(req.headers.authorization);
  if (IS_PROD && !ALLOW_UNAUTH_PUBLISH && !verifiedUser) {
    res.status(401).json({ error: 'Sign in required to delete published bots.' });
    return;
  }

  try {
    const existing = await getPublishedBot(botId);
    if (existing && existing.ownerId && existing.ownerId !== 'local-preview') {
      if (!verifiedUser || verifiedUser.uid !== existing.ownerId) {
        res.status(403).json({ error: 'You do not have permission to delete this bot.' });
        return;
      }
    }
    const deleted = await deletePublishedBot(botId);
    res.json({ ok: true, storageMode: deleted.storageMode });
  } catch (err: unknown) {
    console.error('[api/widget delete error]', err);
    res.status(503).json({ error: 'Unable to delete published bot.' });
  }
});

// Public widget CORS middleware strictly scoped to widget endpoints
const widgetCors: express.RequestHandler = (_req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (_req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
};

app.options('/api/widget/chat', widgetCors);
app.options('/api/widget/config/:botId', widgetCors);

app.get('/api/widget/config/:botId', widgetCors, async (req, res) => {
  const botId = sanitizeText(req.params.botId, 128);
  if (!SAFE_ID_RE.test(botId)) {
    res.status(400).json({ error: 'Invalid bot ID' });
    return;
  }
  try {
    const found = await getPublishedBot(botId);
    if (!found) {
      res.status(404).json({ error: 'Published configuration not found.' });
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=30');
    res.json({
      botId: found.botId,
      name: found.name,
      brandName: found.brandName,
      greeting: found.greeting,
      primaryColor: found.primaryColor,
      themeMode: found.themeMode,
      position: found.position,
      launcherLabel: found.launcherLabel,
      showQuickReplies: found.showQuickReplies,
      quickReplies: found.showQuickReplies ? found.quickReplies : [],
      updatedAt: found.updatedAt,
    });
  } catch (err) {
    console.error('[api/widget/config error]', err);
    res.status(500).json({ error: 'Unable to load widget configuration.' });
  }
});

app.post('/api/widget/chat', widgetCors, async (req, res) => {
  try {
    if (isRateLimited(req.ip || 'widget')) {
      res.status(429).json({ error: 'Rate limit exceeded. Please wait a moment.' });
      return;
    }

    const body = req.body || {};
    const botId = sanitizeText(body.botId, 128);
    const messages = Array.isArray(body.messages) ? body.messages : [];
    if (messages.length === 0) {
      res.status(400).json({ error: 'Message is required.' });
      return;
    }

    const cleanedMessages: ChatTurnInput[] = messages.map((m: Record<string, unknown>) => ({
      role: m?.role === 'assistant' ? 'assistant' : 'user',
      content: sanitizeText(m?.content, 1600),
    }));

    const published = SAFE_ID_RE.test(botId) ? await getPublishedBot(botId) : null;
    const deviceType: 'desktop' | 'android' =
      sanitizeText(body.deviceType, 20) === 'mobile' || sanitizeText(body.deviceType, 20) === 'android'
        ? 'android'
        : 'desktop';

    const result = await runSupportCompletion({
      bot: published
        ? {
            name: published.name,
            brandName: published.brandName,
            industry: published.industry,
            systemPrompt: published.systemPrompt,
            escalationEmail: published.escalationEmail,
          }
        : {
            name: sanitizeText(body.botName, 80) || 'Support Assistant',
            brandName: sanitizeText(body.brandName, 100) || 'Customer Support',
            industry: 'general',
            systemPrompt: 'Provide concise, polite, accurate customer support.',
            escalationEmail: 'support@example.com',
          },
      knowledge: published?.knowledge || [],
      messages: cleanedMessages,
      deviceType,
      visitorPage: sanitizeText(body.visitorPage, 160),
    });

    // Fire-and-forget cloud transcript logging for authenticated owner bots
    const convId = sanitizeText(body.sessionId, 64);
    const lastUserMessage = [...cleanedMessages].reverse().find((m) => m.role === 'user')?.content || '';
    if (published && SAFE_ID_RE.test(convId) && lastUserMessage) {
      logEmbeddedWidgetTurn({
        bot: published,
        conversationId: convId,
        userMessage: lastUserMessage,
        assistantReply: result.reply,
        shouldEscalate: result.shouldEscalate,
        deviceType,
        visitorName: sanitizeText(body.visitorName, 80) || 'Website Visitor',
      }).catch((err) => {
        console.warn('[widget conversation log skipped]', err instanceof Error ? err.message : err);
      });
    }

    res.json({
      ...result,
      escalationEmail: published?.enableHandoff !== false ? published?.escalationEmail || '' : '',
    });
  } catch (err: unknown) {
    const error = err as { statusCode?: number; message?: string };
    console.error('[api/widget/chat error]', error.message);
    res.status(error.statusCode || 500).json({
      error: error.message || 'Support assistant is temporarily unavailable.',
    });
  }
});

// Portable Shadow-DOM embeddable widget script for any external website
app.get('/api/embed.js', (req, res) => {
  const origin = getOrigin(req);
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=300');

  const script = `(function() {
  if (window.__DEEBOT_AI_LOADED__) return;
  window.__DEEBOT_AI_LOADED__ = true;

  var scriptEl = document.currentScript;
  if (!scriptEl) {
    var scripts = document.getElementsByTagName('script');
    scriptEl = scripts[scripts.length - 1];
  }

  var inferredBase = ${JSON.stringify(origin)};
  try {
    if (scriptEl && scriptEl.src) inferredBase = new URL(scriptEl.src).origin;
  } catch (e) {}
  var apiBase = (scriptEl && scriptEl.getAttribute('data-api-base')) || inferredBase;
  apiBase = apiBase.replace(/\\/+$/, '');
  var botId = (scriptEl && scriptEl.getAttribute('data-bot-id')) || 'default';
  var botName = (scriptEl && scriptEl.getAttribute('data-name')) || 'Support Assistant';
  var brandName = (scriptEl && scriptEl.getAttribute('data-brand')) || document.title || 'Customer Support';
  var rawColor = (scriptEl && scriptEl.getAttribute('data-color')) || '#2563EB';
  var accent = /^#[0-9a-fA-F]{6}$/.test(rawColor) ? rawColor : '#2563EB';
  var position = (scriptEl && scriptEl.getAttribute('data-position')) === 'bottom-left' ? 'left' : 'right';
  var themeMode = (scriptEl && scriptEl.getAttribute('data-theme')) === 'light' ? 'light' : 'dark';
  var greeting = (scriptEl && scriptEl.getAttribute('data-greeting')) || 'Hi! How can I help you today?';
  var launcherLabel = (scriptEl && scriptEl.getAttribute('data-label')) || 'Support';

  var sessionKey = 'deebot_session_' + botId;
  var sessionId = '';
  try {
    sessionId = sessionStorage.getItem(sessionKey) || '';
    if (!/^[a-zA-Z0-9_-]{6,64}$/.test(sessionId)) {
      sessionId = 'w-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
      sessionStorage.setItem(sessionKey, sessionId);
    }
  } catch (e) {
    sessionId = 'w-' + Date.now().toString(36);
  }

  var host = document.createElement('div');
  host.id = 'deebot-ai-widget';
  document.body.appendChild(host);

  var shadow = host.attachShadow({ mode: 'open' });
  var style = document.createElement('style');
  shadow.appendChild(style);

  function applyTheme(nextAccent, nextTheme, nextPos) {
    var safeAccent = /^#[0-9a-fA-F]{6}$/.test(nextAccent) ? nextAccent : '#2563EB';
    var pos = nextPos === 'left' || nextPos === 'bottom-left' ? 'left' : 'right';
    var isDark = nextTheme !== 'light';
    var bgPanel = isDark ? '#0B0D11' : '#FFFFFF';
    var bgMsgs = isDark ? '#08090C' : '#F7F8FA';
    var bgBot = isDark ? '#141720' : '#FFFFFF';
    var textMain = isDark ? '#F3F4F6' : '#0A0B0E';
    var borderCol = isDark ? '#262B38' : '#D1D5DB';

    host.style.cssText = 'position:fixed;z-index:2147483000;bottom:20px;' + pos + ':20px;font-family:Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;';
    style.textContent = [
      ':host { all: initial; font-family: Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif; }',
      '*, *::before, *::after { box-sizing: border-box; }',
      '.launcher { display:inline-flex; align-items:center; gap:8px; background:' + safeAccent + '; color:#fff; border:none; border-radius:9999px; padding:12px 19px; font-size:14.5px; font-weight:600; cursor:pointer; box-shadow:0 10px 28px rgba(0,0,0,0.3); }',
      '.panel { position:fixed; bottom:84px; ' + pos + ':20px; width:380px; max-width:calc(100vw - 24px); height:560px; max-height:calc(100dvh - 108px); background:' + bgPanel + '; color:' + textMain + '; border-radius:16px; border:1px solid ' + borderCol + '; box-shadow:0 24px 60px rgba(0,0,0,0.42); display:none; flex-direction:column; overflow:hidden; }',
      '.panel.open { display:flex; }',
      '.hdr { background:' + safeAccent + '; color:#fff; padding:14px 16px; display:flex; align-items:center; justify-content:space-between; }',
      '.hdr-title { font-size:15px; font-weight:700; }',
      '.hdr-sub { font-size:12.5px; opacity:0.9; margin-top:2px; }',
      '.close { background:rgba(255,255,255,0.2); color:#fff; border:none; border-radius:8px; width:32px; height:32px; cursor:pointer; font-size:18px; }',
      '.msgs { flex:1; overflow-y:auto; padding:14px; display:flex; flex-direction:column; gap:10px; background:' + bgMsgs + '; }',
      '.msg { max-width:86%; padding:10px 13px; border-radius:14px; font-size:14px; line-height:1.5; white-space:pre-wrap; word-wrap:break-word; }',
      '.bot { align-self:flex-start; background:' + bgBot + '; color:' + textMain + '; border:1px solid ' + borderCol + '; border-bottom-left-radius:4px; }',
      '.user { align-self:flex-end; background:' + safeAccent + '; color:#fff; border-bottom-right-radius:4px; }',
      '.note { font-size:12px; color:#fbbf24; align-self:flex-start; padding:6px 10px; background:rgba(245,158,11,0.12); border:1px solid rgba(245,158,11,0.3); border-radius:8px; }',
      '.quick { display:flex; flex-wrap:wrap; gap:6px; padding:8px 14px 4px; background:' + bgMsgs + '; }',
      '.qbtn { background:' + bgBot + '; color:' + textMain + '; border:1px solid ' + borderCol + '; border-radius:9999px; padding:6px 12px; font-size:12.5px; font-weight:500; cursor:pointer; }',
      '.form { display:flex; gap:8px; padding:10px 12px; border-top:1px solid ' + borderCol + '; background:' + bgPanel + '; padding-bottom:max(10px, env(safe-area-inset-bottom)); }',
      '.inp { flex:1; min-width:0; border:1px solid ' + borderCol + '; background:' + bgMsgs + '; color:' + textMain + '; border-radius:10px; padding:10px 12px; font-size:14.5px; outline:none; }',
      '.send { background:' + safeAccent + '; color:#fff; border:none; border-radius:10px; padding:0 15px; font-size:13.5px; font-weight:600; cursor:pointer; min-height:42px; }',
      '.send:disabled { opacity:0.55; cursor:default; }',
      '@media (max-width: 640px) { .panel { inset:0; width:100vw; max-width:100vw; height:100dvh; max-height:100dvh; border-radius:0; border:none; } }'
    ].join('\\n');
  }

  applyTheme(accent, themeMode, position);

  var panel = document.createElement('div');
  panel.className = 'panel';

  var hdr = document.createElement('div');
  hdr.className = 'hdr';
  var hdrMeta = document.createElement('div');
  var titleEl = document.createElement('div');
  titleEl.className = 'hdr-title';
  titleEl.textContent = botName;
  var subEl = document.createElement('div');
  subEl.className = 'hdr-sub';
  subEl.textContent = brandName;
  hdrMeta.appendChild(titleEl);
  hdrMeta.appendChild(subEl);

  var closeBtn = document.createElement('button');
  closeBtn.className = 'close';
  closeBtn.setAttribute('aria-label', 'Close chat');
  closeBtn.textContent = '×';
  hdr.appendChild(hdrMeta);
  hdr.appendChild(closeBtn);

  var msgs = document.createElement('div');
  msgs.className = 'msgs';
  var quick = document.createElement('div');
  quick.className = 'quick';

  var form = document.createElement('form');
  form.className = 'form';
  var inp = document.createElement('input');
  inp.className = 'inp';
  inp.placeholder = 'Ask a question...';
  inp.maxLength = 1200;
  var sendBtn = document.createElement('button');
  sendBtn.className = 'send';
  sendBtn.type = 'submit';
  sendBtn.textContent = 'Send';
  form.appendChild(inp);
  form.appendChild(sendBtn);

  panel.appendChild(hdr);
  panel.appendChild(msgs);
  panel.appendChild(quick);
  panel.appendChild(form);

  var launcher = document.createElement('button');
  launcher.className = 'launcher';
  launcher.type = 'button';
  launcher.textContent = launcherLabel;

  shadow.appendChild(panel);
  shadow.appendChild(launcher);

  var history = [{ role: 'assistant', content: greeting }];

  function renderBubble(role, text) {
    var el = document.createElement('div');
    el.className = 'msg ' + (role === 'user' ? 'user' : 'bot');
    el.textContent = text;
    msgs.appendChild(el);
    msgs.scrollTop = msgs.scrollHeight;
  }

  function renderQuick(items) {
    quick.innerHTML = '';
    (items || []).slice(0, 3).forEach(function(label) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'qbtn';
      btn.textContent = label;
      btn.onclick = function() { sendMessage(label); };
      quick.appendChild(btn);
    });
  }

  renderBubble('assistant', greeting);

  launcher.onclick = function() {
    panel.classList.toggle('open');
    if (panel.classList.contains('open')) inp.focus();
  };
  closeBtn.onclick = function() {
    panel.classList.remove('open');
  };

  var busy = false;
  function sendMessage(text) {
    var clean = (text || '').trim();
    if (!clean || busy) return;
    busy = true;
    sendBtn.disabled = true;
    inp.value = '';
    renderQuick([]);
    renderBubble('user', clean);
    history.push({ role: 'user', content: clean });

    fetch(apiBase + '/api/widget/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        botId: botId,
        sessionId: sessionId,
        botName: botName,
        brandName: brandName,
        deviceType: window.innerWidth <= 640 ? 'mobile' : 'desktop',
        visitorPage: location.href,
        messages: history
      })
    })
      .then(function(r) { return r.json(); })
      .then(function(data) {
        var reply = data && data.reply ? data.reply : (data && data.error ? data.error : 'Sorry, please try again.');
        history.push({ role: 'assistant', content: reply });
        renderBubble('assistant', reply);
        if (data && data.shouldEscalate && data.escalationEmail) {
          var note = document.createElement('div');
          note.className = 'note';
          note.textContent = 'Need human help? Email ' + data.escalationEmail;
          msgs.appendChild(note);
        }
        if (showQuick && data && Array.isArray(data.quickReplies)) renderQuick(data.quickReplies);
      })
      .catch(function() {
        renderBubble('assistant', 'Connection issue. Please try again in a moment.');
      })
      .finally(function() {
        busy = false;
        sendBtn.disabled = false;
      });
  }

  form.onsubmit = function(e) {
    e.preventDefault();
    sendMessage(inp.value);
  };

  var showQuick = true;
  fetch(apiBase + '/api/widget/config/' + encodeURIComponent(botId))
    .then(function(r) { return r.ok ? r.json() : null; })
    .then(function(cfg) {
      if (!cfg) return;
      if (cfg.name) { botName = cfg.name; titleEl.textContent = cfg.name; }
      if (cfg.brandName) { brandName = cfg.brandName; subEl.textContent = cfg.brandName; }
      if (cfg.launcherLabel) launcher.textContent = cfg.launcherLabel;
      if (cfg.primaryColor || cfg.themeMode || cfg.position) {
        applyTheme(cfg.primaryColor || accent, cfg.themeMode || themeMode, cfg.position || position);
      }
      if (cfg.greeting && history.length === 1 && msgs.firstChild) {
        history[0].content = cfg.greeting;
        msgs.firstChild.textContent = cfg.greeting;
      }
      showQuick = cfg.showQuickReplies !== false;
      if (showQuick && Array.isArray(cfg.quickReplies) && history.length === 1) {
        renderQuick(cfg.quickReplies);
      }
    })
    .catch(function() {});
})();`;

  res.send(script);
});

async function startServer() {
  // Return JSON 404 for unknown API routes instead of SPA HTML
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const cwdDist = path.resolve(process.cwd(), 'dist');
    const siblingDist = path.resolve(__dirname, 'dist');
    const parentDist = path.resolve(__dirname, '../dist');
    const distDir = fs.existsSync(cwdDist)
      ? cwdDist
      : fs.existsSync(parentDist)
        ? parentDist
        : siblingDist;
    if (fs.existsSync(distDir)) {
      app.use(
        express.static(distDir, {
          setHeaders: (res, filePath) => {
            if (filePath.includes(`${path.sep}assets${path.sep}`)) {
              res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
            } else if (filePath.endsWith('index.html')) {
              res.setHeader('Cache-Control', 'no-cache');
            }
          },
        })
      );
      app.get('*', (_req, res) => {
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`Deebot AI server running on http://0.0.0.0:${PORT}`);
  });

  const shutdown = (signal: string) => {
    console.log(`[Deebot AI] Received ${signal}, shutting down gracefully...`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 8000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start Deebot AI server:', err);
  process.exit(1);
});
