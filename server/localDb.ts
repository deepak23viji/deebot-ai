import fs from 'fs';
import path from 'path';

export interface StoredKnowledge {
  title: string;
  category: string;
  content: string;
}

export interface StoredBotSnapshot {
  botId: string;
  name: string;
  brandName: string;
  domain: string;
  industry: string;
  greeting: string;
  systemPrompt: string;
  primaryColor: string;
  themeMode: 'light' | 'dark' | 'auto';
  position: 'bottom-right' | 'bottom-left';
  launcherLabel: string;
  escalationEmail: string;
  collectVisitorInfo: boolean;
  showQuickReplies: boolean;
  enableHandoff: boolean;
  quickReplies: string[];
  knowledge: StoredKnowledge[];
  updatedAt: string;
}

export interface StoredChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  shouldEscalate?: boolean;
  createdAt: string;
}

export type CustomerStatus = 'new' | 'in-progress' | 'resolved' | 'escalated';
export type CustomerPriority = 'low' | 'medium' | 'high';
export type CustomerSource = 'preview-desktop' | 'preview-android' | 'embedded-website' | 'manual';

export interface CustomerRecord {
  id: string;
  botId: string;
  botName: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  customerNeed: string;
  customerRequest: string;
  priority: CustomerPriority;
  status: CustomerStatus;
  source: CustomerSource;
  pageUrl: string;
  notes: string;
  messages: StoredChatMessage[];
  createdAt: string;
  updatedAt: string;
}

interface LocalDatabaseSchema {
  version: number;
  bots: Record<string, StoredBotSnapshot>;
  customers: CustomerRecord[];
}

const MAX_CUSTOMERS = 1000;
const MAX_MESSAGES_PER_RECORD = 80;

const DB_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DB_DIR, 'deebot-db.json');

let memoryDb: LocalDatabaseSchema | null = null;

function createEmptyDb(): LocalDatabaseSchema {
  return {
    version: 1,
    bots: {},
    customers: [],
  };
}

function ensureDbDir(): void {
  if (!fs.existsSync(DB_DIR)) {
    fs.mkdirSync(DB_DIR, { recursive: true });
  }
}

