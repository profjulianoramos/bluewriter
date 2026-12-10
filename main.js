import { app, BrowserWindow, Menu, nativeImage, ipcMain, dialog } from 'electron';
import fs from 'fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import dns from 'dns/promises';
import net from 'net';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const GEMINI_MODEL = 'gemini-3-flash-preview';
const ALLOWED_HELP_TYPES = new Set(['completar', 'corrigir', 'explicar']);
const MAX_REDIRECTS = 5;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;

// Define o nome do app para bater com o productName do package.json
app.name = "Blue Eyes Writer";

if (process.platform === 'linux') {
  app.commandLine.appendSwitch('disable-gpu-vsync');
  app.commandLine.appendSwitch('disable-frame-rate-limit');
}

function getErrorStatus(err) {
  if (err && typeof err === 'object') {
    if (typeof err.status === 'number') return err.status;
    if (typeof err.code === 'number') return err.code;
  }
  return 500;
}

function getErrorMessage(err) {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return 'Erro ao comunicar com a Blue IA.';
}

async function withRetry(fn, maxRetries = 2) {
  let attempt = 0;
  let lastError;
  while (attempt <= maxRetries) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      const status = getErrorStatus(err);
      const isRetryable = status === 429 || status === 503 || status === 504;
      if (!isRetryable || attempt === maxRetries) {
        throw err;
      }
      const delayMs = 500 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      attempt += 1;
    }
  }
  throw lastError;
}

function createGeminiClient(apiKey) {
  const trimmedKey = typeof apiKey === 'string' ? apiKey.trim() : '';
  if (!trimmedKey) {
    throw new Error('Configure sua própria chave Gemini API em IA > API Key.');
  }
  return new GoogleGenAI({
    apiKey: trimmedKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isPrivateIpv4(ip) {
  const parts = ip.split('.').map((p) => Number(p));
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

function isPrivateIp(address) {
  const normalized = address.toLowerCase().trim();
  const ver = net.isIP(normalized);
  if (ver === 4) return isPrivateIpv4(normalized);
  if (ver === 6) {
    if (normalized === '::1' || normalized === '::') return true;
    if (normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('ff')) return true;
    if (/^fe[89ab]/.test(normalized)) return true;
    if (normalized.startsWith('::ffff:')) {
      const mapped = normalized.slice('::ffff:'.length);
      return net.isIP(mapped) === 4 ? isPrivateIpv4(mapped) : true;
    }
    return false;
  }
  return true;
}

async function validateSafePublicUrl(rawInput) {
  const trimmed = typeof rawInput === 'string' ? rawInput.trim() : '';
  if (!trimmed || trimmed.length > 2048) throw new Error('URL inválida.');
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed;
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
  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, '');
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal')) {
    throw new Error('Endereços locais ou privados não são permitidos.');
  }
  const literalHost = hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname;
  if (net.isIP(literalHost)) {
    if (isPrivateIp(literalHost)) throw new Error('Endereços IP locais ou privados não são permitidos.');
    return parsed;
  }
  let addresses;
  try {
    addresses = await dns.lookup(hostname, { all: true });
  } catch {
    throw new Error('Não foi possível resolver o endereço informado.');
  }
  if (!addresses || addresses.length === 0 || addresses.some((a) => isPrivateIp(a.address))) {
    throw new Error('Endereços de rede privada ou interna não são permitidos.');
  }
  return parsed;
}

function decodeHtmlEntities(input) {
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

function stripTags(html) {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function readAttr(attrs, name) {
  const regex = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = attrs.match(regex);
  return match ? (match[1] ?? match[2] ?? match[3] ?? '').trim() : '';
}

function resolveSafeHttpHref(rawHref, baseUrl) {
  try {
    const cleaned = decodeHtmlEntities(rawHref).trim();
    if (!cleaned || /^data:/i.test(cleaned) || /^javascript:/i.test(cleaned)) return null;
    const resolved = new URL(cleaned, baseUrl);
    if (resolved.protocol === 'http:' || resolved.protocol === 'https:') return resolved.toString();
  } catch {
    return null;
  }
  return null;
}

function extractImageFromAttrs(attrs, baseUrl, seenImgs) {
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

  let chosenUrl = null;
  for (const c of candidates) {
    const safeUrl = resolveSafeHttpHref(c, baseUrl);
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
  return { type: 'img', text: alt || 'Imagem', src: chosenUrl };
}

function extractReadablePage(html, finalUrl) {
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
  if (articleMatch && stripTags(articleMatch[1]).length > 200) contentScope = articleMatch[1];
  else if (mainMatch && stripTags(mainMatch[1]).length > 200) contentScope = mainMatch[1];

  contentScope = contentScope
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<aside[\s\S]*?<\/aside>/gi, ' ')
    .replace(/<form[\s\S]*?<\/form>/gi, ' ');

  const blocks = [];
  const seenImgs = new Set();
  let imageCount = 0;
  const tokenRegex = /<(h1|h2|h3|h4|p|blockquote|li|pre)\b[^>]*>([\s\S]*?)<\/\1>|<img\b([^>]*)\/?>/gi;
  let match;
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

    if (imageCount < 40 && /<img\b/i.test(inner)) {
      const nestedImgRegex = /<img\b([^>]*)\/?>/gi;
      let nestedMatch;
      while ((nestedMatch = nestedImgRegex.exec(inner)) !== null && imageCount < 40) {
        const imgBlock = extractImageFromAttrs(nestedMatch[1], finalUrl, seenImgs);
        if (imgBlock) {
          blocks.push(imgBlock);
          imageCount += 1;
        }
      }
    }

    const text = rawTag === 'pre' ? decodeHtmlEntities(inner.replace(/<[^>]+>/g, '')).trim() : stripTags(inner);
    if (!text || text.length < 2 || (rawTag === 'li' && text.length < 4)) continue;
    const type = rawTag === 'h4' ? 'h3' : rawTag;
    if (blocks.length > 0 && blocks[blocks.length - 1].type !== 'img' && blocks[blocks.length - 1].text === text) continue;
    blocks.push({ type, text });
  }

  if (imageCount === 0) {
    const ogMatch = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i)
      || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image["']/i);
    if (ogMatch?.[1]) {
      const safeOg = resolveSafeHttpHref(ogMatch[1], finalUrl);
      if (safeOg) blocks.unshift({ type: 'img', text: title || 'Imagem principal', src: safeOg });
    }
  }

  if (blocks.length === 0) {
    const fallbackText = stripTags(contentScope);
    if (fallbackText) blocks.push({ type: 'p', text: fallbackText.slice(0, 8000) });
  }

  const links = [];
  const seenHrefs = new Set();
  const linkRegex = /<a\b[^>]*href\s*=\s*(?:"([^"]+)"|'([^']+)')[^>]*>([\s\S]*?)<\/a>/gi;
  let linkMatch;
  while ((linkMatch = linkRegex.exec(contentScope)) !== null && links.length < 30) {
    const rawHref = linkMatch[1] || linkMatch[2] || '';
    const linkText = stripTags(linkMatch[3]);
    if (!linkText || linkText.length < 3 || linkText.length > 100 || rawHref.startsWith('#')) continue;
    const href = resolveSafeHttpHref(rawHref, finalUrl);
    if (!href || seenHrefs.has(href)) continue;
    seenHrefs.add(href);
    links.push({ text: linkText, href });
  }

  return { url: finalUrl, title: title || finalUrl, blocks, links };
}

async function fetchSafePage(rawUrl) {
  let currentUrl = await validateSafePublicUrl(rawUrl);

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    let response;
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
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location || hop === MAX_REDIRECTS) throw new Error('Muitos redirecionamentos ao abrir a página.');
      currentUrl = await validateSafePublicUrl(new URL(location, currentUrl.toString()).toString());
      continue;
    }

    if (!response.ok) throw new Error(`O site retornou erro HTTP ${response.status}.`);
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    if (!contentType.includes('text/html') && !contentType.includes('text/plain') && !contentType.includes('application/xhtml')) {
      throw new Error('Este endereço não é uma página de texto ou HTML suportada.');
    }

    const bodyText = (await response.text()).slice(0, MAX_BODY_BYTES);
    if (contentType.includes('text/plain')) {
      return {
        url: currentUrl.toString(),
        title: currentUrl.hostname,
        blocks: bodyText.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean).slice(0, 150).map((text) => ({ type: 'p', text })),
        links: [],
      };
    }
    return extractReadablePage(bodyText, currentUrl.toString());
  }

  throw new Error('Não foi possível carregar a página.');
}

