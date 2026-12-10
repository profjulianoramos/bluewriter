export interface BrowserBlock {
  type: 'h1' | 'h2' | 'h3' | 'p' | 'blockquote' | 'li' | 'pre' | 'img';
  text: string;
  src?: string;
}

export interface BrowserLink {
  text: string;
  href: string;
}

export interface BrowserPageData {
  url: string;
  title: string;
  blocks: BrowserBlock[];
  links: BrowserLink[];
}

export interface BrowserSearchResult {
  title: string;
  snippet: string;
  url: string;
}

interface ElectronBrowserBridge {
  isElectron?: boolean;
  fetchPage: (url: string) => Promise<{ ok: boolean; data?: BrowserPageData; error?: string }>;
  search: (query: string) => Promise<{ ok: boolean; results?: BrowserSearchResult[]; error?: string }>;
}

declare global {
  interface Window {
    electronBrowser?: ElectronBrowserBridge;
  }
}

export async function fetchBrowserPage(url: string): Promise<BrowserPageData> {
  if (window.electronBrowser) {
    const result = await window.electronBrowser.fetchPage(url);
    if (!result.ok || !result.data) {
      throw new Error(result.error || 'Não foi possível abrir este artigo da Wikipédia.');
    }
    return result.data;
  }

  const response = await fetch('/api/browser/fetch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url }),
  });

  const data = (await response.json().catch(() => ({}))) as BrowserPageData & { error?: string };
  if (!response.ok) {
    throw new Error(data.error || 'Não foi possível abrir este artigo da Wikipédia.');
  }

  return data;
}

export async function searchWikipediaPt(query: string): Promise<BrowserSearchResult[]> {
  if (window.electronBrowser) {
    const result = await window.electronBrowser.search(query);
    if (!result.ok || !result.results) {
      throw new Error(result.error || 'Erro ao pesquisar na Wikipédia.');
    }
    return result.results;
  }

  const response = await fetch('/api/browser/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query }),
  });

  const data = (await response.json().catch(() => ({}))) as {
    results?: BrowserSearchResult[];
    error?: string;
  };
  if (!response.ok) {
    throw new Error(data.error || 'Erro ao pesquisar na Wikipédia.');
  }

  return data.results || [];
}
