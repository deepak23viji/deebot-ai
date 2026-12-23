import React, { useMemo, useRef, useState } from 'react';
import {
  Copy,
  Check,
  Send,
  X,
  MessageSquare,
  Plus,
  Loader2,
  Save,
  Trash2,
  RotateCcw,
  AlertCircle,
  Monitor,
  Smartphone,
  Inbox,
  RefreshCw,
  LogIn,
} from 'lucide-react';
import {
  BotFeatures,
  ChatbotConfig,
  ChatMessage,
  ConversationSummary,
  IndustryKey,
  KnowledgeEntry,
  LIMITS,
  PreviewDevice,
} from '../types';
import { BOT_COLOR_SWATCHES, WEBSITE_STYLES } from '../presets';

interface SupportBotsDashboardProps {
  bots: ChatbotConfig[];
  bot: ChatbotConfig;
  features: BotFeatures;
  faqs: KnowledgeEntry[];
  device: PreviewDevice;
  onDeviceChange: (device: PreviewDevice) => void;
  onSelectBot: (botId: string) => void;
  onUpdateBot: (patch: Partial<ChatbotConfig>) => void;
  onUpdateFeatures: (patch: Partial<BotFeatures>) => void;
  onSaveBot: () => Promise<void>;
  onCreateNewBot: () => void;
  onDeleteBot: () => void;
  saving: boolean;
  onAddFaq: (question: string, answer: string) => Promise<void>;
  onDeleteFaq: (id: string) => Promise<void>;
  messages: ChatMessage[];
  sending: boolean;
  error: string | null;
  onSendMessage: (text: string) => void;
  onResetPreview: () => void;
  isSignedIn: boolean;
  onRequestSignIn: () => void;
  conversations: ConversationSummary[];
  conversationsLoading: boolean;
  selectedConversationId: string | null;
  selectedConversationMessages: ChatMessage[];
  onRefreshConversations: () => void;
  onSelectConversation: (convId: string) => void;
  onUpdateConversationStatus: (convId: string, status: ConversationSummary['status']) => void;
  onDeleteConversation: (convId: string) => void;
}

