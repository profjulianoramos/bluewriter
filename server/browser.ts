import dns from 'dns/promises';
import net from 'net';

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

const MAX_REDIRECTS = 5;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;

function isPrivateIpv4(ip: string): boolean {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true;
  if (a === 10) return true;
  if (a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIp(address: string): boolean {
  const normalized = address.toLowerCase().trim();
  const ipVersion = net.isIP(normalized);
  if (ipVersion === 4) {
    return isPrivateIpv4(normalized);
  }
  if (ipVersion === 6) {
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd')) return true;
    if (/^fe[89ab]/.test(normalized)) return true;
    if (normalized.startsWith('ff')) return true;
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice('::ffff:'.length);
      if (net.isIP(mapped) === 4) {
        return isPrivateIpv4(mapped);
      }
      return true;
    }
    return false;
  }
  return true;
}

function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/\.$/, '');
  return (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  );
}

export async function validateSafePublicUrl(rawInput: string): Promise<URL> {
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.length > 2048) {
    throw new Error('URL inválida.');
  }

  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withProtocol);
  } catch {
    throw new Error('Formato de URL inválido.');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Apenas endereços HTTP e HTTPS são permitidos.');
  }

  if (parsed.username || parsed.password) {
    throw new Error('URLs com credenciais embutidas não são permitidas.');
  }

  const hostname = parsed.hostname;
  if (!hostname || isBlockedHostname(hostname)) {
    throw new Error('Endereços locais ou privados não são permitidos.');
  }

  const literalHost =
    hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;

  if (net.isIP(literalHost)) {
    if (isPrivateIp(literalHost)) {
      throw new Error('Endereços IP locais ou privados não são permitidos.');
    }
    return parsed;
  }

  let addresses: Array<{ address: string; family: number }>;
  try {
    addresses = await dns.lookup(hostname, { all: true });
  } catch {
    throw new Error('Não foi possível resolver o endereço informado.');
  }

  if (!addresses || addresses.length === 0) {
    throw new Error('Endereço não encontrado.');
  }

  for (const entry of addresses) {
    if (isPrivateIp(entry.address)) {
      throw new Error('Endereços de rede privada ou interna não são permitidos.');
    }
  }

  return parsed;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '…')
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveSafeHttpHref(rawHref: string, baseUrl: string): string | null {
  try {
    const cleaned = decodeHtmlEntities(rawHref).trim();
    if (!cleaned || /^data:/i.test(cleaned) || /^javascript:/i.test(cleaned)) {
      return null;
    }
    const resolved = new URL(cleaned, baseUrl);
    if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
      return resolved.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function readAttr(attrs: string, name: string): string {
  const regex = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = attrs.match(regex);
  return match ? (match[1] ?? match[2] ?? match[3] ?? '').trim() : '';
}

function extractImageFromAttrs(
  attrs: string,
  baseUrl: string,
  seenImgs: Set<string>
): BrowserBlock | null {
  const widthNum = parseInt(readAttr(attrs, 'width'), 10);
  const heightNum = parseInt(readAttr(attrs, 'height'), 10);
  if ((Number.isFinite(widthNum) && widthNum > 0 && widthNum < 32) || (Number.isFinite(heightNum) && heightNum > 0 && heightNum < 32)) {
    return null;
  }

  const candidates = [
    readAttr(attrs, 'data-src'),
    readAttr(attrs, 'data-lazy-src'),
    readAttr(attrs, 'data-original'),
    readAttr(attrs, 'src'),
  ].filter(Boolean);

  let chosenUrl: string | null = null;
  for (const candidate of candidates) {
    const safeUrl = resolveSafeHttpHref(candidate, baseUrl);
    if (safeUrl) {
      chosenUrl = safeUrl;
      break;
    }
  }

  if (!chosenUrl) return null;
  const lower = chosenUrl.toLowerCase();
  if (
    lower.includes('1x1') ||
    lower.includes('spacer.gif') ||
    lower.includes('pixel.gif') ||
    lower.endsWith('.ico') ||
    /\/(1\d|2\d)px-/.test(lower) ||
    lower.includes('disambig_grey') ||
    lower.includes('ambox_') ||
    lower.includes('question_book') ||
    lower.includes('wiki_letter') ||
    lower.includes('edit-clear') ||
    lower.includes('padlock-') ||
    lower.includes('commons-logo') ||
    lower.includes('wikimedia-logo')
  ) {
    return null;
  }
  if (seenImgs.has(chosenUrl)) return null;
  seenImgs.add(chosenUrl);

  const alt = decodeHtmlEntities(readAttr(attrs, 'alt')).trim();
  return {
    type: 'img',
    text: alt || 'Imagem',
    src: chosenUrl,
  };
}

function extractReadablePage(html: string, finalUrl: string): BrowserPageData {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? stripTags(titleMatch[1]) : new URL(finalUrl).hostname;

  let cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<iframe[\s\S]*?<\/iframe>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');

  const articleMatch = cleaned.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i);
  const mainMatch = cleaned.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i);
  const bodyMatch = cleaned.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);

  let contentScope = bodyMatch ? bodyMatch[1] : cleaned;
  if (articleMatch && stripTags(articleMatch[1]).length > 200) {
    contentScope = articleMatch[1];
  } else if (mainMatch && stripTags(mainMatch[1]).length > 200) {
    contentScope = mainMatch[1];
  }

  contentScope = contentScope
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<aside[\s\S]*?<\/aside>/gi, ' ')
    .replace(/<form[\s\S]*?<\/form>/gi, ' ');

  const blocks: BrowserBlock[] = [];
  const seenImgs = new Set<string>();
  let imageCount = 0;

  // Match headings, paragraphs, quotes, list items, code blocks, and standalone images in order
  const tokenRegex = /<(h1|h2|h3|h4|p|blockquote|li|pre)\b[^>]*>([\s\S]*?)<\/\1>|<img\b([^>]*)\/?>/gi;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(contentScope)) !== null && blocks.length < 220) {
    if (match[3] !== undefined) {
      if (imageCount < 40) {
        const imgBlock = extractImageFromAttrs(match[3], finalUrl, seenImgs);
        if (imgBlock) {
          blocks.push(imgBlock);
          imageCount += 1;
        }
      }
      continue;
    }

    const rawTag = match[1].toLowerCase();
    const inner = match[2];

    // Also capture any images nested inside paragraphs or list items
    if (imageCount < 40 && /<img\b/i.test(inner)) {
      const nestedImgRegex = /<img\b([^>]*)\/?>/gi;
      let nestedMatch: RegExpExecArray | null;
      while ((nestedMatch = nestedImgRegex.exec(inner)) !== null && imageCount < 40) {
        const imgBlock = extractImageFromAttrs(nestedMatch[1], finalUrl, seenImgs);
        if (imgBlock) {
          blocks.push(imgBlock);
          imageCount += 1;
        }
      }
    }

    const text =
      rawTag === 'pre'
        ? decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).trim()
        : stripTags(inner);

    if (!text || text.length < 2) continue;
    if (rawTag === 'li' && text.length < 4) continue;

    const mappedType: BrowserBlock['type'] =
      rawTag === 'h1'
        ? 'h1'
        : rawTag === 'h2'
        ? 'h2'
        : rawTag === 'h3' || rawTag === 'h4'
        ? 'h3'
        : rawTag === 'blockquote'
        ? 'blockquote'
        : rawTag === 'li'
        ? 'li'
        : rawTag === 'pre'
        ? 'pre'
        : 'p';

    if (blocks.length > 0 && blocks[blocks.length - 1].type !== 'img' && blocks[blocks.length - 1].text === text) {
      continue;
    }
    blocks.push({ type: mappedType, text });
  }

  // Fallback og:image if page had no body images extracted
  if (imageCount === 0) {
    const ogMatch = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
      || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
    if (ogMatch?.[1]) {
      const safeOg = resolveSafeHttpHref(ogMatch[1], finalUrl);
      if (safeOg) {
        blocks.unshift({ type: 'img', text: title || 'Imagem principal', src: safeOg });
      }
    }
  }

  if (blocks.length === 0) {
    const fallbackText = stripTags(contentScope);
    if (fallbackText) {
      blocks.push({ type: 'p', text: fallbackText.slice(0, 8000) });
    }
  }

  const links: BrowserLink[] = [];
  const seenHrefs = new Set<string>();
  const linkRegex = /<a\b[^>]*href\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>([\s\S]*?)<\/a>/gi;
  let linkMatch: RegExpExecArray | null;

  while ((linkMatch = linkRegex.exec(contentScope)) !== null && links.length < 30) {
    const rawHref = linkMatch[1] || linkMatch[2] || '';
    const linkText = stripTags(linkMatch[3]);
    if (!linkText || linkText.length < 3 || linkText.length > 100) continue;
    if (rawHref.startsWith('#')) continue;
    const safeHref = resolveSafeHttpHref(rawHref, finalUrl);
    if (!safeHref || seenHrefs.has(safeHref)) continue;
    seenHrefs.add(safeHref);
    links.push({ text: linkText, href: safeHref });
  }

  return {
    url: finalUrl,
    title: title || finalUrl,
    blocks,
    links,
  };
}

