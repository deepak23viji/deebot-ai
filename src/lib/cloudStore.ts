import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  deleteDoc,
  where,
  Timestamp,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  ChatbotConfig,
  ConversationSummary,
  GeneralChatThread,
  KnowledgeEntry,
  LIMITS,
  ChatMessage,
} from '../types';

export async function getAuthHeaders(): Promise<Record<string, string>> {
  if (!auth.currentUser) return {};
  try {
    const token = await auth.currentUser.getIdToken();
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

function clamp(value: string, max: number): string {
  return value.trim().slice(0, max);
}

function toIsoString(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (typeof value === 'string') return value;
  return new Date().toISOString();
}

export function sanitizeId(input: string): string {
  const cleaned = input.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 64);
  return cleaned || `item-${Date.now()}`;
}

export async function upsertUserProfile(user: {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
}): Promise<void> {
  if (!user.email) return;
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      await updateDoc(ref, {
        displayName: clamp(user.displayName || 'User', 100),
        email: clamp(user.email, 160),
        photoURL: clamp(user.photoURL || '', 500),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        uid: user.uid,
        displayName: clamp(user.displayName || 'User', 100),
        email: clamp(user.email, 160),
        photoURL: clamp(user.photoURL || '', 500),
        role: 'owner',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchUserChatbots(uid: string): Promise<ChatbotConfig[]> {
  const path = 'chatbots';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(30));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId || uid),
        name: String(data.name || 'Support Bot'),
        brandName: String(data.brandName || 'Your Business'),
        domain: String(data.domain || 'yourwebsite.com'),
        industry: (data.industry as ChatbotConfig['industry']) || 'custom',
        greeting: String(data.greeting || 'Hi! How can I help you today?'),
        systemPrompt: String(data.systemPrompt || ''),
        primaryColor: /^#[0-9a-fA-F]{6}$/.test(String(data.primaryColor))
          ? String(data.primaryColor)
          : '#1d4ed8',
        themeMode: (data.themeMode as ChatbotConfig['themeMode']) || 'light',
        position: data.position === 'bottom-left' ? 'bottom-left' : 'bottom-right',
        launcherLabel: String(data.launcherLabel || 'Support'),
        avatarStyle: data.avatarStyle === 'monogram' ? 'monogram' : 'specialist',
        escalationEmail: String(data.escalationEmail || 'support@yourwebsite.com'),
        isPublished: Boolean(data.isPublished),
        showQuickReplies: data.showQuickReplies !== false,
        enableHandoff: data.enableHandoff !== false,
        quickReplies: Array.isArray(data.quickReplies)
          ? data.quickReplies.map((q) => String(q).slice(0, LIMITS.QUICK_REPLY_MAX)).slice(0, LIMITS.QUICK_REPLIES_MAX)
          : [],
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveChatbotToCloud(uid: string, bot: ChatbotConfig, isNew: boolean): Promise<void> {
  const botId = sanitizeId(bot.id);
  const path = `chatbots/${botId}`;
  const ref = doc(db, 'chatbots', botId);
  const safeQuick = bot.quickReplies
    .map((q) => clamp(q, LIMITS.QUICK_REPLY_MAX))
    .filter(Boolean)
    .slice(0, LIMITS.QUICK_REPLIES_MAX);

  const payload = {
    name: clamp(bot.name, LIMITS.BOT_NAME_MAX) || 'Support Bot',
    brandName: clamp(bot.brandName, LIMITS.BRAND_NAME_MAX) || 'Your Business',
    domain: clamp(bot.domain, LIMITS.DOMAIN_MAX) || 'yourwebsite.com',
    industry: bot.industry,
    greeting: clamp(bot.greeting, LIMITS.GREETING_MAX) || 'Hi! How can I help you today?',
    systemPrompt: clamp(bot.systemPrompt, LIMITS.SYSTEM_PROMPT_MAX),
    primaryColor: /^#[0-9a-fA-F]{6}$/.test(bot.primaryColor) ? bot.primaryColor : '#1d4ed8',
    themeMode: bot.themeMode,
    position: bot.position,
    launcherLabel: clamp(bot.launcherLabel, LIMITS.LAUNCHER_LABEL_MAX) || 'Support',
    avatarStyle: bot.avatarStyle,
    escalationEmail: clamp(bot.escalationEmail, LIMITS.EMAIL_MAX),
    isPublished: Boolean(bot.isPublished),
    showQuickReplies: bot.showQuickReplies !== false,
    enableHandoff: bot.enableHandoff !== false,
    quickReplies: safeQuick,
    updatedAt: serverTimestamp(),
  };

  try {
    if (isNew) {
      await setDoc(ref, {
        ...payload,
        ownerId: uid,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteChatbotFromCloud(botId: string): Promise<void> {
  const safeId = sanitizeId(botId);
  const path = `chatbots/${safeId}`;
  try {
    await deleteDoc(doc(db, 'chatbots', safeId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchKnowledgeEntries(uid: string, botId: string): Promise<KnowledgeEntry[]> {
  const safeBotId = sanitizeId(botId);
  const path = `chatbots/${safeBotId}/knowledge`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId || uid),
        title: String(data.title || ''),
        category: String(data.category || 'General'),
        content: String(data.content || ''),
        keywords: Array.isArray(data.keywords) ? data.keywords.map(String) : [],
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveKnowledgeEntry(
  uid: string,
  botId: string,
  entry: KnowledgeEntry,
  isNew: boolean
): Promise<void> {
  const safeBotId = sanitizeId(botId);
  const safeEntryId = sanitizeId(entry.id);
  const path = `chatbots/${safeBotId}/knowledge/${safeEntryId}`;
  const ref = doc(db, `chatbots/${safeBotId}/knowledge`, safeEntryId);
  const safeKeywords = entry.keywords
    .map((k) => clamp(k, LIMITS.KB_KEYWORD_MAX))
    .filter(Boolean)
    .slice(0, LIMITS.KB_KEYWORDS_MAX);

  const payload = {
    title: clamp(entry.title, LIMITS.KB_TITLE_MAX) || 'FAQ',
    category: clamp(entry.category, LIMITS.KB_CATEGORY_MAX) || 'General',
    content: clamp(entry.content, LIMITS.KB_CONTENT_MAX) || 'Details pending.',
    keywords: safeKeywords,
    updatedAt: serverTimestamp(),
  };

  try {
    if (isNew) {
      await setDoc(ref, {
        ...payload,
        ownerId: uid,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteKnowledgeEntry(botId: string, entryId: string): Promise<void> {
  const path = `chatbots/${sanitizeId(botId)}/knowledge/${sanitizeId(entryId)}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchConversations(uid: string, botId: string): Promise<ConversationSummary[]> {
  const safeBotId = sanitizeId(botId);
  const path = `chatbots/${safeBotId}/conversations`;
  try {
    // Avoid composite index requirement by sorting client-side
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(40));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        ownerId: String(data.ownerId || uid),
        botId: String(data.botId || safeBotId),
        visitorName: String(data.visitorName || 'Customer Chat'),
        channel: (data.channel as ConversationSummary['channel']) || 'web-desktop',
        deviceType: data.deviceType === 'android' ? 'android' as const : 'desktop' as const,
        status: (data.status as ConversationSummary['status']) || 'open',
        lastMessagePreview: String(data.lastMessagePreview || ''),
        messageCount: Number(data.messageCount || 0),
        escalated: Boolean(data.escalated),
        createdAt: toIsoString(data.createdAt),
        updatedAt: toIsoString(data.updatedAt),
      };
    });
    return items.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchConversationMessages(
  uid: string,
  botId: string,
  convId: string
): Promise<ChatMessage[]> {
  const path = `chatbots/${sanitizeId(botId)}/conversations/${sanitizeId(convId)}/messages`;
  try {
    // Avoid composite index requirement by sorting client-side
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(80));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        role: data.role === 'assistant' ? 'assistant' as const : 'user' as const,
        content: String(data.content || ''),
        shouldEscalate: Boolean(data.shouldEscalate),
        createdAt: toIsoString(data.createdAt),
      };
    });
    return items.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function logConversationTurn(params: {
  uid: string;
  botId: string;
  convId: string;
  isNewConv: boolean;
  visitorName: string;
  deviceType: 'desktop' | 'android';
  userMsg: ChatMessage;
  assistantMsg: ChatMessage;
  totalMessageCount: number;
}): Promise<void> {
  const safeBotId = sanitizeId(params.botId);
  const safeConvId = sanitizeId(params.convId);
  const convPath = `chatbots/${safeBotId}/conversations/${safeConvId}`;
  const convRef = doc(db, convPath);
  const escalated = Boolean(params.assistantMsg.shouldEscalate);
  const preview = clamp(params.assistantMsg.content, 240);

  try {
    if (params.isNewConv) {
      await setDoc(convRef, {
        ownerId: params.uid,
        botId: safeBotId,
        visitorName: clamp(params.visitorName, LIMITS.VISITOR_NAME_MAX) || 'Customer Chat',
        channel: params.deviceType === 'android' ? 'android-mobile' : 'web-desktop',
        deviceType: params.deviceType,
        status: escalated ? 'escalated' : 'open',
        lastMessagePreview: preview,
        messageCount: params.totalMessageCount,
        escalated,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(convRef, {
        lastMessagePreview: preview,
        messageCount: params.totalMessageCount,
        escalated,
        status: escalated ? 'escalated' : 'open',
        updatedAt: serverTimestamp(),
      });
    }

    const userMsgRef = doc(db, `${convPath}/messages`, sanitizeId(params.userMsg.id));
    await setDoc(userMsgRef, {
      ownerId: params.uid,
      role: 'user',
      content: clamp(params.userMsg.content, LIMITS.MESSAGE_MAX),
      shouldEscalate: false,
      createdAt: serverTimestamp(),
    });

    const botMsgRef = doc(db, `${convPath}/messages`, sanitizeId(params.assistantMsg.id));
    await setDoc(botMsgRef, {
      ownerId: params.uid,
      role: 'assistant',
      content: clamp(params.assistantMsg.content, LIMITS.MESSAGE_MAX),
      shouldEscalate: escalated,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, convPath);
  }
}

export async function updateConversationStatus(
  botId: string,
  convId: string,
  status: ConversationSummary['status']
): Promise<void> {
  const path = `chatbots/${sanitizeId(botId)}/conversations/${sanitizeId(convId)}`;
  try {
    await updateDoc(doc(db, path), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteConversationFromCloud(botId: string, convId: string): Promise<void> {
  const path = `chatbots/${sanitizeId(botId)}/conversations/${sanitizeId(convId)}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

// --- Cloud-synced AI Chat Threads ---
const MAX_SYNCED_THREADS = 30;
const MAX_SYNCED_MESSAGES = 40;

export async function fetchUserChatThreads(uid: string): Promise<GeneralChatThread[]> {
  const path = `users/${sanitizeId(uid)}/threads`;
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(MAX_SYNCED_THREADS));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => {
      const data = d.data();
      const rawMessages = Array.isArray(data.messages) ? data.messages : [];
      const messages: ChatMessage[] = rawMessages
        .slice(-MAX_SYNCED_MESSAGES)
        .map((m, idx) => {
          const obj = (m || {}) as Record<string, unknown>;
          return {
            id: typeof obj.id === 'string' && obj.id ? obj.id : `m-${idx}`,
            role: obj.role === 'assistant' ? ('assistant' as const) : ('user' as const),
            content: String(obj.content || '').slice(0, LIMITS.MESSAGE_MAX),
            sources: Array.isArray(obj.sources)
              ? obj.sources
                  .slice(0, 6)
                  .map((s) => {
                    const so = (s || {}) as Record<string, unknown>;
                    return {
                      url: String(so.url || ''),
                      ...(typeof so.title === 'string' ? { title: so.title } : {}),
                    };
                  })
                  .filter((s) => s.url)
              : undefined,
            createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : toIsoString(data.updatedAt),
          };
        })
        .filter((m) => m.content.length > 0);

      return {
        id: d.id,
        title: String(data.title || 'New chat').slice(0, 80),
        messages,
        updatedAt: toIsoString(data.updatedAt),
      };
    });
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveChatThreadToCloud(
  uid: string,
  thread: GeneralChatThread,
  isNew: boolean
): Promise<void> {
  const safeUid = sanitizeId(uid);
  const safeTid = sanitizeId(thread.id);
  const path = `users/${safeUid}/threads/${safeTid}`;
  const ref = doc(db, path);

  const sanitizedMessages = thread.messages
    .filter((m) => (m.role === 'user' || m.role === 'assistant') && m.content.trim().length > 0)
    .slice(-MAX_SYNCED_MESSAGES)
    .map((m) => ({
      id: sanitizeId(m.id),
      role: m.role,
      content: clamp(m.content, LIMITS.MESSAGE_MAX),
      createdAt: m.createdAt || new Date().toISOString(),
    }));

  const payload = {
    title: clamp(thread.title || 'New chat', 80) || 'New chat',
    messages: sanitizedMessages,
    updatedAt: serverTimestamp(),
  };

  try {
    if (isNew) {
      await setDoc(ref, {
        ...payload,
        ownerId: uid,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, payload);
    }
  } catch (error) {
    handleFirestoreError(error, isNew ? OperationType.CREATE : OperationType.UPDATE, path);
  }
}

export async function deleteChatThreadFromCloud(uid: string, threadId: string): Promise<void> {
  const path = `users/${sanitizeId(uid)}/threads/${sanitizeId(threadId)}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
