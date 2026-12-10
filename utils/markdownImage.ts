/**
 * Utilities for inserting and safely rendering local desktop (Electron) and web images in Markdown.
 */

export function encodeFilePathToFileUrl(rawPath: string): string {
  const trimmed = rawPath.trim();
  if (!trimmed) return '';

  // Already a file:// URL — normalize spaces & special chars in its path
  if (/^file:\/\//i.test(trimmed)) {
    const withoutScheme = trimmed.replace(/^file:\/\//i, '');
    const decoded = withoutScheme
      .split('/')
      .map((segment) => safeDecodeSegment(segment))
      .join('/');
    return `file://${encodePathSegments(decoded)}`;
  }

  // Windows absolute path (e.g. C:\Users\name\image.png)
  if (/^[a-zA-Z]:[\\/]/.test(trimmed)) {
    const normalized = trimmed.replace(/\\/g, '/');
    return `file:///${encodePathSegments(normalized)}`;
  }

  // POSIX absolute path (e.g. /home/user/Imagens/Captura de tela.png)
  if (trimmed.startsWith('/')) {
    return `file://${encodePathSegments(trimmed)}`;
  }

  return trimmed;
}

function safeDecodeSegment(input: string): string {
  try {
    return decodeURIComponent(input);
  } catch {
    return input;
  }
}

function encodePathSegments(pathStr: string): string {
  return pathStr
    .split('/')
    .map((segment, index) => {
      // Preserve Windows drive letter segment like "C:"
      if (index === 0 && /^[a-zA-Z]:$/.test(segment)) return segment;
      return encodeURIComponent(segment)
        .replace(/\(/g, '%28')
        .replace(/\)/g, '%29');
    })
    .join('/');
}

/**
 * Normalizes local image paths inside Markdown so CommonMark / GFM parsers
 * (react-markdown, marked) properly render images even when paths have spaces,
 * parentheses, or lack the `file://` prefix.
 *
 * Example:
 *   ![foto](/home/user/Captura de tela.png)
 *   -> ![foto](file:///home/user/Captura%20de%20tela.png)
 */
export function normalizeMarkdownLocalImages(markdown: string): string {
  if (!markdown || !markdown.includes('![')) return markdown;

  return markdown.replace(
    /!\[([^\]]*)\]\(([^)\r\n]+)\)/g,
    (fullMatch, alt: string, rawTarget: string) => {
      let target = rawTarget.trim();
      if (!target) return fullMatch;

      // Unwrap optional angle brackets <...>
      if (target.startsWith('<') && target.endsWith('>')) {
        target = target.slice(1, -1).trim();
      }

      // Skip already-valid web or data URLs
      if (/^(https?:|data:image\/)/i.test(target)) {
        return fullMatch;
      }

      // Handle POSIX absolute paths (/home/...), Windows paths (C:\...), or file:// URLs
      if (
        target.startsWith('/') ||
        /^[a-zA-Z]:[\\/]/.test(target) ||
        /^file:\/\//i.test(target)
      ) {
        const fileUrl = encodeFilePathToFileUrl(target);
        return `![${alt}](${fileUrl})`;
      }

      return fullMatch;
    }
  );
}

/**
 * Safe URL transform for react-markdown v9 that permits http/https/mailto,
 * local desktop file:// image paths (for Electron Linux AppImage), and safe
 * raster data:image/* URIs while blocking javascript: and unsafe data: payloads.
 */
export function safeMarkdownUrlTransform(url: string): string {
  const trimmed = (url || '').trim();
  if (!trimmed) return '';

  if (
    /^(https?:|mailto:|file:|#|\/)/i.test(trimmed) ||
    /^data:image\/(png|jpe?g|gif|webp|avif);base64,/i.test(trimmed)
  ) {
    return trimmed;
  }

  // Allow relative paths that do not contain a colon before the first slash
  const colonIdx = trimmed.indexOf(':');
  const slashIdx = trimmed.indexOf('/');
  if (colonIdx === -1 || (slashIdx !== -1 && slashIdx < colonIdx)) {
    return trimmed;
  }

  return '';
}

export function getElectronFilePath(file: File): string | null {
  try {
    const bridge = (
      window as unknown as {
        electronFiles?: { getPathForFile?: (f: File) => string };
      }
    ).electronFiles;
    if (bridge?.getPathForFile) {
      const p = bridge.getPathForFile(file);
      if (typeof p === 'string' && p.trim()) return p.trim();
    }
  } catch {
    // ignore
  }

  const legacyPath = (file as File & { path?: string }).path;
  if (typeof legacyPath === 'string' && legacyPath.trim()) {
    return legacyPath.trim();
  }
  return null;
}