export async function fetchSafeRawText(
  rawUrl: string,
  acceptHeader = 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.8, */*;q=0.1'
): Promise<{ finalUrl: string; contentType: string; bodyText: string }> {
  let currentUrl = await validateSafePublicUrl(rawUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    let response: globalThis.Response;
    try {
      response = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: acceptHeader,
          'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
        },
      });
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('Tempo limite excedido ao acessar o endereço.');
      }
      throw new Error('Não foi possível acessar este endereço.');
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location || hop === MAX_REDIRECTS) {
        throw new Error('Muitos redirecionamentos ao acessar o endereço.');
      }
      const nextRaw = new URL(location, currentUrl.toString()).toString();
      currentUrl = await validateSafePublicUrl(nextRaw);
      continue;
    }

    if (!response.ok) {
      throw new Error(`O servidor retornou erro HTTP ${response.status}.`);
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const bodyText = await readLimitedText(response);
    return { finalUrl: currentUrl.toString(), contentType, bodyText };
  }

  throw new Error('Não foi possível carregar o conteúdo.');
}

async function readLimitedText(response: globalThis.Response): Promise<string> {
  if (!response.body) {
    return (await response.text()).slice(0, MAX_BODY_BYTES);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        chunks.push(value.subarray(0, value.byteLength - (totalBytes - MAX_BODY_BYTES)));
        await reader.cancel();
        break;
      }
      chunks.push(value);
    }
  }

  const combined = new Uint8Array(Math.min(totalBytes, MAX_BODY_BYTES));
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(combined);
}

export async function fetchSafePage(rawUrl: string): Promise<BrowserPageData> {
  let currentUrl = await validateSafePublicUrl(rawUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    let response: globalThis.Response;
    try {
      response = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.1',
          'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
        },
      });
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error('Tempo limite excedido ao carregar a página.');
      }
      throw new Error('Não foi possível acessar esta página.');
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location || hop === MAX_REDIRECTS) {
        throw new Error('Muitos redirecionamentos ao abrir a página.');
      }
      const nextRaw = new URL(location, currentUrl.toString()).toString();
      currentUrl = await validateSafePublicUrl(nextRaw);
      continue;
    }

    if (!response.ok) {
      throw new Error(`O site retornou erro HTTP ${response.status}.`);
    }

    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('text/html') && !contentType.includes('text/plain') && !contentType.includes('application/xhtml')) {
      throw new Error('Este endereço não é uma página de texto ou HTML suportada.');
    }

    const bodyText = await readLimitedText(response);

    if (contentType.includes('text/plain')) {
      const paragraphs = bodyText
        .split(/\n{2,}/)
        .map((p) => p.trim())
        .filter(Boolean)
        .slice(0, 150)
        .map((text): BrowserBlock => ({ type: 'p', text }));

      return {
        url: currentUrl.toString(),
        title: currentUrl.hostname,
        blocks: paragraphs,
        links: [],
      };
    }

    return extractReadablePage(bodyText, currentUrl.toString());
  }

  throw new Error('Não foi possível carregar a página.');
}

function unwrapDuckDuckGoUrl(rawHref: string): string | null {
  try {
    const resolved = new URL(decodeHtmlEntities(rawHref), 'https://html.duckduckgo.com');
    const uddg = resolved.searchParams.get('uddg');
    if (uddg) {
      const target = new URL(uddg);
      if (
        (target.protocol === 'http:' || target.protocol === 'https:') &&
        !target.hostname.endsWith('duckduckgo.com') &&
        !target.pathname.startsWith('/y.js')
      ) {
        return target.toString();
      }
      return null;
    }
    if (
      (resolved.protocol === 'http:' || resolved.protocol === 'https:') &&
      !resolved.hostname.endsWith('duckduckgo.com')
    ) {
      return resolved.toString();
    }
  } catch {
    return null;
  }
  return null;
}

async function searchDuckDuckGo(query: string): Promise<BrowserSearchResult[]> {
  const endpoint = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}&kl=br-pt`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);

  try {
    const response = await fetch(endpoint, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: 'text/html',
        'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
      },
    });

    if (!response.ok) return [];
    const html = await readLimitedText(response);

    const results: BrowserSearchResult[] = [];
    const seen = new Set<string>();
    const resultBlockRegex = /<div[^>]+class="[^"]*result__body[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi;
    let match: RegExpExecArray | null;

    while ((match = resultBlockRegex.exec(html)) !== null && results.length < 12) {
      const chunk = match[1];
      const titleLinkMatch = chunk.match(/<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
      if (!titleLinkMatch) continue;
      const targetUrl = unwrapDuckDuckGoUrl(titleLinkMatch[1]);
      const title = stripTags(titleLinkMatch[2]);
      if (!targetUrl || !title || seen.has(targetUrl)) continue;
      seen.add(targetUrl);

      const snippetMatch = chunk.match(/<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/i)
        || chunk.match(/<div[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
      const snippet = snippetMatch ? stripTags(snippetMatch[1]) : '';
      results.push({ title, snippet, url: targetUrl });
    }

    return results;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function searchWikipedia(rawQuery: string): Promise<BrowserSearchResult[]> {
  const query = rawQuery.trim();
  if (!query || query.length > 200) {
    throw new Error('Termo de pesquisa inválido.');
  }

  const endpoint = `https://pt.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query
  )}&srlimit=10&format=json&utf8=1`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const response = await fetch(endpoint, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'BlueEyesWriter/1.6 (https://github.com/profjulianoramos/blueeyeswriter)',
        Accept: 'application/json',
      },
    });

    if (!response.ok) {
      throw new Error(`Erro ao pesquisar (HTTP ${response.status}).`);
    }

    const data = (await response.json()) as {
      query?: { search?: Array<{ title?: string; snippet?: string }> };
    };

    const items = data.query?.search || [];
    return items
      .filter((item) => typeof item.title === 'string' && item.title.trim())
      .map((item) => {
        const title = item.title!.trim();
        const snippet = typeof item.snippet === 'string' ? stripTags(item.snippet) : '';
        return {
          title,
          snippet,
          url: `https://pt.wikipedia.org/wiki/${encodeURIComponent(title.replace(/\s+/g, '_'))}`,
        };
      });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Tempo limite excedido na pesquisa.');
    }
    throw err instanceof Error ? err : new Error('Erro ao realizar a pesquisa.');
  } finally {
    clearTimeout(timer);
  }
}

export async function searchWeb(rawQuery: string): Promise<BrowserSearchResult[]> {
  const query = rawQuery.trim();
  if (!query || query.length > 200) {
    throw new Error('Termo de pesquisa inválido.');
  }

  const ddgResults = await searchDuckDuckGo(query);
  if (ddgResults.length > 0) {
    return ddgResults;
  }

  return searchWikipedia(query);
}
