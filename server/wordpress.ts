import { validateSafePublicUrl } from './browser.ts';

export type WordPressPostStatus = 'publish' | 'draft' | 'pending' | 'private';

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

export interface WordPressPublishInput {
  siteUrl: string;
  username: string;
  appPassword: string;
  title: string;
  htmlContent: string;
  status: WordPressPostStatus;
  categories?: number[];
  excerpt?: string;
}

export interface WordPressPublishResult {
  id: number;
  link: string;
  status: string;
  title: string;
  uploadedImagesCount?: number;
}

const ALLOWED_STATUSES = new Set<WordPressPostStatus>(['publish', 'draft', 'pending', 'private']);
const WP_PROBE_TIMEOUT_MS = 10000;
const WP_REQ_TIMEOUT_MS = 15000;
const WP_MEDIA_TIMEOUT_MS = 30000;
const MAX_UPLOAD_IMAGE_BYTES = 15 * 1024 * 1024;
const MAX_IMAGES_PER_POST = 20;
const WP_USER_AGENT = 'Mozilla/5.0 (compatible; WordPressClient/1.0)';

function normalizeSiteBase(rawSiteUrl: string): string {
  let cleaned = rawSiteUrl.trim();
  if (!cleaned) {
    throw new Error('Informe a URL do seu site WordPress.');
  }
  cleaned = cleaned.replace(/\/+$/, '');
  cleaned = cleaned.replace(/\/wp-admin(\/.*)?$/i, '');
  cleaned = cleaned.replace(/\/wp-login\.php$/i, '');
  cleaned = cleaned.replace(/\/wp-json(\/.*)?$/i, '');
  return cleaned;
}

function buildWpAuthHeaders(
  username: string,
  appPassword: string,
  stripSpaces = true,
  includeJsonContentType = true
): Record<string, string> {
  const cleanUser = username.trim();
  const cleanPass = stripSpaces ? appPassword.replace(/\s+/g, '') : appPassword.trim();
  if (!cleanUser || !cleanPass) {
    throw new Error('Informe o usuário e a senha de aplicativo do WordPress.');
  }
  const token = Buffer.from(`${cleanUser}:${cleanPass}`, 'utf8').toString('base64');
  return {
    Authorization: `Basic ${token}`,
    Accept: 'application/json',
    ...(includeJsonContentType ? { 'Content-Type': 'application/json' } : {}),
    'User-Agent': WP_USER_AGENT,
  };
}

function decodeHtmlAttr(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function detectImageTypeFromBuffer(buf: Buffer): { mimeType: string; ext: string } | null {
  if (buf.length < 12) return null;
  // PNG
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
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mimeType: 'image/jpeg', ext: '.jpg' };
  }
  // GIF
  const gifSig = buf.subarray(0, 6).toString('ascii');
  if (gifSig === 'GIF87a' || gifSig === 'GIF89a') {
    return { mimeType: 'image/gif', ext: '.gif' };
  }
  // WebP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mimeType: 'image/webp', ext: '.webp' };
  }
  // AVIF
  if (buf.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = buf.subarray(8, 12).toString('ascii');
    if (brand === 'avif' || brand === 'avis' || brand === 'mif1') {
      return { mimeType: 'image/avif', ext: '.avif' };
    }
  }
  return null;
}

function buildSafeUploadFilename(rawName: string, ext: string): string {
  const withoutExt = rawName.replace(/\.[a-z0-9]{2,5}$/i, '');
  const ascii = withoutExt
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 60);
  return `${ascii || 'imagem'}${ext}`;
}

