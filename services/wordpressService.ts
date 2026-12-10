import { marked } from 'marked';
import { normalizeMarkdownLocalImages } from '../utils/markdownImage';

export type WordPressPostStatus = 'publish' | 'draft' | 'pending' | 'private';

export interface WordPressConfig {
  siteUrl: string;
  username: string;
  appPassword: string;
  connectedUser?: string;
}

export interface WordPressCategory {
  id: number;
  name: string;
  count: number;
}

export interface WordPressTestResult {
  siteUrl: string;
  userName: string;
  userSlug: string;
  categories: WordPressCategory[];
}

export interface WordPressPublishResult {
  id: number;
  link: string;
  status: string;
  title: string;
  uploadedImagesCount?: number;
}

export interface WordPressPublishHistoryItem extends WordPressPublishResult {
  publishedAt: number;
  siteUrl: string;
}

const WP_CONFIG_KEY = 'BLUE_EYES_WP_CONFIG';
const WP_HISTORY_KEY = 'BLUE_EYES_WP_HISTORY';

interface ElectronWordPressBridge {
  test: (payload: {
    siteUrl: string;
    username: string;
    appPassword: string;
  }) => Promise<{ ok: boolean; data?: WordPressTestResult; error?: string }>;
  publish: (payload: {
    siteUrl: string;
    username: string;
    appPassword: string;
    title: string;
    htmlContent: string;
    status: WordPressPostStatus;
    categories?: number[];
    excerpt?: string;
  }) => Promise<{ ok: boolean; data?: WordPressPublishResult; error?: string }>;
}

declare global {
  interface Window {
    electronWordPress?: ElectronWordPressBridge;
  }
}

export function loadWordPressConfig(): WordPressConfig {
  try {
    const raw = localStorage.getItem(WP_CONFIG_KEY);
    if (!raw) return { siteUrl: '', username: '', appPassword: '' };
    const parsed = JSON.parse(raw) as Partial<WordPressConfig>;
    return {
      siteUrl: typeof parsed.siteUrl === 'string' ? parsed.siteUrl : '',
      username: typeof parsed.username === 'string' ? parsed.username : '',
      appPassword: typeof parsed.appPassword === 'string' ? parsed.appPassword : '',
      connectedUser: typeof parsed.connectedUser === 'string' ? parsed.connectedUser : undefined,
    };
  } catch {
    return { siteUrl: '', username: '', appPassword: '' };
  }
}

export function saveWordPressConfig(config: WordPressConfig): void {
  localStorage.setItem(WP_CONFIG_KEY, JSON.stringify(config));
}

export function clearWordPressConfig(): void {
  localStorage.removeItem(WP_CONFIG_KEY);
}

export function loadWordPressHistory(): WordPressPublishHistoryItem[] {
  try {
    const raw = localStorage.getItem(WP_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveWordPressHistory(items: WordPressPublishHistoryItem[]): void {
  localStorage.setItem(WP_HISTORY_KEY, JSON.stringify(items.slice(0, 15)));
}

export function extractMarkdownTitle(markdown: string, fallbackFileName?: string): {
  title: string;
  hasLeadingH1: boolean;
} {
  const h1Match = markdown.match(/^\s*#\s+(.+?)\s*$/m);
  if (h1Match && h1Match[1].trim()) {
    return { title: h1Match[1].trim(), hasLeadingH1: true };
  }
  const cleanFile = (fallbackFileName || '')
    .replace(/\.(md|markdown|txt)$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
  return { title: cleanFile || 'Nova publicação', hasLeadingH1: false };
}

export function convertMarkdownToWordPressHtml(
  markdown: string,
  stripFirstH1: boolean
): string {
  let source = markdown;
  if (stripFirstH1) {
    source = source.replace(/^\s*#\s+.+?\r?\n+/, '');
  }
  const normalized = normalizeMarkdownLocalImages(source);
  const rendered = marked.parse(normalized, { gfm: true, breaks: true, async: false });
  return typeof rendered === 'string' ? rendered : '';
}

export async function testWordPress(
  siteUrl: string,
  username: string,
  appPassword: string
): Promise<WordPressTestResult> {
  if (window.electronWordPress) {
    const res = await window.electronWordPress.test({ siteUrl, username, appPassword });
    if (!res.ok || !res.data) {
      throw new Error(res.error || 'Erro ao testar conexão com o WordPress.');
    }
    return res.data;
  }

  const response = await fetch('/api/wordpress/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ siteUrl, username, appPassword }),
  });

  const data = (await response.json().catch(() => ({}))) as WordPressTestResult & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.error || 'Erro ao testar conexão com o WordPress.');
  }
  return data;
}

export async function publishToWordPress(payload: {
  siteUrl: string;
  username: string;
  appPassword: string;
  title: string;
  markdown: string;
  stripFirstH1: boolean;
  status: WordPressPostStatus;
  categories?: number[];
  excerpt?: string;
}): Promise<WordPressPublishResult> {
  const htmlContent = convertMarkdownToWordPressHtml(payload.markdown, payload.stripFirstH1);

  if (window.electronWordPress) {
    const res = await window.electronWordPress.publish({
      siteUrl: payload.siteUrl,
      username: payload.username,
      appPassword: payload.appPassword,
      title: payload.title,
      htmlContent,
      status: payload.status,
      categories: payload.categories,
      excerpt: payload.excerpt,
    });
    if (!res.ok || !res.data) {
      throw new Error(res.error || 'Erro ao publicar no WordPress.');
    }
    return res.data;
  }

  const response = await fetch('/api/wordpress/publish', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      siteUrl: payload.siteUrl,
      username: payload.username,
      appPassword: payload.appPassword,
      title: payload.title,
      htmlContent,
      status: payload.status,
      categories: payload.categories,
      excerpt: payload.excerpt,
    }),
  });

  const data = (await response.json().catch(() => ({}))) as WordPressPublishResult & {
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.error || 'Erro ao publicar no WordPress.');
  }
  return data;
}