async function searchDuckDuckGo(query) {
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
    const html = (await response.text()).slice(0, MAX_BODY_BYTES);
    const results = [];
    const seen = new Set();
    const resultBlockRegex = /<div[^>]+class="[^"]*result__body[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/gi;
    let match;
    while ((match = resultBlockRegex.exec(html)) !== null && results.length < 12) {
      const chunk = match[1];
      const titleLinkMatch = chunk.match(/<a[^>]+class="[^"]*result__a[^"]*"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
      if (!titleLinkMatch) continue;
      let targetUrl = null;
      try {
        const resolved = new URL(decodeHtmlEntities(titleLinkMatch[1]), 'https://html.duckduckgo.com');
        const uddg = resolved.searchParams.get('uddg');
        if (uddg) {
          const parsedTarget = new URL(uddg);
          if (
            (parsedTarget.protocol === 'http:' || parsedTarget.protocol === 'https:') &&
            !parsedTarget.hostname.endsWith('duckduckgo.com') &&
            !parsedTarget.pathname.startsWith('/y.js')
          ) {
            targetUrl = parsedTarget.toString();
          }
        } else if ((resolved.protocol === 'http:' || resolved.protocol === 'https:') && !resolved.hostname.endsWith('duckduckgo.com')) {
          targetUrl = resolved.toString();
        }
      } catch {}
      const title = stripTags(titleLinkMatch[2]);
      if (!targetUrl || !title || seen.has(targetUrl)) continue;
      seen.add(targetUrl);
      const snippetMatch = chunk.match(/<a[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/i)
        || chunk.match(/<div[^>]+class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/div>/i);
      results.push({ title, snippet: snippetMatch ? stripTags(snippetMatch[1]) : '', url: targetUrl });
    }
    return results;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function searchWikipedia(rawQuery) {
  const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  if (!query || query.length > 200) throw new Error('Termo de pesquisa inválido.');
  const endpoint = `https://pt.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=10&format=json&utf8=1`;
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
    if (!response.ok) throw new Error(`Erro ao pesquisar (HTTP ${response.status}).`);
    const data = await response.json();
    const items = data?.query?.search || [];
    return items
      .filter((item) => typeof item.title === 'string' && item.title.trim())
      .map((item) => ({
        title: item.title.trim(),
        snippet: typeof item.snippet === 'string' ? stripTags(item.snippet) : '',
        url: `https://pt.wikipedia.org/wiki/${encodeURIComponent(item.title.trim().replace(/\s+/g, '_'))}`,
      }));
  } finally {
    clearTimeout(timer);
  }
}

async function searchWeb(rawQuery) {
  const query = typeof rawQuery === 'string' ? rawQuery.trim() : '';
  if (!query || query.length > 200) throw new Error('Termo de pesquisa inválido.');
  const ddg = await searchDuckDuckGo(query);
  if (ddg.length > 0) return ddg;
  return searchWikipedia(query);
}

function registerIpcHandlers() {
  ipcMain.handle('ai:help', async (_event, payload) => {
    try {
      const { apiKey, type, context } = payload || {};
      if (typeof type !== 'string' || !ALLOWED_HELP_TYPES.has(type)) {
        return { ok: false, error: 'Tipo de tarefa de IA inválido.' };
      }
      if (typeof context !== 'string') {
        return { ok: false, error: 'Contexto inválido.' };
      }

      const ai = createGeminiClient(apiKey);
      const response = await withRetry(() =>
        ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: `Tarefa: ${type}. Contexto: ${context}. Responda em Markdown Português.`,
        })
      );

      return { ok: true, text: response.text || '' };
    } catch (err) {
      return { ok: false, error: getErrorMessage(err) };
    }
  });

  ipcMain.handle('ai:chat', async (_event, payload) => {
    try {
      const { apiKey, message, history } = payload || {};
      if (typeof message !== 'string' || !message.trim()) {
        return { ok: false, error: 'Mensagem inválida.' };
      }

      const sanitizedHistory = Array.isArray(history)
        ? history.filter(
            (item) =>
              item &&
              typeof item === 'object' &&
              (item.role === 'user' || item.role === 'model') &&
              typeof item.text === 'string'
          )
        : [];

      const contents = [
        ...sanitizedHistory.map((msg) => ({
          role: msg.role,
          parts: [{ text: msg.text }],
        })),
        { role: 'user', parts: [{ text: message }] },
      ];

      const ai = createGeminiClient(apiKey);
      const response = await withRetry(() =>
        ai.models.generateContent({
          model: GEMINI_MODEL,
          contents,
          config: {
            systemInstruction:
              'Você é um assistente de escrita. Ajude o usuário a redigir, corrigir e melhorar textos em Markdown em Português.',
          },
        })
      );

      return { ok: true, text: response.text || 'Sem resposta' };
    } catch (err) {
      return { ok: false, error: getErrorMessage(err) };
    }
  });

  ipcMain.handle('browser:fetch', async (_event, payload) => {
    try {
      const page = await fetchSafePage(payload?.url || '');
      return { ok: true, data: page };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Erro ao abrir página.' };
    }
  });

  ipcMain.handle('browser:search', async (_event, payload) => {
    try {
      const results = await searchWikipedia(payload?.query || '');
      return { ok: true, results };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Erro ao pesquisar na Wikipédia.' };
    }
  });

  ipcMain.handle('rss:fetch', async (_event, payload) => {
    try {
      const feed = await fetchSafeRssFeedElectron(payload?.url || '');
      return { ok: true, data: feed };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Não foi possível carregar o feed RSS.' };
    }
  });

  ipcMain.handle('wp:test', async (_event, payload) => {
    try {
      const data = await testWordPressElectron(
        payload?.siteUrl || '',
        payload?.username || '',
        payload?.appPassword || ''
      );
      return { ok: true, data };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Erro ao conectar ao WordPress.' };
    }
  });

  ipcMain.handle('wp:publish', async (_event, payload) => {
    try {
      const data = await publishWordPressElectron(payload || {});
      return { ok: true, data };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Erro ao publicar no WordPress.' };
    }
  });

  ipcMain.handle('fs:openProject', async (event) => {
    try {
      const win = BrowserWindow.fromWebContents(event.sender) || BrowserWindow.getFocusedWindow();
      const result = await dialog.showOpenDialog(win || undefined, {
        title: 'Selecionar Pasta do Projeto',
        properties: ['openDirectory'],
      });
      if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
        return { ok: true, canceled: true };
      }
      const rootDir = path.resolve(result.filePaths[0]);
      authorizedProjectRoot = rootDir;
      const items = await scanProjectDirectoryElectron(rootDir);
      return {
        ok: true,
        canceled: false,
        rootName: path.basename(rootDir) || 'Projeto',
        items,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Não foi possível abrir a pasta do projeto.',
      };
    }
  });

  ipcMain.handle('fs:refreshProject', async () => {
    try {
      if (!authorizedProjectRoot) {
        return { ok: false, error: 'Nenhuma pasta de projeto aberta.' };
      }
      const items = await scanProjectDirectoryElectron(authorizedProjectRoot);
      return {
        ok: true,
        rootName: path.basename(authorizedProjectRoot) || 'Projeto',
        items,
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Erro ao atualizar a pasta do projeto.',
      };
    }
  });

  ipcMain.handle('fs:readProjectFile', async (_event, payload) => {
    try {
      const targetPath = await resolveAuthorizedProjectPathElectron(payload?.relativePath);
      const content = await fs.readFile(targetPath, 'utf8');
      return { ok: true, content };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Não foi possível ler o arquivo.',
      };
    }
  });

  ipcMain.handle('fs:createProjectFile', async (_event, payload) => {
    try {
      const targetPath = await resolveAuthorizedProjectPathElectron(payload?.relativePath, true);
      const initialContent = typeof payload?.content === 'string' ? payload.content : '';
      try {
        await fs.writeFile(targetPath, initialContent, { encoding: 'utf8', flag: 'wx' });
      } catch (writeErr) {
        if (writeErr && writeErr.code === 'EEXIST') {
          throw new Error('Já existe um arquivo com este nome nesta pasta.');
        }
        throw writeErr;
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Não foi possível criar o arquivo.',
      };
    }
  });

  ipcMain.handle('fs:writeProjectFile', async (_event, payload) => {
    try {
      const targetPath = await resolveAuthorizedProjectPathElectron(payload?.relativePath);
      const content = typeof payload?.content === 'string' ? payload.content : '';
      await fs.writeFile(targetPath, content, 'utf8');
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Não foi possível salvar o arquivo.',
      };
    }
  });
}

