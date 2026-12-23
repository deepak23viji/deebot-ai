import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  MessageSquare,
  Headset,
  Plus,
  Sun,
  Moon,
  LogIn,
  LogOut,
  X,
  Check,
  Loader2,
  Trash2,
  Menu,
  KeyRound,
  ExternalLink,
} from 'lucide-react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { auth, googleProvider } from './lib/firebase';
import {
  getSavedGeminiKey,
  isStaticGitHubHost,
  runDirectGeminiSupport,
  saveGeminiKey,
  streamDirectGeminiChat,
} from './lib/directGemini';
import {
  deleteChatThreadFromCloud,
  deleteChatbotFromCloud,
  deleteConversationFromCloud,
  deleteKnowledgeEntry,
  fetchConversationMessages,
  fetchConversations,
  fetchKnowledgeEntries,
  fetchUserChatThreads,
  fetchUserChatbots,
  getAuthHeaders,
  sanitizeId,
  saveChatThreadToCloud,
  saveChatbotToCloud,
  saveKnowledgeEntry,
  updateConversationStatus,
  upsertUserProfile,
} from './lib/cloudStore';
import {
  AiSpeedKey,
  AppTab,
  BotFeatures,
  ChatAttachment,
  ChatbotConfig,
  ChatMessage,
  ConversationSummary,
  GeneralChatThread,
  IndustryKey,
  KnowledgeEntry,
  LIMITS,
  PreviewDevice,
  SourceLink,
} from './types';
import {
  DEFAULT_BOT_FEATURES,
  STARTER_BOTS,
  STARTER_KNOWLEDGE,
  WEBSITE_STYLES,
} from './presets';
import { DeebotChatDashboard } from './components/DeebotChatDashboard';
import { SupportBotsDashboard } from './components/SupportBotsDashboard';

const STORAGE_KEYS = {
  theme: 'deebot-ai-dark',
  speed: 'deebot-ai-speed',
  bots: 'deebot-ai-bots',
  faqs: 'deebot-ai-faqs',
  features: 'deebot-ai-features',
  generalThreads: 'deebot-ai-threads',
} as const;

