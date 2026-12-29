import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  ExternalLink,
  Loader2,
  Mic,
  MicOff,
  RotateCcw,
  Send,
  Square,
  Volume2,
  Wrench,
  X,
} from 'lucide-react';
import type { ChatMessage, GeneratedTrip, PlaceItem } from '../types/trip';
import type { StartListeningCallbacks, VoiceState } from '../hooks/useVoiceAssistant';
import { sanitizeExternalUrl } from '../utils/tripMath';
import { prepareTextForSpeech } from '../utils/speechUtils';

interface VoiceAssistantDrawerProps {
  open: boolean;
  onClose: () => void;
  activeTrip: GeneratedTrip | null;
  userLocation: { lat: number; lng: number } | null;
  voiceState: VoiceState;
  voiceError: string | null;
  speechSupported?: boolean;
  activeEngineLabel: string;
  geminiSpeechConfigured?: boolean;
  onStartListening: (handler: ((text: string) => void) | StartListeningCallbacks) => void;
  onStopListening: () => void;
  onSpeakText: (text: string) => void;
  onStopSpeaking: () => void;
  onReplayLast: () => void;
  hasLastSpoken: boolean;
  onClearVoiceError?: () => void;
  onPlacesDiscovered?: (places: PlaceItem[]) => void;
  onMoveToFullPlanner?: (payload: {
    userMessage?: string;
    assistantMessage: string;
    earlierMessages?: Array<{ role: 'user' | 'assistant'; content: string }>;
    places?: PlaceItem[];
  }) => void;
}

const EXAMPLE_PROMPTS = [
  'Plan a three-day trip from Guntur to Hyderabad.',
  'Find tourist attractions near Hyderabad.',
  'Show nearby hotels.',
  'Calculate my estimated travel expenses.',
  'Find popular restaurants in Hyderabad.',
];

