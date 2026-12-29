import { ArrowRight, Compass, MapPin, Mic, Moon, Route, Sun, Utensils } from 'lucide-react';
import { HomeChatAssistant } from './HomeChatAssistant';
import type { GeneratedTrip, PlaceItem } from '../types/trip';
import type { VoiceState } from '../hooks/useVoiceAssistant';

interface WelcomePageProps {
  onGetStarted: () => void;
  onPlanTrip: (preset?: { origin: string; destination: string }) => void;
  onOpenVoice: () => void;
  onExploreMap: () => void;
  onOpenMst?: () => void;
  onOpenProfile?: () => void;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  mapsAvailable: boolean;
  userName?: string;
  plansCount?: number;
  activeTrip?: GeneratedTrip | null;
  userLocation?: { lat: number; lng: number } | null;
  voiceState?: VoiceState;
  onSpeakText?: (text: string) => void;
  onStopSpeaking?: () => void;
  onMoveToFullPlanner?: (payload: {
    userMessage?: string;
    assistantMessage: string;
    earlierMessages?: Array<{ role: 'user' | 'assistant'; content: string }>;
    places?: PlaceItem[];
  }) => void;
  onPlacesDiscovered?: (places: PlaceItem[]) => void;
}

const HERO_IMG = '/src/assets/images/hero_trip_planner_1798436523615.jpg';
const HYDERABAD_IMG = '/src/assets/images/dest_hyderabad_night_1798436523793.jpg';
const COASTAL_IMG = '/src/assets/images/dest_coastal_road_1798436523665.jpg';
const HOTEL_IMG = '/src/assets/images/dest_boutique_hotel_1798436523931.jpg';

