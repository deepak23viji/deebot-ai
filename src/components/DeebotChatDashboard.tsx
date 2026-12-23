import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  Copy,
  Check,
  RotateCcw,
  Loader2,
  AlertCircle,
  Square,
  Globe,
  Paperclip,
  Volume2,
  VolumeX,
  X,
  FileText,
  Mic,
  MicOff,
} from 'lucide-react';
import { AiSpeedKey, ChatAttachment, ChatMessage } from '../types';
import { GENERAL_CHAT_PROMPTS } from '../presets';
import { MarkdownRenderer } from './MarkdownRenderer';

interface DeebotChatDashboardProps {
  messages: ChatMessage[];
  sending: boolean;
  error: string | null;
  speed: AiSpeedKey;
  useWebSearch: boolean;
  onSpeedChange: (speed: AiSpeedKey) => void;
  onToggleWebSearch: () => void;
  onSendMessage: (text: string, attachments?: ChatAttachment[]) => void;
  onStopGenerating: () => void;
  onRetry: () => void;
}

const ACCEPTED_TYPES =
  'image/png,image/jpeg,image/webp,image/gif,application/pdf,.txt,.csv,.md';

export const DeebotChatDashboard: React.FC<DeebotChatDashboardProps> = ({
  messages,
  sending,
  error,
  speed,
  useWebSearch,
  onSpeedChange,
  onToggleWebSearch,
  onSendMessage,
  onStopGenerating,
  onRetry,
}) => {
  const [input, setInput] = useState('');
  const [attachments, setAttachments] = useState<ChatAttachment[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [listening, setListening] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<{ stop: () => void } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const lastAssistantIdx = (() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].role === 'assistant') return i;
    }
    return -1;
  })();

  useEffect(() => {
    if (messages.length > 0 || sending) {
      endRef.current?.scrollIntoView({ behavior: sending ? 'auto' : 'smooth' });
    }
  }, [messages, sending]);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [input]);

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop();
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const appendFiles = (files: File[]) => {
    setAttachError(null);
    if (files.length === 0) return;

    const remainingSlots = Math.max(0, 4 - attachments.length);
    const chosen = files.slice(0, remainingSlots);

    chosen.forEach((file) => {
      if (file.size > 4.5 * 1024 * 1024) {
        setAttachError(`"${file.name}" is larger than 4.5 MB.`);
        return;
      }

      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        const commaIdx = result.indexOf(',');
        const base64 = commaIdx >= 0 ? result.slice(commaIdx + 1) : '';
        if (!base64) return;

        const mime =
          file.type ||
          (file.name.endsWith('.md')
            ? 'text/markdown'
            : file.name.endsWith('.csv')
              ? 'text/csv'
              : 'text/plain');

        setAttachments((prev) => [
          ...prev,
          {
            name: file.name,
            mimeType: mime,
            data: base64,
            previewUrl: mime.startsWith('image/') ? result : undefined,
          },
        ]);
      };
      reader.readAsDataURL(file);
    });
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    appendFiles(Array.from(e.target.files || []));
    e.target.value = '';
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items || []);
    const pastedFiles = items
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter((f): f is File => Boolean(f));
    if (pastedFiles.length > 0) {
      e.preventDefault();
      appendFiles(pastedFiles);
    }
  };

  const speechSupported =
    typeof window !== 'undefined' &&
    Boolean(
      (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown })
        .SpeechRecognition ||
        (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition
    );

  const toggleVoiceInput = () => {
    if (!speechSupported) return;
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }

    const SpeechCtor =
      (window as unknown as { SpeechRecognition?: new () => unknown }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown }).webkitSpeechRecognition;
    if (!SpeechCtor) return;

    const rec = new SpeechCtor() as {
      lang: string;
      interimResults: boolean;
      continuous: boolean;
      onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
      onerror: (() => void) | null;
      onend: (() => void) | null;
      start: () => void;
      stop: () => void;
    };
    rec.lang = 'en-US';
    rec.interimResults = false;
    rec.continuous = false;
    rec.onresult = (ev) => {
      const transcript = Array.from(ev.results)
        .map((r) => r[0]?.transcript || '')
        .join(' ')
        .trim();
      if (transcript) {
        setInput((prev) => (prev ? `${prev.trimEnd()} ${transcript}` : transcript));
      }
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    setListening(true);
    rec.start();
  };

  const removeAttachment = (idx: number) => {
    setAttachments((prev) => prev.filter((_, i) => i !== idx));
  };

  const submitNow = () => {
    const clean = input.trim();
    if ((!clean && attachments.length === 0) || sending) return;
    const toSend = attachments;
    setInput('');
    setAttachments([]);
    setAttachError(null);
    onSendMessage(clean || 'Please analyze the attached file.', toSend);
  };

  const handleCopy = async (msg: ChatMessage) => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopiedId(msg.id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      setCopiedId(null);
    }
  };

  const handleSpeak = (msg: ChatMessage) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    if (speakingId === msg.id) {
      window.speechSynthesis.cancel();
      setSpeakingId(null);
      return;
    }
    window.speechSynthesis.cancel();
    const plain = msg.content.replace(/```[\s\S]*?```/g, ' Code block omitted. ').replace(/[#*`_>]/g, '');
    const utter = new SpeechSynthesisUtterance(plain);
    utter.onend = () => setSpeakingId(null);
    utter.onerror = () => setSpeakingId(null);
    setSpeakingId(msg.id);
    window.speechSynthesis.speak(utter);
  };

  return (
    <div className="flex flex-col h-[calc(100dvh-7.75rem)] lg:h-[calc(100dvh-4.75rem)] max-w-3xl mx-auto w-full">
      {/* Scrollable Conversation */}
      <div className="flex-1 overflow-y-auto thin-scrollbar px-1 pb-4">
        {messages.length === 0 && !sending ? (
          <div className="min-h-full flex flex-col items-center justify-center text-center py-10 space-y-8">
            <div className="space-y-2.5 max-w-lg">
              <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-[var(--ink-strong)]">
                How can I help you today?
              </h1>
              <p className="text-sm sm:text-[15px] text-[var(--ink-secondary)]">
                Ask anything — coding, writing, math, scripts, image analysis, or live web answers.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full max-w-xl text-left">
              {GENERAL_CHAT_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => onSendMessage(prompt)}
                  className="p-3.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-card)] hover:bg-[var(--surface-elevated)] hover:border-[var(--border-strong)] text-sm text-[var(--ink-primary)] transition-colors leading-snug"
                >
                  {prompt}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-7 pt-4 pb-4">
            {messages.map((msg, idx) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                {msg.role === 'user' ? (
                  <div className="max-w-[88%] sm:max-w-[78%] space-y-2 flex flex-col items-end">
                    {msg.attachments && msg.attachments.length > 0 && (
                      <div className="flex flex-wrap justify-end gap-2">
                        {msg.attachments.map((att, ai) =>
                          att.previewUrl ? (
                            <img
                              key={`${att.name}-${ai}`}
                              src={att.previewUrl}
                              alt={att.name}
                              className="max-h-40 rounded-xl border border-[var(--border-subtle)] object-cover"
                            />
                          ) : (
                            <div
                              key={`${att.name}-${ai}`}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-subtle)] text-xs text-[var(--ink-primary)]"
                            >
                              <FileText className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate max-w-[180px]">{att.name}</span>
                            </div>
                          )
                        )}
                      </div>
                    )}
                    <div className="px-4 py-3 rounded-2xl bg-[var(--user-bubble)] text-[var(--user-bubble-text)] text-[15.5px] leading-relaxed whitespace-pre-wrap break-words">
                      {msg.content}
                    </div>
                  </div>
                ) : (
                  <div className="w-full space-y-2.5">
                    <div className="flex items-center gap-2 text-xs font-semibold text-[var(--ink-secondary)]">
                      <span>Deebot AI</span>
                      {sending && idx === lastAssistantIdx && (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[var(--ink-muted)]" />
                      )}
                    </div>

                    {msg.content ? (
                      <MarkdownRenderer content={msg.content} />
                    ) : (
                      <div className="flex items-center gap-2 text-sm text-[var(--ink-secondary)]">
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Thinking...</span>
                      </div>
                    )}

                    {msg.sources && msg.sources.length > 0 && (
                      <div className="pt-2 flex flex-wrap gap-2">
                        {msg.sources.map((src) => (
                          <a
                            key={src.url}
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2.5 py-1 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-card)] hover:border-[var(--border-strong)] text-xs text-[var(--ink-secondary)] hover:text-[var(--ink-strong)] truncate max-w-[240px]"
                          >
                            {src.title || src.url.replace(/^https?:\/\//, '')}
                          </a>
                        ))}
                      </div>
                    )}

                    {!(sending && idx === lastAssistantIdx) && msg.content && (
                      <div className="flex items-center gap-4 pt-1 text-xs font-medium text-[var(--ink-muted)]">
                        <button
                          type="button"
                          onClick={() => handleCopy(msg)}
                          className="inline-flex items-center gap-1 hover:text-[var(--ink-strong)] transition-colors"
                        >
                          {copiedId === msg.id ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-500" />
                              <span className="text-emerald-500">Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              <span>Copy</span>
                            </>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => handleSpeak(msg)}
                          className="inline-flex items-center gap-1 hover:text-[var(--ink-strong)] transition-colors"
                        >
                          {speakingId === msg.id ? (
                            <>
                              <VolumeX className="w-3.5 h-3.5 text-amber-500" />
                              <span className="text-amber-500">Stop</span>
                            </>
                          ) : (
                            <>
                              <Volume2 className="w-3.5 h-3.5" />
                              <span>Listen</span>
                            </>
                          )}
                        </button>

                        {idx === lastAssistantIdx && !sending && (
                          <button
                            type="button"
                            onClick={onRetry}
                            className="inline-flex items-center gap-1 hover:text-[var(--ink-strong)] transition-colors"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                            <span>Retry</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}

            {error && (
              <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>{error}</span>
              </div>
            )}

            <div ref={endRef} />
          </div>
        )}
      </div>

      {/* Clean ChatGPT-style Composer */}
      <div className="pt-2 shrink-0 space-y-2">
        {attachError && (
          <div className="text-xs text-rose-400 px-1">{attachError}</div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitNow();
          }}
          className="rounded-2xl border border-[var(--border-strong)] bg-[var(--surface-input)] focus-within:border-[var(--accent)] transition-colors shadow-sm"
        >
          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2 px-3.5 pt-3">
              {attachments.map((att, idx) => (
                <div
                  key={`${att.name}-${idx}`}
                  className="relative flex items-center gap-2 pr-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-elevated)] overflow-hidden"
                >
                  {att.previewUrl ? (
                    <img src={att.previewUrl} alt={att.name} className="w-10 h-10 object-cover" />
                  ) : (
                    <div className="w-10 h-10 flex items-center justify-center">
                      <FileText className="w-4 h-4 text-[var(--ink-secondary)]" />
                    </div>
                  )}
                  <span className="text-xs text-[var(--ink-primary)] max-w-[120px] truncate">
                    {att.name}
                  </span>
                  <button
                    type="button"
                    onClick={() => removeAttachment(idx)}
                    aria-label="Remove file"
                    className="p-0.5 text-[var(--ink-muted)] hover:text-[var(--ink-strong)]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <textarea
            ref={textareaRef}
            rows={1}
            value={input}
            maxLength={4000}
            onChange={(e) => setInput(e.target.value)}
            onPaste={handlePaste}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                submitNow();
              }
            }}
            placeholder="Message Deebot AI..."
            className="w-full bg-transparent px-4 pt-3.5 pb-2 text-[15.5px] text-[var(--ink-strong)] placeholder:text-[var(--ink-muted)] outline-none resize-none leading-6 max-h-44"
          />

          <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5">
            <div className="flex items-center gap-1">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept={ACCEPTED_TYPES}
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                title="Attach image or file (or paste screenshot)"
                aria-label="Attach image or file"
                className="h-9 w-9 rounded-lg flex items-center justify-center text-[var(--ink-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--ink-strong)] transition-colors"
              >
                <Paperclip className="w-4 h-4" />
              </button>

              {speechSupported && (
                <button
                  type="button"
                  onClick={toggleVoiceInput}
                  title={listening ? 'Stop voice input' : 'Voice input'}
                  aria-label={listening ? 'Stop voice input' : 'Voice input'}
                  className={`h-9 w-9 rounded-lg flex items-center justify-center transition-colors ${
                    listening
                      ? 'bg-rose-500/15 text-rose-400'
                      : 'text-[var(--ink-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--ink-strong)]'
                  }`}
                >
                  {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                </button>
              )}

              <button
                type="button"
                onClick={onToggleWebSearch}
                className={`h-9 px-2.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                  useWebSearch
                    ? 'bg-[var(--accent-soft)] text-[var(--accent)]'
                    : 'text-[var(--ink-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--ink-strong)]'
                }`}
              >
                <Globe className="w-3.5 h-3.5" />
                <span>Search</span>
              </button>

              <button
                type="button"
                onClick={() => onSpeedChange(speed === 'fast' ? 'smart' : 'fast')}
                className="h-9 px-2.5 rounded-lg text-xs font-medium text-[var(--ink-secondary)] hover:bg-[var(--surface-elevated)] hover:text-[var(--ink-strong)] transition-colors"
              >
                {speed === 'fast' ? 'Fast' : 'Smart'}
              </button>
            </div>

            {sending ? (
              <button
                type="button"
                onClick={onStopGenerating}
                aria-label="Stop generating"
                className="w-9 h-9 rounded-full bg-[var(--ink-strong)] text-[var(--bg-app)] flex items-center justify-center hover:opacity-85 transition-opacity shrink-0"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
              </button>
            ) : (
              <button
                type="submit"
                disabled={!input.trim() && attachments.length === 0}
                aria-label="Send message"
                className="w-9 h-9 rounded-full bg-[var(--ink-strong)] text-[var(--bg-app)] flex items-center justify-center hover:opacity-90 disabled:opacity-25 transition-opacity shrink-0"
              >
                <ArrowUp className="w-4 h-4 stroke-[2.5]" />
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
