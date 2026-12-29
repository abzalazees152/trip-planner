import { useEffect, useState } from 'react';
import { APIProvider } from '@vis.gl/react-google-maps';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { Loader2, Moon, Sun } from 'lucide-react';
import { auth, googleProvider } from './lib/firebase';
import {
  deleteTripFromFirestore,
  ensureUserProfile,
  incrementUserPlansCount,
  loadUserSavedTrips,
  saveTripToFirestore,
  updateUserDisplayName,
  type UserProfileRecord,
} from './services/userDataService';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthPage } from './components/AuthPage';
import { ProfilePage } from './components/ProfilePage';
import { Navbar, type AppView } from './components/Navbar';
import { QuotaBanner } from './components/QuotaBanner';
import { WelcomePage } from './components/WelcomePage';
import { TripPlannerForm } from './components/TripPlannerForm';
import { TripDashboard } from './components/TripDashboard';
import { MstRoutePanel } from './components/MstRoutePanel';
import { VoiceAssistantDrawer } from './components/VoiceAssistantDrawer';
import { SavedTripsPanel } from './components/SavedTripsPanel';
import { useVoiceAssistant } from './hooks/useVoiceAssistant';
import { formatTripForDownload } from './utils/tripMath';
import {
  canAutoGenerateTrip,
  ensureOriginForAutoPlan,
  extractTripPlanFromConversation,
} from './utils/chatTripExtractor';
import { replaceDayInItinerary } from './utils/dayPlanEditor';
import type {
  DayPlan,
  GeneratedTrip,
  PlaceItem,
  RainImpactAnalysis,
  RouteInfo,
  TripFormData,
  WeatherData,
} from './types/trip';

