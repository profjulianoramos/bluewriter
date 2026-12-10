import { ChatMessage } from '../types';

export type AiHelpTask = 'completar' | 'corrigir' | 'explicar';

const STORAGE_KEY = 'GEMINI_API_KEY';

interface ApiErrorPayload {
  error?: string;
}

interface ElectronAiResult {
  ok: boolean;
  text?: string;
  error?: string;
}

interface ElectronAiBridge {
  help: (payload: { apiKey: string; type: AiHelpTask; context: string }) => Promise<ElectronAiResult>;
  chat: (payload: { apiKey: string; message: string; history: ChatMessage[] }) => Promise<ElectronAiResult>;
}

declare global {
  interface Window {
    electronAi?: ElectronAiBridge;
  }
}

export function getUserApiKey(): string {
  return (localStorage.getItem(STORAGE_KEY) || '').trim();
}

export function setUserApiKey(apiKey: string): void {
  const trimmed = apiKey.trim();
  if (trimmed) {
    localStorage.setItem(STORAGE_KEY, trimmed);
  } else {
    localStorage.removeItem(STORAGE_KEY);
  }
}

export function clearUserApiKey(): void {
  localStorage.removeItem(STORAGE_KEY);
}

export async function requestAiHelp(type: AiHelpTask, context: string): Promise<string> {
  const apiKey = getUserApiKey();
  if (!apiKey) {
    throw new Error('Configure sua própria chave Gemini API em IA > API Key.');
  }

  if (window.electronAi) {
    const result = await window.electronAi.help({ apiKey, type, context });
    if (!result.ok) {
      throw new Error(result.error || 'Erro ao conectar com a Blue IA. Verifique sua chave API.');
    }
    return result.text || '';
  }

  const response = await fetch('/api/ai/help', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Gemini-Api-Key': apiKey,
    },
    body: JSON.stringify({ type, context }),
  });

  const data = (await response.json().catch(() => ({}))) as { text?: string } & ApiErrorPayload;

  if (!response.ok) {
    throw new Error(data.error || 'Erro ao conectar com a Blue IA. Verifique sua chave API.');
  }

  return data.text || '';
}

export async function requestAiChat(message: string, history: ChatMessage[]): Promise<string> {
  const apiKey = getUserApiKey();
  if (!apiKey) {
    throw new Error('Configure sua própria chave Gemini API em IA > API Key.');
  }

  if (window.electronAi) {
    const result = await window.electronAi.chat({ apiKey, message, history });
    if (!result.ok) {
      throw new Error(result.error || 'Erro ao processar mensagem na Blue IA. Verifique sua chave API.');
    }
    return result.text || 'Sem resposta';
  }

  const response = await fetch('/api/ai/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Gemini-Api-Key': apiKey,
    },
    body: JSON.stringify({ message, history }),
  });

  const data = (await response.json().catch(() => ({}))) as { text?: string } & ApiErrorPayload;

  if (!response.ok) {
    throw new Error(data.error || 'Erro ao processar mensagem na Blue IA. Verifique sua chave API.');
  }

  return data.text || 'Sem resposta';
}