async function uploadMediaToWordPress(params: {
  restBase: string;
  username: string;
  appPassword: string;
  preferredStripSpaces: boolean;
  buffer: Buffer;
  mimeType: string;
  filename: string;
  altText?: string;
  appPasswordsDisabled: boolean;
}): Promise<{ sourceUrl: string; usedStripSpaces: boolean }> {
  const mediaUrl = await validateSafePublicUrl(`${params.restBase}/wp/v2/media`);

  const attemptUpload = async (stripSpaces: boolean) => {
    const formData = new FormData();
    const blob = new Blob([new Uint8Array(params.buffer)], { type: params.mimeType });
    formData.append('file', blob, params.filename);
    if (params.altText && params.altText.trim()) {
      const cleanAlt = params.altText.trim().slice(0, 250);
      formData.append('alt_text', cleanAlt);
      formData.append('title', cleanAlt.replace(/\.[a-z0-9]{2,5}$/i, ''));
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), WP_MEDIA_TIMEOUT_MS);
    let response: globalThis.Response;
    try {
      response = await fetch(mediaUrl.toString(), {
        method: 'POST',
        redirect: 'manual',
        signal: controller.signal,
        headers: buildWpAuthHeaders(params.username, params.appPassword, stripSpaces, false),
        body: formData,
      });
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw new Error(`Tempo limite excedido ao enviar a imagem "${params.filename}" para o WordPress.`);
      }
      throw new Error(`Não foi possível enviar a imagem "${params.filename}" para o WordPress.`);
    } finally {
      clearTimeout(timer);
    }

    const rawText = await response.text();
    let parsed: unknown = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {
      parsed = null;
    }

    return {
      ok: response.ok,
      status: response.status,
      data: parsed,
      finalUrl: mediaUrl.toString(),
      retryAfter: response.headers.get('retry-after'),
    };
  };

  let usedStripSpaces = params.preferredStripSpaces;
  let uploadRes = await attemptUpload(usedStripSpaces);

  if (uploadRes.status === 401 && /\s/.test(params.appPassword)) {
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
        `A imagem "${params.filename}" excede o tamanho máximo permitido pelo seu servidor WordPress.`
      );
    }
    if (uploadRes.status === 401 || uploadRes.status === 403) {
      const baseMsg = mapWordPressError(
        uploadRes.status,
        uploadRes.data,
        uploadRes.finalUrl,
        uploadRes.retryAfter,
        params.appPasswordsDisabled
      );
      throw new Error(
        `Falha ao enviar a imagem "${params.filename}" para a Biblioteca de Mídia (verifique se o usuário tem permissão de Autor, Editor ou Administrador). ${baseMsg}`
      );
    }
    throw new Error(
      `Falha ao enviar a imagem "${params.filename}": ${mapWordPressError(
        uploadRes.status,
        uploadRes.data,
        uploadRes.finalUrl,
        uploadRes.retryAfter,
        params.appPasswordsDisabled
      )}`
    );
  }

  const mediaObj = uploadRes.data as {
    source_url?: unknown;
    guid?: { rendered?: unknown };
  };
  const candidateUrl =
    typeof mediaObj.source_url === 'string' && mediaObj.source_url.trim()
      ? mediaObj.source_url.trim()
      : typeof mediaObj.guid?.rendered === 'string' && mediaObj.guid.rendered.trim()
      ? mediaObj.guid.rendered.trim()
      : '';

  let safeSourceUrl = '';
  if (candidateUrl) {
    try {
      const parsed = new URL(candidateUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        safeSourceUrl = parsed.toString();
      }
    } catch {
      safeSourceUrl = '';
    }
  }

  if (!safeSourceUrl) {
    throw new Error(
      `O WordPress recebeu a imagem "${params.filename}", mas não retornou uma URL válida.`
    );
  }

  return { sourceUrl: safeSourceUrl, usedStripSpaces };
}

