export type IndustryKey = 'ecommerce' | 'saas' | 'hospitality' | 'custom';
export type WidgetPosition = 'bottom-right' | 'bottom-left';
export type WidgetThemeMode = 'light' | 'dark' | 'auto';
export type PreviewDevice = 'desktop' | 'android';
export type AppTab = 'chat' | 'support';
export type AiSpeedKey = 'fast' | 'smart';

export interface BotFeatures {
  showQuickReplies: boolean;
  enableHandoff: boolean;
}

export interface ChatbotConfig {
  id: string;
  ownerId: string;
  name: string;
  brandName: string;
  domain: string;
  industry: IndustryKey;
  greeting: string;
  systemPrompt: string;
  primaryColor: string;
  themeMode: WidgetThemeMode;
  position: WidgetPosition;
  launcherLabel: string;
  avatarStyle: 'specialist' | 'monogram';
  escalationEmail: string;
  isPublished: boolean;
  quickReplies: string[];
  showQuickReplies?: boolean;
  enableHandoff?: boolean;
  createdAt?: string | number | null;
  updatedAt?: string | number | null;
}

export interface KnowledgeEntry {
  id: string;
  ownerId: string;
  title: string;
  category: string;
  content: string;
  keywords: string[];
  createdAt?: string | number | null;
  updatedAt?: string | number | null;
}

export interface SourceLink {
  url: string;
  title?: string;
}

export interface ChatAttachment {
  name: string;
  mimeType: string;
  data: string; // base64 without data: prefix
  previewUrl?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  shouldEscalate?: boolean;
  escalationReason?: string;
  quickReplies?: string[];
  sources?: SourceLink[];
  attachments?: Array<{ name: string; mimeType: string; previewUrl?: string }>;
  createdAt: string;
}

export interface GeneralChatThread {
  id: string;
  title: string;
  messages: ChatMessage[];
  updatedAt: string;
}

export interface ConversationSummary {
  id: string;
  ownerId: string;
  botId: string;
  visitorName: string;
  channel: 'web-desktop' | 'android-mobile' | 'embedded-widget';
  deviceType: PreviewDevice;
  status: 'open' | 'resolved' | 'escalated';
  lastMessagePreview: string;
  messageCount: number;
  escalated: boolean;
  createdAt?: string | number | null;
  updatedAt?: string | number | null;
}

export const LIMITS = {
  BOT_NAME_MAX: 80,
  BRAND_NAME_MAX: 100,
  DOMAIN_MAX: 120,
  GREETING_MAX: 400,
  SYSTEM_PROMPT_MAX: 1500,
  LAUNCHER_LABEL_MAX: 32,
  EMAIL_MAX: 120,
  QUICK_REPLIES_MAX: 6,
  QUICK_REPLY_MAX: 48,
  KB_TITLE_MAX: 120,
  KB_CATEGORY_MAX: 40,
  KB_CONTENT_MAX: 1200,
  KB_KEYWORDS_MAX: 10,
  KB_KEYWORD_MAX: 32,
  VISITOR_NAME_MAX: 80,
  MESSAGE_MAX: 4000,
} as const;
