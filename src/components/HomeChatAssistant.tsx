import { useRef, useState } from 'react';
import {
  ArrowRight,
  ExternalLink,
  Loader2,
  MessageSquare,
  Mic,
  Send,
  Square,
  Volume2,
  Wrench,
} from 'lucide-react';
import { prepareTextForSpeech } from '../utils/speechUtils';
import { sanitizeExternalUrl } from '../utils/tripMath';
import type { ChatMessage, GeneratedTrip, PlaceItem } from '../types/trip';
import type { VoiceState } from '../hooks/useVoiceAssistant';

interface HomeChatAssistantProps {
  activeTrip: GeneratedTrip | null;
  userLocation: { lat: number; lng: number } | null;
  voiceState: VoiceState;
  onSpeakText: (text: string) => void;
  onStopSpeaking: () => void;
  onOpenVoiceDrawer: () => void;
  onMoveToFullPlanner?: (payload: {
    userMessage?: string;
    assistantMessage: string;
    earlierMessages?: Array<{ role: 'user' | 'assistant'; content: string }>;
    places?: PlaceItem[];
  }) => void;
  onPlacesDiscovered?: (places: PlaceItem[]) => void;
}

const STARTER_PROMPTS = [
  'Plan a 3-day trip from Guntur to Hyderabad.',
  'Weekend Goa trip under 25k',
  'Best places & hotels near Tirupati',
  'Suggest budget food spots in Bengaluru',
];