let authorizedProjectRoot = null;
const ALLOWED_PROJECT_TEXT_EXTS = new Set(['.md', '.txt']);
const IGNORED_PROJECT_DIRS = new Set(['.git', 'node_modules', 'dist', 'release', '.next', '.cache']);

async function resolveAuthorizedProjectPathElectron(rawRelativePath, isNewFile = false) {
  if (!authorizedProjectRoot) {
    throw new Error('Nenhuma pasta de projeto está aberta.');
  }
  if (typeof rawRelativePath !== 'string' || !rawRelativePath.trim() || rawRelativePath.includes('\0')) {
    throw new Error('Caminho de arquivo inválido.');
  }
  const normalizedRel = rawRelativePath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!normalizedRel || path.isAbsolute(rawRelativePath)) {
    throw new Error('Caminho de arquivo inválido.');
  }

  const rootResolved = path.resolve(authorizedProjectRoot);
  const targetResolved = path.resolve(rootResolved, normalizedRel);
  if (!targetResolved.startsWith(rootResolved + path.sep)) {
    throw new Error('Acesso negado: o arquivo precisa estar dentro da pasta do projeto.');
  }

  const ext = path.extname(targetResolved).toLowerCase();
  if (!ALLOWED_PROJECT_TEXT_EXTS.has(ext)) {
    throw new Error('Apenas arquivos .md ou .txt podem ser criados ou editados no projeto.');
  }

  const realRoot = await fs.realpath(rootResolved);
  const parentDir = path.dirname(targetResolved);
  const realParent = await fs.realpath(parentDir);
  if (realParent !== realRoot && !realParent.startsWith(realRoot + path.sep)) {
    throw new Error('Acesso negado: pasta de destino fora do projeto.');
  }

  if (!isNewFile) {
    const realTarget = await fs.realpath(targetResolved);
    if (!realTarget.startsWith(realRoot + path.sep)) {
      throw new Error('Acesso negado: arquivo fora da pasta do projeto.');
    }
  }

  return targetResolved;
}