async function uploadEmbeddedHtmlImages(params: {
  htmlContent: string;
  restBase: string;
  username: string;
  appPassword: string;
  appPasswordsDisabled: boolean;
}): Promise<{ html: string; uploadedCount: number; preferredStripSpaces: boolean }> {
  const imgTagRegex = /<img\b[^>]*>/gi;
  const matches = Array.from(params.htmlContent.matchAll(imgTagRegex));
  if (matches.length === 0) {
    return { html: params.htmlContent, uploadedCount: 0, preferredStripSpaces: true };
  }

  const uploadedCache = new Map<string, string>();
  let preferredStripSpaces = true;
  let uploadedCount = 0;
  let cursor = 0;
  let output = '';

  for (const match of matches) {
    const tag = match[0];
    const startIdx = match.index ?? 0;
    output += params.htmlContent.slice(cursor, startIdx);
    cursor = startIdx + tag.length;

    const srcMatch = tag.match(/\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const rawSrc = decodeHtmlAttr((srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? '').trim());
    if (!rawSrc || /^https?:\/\//i.test(rawSrc)) {
      output += tag;
      continue;
    }

    if (/^(file:\/\/|\/|[a-zA-Z]:[\\/])/i.test(rawSrc)) {
      throw new Error(
        'Este documento contém caminhos de imagens locais do computador. Para subir imagens locais automaticamente para o WordPress, publique usando o aplicativo desktop (AppImage) ou reinsira a imagem pelo botão Mídia.'
      );
    }

    const dataUriMatch = rawSrc.match(
      /^data:image\/(png|jpe?g|gif|webp|avif);base64,([a-zA-Z0-9+/=\s]+)$/i
    );
    if (!dataUriMatch) {
      output += tag;
      continue;
    }

    const altMatch = tag.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i);
    const altText = decodeHtmlAttr((altMatch?.[1] ?? altMatch?.[2] ?? altMatch?.[3] ?? '').trim());

    let remoteUrl = uploadedCache.get(rawSrc);
    if (!remoteUrl) {
      if (uploadedCount >= MAX_IMAGES_PER_POST) {
        throw new Error(`Limite máximo de ${MAX_IMAGES_PER_POST} imagens por publicação excedido.`);
      }

      const buffer = Buffer.from(dataUriMatch[2].replace(/\s+/g, ''), 'base64');
      if (buffer.length === 0 || buffer.length > MAX_UPLOAD_IMAGE_BYTES) {
        throw new Error('Uma das imagens excede o limite de 15 MB ou está vazia.');
      }
      const detected = detectImageTypeFromBuffer(buffer);
      if (!detected) {
        throw new Error('Formato de imagem inválido ou não suportado para envio ao WordPress.');
      }

      const safeFilename = buildSafeUploadFilename(altText || `imagem-${uploadedCount + 1}`, detected.ext);
      const uploaded = await uploadMediaToWordPress({
        restBase: params.restBase,
        username: params.username,
        appPassword: params.appPassword,
        preferredStripSpaces,
        buffer,
        mimeType: detected.mimeType,
        filename: safeFilename,
        altText: altText || undefined,
        appPasswordsDisabled: params.appPasswordsDisabled,
      });

      remoteUrl = uploaded.sourceUrl;
      preferredStripSpaces = uploaded.usedStripSpaces;
      uploadedCache.set(rawSrc, remoteUrl);
      uploadedCount += 1;
    }

    const replacedTag = tag.replace(
      /\bsrc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/i,
      `src="${escapeHtmlAttr(remoteUrl)}"`
    );
    output += replacedTag;
  }

  output += params.htmlContent.slice(cursor);
  return { html: output, uploadedCount, preferredStripSpaces };
}

/**
 * Resolve redirects (http -> https, non-www -> www) BEFORE sending Basic Auth,
 * validating every hop against private/local IP SSRF.
 */
