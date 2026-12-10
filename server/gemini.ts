import { GoogleGenAI } from '@google/genai';

export const GEMINI_MODEL = 'gemini-3-flash-preview';

export function createGeminiClient(apiKey: string): GoogleGenAI {
  const trimmedKey = apiKey.trim();
  if (!trimmedKey) {
    throw new Error('Chave Gemini API não informada. Configure sua chave em IA > API Key.');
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