export function VoiceAssistantDrawer({
  open,
  onClose,
  activeTrip,
  userLocation,
  voiceState,
  voiceError,
  speechSupported = true,
  activeEngineLabel,
  geminiSpeechConfigured,
  onStartListening,
  onStopListening,
  onSpeakText,
  onStopSpeaking,
  onReplayLast,
  hasLastSpoken,
  onClearVoiceError,
  onPlacesDiscovered,
  onMoveToFullPlanner,
}: VoiceAssistantDrawerProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'welcome-msg',
      role: 'assistant',
      content:
        'Hi! I am your AI Travel Assistant. Tap the microphone to speak or type a travel question — I can search places, hotels, restaurants, calculate routes, and estimate INR costs.',
      timestamp: new Date().toISOString(),
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [transcriptReady, setTranscriptReady] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, open, sending]);

  useEffect(() => {
    if (voiceState !== 'speaking' && voiceState !== 'preparing') {
      setSpeakingMsgId(null);
    }
  }, [voiceState]);

  if (!open) return null;

  const sendMessage = async (textToSend: string) => {
    const clean = textToSend.trim();
    if (!clean || sending) return;
    if (voiceState === 'listening') {
      onStopListening();
    }
    onClearVoiceError?.();
    setTranscriptReady(false);

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: clean,
      timestamp: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setSending(true);

    try {
      const historyPayload = messages
        .filter((m) => m.id !== 'welcome-msg' && !m.error)
        .slice(-6)
        .map((m) => ({ role: m.role, content: m.content }));

      const res = await fetch('/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: clean,
          history: historyPayload,
          tripContext: activeTrip
            ? {
                origin: activeTrip.form.origin,
                destination: activeTrip.form.destination,
                days: activeTrip.days,
                budget: activeTrip.form.budget,
                travellers: activeTrip.form.travellers,
                transportation: activeTrip.form.transportation,
                preferences: activeTrip.form.preferences,
              }
            : undefined,
          userLocation: userLocation ?? undefined,
        }),
      });

      const data = (await res.json()) as {
        reply?: string;
        toolTrace?: ChatMessage['toolTrace'];
        places?: PlaceItem[];
        error?: string;
      };

      if (!res.ok || !data.reply) {
        setMessages((prev) => [
          ...prev,
          {
            id: `err-${Date.now()}`,
            role: 'assistant',
            content: data.error || 'I could not complete that request. Please try again.',
            timestamp: new Date().toISOString(),
            error: true,
          },
        ]);
        return;
      }

      const assistantMsg: ChatMessage = {
        id: `asst-${Date.now()}`,
        role: 'assistant',
        content: data.reply,
        timestamp: new Date().toISOString(),
        toolTrace: data.toolTrace,
        places: data.places,
      };
      setMessages((prev) => [...prev, assistantMsg]);
      if (data.places && data.places.length > 0) {
        onPlacesDiscovered?.(data.places);
      }
      if (autoSpeak) {
        setSpeakingMsgId(assistantMsg.id);
        onSpeakText(prepareTextForSpeech(data.reply));
      }
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `err-${Date.now()}`,
          role: 'assistant',
          content: err instanceof Error ? err.message : 'Network error reaching the travel agent.',
          timestamp: new Date().toISOString(),
          error: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleMicToggle = () => {
    if (voiceState === 'listening') {
      onStopListening();
    } else {
      setTranscriptReady(false);
      onStartListening({
        baseInput: input,
        onInterim: (liveText) => {
          setInput(liveText);
        },
        onFinal: (finalText) => {
          setInput(finalText);
          setTranscriptReady(Boolean(finalText.trim()));
          inputRef.current?.focus();
        },
      });
    }
  };

  const handleClose = () => {
    if (voiceState === 'listening') {
      onStopListening();
    }
    onStopSpeaking();
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="AI Voice Travel Assistant"
    >
      <div className="w-full max-w-lg h-full bg-white dark:bg-[#101010] border-l border-neutral-200 dark:border-[#262626] flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-neutral-200 dark:border-[#242424] flex items-center justify-between gap-4">
          <div>
            <h2 className="font-display text-lg font-bold text-neutral-950 dark:text-white">
              AI Voice Assistant
            </h2>
            <p className="text-xs text-neutral-600 dark:text-neutral-400">
              {!speechSupported
                ? 'Speech input unavailable — use Chrome/Edge or type below'
                : activeEngineLabel
                  ? `Voice output: ${activeEngineLabel}`
                  : geminiSpeechConfigured
                    ? 'Gemini voice active'
                    : 'Browser voice ready'}
            </p>
          </div>
          <button
            type="button"
            onClick={handleClose}
            aria-label="Close voice assistant"
            className="p-2 rounded-md hover:bg-neutral-100 dark:hover:bg-[#1E1E1E] text-neutral-700 dark:text-neutral-300 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Live Voice Status & Wave Strip */}
        <div className="px-5 py-3 border-b border-neutral-200 dark:border-[#242424] bg-neutral-50 dark:bg-[#161616] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {voiceState === 'preparing' ? (
              <Loader2 className="w-4 h-4 animate-spin text-[#FF0000] shrink-0" aria-hidden="true" />
            ) : voiceState === 'listening' || voiceState === 'speaking' ? (
              <div className="flex items-center gap-1 h-5 shrink-0" aria-hidden="true">
                {[0, 0.15, 0.3, 0.45, 0.2].map((delay, i) => (
                  <span
                    key={i}
                    style={{ animationDelay: `${delay}s` }}
                    className="w-1 h-5 rounded-full bg-[#FF0000] animate-voice-wave"
                  />
                ))}
              </div>
            ) : (
              <span
                aria-hidden="true"
                className={`w-2 h-2 rounded-full shrink-0 ${
                  voiceState === 'error' ? 'bg-amber-500' : 'bg-neutral-400 dark:bg-neutral-600'
                }`}
              />
            )}
            <span className="text-xs font-medium text-neutral-700 dark:text-neutral-300 truncate">
              {voiceState === 'listening'
                ? 'Mic ON · Listening…'
                : voiceState === 'transcribing'
                  ? 'Processing speech…'
                  : voiceState === 'preparing'
                    ? 'Preparing voice output…'
                    : voiceState === 'speaking'
                      ? `Speaking via ${activeEngineLabel || 'Browser Voice'}…`
                      : transcriptReady
                        ? 'Mic OFF · Speech captured — press Send'
                        : 'Mic OFF · Ready to listen or chat'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <label className="inline-flex items-center gap-1.5 text-xs text-neutral-600 dark:text-neutral-400 mr-2 cursor-pointer">
              <input
                type="checkbox"
                checked={autoSpeak}
                onChange={(e) => setAutoSpeak(e.target.checked)}
                className="accent-[#FF0000]"
              />
              Auto-speak
            </label>
            {voiceState === 'listening' && (
              <button
                type="button"
                onClick={onStopListening}
                aria-label="Stop Listening"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#FF0000] hover:bg-[#D90000] text-white text-xs font-medium cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" />
                Stop Listening
              </button>
            )}
            {(voiceState === 'speaking' || voiceState === 'preparing') && (
              <button
                type="button"
                onClick={onStopSpeaking}
                aria-label="Stop speaking"
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-neutral-950 dark:bg-white text-white dark:text-neutral-950 text-xs font-medium cursor-pointer"
              >
                <Square className="w-3 h-3 fill-current" />
                Stop
              </button>
            )}
            {hasLastSpoken &&
              voiceState !== 'speaking' &&
              voiceState !== 'preparing' &&
              voiceState !== 'listening' && (
                <button
                  type="button"
                  onClick={onReplayLast}
                  aria-label="Replay response"
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-neutral-300 dark:border-[#333333] text-xs font-medium text-neutral-800 dark:text-neutral-200 hover:border-[#FF0000] cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Replay
                </button>
              )}
          </div>
        </div>

        {/* Messages */}
        <div className="flex-1 overflow-y-auto scrollbar-thin px-5 py-4 space-y-4">
          {messages.map((msg, idx) => {
            const previousUserMessage =
              msg.role === 'assistant'
                ? [...messages.slice(0, idx)].reverse().find((m) => m.role === 'user')?.content
                : undefined;

            return (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[88%] rounded-xl px-4 py-3 text-sm leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-[#FF0000] text-white'
                      : msg.error
                        ? 'bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-900/60 text-red-800 dark:text-red-200'
                        : 'bg-neutral-100 dark:bg-[#1C1C1C] border border-neutral-200 dark:border-[#2A2A2A] text-neutral-900 dark:text-neutral-100'
                  }`}
                >
                  <p className="whitespace-pre-wrap">{msg.content}</p>

                  {msg.role === 'assistant' && !msg.error && msg.id !== 'welcome-msg' && (
                    <div className="mt-3 flex flex-wrap items-center gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          if (
                            speakingMsgId === msg.id &&
                            (voiceState === 'speaking' || voiceState === 'preparing')
                          ) {
                            onStopSpeaking();
                          } else {
                            setSpeakingMsgId(msg.id);
                            onSpeakText(prepareTextForSpeech(msg.content));
                          }
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#DC0000] dark:text-[#FF4A4A] hover:underline cursor-pointer"
                      >
                        {speakingMsgId === msg.id &&
                        (voiceState === 'speaking' || voiceState === 'preparing') ? (
                          <>
                            <Square className="w-3 h-3 fill-current" />
                            {voiceState === 'preparing' ? 'Preparing…' : 'Stop Speaking'}
                          </>
                        ) : (
                          <>
                            <Volume2 className="w-3.5 h-3.5" />
                            Speak Response
                          </>
                        )}
                      </button>

                      {onMoveToFullPlanner && (
                        <button
                          type="button"
                          onClick={() => {
                            if (voiceState === 'listening') {
                              onStopListening();
                            }
                            onStopSpeaking();
                            const earlierMessages = messages
                              .slice(0, idx)
                              .filter((m) => m.id !== 'welcome-msg' && !m.error)
                              .map((m) => ({ role: m.role, content: m.content }));
                            onMoveToFullPlanner({
                              userMessage: previousUserMessage,
                              assistantMessage: msg.content,
                              earlierMessages,
                              places: msg.places,
                            });
                          }}
                          title="Move to the main page and generate full trip details from this plan"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-br from-[#FF2A2A] via-[#E60000] to-[#8F0000] text-white text-xs font-semibold ring-1 ring-white/25 shadow-[0_6px_16px_-4px_rgba(255,0,0,0.55)] transition-all duration-200 hover:scale-[1.03] hover:shadow-[0_8px_20px_-4px_rgba(255,0,0,0.75)] active:scale-95 cursor-pointer"
                        >
                          Plan Full Details
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}

                {msg.toolTrace && msg.toolTrace.length > 0 && (
                  <div className="mt-2.5 pt-2 border-t border-neutral-200 dark:border-[#2E2E2E] space-y-1">
                    {msg.toolTrace.map((t) => (
                      <div key={t.id} className="text-[11px] font-mono text-neutral-600 dark:text-neutral-400 flex items-center gap-1.5">
                        <Wrench className="w-3 h-3 shrink-0" />
                        <span className="truncate">
                          {t.toolName}: {t.summary}
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {msg.places && msg.places.length > 0 && (
                  <div className="mt-2.5 pt-2 border-t border-neutral-200 dark:border-[#2E2E2E] space-y-1.5">
                    {msg.places.slice(0, 4).map((p) => {
                      const url = sanitizeExternalUrl(p.googleMapsUri);
                      return (
                        <div key={p.id} className="flex items-center justify-between gap-2 text-xs">
                          <span className="truncate text-neutral-800 dark:text-neutral-200 font-medium">
                            {p.name}
                          </span>
                          {url && (
                            <a
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-0.5 text-[#DC0000] dark:text-[#FF4A4A] hover:underline shrink-0"
                            >
                              Map <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
            );
          })}

          {sending && (
            <div className="flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#FF0000]" />
              Running MCP tools and preparing answer…
            </div>
          )}

          {voiceError && (
            <div
              role="alert"
              className="p-3 rounded-lg border border-amber-300 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/30 text-xs text-amber-900 dark:text-amber-200 flex items-start justify-between gap-3"
            >
              <span>{voiceError}</span>
              {onClearVoiceError && (
                <button
                  type="button"
                  onClick={onClearVoiceError}
                  aria-label="Dismiss voice notice"
                  className="shrink-0 opacity-75 hover:opacity-100 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          <div ref={scrollEndRef} />
        </div>

        {/* Example Prompts */}
        <div className="px-5 py-2.5 border-t border-neutral-200 dark:border-[#242424] flex gap-2 overflow-x-auto scrollbar-thin">
          {EXAMPLE_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => void sendMessage(prompt)}
              disabled={sending}
              className="px-3 py-1.5 rounded-md border border-neutral-200 dark:border-[#2E2E2E] bg-neutral-50 dark:bg-[#191919] hover:border-[#FF0000] text-xs text-neutral-700 dark:text-neutral-300 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              {prompt}
            </button>
          ))}
        </div>

        {/* Controls Footer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage(input);
          }}
          className="p-4 border-t border-neutral-200 dark:border-[#242424] bg-white dark:bg-[#0D0D0D] flex items-center gap-2.5"
        >
          <button
            type="button"
            onClick={handleMicToggle}
            disabled={voiceState === 'transcribing' || sending}
            aria-label={voiceState === 'listening' ? 'Stop Listening' : 'Start Voice Assistant'}
            aria-pressed={voiceState === 'listening'}
            title={
              !speechSupported
                ? 'Speech recognition requires Google Chrome or Microsoft Edge'
                : voiceState === 'listening'
                  ? 'Microphone ON — click to stop listening'
                  : 'Microphone OFF — click to speak'
            }
            className={`inline-flex items-center justify-center w-11 h-11 rounded-full shrink-0 transition-colors cursor-pointer disabled:opacity-50 ${
              voiceState === 'listening'
                ? 'bg-[#FF0000] text-white ring-4 ring-[#FF0000]/30'
                : 'bg-neutral-900 dark:bg-[#1C1C1C] border border-neutral-300 dark:border-[#333333] text-white hover:bg-[#FF0000] hover:border-[#FF0000]'
            }`}
          >
            {voiceState === 'listening' ? (
              <MicOff className="w-5 h-5" />
            ) : (
              <Mic className="w-5 h-5" />
            )}
          </button>

          <input
            ref={inputRef}
            type="text"
            value={input}
            onChange={(e) => {
              setInput(e.target.value);
              setTranscriptReady(false);
            }}
            placeholder={
              voiceState === 'listening'
                ? 'Listening… speak now'
                : 'Ask about trips, hotels, routes, or costs…'
            }
            aria-label="Message AI travel assistant"
            className="flex-1 px-4 py-2.5 rounded-lg border border-neutral-300 dark:border-[#303030] bg-neutral-50 dark:bg-[#171717] text-sm text-neutral-950 dark:text-white focus:border-[#FF0000]"
          />

          <button
            type="submit"
            disabled={!input.trim() || sending}
            aria-label="Send message"
            className="inline-flex items-center justify-center w-11 h-11 rounded-lg bg-[#FF0000] hover:bg-[#D90000] disabled:opacity-40 text-white shrink-0 transition-colors cursor-pointer"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
}