async function scanProjectDirectoryElectron(rootDir) {
  const rootName = path.basename(rootDir) || 'Projeto';
  const rootId = 'root';
  const items = [
    {
      id: rootId,
      name: rootName,
      type: 'folder',
      parentId: null,
      isOpen: true,
      relativePath: '',
    },
  ];

  async function walk(currentAbs, currentRel, parentId, depth) {
    if (depth > 8 || items.length >= 1500) return;
    let entries;
    try {
      entries = await fs.readdir(currentAbs, { withFileTypes: true });
    } catch {
      return;
    }

    entries.sort((a, b) => {
      if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
      return a.name.localeCompare(b.name);
    });

    for (const entry of entries) {
      if (items.length >= 1500) break;
      if (entry.name.startsWith('.')) continue;
      if (entry.isSymbolicLink()) continue;

      const relPath = currentRel ? `${currentRel}/${entry.name}` : entry.name;
      const absPath = path.join(currentAbs, entry.name);

      if (entry.isDirectory()) {
        if (IGNORED_PROJECT_DIRS.has(entry.name)) continue;
        const folderId = `dir:${relPath}`;
        items.push({
          id: folderId,
          name: entry.name,
          type: 'folder',
          parentId,
          isOpen: depth < 1,
          relativePath: relPath,
        });
        await walk(absPath, relPath, folderId, depth + 1);
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!ALLOWED_PROJECT_TEXT_EXTS.has(ext)) continue;
        items.push({
          id: `file:${relPath}`,
          name: entry.name,
          type: 'file',
          parentId,
          content: '',
          relativePath: relPath,
        });
      }
    }
  }

  await walk(rootDir, '', rootId, 0);
  return items;
}

function normalizeWpSiteBaseElectron(rawSiteUrl) {
  let cleaned = typeof rawSiteUrl === 'string' ? rawSiteUrl.trim() : '';
  if (!cleaned) throw new Error('Informe a URL do seu site WordPress.');
  cleaned = cleaned.replace(/\/+$/, '');
  cleaned = cleaned.replace(/\/wp-admin(\/.*)?$/i, '');
  cleaned = cleaned.replace(/\/wp-login\.php$/i, '');
  cleaned = cleaned.replace(/\/wp-json(\/.*)?$/i, '');
  return cleaned;
}

const WP_USER_AGENT_ELECTRON = 'Mozilla/5.0 (compatible; WordPressClient/1.0)';
const WP_MEDIA_TIMEOUT_ELECTRON_MS = 30000;
const MAX_WP_IMAGE_BYTES_ELECTRON = 15 * 1024 * 1024;
const MAX_WP_IMAGES_PER_POST_ELECTRON = 20;
const ALLOWED_WP_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif']);

function buildWpHeadersElectron(username, appPassword, stripSpaces = true, includeJsonContentType = true) {
  const u = typeof username === 'string' ? username.trim() : '';
  const rawPass = typeof appPassword === 'string' ? appPassword : '';
  const p = stripSpaces ? rawPass.replace(/\s+/g, '') : rawPass.trim();
  if (!u || !p) throw new Error('Informe o usuário e a senha de aplicativo do WordPress.');
  return {
    Authorization: `Basic ${Buffer.from(`${u}:${p}`, 'utf8').toString('base64')}`,
    Accept: 'application/json',
    ...(includeJsonContentType ? { 'Content-Type': 'application/json' } : {}),
    'User-Agent': WP_USER_AGENT_ELECTRON,
  };
}

function decodeHtmlAttrElectron(value) {
  return String(value || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function escapeHtmlAttrElectron(value) {
  return String(value || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function detectImageTypeFromBufferElectron(buf) {
  if (!buf || buf.length < 12) return null;
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return { mimeType: 'image/png', ext: '.png' };
  }
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mimeType: 'image/jpeg', ext: '.jpg' };
  }
  const gifSig = buf.subarray(0, 6).toString('ascii');
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return { mimeType: 'image/gif', ext: '.gif' };
  }
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mimeType: 'image/webp', ext: '.webp' };
  }
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii');
    if (brand === 'avif' || brand === 'avis' || brand === 'mif1') {
      return { mimeType: 'image/avif', ext: '.avif' };
    }
  }
  return null;
}

function buildSafeUploadFilenameElectron(rawName, ext) {
  const base = path.basename(String(rawName || 'imagem')).replace(/\.[a-z0-9]{2,5}$/i, '');
  const ascii = base
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return `${ascii || 'imagem'}${ext}`;
}

