import { AiSpeedKey, ChatAttachment, ChatMessage, SourceLink } from '../types';

const API_KEY_STORAGE = 'deebot-ai-gemini-key';
const PRIMARY_MODEL = 'gemini-3.5-flash-lite';
const FALLBACK_MODEL = 'gemini-3.5-flash-lite';
const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';

export function getSavedGeminiKey(): string {
  if (typeof window === 'undefined') return '';
  try {
    return (localStorage.getItem(API_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function saveGeminiKey(key: string): void {
  if (typeof window === 'undefined') return;
  const clean = key.trim();
  if (clean) {
    localStorage.setItem(API_KEY_STORAGE, clean);
  } else {
    localStorage.removeItem(API_KEY_STORAGE);
  }
}

export function isStaticGitHubHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return host.endsWith('github.io') || host.endsWith('githubusercontent.com');
}

function buildAssistantSystemPrompt(): string {
  const isMobile = typeof window !== 'undefined' && window.innerWidth < 1024;
  return [
    'You are Deebot AI, a fast, accurate, all-rounder AI assistant like ChatGPT and Gemini.',
    isMobile
      ? 'The user is on a mobile screen; keep paragraphs crisp and easy to scan.'
      : 'The user is on a desktop screen; give clear, well-structured, practical answers.',
    'Capabilities:',
    '- Answer general knowledge, science, history, math, logic, and daily life questions directly.',
    '- Write, debug, and explain code in any language using clean fenced code blocks with language tags.',
    '- Write, edit, summarize, translate, draft emails, resumes, plans, and creative scripts.',
    '- Analyze attached images, screenshots, PDFs, and text files accurately.',
    'Style:',
    '- Start directly with the answer; no unnecessary filler.',
    '- Use clear Markdown headings, bullets, numbered steps, and tables when helpful.',
  ].join('\n');
}

interface GeminiPart {
  text?: string;
  inline_data?: { mime_type: string; data: string };
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

function buildGeminiContents(
  history: ChatMessage[],
  attachments?: ChatAttachment[]
): GeminiContent[] {
  const trimmed = history
    .slice(-20)
    .filter(
      (m) =>
        (m.role === 'user' || m.role === 'assistant') &&
        m.content.trim().length > 0
    );

  const contents: GeminiContent[] = trimmed.map((m, idx) => {
    const isLastUser = idx === trimmed.length - 1 && m.role === 'user';
    const parts: GeminiPart[] = [];

    if (isLastUser && attachments && attachments.length > 0) {
      for (const att of attachments.slice(0, 4)) {
        if (att.data && att.mimeType) {
          parts.push({
            inline_data: { mime_type: att.mimeType, data: att.data },
          });
        }
      }
    }

    parts.push({ text: m.content.slice(0, 4000) });
    return {
      role: m.role === 'assistant' ? 'model' : 'user',
      parts,
    };
  });

  // Gemini requires the first turn to be from the user.
  while (contents.length > 0 && contents[0].role === 'model') {
    contents.shift();
  }

  // Gemini 3.5 Flash-Lite does not accept a request ending in a model turn.
  while (contents.length > 0 && contents[contents.length - 1].role === 'model') {
    contents.pop();
  }

  return contents;
}

function isRetryableStatus(status: number, msg: string): boolean {
  const lower = msg.toLowerCase();
  return (
    status === 429 ||
    status === 404 ||
    status === 500 ||
    status === 503 ||
    lower.includes('quota') ||
    lower.includes('not found') ||
    lower.includes('overloaded') ||
    lower.includes('rate limit')
  );
}

export async function streamDirectGeminiChat(params: {
  apiKey: string;
  history: ChatMessage[];
  attachments?: ChatAttachment[];
  speed: AiSpeedKey;
  useWebSearch: boolean;
  signal: AbortSignal;
  onToken: (chunk: string) => void;
}): Promise<{ sources: SourceLink[]; notice?: string }> {
  const contents = buildGeminiContents(params.history, params.attachments);
  if (contents.length === 0 || contents[contents.length - 1].role !== 'user') {
    throw new Error('Please send a new message before asking Deebot AI.');
  }

  const runStream = async (model: string, enableSearch: boolean) => {
    const url = `${GEMINI_BASE}/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(params.apiKey)}`;

    // Gemini 3.5 Flash-Lite uses its default minimal thinking level.
    // Do not send legacy thinkingBudget or custom temperature values.
    const generationConfig: Record<string, unknown> = {
      maxOutputTokens: 4096,
    };

    const body: Record<string, unknown> = {
      system_instruction: { parts: [{ text: buildAssistantSystemPrompt() }] },
      contents,
      generationConfig,
    };

    if (enableSearch) {
      body.tools = [{ google_search: {} }];
    }

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: params.signal,
      body: JSON.stringify(body),
    });

    if (!res.ok || !res.body) {
      const errJson = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      const message =
        errJson?.error?.message || `Gemini API error (${res.status})`;
      throw Object.assign(new Error(message), { status: res.status });
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const sourcesByUrl = new Map<string, SourceLink>();

    const parseFrame = (frame: string) => {
      const lines = frame.split('\n');
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const raw = line.slice(5).trim();
        if (!raw || raw === '[DONE]') continue;

        try {
          const payload = JSON.parse(raw) as {
            candidates?: Array<{
              content?: { parts?: Array<{ text?: string; thought?: boolean }> };
              groundingMetadata?: {
                groundingChunks?: Array<{
                  web?: { uri?: string; title?: string };
                }>;
              };
            }>;
          };

          const cand = payload.candidates?.[0];
          for (const part of cand?.content?.parts || []) {
            if (part.text && !part.thought) {
              params.onToken(part.text);
            }
          }

          for (const chunk of cand?.groundingMetadata?.groundingChunks || []) {
            if (chunk.web?.uri) {
              sourcesByUrl.set(chunk.web.uri, {
                url: chunk.web.uri,
                title: chunk.web.title,
              });
            }
          }
        } catch {
          // Ignore malformed or incomplete SSE frames.
        }
      }
    };

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const frames = buffer.split('\n\n');
      buffer = frames.pop() || '';
      for (const frame of frames) parseFrame(frame);
    }

    if (buffer.trim()) parseFrame(buffer);
    return Array.from(sourcesByUrl.values()).slice(0, 6);
  };

  try {
    const sources = await runStream(PRIMARY_MODEL, params.useWebSearch);
    return { sources };
  } catch (err) {
    if (params.signal.aborted) throw err;

    const status = (err as { status?: number })?.status || 0;
    const msg = err instanceof Error ? err.message : String(err);

    if (params.useWebSearch && isRetryableStatus(status, msg)) {
      try {
        const sources = await runStream(PRIMARY_MODEL, false);
        return {
          sources,
          notice: 'Live Web Search is unavailable for this request; answered directly.',
        };
      } catch (err2) {
        const status2 = (err2 as { status?: number })?.status || 0;
        const msg2 = err2 instanceof Error ? err2.message : String(err2);
        if (isRetryableStatus(status2, msg2)) {
          const sources = await runStream(FALLBACK_MODEL, false);
          return { sources };
        }
        throw err2;
      }
    }

    if (isRetryableStatus(status, msg)) {
      const sources = await runStream(FALLBACK_MODEL, false);
      return { sources };
    }

    throw err;
  }
}

export async function runDirectGeminiSupport(params: {
  apiKey: string;
  bot: {
    name: string;
    brandName: string;
    industry: string;
    systemPrompt: string;
    escalationEmail: string;
  };
  knowledge: Array<{ title: string; category: string; content: string }>;
  messages: ChatMessage[];
  deviceType: 'desktop' | 'android';
}): Promise<{
  reply: string;
  shouldEscalate: boolean;
  escalationReason: string;
  quickReplies: string[];
}> {
  const kbBlock =
    params.knowledge.length > 0
      ? params.knowledge
          .slice(0, 24)
          .map((e, i) => `[${i + 1}] ${e.category} — ${e.title}\n${e.content}`)
          .join('\n\n')
      : 'No FAQ entries added yet.';

  const systemInstruction = [
    `You are "${params.bot.name || 'Support Assistant'}", the customer support AI for "${params.bot.brandName || 'our website'}" (${params.bot.industry || 'general'}).`,
    params.bot.systemPrompt ? `Business rules: ${params.bot.systemPrompt}` : '',
    `Support email for human help: ${params.bot.escalationEmail || 'support@yourwebsite.com'}.`,
    params.deviceType === 'android'
      ? 'Keep replies concise for mobile screens.'
      : 'Keep replies clear and helpful.',
    'Rules:',
    '1. Ground policies, prices, hours, shipping, and refunds in the Knowledge Base below.',
    '2. If information is missing or requires private account lookup, set shouldEscalate to true.',
    '3. Never invent fake tracking numbers, order statuses, or promo codes.',
    '4. Provide 2 to 3 short follow-up quickReplies (under 36 chars each).',
    'Return strict JSON with keys: reply (string), shouldEscalate (boolean), escalationReason (string), quickReplies (string[]).',
    'Knowledge Base:',
    kbBlock,
  ]
    .filter(Boolean)
    .join('\n');

  const contents = buildGeminiContents(params.messages);
  if (contents.length === 0 || contents[contents.length - 1].role !== 'user') {
    throw new Error('Please send a new message before using the support assistant.');
  }

  const callModel = async (model: string) => {
    const url = `${GEMINI_BASE}/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(params.apiKey)}`;

    // Gemini 3.5 Flash-Lite defaults to minimal thinking.
    // Do not send legacy thinkingBudget or custom temperature values.
    const generationConfig: Record<string, unknown> = {
      responseMimeType: 'application/json',
      maxOutputTokens: 2048,
    };

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        system_instruction: { parts: [{ text: systemInstruction }] },
        contents,
        generationConfig,
      }),
    });

    if (!res.ok) {
      const errJson = (await res.json().catch(() => ({}))) as {
        error?: { message?: string };
      };
      throw Object.assign(
        new Error(errJson?.error?.message || `Gemini API error (${res.status})`),
        { status: res.status }
      );
    }

    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };

    return data.candidates?.[0]?.content?.parts?.[0]?.text || '{}';
  };

  let raw: string;
  try {
    raw = await callModel(PRIMARY_MODEL);
  } catch (err) {
    const status = (err as { status?: number })?.status || 0;
    const msg = err instanceof Error ? err.message : String(err);

    if (isRetryableStatus(status, msg)) {
      raw = await callModel(FALLBACK_MODEL);
    } else {
      throw err;
    }
  }

  let parsed: {
    reply?: string;
    shouldEscalate?: boolean;
    escalationReason?: string;
    quickReplies?: string[];
  };

  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = { reply: raw || 'How else can I help you today?' };
  }

  return {
    reply: String(parsed.reply || 'How else can I help you today?').slice(0, 2400),
    shouldEscalate: Boolean(parsed.shouldEscalate),
    escalationReason: String(parsed.escalationReason || '').slice(0, 220),
    quickReplies: Array.isArray(parsed.quickReplies)
      ? parsed.quickReplies
          .map((q) => String(q).trim().slice(0, 48))
          .filter(Boolean)
          .slice(0, 3)
      : [],
  };
}