function loadDb(): LocalDatabaseSchema {
  if (memoryDb) return memoryDb;
  try {
    ensureDbDir();
    if (fs.existsSync(DB_FILE)) {
      const raw = fs.readFileSync(DB_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<LocalDatabaseSchema>;
      memoryDb = {
        version: 1,
        bots: parsed && typeof parsed.bots === 'object' && parsed.bots ? parsed.bots : {},
        customers: Array.isArray(parsed?.customers) ? parsed.customers : [],
      };
      return memoryDb;
    }
  } catch (err) {
    console.error('[localDb] Failed to read database file, starting fresh:', err);
  }
  memoryDb = createEmptyDb();
  return memoryDb;
}

function persistDb(db: LocalDatabaseSchema): void {
  try {
    ensureDbDir();
    const tmpFile = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf-8');
    fs.renameSync(tmpFile, DB_FILE);
  } catch (err) {
    console.error('[localDb] Failed to persist database file:', err);
  }
}

export function getStoredBot(botId: string): StoredBotSnapshot | undefined {
  const db = loadDb();
  return db.bots[botId];
}

export function listStoredBots(): StoredBotSnapshot[] {
  const db = loadDb();
  return Object.values(db.bots).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function saveStoredBot(snapshot: StoredBotSnapshot): StoredBotSnapshot {
  const db = loadDb();
  db.bots[snapshot.botId] = snapshot;
  persistDb(db);
  return snapshot;
}

export function deleteStoredBot(botId: string): boolean {
  const db = loadDb();
  if (!(botId in db.bots)) return false;
  delete db.bots[botId];
  persistDb(db);
  return true;
}

export function listCustomerRecords(filters?: {
  botId?: string;
  status?: string;
  q?: string;
}): CustomerRecord[] {
  const db = loadDb();
  let items = [...db.customers];

  if (filters?.botId && filters.botId !== 'all') {
    items = items.filter((r) => r.botId === filters.botId);
  }
  if (filters?.status && filters.status !== 'all') {
    items = items.filter((r) => r.status === filters.status);
  }
  if (filters?.q && filters.q.trim()) {
    const term = filters.q.trim().toLowerCase();
    items = items.filter(
      (r) =>
        r.customerName.toLowerCase().includes(term) ||
        r.customerEmail.toLowerCase().includes(term) ||
        r.customerPhone.toLowerCase().includes(term) ||
        r.customerNeed.toLowerCase().includes(term) ||
        r.customerRequest.toLowerCase().includes(term) ||
        r.botName.toLowerCase().includes(term) ||
        r.notes.toLowerCase().includes(term) ||
        r.messages.some((m) => m.content.toLowerCase().includes(term))
    );
  }

  return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function getCustomerRecord(id: string): CustomerRecord | undefined {
  const db = loadDb();
  return db.customers.find((r) => r.id === id);
}

export function upsertCustomerRecord(record: CustomerRecord): CustomerRecord {
  const db = loadDb();
  const cappedMessages = record.messages.slice(-MAX_MESSAGES_PER_RECORD);
  const next: CustomerRecord = {
    ...record,
    messages: cappedMessages,
  };

  const existingIndex = db.customers.findIndex((r) => r.id === record.id);
  if (existingIndex >= 0) {
    const existing = db.customers[existingIndex];
    db.customers[existingIndex] = {
      ...existing,
      ...next,
      customerName: next.customerName || existing.customerName,
      customerEmail: next.customerEmail || existing.customerEmail,
      customerPhone: next.customerPhone || existing.customerPhone,
      notes: next.notes !== undefined ? next.notes : existing.notes,
      createdAt: existing.createdAt,
    };
  } else {
    db.customers.unshift(next);
    if (db.customers.length > MAX_CUSTOMERS) {
      db.customers = db.customers.slice(0, MAX_CUSTOMERS);
    }
  }

  persistDb(db);
  return existingIndex >= 0 ? db.customers[existingIndex] : next;
}

export function patchCustomerRecord(
  id: string,
  patch: Partial<
    Pick<
      CustomerRecord,
      | 'customerName'
      | 'customerEmail'
      | 'customerPhone'
      | 'customerNeed'
      | 'customerRequest'
      | 'priority'
      | 'status'
      | 'notes'
    >
  >
): CustomerRecord | null {
  const db = loadDb();
  const idx = db.customers.findIndex((r) => r.id === id);
  if (idx < 0) return null;

  const updated: CustomerRecord = {
    ...db.customers[idx],
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  db.customers[idx] = updated;
  persistDb(db);
  return updated;
}

export function deleteCustomerRecord(id: string): boolean {
  const db = loadDb();
  const before = db.customers.length;
  db.customers = db.customers.filter((r) => r.id !== id);
  if (db.customers.length === before) return false;
  persistDb(db);
  return true;
}

export function getDatabaseSummary() {
  const db = loadDb();
  const counts = {
    bots: Object.keys(db.bots).length,
    customers: db.customers.length,
    newCount: db.customers.filter((c) => c.status === 'new').length,
    inProgressCount: db.customers.filter((c) => c.status === 'in-progress').length,
    escalatedCount: db.customers.filter((c) => c.status === 'escalated').length,
    resolvedCount: db.customers.filter((c) => c.status === 'resolved').length,
    embeddedCount: db.customers.filter((c) => c.source === 'embedded-website').length,
    totalMessages: db.customers.reduce((sum, c) => sum + c.messages.length, 0),
  };

  return {
    counts,
    storageEngine: 'Deebot Local Cloud DB (JSON)',
    bots: Object.values(db.bots),
    updatedAt: new Date().toISOString(),
  };
}

export function exportDatabaseSnapshot() {
  const db = loadDb();
  return {
    exportedAt: new Date().toISOString(),
    service: 'Deebot AI',
    version: db.version,
    bots: Object.values(db.bots),
    customers: db.customers,
  };
}