async function resolveCanonicalWpRestBase(
  normalizedSiteUrl: string
): Promise<{ restBase: string; canonicalSiteUrl: string; appPasswordsDisabled: boolean }> {
  const defaultRestBase = `${normalizedSiteUrl}/wp-json`;
  try {
    let currentUrl = await validateSafePublicUrl(`${defaultRestBase}/`);

    for (let hop = 0; hop <= 5; hop += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), WP_PROBE_TIMEOUT_MS);

      let response: globalThis.Response;
      try {
        response = await fetch(currentUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: controller.signal,
          headers: {
            Accept: 'application/json',
            'User-Agent': WP_USER_AGENT,
          },
        });
      } finally {
        clearTimeout(timer);
      }

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location || hop === 5) break;
        currentUrl = await validateSafePublicUrl(
          new URL(location, currentUrl.toString()).toString()
        );
        continue;
      }

      const finalStr = currentUrl.toString().replace(/\/+$/, '');
      let restBase = defaultRestBase;
      const wpJsonIdx = finalStr.toLowerCase().indexOf('/wp-json');
      if (wpJsonIdx !== -1) {
        restBase = finalStr.slice(0, wpJsonIdx + '/wp-json'.length);
      }
      const canonicalSiteUrl = restBase.replace(/\/wp-json$/i, '') || normalizedSiteUrl;

      let appPasswordsDisabled = false;
      try {
        const raw = await response.text();
        const data = raw ? (JSON.parse(raw) as { authentication?: unknown }) : null;
        const authInfo = data?.authentication;
        appPasswordsDisabled =
          typeof authInfo === 'object' &&
          authInfo !== null &&
          !('application-passwords' in authInfo) &&
          Object.keys(authInfo as Record<string, unknown>).length > 0;
      } catch {
        appPasswordsDisabled = false;
      }

      return { restBase, canonicalSiteUrl, appPasswordsDisabled };
    }
  } catch {
    // Fall back to normalized URL if probe fails
  }

  return {
    restBase: defaultRestBase,
    canonicalSiteUrl: normalizedSiteUrl,
    appPasswordsDisabled: false,
  };
}

async function wpDirectJson(
  endpointUrl: string,
  options: {
    method: 'GET' | 'POST';
    headers: Record<string, string>;
    body?: Record<string, unknown>;
  }
): Promise<{ ok: boolean; status: number; data: unknown; finalUrl: string; retryAfter: string | null }> {
  const validated = await validateSafePublicUrl(endpointUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), WP_REQ_TIMEOUT_MS);

  let response: globalThis.Response;
  try {
    response = await fetch(validated.toString(), {
      method: options.method,
      redirect: 'manual',
      signal: controller.signal,
      headers: options.headers,
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Tempo limite excedido ao conectar ao WordPress.');
    }
    throw new Error('Não foi possível conectar ao site WordPress informado.');
  } finally {
    clearTimeout(timer);
  }

  const rawText = await response.text();
  let parsed: unknown = null;
  try {
    parsed = rawText ? JSON.parse(rawText) : null;
  } catch {
    parsed = null;
  }

  return {
    ok: response.ok,
    status: response.status,
    data: parsed,
    finalUrl: validated.toString(),
    retryAfter: response.headers.get('retry-after'),
  };
}

function mapWordPressError(
  status: number,
  data: unknown,
  finalUrl?: string,
  retryAfter?: string | null,
  appPasswordsDisabled?: boolean
): string {
  const wpCode =
    data && typeof data === 'object' && typeof (data as { code?: unknown }).code === 'string'
      ? (data as { code: string }).code
      : '';
  const wpMsg =
    data && typeof data === 'object' && typeof (data as { message?: unknown }).message === 'string'
      ? (data as { message: string }).message
      : '';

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

  if (
    appPasswordsDisabled ||
    wpCode === 'application_passwords_disabled' ||
    wpCode === 'application_passwords_disabled_for_user'
  ) {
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
    return (
      'Autenticação recusada pelo WordPress. Verifique o usuário, a Senha de Aplicativo e o cabeçalho Authorization no servidor.' +
      (wpMsg ? ` (${wpMsg})` : '')
    );
  }
  if (status === 404) {
    return 'API REST do WordPress (/wp-json/wp/v2) não encontrada neste endereço. Verifique a URL e os links permanentes do site.';
  }
  return wpMsg
    ? `Erro do WordPress (HTTP ${status}): ${wpMsg}`
    : `O WordPress retornou erro HTTP ${status}.`;
}