function resolveLocalImagePathElectron(rawSrc) {
  const trimmed = String(rawSrc || '').trim();
  if (/^file:\/\//i.test(trimmed)) {
    try {
      return path.resolve(fileURLToPath(trimmed));
    } catch {
      const stripped = trimmed.replace(/^file:\/\//i, '');
      try {
        return path.resolve(decodeURIComponent(stripped));
      } catch {
        return path.resolve(stripped);
      }
    }
  }
  if (trimmed.startsWith('/') || /^[a-zA-Z]:[\\/]/.test(trimmed)) {
    return path.resolve(trimmed);
  }
  return null;
}

async function uploadMediaToWordPressElectron({
  restBase,
  username,
  appPassword,
  preferredStripSpaces,
  buffer,
  mimeType,
  filename,
  altText,
  appPasswordsDisabled,
}) {
  const mediaUrl = await validateSafePublicUrl(`${restBase}/wp/v2/media`);

  const attemptUpload = async (stripSpaces) => {
    const formData = new FormData();
    const blob = new Blob([new Uint8Array(buffer)], { type: mimeType });
    formData.append('file', blob, filename);
    if (altText && altText.trim()) {
      const cleanAlt = altText.trim().slice(0, 250);
      formData.append('alt_text', cleanAlt);
      formData.append('title', cleanAlt.replace(/\.[a-z0-9]{2,5}$/i, ''));
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WP_MEDIA_TIMEOUT_ELECTRON_MS);
    let response;
    try {
      response = await fetch(mediaUrl.toString(), {
        method: 'POST',
        redirect: 'manual',
        signal: controller.signal,
        headers: buildWpHeadersElectron(username, appPassword, stripSpaces, false),
        body: formData,
      });
    } catch (err) {
      if (err && err.name === 'AbortError') {
        throw new Error(`Tempo limite excedido ao enviar a imagem "${filename}" para o WordPress.`);
      }
      throw new Error(`Não foi possível enviar a imagem "${filename}" para o WordPress.`);
    } finally {
      clearTimeout(timer);
    }

    const rawText = await response.text();
    let parsed = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {}
    return {
      ok: response.ok,
      status: response.status,
      data: parsed,
      finalUrl: mediaUrl.toString(),
      retryAfter: response.headers.get('retry-after'),
    };
  };

  let usedStripSpaces = preferredStripSpaces;
  let uploadRes = await attemptUpload(usedStripSpaces);

  if (uploadRes.status === 401 && /\s/.test(appPassword || '')) {
    const altStrip = !usedStripSpaces;
    const retryRes = await attemptUpload(altStrip);
    if (retryRes.ok) {
      uploadRes = retryRes;
      usedStripSpaces = altStrip;
    }
  }

  if (!uploadRes.ok || !uploadRes.data || typeof uploadRes.data !== 'object') {
    if (uploadRes.status === 413) {
      throw new Error(
        `A imagem "${filename}" excede o tamanho máximo permitido pelo seu servidor WordPress.`
      );
    }
    if (uploadRes.status === 401 || uploadRes.status === 403) {
      const baseMsg = mapWpErrorElectron(
        uploadRes.status,
        uploadRes.data,
        uploadRes.finalUrl,
        uploadRes.retryAfter,
        appPasswordsDisabled
      );
      throw new Error(
        `Falha ao enviar a imagem "${filename}" para a Biblioteca de Mídia (verifique se o usuário tem permissão de Autor, Editor ou Administrador). ${baseMsg}`
      );
    }
    throw new Error(
      `Falha ao enviar a imagem "${filename}": ${mapWpErrorElectron(
        uploadRes.status,
        uploadRes.data,
        uploadRes.finalUrl,
        uploadRes.retryAfter,
        appPasswordsDisabled
      )}`
    );
  }

  const candidateUrl =
    typeof uploadRes.data.source_url === 'string' && uploadRes.data.source_url.trim()
      ? uploadRes.data.source_url.trim()
      : typeof uploadRes.data.guid?.rendered === 'string' && uploadRes.data.guid.rendered.trim()
      ? uploadRes.data.guid.rendered.trim()
      : '';
  const safeSourceUrl = resolveSafeHttpHref(candidateUrl, restBase);
  if (!safeSourceUrl) {
    throw new Error(`O WordPress recebeu a imagem "${filename}", mas não retornou uma URL válida.`);
  }
  return { sourceUrl: safeSourceUrl, usedStripSpaces };
}

async function uploadLocalAndEmbeddedImagesElectron({
  htmlContent,
  restBase,
  username,
  appPassword,
  appPasswordsDisabled,
}) {
  const imgTagRegex = /<img\b[^>]*>/gi;
  const matches = Array.from(htmlContent.matchAll(imgTagRegex));
  if (matches.length === 0) {
    return { html: htmlContent, uploadedCount: 0, preferredStripSpaces: true };
  }

  const uploadedCache = new Map();
  let preferredStripSpaces = true;
  let uploadedCount = 0;
  let cursor = 0;
  let output = '';

  for (const match of matches) {
    const tag = match[0];
    const startIdx = match.index ?? 0;
    output += htmlContent.slice(cursor, startIdx);
    cursor = startIdx + tag.length;

    const srcMatch = tag.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rawSrc = decodeHtmlAttrElectron(
      (srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? '').trim()
    );
    if (!rawSrc || /^https?:\/\//i.test(rawSrc)) {
      output += tag;
      continue;
    }

    const altMatch = tag.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const altText = decodeHtmlAttrElectron(
      (altMatch?.[1] ?? altMatch?.[2] ?? altMatch?.[3] ?? '').trim()
    );

    const localPath = resolveLocalImagePathElectron(rawSrc);
    const dataUriMatch = !localPath
      ? rawSrc.match(/^data:image\/(png|jpe?g|gif|webp|avif);base64,([a-zA-Z0-9+/=\s]+)$/i)
      : null;

    if (!localPath && !dataUriMatch) {
      output += tag;
      continue;
    }

    const cacheKey = localPath ? `file:${localPath}` : `data:${rawSrc}`;
    let remoteUrl = uploadedCache.get(cacheKey);

    if (!remoteUrl) {
      if (uploadedCount >= MAX_WP_IMAGES_PER_POST_ELECTRON) {
        throw new Error(
          `Limite máximo de ${MAX_WP_IMAGES_PER_POST_ELECTRON} imagens por publicação excedido.`
        );
      }

      let buffer;
      let baseNameHint = altText || `imagem-${uploadedCount + 1}`;

      if (localPath) {
        const extLower = path.extname(localPath).toLowerCase();
        if (!ALLOWED_WP_IMAGE_EXTS.has(extLower)) {
          throw new Error(
            `Tipo de arquivo não permitido para envio ao WordPress: "${path.basename(localPath)}". Use PNG, JPG, GIF, WebP ou AVIF.`
          );
        }
        let stat;
        try {
          stat = await fs.stat(localPath);
        } catch {
          throw new Error(`Imagem local não encontrada no computador: ${localPath}`);
        }
        if (!stat.isFile()) {
          throw new Error(`O caminho não aponta para um arquivo de imagem válido: ${localPath}`);
        }
        if (stat.size <= 0 || stat.size > MAX_WP_IMAGE_BYTES_ELECTRON) {
          throw new Error(
            `A imagem "${path.basename(localPath)}" está vazia ou excede o limite de 15 MB.`
          );
        }
        buffer = await fs.readFile(localPath);
        baseNameHint = path.basename(localPath);
      } else {
        buffer = Buffer.from(dataUriMatch[2].replace(/\s+/g, ''), 'base64');
        if (buffer.length === 0 || buffer.length > MAX_WP_IMAGE_BYTES_ELECTRON) {
          throw new Error('Uma das imagens embutidas está vazia ou excede o limite de 15 MB.');
        }
      }

      const detected = detectImageTypeFromBufferElectron(buffer);
      if (!detected) {
        throw new Error(
          `O arquivo "${path.basename(baseNameHint)}" não é uma imagem válida (PNG, JPG, GIF, WebP ou AVIF).`
        );
      }

      const safeFilename = buildSafeUploadFilenameElectron(baseNameHint, detected.ext);
      const uploaded = await uploadMediaToWordPressElectron({
        restBase,
        username,
        appPassword,
        preferredStripSpaces,
        buffer,
        mimeType: detected.mimeType,
        filename: safeFilename,
        altText: altText || path.basename(baseNameHint),
        appPasswordsDisabled,
      });

      remoteUrl = uploaded.sourceUrl;
      preferredStripSpaces = uploaded.usedStripSpaces;
      uploadedCache.set(cacheKey, remoteUrl);
      uploadedCount += 1;
    }

    const replacedTag = tag.replace(
      /\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i,
      `src="${escapeHtmlAttrElectron(remoteUrl)}"`
    );
    output += replacedTag;
  }

  output += htmlContent.slice(cursor);
  return { html: output, uploadedCount, preferredStripSpaces };
}

async function resolveCanonicalWpRestBaseElectron(normalizedSiteUrl) {
  const defaultRestBase = `${normalizedSiteUrl}/wp-json`;
  try {
    let currentUrl = await validateSafePublicUrl(`${defaultRestBase}/`);
    for (let hop = 0; hop <= 5; hop += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      let response;
      try {
        response = await fetch(currentUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: { Accept: 'application/json', 'User-Agent': WP_USER_AGENT_ELECTRON },
        });
      } finally {
        clearTimeout(timer);
      }

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location || hop === 5) break;
        currentUrl = await validateSafePublicUrl(new URL(location, currentUrl.toString()).toString());
        continue;
      }

      const finalStr = currentUrl.toString().replace(/\/+$/, '');
      const idx = finalStr.toLowerCase().indexOf('/wp-json');
      const restBase = idx !== -1 ? finalStr.slice(0, idx + '/wp-json'.length) : defaultRestBase;
      const canonicalSiteUrl = restBase.replace(/\/wp-json$/i, '') || normalizedSiteUrl;
      let appPasswordsDisabled = false;
      try {
        const raw = await response.text();
        const data = raw ? JSON.parse(raw) : null;
        const authInfo = data && data.authentication;
        appPasswordsDisabled =
          typeof authInfo === 'object' &&
          authInfo !== null &&
          !('application-passwords' in authInfo) &&
          Object.keys(authInfo).length > 0;
      } catch {}
      return { restBase, canonicalSiteUrl, appPasswordsDisabled };
    }
  } catch {}
  return { restBase: defaultRestBase, canonicalSiteUrl: normalizedSiteUrl, appPasswordsDisabled: false };
}