export function WelcomePage({
  onGetStarted,
  onPlanTrip,
  onOpenVoice,
  onExploreMap,
  onOpenMst,
  onOpenProfile,
  theme,
  onToggleTheme,
  userName,
  plansCount = 0,
  activeTrip = null,
  userLocation = null,
  voiceState = 'idle',
  onSpeakText,
  onStopSpeaking,
  onMoveToFullPlanner,
  onPlacesDiscovered,
}: WelcomePageProps) {
  return (
    <main className="bg-[#F7F7F7] dark:bg-[#101010] text-[#0A0A0A] dark:text-white transition-colors duration-200">
      {/* Utility Theme Row */}
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-xs sm:text-sm text-neutral-600 dark:text-neutral-400">
            {userName
              ? `Welcome back, ${userName} · Your AI Travel Assistant is ready.`
              : 'Your Journey, Your Plan, Your AI Travel Assistant.'}
          </p>
          {onOpenProfile && (
            <button
              type="button"
              onClick={onOpenProfile}
              className="text-xs font-semibold text-[#DC0000] dark:text-[#FF4A4A] hover:underline cursor-pointer"
            >
              {plansCount} {plansCount === 1 ? 'Plan' : 'Plans'} Made · View Profile
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-md border border-neutral-300 dark:border-[#2A2A2A] bg-white dark:bg-[#1C1C1C] text-xs font-medium text-neutral-800 dark:text-neutral-200 hover:border-[#FF0000] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          {theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
        </button>
      </div>

      {/* Hero Section */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 pb-16">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <h1
              className="font-display font-bold tracking-tight leading-[1.08] text-neutral-950 dark:text-white max-w-xl"
              style={{ fontSize: 'clamp(2.35rem, 4.4vw, 3.85rem)', textWrap: 'balance' }}
            >
              Plan Your Next Adventure with AI
            </h1>
            <p className="mt-5 text-base sm:text-lg text-neutral-600 dark:text-neutral-300 max-w-xl leading-relaxed">
              Discover destinations, explore places, find hotels, and create personalized travel itineraries powered by real Google Maps data, MCP tools, and natural voice planning.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onGetStarted}
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-gradient-to-br from-[#FF2A2A] via-[#E60000] to-[#8F0000] text-white text-sm font-semibold whitespace-nowrap shrink-0 ring-1 ring-white/25 shadow-[0_6px_18px_-4px_rgba(255,0,0,0.6)] transition-all duration-200 hover:scale-105 hover:shadow-[0_8px_22px_-3px_rgba(255,0,0,0.75)] cursor-pointer"
              >
                Get Started
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => onPlanTrip()}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-gradient-to-br from-[#FF2A2A] via-[#E60000] to-[#8F0000] text-white text-sm font-semibold whitespace-nowrap shrink-0 ring-1 ring-white/25 shadow-[0_6px_18px_-4px_rgba(255,0,0,0.6)] transition-all duration-200 hover:scale-105 hover:shadow-[0_8px_22px_-3px_rgba(255,0,0,0.75)] cursor-pointer"
              >
                <Compass className="w-4 h-4 text-white" />
                Plan My Trip
              </button>
              <button
                type="button"
                onClick={onOpenVoice}
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl bg-gradient-to-br from-[#FF2A2A] via-[#E60000] to-[#8F0000] text-white text-sm font-semibold whitespace-nowrap shrink-0 ring-1 ring-white/25 shadow-[0_6px_18px_-4px_rgba(255,0,0,0.6)] transition-all duration-200 hover:scale-105 hover:shadow-[0_8px_22px_-3px_rgba(255,0,0,0.75)] cursor-pointer"
              >
                <Mic className="w-4 h-4 text-white" />
                Voice Assistant
              </button>
            </div>

            <div className="mt-10 pt-6 border-t border-neutral-200 dark:border-[#242424] flex flex-wrap items-center gap-x-3 gap-y-2 text-xs sm:text-sm text-neutral-600 dark:text-neutral-400">
              <span>Google Maps API</span>
              <span aria-hidden="true">·</span>
              <span>MCP Tools</span>
              <span aria-hidden="true">·</span>
              <span>Gemini Voice</span>
            </div>
          </div>

          {/* Hero Visual */}
          <div className="lg:col-span-6 relative rounded-xl overflow-hidden border border-neutral-200 dark:border-[#262626] bg-[#141414] min-h-[300px] lg:min-h-[420px]">
            <img
              src={HERO_IMG}
              alt="Aerial twilight expressway with crimson light trails curving toward a city skyline"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/25 to-transparent" />
            <div className="absolute bottom-0 left-0 right-0 p-6 flex items-end justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-neutral-300">Live Route &amp; Map Preview</p>
                <p className="font-display text-xl font-semibold text-white mt-0.5">
                  Interactive routes, hotels, and stops
                </p>
              </div>
              <button
                type="button"
                onClick={onExploreMap}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-md bg-white/15 hover:bg-[#FF0000] backdrop-blur-sm border border-white/25 text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
              >
                <MapPin className="w-3.5 h-3.5" />
                Open Map
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Inline AI Chat Assistant */}
      {onSpeakText && onStopSpeaking && (
        <HomeChatAssistant
          activeTrip={activeTrip}
          userLocation={userLocation}
          voiceState={voiceState}
          onSpeakText={onSpeakText}
          onStopSpeaking={onStopSpeaking}
          onOpenVoiceDrawer={onOpenVoice}
          onMoveToFullPlanner={onMoveToFullPlanner}
          onPlacesDiscovered={onPlacesDiscovered}
        />
      )}

      {/* Capabilities Band */}
      <section className="border-y border-neutral-200 dark:border-[#222222] bg-white dark:bg-[#141414]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-neutral-950 dark:text-white">
              Real travel intelligence, structured in one place
            </h2>
            <p className="mt-2.5 text-sm sm:text-base text-neutral-600 dark:text-neutral-400">
              Every route, attraction, hotel, and dining recommendation comes from live Google Maps Platform queries orchestrated by the AI agent.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="p-6 rounded-xl border border-neutral-200 dark:border-[#262626] bg-[#FAFAFA] dark:bg-[#1C1C1C] flex flex-col justify-between gap-4">
              <div>
                <Route className="w-5 h-5 text-[#DC0000] dark:text-[#FF3B3B]" />
                <h3 className="mt-4 font-display text-lg font-semibold text-neutral-950 dark:text-white">
                  01. Minimum Spanning Tree Route
                </h3>
                <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                  Computes real travel distances and applies Kruskal&apos;s and Prim&apos;s Minimum Spanning Tree algorithms to connect every stop with minimal total travel distance.
                </p>
              </div>
              {onOpenMst && (
                <button
                  type="button"
                  onClick={onOpenMst}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#DC0000] dark:text-[#FF4A4A] hover:underline self-start cursor-pointer"
                >
                  Open Min Route (MST)
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="p-6 rounded-xl border border-neutral-200 dark:border-[#262626] bg-[#FAFAFA] dark:bg-[#1C1C1C]">
              <Utensils className="w-5 h-5 text-[#DC0000] dark:text-[#FF3B3B]" />
              <h3 className="mt-4 font-display text-lg font-semibold text-neutral-950 dark:text-white">
                02. Hotels, Food &amp; Costs
              </h3>
              <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Filters real hotels and restaurants aligned to your INR budget, then breaks down transport, stay, dining, and activity estimates.
              </p>
            </div>

            <div className="p-6 rounded-xl border border-neutral-200 dark:border-[#262626] bg-[#FAFAFA] dark:bg-[#1C1C1C]">
              <Mic className="w-5 h-5 text-[#DC0000] dark:text-[#FF3B3B]" />
              <h3 className="mt-4 font-display text-lg font-semibold text-neutral-950 dark:text-white">
                03. Voice-Driven Agent
              </h3>
              <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400 leading-relaxed">
                Speak commands like &ldquo;Plan a three-day trip from Guntur to Hyderabad&rdquo; and hear natural spoken answers via Gemini Voice.
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Featured Quick-Start Routes */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 mb-8">
          <div>
            <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-neutral-950 dark:text-white">
              Start from a popular corridor
            </h2>
            <p className="mt-1.5 text-sm text-neutral-600 dark:text-neutral-400">
              Load any route into the planner to fetch live places, hotels, and a custom itinerary.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {[
            {
              title: 'Guntur to Hyderabad',
              meta: 'Heritage · Food · 3 Days',
              img: HYDERABAD_IMG,
              origin: 'Guntur',
              destination: 'Hyderabad',
              alt: 'Illuminated historic arches and minarets in Hyderabad at dusk',
            },
            {
              title: 'Chennai to Pondicherry',
              meta: 'Coastal Drive · Beaches · 2 Days',
              img: COASTAL_IMG,
              origin: 'Chennai',
              destination: 'Pondicherry',
              alt: 'Scenic coastal mountain highway at dusk with a car cruising along the curve',
            },
            {
              title: 'Bengaluru to Mysuru',
              meta: 'Boutique Stays · History · 3 Days',
              img: HOTEL_IMG,
              origin: 'Bengaluru',
              destination: 'Mysuru',
              alt: 'Minimalist dark luxury hotel lounge overlooking city lights at night',
            },
          ].map((route) => (
            <button
              key={route.title}
              type="button"
              onClick={() => onPlanTrip({ origin: route.origin, destination: route.destination })}
              className="group text-left rounded-xl overflow-hidden border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] hover:border-[#FF0000] transition-colors cursor-pointer"
            >
              <div className="aspect-[4/3] overflow-hidden bg-neutral-900">
                <img
                  src={route.img}
                  alt={route.alt}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                />
              </div>
              <div className="p-5 flex items-center justify-between gap-4">
                <div>
                  <h3 className="font-display text-lg font-semibold text-neutral-950 dark:text-white">
                    {route.title}
                  </h3>
                  <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">{route.meta}</p>
                </div>
                <ArrowRight className="w-4 h-4 text-[#DC0000] dark:text-[#FF3B3B] shrink-0 transition-transform duration-150 group-hover:translate-x-1" />
              </div>
            </button>
          ))}
        </div>
      </section>
    </main>
  );
}
