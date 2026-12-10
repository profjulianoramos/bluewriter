export interface RssFeedItemData {
  id: string;
  title: string;
  link: string;
  summary: string;
  pubDate: string | null;
  author?: string;
  image?: string;
}

export interface RssFeedData {
  url: string;
  title: string;
  siteUrl: string;
  items: RssFeedItemData[];
}

export interface RssFeedSubscription {
  id: string;
  url: string;
  title: string;
  siteUrl?: string;
  addedAt: number;
}

interface ElectronRssBridge {
  fetchRss?: (url: string) => Promise<{ ok: boolean; data?: RssFeedData; error?: string }>;
}

declare global {
  interface Window {
    electronRss?: ElectronRssBridge;
  }
}

export async function fetchRssFeed(url: string): Promise<RssFeedData> {
  if (window.electronRss?.fetchRss) {
    const result = await window.electronRss.fetchRss(url);
    if (!result.ok || !result.data) {
      throw new Error(result.error || 'Não foi possível carregar o feed RSS.');
    }
    return result.data;
  }

  const response = await fetch('/api/rss/fetch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });

  const data = (await response.json().catch(() => ({}))) as RssFeedData & { error?: string };
  if (!response.ok) {
    throw new Error(data.error || 'Não foi possível carregar o feed RSS.');
  }

  return data;
}