async function wpDirectJsonElectron(endpointUrl, options) {
  const validated = await validateSafePublicUrl(endpointUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  let response;
  try {
    response = await fetch(validated.toString(), {
      method: options.method,
      redirect: 'manual',
      signal: controller.signal,
      headers: options.headers,
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    });
  } catch (err) {
    if (err && err.name === 'AbortError') throw new Error('Tempo limite excedido ao conectar ao WordPress.');
    throw new Error('Não foi possível conectar ao site WordPress informado.');
  } finally {
    clearTimeout(timer);
  }
  const rawText = await response.text();
  let parsed = null;
  try {
    parsed = rawText ? JSON.parse(rawText) : null;
  } catch {}
  return {
    ok: response.ok,
    status: response.status,
    data: parsed,
    finalUrl: validated.toString(),
    retryAfter: response.headers.get('retry-after'),
  };
}

function mapWpErrorElectron(status, data, finalUrl, retryAfter, appPasswordsDisabled) {
  const wpCode = data && typeof data === 'object' && typeof data.code === 'string' ? data.code : '';
  const wpMsg = data && typeof data === 'object' && typeof data.message === 'string' ? data.message : '';
  if (status === 429) {
    const waitSeconds = retryAfter ? parseInt(retryAfter, 10) : NaN;
    const waitHint =
      Number.isFinite(waitSeconds) && waitSeconds > 0
        ? waitSeconds >= 60
          ? ` Aguarde cerca de ${Math.ceil(waitSeconds / 60)} min e tente novamente.`
          : ` Aguarde ${waitSeconds} segundos e tente novamente.`
        : ' Aguarde alguns minutos antes de tentar novamente.';
    return `O servidor/firewall do seu WordPress bloqueou temporariamente por excesso de tentativas (HTTP 429).${waitHint}`;
  }
  if (appPasswordsDisabled || wpCode === 'application_passwords_disabled' || wpCode === 'application_passwords_disabled_for_user') {
    return 'As Senhas de Aplicativo estão desativadas neste WordPress (por configuração, site sem HTTPS ou plugin de segurança).';
  }
  if (wpCode === 'rest_not_logged_in') {
    if (finalUrl && finalUrl.startsWith('http://')) {
      return 'O WordPress só aceita Senhas de Aplicativo em sites com HTTPS (https://). Troque a URL para https://.';
    }
    return 'O servidor do seu site não repassou a autenticação (cabeçalho Authorization) para o WordPress. Verifique a regra HTTP_AUTHORIZATION no arquivo .htaccess ou plugins de segurança.';
  }
  if (wpCode === 'invalid_username' || wpCode === 'invalid_email') {
    return 'Usuário do WordPress não encontrado. Use o login de acesso (ou e-mail), não o nome de exibição.';
  }
  if (wpCode === 'incorrect_password') {
    return 'Senha de aplicativo incorreta. Gere uma nova em WordPress → Usuários → Perfil → Senhas de aplicativo (não use a senha comum do painel).';
  }
  if (status === 401 || status === 403) {
    return 'Autenticação recusada pelo WordPress. Verifique o usuário, a Senha de Aplicativo e o cabeçalho Authorization no servidor.' + (wpMsg ? ` (${wpMsg})` : '');
  }
  if (status === 404) {
    return 'API REST do WordPress (/wp-json/wp/v2) não encontrada neste endereço.';
  }
  return wpMsg ? `Erro do WordPress (HTTP ${status}): ${wpMsg}` : `O WordPress retornou erro HTTP ${status}.`;
}

async function diagnoseWpAuthElectron(restBase, username, appPassword) {
  const tryUsersMe = (stripSpaces) =>
    wpDirectJsonElectron(`${restBase}/wp/v2/users/me?context=edit`, {
      method: 'GET',
      headers: buildWpHeadersElectron(username, appPassword, stripSpaces),
    });

  let res = await tryUsersMe(true);
  if (res.status === 401 && /\s/.test(appPassword || '')) {
    const retry = await tryUsersMe(false);
    if (retry.status === 200) res = retry;
  }

  if (res.status === 200 && res.data && res.data.id) {
    const caps = res.data.capabilities || {};
    const roles = Array.isArray(res.data.roles) ? res.data.roles : [];
    const canCreate = Boolean(
      caps.edit_posts ||
        caps.publish_posts ||
        roles.some((r) => ['administrator', 'editor', 'author', 'contributor'].includes(String(r).toLowerCase()))
    );
    return {
      authenticated: true,
      canCreate,
      name: typeof res.data.name === 'string' && res.data.name.trim() ? res.data.name : username.trim(),
      slug: typeof res.data.slug === 'string' && res.data.slug.trim() ? res.data.slug : username.trim(),
      status: res.status,
      data: res.data,
      finalUrl: res.finalUrl,
      retryAfter: res.retryAfter,
    };
  }

  return {
    authenticated: false,
    canCreate: false,
    name: username.trim(),
    slug: username.trim(),
    status: res.status,
    data: res.data,
    finalUrl: res.finalUrl,
    retryAfter: res.retryAfter,
  };
}

async function testWordPressElectron(rawSiteUrl, username, appPassword) {
  const validated = await validateSafePublicUrl(normalizeWpSiteBaseElectron(rawSiteUrl));
  const cleanSiteUrl = validated.toString().replace(/\/+$/, '');
  const { restBase, canonicalSiteUrl, appPasswordsDisabled } = await resolveCanonicalWpRestBaseElectron(cleanSiteUrl);
  const diag = await diagnoseWpAuthElectron(restBase, username, appPassword);
  if (!diag.authenticated) {
    throw new Error(mapWpErrorElectron(diag.status, diag.data, diag.finalUrl, diag.retryAfter, appPasswordsDisabled));
  }
  if (!diag.canCreate) {
    throw new Error(`Usuário "${diag.name}" conectado, mas sem permissão para criar posts (altere para Colaborador, Autor, Editor ou Administrador).`);
  }
  let categories = [];
  try {
    const catRes = await wpDirectJsonElectron(`${restBase}/wp/v2/categories?per_page=50&orderby=count&order=desc`, {
      method: 'GET',
      headers: buildWpHeadersElectron(username, appPassword, true),
    });
    if (catRes.ok && Array.isArray(catRes.data)) {
      categories = catRes.data
        .filter((c) => c && typeof c.id === 'number' && typeof c.name === 'string')
        .map((c) => ({ id: c.id, name: c.name, count: typeof c.count === 'number' ? c.count : 0 }));
    }
  } catch {}
  return { siteUrl: canonicalSiteUrl, userName: diag.name, userSlug: diag.slug, categories };
}

async function publishWordPressElectron(input) {
  const validated = await validateSafePublicUrl(normalizeWpSiteBaseElectron(input.siteUrl));
  const cleanSiteUrl = validated.toString().replace(/\/+$/, '');
  const cleanUsername = typeof input.username === 'string' ? input.username.trim() : '';
  const cleanPassword = typeof input.appPassword === 'string' ? input.appPassword.trim() : '';
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const content = typeof input.htmlContent === 'string' ? input.htmlContent.trim() : '';
  if (!title) throw new Error('Informe um título para a publicação.');
  if (!content) throw new Error('O documento está vazio. Escreva algum conteúdo antes de publicar.');
  const allowedStatuses = new Set(['publish', 'draft', 'pending', 'private']);
  const status = allowedStatuses.has(input.status) ? input.status : 'draft';

  const { restBase, canonicalSiteUrl, appPasswordsDisabled } = await resolveCanonicalWpRestBaseElectron(cleanSiteUrl);

  const mediaResult = await uploadLocalAndEmbeddedImagesElectron({
    htmlContent: content,
    restBase,
    username: cleanUsername,
    appPassword: cleanPassword,
    appPasswordsDisabled,
  });

  const body = { title, content: mediaResult.html, status };
  if (Array.isArray(input.categories) && input.categories.length > 0) {
    const ids = input.categories.filter((id) => typeof id === 'number' && Number.isInteger(id) && id > 0);
    if (ids.length > 0) body.categories = ids;
  }
  if (typeof input.excerpt === 'string' && input.excerpt.trim()) {
    body.excerpt = input.excerpt.trim().slice(0, 500);
  }

  const apiUrl = `${restBase}/wp/v2/posts`;
  const attemptPublish = (stripSpaces) =>
    wpDirectJsonElectron(apiUrl, {
      method: 'POST',
      headers: buildWpHeadersElectron(cleanUsername, cleanPassword, stripSpaces),
      body,
    });

  let postRes = await attemptPublish(mediaResult.preferredStripSpaces);
  if (postRes.status === 401 && /\s/.test(cleanPassword)) {
    const retryRes = await attemptPublish(!mediaResult.preferredStripSpaces);
    if (retryRes.ok) postRes = retryRes;
  }
  if (postRes.status === 401 || postRes.status === 403) {
    const diag = await diagnoseWpAuthElectron(restBase, cleanUsername, cleanPassword);
    if (diag.authenticated && !diag.canCreate) {
      throw new Error(`Usuário "${diag.name}" sem permissão para criar posts (altere para Colaborador, Autor, Editor ou Administrador).`);
    }
    throw new Error(mapWpErrorElectron(postRes.status, postRes.data, postRes.finalUrl, postRes.retryAfter, appPasswordsDisabled));
  }
  if (!postRes.ok || !postRes.data) {
    throw new Error(mapWpErrorElectron(postRes.status, postRes.data, postRes.finalUrl, postRes.retryAfter, appPasswordsDisabled));
  }
  const safeLink = resolveSafeHttpHref(postRes.data.link || '', canonicalSiteUrl) || canonicalSiteUrl;
  return {
    id: typeof postRes.data.id === 'number' ? postRes.data.id : 0,
    link: safeLink,
    status: typeof postRes.data.status === 'string' ? postRes.data.status : status,
    title: typeof postRes.data.title?.rendered === 'string' && postRes.data.title.rendered.trim() ? postRes.data.title.rendered.trim() : title,
    uploadedImagesCount: mediaResult.uploadedCount,
  };
}

async function fetchSafeRawTextElectron(rawUrl) {
  let currentUrl = await validateSafePublicUrl(rawUrl);
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    let response;
    try {
      response = await fetch(currentUrl.toString(), {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, text/html;q=0.8, */*;q=0.1',
          'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.8',
        },
      });
    } catch (err) {
      clearTimeout(timer);
      if (err && err.name === 'AbortError') throw new Error('Tempo limite excedido ao acessar o feed.');
      throw new Error('Não foi possível acessar este endereço.');
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get('location');
      if (!location || hop === MAX_REDIRECTS) throw new Error('Muitos redirecionamentos ao acessar o feed.');
      currentUrl = await validateSafePublicUrl(new URL(location, currentUrl.toString()).toString());
      continue;
    }

    if (!response.ok) throw new Error(`O servidor retornou erro HTTP ${response.status}.`);
    const contentType = (response.headers.get('content-type') || '').toLowerCase();
    const bodyText = (await response.text()).slice(0, MAX_BODY_BYTES);
    return { finalUrl: currentUrl.toString(), contentType, bodyText };
  }
  throw new Error('Não foi possível carregar o feed RSS.');
}

function parseRssXmlElectron(xml, feedUrl) {
  const decode = (s) => decodeHtmlEntities(s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1'));
  const toText = (s) => decode(s).replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const tagVal = (block, name) => {
    const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, 'i'));
    return m ? m[1].trim() : '';
  };
  const attrVal = (tag, name) => {
    const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i'));
    return m ? (m[1] ?? m[2] ?? '').trim() : '';
  };
  const parseDate = (s) => {
    const t = Date.parse(toText(s));
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  };
  const findImg = (block, base) => {
    const medias = block.match(/<media:(?:content|thumbnail)\b[^>]*>/gi) || [];
    for (const t of medias) {
      const u = attrVal(t, 'url');
      const tp = attrVal(t, 'type').toLowerCase();
      if (u && (!tp || tp.startsWith('image/'))) {
        const safe = resolveSafeHttpHref(u, base);
        if (safe) return safe;
      }
    }
    const encs = block.match(/<enclosure\b[^>]*>/gi) || [];
    for (const t of encs) {
      const u = attrVal(t, 'url');
      const tp = attrVal(t, 'type').toLowerCase();
      if (u && (!tp || tp.startsWith('image/'))) {
        const safe = resolveSafeHttpHref(u, base);
        if (safe) return safe;
      }
    }
    const imgM = decode(block).match(/<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
    if (imgM) {
      const safe = resolveSafeHttpHref(imgM[1] || imgM[2] || '', base);
      if (safe && !safe.toLowerCase().includes('1x1')) return safe;
    }
    return undefined;
  };

  const isAtom = /<feed\b[^>]*>/i.test(xml) && /<entry\b/i.test(xml);
  const isRss = /<rss\b|<rdf:RDF\b|<channel\b/i.test(xml) && /<item\b/i.test(xml);
  if (!isAtom && !isRss) return null;

  const items = [];
  if (isRss) {
    const ch = xml.split(/<item\b/i)[0] || xml;
    const title = toText(tagVal(ch, 'title')) || new URL(feedUrl).hostname;
    const siteUrl = resolveSafeHttpHref(toText(tagVal(ch, 'link')), feedUrl) || new URL(feedUrl).origin;
    const re = /<item\b[^>]*>([\s\S]*?)<\/item>/gi;
    let m;
    while ((m = re.exec(xml)) !== null && items.length < 30) {
      const c = m[1];
      const itemTitle = toText(tagVal(c, 'title'));
      const link = resolveSafeHttpHref(toText(tagVal(c, 'link')) || toText(tagVal(c, 'guid')), siteUrl);
      if (!itemTitle || !link) continue;
      items.push({
        id: toText(tagVal(c, 'guid')) || link,
        title: itemTitle,
        link,
        summary: toText(tagVal(c, 'description') || tagVal(c, 'content:encoded')).slice(0, 320),
        pubDate: parseDate(tagVal(c, 'pubDate') || tagVal(c, 'dc:date')),
        author: toText(tagVal(c, 'dc:creator') || tagVal(c, 'author')) || undefined,
        image: findImg(c, siteUrl),
      });
    }
    return { url: feedUrl, title, siteUrl, items };
  }

  const hd = xml.split(/<entry\b/i)[0] || xml;
  const title = toText(tagVal(hd, 'title')) || new URL(feedUrl).hostname;
  const hdLink = (hd.match(/<link\b[^>]*rel=["']alternate["'][^>]*>/i) || hd.match(/<link\b[^>]*>/i) || [''])[0];
  const siteUrl = resolveSafeHttpHref(attrVal(hdLink, 'href'), feedUrl) || new URL(feedUrl).origin;
  const re = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let m;
  while ((m = re.exec(xml)) !== null && items.length < 30) {
    const c = m[1];
    const itemTitle = toText(tagVal(c, 'title'));
    const linkTags = c.match(/<link\b[^>]*>/gi) || [];
    const altTag = linkTags.find((t) => attrVal(t, 'rel').toLowerCase() === 'alternate') || linkTags[0] || '';
    const link = resolveSafeHttpHref(attrVal(altTag, 'href'), siteUrl);
    if (!itemTitle || !link) continue;
    items.push({
      id: toText(tagVal(c, 'id')) || link,
      title: itemTitle,
      link,
      summary: toText(tagVal(c, 'summary') || tagVal(c, 'content')).slice(0, 320),
      pubDate: parseDate(tagVal(c, 'published') || tagVal(c, 'updated')),
      image: findImg(c, siteUrl),
    });
  }
  return { url: feedUrl, title, siteUrl, items };
}

async function fetchSafeRssFeedElectron(rawUrl) {
  const first = await fetchSafeRawTextElectron(rawUrl);
  const direct = parseRssXmlElectron(first.bodyText, first.finalUrl);
  if (direct) return direct;
  if (first.contentType.includes('text/html') || /<html\b/i.test(first.bodyText)) {
    const links = first.bodyText.match(/<link\b[^>]*>/gi) || [];
    for (const tag of links) {
      const rel = (tag.match(/\brel\s*=\s*(?:"([^"]*)"|'([^']*)')/i)?.[1] || '').toLowerCase();
      const type = (tag.match(/\btype\s*=\s*(?:"([^"]*)"|'([^']*)')/i)?.[1] || '').toLowerCase();
      if (rel.includes('alternate') && (type.includes('rss') || type.includes('atom') || type.includes('xml'))) {
        const href = tag.match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i)?.[1] || '';
        const safe = resolveSafeHttpHref(href, first.finalUrl);
        if (safe) {
          const second = await fetchSafeRawTextElectron(safe);
          const discovered = parseRssXmlElectron(second.bodyText, second.finalUrl);
          if (discovered) return discovered;
        }
      }
    }
  }
  throw new Error('Não foi encontrado um feed RSS ou Atom válido neste endereço.');
}

function createWindow() {
  const iconPath = path.join(__dirname, 'icon.png');
  const icon = nativeImage.createFromPath(iconPath);

  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    title: "Blue Eyes Writer",
    backgroundColor: '#f3f2f1',
    show: false,
    icon: icon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      webviewTag: true,
      spellcheck: true,
      webSecurity: false
    }
  });

  if (process.platform === 'linux') {
    win.setIcon(icon);
  }

  const indexPath = app.isPackaged
    ? path.join(process.resourcesPath, 'app.asar', 'dist', 'index.html')
    : path.join(__dirname, 'dist', 'index.html');

  win.loadFile(indexPath).catch(() => {
    win.loadFile(path.join(__dirname, 'dist', 'index.html'));
  });

  Menu.setApplicationMenu(null);

  win.once('ready-to-show', () => {
    win.show();
    win.setTitle("Blue Eyes Writer");
  });
}

app.whenReady().then(() => {
  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