const THEME_KEY = 'ai_smart_trip_planner_theme';
const BUILD_TIME_MAPS_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();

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
    budget: 8000,
    preferences: ['Historical Places', 'Food'],
    transportation: 'Train',
  };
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

  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfileRecord | null>(null);
  const [formPreset, setFormPreset] = useState<TripFormData>(createDefaultForm);
  const [formKey, setFormKey] = useState(0);
  const [activeTrip, setActiveTrip] = useState<GeneratedTrip | null>(null);
  const [savedTrips, setSavedTrips] = useState<GeneratedTrip[]>([]);
  const [isGenerating, setIsGenerating] = useState(false);
  const [genError, setGenError] = useState<string | null>(null);
  const [loadingAction, setLoadingAction] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [voiceOpen, setVoiceOpen] = useState(false);
  const [userLocation, setUserLocation] = useState<{ lat: number; lng: number } | null>(null);
  const [mapsApiKey, setMapsApiKey] = useState(BUILD_TIME_MAPS_KEY);

  useEffect(() => {
    if (BUILD_TIME_MAPS_KEY) return;
    let cancelled = false;
    fetch('/api/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((cfg: { mapsApiKey?: string } | null) => {
        if (!cancelled && cfg?.mapsApiKey && cfg.mapsApiKey.trim()) {
          setMapsApiKey(cfg.mapsApiKey.trim());
        }
      })
      .catch(() => {
        // Keep empty; MapWorkspace will show the clear configuration message
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const voice = useVoiceAssistant();

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setUserProfile(null);
        setActiveTrip(null);
        setSavedTrips([]);
        setActiveView('welcome');
      }
    });
    return unsubscribe;
  }, []);

  const currentUid = user?.uid ?? null;

  useEffect(() => {
    if (!authReady || !user || !currentUid) return;
    let cancelled = false;

    const loadUserAccount = async () => {
      try {
        const profile = await ensureUserProfile(user);
        if (cancelled) return;
        setUserProfile(profile);
        const remoteTrips = await loadUserSavedTrips(currentUid);
        if (cancelled) return;
        setSavedTrips(remoteTrips);
      } catch (err) {
        console.error('Failed to sync account data:', err);
      }
    };

    void loadUserAccount();
    return () => {
      cancelled = true;
    };
  }, [authReady, user, currentUid]);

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

  const handleLogin = async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email, password);
    setActiveView('welcome');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSignup = async (name: string, email: string, password: string) => {
    const cred = await createUserWithEmailAndPassword(auth, email, password);
    await updateProfile(cred.user, { displayName: name });
    try {
      const profile = await ensureUserProfile(cred.user, name);
      setUserProfile(profile);
    } catch (err) {
      console.error('Initial profile creation deferred:', err);
    }
    try {
      await sendEmailVerification(cred.user);
    } catch (err) {
      console.warn('Could not send verification email:', err);
    }
    setActiveView('welcome');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleGoogleSignIn = async () => {
    const cred = await signInWithPopup(auth, googleProvider);
    try {
      const profile = await ensureUserProfile(cred.user);
      setUserProfile(profile);
    } catch (err) {
      console.error('Initial Google profile sync deferred:', err);
    }
    setActiveView('welcome');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSignOut = async () => {
    voice.stopSpeaking();
    await signOut(auth);
  };

  const handleUpdateUserName = async (nextName: string) => {
    if (!user) return;
    const updated = await updateUserDisplayName(user, nextName);
    setUserProfile((prev) => (prev ? { ...prev, displayName: updated } : prev));
  };

  const handleResendVerification = async () => {
    if (!user) return;
    await sendEmailVerification(user);
  };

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

  const handleMoveChatToPlanner = (payload: {
    userMessage?: string;
    assistantMessage: string;
    earlierMessages?: Array<{ role: 'user' | 'assistant'; content: string }>;
    places?: PlaceItem[];
  }) => {
    const base = activeTrip?.form ?? formPreset;
    const { form: extractedForm } = extractTripPlanFromConversation({
      userMessage: payload.userMessage,
      assistantMessage: payload.assistantMessage,
      earlierMessages: payload.earlierMessages,
      baseForm: base,
      detectedPlaces: payload.places,
    });
    const nextForm = ensureOriginForAutoPlan(extractedForm);
    setFormPreset(nextForm);
    setFormKey((k) => k + 1);
    setGenError(null);
    setVoiceOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });

    if (canAutoGenerateTrip(nextForm)) {
      setActiveView('dashboard');
      void handleGenerateTrip(nextForm);
    } else {
      setActiveView('planner');
    }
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

      // Track total plans made in user's profile
      if (user) {
        setUserProfile((prev) =>
          prev ? { ...prev, plansCount: prev.plansCount + 1 } : prev
        );
        incrementUserPlansCount(user.uid).catch((err) => {
          console.error('Could not increment plansCount:', err);
        });
      }
    } catch (err) {
      setGenError(err instanceof Error ? err.message : 'Network error generating trip.');
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSaveTrip = (trip: GeneratedTrip) => {
    const alreadySaved = savedTrips.some((t) => t.id === trip.id);
    if (alreadySaved) return;
    setSavedTrips((prev) => [trip, ...prev].slice(0, 25));
    if (user) {
      setUserProfile((prev) =>
        prev ? { ...prev, savedPlansCount: prev.savedPlansCount + 1 } : prev
      );
      saveTripToFirestore(user.uid, trip, false).catch((err) => {
        console.error('Failed to save trip to Firestore:', err);
      });
    }
  };

  const handleDeleteSaved = (id: string) => {
    const existed = savedTrips.some((t) => t.id === id);
    setSavedTrips((prev) => prev.filter((t) => t.id !== id));
    if (user && existed) {
      setUserProfile((prev) =>
        prev ? { ...prev, savedPlansCount: Math.max(0, prev.savedPlansCount - 1) } : prev
      );
      deleteTripFromFirestore(user.uid, id).catch((err) => {
        console.error('Failed to delete trip from Firestore:', err);
      });
    }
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

  const handleWeatherLoaded = (weather: WeatherData, indoorPlaces?: PlaceItem[]) => {
    setActiveTrip((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        weather,
        indoorAlternatives:
          indoorPlaces && indoorPlaces.length > 0 ? indoorPlaces : prev.indoorAlternatives,
        originalItinerary: prev.originalItinerary ?? prev.itinerary,
      };
    });
  };

  const handleKeepOriginalPlan = () => {
    setActiveTrip((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        itinerary: prev.originalItinerary ?? prev.itinerary,
        usingAlternativePlan: false,
        weatherPlanDecision: 'kept_original',
      };
    });
  };

  const handleApplyAlternativePlan = (data: {
    alternativeItinerary: GeneratedTrip['itinerary'];
    indoorPlaces: PlaceItem[];
    analysis: RainImpactAnalysis;
    weather: WeatherData;
  }) => {
    setActiveTrip((prev) => {
      if (!prev) return prev;
      const original = prev.originalItinerary ?? prev.itinerary;
      return {
        ...prev,
        originalItinerary: original,
        alternativeItinerary: data.alternativeItinerary,
        itinerary: data.alternativeItinerary,
        indoorAlternatives: data.indoorPlaces,
        rainPlanAnalysis: data.analysis,
        weather: data.weather,
        usingAlternativePlan: true,
        weatherPlanDecision: 'switched_indoor',
      };
    });
  };

  const handleTogglePlanVersion = (useAlternative: boolean) => {
    setActiveTrip((prev) => {
      if (!prev) return prev;
      const target = useAlternative
        ? prev.alternativeItinerary ?? prev.itinerary
        : prev.originalItinerary ?? prev.itinerary;
      return {
        ...prev,
        itinerary: target,
        usingAlternativePlan: useAlternative,
        weatherPlanDecision: useAlternative ? 'switched_indoor' : 'kept_original',
      };
    });
  };

  const handleUpdateDayPlan = (updatedDay: DayPlan) => {
    setActiveTrip((prev) => {
      if (!prev) return prev;
      const nextItinerary = replaceDayInItinerary(prev.itinerary, updatedDay);
      const updatedTrip: GeneratedTrip = {
        ...prev,
        itinerary: nextItinerary,
      };
      const isSavedTrip = savedTrips.some((t) => t.id === updatedTrip.id);
      if (isSavedTrip) {
        setSavedTrips((saved) =>
          saved.map((t) => (t.id === updatedTrip.id ? updatedTrip : t))
        );
        if (user) {
          saveTripToFirestore(user.uid, updatedTrip, true).catch((err) => {
            console.error('Failed to sync updated day plan:', err);
          });
        }
      }
      return updatedTrip;
    });
  };

  const handlePlacesDiscovered = (places: PlaceItem[]) => {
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
  };

  const isCurrentSaved = activeTrip ? savedTrips.some((t) => t.id === activeTrip.id) : false;

  const resolvedProfile: UserProfileRecord | null = user
    ? userProfile ?? {
        uid: user.uid,
        displayName: user.displayName || user.email?.split('@')[0] || 'Traveller',
        email: user.email || '',
        photoURL: user.photoURL || undefined,
        provider: user.providerData.some((p) => p.providerId === 'google.com')
          ? 'google'
          : 'password',
        plansCount: savedTrips.length,
        savedPlansCount: savedTrips.length,
      }
    : null;

  const totalPlansMade = Math.max(resolvedProfile?.plansCount ?? 0, savedTrips.length);

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F7F7F7] dark:bg-[#101010] text-neutral-600 dark:text-neutral-300">
        <div className="flex items-center gap-3 text-sm font-medium">
          <Loader2 className="w-5 h-5 animate-spin text-[#FF0000]" />
          Loading your account…
        </div>
      </div>
    );
  }

  if (!user || !resolvedProfile) {
    return (
      <ErrorBoundary>
        <AuthPage
          onLogin={handleLogin}
          onSignup={handleSignup}
          onGoogleSignIn={handleGoogleSignIn}
          theme={theme}
          onToggleTheme={toggleTheme}
        />
      </ErrorBoundary>
    );
  }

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
        userName={resolvedProfile.displayName}
        userEmail={resolvedProfile.email}
        userPhotoUrl={resolvedProfile.photoURL}
        plansCount={totalPlansMade}
      />

      <div className="flex-1">
        {activeView === 'welcome' && (
          <WelcomePage
            onGetStarted={() => handlePlanTrip()}
            onPlanTrip={handlePlanTrip}
            onOpenVoice={() => setVoiceOpen(true)}
            onExploreMap={() => setActiveView('dashboard')}
            onOpenMst={() => {
              setActiveView('mst');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onOpenProfile={() => {
              setActiveView('profile');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            theme={theme}
            onToggleTheme={toggleTheme}
            mapsAvailable={Boolean(mapsApiKey)}
            userName={resolvedProfile.displayName}
            plansCount={totalPlansMade}
            activeTrip={activeTrip}
            userLocation={userLocation}
            voiceState={voice.voiceState}
            onSpeakText={voice.speakText}
            onStopSpeaking={voice.stopSpeaking}
            onMoveToFullPlanner={handleMoveChatToPlanner}
            onPlacesDiscovered={handlePlacesDiscovered}
          />
        )}

        {activeView === 'planner' && (
          <TripPlannerForm
            key={formKey}
            initialData={formPreset}
            isGenerating={isGenerating}
            serverError={genError}
            mapsEnabled={Boolean(mapsApiKey)}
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
            mapsApiKeyAvailable={Boolean(mapsApiKey)}
            theme={theme}
            onRouteComputed={handleRouteComputed}
            onWeatherLoaded={handleWeatherLoaded}
            onKeepOriginalPlan={handleKeepOriginalPlan}
            onApplyAlternativePlan={handleApplyAlternativePlan}
            onTogglePlanVersion={handleTogglePlanVersion}
            onUpdateDayPlan={handleUpdateDayPlan}
            isGenerating={isGenerating}
            generatingForm={formPreset}
            generationError={genError}
          />
        )}

        {activeView === 'mst' && (
          <MstRoutePanel
            trip={activeTrip}
            standalone
            onPlanTrip={() => handlePlanTrip()}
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

        {activeView === 'profile' && (
          <ProfilePage
            profile={resolvedProfile}
            emailVerified={user.emailVerified}
            savedTrips={savedTrips}
            onUpdateName={handleUpdateUserName}
            onResendVerification={handleResendVerification}
            onSignOut={handleSignOut}
            onLoadTrip={(trip) => {
              setActiveTrip(trip);
              setActiveView('dashboard');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onDownloadTrip={handleDownloadTrip}
            onDeleteTrip={handleDeleteSaved}
            onPlanNew={() => handlePlanTrip()}
            onOpenChat={() => setVoiceOpen(true)}
          />
        )}
      </div>

      {/* Footer with Team Logic Legends */}
      <footer className="border-t border-neutral-200 dark:border-[#222222] bg-white dark:bg-[#0A0A0A] mt-16">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-6 text-xs text-neutral-600 dark:text-neutral-400">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="inline-block w-2 h-2 rounded-full bg-gradient-to-br from-[#FF2A2A] via-[#E60000] to-[#8F0000] shadow-[0_0_8px_rgba(255,0,0,0.7)]"
                />
                <span className="font-display text-sm sm:text-base font-bold tracking-tight text-neutral-950 dark:text-white">
                  Logic Legends
                </span>
                <span className="text-[11px] uppercase tracking-[0.2em] font-medium text-[#DC0000] dark:text-[#FF4A4A]">
                  Team
                </span>
              </div>
              <span className="text-[11px] text-neutral-500 dark:text-neutral-500">
                4 Contributors
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                {
                  name: 'Pothuri sasikanth',
                  meta: '25471A4488 · Data Science - B',
                  email: 'sasikanth449@gmail.com',
                },
                {
                  name: 'Landa Lakshmana Raju',
                  meta: '26475A4212 · Aiml - B',
                  email: 'landalakshmanaraju5@gmail.com',
                },
                {
                  name: 'Pasam Jaswanthi Reddy',
                  meta: '25471A4632 · Cys - A',
                  email: 'jaswanthipasam562@gmail.com',
                },
                {
                  name: 'Sk.Abzalazees',
                  meta: '26475A4213 · Aiml - B',
                  email: 'abzalazees152@gmail.com',
                },
              ].map((member) => (
                <div
                  key={member.email}
                  className="rounded-xl border border-neutral-200 dark:border-[#242424] bg-neutral-50/80 dark:bg-[#141414] px-4 py-3 hover:border-[#FF0000]/60 transition-colors"
                >
                  <p className="font-display text-xs font-semibold text-neutral-950 dark:text-white leading-snug">
                    {member.name}
                  </p>
                  <p className="mt-1 text-[11px] font-mono text-neutral-600 dark:text-neutral-400">
                    {member.meta}
                  </p>
                  <a
                    href={`mailto:${member.email}`}
                    className="mt-1 block text-[11px] text-[#DC0000] dark:text-[#FF5555] hover:underline truncate"
                  >
                    {member.email}
                  </a>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-5 border-t border-neutral-200 dark:border-[#222222] flex flex-col sm:flex-row items-center justify-between gap-4">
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
        </div>
      </footer>

      <VoiceAssistantDrawer
        open={voiceOpen}
        onClose={() => setVoiceOpen(false)}
        activeTrip={activeTrip}
        userLocation={userLocation}
        voiceState={voice.voiceState}
        voiceError={voice.voiceError}
        speechSupported={voice.speechSupported}
        activeEngineLabel={voice.activeEngineLabel}
        geminiSpeechConfigured={voice.voiceStatus.geminiSpeechConfigured}
        onStartListening={voice.startListening}
        onStopListening={voice.stopListening}
        onSpeakText={voice.speakText}
        onStopSpeaking={voice.stopSpeaking}
        onReplayLast={voice.replayLast}
        hasLastSpoken={Boolean(voice.lastSpokenText)}
        onClearVoiceError={voice.clearError}
        onPlacesDiscovered={handlePlacesDiscovered}
        onMoveToFullPlanner={handleMoveChatToPlanner}
      />
    </div>
  );

  if (!mapsApiKey) {
    return <ErrorBoundary>{content}</ErrorBoundary>;
  }

  return (
    <ErrorBoundary>
      <APIProvider
        apiKey={mapsApiKey}
        libraries={['marker', 'places', 'routes']}
        language="en"
        region="IN"
        onError={(err) => {
          console.error('Google Maps APIProvider error:', err);
          window.dispatchEvent(new CustomEvent('gmp-auth-error'));
        }}
      >
        {content}
      </APIProvider>
    </ErrorBoundary>
  );
}