async function diagnoseWordPressAuth(
  restBase: string,
  username: string,
  appPassword: string
): Promise<{
  authenticated: boolean;
  canCreate: boolean;
  name: string;
  slug: string;
  status: number;
  data: unknown;
  finalUrl: string;
  retryAfter: string | null;
}> {
  const tryUsersMe = (stripSpaces: boolean) =>
    wpDirectJson(`${restBase}/wp/v2/users/me?context=edit`, {
      method: 'GET',
      headers: buildWpAuthHeaders(username, appPassword, stripSpaces),
    });

  let res = await tryUsersMe(true);
  if (res.status === 401 && /\s/.test(appPassword)) {
    const retry = await tryUsersMe(false);
    if (retry.status === 200) res = retry;
  }

  if (res.status === 200 && res.data && typeof res.data === 'object') {
    const obj = res.data as {
      id?: unknown;
      name?: unknown;
      slug?: unknown;
      capabilities?: Record<string, unknown>;
      roles?: unknown[];
    };
    if (obj.id) {
      const capabilities = obj.capabilities || {};
      const roles = Array.isArray(obj.roles) ? obj.roles : [];
      const canCreate = Boolean(
        capabilities.edit_posts ||
          capabilities.publish_posts ||
          roles.some((r) =>
            ['administrator', 'editor', 'author', 'contributor'].includes(String(r).toLowerCase())
          )
      );
      return {
        authenticated: true,
        canCreate,
        name: typeof obj.name === 'string' && obj.name.trim() ? obj.name : username.trim(),
        slug: typeof obj.slug === 'string' && obj.slug.trim() ? obj.slug : username.trim(),
        status: res.status,
        data: res.data,
        finalUrl: res.finalUrl,
        retryAfter: res.retryAfter,
      };
    }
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

export async function testWordPressConnection(
  rawSiteUrl: string,
  username: string,
  appPassword: string
): Promise<WordPressTestResult> {
  const validated = await validateSafePublicUrl(normalizeSiteBase(rawSiteUrl));
  const cleanSiteUrl = validated.toString().replace(/\/+$/, '');

  const { restBase, canonicalSiteUrl, appPasswordsDisabled } =
    await resolveCanonicalWpRestBase(cleanSiteUrl);

  const diag = await diagnoseWordPressAuth(restBase, username, appPassword);

  if (!diag.authenticated) {
    throw new Error(
      mapWordPressError(
        diag.status,
        diag.data,
        diag.finalUrl,
        diag.retryAfter,
        appPasswordsDisabled
      )
    );
  }

  if (!diag.canCreate) {
    throw new Error(
      `Usuário "${diag.name}" conectado, mas sem permissão para criar posts (altere a função para Colaborador, Autor, Editor ou Administrador).`
    );
  }

  // Fetch categories opportunistically (non-fatal if restricted)
  let categories: WordPressCategory[] = [];
  try {
    const catRes = await wpDirectJson(
      `${restBase}/wp/v2/categories?per_page=50&orderby=count&order=desc`,
      {
        method: 'GET',
        headers: buildWpAuthHeaders(username, appPassword, true),
      }
    );
    if (catRes.ok && Array.isArray(catRes.data)) {
      categories = catRes.data
        .filter(
          (c): c is { id: number; name: string; count?: number } =>
            Boolean(c) &&
            typeof c === 'object' &&
            typeof (c as { id?: unknown }).id === 'number' &&
            typeof (c as { name?: unknown }).name === 'string'
        )
        .map((c) => ({
          id: c.id,
          name: c.name,
          count: typeof c.count === 'number' ? c.count : 0,
        }));
    }
  } catch {
    categories = [];
  }

  return {
    siteUrl: canonicalSiteUrl,
    userName: diag.name,
    userSlug: diag.slug,
    categories,
  };
}

export async function publishWordPressPost(
  input: WordPressPublishInput
): Promise<WordPressPublishResult> {
  const validated = await validateSafePublicUrl(normalizeSiteBase(input.siteUrl));
  const cleanSiteUrl = validated.toString().replace(/\/+$/, '');
  const cleanUsername = input.username.trim();
  const cleanPassword = input.appPassword.trim();

  const title = input.title.trim();
  const content = input.htmlContent.trim();
  if (!title) {
    throw new Error('Informe um título para a publicação.');
  }
  if (!content) {
    throw new Error('O documento está vazio. Escreva algum conteúdo antes de publicar.');
  }

  const status: WordPressPostStatus = ALLOWED_STATUSES.has(input.status)
    ? input.status
    : 'draft';

  const { restBase, canonicalSiteUrl, appPasswordsDisabled } =
    await resolveCanonicalWpRestBase(cleanSiteUrl);

  const mediaResult = await uploadEmbeddedHtmlImages({
    htmlContent: content,
    restBase,
    username: cleanUsername,
    appPassword: cleanPassword,
    appPasswordsDisabled,
  });

  const body: Record<string, unknown> = {
    title,
    content: mediaResult.html,
    status,
  };

  if (Array.isArray(input.categories) && input.categories.length > 0) {
    const validIds = input.categories.filter(
      (id) => typeof id === 'number' && Number.isInteger(id) && id > 0
    );
    if (validIds.length > 0) {
      body.categories = validIds;
    }
  }

  if (typeof input.excerpt === 'string' && input.excerpt.trim()) {
    body.excerpt = input.excerpt.trim().slice(0, 500);
  }

  const apiUrl = `${restBase}/wp/v2/posts`;

  const attemptPublish = (stripSpaces: boolean) =>
    wpDirectJson(apiUrl, {
      method: 'POST',
      headers: buildWpAuthHeaders(cleanUsername, cleanPassword, stripSpaces),
      body,
    });

  let postRes = await attemptPublish(mediaResult.preferredStripSpaces);

  if (postRes.status === 401 && /\s/.test(cleanPassword)) {
    const retryRes = await attemptPublish(!mediaResult.preferredStripSpaces);
    if (retryRes.ok) {
      postRes = retryRes;
    }
  }

  if (postRes.status === 401 || postRes.status === 403) {
    const diag = await diagnoseWordPressAuth(restBase, cleanUsername, cleanPassword);
    if (diag.authenticated && !diag.canCreate) {
      throw new Error(
        `Usuário "${diag.name}" sem permissão para criar posts (altere para Colaborador, Autor, Editor ou Administrador).`
      );
    }
    throw new Error(
      mapWordPressError(
        postRes.status,
        postRes.data,
        postRes.finalUrl,
        postRes.retryAfter,
        appPasswordsDisabled
      )
    );
  }

  if (!postRes.ok || !postRes.data || typeof postRes.data !== 'object') {
    throw new Error(
      mapWordPressError(
        postRes.status,
        postRes.data,
        postRes.finalUrl,
        postRes.retryAfter,
        appPasswordsDisabled
      )
    );
  }

  const postObj = postRes.data as {
    id?: unknown;
    link?: unknown;
    status?: unknown;
    title?: { rendered?: unknown };
  };

  let safeLink = canonicalSiteUrl;
  if (typeof postObj.link === 'string') {
    try {
      const parsedLink = new URL(postObj.link);
      if (parsedLink.protocol === 'http:' || parsedLink.protocol === 'https:') {
        safeLink = parsedLink.toString();
      }
    } catch {
      safeLink = canonicalSiteUrl;
    }
  }

  return {
    id: typeof postObj.id === 'number' ? postObj.id : 0,
    link: safeLink,
    status: typeof postObj.status === 'string' ? postObj.status : status,
    title:
      typeof postObj.title?.rendered === 'string' && postObj.title.rendered.trim()
        ? postObj.title.rendered.trim()
        : title,
    uploadedImagesCount: mediaResult.uploadedCount,
  };
}
