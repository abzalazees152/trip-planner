import { audioAi, isGeminiConfigured } from './geminiClient';
import type { VoiceStatus } from '../src/types/trip';

const DEFAULT_ELEVENLABS_VOICE_ID = '21m00Tcm4TlvDq8ikWAM';
const REQUEST_TIMEOUT_MS = 20_000;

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
  const elevenLabsConfigured = Boolean(process.env.ELEVENLABS_API_KEY?.trim());
  const geminiSpeechConfigured = isGeminiConfigured();
  const preferredEngine: VoiceStatus['preferredEngine'] = elevenLabsConfigured
    ? 'elevenlabs'
    : geminiSpeechConfigured
      ? 'gemini'
      : 'browser';

  return {
    elevenLabsConfigured,
    geminiSpeechConfigured,
    preferredEngine,
    voiceId: process.env.ELEVENLABS_VOICE_ID?.trim() || undefined,
  };
}

export async function synthesizeSpeech(
  text: string,
  options?: { engine?: 'elevenlabs' | 'gemini' | 'auto' }
): Promise<{ audioBase64: string; mimeType: string; engine: 'elevenlabs' | 'gemini' }> {
  const cleanText = text.trim().slice(0, 2500);
  if (!cleanText) {
    throw new VoiceServiceError('Text to synthesize cannot be empty.', 400, 'INVALID_INPUT');
  }

  const requested = options?.engine ?? 'auto';
  const elevenKey = process.env.ELEVENLABS_API_KEY?.trim();
  const voiceId = (process.env.ELEVENLABS_VOICE_ID?.trim() || DEFAULT_ELEVENLABS_VOICE_ID).replace(
    /[^a-zA-Z0-9_-]/g,
    ''
  );

  if (requested === 'elevenlabs' && !elevenKey) {
    throw new VoiceServiceError(
      'ElevenLabs API key is not configured. Add ELEVENLABS_API_KEY in Settings > Secrets.',
      503,
      'ELEVENLABS_NOT_CONFIGURED'
    );
  }

  if ((requested === 'elevenlabs' || requested === 'auto') && elevenKey) {
    const res = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'audio/mpeg',
          'xi-api-key': elevenKey,
        },
        body: JSON.stringify({
          text: cleanText,
          model_id: 'eleven_multilingual_v2',
          voice_settings: {
            stability: 0.5,
            similarity_boost: 0.75,
          },
        }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new VoiceServiceError(
        `ElevenLabs TTS failed (${res.status}): ${errText.slice(0, 200)}`,
        res.status,
        'ELEVENLABS_TTS_FAILED'
      );
    }

    const buf = Buffer.from(await res.arrayBuffer());
    return {
      audioBase64: buf.toString('base64'),
      mimeType: 'audio/mpeg',
      engine: 'elevenlabs',
    };
  }

  if ((requested === 'gemini' || requested === 'auto') && isGeminiConfigured()) {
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

    return {
      audioBase64: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
      engine: 'gemini',
    };
  }

  throw new VoiceServiceError(
    'No server TTS provider is configured. Set ELEVENLABS_API_KEY in Settings > Secrets.',
    503,
    'TTS_NOT_CONFIGURED'
  );
}

export async function transcribeAudio(
  audioBase64: string,
  mimeType: string
): Promise<{ text: string; engine: 'elevenlabs' | 'gemini' }> {
  const cleanBase64 = audioBase64.replace(/^data:[^;]+;base64,/, '').trim();
  if (!cleanBase64) {
    throw new VoiceServiceError('Audio payload is empty.', 400, 'INVALID_INPUT');
  }

  const safeMime = (mimeType || 'audio/webm').split(';')[0].trim();
  const elevenKey = process.env.ELEVENLABS_API_KEY?.trim();

  if (elevenKey) {
    const bytes = Buffer.from(cleanBase64, 'base64');
    const ext = safeMime.includes('wav')
      ? 'wav'
      : safeMime.includes('mp4') || safeMime.includes('m4a')
        ? 'm4a'
        : safeMime.includes('mpeg') || safeMime.includes('mp3')
          ? 'mp3'
          : 'webm';
    const form = new FormData();
    form.append('model_id', 'scribe_v1');
    form.append('file', new Blob([bytes], { type: safeMime }), `recording.${ext}`);

    const res = await fetch('https://api.elevenlabs.io/v1/speech-to-text', {
      method: 'POST',
      headers: {
        'xi-api-key': elevenKey,
      },
      body: form,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    if (res.ok) {
      const data = (await res.json()) as { text?: string };
      if (data.text && data.text.trim().length > 0) {
        return { text: data.text.trim(), engine: 'elevenlabs' };
      }
    }
    // If ElevenLabs STT fails or is unsupported on key plan, continue to Gemini transcription if available
    if (!isGeminiConfigured()) {
      const errText = await res.text().catch(() => '');
      throw new VoiceServiceError(
        `ElevenLabs STT failed (${res.status}): ${errText.slice(0, 180)}`,
        res.status,
        'ELEVENLABS_STT_FAILED'
      );
    }
  }

  if (isGeminiConfigured()) {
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

  throw new VoiceServiceError(
    'No server speech-to-text provider is configured.',
    503,
    'STT_NOT_CONFIGURED'
  );
}
