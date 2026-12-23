import { BotFeatures, ChatbotConfig, IndustryKey, KnowledgeEntry } from './types';

export interface WebsiteStyleInfo {
  label: string;
  domain: string;
  brand: string;
  headline: string;
  subtitle: string;
  items: string[];
  accent: string;
  defaultGreeting: string;
  defaultQuickReplies: string[];
}

export const WEBSITE_STYLES: Record<IndustryKey, WebsiteStyleInfo> = {
  ecommerce: {
    label: 'Online Store',
    domain: 'yourstore.com',
    brand: 'Your Store',
    headline: 'Store Preview',
    subtitle: 'Visitors ask about products, shipping, pricing, and returns.',
    items: ['Products', 'Delivery', 'Returns'],
    accent: '#2563EB',
    defaultGreeting: 'Hi! How can I help with products, shipping, or returns?',
    defaultQuickReplies: ['Shipping times', 'Return policy', 'Order help'],
  },
  saas: {
    label: 'App / Software',
    domain: 'yourapp.com',
    brand: 'Your App',
    headline: 'App Preview',
    subtitle: 'Users get fast help with plans, setup, and troubleshooting.',
    items: ['Plans', 'Setup', 'Docs'],
    accent: '#4F46E5',
    defaultGreeting: 'Hello! Ask me about setup, plans, or any feature.',
    defaultQuickReplies: ['Pricing plans', 'Getting started', 'Contact support'],
  },
  hospitality: {
    label: 'Booking / Service',
    domain: 'yourservice.com',
    brand: 'Your Service',
    headline: 'Booking Preview',
    subtitle: 'Customers ask about hours, appointments, prices, and locations.',
    items: ['Hours', 'Pricing', 'Location'],
    accent: '#059669',
    defaultGreeting: 'Welcome! Ask about opening hours, bookings, or pricing.',
    defaultQuickReplies: ['Opening hours', 'Booking details', 'Cancel booking'],
  },
  custom: {
    label: 'Any Website',
    domain: 'yourwebsite.com',
    brand: 'Your Website',
    headline: 'Website Preview',
    subtitle: 'Clean floating chat widget suited to desktop and Android screens.',
    items: ['About', 'FAQ', 'Contact'],
    accent: '#2563EB',
    defaultGreeting: 'Hi! How can I help you today?',
    defaultQuickReplies: ['What do you offer?', 'Business hours', 'Talk to support'],
  },
};

export const BOT_COLOR_SWATCHES = ['#2563EB', '#4F46E5', '#059669', '#0F172A', '#E11D48', '#D97706'];

export const DEFAULT_BOT_FEATURES: BotFeatures = {
  showQuickReplies: true,
  enableHandoff: true,
};

export const STARTER_BOTS: ChatbotConfig[] = [
  {
    id: 'default-support-bot',
    ownerId: 'local-preview',
    name: 'Support Assistant',
    brandName: 'Your Business',
    domain: 'yourwebsite.com',
    industry: 'custom',
    greeting: 'Hi! How can I help you today?',
    systemPrompt: '',
    primaryColor: '#2563EB',
    themeMode: 'dark',
    position: 'bottom-right',
    launcherLabel: 'Support',
    avatarStyle: 'monogram',
    escalationEmail: 'support@yourwebsite.com',
    isPublished: true,
    quickReplies: ['What are your hours?', 'Shipping & returns', 'Contact support'],
  },
];

export const STARTER_KNOWLEDGE: Record<string, KnowledgeEntry[]> = {
  'default-support-bot': [],
};

export const GENERAL_CHAT_PROMPTS = [
  'Write a clean responsive navbar in HTML and Tailwind CSS',
  'Explain quantum computing in simple words',
  'Draft a polite professional email to a client',
  'Create a 30-second product launch video script',
];
