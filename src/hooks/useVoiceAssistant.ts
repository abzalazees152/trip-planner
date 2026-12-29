import { useCallback, useEffect, useRef, useState } from 'react';
import type { VoiceStatus } from '../types/trip';
import {
  combineTranscripts,
  getSpeechRecognitionConstructor,
  isSpeechRecognitionSupported,
  mapMediaPermissionError,
  mapSpeechErrorMessage,
  pickPreferredBrowserVoice,
  splitSpeechChunks,
  type SpeechRecognitionLike,
} from '../utils/speechUtils';

export type VoiceState =
  | 'idle'
  | 'listening'
  | 'transcribing'
  | 'preparing'
  | 'speaking'
  | 'error';

export interface StartListeningCallbacks {
  baseInput?: string;
  onInterim?: (text: string) => void;
  onFinal?: (text: string) => void;
}

const AUTO_STOP_MS = 20_000;

export function useVoiceAssistant() {
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatus>({
    geminiSpeechConfigured: false,
    preferredEngine: 'browser',
  });
  const [speechSupported, setSpeechSupported] = useState<boolean>(() =>
    typeof window !== 'undefined' ? isSpeechRecognitionSupported() : true
  );
  const [voiceState, setVoiceState] = useState<VoiceState>('idle');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [activeEngineLabel, setActiveEngineLabel] = useState<string>('');
  const [lastSpokenText, setLastSpokenText] = useState<string>('');

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const autoStopTimerRef = useRef<number | null>(null);
  const manualStopRef = useRef(false);
  const hadRecognitionErrorRef = useRef(false);
  const isStartingRef = useRef(false);
  const audioElementRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const playbackTokenRef = useRef(0);
  const serverTtsUnavailableRef = useRef(false);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const browserVoicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const speechKickTimerRef = useRef<number | null>(null);
  const speechKeepAliveRef = useRef<number | null>(null);
  const speechWatchdogRef = useRef<number | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/voice/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: VoiceStatus | null) => {
        if (active && data) {
          setVoiceStatus(data);
          if (data.preferredEngine !== 'gemini') {
            serverTtsUnavailableRef.current = true;
          }
        }
      })
      .catch(() => {
        // leave default browser status
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setSpeechSupported(isSpeechRecognitionSupported());
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

    const loadVoices = () => {
      try {
        browserVoicesRef.current = window.speechSynthesis.getVoices() || [];
      } catch {
        // ignore voice enumeration errors
      }
    };
    loadVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', loadVoices);
    };
  }, []);

  const clearAutoStopTimer = useCallback(() => {
    if (autoStopTimerRef.current !== null) {
      window.clearTimeout(autoStopTimerRef.current);
      autoStopTimerRef.current = null;
    }
  }, []);

  const clearSpeechTimers = useCallback(() => {
    if (speechKickTimerRef.current !== null) {
      window.clearTimeout(speechKickTimerRef.current);
      speechKickTimerRef.current = null;
    }
    if (speechKeepAliveRef.current !== null) {
      window.clearInterval(speechKeepAliveRef.current);
      speechKeepAliveRef.current = null;
    }
    if (speechWatchdogRef.current !== null) {
      window.clearTimeout(speechWatchdogRef.current);
      speechWatchdogRef.current = null;
    }
  }, []);

  const cleanupRecognition = useCallback(() => {
    clearAutoStopTimer();
    const rec = recognitionRef.current;
    if (rec) {
      rec.onstart = null;
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try {
        rec.abort();
      } catch {
        // ignore if already stopped
      }
      recognitionRef.current = null;
    }
    isStartingRef.current = false;
  }, [clearAutoStopTimer]);

  const stopSpeaking = useCallback(() => {
    playbackTokenRef.current += 1;
    clearSpeechTimers();
    utteranceRef.current = null;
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
      try {
        if (window.speechSynthesis.speaking || window.speechSynthesis.pending) {
          window.speechSynthesis.cancel();
        }
      } catch {
        // ignore
      }
    }
    setVoiceState((prev) => (prev === 'speaking' || prev === 'preparing' ? 'idle' : prev));
  }, [clearSpeechTimers]);

  const speakWithBrowserFallback = useCallback(
    (text: string, myToken: number) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        setVoiceError('Speech playback is not supported in this browser.');
        setVoiceState('error');
        return;
      }

      const synth = window.speechSynthesis;
      const chunks = splitSpeechChunks(text, 170);
      if (chunks.length === 0) {
        setVoiceState('idle');
        return;
      }

      const pickVoice = () => {
        const liveVoices = synth.getVoices?.() || [];
        const pool = liveVoices.length > 0 ? liveVoices : browserVoicesRef.current;
        if (pool.length > 0) browserVoicesRef.current = pool;
        return pickPreferredBrowserVoice(pool);
      };

      let chunkIdx = 0;
      let startedOnce = false;

      const speakNextChunk = () => {
        if (playbackTokenRef.current !== myToken) return;
        const part = chunks[chunkIdx];
        if (!part) {
          clearSpeechTimers();
          utteranceRef.current = null;
          setVoiceState('idle');
          return;
        }

        const utterance = new SpeechSynthesisUtterance(part);
        const chosenVoice = pickVoice();
        if (chosenVoice) {
          utterance.voice = chosenVoice;
          utterance.lang = chosenVoice.lang || 'en-IN';
        } else {
          utterance.lang = 'en-IN';
        }
        utterance.volume = 1;
        utterance.rate = 1.0;
        utterance.pitch = 1.0;

        utterance.onstart = () => {
          if (playbackTokenRef.current !== myToken) return;
          startedOnce = true;
          if (speechWatchdogRef.current !== null) {
            window.clearTimeout(speechWatchdogRef.current);
            speechWatchdogRef.current = null;
          }
          setActiveEngineLabel('Browser Voice');
          setVoiceError(null);
          setVoiceState('speaking');
        };

        utterance.onend = () => {
          if (playbackTokenRef.current !== myToken) return;
          chunkIdx += 1;
          speakNextChunk();
        };

        utterance.onerror = (evt) => {
          if (playbackTokenRef.current !== myToken) return;
          if (evt.error === 'interrupted' || evt.error === 'canceled') return;
          clearSpeechTimers();
          utteranceRef.current = null;
          setVoiceError(
            'Could not play audio output in this browser. Check your tab volume or try opening the app in a full Chrome/Edge window.'
          );
          setVoiceState('error');
        };

        utteranceRef.current = utterance;
        try {
          synth.resume();
        } catch {
          // ignore
        }
        synth.speak(utterance);
      };

      const startPlayback = () => {
        if (playbackTokenRef.current !== myToken) return;
        setActiveEngineLabel('Browser Voice');
        setVoiceState('speaking');

        // Keep-alive prevents Chromium from silently pausing speechSynthesis after ~14 seconds
        if (speechKeepAliveRef.current !== null) {
          window.clearInterval(speechKeepAliveRef.current);
        }
        speechKeepAliveRef.current = window.setInterval(() => {
          if (playbackTokenRef.current !== myToken) {
            clearSpeechTimers();
            return;
          }
          try {
            if (synth.paused) synth.resume();
          } catch {
            // ignore
          }
        }, 4000);

        // Watchdog ensures UI never lies with "Speaking..." if browser silently blocked audio
        if (speechWatchdogRef.current !== null) {
          window.clearTimeout(speechWatchdogRef.current);
        }
        speechWatchdogRef.current = window.setTimeout(() => {
          if (playbackTokenRef.current !== myToken) return;
          if (!startedOnce && !synth.speaking) {
            clearSpeechTimers();
            utteranceRef.current = null;
            setVoiceError(
              'Audio output did not start. Ensure your device volume is up, then click Speak Response again (or open in Chrome/Edge).'
            );
            setVoiceState('error');
          }
        }, 2500);

        speakNextChunk();
      };

      // Avoid Chromium bug where cancel() + speak() in the same tick drops audio silently
      if (synth.speaking || synth.pending) {
        try {
          synth.cancel();
        } catch {
          // ignore
        }
        speechKickTimerRef.current = window.setTimeout(startPlayback, 60);
      } else {
        startPlayback();
      }
    },
    [clearSpeechTimers]
  );

  const speakText = useCallback(
    async (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      stopSpeaking();
      const myToken = playbackTokenRef.current;
      setVoiceError(null);
      setLastSpokenText(clean);

      // Prime speechSynthesis synchronously inside the user gesture for Chrome/iframe compatibility
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        try {
          window.speechSynthesis.resume();
          window.speechSynthesis.getVoices();
        } catch {
          // ignore
        }
      }

      // If Gemini TTS is unavailable or rate-limited, speak synchronously inside the click gesture
      if (serverTtsUnavailableRef.current || !voiceStatus.geminiSpeechConfigured) {
        speakWithBrowserFallback(clean, myToken);
        return;
      }

      setVoiceState('preparing');
      try {
        const res = await fetch('/api/voice/tts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ text: clean, engine: 'auto' }),
          signal: AbortSignal.timeout(8000),
        });
        if (playbackTokenRef.current !== myToken) return;

        const data = (await res.json()) as {
          audioBase64?: string;
          mimeType?: string;
          engine?: string;
          error?: string;
        };
        if (playbackTokenRef.current !== myToken) return;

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
          audio.volume = 1;
          audio.muted = false;
          audio.src = url;
          audioElementRef.current = audio;

          audio.onplaying = () => {
            if (playbackTokenRef.current === myToken) {
              setActiveEngineLabel('Gemini Voice');
              setVoiceState('speaking');
            }
          };
          audio.onended = () => {
            if (playbackTokenRef.current === myToken) {
              stopSpeaking();
            }
          };
          audio.onerror = () => {
            if (playbackTokenRef.current === myToken) {
              audio.pause();
              audioElementRef.current = null;
              speakWithBrowserFallback(clean, myToken);
            }
          };
          try {
            await audio.play();
            setActiveEngineLabel('Gemini Voice');
            setVoiceState('speaking');
            return;
          } catch {
            if (playbackTokenRef.current === myToken) {
              audioElementRef.current = null;
              speakWithBrowserFallback(clean, myToken);
            }
            return;
          }
        }

        if (res.status === 401 || res.status === 403 || res.status === 429 || res.status === 503) {
          serverTtsUnavailableRef.current = true;
          setVoiceStatus((prev) => ({
            ...prev,
            geminiSpeechConfigured: false,
            preferredEngine: 'browser',
          }));
        }
      } catch {
        if (playbackTokenRef.current !== myToken) return;
      }

      if (playbackTokenRef.current === myToken) {
        speakWithBrowserFallback(clean, myToken);
      }
    },
    [stopSpeaking, speakWithBrowserFallback, voiceStatus.geminiSpeechConfigured]
  );

  const replayLast = useCallback(() => {
    if (lastSpokenText) {
      void speakText(lastSpokenText);
    }
  }, [lastSpokenText, speakText]);

  const startListening = useCallback(
    async (handler: ((text: string) => void) | StartListeningCallbacks) => {
      const callbacks: StartListeningCallbacks =
        typeof handler === 'function' ? { onFinal: handler } : handler;
      const baseInput = callbacks.baseInput ?? '';

      if (isStartingRef.current || recognitionRef.current) {
        return;
      }

      stopSpeaking();
      setVoiceError(null);
      manualStopRef.current = false;
      hadRecognitionErrorRef.current = false;

      const SpeechRecognitionCtor = getSpeechRecognitionConstructor();
      if (!SpeechRecognitionCtor) {
        setSpeechSupported(false);
        setVoiceError(
          'Live speech recognition is not supported in this browser. Please use Google Chrome or Microsoft Edge, or type your message below.'
        );
        setVoiceState('error');
        return;
      }

      setSpeechSupported(true);
      isStartingRef.current = true;

      if (navigator.mediaDevices?.getUserMedia) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
          stream.getTracks().forEach((track) => track.stop());
        } catch (err) {
          isStartingRef.current = false;
          setVoiceError(mapMediaPermissionError(err));
          setVoiceState('error');
          return;
        }
      }

      try {
        const recognition = new SpeechRecognitionCtor();
        recognition.lang = (typeof navigator !== 'undefined' && navigator.language) || 'en-IN';
        recognition.continuous = false;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;

        let latestFinal = '';
        let latestInterim = '';

        recognition.onstart = () => {
          isStartingRef.current = false;
          setVoiceError(null);
          setActiveEngineLabel('Browser Speech');
          setVoiceState('listening');
          clearAutoStopTimer();
          autoStopTimerRef.current = window.setTimeout(() => {
            if (recognitionRef.current === recognition) {
              try {
                recognition.stop();
              } catch {
                // ignore stop error
              }
            }
          }, AUTO_STOP_MS);
        };

        recognition.onresult = (event) => {
          let finalParts = '';
          let interimParts = '';
          for (let i = 0; i < event.results.length; i++) {
            const result = event.results[i];
            const transcript = result?.[0]?.transcript ?? '';
            if (result?.isFinal) {
              finalParts += ` ${transcript}`;
            } else {
              interimParts += ` ${transcript}`;
            }
          }
          latestFinal = finalParts.trim();
          latestInterim = interimParts.trim();
          const combined = combineTranscripts(baseInput, latestFinal, latestInterim);
          callbacks.onInterim?.(combined);
        };

        recognition.onerror = (event) => {
          clearAutoStopTimer();
          if (event.error === 'aborted' && manualStopRef.current) {
            return;
          }
          hadRecognitionErrorRef.current = true;
          setVoiceError(mapSpeechErrorMessage(event.error));
          setVoiceState('error');
        };

        recognition.onend = () => {
          clearAutoStopTimer();
          isStartingRef.current = false;
          if (recognitionRef.current === recognition) {
            recognitionRef.current = null;
          }

          const combinedFinal = combineTranscripts(baseInput, latestFinal, latestInterim);
          const hasSpoken = Boolean(latestFinal || latestInterim);

          if (hasSpoken && combinedFinal) {
            setVoiceState('idle');
            callbacks.onFinal?.(combinedFinal);
            return;
          }

          if (!hadRecognitionErrorRef.current) {
            if (!manualStopRef.current) {
              setVoiceError('No speech detected. Click the microphone button and speak clearly.');
            }
            setVoiceState('idle');
          }
        };

        recognitionRef.current = recognition;
        recognition.start();
      } catch (err) {
        cleanupRecognition();
        setVoiceError(mapMediaPermissionError(err));
        setVoiceState('error');
      }
    },
    [clearAutoStopTimer, cleanupRecognition, stopSpeaking]
  );

  const stopListening = useCallback(() => {
    manualStopRef.current = true;
    clearAutoStopTimer();
    const rec = recognitionRef.current;
    if (rec) {
      try {
        rec.stop();
      } catch {
        cleanupRecognition();
        setVoiceState('idle');
      }
    } else {
      isStartingRef.current = false;
      setVoiceState((prev) => (prev === 'listening' ? 'idle' : prev));
    }
  }, [clearAutoStopTimer, cleanupRecognition]);

  useEffect(() => {
    return () => {
      cleanupRecognition();
      stopSpeaking();
    };
  }, [cleanupRecognition, stopSpeaking]);

  return {
    voiceStatus,
    speechSupported,
    voiceState,
    voiceError,
    activeEngineLabel,
    lastSpokenText,
    startListening,
    stopListening,
    speakText,
    stopSpeaking,
    replayLast,
    clearError: () => {
      setVoiceError(null);
      setVoiceState((prev) => (prev === 'error' ? 'idle' : prev));
    },
  };
}
