import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoiceStatus } from '../types/trip';

export type VoiceState = 'idle' | 'listening' | 'transcribing' | 'speaking' | 'error';

export function useVoiceAssistant() {
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>({
    elevenLabsConfigured: false,
    geminiSpeechConfigured: false,
    preferredEngine: 'browser',
  });
  const [voiceState, setVoiceState] = useState<VoiceState>('idle');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [activeEngineLabel, setActiveEngineLabel] = useState<string>('');
  const [lastSpokenText, setLastSpokenText] = useState<string>('');

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const audioElementRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const playbackTokenRef = useRef(0);

  useEffect(() => {
    let active = true;
    fetch('/api/voice/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: VoiceStatus | null) => {
        if (active && data) {
          setVoiceStatus(data);
        }
      })
      .catch(() => {
        // leave default browser status
      });
    return () => {
      active = false;
    };
  }, []);

  const cleanupStream = useCallback(() => {
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((track) => track.stop());
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
  }, []);

  const stopSpeaking = useCallback(() => {
    playbackTokenRef.current += 1;
    const audio = audioElementRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      audioElementRef.current = null;
    }
    if (objectUrlRef.current) {
      const urlToRevoke = objectUrlRef.current;
      objectUrlRef.current = null;
      URL.revokeObjectURL(urlToRevoke);
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setVoiceState((prev) => (prev === 'speaking' ? 'idle' : prev));
  }, []);

  const speakWithBrowserFallback = useCallback((text: string) => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      setVoiceError('Speech playback is not supported in this browser.');
      setVoiceState('error');
      return;
    }
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1.02;
    utterance.pitch = 1;
    utterance.onstart = () => {
      setActiveEngineLabel('Browser Voice');
      setVoiceState('speaking');
    };
    utterance.onend = () => setVoiceState('idle');
    utterance.onerror = () => {
      setVoiceState('idle');
    };
    window.speechSynthesis.speak(utterance);
  }, []);

  const speakText = useCallback(
    async (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      stopSpeaking();
      const myToken = playbackTokenRef.current;
      setVoiceError(null);
      setLastSpokenText(clean);

      // Try server TTS (ElevenLabs first, then Gemini Speech if configured)
      if (voiceStatus.elevenLabsConfigured || voiceStatus.geminiSpeechConfigured) {
        try {
          setVoiceState('speaking');
          const res = await fetch('/api/voice/tts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ text: clean, engine: 'auto' }),
          });
          if (playbackTokenRef.current !== myToken) {
            return;
          }
          const data = (await res.json()) as {
            audioBase64?: string;
            mimeType?: string;
            engine?: string;
            error?: string;
          };
          if (playbackTokenRef.current !== myToken) {
            return;
          }

          if (res.ok && data.audioBase64) {
            const binary = atob(data.audioBase64);
            const bytes = new Uint8Array(binary.length);
            for (let i = 0; i < binary.length; i++) {
              bytes[i] = binary.charCodeAt(i);
            }
            const blob = new Blob([bytes], { type: data.mimeType || 'audio/wav' });
            const url = URL.createObjectURL(blob);
            objectUrlRef.current = url;
            const audio = new Audio();
            audio.preload = 'auto';
            audio.src = url;
            audioElementRef.current = audio;
            setActiveEngineLabel(data.engine === 'elevenlabs' ? 'ElevenLabs Voice' : 'AI Speech');
            audio.onended = () => {
              if (playbackTokenRef.current === myToken) {
                stopSpeaking();
              }
            };
            audio.onerror = () => {
              if (playbackTokenRef.current === myToken) {
                stopSpeaking();
                speakWithBrowserFallback(clean);
              }
            };
            try {
              await audio.play();
              return;
            } catch {
              if (playbackTokenRef.current === myToken) {
                stopSpeaking();
                speakWithBrowserFallback(clean);
              }
              return;
            }
          }

          if (data.error) {
            setVoiceError(`${data.error} Using browser voice playback.`);
          }
        } catch {
          if (playbackTokenRef.current !== myToken) {
            return;
          }
          setVoiceError('Server voice service unavailable. Using browser voice playback.');
        }
      }

      if (playbackTokenRef.current === myToken) {
        speakWithBrowserFallback(clean);
      }
    },
    [stopSpeaking, speakWithBrowserFallback, voiceStatus.elevenLabsConfigured, voiceStatus.geminiSpeechConfigured]
  );

  const replayLast = useCallback(() => {
    if (lastSpokenText) {
      void speakText(lastSpokenText);
    }
  }, [lastSpokenText, speakText]);

  const startListening = useCallback(
    async (onTranscript: (text: string) => void) => {
      stopSpeaking();
      setVoiceError(null);

      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        setVoiceError('Microphone recording is not supported in this browser. Please type your request below.');
        setVoiceState('error');
        return;
      }

      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        audioChunksRef.current = [];

        const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : '';

        const recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime })
          : new MediaRecorder(stream);

        mediaRecorderRef.current = recorder;

        recorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
            audioChunksRef.current.push(event.data);
          }
        };

        recorder.onstop = async () => {
          const blobMime = recorder.mimeType || 'audio/webm';
          const blob = new Blob(audioChunksRef.current, { type: blobMime });
          cleanupStream();

          if (blob.size < 400) {
            setVoiceError('Recording was too short. Hold or speak clearly and try again.');
            setVoiceState('idle');
            return;
          }

          setVoiceState('transcribing');
          try {
            const reader = new FileReader();
            const base64 = await new Promise<string>((resolve, reject) => {
              reader.onloadend = () => resolve(String(reader.result || ''));
              reader.onerror = () => reject(new Error('Failed to read recorded audio.'));
              reader.readAsDataURL(blob);
            });

            const res = await fetch('/api/voice/stt', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ audio: base64, mimeType: blobMime }),
            });
            const data = (await res.json()) as { text?: string; engine?: string; error?: string };
            if (!res.ok || !data.text) {
              setVoiceError(data.error || 'Could not transcribe audio. Try typing your message.');
              setVoiceState('error');
              return;
            }
            setActiveEngineLabel(data.engine === 'elevenlabs' ? 'ElevenLabs Scribe' : 'Gemini Speech');
            setVoiceState('idle');
            onTranscript(data.text);
          } catch (err) {
            setVoiceError(err instanceof Error ? err.message : 'Transcription failed.');
            setVoiceState('error');
          }
        };

        recorder.start();
        setVoiceState('listening');
      } catch (err) {
        cleanupStream();
        const message =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Microphone permission denied. Allow microphone access or type your request.'
            : 'Unable to access microphone. Please check your device settings.';
        setVoiceError(message);
        setVoiceState('error');
      }
    },
    [cleanupStream, stopSpeaking]
  );

  const stopListening = useCallback(() => {
    const recorder = mediaRecorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
    } else {
      cleanupStream();
      setVoiceState('idle');
    }
  }, [cleanupStream]);

  useEffect(() => {
    return () => {
      cleanupStream();
      stopSpeaking();
    };
  }, [cleanupStream, stopSpeaking]);

  return {
    voiceStatus,
    voiceState,
    voiceError,
    activeEngineLabel,
    lastSpokenText,
    startListening,
    stopListening,
    speakText,
    stopSpeaking,
    replayLast,
    clearError: () => setVoiceError(null),
  };
}
