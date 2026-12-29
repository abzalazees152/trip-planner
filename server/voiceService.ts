import { audioAi, isGeminiConfigured, isRateLimitError } from './geminiClient';
import type { VoiceStatus } from '../src/types/trip';

let geminiTtsRateLimitedUntil = 0;

export class VoiceServiceError extends Error {
  status: number;
  code: string;

  constructor(message: string, status = 502, code = 'VOICE_ERROR') {
    super(message);
    this.name = 'VoiceServiceError';
    this.status = status;
    this.code = code;
  }
}

export function getVoiceStatus(): VoiceStatus {
  const geminiSpeechConfigured =
    isGeminiConfigured() && Date.now() >= geminiTtsRateLimitedUntil;
  const preferredEngine: VoiceStatus['preferredEngine'] = geminiSpeechConfigured
    ? 'gemini'
    : 'browser';

  return {
    geminiSpeechConfigured,
    preferredEngine,
  };
}

export async function synthesizeSpeech(
  text: string,
  _options?: { engine?: 'gemini' | 'auto' }
): Promise<{ audioBase64: string; mimeType: string; engine: 'gemini' }> {
  const cleanText = text.trim().slice(0, 2500);
  if (!cleanText) {
    throw new VoiceServiceError('Text to synthesize cannot be empty.', 400, 'INVALID_INPUT');
  }

  if (!isGeminiConfigured()) {
    throw new VoiceServiceError(
      'GEMINI_API_KEY is not configured. Using browser voice playback.',
      503,
      'GEMINI_NOT_CONFIGURED'
    );
  }

  if (Date.now() < geminiTtsRateLimitedUntil) {
    throw new VoiceServiceError(
      'Gemini speech rate limit reached temporarily. Using browser voice playback.',
      429,
      'GEMINI_TTS_RATE_LIMITED'
    );
  }

  try {
    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text: cleanText,
          annotations: [
            {
              type: 'speech_metadata',
              style: 'Warm, crisp, concise travel concierge',
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            language: 'en-US',
            voice: 'Kore',
          },
        ],
      },
      store: false,
    });

    const audio = interaction.output_audio;
    if (!audio?.data) {
      throw new VoiceServiceError('Gemini TTS returned no audio data.', 502, 'GEMINI_TTS_EMPTY');
    }

    const mimeRaw = audio.mime_type || 'audio/wav';
    let finalBase64 = audio.data;
    let finalMime = mimeRaw;

    if (/pcm|l16/i.test(mimeRaw)) {
      const pcmBuf = Buffer.from(audio.data, 'base64');
      const isAlreadyWav =
        pcmBuf.length >= 12 &&
        pcmBuf.subarray(0, 4).toString('ascii') === 'RIFF' &&
        pcmBuf.subarray(8, 12).toString('ascii') === 'WAVE';
      if (!isAlreadyWav) {
        const rateMatch = mimeRaw.match(/rate=(\d+)/i);
        const sampleRate = rateMatch ? Number(rateMatch[1]) : 24000;
        const header = Buffer.alloc(44);
        header.write('RIFF', 0);
        header.writeUInt32LE(36 + pcmBuf.length, 4);
        header.write('WAVE', 8);
        header.write('fmt ', 12);
        header.writeUInt32LE(16, 16);
        header.writeUInt16LE(1, 20);
        header.writeUInt16LE(1, 22);
        header.writeUInt32LE(sampleRate, 24);
        header.writeUInt32LE(sampleRate * 2, 28);
        header.writeUInt16LE(2, 32);
        header.writeUInt16LE(16, 34);
        header.write('data', 36);
        header.writeUInt32LE(pcmBuf.length, 40);
        finalBase64 = Buffer.concat([header, pcmBuf]).toString('base64');
        finalMime = 'audio/wav';
      }
    }

    return {
      audioBase64: finalBase64,
      mimeType: finalMime,
      engine: 'gemini',
    };
  } catch (err) {
    if (err instanceof VoiceServiceError) throw err;
    if (isRateLimitError(err)) {
      geminiTtsRateLimitedUntil = Date.now() + 15 * 60 * 1000;
      throw new VoiceServiceError(
        'Gemini speech rate limit reached temporarily. Using browser voice playback.',
        429,
        'GEMINI_TTS_RATE_LIMITED'
      );
    }
    throw new VoiceServiceError(
      err instanceof Error ? err.message : 'Gemini speech synthesis failed.',
      502,
      'GEMINI_TTS_FAILED'
    );
  }
}

export async function transcribeAudio(
  audioBase64: string,
  mimeType: string
): Promise<{ text: string; engine: 'gemini' }> {
  const cleanBase64 = audioBase64.replace(/^data:[^;]+;base64,/, '').trim();
  if (!cleanBase64) {
    throw new VoiceServiceError('Audio payload is empty.', 400, 'INVALID_INPUT');
  }

  const safeMime = (mimeType || 'audio/webm').split(';')[0].trim();

  if (!isGeminiConfigured()) {
    throw new VoiceServiceError(
      'GEMINI_API_KEY is not configured for audio transcription.',
      503,
      'GEMINI_NOT_CONFIGURED'
    );
  }

  const interaction = await audioAi.interactions.create({
    model: 'gemini-3.5-transcribe',
    input: [
      {
        type: 'audio',
        data: cleanBase64,
        mime_type: safeMime,
      },
      {
        type: 'text',
        text: 'Transcribe the spoken travel request verbatim. Return only the transcript text.',
      },
    ],
    store: false,
  });
  const transcript = interaction.output_text?.trim() || '';
  if (!transcript) {
    throw new VoiceServiceError('No speech detected in the recording.', 422, 'EMPTY_TRANSCRIPT');
  }
  return { text: transcript, engine: 'gemini' };
}
