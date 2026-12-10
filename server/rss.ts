import { fetchSafeRawText } from './browser.ts';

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

function decodeEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, num) => {
      const code = parseInt(num, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    });
}

function stripHtmlToText(raw: string): string {
  const decoded = decodeEntities(raw);
  return decoded
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function safeHttpUrl(raw: string, baseUrl: string): string | null {
  try {
    const cleaned = decodeEntities(raw).trim();
    if (!cleaned || /^data:/i.test(cleaned) || /^javascript:/i.test(cleaned)) return null;
    const resolved = new URL(cleaned, baseUrl);
    if (resolved.protocol === 'http:' || resolved.protocol === 'https:') {
      return resolved.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function extractTagContent(block: string, tagName: string): string {
  const regex = new RegExp(
    `<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`,
    'i'
  );
  const match = block.match(regex);
  return match ? match[1].trim() : '';
}

function extractAttr(tag: string, attrName: string): string {
  const regex = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i');
  const match = tag.match(regex);
  return match ? (match[1] ?? match[2] ?? '').trim() : '';
}

function parseIsoDate(raw: string): string | null {
  const cleaned = stripHtmlToText(raw);
  if (!cleaned) return null;
  const parsed = Date.parse(cleaned);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function extractItemImage(block: string, baseUrl: string): string | undefined {
  // 1. <media:content ... url="..."> or <media:thumbnail ... url="...">
  const mediaTags = block.match(/<media:(?:content|thumbnail)\b[^>]*>/gi) || [];
  for (const tag of mediaTags) {
    const medium = extractAttr(tag, 'medium').toLowerCase();
    const type = extractAttr(tag, 'type').toLowerCase();
    const url = extractAttr(tag, 'url');
    if (url && (!type || type.startsWith('image/') || medium === 'image')) {
      const safe = safeHttpUrl(url, baseUrl);
      if (safe) return safe;
    }
  }

  // 2. <enclosure url="..." type="image/...">
  const enclosureTags = block.match(/<enclosure\b[^>]*>/gi) || [];
  for (const tag of enclosureTags) {
    const type = extractAttr(tag, 'type').toLowerCase();
    const url = extractAttr(tag, 'url');
    if (url && (!type || type.startsWith('image/'))) {
      const safe = safeHttpUrl(url, baseUrl);
      if (safe) return safe;
    }
  }

  // 3. First <img src="..."> inside encoded description/content
  const decoded = decodeEntities(block);
  const imgMatch = decoded.match(/<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
  if (imgMatch) {
    const rawImg = imgMatch[1] || imgMatch[2] || '';
    const safe = safeHttpUrl(rawImg, baseUrl);
    if (safe && !safe.toLowerCase().includes('1x1') && !safe.toLowerCase().includes('pixel')) {
      return safe;
    }
  }

  return undefined;
}

function parseRssOrAtom(xml: string, feedUrl: string): RssFeedData | null {
  const isAtom = /<feed\b[^>]*>/i.test(xml) && /<entry\b/i.test(xml);
  const isRss = /<rss\b|<rdf:RDF\b|<channel\b/i.test(xml) && /<item\b/i.test(xml);

  if (!isAtom && !isRss) {
    return null;
  }

  const items: RssFeedItemData[] = [];

  if (isRss) {
    const channelScope = xml.split(/<item\b/i)[0] || xml;
    const feedTitle = stripHtmlToText(extractTagContent(channelScope, 'title')) || new URL(feedUrl).hostname;
    const rawSiteLink = stripHtmlToText(extractTagContent(channelScope, 'link'));
    const siteUrl = safeHttpUrl(rawSiteLink, feedUrl) || new URL(feedUrl).origin;

    const itemRegex = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
    let match: RegExpExecArray | null;
    while ((match = itemRegex.exec(xml)) !== null && items.length < 30) {
      const chunk = match[1];
      const title = stripHtmlToText(extractTagContent(chunk, 'title'));
      const rawLink =
        stripHtmlToText(extractTagContent(chunk, 'link')) ||
        stripHtmlToText(extractTagContent(chunk, 'guid'));
      const link = safeHttpUrl(rawLink, siteUrl);
      if (!title || !link) continue;

      const rawSummary =
        extractTagContent(chunk, 'description') ||
        extractTagContent(chunk, 'content:encoded') ||
        '';
      const summary = stripHtmlToText(rawSummary).slice(0, 320);
      const pubDate = parseIsoDate(
        extractTagContent(chunk, 'pubDate') || extractTagContent(chunk, 'dc:date')
      );
      const author = stripHtmlToText(
        extractTagContent(chunk, 'dc:creator') || extractTagContent(chunk, 'author')
      );
      const image = extractItemImage(chunk, siteUrl);
      const guid = stripHtmlToText(extractTagContent(chunk, 'guid')) || link;

      items.push({
        id: guid,
        title,
        link,
        summary,
        pubDate,
        author: author || undefined,
        image,
      });
    }

    return { url: feedUrl, title: feedTitle, siteUrl, items };
  }

  // Atom 1.0
  const headerScope = xml.split(/<entry\b/i)[0] || xml;
  const feedTitle = stripHtmlToText(extractTagContent(headerScope, 'title')) || new URL(feedUrl).hostname;
  const headerLinkTag = headerScope.match(/<link\b[^>]*rel=["']alternate["'][^>]*>/i)?.[0]
    || headerScope.match(/<link\b[^>]*>/i)?.[0]
    || '';
  const siteUrl = safeHttpUrl(extractAttr(headerLinkTag, 'href'), feedUrl) || new URL(feedUrl).origin;

  const entryRegex = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let match: RegExpExecArray | null;
  while ((match = entryRegex.exec(xml)) !== null && items.length < 30) {
    const chunk = match[1];
    const title = stripHtmlToText(extractTagContent(chunk, 'title'));
    const linkTags = chunk.match(/<link\b[^>]*>/gi) || [];
    const altTag =
      linkTags.find((t) => extractAttr(t, 'rel').toLowerCase() === 'alternate') ||
      linkTags.find((t) => !extractAttr(t, 'rel')) ||
      linkTags[0] ||
      '';
    const link = safeHttpUrl(extractAttr(altTag, 'href'), siteUrl);
    if (!title || !link) continue;

    const rawSummary =
      extractTagContent(chunk, 'summary') || extractTagContent(chunk, 'content') || '';
    const summary = stripHtmlToText(rawSummary).slice(0, 320);
    const pubDate = parseIsoDate(
      extractTagContent(chunk, 'published') || extractTagContent(chunk, 'updated')
    );
    const authorBlock = extractTagContent(chunk, 'author');
    const author = stripHtmlToText(extractTagContent(authorBlock, 'name') || authorBlock);
    const image = extractItemImage(chunk, siteUrl);
    const id = stripHtmlToText(extractTagContent(chunk, 'id')) || link;

    items.push({
      id,
      title,
      link,
      summary,
      pubDate,
      author: author || undefined,
      image,
    });
  }

  return { url: feedUrl, title: feedTitle, siteUrl, items };
}

function discoverFeedUrlFromHtml(html: string, baseUrl: string): string | null {
  const linkTags = html.match(/<link\b[^>]*>/gi) || [];
  for (const tag of linkTags) {
    const rel = extractAttr(tag, 'rel').toLowerCase();
    const type = extractAttr(tag, 'type').toLowerCase();
    if (
      rel.includes('alternate') &&
      (type.includes('application/rss+xml') ||
        type.includes('application/atom+xml') ||
        type.includes('text/xml'))
    ) {
      const href = extractAttr(tag, 'href');
      const safe = safeHttpUrl(href, baseUrl);
      if (safe) return safe;
    }
  }
  return null;
}

export async function fetchSafeRssFeed(rawUrl: string): Promise<RssFeedData> {
  const first = await fetchSafeRawText(rawUrl);
  const directFeed = parseRssOrAtom(first.bodyText, first.finalUrl);
  if (directFeed) {
    return directFeed;
  }

  // If user pasted a site URL instead of the RSS feed URL, try auto-discovering the <link rel="alternate"> feed
  if (first.contentType.includes('text/html') || /<html\b/i.test(first.bodyText)) {
    const discoveredUrl = discoverFeedUrlFromHtml(first.bodyText, first.finalUrl);
    if (discoveredUrl) {
      const second = await fetchSafeRawText(discoveredUrl);
      const discoveredFeed = parseRssOrAtom(second.bodyText, second.finalUrl);
      if (discoveredFeed) {
        return discoveredFeed;
      }
    }
  }

  throw new Error('Não foi encontrado um feed RSS ou Atom válido neste endereço.');
}