export function HomeChatAssistant({
  activeTrip,
  userLocation,
  voiceState,
  onSpeakText,
  onStopSpeaking,
  onOpenVoiceDrawer,
  onMoveToFullPlanner,
  onPlacesDiscovered,
}: HomeChatAssistantProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'home-welcome',
      role: 'assistant',
      content:
        'Hi! Tell me where you want to travel, your dates, budget, or interests—I can plan your route, suggest real hotels and food spots, or turn any reply into a full trip plan.',
      timestamp: new Date().toISOString(),
    },
  ]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const scrollBoxRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = () => {
    window.setTimeout(() => {
      if (scrollBoxRef.current) {
        scrollBoxRef.current.scrollTop = scrollBoxRef.current.scrollHeight;
      }
    }, 30);
  };

  const sendMessage = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || sending) return;

    const userMsg: ChatMessage = {
      id: `home-u-${Date.now()}`,
      role: 'user',
      content: trimmed,
      timestamp: new Date().toISOString(),
    };
    const nextHistory = messages
      .filter((m) => m.id !== 'home-welcome' && !m.error)
      .slice(-6)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setSending(true);
    scrollToBottom();

    try {
      const res = await fetch('/api/agent/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          history: nextHistory,
          activeTrip: activeTrip
            ? {
                origin: activeTrip.form.origin,
                destination: activeTrip.form.destination,
                days: activeTrip.days,
                budget: activeTrip.form.budget,
                travellers: activeTrip.form.travellers,
                transportation: activeTrip.form.transportation,
              }
            : undefined,
          userLocation: userLocation || undefined,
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
            id: `home-err-${Date.now()}`,
            role: 'assistant',
            content: data.error || 'Could not reach the AI travel assistant right now.',
            timestamp: new Date().toISOString(),
            error: true,
          },
        ]);
        scrollToBottom();
        return;
      }

      const assistantMsg: ChatMessage = {
        id: `home-a-${Date.now()}`,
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
      scrollToBottom();
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `home-err-${Date.now()}`,
          role: 'assistant',
          content: err instanceof Error ? err.message : 'Network error reaching the travel agent.',
          timestamp: new Date().toISOString(),
          error: true,
        },
      ]);
      scrollToBottom();
    } finally {
      setSending(false);
    }
  };

  return (
    <section
      id="home-ai-assistant"
      aria-label="AI Travel Chat Assistant"
      className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pb-16"
    >
      <div className="rounded-2xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#161616] overflow-hidden">
        {/* Header */}
        <div className="px-6 py-4 border-b border-neutral-200 dark:border-[#262626] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="inline-flex w-9 h-9 rounded-lg bg-[#FF0000] text-white items-center justify-center shrink-0">
              <MessageSquare className="w-4 h-4" />
            </span>
            <div>
              <h2 className="font-display text-lg font-bold text-neutral-950 dark:text-white">
                AI Travel Assistant
              </h2>
              <p className="text-xs text-neutral-600 dark:text-neutral-400">
                Chat to plan itineraries, compare hotels, check routes, and launch full trip details.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenVoiceDrawer}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-md border border-neutral-300 dark:border-[#333333] hover:border-[#FF0000] text-xs font-semibold text-neutral-900 dark:text-white self-start sm:self-auto cursor-pointer"
          >
            <Mic className="w-3.5 h-3.5 text-[#DC0000] dark:text-[#FF4A4A]" />
            Use Voice Mode
          </button>
        </div>

        {/* Messages */}
        <div
          ref={scrollBoxRef}
          className="px-6 py-5 space-y-4 max-h-[380px] overflow-y-auto scrollbar-thin bg-[#FAFAFA] dark:bg-[#111111]"
        >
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
                  className={`max-w-[85%] rounded-xl px-4 py-3 text-sm leading-relaxed ${
                    msg.role === 'user'
                      ? 'bg-[#FF0000] text-white'
                      : msg.error
                        ? 'bg-red-50 dark:bg-red-950/40 border border-red-300 dark:border-red-900/60 text-red-800 dark:text-red-200'
                        : 'bg-white dark:bg-[#1C1C1C] border border-neutral-200 dark:border-[#2A2A2A] text-neutral-900 dark:text-neutral-100'
                  }`}
                >
                  <p className="whitespace-pre-wrap">{msg.content}</p>

                  {msg.role === 'assistant' && !msg.error && msg.id !== 'home-welcome' && (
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
                            onStopSpeaking();
                            const earlierMessages = messages
                              .slice(0, idx)
                              .filter((m) => m.id !== 'home-welcome' && !m.error)
                              .map((m) => ({ role: m.role, content: m.content }));
                            onMoveToFullPlanner({
                              userMessage: previousUserMessage,
                              assistantMessage: msg.content,
                              earlierMessages,
                              places: msg.places,
                            });
                          }}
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
                        <div
                          key={t.id}
                          className="text-[11px] font-mono text-neutral-600 dark:text-neutral-400 flex items-center gap-1.5"
                        >
                          <Wrench className="w-3 h-3 shrink-0" />
                          <span className="truncate">
                            {t.toolName}: {t.summary}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {msg.places && msg.places.length > 0 && (
                    <div className="mt-2.5 pt-2 border-t border-neutral-200 dark:border-[#2E2E2E] grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {msg.places.slice(0, 4).map((p) => {
                        const url = sanitizeExternalUrl(p.googleMapsUri);
                        return (
                          <div
                            key={p.id}
                            className="flex items-center justify-between gap-2 text-xs px-2.5 py-1.5 rounded bg-neutral-50 dark:bg-[#141414]"
                          >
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
              Thinking and checking real places…
            </div>
          )}
        </div>

        {/* Starter Prompts */}
        <div className="px-6 py-2.5 border-t border-neutral-200 dark:border-[#262626] flex gap-2 overflow-x-auto scrollbar-thin bg-white dark:bg-[#161616]">
          {STARTER_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => void sendMessage(prompt)}
              disabled={sending}
              className="px-3 py-1.5 rounded-md border border-neutral-200 dark:border-[#2E2E2E] bg-neutral-50 dark:bg-[#1F1F1F] hover:border-[#FF0000] text-xs text-neutral-700 dark:text-neutral-300 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
            >
              {prompt}
            </button>
          ))}
        </div>

        {/* Composer */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void sendMessage(input);
          }}
          className="px-6 py-4 border-t border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#101010] flex items-center gap-2.5"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask the AI assistant to plan a trip, find hotels, or check routes…"
            aria-label="Chat with AI travel assistant"
            className="flex-1 px-4 py-2.5 rounded-lg border border-neutral-300 dark:border-[#303030] bg-neutral-50 dark:bg-[#171717] text-sm text-neutral-950 dark:text-white focus:border-[#FF0000]"
          />
          <button
            type="submit"
            disabled={!input.trim() || sending}
            aria-label="Send chat message"
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-gradient-to-br from-[#FF2A2A] via-[#E60000] to-[#8F0000] text-white text-sm font-semibold shrink-0 ring-1 ring-white/25 shadow-[0_6px_18px_-4px_rgba(255,0,0,0.6)] transition-all duration-200 hover:scale-105 hover:shadow-[0_8px_22px_-3px_rgba(255,0,0,0.75)] active:scale-95 disabled:opacity-40 disabled:hover:scale-100 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            <span className="hidden sm:inline">Send</span>
          </button>
        </form>
      </div>
    </section>
  );
}
