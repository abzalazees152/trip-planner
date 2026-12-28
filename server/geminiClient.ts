import { GoogleGenAI } from '@google/genai';

function resolveGeminiKey(): string {
  return process.env.GEMINI_API_KEY || process.env.AI_API_KEY || '';
}

export function isGeminiConfigured(): boolean {
  return resolveGeminiKey().trim().length > 0;
}

export const ai = new GoogleGenAI({
  apiKey: resolveGeminiKey(),
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

// Dedicated v1beta client for gemini-3.5-transcribe and gemini-3.8-flash-lite-tts
export const audioAi = new GoogleGenAI({
  apiKey: resolveGeminiKey(),
  apiVersion: 'v1beta',
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export function isRateLimitError(err: unknown): boolean {
  const status = (err as { status?: number })?.status;
  if (status === 429) return true;
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /\b429\b|rate limit|quota exceeded|resource_exhausted/i.test(msg);
}

export interface TextInteractionResult {
  output_text?: string;
  steps?: Array<{
    type: string;
    id?: string;
    name?: string;
    arguments?: Record<string, unknown>;
  }>;
}

let primaryCooldownUntil = 0;

export async function createTextInteraction(
  params: Record<string, unknown>
): Promise<TextInteractionResult> {
  // gemini-3.5-flash-lite responds in ~0.6–0.9s with full tool calling & JSON support
  if (Date.now() >= primaryCooldownUntil) {
    try {
      return (await ai.interactions.create({
        ...params,
        model: 'gemini-3.5-flash-lite',
        stream: false,
      } as Parameters<typeof ai.interactions.create>[0])) as TextInteractionResult;
    } catch (err) {
      if (!isRateLimitError(err)) throw err;
      primaryCooldownUntil = Date.now() + 5 * 60_000;
    }
  }
  return (await ai.interactions.create({
    ...params,
    model: 'gemini-helium',
    stream: false,
  } as Parameters<typeof ai.interactions.create>[0])) as TextInteractionResult;
}
