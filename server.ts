import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createGeminiClient, GEMINI_MODEL } from './server/gemini.ts';
import { fetchSafePage, searchWikipedia } from './server/browser.ts';
import { fetchSafeRssFeed } from './server/rss.ts';
import {
  testWordPressConnection,
  publishWordPressPost,
  type WordPressPostStatus,
} from './server/wordpress.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const ALLOWED_HELP_TYPES = new Set(['completar', 'corrigir', 'explicar']);

interface ChatHistoryMessage {
  role: 'user' | 'model';
  text: string;
}

function getErrorStatus(err: unknown): number {
  if (err && typeof err === 'object') {
    const record = err as Record<string, unknown>;
    if (typeof record.status === 'number' && record.status >= 400 && record.status < 600) {
      return record.status;
    }
    if (typeof record.code === 'number' && record.code >= 400 && record.code < 600) {
      return record.code;
    }
  }
  return 500;
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return 'Erro ao comunicar com a Blue IA.';
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 2): Promise<T> {
  let attempt = 0;
  let lastError: unknown;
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

function getRequestApiKey(req: Request): string {
  return (req.header('x-gemini-api-key') || '').trim();
}

async function createServer() {
  const app = express();

  app.use(express.json({ limit: '15mb' }));

  app.post('/api/ai/help', async (req: Request, res: Response) => {
    try {
      const apiKey = getRequestApiKey(req);
      if (!apiKey) {
        res.status(401).json({
          error: 'Configure sua própria chave Gemini API em IA > API Key para usar este recurso.',
        });
        return;
      }

      const { type, context } = req.body as { type?: unknown; context?: unknown };

      if (typeof type !== 'string' || !ALLOWED_HELP_TYPES.has(type)) {
        res.status(400).json({ error: 'Tipo de tarefa de IA inválido.' });
        return;
      }
      if (typeof context !== 'string') {
        res.status(400).json({ error: 'Contexto inválido.' });
        return;
      }

      const ai = createGeminiClient(apiKey);
      const response = await withRetry(() =>
        ai.models.generateContent({
          model: GEMINI_MODEL,
          contents: `Tarefa: ${type}. Contexto: ${context}. Responda em Markdown Português.`,
        })
      );

      res.json({ text: response.text || '' });
    } catch (err) {
      console.error('Erro em /api/ai/help:', getErrorMessage(err));
      const status = getErrorStatus(err);
      res.status(status).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/ai/chat', async (req: Request, res: Response) => {
    try {
      const apiKey = getRequestApiKey(req);
      if (!apiKey) {
        res.status(401).json({
          error: 'Configure sua própria chave Gemini API em IA > API Key para usar o chat.',
        });
        return;
      }

      const { message, history } = req.body as {
        message?: unknown;
        history?: unknown;
      };

      if (typeof message !== 'string' || !message.trim()) {
        res.status(400).json({ error: 'Mensagem inválida.' });
        return;
      }

      const sanitizedHistory: ChatHistoryMessage[] = Array.isArray(history)
        ? history.filter(
            (item): item is ChatHistoryMessage =>
              Boolean(item) &&
              typeof item === 'object' &&
              ((item as ChatHistoryMessage).role === 'user' ||
                (item as ChatHistoryMessage).role === 'model') &&
              typeof (item as ChatHistoryMessage).text === 'string'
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

      res.json({ text: response.text || 'Sem resposta' });
    } catch (err) {
      console.error('Erro em /api/ai/chat:', getErrorMessage(err));
      const status = getErrorStatus(err);
      res.status(status).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/browser/fetch', async (req: Request, res: Response) => {
    try {
      const { url } = req.body as { url?: unknown };
      if (typeof url !== 'string' || !url.trim()) {
        res.status(400).json({ error: 'Informe uma URL válida.' });
        return;
      }
      const page = await fetchSafePage(url);
      res.json(page);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Não foi possível abrir a página.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/browser/search', async (req: Request, res: Response) => {
    try {
      const { query } = req.body as { query?: unknown };
      if (typeof query !== 'string' || !query.trim()) {
        res.status(400).json({ error: 'Informe um termo para pesquisar na Wikipédia.' });
        return;
      }
      const results = await searchWikipedia(query);
      res.json({ results });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erro ao pesquisar na Wikipédia.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/rss/fetch', async (req: Request, res: Response) => {
    try {
      const { url } = req.body as { url?: unknown };
      if (typeof url !== 'string' || !url.trim()) {
        res.status(400).json({ error: 'Informe a URL do feed RSS.' });
        return;
      }
      const feed = await fetchSafeRssFeed(url);
      res.json(feed);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Não foi possível carregar o feed RSS.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/wordpress/test', async (req: Request, res: Response) => {
    try {
      const { siteUrl, username, appPassword } = req.body as {
        siteUrl?: unknown;
        username?: unknown;
        appPassword?: unknown;
      };
      if (
        typeof siteUrl !== 'string' ||
        typeof username !== 'string' ||
        typeof appPassword !== 'string'
      ) {
        res.status(400).json({ error: 'Informe a URL do site, o usuário e a senha de aplicativo.' });
        return;
      }
      const result = await testWordPressConnection(siteUrl, username, appPassword);
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Erro ao conectar ao WordPress.';
      res.status(400).json({ error: message });
    }
  });

  app.post('/api/wordpress/publish', async (req: Request, res: Response) => {
    try {
      const { siteUrl, username, appPassword, title, htmlContent, status, categories, excerpt } =
        req.body as {
          siteUrl?: unknown;
          username?: unknown;
          appPassword?: unknown;
          title?: unknown;
          htmlContent?: unknown;
          status?: unknown;
          categories?: unknown;
          excerpt?: unknown;
        };

      if (
        typeof siteUrl !== 'string' ||
        typeof username !== 'string' ||
        typeof appPassword !== 'string' ||
        typeof title !== 'string' ||
        typeof htmlContent !== 'string'
      ) {
        res.status(400).json({ error: 'Dados incompletos para publicação no WordPress.' });
        return;
      }

      const result = await publishWordPressPost({
        siteUrl,
        username,
        appPassword,
        title,
        htmlContent,
        status: (typeof status === 'string' ? status : 'draft') as WordPressPostStatus,
        categories: Array.isArray(categories)
          ? categories.filter((n): n is number => typeof n === 'number')
          : undefined,
        excerpt: typeof excerpt === 'string' ? excerpt : undefined,
      });
      res.json(result);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Erro ao publicar no WordPress.';
      res.status(400).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Blue Eyes Writer server running on http://0.0.0.0:${PORT}`);
  });
}

createServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