function readStorage<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function greetingMsg(bot: ChatbotConfig): ChatMessage {
  return {
    id: `greet-${bot.id}`,
    role: 'assistant',
    content: bot.greeting || 'Hi! How can I help you today?',
    quickReplies: bot.quickReplies.slice(0, 3),
    createdAt: new Date().toISOString(),
  };
}

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('chat');
  const [device, setDevice] = useState<PreviewDevice>('desktop');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const saved = localStorage.getItem(STORAGE_KEYS.theme);
    return saved === null ? true : saved === 'true';
  });
  const [speed, setSpeed] = useState<AiSpeedKey>(() => {
    if (typeof window === 'undefined') return 'fast';
    return localStorage.getItem(STORAGE_KEYS.speed) === 'smart' ? 'smart' : 'fast';
  });
  const [useWebSearch, setUseWebSearch] = useState(false);

  // Cloud auth & status
  const [user, setUser] = useState<User | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [storageMode, setStorageMode] = useState<'firestore' | 'local-fallback' | null>(null);
  const [backendAvailable, setBackendAvailable] = useState<boolean>(() => !isStaticGitHubHost());
  const [geminiApiKey, setGeminiApiKey] = useState<string>(() => getSavedGeminiKey());
  const [showKeyModal, setShowKeyModal] = useState(false);
  const [keyDraft, setKeyDraft] = useState('');
  const cloudThreadIdsRef = useRef<Set<string>>(new Set());

  // Cloud inbox (live embedded website conversations)
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [conversationsLoading, setConversationsLoading] = useState(false);
  const [selectedConversationId, setSelectedConversationId] = useState<string | null>(null);
  const [selectedConversationMessages, setSelectedConversationMessages] = useState<ChatMessage[]>([]);

  // AI Chat state
  const [generalThreads, setGeneralThreads] = useState<GeneralChatThread[]>(() =>
    readStorage<GeneralChatThread[]>(STORAGE_KEYS.generalThreads, [])
  );
  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [chatSending, setChatSending] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);

  // Support Bots state
  const [bots, setBots] = useState<ChatbotConfig[]>(() => {
    const saved = readStorage<ChatbotConfig[]>(STORAGE_KEYS.bots, []);
    return saved.length > 0 ? saved : STARTER_BOTS;
  });
  const [cloudBotIds, setCloudBotIds] = useState<Set<string>>(new Set());
  const [activeBotId, setActiveBotId] = useState<string>(() => {
    const saved = readStorage<ChatbotConfig[]>(STORAGE_KEYS.bots, []);
    return saved.length > 0 ? saved[0].id : STARTER_BOTS[0].id;
  });
  const [knowledgeByBot, setKnowledgeByBot] = useState<Record<string, KnowledgeEntry[]>>(() =>
    readStorage<Record<string, KnowledgeEntry[]>>(STORAGE_KEYS.faqs, STARTER_KNOWLEDGE)
  );
  const [featuresByBot, setFeaturesByBot] = useState<Record<string, BotFeatures>>(() =>
    readStorage<Record<string, BotFeatures>>(STORAGE_KEYS.features, {})
  );
  const [previewMessagesByBot, setPreviewMessagesByBot] = useState<Record<string, ChatMessage[]>>({});
  const [previewSending, setPreviewSending] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  // Modals & notices
  const [savingBot, setSavingBot] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showNewBot, setShowNewBot] = useState(false);
  const [newName, setNewName] = useState('');
  const [newBrand, setNewBrand] = useState('');
  const [newDomain, setNewDomain] = useState('');
  const [newStyle, setNewStyle] = useState<IndustryKey>('ecommerce');
  const [creatingBot, setCreatingBot] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', darkMode ? '#0B0D11' : '#FFFFFF');
    localStorage.setItem(STORAGE_KEYS.theme, String(darkMode));
  }, [darkMode]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.speed, speed);
  }, [speed]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.bots, JSON.stringify(bots));
  }, [bots]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.faqs, JSON.stringify(knowledgeByBot));
  }, [knowledgeByBot]);

  useEffect(() => {
    localStorage.setItem(STORAGE_KEYS.features, JSON.stringify(featuresByBot));
  }, [featuresByBot]);

  useEffect(() => {
    // Strip large base64 preview URLs before saving threads to localStorage
    const lightThreads = generalThreads.slice(0, 30).map((t) => ({
      ...t,
      messages: t.messages.map((m) => ({
        ...m,
        attachments: m.attachments?.map((a) => ({ name: a.name, mimeType: a.mimeType })),
      })),
    }));
    localStorage.setItem(STORAGE_KEYS.generalThreads, JSON.stringify(lightThreads));
  }, [generalThreads]);

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    setTimeout(() => setNotice((curr) => (curr === msg ? null : curr)), 3000);
  }, []);

  // Check live server cloud storage status (gracefully switches to direct Gemini mode on GitHub Pages)
  useEffect(() => {
    if (isStaticGitHubHost()) {
      setBackendAvailable(false);
      return;
    }
    fetch('/api/health')
      .then((r) => {
        const ct = r.headers.get('content-type') || '';
        if (!r.ok || !ct.includes('application/json')) return null;
        return r.json();
      })
      .then((data) => {
        if (data?.status === 'ok') {
          setBackendAvailable(true);
          if (data.storageMode === 'firestore' || data.storageMode === 'local-fallback') {
            setStorageMode(data.storageMode);
          }
        } else {
          setBackendAvailable(false);
        }
      })
      .catch(() => {
        setBackendAvailable(false);
      });
  }, []);

  // Firebase Auth & Cloud Sync (bots, FAQs, features, and AI Chat threads)
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (!nextUser) {
        setCloudBotIds(new Set());
        cloudThreadIdsRef.current = new Set();
        setConversations([]);
        setSelectedConversationId(null);
        setSelectedConversationMessages([]);
        return;
      }
      try {
        await upsertUserProfile(nextUser);
        const [cloudBots, cloudThreads] = await Promise.all([
          fetchUserChatbots(nextUser.uid),
          fetchUserChatThreads(nextUser.uid).catch(() => [] as GeneralChatThread[]),
        ]);

        if (cloudBots.length > 0) {
          setBots(cloudBots);
          setCloudBotIds(new Set(cloudBots.map((b) => b.id)));
          setActiveBotId(cloudBots[0].id);
          setFeaturesByBot((prev) => {
            const next = { ...prev };
            for (const b of cloudBots) {
              next[b.id] = {
                showQuickReplies: b.showQuickReplies !== false,
                enableHandoff: b.enableHandoff !== false,
              };
            }
            return next;
          });
          const kb = await fetchKnowledgeEntries(nextUser.uid, cloudBots[0].id);
          setKnowledgeByBot((prev) => ({ ...prev, [cloudBots[0].id]: kb }));
        }

        if (cloudThreads.length > 0) {
          cloudThreadIdsRef.current = new Set(cloudThreads.map((t) => t.id));
          setGeneralThreads((prev) => {
            const cloudIds = new Set(cloudThreads.map((t) => t.id));
            const localOnly = prev.filter((t) => !cloudIds.has(t.id));
            return [...cloudThreads, ...localOnly]
              .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
              .slice(0, 30);
          });
        }
      } catch (err) {
        console.error('Cloud sync notice:', err);
      }
    });
    return unsub;
  }, []);

  const activeBot = useMemo(
    () => bots.find((b) => b.id === activeBotId) || bots[0],
    [bots, activeBotId]
  );

  const activeFaqs = useMemo(
    () => knowledgeByBot[activeBot.id] || [],
    [knowledgeByBot, activeBot.id]
  );

  const activeFeatures: BotFeatures = useMemo(
    () => ({ ...DEFAULT_BOT_FEATURES, ...(featuresByBot[activeBot.id] || {}) }),
    [featuresByBot, activeBot.id]
  );

  const activePreviewMessages = useMemo(
    () => previewMessagesByBot[activeBot.id] || [greetingMsg(activeBot)],
    [previewMessagesByBot, activeBot]
  );

  const activeThread = useMemo(
    () => generalThreads.find((t) => t.id === activeThreadId) || null,
    [generalThreads, activeThreadId]
  );

  const activeChatMessages = activeThread?.messages || [];

  const refreshConversations = useCallback(async () => {
    if (!user || !cloudBotIds.has(activeBot.id)) {
      setConversations([]);
      setSelectedConversationId(null);
      setSelectedConversationMessages([]);
      return;
    }
    setConversationsLoading(true);
    try {
      const items = await fetchConversations(user.uid, activeBot.id);
      setConversations(items);
    } catch (err) {
      console.error('Load conversations issue:', err);
    } finally {
      setConversationsLoading(false);
    }
  }, [user, activeBot.id, cloudBotIds]);

  useEffect(() => {
    if (!user || !cloudBotIds.has(activeBot.id)) {
      setConversations([]);
      setSelectedConversationId(null);
      setSelectedConversationMessages([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const [kb, convs] = await Promise.all([
          fetchKnowledgeEntries(user.uid, activeBot.id),
          fetchConversations(user.uid, activeBot.id).catch(() => [] as ConversationSummary[]),
        ]);
        if (!cancelled) {
          setKnowledgeByBot((prev) => ({ ...prev, [activeBot.id]: kb }));
          setConversations(convs);
          setSelectedConversationId(null);
          setSelectedConversationMessages([]);
        }
      } catch (err) {
        console.error('Load bot cloud data issue:', err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user, activeBot.id, cloudBotIds]);

  const handleSelectConversation = async (convId: string) => {
    setSelectedConversationId(convId);
    setSelectedConversationMessages([]);
    if (!user) return;
    try {
      const msgs = await fetchConversationMessages(user.uid, activeBot.id, convId);
      setSelectedConversationMessages(msgs);
    } catch (err) {
      console.error('Load conversation transcript issue:', err);
    }
  };

  const handleUpdateConversationStatus = async (
    convId: string,
    status: ConversationSummary['status']
  ) => {
    setConversations((prev) => prev.map((c) => (c.id === convId ? { ...c, status } : c)));
    try {
      await updateConversationStatus(activeBot.id, convId, status);
      showNotice(`Marked as ${status}.`);
    } catch {
      showNotice('Could not update conversation status.');
    }
  };

  const handleDeleteConversation = async (convId: string) => {
    setConversations((prev) => prev.filter((c) => c.id !== convId));
    if (selectedConversationId === convId) {
      setSelectedConversationId(null);
      setSelectedConversationMessages([]);
    }
    try {
      await deleteConversationFromCloud(activeBot.id, convId);
      showNotice('Conversation deleted.');
    } catch {
      showNotice('Could not delete conversation.');
    }
  };

  const handleSignIn = async () => {
    setAuthBusy(true);
    try {
      await signInWithPopup(auth, googleProvider);
      showNotice('Signed in. Cloud sync active.');
    } catch {
      showNotice('Sign-in cancelled.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    showNotice('Signed out.');
  };

  // --- AI Chat Streaming ---
  const sendGeneralChat = async (
    history: ChatMessage[],
    threadId: string,
    attachments?: ChatAttachment[]
  ) => {
    streamAbortRef.current?.abort();
    const controller = new AbortController();
    streamAbortRef.current = controller;

    setChatError(null);
    setChatSending(true);

    const assistantId = `a-${Date.now().toString(36)}`;
    const firstQ = history.find((m) => m.role === 'user')?.content.slice(0, 44) || 'New chat';

    const updateThreadMessages = (msgs: ChatMessage[]) => {
      setGeneralThreads((prev) => {
        const rest = prev.filter((t) => t.id !== threadId);
        return [{ id: threadId, title: firstQ, messages: msgs, updatedAt: new Date().toISOString() }, ...rest];
      });
    };

    const initialAssistant: ChatMessage = {
      id: assistantId,
      role: 'assistant',
      content: '',
      createdAt: new Date().toISOString(),
    };

    const useDirectMode = !backendAvailable || Boolean(geminiApiKey);
    if (!backendAvailable && !geminiApiKey) {
      setChatSending(false);
      setKeyDraft(geminiApiKey);
      setShowKeyModal(true);
      setChatError('Add your free Gemini API key to start chatting (stored only in your browser).');
      return;
    }

    updateThreadMessages([...history, initialAssistant]);

    try {
      let fullText = '';
      let sources: SourceLink[] = [];

      const applyState = () => {
        updateThreadMessages([
          ...history,
          {
            id: assistantId,
            role: 'assistant',
            content: fullText,
            sources,
            createdAt: initialAssistant.createdAt,
          },
        ]);
      };

      if (useDirectMode && geminiApiKey) {
        const directRes = await streamDirectGeminiChat({
          apiKey: geminiApiKey,
          history,
          attachments,
          speed,
          useWebSearch,
          signal: controller.signal,
          onToken: (chunk) => {
            fullText += chunk;
            applyState();
          },
        });
        sources = directRes.sources;
        if (directRes.notice) showNotice(directRes.notice);
        applyState();
      } else {
        const res = await fetch('/api/chat/stream', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            messages: history.map((m) => ({ role: m.role, content: m.content })),
            attachments: attachments?.map((a) => ({
              name: a.name,
              mimeType: a.mimeType,
              data: a.data,
            })),
            speed,
            useWebSearch,
            deviceType: typeof window !== 'undefined' && window.innerWidth < 1024 ? 'android' : 'desktop',
          }),
        });

        if (!res.ok || !res.body) {
          const errData = await res.json().catch(() => ({}));
          throw new Error(errData.error || 'Could not reach Deebot AI.');
        }

        const reader = res.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const frames = buffer.split('\n\n');
          buffer = frames.pop() || '';

          for (const frame of frames) {
            let eventName = 'message';
            let dataLine = '';
            for (const line of frame.split('\n')) {
              if (line.startsWith('event:')) eventName = line.slice(6).trim();
              if (line.startsWith('data:')) dataLine += line.slice(5).trim();
            }
            if (!dataLine) continue;
            try {
              const payload = JSON.parse(dataLine);
              if (eventName === 'token' && typeof payload.text === 'string') {
                fullText += payload.text;
                applyState();
              } else if (eventName === 'done') {
                if (Array.isArray(payload.sources)) sources = payload.sources;
                if (typeof payload.notice === 'string' && payload.notice) {
                  showNotice(payload.notice);
                }
                applyState();
              } else if (eventName === 'error') {
                throw new Error(payload.error || 'Streaming failed.');
              }
            } catch (innerErr) {
              if (eventName === 'error') throw innerErr;
            }
          }
        }
      }

      if (!fullText.trim()) {
        throw new Error('No reply received. Please try again.');
      }

      // Persist completed AI Chat thread to Cloud Firestore when signed in
      if (user) {
        const completedThread: GeneralChatThread = {
          id: threadId,
          title: firstQ,
          messages: [
            ...history,
            {
              id: assistantId,
              role: 'assistant',
              content: fullText,
              sources,
              createdAt: initialAssistant.createdAt,
            },
          ],
          updatedAt: new Date().toISOString(),
        };
        const isNewThread = !cloudThreadIdsRef.current.has(threadId);
        saveChatThreadToCloud(user.uid, completedThread, isNewThread)
          .then(() => {
            cloudThreadIdsRef.current.add(threadId);
          })
          .catch((err) => {
            console.warn('Cloud thread sync skipped:', err);
          });
      }
    } catch (err: unknown) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setChatError(err instanceof Error ? err.message : 'Unable to reply right now.');
        setGeneralThreads((prev) =>
          prev.map((t) =>
            t.id === threadId
              ? { ...t, messages: t.messages.filter((m) => !(m.id === assistantId && !m.content)) }
              : t
          )
        );
      }
    } finally {
      if (streamAbortRef.current === controller) streamAbortRef.current = null;
      setChatSending(false);
    }
  };

  const handleSendGeneralMessage = async (text: string, attachments?: ChatAttachment[]) => {
    const clean = text.trim();
    if ((!clean && (!attachments || attachments.length === 0)) || chatSending) return;
    const tid = activeThreadId || `chat-${Date.now().toString(36)}`;
    if (!activeThreadId) setActiveThreadId(tid);

    const userMsg: ChatMessage = {
      id: `u-${Date.now().toString(36)}`,
      role: 'user',
      content: clean || 'Analyze the attached file.',
      attachments: attachments?.map((a) => ({
        name: a.name,
        mimeType: a.mimeType,
        previewUrl: a.previewUrl,
      })),
      createdAt: new Date().toISOString(),
    };

    const nextHistory = [...activeChatMessages, userMsg];
    await sendGeneralChat(nextHistory, tid, attachments);
  };

  const handleRetryGeneralChat = async () => {
    if (!activeThreadId || chatSending) return;
    const trimmed = [...activeChatMessages];
    while (trimmed.length > 0 && trimmed[trimmed.length - 1].role === 'assistant') {
      trimmed.pop();
    }
    if (trimmed.length === 0) return;
    await sendGeneralChat(trimmed, activeThreadId);
  };

  const handleNewGeneralChat = () => {
    streamAbortRef.current?.abort();
    setActiveThreadId(null);
    setChatError(null);
    setActiveTab('chat');
    setMobileMenuOpen(false);
  };

  const handleDeleteThread = (threadId: string) => {
    setGeneralThreads((prev) => prev.filter((t) => t.id !== threadId));
    if (activeThreadId === threadId) setActiveThreadId(null);
    if (user && cloudThreadIdsRef.current.has(threadId)) {
      cloudThreadIdsRef.current.delete(threadId);
      deleteChatThreadFromCloud(user.uid, threadId).catch((err) => {
        console.warn('Cloud thread delete issue:', err);
      });
    }
  };

  // --- Support Bots ---
  const handleUpdateBot = (patch: Partial<ChatbotConfig>) => {
    setBots((prev) => prev.map((b) => (b.id === activeBot.id ? { ...b, ...patch } : b)));
    if (patch.greeting) {
      setPreviewMessagesByBot((prev) => {
        const list = prev[activeBot.id];
        if (!list || list.length <= 1) {
          return {
            ...prev,
            [activeBot.id]: [{ ...greetingMsg({ ...activeBot, ...patch }), content: patch.greeting! }],
          };
        }
        return prev;
      });
    }
  };

  const handleUpdateFeatures = (patch: Partial<BotFeatures>) => {
    setFeaturesByBot((prev) => ({
      ...prev,
      [activeBot.id]: { ...DEFAULT_BOT_FEATURES, ...(prev[activeBot.id] || {}), ...patch },
    }));
  };

  const handleSaveBot = async () => {
    setSavingBot(true);
    try {
      let pubData: { cloudSynced?: boolean } = {};
      if (backendAvailable) {
        const authHeaders = await getAuthHeaders();
        const pubRes = await fetch('/api/widget/publish', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...authHeaders },
          body: JSON.stringify({
            botId: activeBot.id,
            name: activeBot.name,
            brandName: activeBot.brandName,
            domain: activeBot.domain,
            industry: activeBot.industry,
            greeting: activeBot.greeting,
            systemPrompt: activeBot.systemPrompt,
            primaryColor: activeBot.primaryColor,
            themeMode: activeBot.themeMode,
            position: activeBot.position,
            launcherLabel: activeBot.launcherLabel,
            escalationEmail: activeBot.escalationEmail,
            showQuickReplies: activeFeatures.showQuickReplies,
            enableHandoff: activeFeatures.enableHandoff,
            quickReplies: activeBot.quickReplies,
            knowledge: activeFaqs.map((k) => ({
              title: k.title,
              category: k.category,
              content: k.content,
            })),
          }),
        });
        pubData = await pubRes.json().catch(() => ({}));
        if (!pubRes.ok) {
          throw new Error((pubData as { error?: string }).error || 'Could not save bot.');
        }
      }

      if (user) {
        const botWithFeatures: ChatbotConfig = {
          ...activeBot,
          showQuickReplies: activeFeatures.showQuickReplies,
          enableHandoff: activeFeatures.enableHandoff,
        };
        const isNew = !cloudBotIds.has(activeBot.id);
        await saveChatbotToCloud(user.uid, botWithFeatures, isNew);
        if (isNew) {
          setCloudBotIds((prev) => new Set(prev).add(activeBot.id));
          for (const entry of activeFaqs) {
            await saveKnowledgeEntry(user.uid, activeBot.id, entry, true);
          }
        }
        showNotice(
          pubData.cloudSynced
            ? 'Bot saved & published to Cloud Firestore.'
            : 'Bot synced to Cloud Firestore.'
        );
      } else {
        showNotice(
          backendAvailable
            ? 'Bot saved for local preview. Sign in to publish to the cloud.'
            : 'Bot saved locally in your browser. Sign in for cloud sync.'
        );
      }
    } catch (err: unknown) {
      showNotice(err instanceof Error ? err.message : 'Could not save bot.');
    } finally {
      setSavingBot(false);
    }
  };

  const handleCreateBot = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !newBrand.trim() || creatingBot) return;
    setCreatingBot(true);
    const style = WEBSITE_STYLES[newStyle];
    const id = sanitizeId(`${newName.toLowerCase().replace(/\s+/g, '-')}-${Date.now().toString(36)}`);
    const nextBot: ChatbotConfig = {
      id,
      ownerId: user?.uid || 'local-preview',
      name: newName.trim().slice(0, LIMITS.BOT_NAME_MAX),
      brandName: newBrand.trim().slice(0, LIMITS.BRAND_NAME_MAX),
      domain: (newDomain.trim() || style.domain).slice(0, LIMITS.DOMAIN_MAX),
      industry: newStyle,
      greeting: style.defaultGreeting,
      systemPrompt: '',
      primaryColor: style.accent,
      themeMode: 'dark',
      position: 'bottom-right',
      launcherLabel: 'Support',
      avatarStyle: 'monogram',
      escalationEmail: `support@${(newDomain.trim() || style.domain).replace(/^https?:\/\//i, '').split('/')[0]}`,
      isPublished: true,
      quickReplies: style.defaultQuickReplies,
    };

    try {
      if (user) {
        await saveChatbotToCloud(user.uid, nextBot, true);
        setCloudBotIds((prev) => new Set(prev).add(nextBot.id));
      }
      setBots((prev) => [nextBot, ...prev]);
      setKnowledgeByBot((prev) => ({ ...prev, [nextBot.id]: [] }));
      setActiveBotId(nextBot.id);
      setNewName('');
      setNewBrand('');
      setNewDomain('');
      setShowNewBot(false);
      setActiveTab('support');
      showNotice(`Created ${nextBot.name}.`);
    } finally {
      setCreatingBot(false);
    }
  };

  const handleDeleteBot = async () => {
    if (bots.length <= 1) return;
    const targetId = activeBot.id;
    const remaining = bots.filter((b) => b.id !== targetId);
    setBots(remaining);
    setActiveBotId(remaining[0].id);
    if (backendAvailable) {
      getAuthHeaders()
        .then((headers) =>
          fetch(`/api/widget/${encodeURIComponent(targetId)}`, {
            method: 'DELETE',
            headers,
          })
        )
        .catch(() => {});
    }
    if (user && cloudBotIds.has(targetId)) {
      await deleteChatbotFromCloud(targetId);
      setCloudBotIds((prev) => {
        const next = new Set(prev);
        next.delete(targetId);
        return next;
      });
    }
    showNotice('Bot deleted.');
  };

  const handleAddFaq = async (question: string, answer: string) => {
    const entry: KnowledgeEntry = {
      id: sanitizeId(`faq-${Date.now().toString(36)}`),
      ownerId: user?.uid || 'local-preview',
      title: question.slice(0, LIMITS.KB_TITLE_MAX),
      category: 'General',
      content: answer.slice(0, LIMITS.KB_CONTENT_MAX),
      keywords: [],
    };
    setKnowledgeByBot((prev) => ({
      ...prev,
      [activeBot.id]: [entry, ...(prev[activeBot.id] || [])],
    }));
    if (user && cloudBotIds.has(activeBot.id)) {
      await saveKnowledgeEntry(user.uid, activeBot.id, entry, true);
    }
    showNotice('FAQ added.');
  };

  const handleDeleteFaq = async (id: string) => {
    setKnowledgeByBot((prev) => ({
      ...prev,
      [activeBot.id]: (prev[activeBot.id] || []).filter((f) => f.id !== id),
    }));
    if (user && cloudBotIds.has(activeBot.id)) {
      await deleteKnowledgeEntry(activeBot.id, id);
    }
    showNotice('FAQ removed.');
  };

  const handleSendPreviewMessage = async (text: string) => {
    const clean = text.trim();
    if (!clean || previewSending) return;
    setPreviewError(null);
    setPreviewSending(true);

    const existing = previewMessagesByBot[activeBot.id] || [greetingMsg(activeBot)];
    const userMsg: ChatMessage = {
      id: `wu-${Date.now().toString(36)}`,
      role: 'user',
      content: clean,
      createdAt: new Date().toISOString(),
    };
    const nextHistory = [...existing, userMsg];
    setPreviewMessagesByBot((prev) => ({ ...prev, [activeBot.id]: nextHistory }));

    if (!backendAvailable && !geminiApiKey) {
      setPreviewSending(false);
      setKeyDraft(geminiApiKey);
      setShowKeyModal(true);
      setPreviewError('Add your free Gemini API key to test this support bot.');
      return;
    }

    try {
      let data: {
        reply?: string;
        shouldEscalate?: boolean;
        escalationReason?: string;
        quickReplies?: string[];
      };

      if (!backendAvailable || geminiApiKey) {
        data = await runDirectGeminiSupport({
          apiKey: geminiApiKey,
          bot: {
            name: activeBot.name,
            brandName: activeBot.brandName,
            industry: activeBot.industry,
            systemPrompt: activeBot.systemPrompt,
            escalationEmail: activeBot.escalationEmail,
          },
          knowledge: activeFaqs.map((k) => ({
            title: k.title,
            category: k.category,
            content: k.content,
          })),
          messages: nextHistory,
          deviceType: device,
        });
      } else {
        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bot: {
              name: activeBot.name,
              brandName: activeBot.brandName,
              industry: activeBot.industry,
              systemPrompt: activeBot.systemPrompt,
              escalationEmail: activeBot.escalationEmail,
            },
            knowledge: activeFaqs.map((k) => ({
              title: k.title,
              category: k.category,
              content: k.content,
            })),
            messages: nextHistory.map((m) => ({ role: m.role, content: m.content })),
            deviceType: device,
            visitorPage: `https://${activeBot.domain}`,
          }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Could not reach support AI.');
        data = json;
      }

      setPreviewMessagesByBot((prev) => ({
        ...prev,
        [activeBot.id]: [
          ...nextHistory,
          {
            id: `wa-${Date.now().toString(36)}`,
            role: 'assistant',
            content: String(data.reply || 'How else can I help?'),
            shouldEscalate: Boolean(data.shouldEscalate),
            escalationReason: typeof data.escalationReason === 'string' ? data.escalationReason : '',
            quickReplies: Array.isArray(data.quickReplies) ? data.quickReplies : [],
            createdAt: new Date().toISOString(),
          },
        ],
      }));
    } catch (err: unknown) {
      setPreviewError(err instanceof Error ? err.message : 'Unable to reply.');
    } finally {
      setPreviewSending(false);
    }
  };

  const handleResetPreview = () => {
    setPreviewError(null);
    setPreviewMessagesByBot((prev) => ({
      ...prev,
      [activeBot.id]: [greetingMsg(activeBot)],
    }));
  };

  return (
    <div className="min-h-screen flex bg-[var(--bg-app)] text-[var(--ink-primary)]">
      {/* Minimal Desktop Sidebar */}
      <aside className="hidden lg:flex flex-col w-[248px] shrink-0 border-r border-[var(--border-subtle)] bg-[var(--bg-sidebar)] sticky top-0 h-screen">
        <div className="h-14 px-4 flex items-center justify-between border-b border-[var(--border-subtle)] shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('chat')}
            className="font-semibold text-base tracking-tight text-[var(--ink-strong)]"
          >
            Deebot AI
          </button>
          <button
            type="button"
            onClick={handleNewGeneralChat}
            title="New chat"
            aria-label="New chat"
            className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--ink-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--ink-strong)]"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        <nav className="p-2.5 space-y-0.5 shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('chat')}
            className={`w-full h-9 px-3 rounded-lg text-sm font-medium flex items-center gap-2.5 transition-colors ${
              activeTab === 'chat'
                ? 'bg-[var(--surface-elevated)] text-[var(--ink-strong)]'
                : 'text-[var(--ink-secondary)] hover:bg-[var(--surface-card)] hover:text-[var(--ink-strong)]'
            }`}
          >
            <MessageSquare className="w-4 h-4 shrink-0" />
            <span>AI Chat</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('support')}
            className={`w-full h-9 px-3 rounded-lg text-sm font-medium flex items-center gap-2.5 transition-colors ${
              activeTab === 'support'
                ? 'bg-[var(--surface-elevated)] text-[var(--ink-strong)]'
                : 'text-[var(--ink-secondary)] hover:bg-[var(--surface-card)] hover:text-[var(--ink-strong)]'
            }`}
          >
            <Headset className="w-4 h-4 shrink-0" />
            <span>Support Bots</span>
          </button>
        </nav>

        <div className="flex-1 overflow-y-auto thin-scrollbar px-2.5 pt-3 border-t border-[var(--border-subtle)]">
          <div className="px-2.5 pb-1.5 text-[11px] font-medium text-[var(--ink-muted)]">
            Recent
          </div>
          {generalThreads.length === 0 ? (
            <p className="px-2.5 text-xs text-[var(--ink-muted)]">No chats yet</p>
          ) : (
            <div className="space-y-0.5">
              {generalThreads.map((t) => (
                <div
                  key={t.id}
                  className={`group flex items-center rounded-lg ${
                    activeTab === 'chat' && activeThreadId === t.id
                      ? 'bg-[var(--surface-elevated)]'
                      : 'hover:bg-[var(--surface-card)]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setActiveThreadId(t.id);
                      setChatError(null);
                      setActiveTab('chat');
                    }}
                    className="flex-1 min-w-0 px-2.5 py-2 text-left text-xs text-[var(--ink-primary)] truncate"
                  >
                    {t.title}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteThread(t.id)}
                    aria-label="Delete chat"
                    className="opacity-0 group-hover:opacity-100 p-1.5 text-[var(--ink-muted)] hover:text-rose-400 transition-opacity shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="p-2.5 border-t border-[var(--border-subtle)] space-y-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              setKeyDraft(geminiApiKey);
              setShowKeyModal(true);
            }}
            className="w-full h-9 px-3 rounded-lg text-xs font-medium text-[var(--ink-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--ink-strong)] flex items-center justify-between gap-2"
          >
            <span className="inline-flex items-center gap-2">
              <KeyRound className="w-4 h-4" />
              <span>Gemini API key</span>
            </span>
            <span className={`text-[10px] ${geminiApiKey ? 'text-emerald-400' : 'text-[var(--ink-muted)]'}`}>
              {geminiApiKey ? 'Saved' : backendAvailable ? 'Server' : 'Setup'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setDarkMode((v) => !v)}
            className="w-full h-9 px-3 rounded-lg text-xs font-medium text-[var(--ink-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--ink-strong)] flex items-center gap-2"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            <span>{darkMode ? 'Light mode' : 'Dark mode'}</span>
          </button>

          {user ? (
            <div className="px-3 py-2 rounded-lg bg-[var(--surface-card)] flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-medium text-[var(--ink-strong)] truncate">
                  {user.displayName || 'Synced'}
                </div>
                <div className="text-[10px] text-emerald-400 truncate">
                  {storageMode === 'firestore' ? 'Cloud Firestore live' : 'Cloud account synced'}
                </div>
              </div>
              <button
                type="button"
                onClick={handleSignOut}
                aria-label="Sign out"
                className="p-1 text-[var(--ink-muted)] hover:text-[var(--ink-strong)]"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleSignIn}
              disabled={authBusy}
              className="w-full h-9 px-3 rounded-lg border border-[var(--border-strong)] text-xs font-medium text-[var(--ink-primary)] hover:bg-[var(--surface-elevated)] flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>{authBusy ? 'Signing in...' : 'Sign in for cloud sync'}</span>
            </button>
          )}
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-13 lg:h-14 px-4 sm:px-6 border-b border-[var(--border-subtle)] bg-[var(--bg-app)]/95 backdrop-blur-sm flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Menu"
              className="lg:hidden w-9 h-9 rounded-lg flex items-center justify-center text-[var(--ink-secondary)] hover:bg-[var(--surface-elevated)]"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="font-semibold text-sm lg:text-[15px] text-[var(--ink-strong)] truncate">
              {activeTab === 'chat' ? 'Deebot AI' : 'Support Bots'}
            </span>
          </div>

          <button
            type="button"
            onClick={handleNewGeneralChat}
            className="lg:hidden h-9 px-2.5 rounded-lg text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-strong)] inline-flex items-center gap-1"
          >
            <Plus className="w-4 h-4" />
            <span>New</span>
          </button>
        </header>

        <main
          className={`flex-1 px-4 sm:px-6 w-full mx-auto ${
            activeTab === 'chat' ? 'pt-2 pb-20 lg:pb-4' : 'py-5 pb-24 lg:pb-10'
          }`}
        >
          {notice && (
            <div className="max-w-3xl mx-auto mb-3 px-3.5 py-2 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-card)] text-xs font-medium text-[var(--ink-strong)] flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2">
                <Check className="w-3.5 h-3.5 text-emerald-500" />
                {notice}
              </span>
              <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss">
                <X className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
              </button>
            </div>
          )}

          {activeTab === 'chat' ? (
            <DeebotChatDashboard
              messages={activeChatMessages}
              sending={chatSending}
              error={chatError}
              speed={speed}
              useWebSearch={useWebSearch}
              onSpeedChange={setSpeed}
              onToggleWebSearch={() => setUseWebSearch((v) => !v)}
              onSendMessage={handleSendGeneralMessage}
              onStopGenerating={() => streamAbortRef.current?.abort()}
              onRetry={handleRetryGeneralChat}
            />
          ) : (
            <SupportBotsDashboard
              bots={bots}
              bot={activeBot}
              features={activeFeatures}
              faqs={activeFaqs}
              device={device}
              onDeviceChange={setDevice}
              onSelectBot={(id) => {
                setActiveBotId(id);
                setPreviewError(null);
              }}
              onUpdateBot={handleUpdateBot}
              onUpdateFeatures={handleUpdateFeatures}
              onSaveBot={handleSaveBot}
              onCreateNewBot={() => setShowNewBot(true)}
              onDeleteBot={handleDeleteBot}
              saving={savingBot}
              onAddFaq={handleAddFaq}
              onDeleteFaq={handleDeleteFaq}
              messages={activePreviewMessages}
              sending={previewSending}
              error={previewError}
              onSendMessage={handleSendPreviewMessage}
              onResetPreview={handleResetPreview}
              isSignedIn={Boolean(user)}
              onRequestSignIn={handleSignIn}
              conversations={conversations}
              conversationsLoading={conversationsLoading}
              selectedConversationId={selectedConversationId}
              selectedConversationMessages={selectedConversationMessages}
              onRefreshConversations={refreshConversations}
              onSelectConversation={handleSelectConversation}
              onUpdateConversationStatus={handleUpdateConversationStatus}
              onDeleteConversation={handleDeleteConversation}
            />
          )}
        </main>
      </div>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div className="fixed inset-0 bg-black/60" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative w-[80vw] max-w-[290px] h-full bg-[var(--bg-sidebar)] border-r border-[var(--border-subtle)] p-4 flex flex-col gap-4 z-10 overflow-y-auto">
            <div className="flex items-center justify-between pb-2 border-b border-[var(--border-subtle)]">
              <span className="font-semibold text-base text-[var(--ink-strong)]">Deebot AI</span>
              <button type="button" onClick={() => setMobileMenuOpen(false)} aria-label="Close">
                <X className="w-5 h-5 text-[var(--ink-secondary)]" />
              </button>
            </div>

            <div className="flex-1 space-y-1 overflow-y-auto">
              <div className="text-[11px] font-medium text-[var(--ink-muted)] px-1 pb-1">
                Recent chats
              </div>
              {generalThreads.length === 0 ? (
                <p className="text-xs text-[var(--ink-muted)] px-1">No chats yet</p>
              ) : (
                generalThreads.map((t) => (
                  <div key={t.id} className="flex items-center gap-1 rounded-lg hover:bg-[var(--surface-card)]">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveThreadId(t.id);
                        setActiveTab('chat');
                        setMobileMenuOpen(false);
                      }}
                      className="flex-1 min-w-0 px-2 py-2 text-left text-xs text-[var(--ink-primary)] truncate"
                    >
                      {t.title}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteThread(t.id)}
                      aria-label="Delete chat"
                      className="p-1.5 text-[var(--ink-muted)] hover:text-rose-400"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="pt-3 border-t border-[var(--border-subtle)] space-y-2">
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  setKeyDraft(geminiApiKey);
                  setShowKeyModal(true);
                }}
                className="w-full h-9 px-3 rounded-lg bg-[var(--surface-card)] text-xs font-medium flex items-center justify-between gap-2"
              >
                <span className="inline-flex items-center gap-2">
                  <KeyRound className="w-4 h-4" />
                  <span>Gemini API key</span>
                </span>
                <span className={`text-[10px] ${geminiApiKey ? 'text-emerald-400' : 'text-[var(--ink-muted)]'}`}>
                  {geminiApiKey ? 'Saved' : backendAvailable ? 'Server' : 'Setup'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setDarkMode((v) => !v)}
                className="w-full h-9 px-3 rounded-lg bg-[var(--surface-card)] text-xs font-medium flex items-center gap-2"
              >
                {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
                <span>{darkMode ? 'Light mode' : 'Dark mode'}</span>
              </button>

              {user ? (
                <button
                  type="button"
                  onClick={handleSignOut}
                  className="w-full h-9 px-3 rounded-lg border border-[var(--border-subtle)] text-xs font-medium flex items-center justify-center gap-2"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Sign out</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSignIn}
                  className="w-full h-9 px-3 rounded-lg border border-[var(--border-strong)] text-xs font-medium flex items-center justify-center gap-2"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Sign in for cloud sync</span>
                </button>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* Mobile 2-Tab Bottom Bar */}
      <nav
        aria-label="Mobile navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-[var(--bg-app)]/95 backdrop-blur-md border-t border-[var(--border-subtle)] grid grid-cols-2 h-16 pb-safe"
      >
        <button
          type="button"
          onClick={() => setActiveTab('chat')}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-xs font-medium ${
            activeTab === 'chat' ? 'text-[var(--ink-strong)]' : 'text-[var(--ink-muted)]'
          }`}
        >
          <MessageSquare className="w-5 h-5" />
          <span>AI Chat</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('support')}
          className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 text-xs font-medium ${
            activeTab === 'support' ? 'text-[var(--ink-strong)]' : 'text-[var(--ink-muted)]'
          }`}
        >
          <Headset className="w-5 h-5" />
          <span>Support Bots</span>
        </button>
      </nav>

      {/* New Bot Modal */}
      {showNewBot && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateBot}
            className="w-full max-w-sm rounded-xl border border-[var(--border-strong)] bg-[var(--surface-card)] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[var(--ink-strong)]">New support bot</h3>
              <button type="button" onClick={() => setShowNewBot(false)} aria-label="Close">
                <X className="w-4 h-4 text-[var(--ink-muted)]" />
              </button>
            </div>

            <div className="space-y-3">
              <input
                type="text"
                required
                value={newName}
                maxLength={LIMITS.BOT_NAME_MAX}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Bot name"
                className="w-full h-10 px-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] text-sm outline-none"
              />
              <input
                type="text"
                required
                value={newBrand}
                maxLength={LIMITS.BRAND_NAME_MAX}
                onChange={(e) => setNewBrand(e.target.value)}
                placeholder="Website name"
                className="w-full h-10 px-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] text-sm outline-none"
              />
              <input
                type="text"
                value={newDomain}
                maxLength={LIMITS.DOMAIN_MAX}
                onChange={(e) => setNewDomain(e.target.value)}
                placeholder="Domain (optional)"
                className="w-full h-10 px-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] text-sm font-mono outline-none"
              />
              <select
                value={newStyle}
                onChange={(e) => setNewStyle(e.target.value as IndustryKey)}
                className="w-full h-10 px-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] text-sm outline-none"
              >
                <option value="ecommerce">Online Store</option>
                <option value="saas">App / Software</option>
                <option value="hospitality">Booking / Service</option>
                <option value="custom">Any Website</option>
              </select>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowNewBot(false)}
                className="h-9 px-3.5 rounded-lg text-xs font-medium text-[var(--ink-secondary)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingBot || !newName.trim() || !newBrand.trim()}
                className="h-9 px-4 rounded-lg bg-[var(--ink-strong)] text-[var(--bg-app)] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-45"
              >
                {creatingBot && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Create</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Gemini API Key Modal (for GitHub Pages / Direct browser mode) */}
      {showKeyModal && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveGeminiKey(keyDraft);
              setGeminiApiKey(keyDraft.trim());
              setChatError(null);
              setPreviewError(null);
              setShowKeyModal(false);
              showNotice(keyDraft.trim() ? 'Gemini API key saved in your browser.' : 'API key cleared.');
            }}
            className="w-full max-w-md rounded-xl border border-[var(--border-strong)] bg-[var(--surface-card)] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-[var(--ink-strong)]">Gemini API Key</h3>
              <button type="button" onClick={() => setShowKeyModal(false)} aria-label="Close">
                <X className="w-4 h-4 text-[var(--ink-muted)]" />
              </button>
            </div>

            <p className="text-xs leading-relaxed text-[var(--ink-secondary)]">
              On GitHub Pages, Deebot AI calls Google Gemini directly from your browser for fast ChatGPT-style streaming. Your key is stored <strong>only</strong> in your browser&apos;s local storage and is never uploaded to GitHub.
            </p>

            <div className="space-y-2">
              <input
                type="password"
                value={keyDraft}
                onChange={(e) => setKeyDraft(e.target.value)}
                placeholder="AIza..."
                className="w-full h-10 px-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] text-sm font-mono outline-none focus:border-[var(--accent)]"
              />
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-[var(--accent)] hover:underline"
              >
                <span>Get a free Gemini API key</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              {geminiApiKey ? (
                <button
                  type="button"
                  onClick={() => {
                    saveGeminiKey('');
                    setGeminiApiKey('');
                    setKeyDraft('');
                    showNotice('API key removed.');
                  }}
                  className="h-9 px-3 rounded-lg text-xs font-medium text-rose-400 hover:bg-rose-500/10"
                >
                  Clear key
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowKeyModal(false)}
                  className="h-9 px-3.5 rounded-lg text-xs font-medium text-[var(--ink-secondary)]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="h-9 px-4 rounded-lg bg-[var(--ink-strong)] text-[var(--bg-app)] text-xs font-semibold"
                >
                  Save key
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
