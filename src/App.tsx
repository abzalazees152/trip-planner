import { useEffect, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import { Moon, Sun } from 'lucide-react';
import { Navbar, type AppView } from './components/Navbar';
import { QuotaBanner } from './components/QuotaBanner';
import { WelcomePage } from './components/WelcomePage';
import { TripPlannerForm } from './components/TripPlannerForm';
import { TripDashboard } from './components/TripDashboard';
import { VoiceAssistantDrawer } from './components/VoiceAssistantDrawer';
import { SavedTripsPanel } from './components/SavedTripsPanel';
import { useVoiceAssistant } from './hooks/useVoiceAssistant';
import { formatTripForDownload } from './utils/tripMath';
import type { GeneratedTrip, PlaceItem, RouteInfo, TripFormData } from './types/trip';

const SAVED_TRIPS_KEY = 'ai_smart_trip_planner_saved_v1';
const THEME_KEY = 'ai_smart_trip_planner_theme';
const MAPS_API_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();

function defaultDates() {
  const start = new Date();
  start.setDate(start.getDate() + 3);
  const end = new Date(start);
  end.setDate(end.getDate() + 2);
  const fmt = (d: Date) => d.toISOString().slice(0, 10);
  return { startDate: fmt(start), returnDate: fmt(end) };
}

function createDefaultForm(): TripFormData {
  const { startDate, returnDate } = defaultDates();
  return {
    origin: '',
    destination: '',
    startDate,
    returnDate,
    travellers: 2,
    budget: 20000,
    preferences: ['Historical Places', 'Food'],
    transportation: 'Car',
  };
}

function loadSavedTrips(): GeneratedTrip[] {
  try {
    const raw = localStorage.getItem(SAVED_TRIPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {
      // ignore storage errors
    }
    return 'dark';
  });

  const [activeView, setActiveView] = useState<AppView>(() => {
    if (typeof window !== 'undefined' && window.location.search.includes('autostart=1')) {
      return 'planner';
    }
    return 'welcome';
  });

  const [formPreset, setFormPreset] = useState<TripFormData>(createDefaultForm);
  const [formKey, setFormKey] = useState(0);
  const [activeTrip, setActiveTrip] = useState<GeneratedTrip | null>(null);
  const [savedTrips, setSavedTrips] = useState<GeneratedTrip[]>(loadSavedTrips);
  const [isGenerating, setIsGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);

  const voice = useVoiceAssistant();

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(THEME_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(SAVED_TRIPS_KEY, JSON.stringify(savedTrips));
    } catch {
      // ignore storage errors
    }
  }, [savedTrips]);

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const handlePlanTrip = (preset?: { origin: string; destination: string }) => {
    if (preset) {
      setFormPreset({
        ...createDefaultForm(),
        origin: preset.origin,
        destination: preset.destination,
      });
      setFormKey((k) => k + 1);
    }
    setGenError(null);
    setActiveView('planner');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleGenerateTrip = async (data: TripFormData) => {
    setIsGenerating(true);
    setGenError(null);
    try {
      const res = await fetch('/api/trips/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const payload = (await res.json()) as {
        trip?: GeneratedTrip;
        error?: string;
        quotaExceeded?: boolean;
      };
      if (payload.quotaExceeded || res.status === 429) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      if (!res.ok || !payload.trip) {
        setGenError(payload.error || 'Could not generate trip plan. Please check your inputs and try again.');
        return;
      }
      setActiveTrip(payload.trip);
      setFormPreset(data);
      setActiveView('dashboard');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'Network error generating trip.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSaveTrip = (trip: GeneratedTrip) => {
    setSavedTrips((prev) => {
      if (prev.some((t) => t.id === trip.id)) return prev;
      return [trip, ...prev].slice(0, 25);
    });
  };

  const handleDeleteSaved = (id: string) => {
    setSavedTrips((prev) => prev.filter((t) => t.id !== id));
  };

  const handleDownloadTrip = (trip: GeneratedTrip) => {
    const content = formatTripForDownload(trip);
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const slug = `${trip.form.origin}-${trip.form.destination}`
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-');
    a.download = `itinerary-${slug}.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleResetTrip = () => {
    setActiveTrip(null);
    setActionError(null);
    setFormPreset(createDefaultForm());
    setFormKey((k) => k + 1);
    setActiveView('planner');
  };

  const handleRefreshCategory = async (
    category: 'hotel' | 'restaurant' | 'directions' | 'destination',
    query?: string
  ) => {
    const destination = query || activeTrip?.form.destination;
    if (!destination) return;

    setLoadingAction(category);
    setActionError(null);
    try {
      let toolName = 'search_destination';
      let args: Record<string, unknown> = { location: destination };

      if (category === 'hotel') {
        toolName = 'find_hotels';
        args = { location: destination, budget: activeTrip?.form.budget ?? 20000 };
      } else if (category === 'restaurant') {
        toolName = 'find_restaurants';
        args = { location: destination, budget: activeTrip?.form.budget ?? 20000 };
      } else if (category === 'directions' && activeTrip) {
        toolName = 'get_directions';
        args = {
          origin: activeTrip.form.origin,
          destination: activeTrip.form.destination,
          mode: activeTrip.form.transportation,
        };
      }

      const res = await fetch('/api/mcp/call', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: toolName, arguments: args }),
      });
      const payload = (await res.json()) as {
        data?: {
          hotels?: PlaceItem[];
          restaurants?: PlaceItem[];
          route?: RouteInfo;
          place?: PlaceItem;
        };
        error?: string;
        quotaExceeded?: boolean;
      };

      if (payload.quotaExceeded || res.status === 429) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      if (!res.ok || !payload.data) {
        setActionError(payload.error || `Failed to refresh ${category}.`);
        return;
      }

      if (category === 'destination' && payload.data.place && !activeTrip) {
        setFormPreset((prev) => ({ ...prev, destination: payload.data!.place!.name || destination }));
        setFormKey((k) => k + 1);
        setActiveView('planner');
        return;
      }

      if (!activeTrip) return;

      if (category === 'hotel' && Array.isArray(payload.data.hotels)) {
        setActiveTrip((prev) => (prev ? { ...prev, hotels: payload.data!.hotels! } : prev));
      } else if (category === 'restaurant' && Array.isArray(payload.data.restaurants)) {
        setActiveTrip((prev) => (prev ? { ...prev, restaurants: payload.data!.restaurants! } : prev));
      } else if (category === 'directions' && payload.data.route) {
        setActiveTrip((prev) =>
          prev ? { ...prev, overview: { ...prev.overview, route: payload.data!.route! } } : prev
        );
      } else if (category === 'destination' && payload.data.place) {
        setActiveTrip((prev) =>
          prev
            ? {
                ...prev,
                overview: {
                  ...prev.overview,
                  destination: { ...payload.data!.place!, category: 'destination' },
                },
              }
            : prev
        );
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to reach MCP tool endpoint.');
    } finally {
      setLoadingAction(null);
    }
  };

  const handleRouteComputed = (distanceMeters: number, durationSeconds: number) => {
    setActiveTrip((prev) => {
      if (!prev) return prev;
      if (prev.overview.route?.distanceMeters === distanceMeters) return prev;
      const existing = prev.overview.route;
      return {
        ...prev,
        overview: {
          ...prev.overview,
          route: {
            originLabel: existing?.originLabel || prev.form.origin,
            destinationLabel: existing?.destinationLabel || prev.form.destination,
            originCoords: existing?.originCoords || prev.overview.origin.location,
            destinationCoords: existing?.destinationCoords || prev.overview.destination.location,
            mode: prev.form.transportation,
            distanceMeters,
            durationSeconds,
            source: 'client_sdk',
          },
        },
      };
    });
  };

  const isCurrentSaved = activeTrip ? savedTrips.some((t) => t.id === activeTrip.id) : false;

  const content = (
    <div className="min-h-screen flex flex-col bg-[#F7F7F7] dark:bg-[#101010] text-[#0A0A0A] dark:text-white transition-colors duration-200">
      <QuotaBanner />
      <Navbar
        activeView={activeView}
        onNavigate={(v) => {
          setActiveView(v);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenVoice={() => setVoiceOpen(true)}
        hasTrip={Boolean(activeTrip)}
        savedCount={savedTrips.length}
      />

      <div className="flex-1">
        {activeView === 'welcome' && (
          <WelcomePage
            onGetStarted={() => handlePlanTrip()}
            onPlanTrip={handlePlanTrip}
            onOpenVoice={() => setVoiceOpen(true)}
            onExploreMap={() => setActiveView('dashboard')}
            theme={theme}
            onToggleTheme={toggleTheme}
            mapsAvailable={Boolean(MAPS_API_KEY)}
          />
        )}

        {activeView === 'planner' && (
          <TripPlannerForm
            key={formKey}
            initialData={formPreset}
            isGenerating={isGenerating}
            serverError={genError}
            mapsEnabled={Boolean(MAPS_API_KEY)}
            onSubmit={handleGenerateTrip}
            onGeolocationCaptured={setUserLocation}
          />
        )}

        {activeView === 'dashboard' && (
          <TripDashboard
            trip={activeTrip}
            onPlanNew={() => handlePlanTrip()}
            onSaveTrip={handleSaveTrip}
            isSaved={isCurrentSaved}
            onDownloadTrip={handleDownloadTrip}
            onResetTrip={handleResetTrip}
            onSpeakText={voice.speakText}
            onStopSpeaking={voice.stopSpeaking}
            isSpeaking={voice.voiceState === 'speaking'}
            onRefreshCategory={handleRefreshCategory}
            loadingAction={loadingAction}
            actionError={actionError}
            mapsApiKeyAvailable={Boolean(MAPS_API_KEY)}
            theme={theme}
            onRouteComputed={handleRouteComputed}
          />
        )}

        {activeView === 'saved' && (
          <SavedTripsPanel
            trips={savedTrips}
            onLoadTrip={(trip) => {
              setActiveTrip(trip);
              setActiveView('dashboard');
            }}
            onDeleteTrip={handleDeleteSaved}
            onDownloadTrip={handleDownloadTrip}
            onPlanNew={() => handlePlanTrip()}
          />
        )}
      </div>

      {/* Quiet Footer */}
      <footer className="border-t border-neutral-200 dark:border-[#222222] bg-white dark:bg-[#0A0A0A] mt-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-neutral-600 dark:text-neutral-400">
          <p>AI Smart Trip Planner · Your Journey, Your Plan, Your AI Travel Assistant.</p>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={toggleTheme}
              className="inline-flex items-center gap-1.5 hover:text-neutral-950 dark:hover:text-white transition-colors cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              {theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
            </button>
            <a
              href="https://cloud.google.com/maps-platform/terms?utm_campaign=gmp_mcp_codeassist_v1_aistudio"
              target="_blank"
              rel="noopener noreferrer"
              className="hover:text-neutral-950 dark:hover:text-white transition-colors"
            >
              Maps Terms
            </a>
          </div>
        </div>
      </footer>

      <VoiceAssistantDrawer
        open={voiceOpen}
        onClose={() => setVoiceOpen(false)}
        activeTrip={activeTrip}
        userLocation={userLocation}
        voiceState={voice.voiceState}
        voiceError={voice.voiceError}
        activeEngineLabel={voice.activeEngineLabel}
        elevenLabsConfigured={voice.voiceStatus.elevenLabsConfigured}
        geminiSpeechConfigured={voice.voiceStatus.geminiSpeechConfigured}
        onStartListening={voice.startListening}
        onStopListening={voice.stopListening}
        onSpeakText={voice.speakText}
        onStopSpeaking={voice.stopSpeaking}
        onReplayLast={voice.replayLast}
        hasLastSpoken={Boolean(voice.lastSpokenText)}
        onClearVoiceError={voice.clearError}
        onPlacesDiscovered={(places) => {
          setActiveTrip((prev) => {
            if (!prev) return prev;
            const newHotels = places.filter((p) => p.category === 'hotel');
            const newRestaurants = places.filter((p) => p.category === 'restaurant');
            const newAttractions = places.filter(
              (p) => p.category === 'attraction' || p.category === 'sightseeing'
            );
            return {
              ...prev,
              hotels: newHotels.length > 0 ? newHotels : prev.hotels,
              restaurants: newRestaurants.length > 0 ? newRestaurants : prev.restaurants,
              attractions: newAttractions.length > 0 ? newAttractions : prev.attractions,
            };
          });
        }}
      />
    </div>
  );

  if (!MAPS_API_KEY) {
    return content;
  }

  return (
    <APIProvider
      apiKey={MAPS_API_KEY}
      libraries={['marker', 'places', 'routes']}
      language="en"
      region="IN"
    >
      {content}
    </APIProvider>
  );
}