export const SupportBotsDashboard: React.FC<SupportBotsDashboardProps> = ({
  bots,
  bot,
  features,
  faqs,
  device,
  onDeviceChange,
  onSelectBot,
  onUpdateBot,
  onUpdateFeatures,
  onSaveBot,
  onCreateNewBot,
  onDeleteBot,
  saving,
  onAddFaq,
  onDeleteFaq,
  messages,
  sending,
  error,
  onSendMessage,
  onResetPreview,
  isSignedIn,
  onRequestSignIn,
  conversations,
  conversationsLoading,
  selectedConversationId,
  selectedConversationMessages,
  onRefreshConversations,
  onSelectConversation,
  onUpdateConversationStatus,
  onDeleteConversation,
}) => {
  const [open, setOpen] = useState(true);
  const [draft, setDraft] = useState('');
  const [copied, setCopied] = useState(false);
  const [faqQ, setFaqQ] = useState('');
  const [faqA, setFaqA] = useState('');
  const [addingFaq, setAddingFaq] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);

  const styleInfo = WEBSITE_STYLES[bot.industry] || WEBSITE_STYLES.custom;
  const accent = /^#[0-9a-fA-F]{6}$/.test(bot.primaryColor) ? bot.primaryColor : '#2563EB';
  const isWidgetDark = bot.themeMode !== 'light';
  const origin =
    typeof window !== 'undefined' ? window.location.origin : 'https://your-domain.com';

  const embedCode = useMemo(
    () =>
      `<script src="${origin}/api/embed.js" data-bot-id="${bot.id}" data-name="${bot.name.replace(/"/g, '&quot;')}" data-brand="${bot.brandName.replace(/"/g, '&quot;')}" data-color="${accent}" data-theme="${isWidgetDark ? 'dark' : 'light'}" data-position="${bot.position}" data-label="${bot.launcherLabel.replace(/"/g, '&quot;')}" async></script>`,
    [origin, bot.id, bot.name, bot.brandName, accent, isWidgetDark, bot.position, bot.launcherLabel]
  );

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(embedCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const handleAddFaq = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!faqQ.trim() || !faqA.trim() || addingFaq) return;
    setAddingFaq(true);
    try {
      await onAddFaq(faqQ.trim(), faqA.trim());
      setFaqQ('');
      setFaqA('');
    } finally {
      setAddingFaq(false);
    }
  };

  const handleSend = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draft.trim();
    if (!clean || sending) return;
    setDraft('');
    onSendMessage(clean);
    setTimeout(() => endRef.current?.scrollIntoView({ behavior: 'smooth' }), 60);
  };

  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
  const quickReplies = features.showQuickReplies
    ? lastAssistant?.quickReplies && lastAssistant.quickReplies.length > 0
      ? lastAssistant.quickReplies.slice(0, 3)
      : bot.quickReplies.slice(0, 3)
    : [];

  return (
    <div className="space-y-6 max-w-6xl mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[var(--border-subtle)]">
        <div className="space-y-1">
          <h1 className="text-2xl font-semibold tracking-tight text-[var(--ink-strong)]">
            Support Bots
          </h1>
          <p className="text-sm text-[var(--ink-secondary)]">
            Customize a cloud support chatbot for your website, preview it live, and copy the embed script.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={bot.id}
            onChange={(e) => onSelectBot(e.target.value)}
            aria-label="Choose website bot"
            className="h-10 px-3 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-input)] text-sm font-medium outline-none"
          >
            {bots.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} — {b.brandName}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onCreateNewBot}
            className="h-10 px-3.5 rounded-lg border border-[var(--border-strong)] bg-[var(--surface-card)] hover:bg-[var(--surface-elevated)] text-sm font-medium text-[var(--ink-strong)] inline-flex items-center gap-1.5"
          >
            <Plus className="w-4 h-4" />
            <span>New</span>
          </button>

          <button
            type="button"
            onClick={onSaveBot}
            disabled={saving}
            className="h-10 px-4 rounded-lg bg-[var(--ink-strong)] text-[var(--bg-app)] text-sm font-semibold inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            <span>Save</span>
          </button>

          {bots.length > 1 && (
            <button
              type="button"
              onClick={onDeleteBot}
              title="Delete bot"
              aria-label="Delete bot"
              className="h-10 w-10 rounded-lg border border-[var(--border-subtle)] flex items-center justify-center text-[var(--ink-secondary)] hover:text-rose-400"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      {/* Main 2-Column Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Configuration */}
        <div className="lg:col-span-5 space-y-5">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[var(--ink-strong)]">Configuration</h2>

            <div className="grid grid-cols-2 gap-2">
              {(['ecommerce', 'saas', 'hospitality', 'custom'] as IndustryKey[]).map((key) => {
                const info = WEBSITE_STYLES[key];
                const active = bot.industry === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() =>
                      onUpdateBot({
                        industry: key,
                        greeting: info.defaultGreeting,
                        quickReplies: info.defaultQuickReplies,
                      })
                    }
                    className={`h-9 px-3 rounded-lg text-xs font-medium border transition-colors ${
                      active
                        ? 'bg-[var(--ink-strong)] text-[var(--bg-app)] border-[var(--ink-strong)]'
                        : 'bg-[var(--surface-input)] text-[var(--ink-secondary)] border-[var(--border-subtle)] hover:text-[var(--ink-strong)]'
                    }`}
                  >
                    {info.label}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-[var(--ink-secondary)]">Bot name</label>
                <input
                  type="text"
                  value={bot.name}
                  maxLength={LIMITS.BOT_NAME_MAX}
                  onChange={(e) => onUpdateBot({ name: e.target.value })}
                  className="w-full h-10 px-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] text-sm outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-[var(--ink-secondary)]">Website name</label>
                <input
                  type="text"
                  value={bot.brandName}
                  maxLength={LIMITS.BRAND_NAME_MAX}
                  onChange={(e) => onUpdateBot({ brandName: e.target.value })}
                  className="w-full h-10 px-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] text-sm outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-xs font-medium text-[var(--ink-secondary)]">Domain</label>
                <input
                  type="text"
                  value={bot.domain}
                  maxLength={LIMITS.DOMAIN_MAX}
                  onChange={(e) => onUpdateBot({ domain: e.target.value })}
                  className="w-full h-10 px-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] text-sm font-mono outline-none focus:border-[var(--accent)]"
                />
              </div>
              <div className="space-y-1">
                <label className="text-xs font-medium text-[var(--ink-secondary)]">Support email</label>
                <input
                  type="email"
                  value={bot.escalationEmail}
                  maxLength={LIMITS.EMAIL_MAX}
                  onChange={(e) => onUpdateBot({ escalationEmail: e.target.value })}
                  className="w-full h-10 px-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] text-sm font-mono outline-none focus:border-[var(--accent)]"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-[var(--ink-secondary)]">Greeting</label>
              <input
                type="text"
                value={bot.greeting}
                maxLength={LIMITS.GREETING_MAX}
                onChange={(e) => onUpdateBot({ greeting: e.target.value })}
                className="w-full h-10 px-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] text-sm outline-none focus:border-[var(--accent)]"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-medium text-[var(--ink-secondary)]">
                Business info & instructions
              </label>
              <textarea
                rows={3}
                value={bot.systemPrompt}
                maxLength={LIMITS.SYSTEM_PROMPT_MAX}
                onChange={(e) => onUpdateBot({ systemPrompt: e.target.value })}
                placeholder="Opening hours, delivery policy, pricing, or refund rules..."
                className="w-full px-3 py-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] text-sm outline-none resize-y focus:border-[var(--accent)]"
              />
            </div>

            <div className="pt-3 border-t border-[var(--border-subtle)] space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[var(--ink-secondary)]">Accent color</span>
                <div className="flex items-center gap-2">
                  {BOT_COLOR_SWATCHES.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => onUpdateBot({ primaryColor: hex })}
                      style={{ backgroundColor: hex }}
                      aria-label={`Color ${hex}`}
                      className={`w-6 h-6 rounded-full ${
                        accent.toLowerCase() === hex.toLowerCase()
                          ? 'ring-2 ring-offset-2 ring-[var(--ink-strong)] ring-offset-[var(--surface-card)]'
                          : 'opacity-80 hover:opacity-100'
                      }`}
                    />
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <select
                  value={bot.position}
                  aria-label="Corner"
                  onChange={(e) =>
                    onUpdateBot({
                      position: e.target.value === 'bottom-left' ? 'bottom-left' : 'bottom-right',
                    })
                  }
                  className="h-9 px-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] text-xs outline-none"
                >
                  <option value="bottom-right">Right</option>
                  <option value="bottom-left">Left</option>
                </select>
                <select
                  value={isWidgetDark ? 'dark' : 'light'}
                  aria-label="Widget theme"
                  onChange={(e) =>
                    onUpdateBot({ themeMode: e.target.value === 'light' ? 'light' : 'dark' })
                  }
                  className="h-9 px-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] text-xs outline-none"
                >
                  <option value="dark">Dark</option>
                  <option value="light">Light</option>
                </select>
                <input
                  type="text"
                  value={bot.launcherLabel}
                  maxLength={LIMITS.LAUNCHER_LABEL_MAX}
                  onChange={(e) => onUpdateBot({ launcherLabel: e.target.value })}
                  placeholder="Label"
                  className="h-9 px-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] text-xs outline-none"
                />
              </div>

              <div className="space-y-2 pt-1">
                <label className="flex items-center justify-between text-xs text-[var(--ink-primary)] cursor-pointer">
                  <span>Show quick reply buttons</span>
                  <input
                    type="checkbox"
                    checked={features.showQuickReplies}
                    onChange={(e) => onUpdateFeatures({ showQuickReplies: e.target.checked })}
                    className="w-4 h-4 accent-blue-500"
                  />
                </label>
                <label className="flex items-center justify-between text-xs text-[var(--ink-primary)] cursor-pointer">
                  <span>Email handoff when human help needed</span>
                  <input
                    type="checkbox"
                    checked={features.enableHandoff}
                    onChange={(e) => onUpdateFeatures({ enableHandoff: e.target.checked })}
                    className="w-4 h-4 accent-blue-500"
                  />
                </label>
              </div>
            </div>
          </div>

          {/* FAQs */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-5 space-y-3">
            <h2 className="text-sm font-semibold text-[var(--ink-strong)]">
              FAQs ({faqs.length})
            </h2>
            <form onSubmit={handleAddFaq} className="space-y-2">
              <input
                type="text"
                value={faqQ}
                maxLength={LIMITS.KB_TITLE_MAX}
                onChange={(e) => setFaqQ(e.target.value)}
                placeholder="Question"
                className="w-full h-10 px-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] text-sm outline-none"
              />
              <div className="flex gap-2">
                <input
                  type="text"
                  value={faqA}
                  maxLength={LIMITS.KB_CONTENT_MAX}
                  onChange={(e) => setFaqA(e.target.value)}
                  placeholder="Answer"
                  className="flex-1 h-10 px-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] text-sm outline-none"
                />
                <button
                  type="submit"
                  disabled={addingFaq || !faqQ.trim() || !faqA.trim()}
                  className="h-10 px-4 rounded-lg bg-[var(--ink-strong)] text-[var(--bg-app)] text-sm font-medium disabled:opacity-40"
                >
                  Add
                </button>
              </div>
            </form>

            {faqs.length > 0 && (
              <div className="divide-y divide-[var(--border-subtle)] pt-1">
                {faqs.map((faq) => (
                  <div key={faq.id} className="py-2.5 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-[var(--ink-strong)]">{faq.title}</div>
                      <div className="text-xs text-[var(--ink-secondary)] mt-0.5">{faq.content}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteFaq(faq.id)}
                      aria-label="Delete FAQ"
                      className="p-1.5 text-[var(--ink-muted)] hover:text-rose-400 shrink-0"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Live Preview & Embed Code */}
        <div className="lg:col-span-7 space-y-5">
          <div className="flex items-center justify-between gap-3">
            <div className="inline-flex p-1 rounded-lg bg-[var(--surface-card)] border border-[var(--border-subtle)]">
              <button
                type="button"
                onClick={() => onDeviceChange('desktop')}
                className={`h-8 px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 ${
                  device === 'desktop'
                    ? 'bg-[var(--surface-elevated)] text-[var(--ink-strong)]'
                    : 'text-[var(--ink-secondary)]'
                }`}
              >
                <Monitor className="w-3.5 h-3.5" />
                <span>Desktop</span>
              </button>
              <button
                type="button"
                onClick={() => onDeviceChange('android')}
                className={`h-8 px-3 rounded-md text-xs font-medium inline-flex items-center gap-1.5 ${
                  device === 'android'
                    ? 'bg-[var(--surface-elevated)] text-[var(--ink-strong)]'
                    : 'text-[var(--ink-secondary)]'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>Android</span>
              </button>
            </div>

            <div className="flex items-center gap-3 text-xs">
              <button
                type="button"
                onClick={onResetPreview}
                className="text-[var(--ink-secondary)] hover:text-[var(--ink-strong)] inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
              <button
                type="button"
                onClick={() => setOpen((v) => !v)}
                className="font-medium text-[var(--ink-strong)] hover:underline"
              >
                {open ? 'Minimize' : 'Open'}
              </button>
            </div>
          </div>

          <div className={device === 'android' ? 'flex justify-center' : ''}>
            <div
              className={`relative overflow-hidden border ${
                isWidgetDark
                  ? 'bg-[#090B0F] text-white border-[#262B38]'
                  : 'bg-[#F8FAFC] text-slate-900 border-slate-300'
              } ${
                device === 'android'
                  ? 'w-full max-w-[356px] h-[560px] rounded-[28px] border-[6px] border-[#262B38]'
                  : 'w-full h-[500px] rounded-xl'
              }`}
            >
              <div
                className={`h-11 px-4 border-b flex items-center justify-between text-xs ${
                  isWidgetDark ? 'border-[#1E222D]' : 'border-slate-200'
                }`}
              >
                <span className="font-semibold truncate">{bot.brandName || styleInfo.brand}</span>
                <span className="font-mono opacity-60 truncate max-w-[160px]">{bot.domain}</span>
              </div>

              <div className="p-6 space-y-3">
                <h3 className="text-xl font-semibold">{styleInfo.headline}</h3>
                <p className={`text-sm max-w-sm ${isWidgetDark ? 'text-slate-400' : 'text-slate-600'}`}>
                  {styleInfo.subtitle}
                </p>
              </div>

              {open && (
                <div
                  className={`absolute z-20 flex flex-col border shadow-2xl overflow-hidden ${
                    isWidgetDark
                      ? 'bg-[#0B0D11] text-slate-100 border-[#262B38]'
                      : 'bg-white text-slate-900 border-slate-200'
                  } ${
                    device === 'android'
                      ? 'inset-0'
                      : `bottom-16 ${bot.position === 'bottom-left' ? 'left-4' : 'right-4'} w-[340px] h-[400px] rounded-2xl`
                  }`}
                >
                  <div
                    style={{ backgroundColor: accent }}
                    className="px-4 py-3 text-white flex items-center justify-between shrink-0"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-semibold truncate">{bot.name}</div>
                      <div className="text-xs opacity-85 truncate">{bot.brandName}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      aria-label="Close chat"
                      className="p-1 rounded hover:bg-white/20"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div
                    className={`flex-1 overflow-y-auto thin-scrollbar p-3.5 space-y-2.5 ${
                      isWidgetDark ? 'bg-[#08090C]' : 'bg-slate-50'
                    }`}
                  >
                    {messages.map((m) => (
                      <div
                        key={m.id}
                        className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                      >
                        <div
                          style={m.role === 'user' ? { backgroundColor: accent } : undefined}
                          className={`max-w-[85%] px-3 py-2 rounded-xl text-sm leading-relaxed whitespace-pre-wrap ${
                            m.role === 'user'
                              ? 'text-white'
                              : isWidgetDark
                                ? 'bg-[#141720] border border-[#262B38] text-slate-100'
                                : 'bg-white border border-slate-200 text-slate-800'
                          }`}
                        >
                          {m.content}
                        </div>
                        {features.enableHandoff && m.shouldEscalate && (
                          <div className="mt-1 px-2.5 py-1.5 rounded-lg bg-amber-500/15 border border-amber-500/30 text-xs text-amber-300">
                            Email {bot.escalationEmail || 'support@yourwebsite.com'}
                          </div>
                        )}
                      </div>
                    ))}
                    {sending && (
                      <div className="flex items-center gap-1.5 text-xs text-slate-400">
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Typing...</span>
                      </div>
                    )}
                    {error && (
                      <div className="flex items-start gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-2 text-xs text-rose-300">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{error}</span>
                      </div>
                    )}
                    <div ref={endRef} />
                  </div>

                  {quickReplies.length > 0 && !sending && (
                    <div
                      className={`px-3 pt-2 pb-1 flex flex-wrap gap-1.5 border-t ${
                        isWidgetDark ? 'bg-[#08090C] border-[#1E222D]' : 'bg-slate-50 border-slate-200'
                      }`}
                    >
                      {quickReplies.map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => onSendMessage(q)}
                          className={`px-2.5 py-1 text-xs rounded-md border ${
                            isWidgetDark
                              ? 'bg-[#141720] border-[#2A3040] text-slate-200'
                              : 'bg-white border-slate-300 text-slate-700'
                          }`}
                        >
                          {q}
                        </button>
                      ))}
                    </div>
                  )}

                  <form
                    onSubmit={handleSend}
                    className={`p-2 border-t flex gap-1.5 shrink-0 ${
                      isWidgetDark ? 'bg-[#0B0D11] border-[#1E222D]' : 'bg-white border-slate-200'
                    }`}
                  >
                    <input
                      type="text"
                      value={draft}
                      onChange={(e) => setDraft(e.target.value)}
                      placeholder="Test a question..."
                      className={`flex-1 min-w-0 h-9 px-3 rounded-lg border text-sm outline-none ${
                        isWidgetDark
                          ? 'bg-[#141720] border-[#2A3040] text-white'
                          : 'bg-slate-50 border-slate-300 text-slate-900'
                      }`}
                    />
                    <button
                      type="submit"
                      disabled={sending || !draft.trim()}
                      style={{ backgroundColor: accent }}
                      aria-label="Send message"
                      className="h-9 px-3 rounded-lg text-white disabled:opacity-40"
                    >
                      <Send className="w-3.5 h-3.5" />
                    </button>
                  </form>
                </div>
              )}

              {!(device === 'android' && open) && (
                <button
                  type="button"
                  onClick={() => setOpen((v) => !v)}
                  style={{ backgroundColor: accent }}
                  className={`absolute bottom-4 z-30 h-10 px-4 rounded-full text-white text-sm font-medium shadow-lg inline-flex items-center gap-1.5 ${
                    bot.position === 'bottom-left' ? 'left-4' : 'right-4'
                  }`}
                >
                  {open ? <X className="w-4 h-4" /> : <MessageSquare className="w-4 h-4" />}
                  <span>{bot.launcherLabel || 'Support'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Embed Script */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[var(--ink-strong)]">Embed on any website</h2>
                <p className="text-xs text-[var(--ink-secondary)] mt-0.5">
                  Save first, then paste this line before <code className="font-mono">&lt;/body&gt;</code> on your site.
                </p>
              </div>
              <button
                type="button"
                onClick={handleCopy}
                className="h-9 px-3.5 rounded-lg bg-[var(--ink-strong)] text-[var(--bg-app)] text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
              >
                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
            <pre className="p-3 rounded-lg bg-[#08090C] border border-[#222632] text-slate-200 text-xs font-mono overflow-x-auto thin-scrollbar">
              <code>{embedCode}</code>
            </pre>
          </div>

          {/* Cloud Live Inbox (Embedded Website Conversations) */}
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] p-4 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Inbox className="w-4 h-4 text-[var(--ink-secondary)]" />
                <div>
                  <h2 className="text-sm font-semibold text-[var(--ink-strong)]">
                    Cloud Inbox ({isSignedIn ? conversations.length : 0})
                  </h2>
                  <p className="text-xs text-[var(--ink-secondary)]">
                    Live customer conversations captured from your embedded website widget.
                  </p>
                </div>
              </div>

              {isSignedIn && (
                <button
                  type="button"
                  onClick={onRefreshConversations}
                  disabled={conversationsLoading}
                  className="h-8 px-2.5 rounded-lg border border-[var(--border-subtle)] text-xs font-medium text-[var(--ink-secondary)] hover:text-[var(--ink-strong)] inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${conversationsLoading ? 'animate-spin' : ''}`} />
                  <span>Refresh</span>
                </button>
              )}
            </div>

            {!isSignedIn ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-dashed border-[var(--border-strong)] p-3.5">
                <p className="text-xs text-[var(--ink-secondary)]">
                  Sign in with Google to view live embedded chats, sync FAQs, and publish bots to Cloud Firestore.
                </p>
                <button
                  type="button"
                  onClick={onRequestSignIn}
                  className="h-8 px-3 rounded-lg bg-[var(--ink-strong)] text-[var(--bg-app)] text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>Sign in</span>
                </button>
              </div>
            ) : conversations.length === 0 ? (
              <p className="text-xs text-[var(--ink-muted)] py-2">
                {conversationsLoading
                  ? 'Loading conversations...'
                  : 'No embedded customer conversations yet. Chats from your website widget will appear here automatically.'}
              </p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 pt-1">
                <div className="sm:col-span-5 max-h-56 overflow-y-auto thin-scrollbar divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)]">
                  {conversations.map((c) => {
                    const active = c.id === selectedConversationId;
                    const badgeClass =
                      c.status === 'escalated'
                        ? 'text-amber-400 bg-amber-500/10 border-amber-500/30'
                        : c.status === 'resolved'
                          ? 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30'
                          : 'text-blue-400 bg-blue-500/10 border-blue-500/30';
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => onSelectConversation(c.id)}
                        className={`w-full text-left p-2.5 space-y-1 transition-colors ${
                          active ? 'bg-[var(--surface-elevated)]' : 'hover:bg-[var(--surface-elevated)]/60'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[var(--ink-strong)] truncate">
                            {c.visitorName}
                          </span>
                          <span className={`text-[10px] px-1.5 py-0.5 rounded border capitalize ${badgeClass}`}>
                            {c.status}
                          </span>
                        </div>
                        <p className="text-[11px] text-[var(--ink-secondary)] truncate">
                          {c.lastMessagePreview || 'No messages yet'}
                        </p>
                      </button>
                    );
                  })}
                </div>

                <div className="sm:col-span-7 flex flex-col max-h-56 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-input)] overflow-hidden">
                  {selectedConversationId ? (
                    <>
                      <div className="px-3 py-2 border-b border-[var(--border-subtle)] flex items-center justify-between gap-2 shrink-0">
                        <div className="flex items-center gap-1.5">
                          {(['open', 'escalated', 'resolved'] as const).map((st) => {
                            const current = conversations.find((c) => c.id === selectedConversationId)?.status;
                            return (
                              <button
                                key={st}
                                type="button"
                                onClick={() => onUpdateConversationStatus(selectedConversationId, st)}
                                className={`h-6 px-2 rounded text-[11px] font-medium capitalize border ${
                                  current === st
                                    ? 'bg-[var(--ink-strong)] text-[var(--bg-app)] border-[var(--ink-strong)]'
                                    : 'border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-strong)]'
                                }`}
                              >
                                {st}
                              </button>
                            );
                          })}
                        </div>
                        <button
                          type="button"
                          onClick={() => onDeleteConversation(selectedConversationId)}
                          aria-label="Delete conversation"
                          className="p-1 text-[var(--ink-muted)] hover:text-rose-400"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="flex-1 overflow-y-auto thin-scrollbar p-3 space-y-2">
                        {selectedConversationMessages.length === 0 ? (
                          <p className="text-xs text-[var(--ink-muted)]">Loading transcript...</p>
                        ) : (
                          selectedConversationMessages.map((m) => (
                            <div
                              key={m.id}
                              className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                            >
                              <div
                                className={`max-w-[88%] px-2.5 py-1.5 rounded-lg text-xs whitespace-pre-wrap ${
                                  m.role === 'user'
                                    ? 'bg-[var(--user-bubble)] text-[var(--user-bubble-text)]'
                                    : 'bg-[var(--surface-card)] border border-[var(--border-subtle)] text-[var(--ink-primary)]'
                                }`}
                              >
                                {m.content}
                              </div>
                            </div>
                          ))
                        )}
                      </div>
                    </>
                  ) : (
                    <div className="flex-1 flex items-center justify-center p-4 text-xs text-[var(--ink-muted)]">
                      Select a conversation to inspect the transcript.
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
