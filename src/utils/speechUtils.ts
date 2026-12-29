export interface SpeechRecognitionResultItem {
  readonly transcript: string;
  readonly confidence: number;
}

export interface SpeechRecognitionResultEntry {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: SpeechRecognitionResultItem;
}

export interface SpeechRecognitionEventLike {
  readonly resultIndex: number;
  readonly results: {
    readonly length: number;
    [index: number]: SpeechRecognitionResultEntry;
  };
}

export interface SpeechRecognitionErrorEventLike {
  readonly error: string;
  readonly message?: string;
}

export interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

export function getSpeechRecognitionConstructor(
  win?: {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  } | null
): SpeechRecognitionCtor | null {
  const target =
    win ?? (typeof window !== 'undefined' ? (window as unknown as {
      SpeechRecognition?: SpeechRecognitionCtor;
      webkitSpeechRecognition?: SpeechRecognitionCtor;
    }) : null);

  if (!target) return null;
  return target.SpeechRecognition ?? target.webkitSpeechRecognition ?? null;
}

export function isSpeechRecognitionSupported(
  win?: {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  } | null
): boolean {
  return Boolean(getSpeechRecognitionConstructor(win));
}

export function mapSpeechErrorMessage(code: string): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Microphone permission denied. Allow microphone access in your browser address bar and try again, or type your message below.';
    case 'audio-capture':
      return 'No microphone was detected. Connect a microphone or check your system audio settings.';
    case 'no-speech':
      return 'No speech detected. Click the microphone button and speak clearly.';
    case 'network':
      return 'Speech recognition network error. Check your internet connection or try again in Google Chrome or Microsoft Edge.';
    case 'language-not-supported':
      return 'Your selected speech language is not supported by this browser. Try typing your message instead.';
    case 'aborted':
      return 'Listening stopped.';
    default:
      return 'Could not recognize speech. Please try again or type your message below.';
  }
}

export function mapMediaPermissionError(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'Microphone permission denied. Allow microphone access in your browser settings to use voice input, or type your message below.';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'No microphone device found. Connect a microphone and try again.';
    case 'NotReadableError':
    case 'TrackStartError':
      return 'Your microphone is already in use by another app or tab. Close it and try again.';
    case 'SecurityError':
      return 'Microphone access requires a secure HTTPS connection or localhost.';
    default:
      return 'Unable to access the microphone. Check your browser permissions or type your message below.';
  }
}

export function combineTranscripts(baseInput: string, finalText: string, interimText: string): string {
  const parts = [baseInput.trim(), finalText.trim(), interimText.trim()].filter(Boolean);
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

export function prepareTextForSpeech(text: string): string {
  return text
    .replace(/\*\*/g, '')
    .replace(/[*#_`~>]+/g, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/₹\s*([\d,]+(?:\.\d+)?)/g, '$1 rupees')
    .replace(/→/g, ' to ')
    .replace(/[•|·]+/g, ', ')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 900);
}

export function splitSpeechChunks(text: string, maxLen = 170): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const sentences = clean.split(/(?<=[.!?])\s+/);
  const chunks: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if (!sentence) continue;
    if ((current ? `${current} ${sentence}` : sentence).length <= maxLen) {
      current = current ? `${current} ${sentence}` : sentence;
      continue;
    }
    if (current) {
      chunks.push(current);
      current = '';
    }
    if (sentence.length <= maxLen) {
      current = sentence;
    } else {
      const words = sentence.split(/\s+/);
      for (const word of words) {
        if ((current ? `${current} ${word}` : word).length <= maxLen) {
          current = current ? `${current} ${word}` : word;
        } else {
          if (current) chunks.push(current);
          current = word;
        }
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export interface SpeechSynthesisVoiceLike {
  name: string;
  lang: string;
  localService?: boolean;
  default?: boolean;
}

export function pickPreferredBrowserVoice<T extends SpeechSynthesisVoiceLike>(
  voices: T[]
): T | null {
  if (!voices || voices.length === 0) return null;

  const preferredLangs = ['en-in', 'en-us', 'en-gb'];
  for (const lang of preferredLangs) {
    const localMatch = voices.find(
      (v) => v.lang?.toLowerCase() === lang && v.localService !== false
    );
    if (localMatch) return localMatch;
    const anyMatch = voices.find((v) => v.lang?.toLowerCase() === lang);
    if (anyMatch) return anyMatch;
  }

  const anyEnglish = voices.find((v) => v.lang?.toLowerCase().startsWith('en'));
  if (anyEnglish) return anyEnglish;

  const defaultVoice = voices.find((v) => v.default);
  if (defaultVoice) return defaultVoice;

  return voices[0] ?? null;
}

