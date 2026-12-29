import { useMemo, useState } from 'react';
import {
  Bookmark,
  BookmarkCheck,
  ChevronDown,
  ChevronUp,
  Compass,
  Download,
  ExternalLink,
  GitBranch,
  Hotel,
  Loader2,
  MapPin,
  Navigation,
  Pencil,
  RotateCcw,
  ShieldCheck,
  Square,
  Utensils,
  Volume2,
  Wrench,
} from 'lucide-react';
import { MapWorkspace } from './MapWorkspace';
import { WeatherPanel } from './WeatherPanel';
import { DayPlanEditor } from './DayPlanEditor';
import { MstRoutePanel } from './MstRoutePanel';
import type {
  DayPlan,
  GeneratedTrip,
  PlaceItem,
  RainImpactAnalysis,
  ToolCallTrace,
  TripFormData,
  WeatherData,
} from '../types/trip';
import {
  formatDistanceKm,
  formatDuration,
  formatINR,
  sanitizeExternalUrl,
} from '../utils/tripMath';

interface TripDashboardProps {
  trip: GeneratedTrip | null;
  onPlanNew: () => void;
  onSaveTrip: (trip: GeneratedTrip) => void;
  isSaved: boolean;
  onDownloadTrip: (trip: GeneratedTrip) => void;
  onResetTrip: () => void;
  onSpeakText: (text: string) => void;
  onStopSpeaking: () => void;
  isSpeaking: boolean;
  onRefreshCategory: (category: 'hotel' | 'restaurant' | 'directions' | 'destination', query?: string) => Promise<void>;
  loadingAction: string | null;
  actionError: string | null;
  mapsApiKeyAvailable: boolean;
  theme: 'dark' | 'light';
  onRouteComputed?: (distanceMeters: number, durationSeconds: number) => void;
  onWeatherLoaded: (weather: WeatherData, indoorPlaces?: PlaceItem[]) => void;
  onKeepOriginalPlan: () => void;
  onApplyAlternativePlan: (data: {
    alternativeItinerary: GeneratedTrip['itinerary'];
    indoorPlaces: PlaceItem[];
    analysis: RainImpactAnalysis;
    weather: WeatherData;
  }) => void;
  onTogglePlanVersion: (useAlternative: boolean) => void;
  onUpdateDayPlan?: (updatedDay: DayPlan) => void;
  isGenerating?: boolean;
  generatingForm?: TripFormData | null;
  generationError?: string | null;
}

function PlaceCard({
  place,
  onShowOnMap,
}: {
  place: PlaceItem;
  onShowOnMap: (place: PlaceItem) => void;
}) {
  const mapsUrl = sanitizeExternalUrl(place.googleMapsUri);
  const dirUrl = sanitizeExternalUrl(place.directionsUri);

  return (
    <div className="p-4 rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] flex flex-col justify-between gap-3 hover:border-[#FF0000]/70 transition-colors">
      <div>
        <h4 className="font-display text-base font-semibold text-neutral-950 dark:text-white leading-snug">
          {place.name}
        </h4>
        <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400 line-clamp-2">
          {place.address}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-neutral-700 dark:text-neutral-300 tabular-nums">
          {typeof place.rating === 'number' && (
            <span>
              {place.rating.toFixed(1)} ★
              {place.userRatingCount ? ` (${place.userRatingCount.toLocaleString('en-IN')})` : ''}
            </span>
          )}
          {place.primaryType && (
            <>
              {typeof place.rating === 'number' && <span aria-hidden="true">·</span>}
              <span>{place.primaryType}</span>
            </>
          )}
          {typeof place.openNow === 'boolean' && (
            <>
              <span aria-hidden="true">·</span>
              <span className={place.openNow ? 'text-emerald-700 dark:text-emerald-400' : 'text-neutral-500'}>
                {place.openNow ? 'Open now' : 'Closed now'}
              </span>
            </>
          )}
        </div>
        {place.summary && (
          <p className="mt-2 text-xs text-neutral-600 dark:text-neutral-400 line-clamp-2">
            {place.summary}
          </p>
        )}
      </div>

      <div className="pt-2 border-t border-neutral-100 dark:border-[#262626] flex flex-wrap items-center gap-3 text-xs font-medium">
        <button
          type="button"
          onClick={() => onShowOnMap(place)}
          className="inline-flex items-center gap-1 text-[#DC0000] dark:text-[#FF4A4A] hover:underline cursor-pointer"
        >
          <MapPin className="w-3.5 h-3.5" />
          Show on Map
        </button>
        {dirUrl && (
          <a
            href={dirUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-neutral-700 dark:text-neutral-300 hover:underline"
          >
            <Navigation className="w-3.5 h-3.5" />
            Directions
          </a>
        )}
        {mapsUrl && (
          <a
            href={mapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-neutral-600 dark:text-neutral-400 hover:underline ml-auto"
          >
            Maps
            <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>
    </div>
  );
}

export function TripDashboard({
  trip,
  onPlanNew,
  onSaveTrip,
  isSaved,
  onDownloadTrip,
  onResetTrip,
  onSpeakText,
  onStopSpeaking,
  isSpeaking,
  onRefreshCategory,
  loadingAction,
  actionError,
  mapsApiKeyAvailable,
  theme,
  onRouteComputed,
  onWeatherLoaded,
  onKeepOriginalPlan,
  onApplyAlternativePlan,
  onTogglePlanVersion,
  onUpdateDayPlan,
  isGenerating = false,
  generatingForm = null,
  generationError = null,
}: TripDashboardProps) {
  const [activeTab, setActiveTab] = useState<'itinerary' | 'attractions' | 'hotels' | 'restaurants' | 'mst' | 'expenses'>('itinerary');
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(null);
  const [showToolTrace, setShowToolTrace] = useState(false);
  const [editingDay, setEditingDay] = useState<number | null>(null);

  const allPlaces = useMemo(() => {
    if (!trip) return [];
    const seen = new Set<string>();
    const combined: PlaceItem[] = [];
    for (const p of [
      ...trip.attractions,
      ...trip.sightseeing,
      ...trip.hotels,
      ...trip.restaurants,
      ...(trip.indoorAlternatives ?? []),
    ]) {
      if (!seen.has(p.id)) {
        seen.add(p.id);
        combined.push(p);
      }
    }
    return combined;
  }, [trip]);

  const scrollToMap = (place?: PlaceItem) => {
    if (place) setSelectedPlaceId(place.id);
    const el = document.getElementById('trip-map-section');
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  };

  if (isGenerating) {
    const label =
      generatingForm?.origin && generatingForm?.destination
        ? `${generatingForm.origin} → ${generatingForm.destination}`
        : generatingForm?.destination || 'your trip';
    return (
      <main className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 py-16">
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] p-8 sm:p-10 text-center space-y-5"
        >
          <div className="w-12 h-12 rounded-full bg-[#FF0000]/10 dark:bg-[#FF0000]/20 text-[#FF0000] flex items-center justify-center mx-auto">
            <Loader2 className="w-6 h-6 animate-spin" />
          </div>
          <div className="space-y-2">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-neutral-950 dark:text-white">
              Building full trip details
            </h1>
            <p className="text-sm text-neutral-600 dark:text-neutral-300 max-w-xl mx-auto">
              Fetching route, live weather, hotels, restaurants, attractions, and day-by-day plan for{' '}
              <span className="font-semibold text-neutral-950 dark:text-white">{label}</span>.
            </p>
          </div>
          {generatingForm && (
            <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-neutral-600 dark:text-neutral-400">
              <span>
                {generatingForm.startDate} to {generatingForm.returnDate}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {generatingForm.travellers}{' '}
                {generatingForm.travellers === 1 ? 'Traveller' : 'Travellers'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatINR(generatingForm.budget)}</span>
              <span aria-hidden="true">·</span>
              <span>{generatingForm.transportation}</span>
            </div>
          )}
        </div>
      </main>
    );
  }

  if (!trip) {
    return (
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 space-y-6">
        {generationError && (
          <div
            role="alert"
            className="rounded-xl border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-sm text-red-800 dark:text-red-200"
          >
            <span>{generationError}</span>
            <button
              type="button"
              onClick={onPlanNew}
              className="px-3.5 py-1.5 rounded-md bg-[#FF0000] hover:bg-[#D90000] text-white text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer"
            >
              Adjust Trip Details
            </button>
          </div>
        )}

        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-3xl font-bold tracking-tight text-neutral-950 dark:text-white">
              Explore Google Maps
            </h1>
            <p className="mt-1.5 text-sm text-neutral-600 dark:text-neutral-400">
              Search any destination on the live map or generate a personalized multi-day trip plan.
            </p>
          </div>
          <button
            type="button"
            onClick={onPlanNew}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-[#FF0000] hover:bg-[#D90000] text-white text-sm font-semibold whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Compass className="w-4 h-4" />
            Generate Trip
          </button>
        </div>

        <div id="trip-map-section">
          <MapWorkspace
            places={[]}
            mapsApiKeyAvailable={mapsApiKeyAvailable}
            theme={theme}
            defaultDestination="Hyderabad"
          />
        </div>
      </main>
    );
  }

  const speakSummaryText = () => {
    const daySummaries = trip.itinerary
      .map(
        (d) =>
          `Day ${d.day}: ${d.theme}. ${d.activities
            .map((a) => `${a.timeOfDay}, ${a.title}`)
            .join('. ')}.`
      )
      .join(' ');
    onSpeakText(
      `${trip.overview.title}. ${trip.overview.summary} Estimated total expense is ${formatINR(
        trip.overview.expenses.total
      )} for ${trip.form.travellers} travellers. ${daySummaries}`
    );
  };

  const expenseRows = [
    { label: 'Transportation', value: trip.overview.expenses.transport },
    { label: 'Accommodation', value: trip.overview.expenses.accommodation },
    { label: 'Food & Dining', value: trip.overview.expenses.food },
    { label: 'Activities & Entry', value: trip.overview.expenses.activities },
    { label: 'Local Transit', value: trip.overview.expenses.localTransit },
    { label: 'Contingency (10%)', value: trip.overview.expenses.contingency },
  ];

  return (
    <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8 space-y-8">
      {/* Header & Action Bar */}
      <section className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] p-6">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-6">
          <div className="max-w-3xl">
            <p className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
              {trip.form.origin} → {trip.form.destination} · {trip.form.startDate} to {trip.form.returnDate} ·{' '}
              {trip.days} {trip.days === 1 ? 'Day' : 'Days'} · {trip.form.travellers}{' '}
              {trip.form.travellers === 1 ? 'Traveller' : 'Travellers'}
            </p>
            <h1 className="mt-2 font-display text-2xl sm:text-3xl font-bold tracking-tight text-neutral-950 dark:text-white">
              {trip.overview.title}
            </h1>
            <p className="mt-2.5 text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">
              {trip.overview.summary}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {isSpeaking ? (
              <button
                type="button"
                onClick={onStopSpeaking}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-neutral-950 dark:bg-white text-white dark:text-neutral-950 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Stop Speaking
              </button>
            ) : (
              <button
                type="button"
                onClick={speakSummaryText}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md bg-[#FF0000] hover:bg-[#D90000] text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Volume2 className="w-3.5 h-3.5" />
                Speak Response
              </button>
            )}
            <button
              type="button"
              onClick={() => onSaveTrip(trip)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-neutral-300 dark:border-[#323232] bg-white dark:bg-[#121212] hover:border-[#FF0000] text-neutral-900 dark:text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              {isSaved ? (
                <>
                  <BookmarkCheck className="w-3.5 h-3.5 text-[#DC0000] dark:text-[#FF3B3B]" />
                  Saved
                </>
              ) : (
                <>
                  <Bookmark className="w-3.5 h-3.5" />
                  Save Trip
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => onDownloadTrip(trip)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-neutral-300 dark:border-[#323232] bg-white dark:bg-[#121212] hover:border-[#FF0000] text-neutral-900 dark:text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Download Itinerary
            </button>
            <button
              type="button"
              onClick={onResetTrip}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-md border border-neutral-300 dark:border-[#323232] bg-white dark:bg-[#121212] hover:border-[#FF0000] text-neutral-700 dark:text-neutral-300 text-xs font-medium cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Reset Trip
            </button>
          </div>
        </div>

        {/* Summary Metrics Row */}
        <div className="mt-6 pt-5 border-t border-neutral-200 dark:border-[#2A2A2A] grid grid-cols-2 lg:grid-cols-4 gap-5 tabular-nums">
          <div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">Estimated Total</p>
            <p className="mt-1 font-display text-2xl font-bold text-neutral-950 dark:text-white">
              {formatINR(trip.overview.expenses.total)}
            </p>
            <p className={`text-xs mt-0.5 ${trip.overview.expenses.withinBudget ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
              {trip.overview.expenses.withinBudget
                ? `${formatINR(trip.overview.expenses.difference)} under ${formatINR(trip.form.budget)}`
                : `${formatINR(Math.abs(trip.overview.expenses.difference))} over ${formatINR(trip.form.budget)}`}
            </p>
          </div>
          <div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">Per Traveller</p>
            <p className="mt-1 font-display text-2xl font-bold text-neutral-950 dark:text-white">
              {formatINR(trip.overview.expenses.perPerson)}
            </p>
            <p className="text-xs mt-0.5 text-neutral-500 dark:text-neutral-400">
              {trip.form.travellers} {trip.form.travellers === 1 ? 'person' : 'people'}
            </p>
          </div>
          <div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">Distance</p>
            <p className="mt-1 font-display text-2xl font-bold text-neutral-950 dark:text-white">
              {trip.overview.route ? formatDistanceKm(trip.overview.route.distanceMeters) : '—'}
            </p>
            <p className="text-xs mt-0.5 text-neutral-500 dark:text-neutral-400">
              via {trip.form.transportation}
            </p>
          </div>
          <div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">Travel Time</p>
            <p className="mt-1 font-display text-2xl font-bold text-neutral-950 dark:text-white">
              {trip.overview.route ? formatDuration(trip.overview.route.durationSeconds) : '—'}
            </p>
            <p className="text-xs mt-0.5 text-neutral-500 dark:text-neutral-400">
              One-way estimate
            </p>
          </div>
        </div>

        {/* Quick Live MCP Action Buttons */}
        <div className="mt-5 pt-4 border-t border-neutral-100 dark:border-[#242424] flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loadingAction !== null}
            onClick={() => void onRefreshCategory('hotel')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-neutral-100 dark:bg-[#121212] hover:bg-neutral-200 dark:hover:bg-[#282828] text-xs font-medium text-neutral-900 dark:text-neutral-100 disabled:opacity-50 cursor-pointer"
          >
            {loadingAction === 'hotel' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Hotel className="w-3.5 h-3.5" />}
            Find Hotels
          </button>
          <button
            type="button"
            disabled={loadingAction !== null}
            onClick={() => void onRefreshCategory('restaurant')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-neutral-100 dark:bg-[#121212] hover:bg-neutral-200 dark:hover:bg-[#282828] text-xs font-medium text-neutral-900 dark:text-neutral-100 disabled:opacity-50 cursor-pointer"
          >
            {loadingAction === 'restaurant' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Utensils className="w-3.5 h-3.5" />}
            Find Restaurants
          </button>
          <button
            type="button"
            disabled={loadingAction !== null}
            onClick={() => void onRefreshCategory('directions')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-neutral-100 dark:bg-[#121212] hover:bg-neutral-200 dark:hover:bg-[#282828] text-xs font-medium text-neutral-900 dark:text-neutral-100 disabled:opacity-50 cursor-pointer"
          >
            {loadingAction === 'directions' ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Navigation className="w-3.5 h-3.5" />}
            Get Directions
          </button>
          <button
            type="button"
            onClick={() => scrollToMap()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-neutral-100 dark:bg-[#121212] hover:bg-neutral-200 dark:hover:bg-[#282828] text-xs font-medium text-neutral-900 dark:text-neutral-100 cursor-pointer"
          >
            <MapPin className="w-3.5 h-3.5" />
            Show on Map
          </button>
          <button
            type="button"
            onClick={() => {
              setActiveTab('mst');
              document.getElementById('trip-sections-tabs')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-neutral-100 dark:bg-[#121212] hover:bg-neutral-200 dark:hover:bg-[#282828] text-xs font-medium text-[#DC0000] dark:text-[#FF4A4A] cursor-pointer"
          >
            <GitBranch className="w-3.5 h-3.5" />
            Min Route (MST)
          </button>
          <button
            type="button"
            onClick={onPlanNew}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-neutral-100 dark:bg-[#121212] hover:bg-neutral-200 dark:hover:bg-[#282828] text-xs font-medium text-neutral-900 dark:text-neutral-100 cursor-pointer ml-auto"
          >
            <Compass className="w-3.5 h-3.5" />
            Generate Trip
          </button>
        </div>

        {actionError && (
          <div role="alert" className="mt-4 p-3 rounded-lg border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300">
            {actionError}
          </div>
        )}
      </section>

      {/* Live Weather Forecast & Rain Detection */}
      <WeatherPanel
        trip={trip}
        onWeatherLoaded={onWeatherLoaded}
        onKeepOriginalPlan={onKeepOriginalPlan}
        onApplyAlternativePlan={onApplyAlternativePlan}
        onTogglePlanVersion={onTogglePlanVersion}
        onShowPlaceOnMap={scrollToMap}
      />

      {/* Interactive Google Map */}
      <section id="trip-map-section">
        <MapWorkspace
          origin={trip.overview.origin}
          destination={trip.overview.destination}
          places={allPlaces}
          route={trip.overview.route}
          transportMode={trip.form.transportation}
          selectedPlaceId={selectedPlaceId}
          onSelectPlace={(p) => setSelectedPlaceId(p?.id ?? null)}
          onRouteComputed={onRouteComputed}
          mapsApiKeyAvailable={mapsApiKeyAvailable}
          theme={theme}
        />
      </section>

      {/* Tab Navigation */}
      <section id="trip-sections-tabs">
        <div
          role="tablist"
          aria-label="Trip sections"
          className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-neutral-200/70 dark:bg-[#191919] border border-neutral-200 dark:border-[#262626] mb-6"
        >
          {(
            [
              { id: 'itinerary', label: `Day-by-Day (${trip.itinerary.length})` },
              { id: 'attractions', label: `Attractions (${trip.attractions.length + trip.sightseeing.length})` },
              { id: 'hotels', label: `Hotels (${trip.hotels.length})` },
              { id: 'restaurants', label: `Restaurants (${trip.restaurants.length})` },
              { id: 'mst', label: 'Min Route (MST)' },
              { id: 'expenses', label: 'Expenses & Tips' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`px-4 py-2 rounded-md text-xs sm:text-sm font-medium whitespace-nowrap transition-colors cursor-pointer ${
                activeTab === tab.id
                  ? 'bg-white dark:bg-[#FF0000] text-neutral-950 dark:text-white shadow-sm'
                  : 'text-neutral-700 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Itinerary Tab */}
        {activeTab === 'itinerary' && (
          <div className="space-y-5">
            {trip.itinerary.map((day) => (
              <article
                key={day.day}
                className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] overflow-hidden"
              >
                <div className="px-6 py-4 border-b border-neutral-200 dark:border-[#262626] flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-lg font-bold text-neutral-950 dark:text-white">
                    Day {day.day}: {day.theme}
                  </h2>
                  <div className="flex items-center gap-3 shrink-0">
                    <span className="text-xs font-mono text-neutral-500 dark:text-neutral-400">
                      {day.dateLabel}
                    </span>
                    {onUpdateDayPlan && (
                      <button
                        type="button"
                        onClick={() =>
                          setEditingDay((curr) => (curr === day.day ? null : day.day))
                        }
                        aria-expanded={editingDay === day.day}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                          editingDay === day.day
                            ? 'border-[#FF0000] bg-[#FF0000] text-white'
                            : 'border-neutral-300 dark:border-[#333333] bg-white dark:bg-[#141414] text-neutral-800 dark:text-neutral-200 hover:border-[#FF0000]'
                        }`}
                      >
                        <Pencil className="w-3 h-3" />
                        {editingDay === day.day ? 'Close Editor' : 'Change Plan'}
                      </button>
                    )}
                  </div>
                </div>
                {editingDay === day.day && onUpdateDayPlan && (
                  <DayPlanEditor
                    day={day}
                    destination={trip.form.destination}
                    budget={trip.form.budget}
                    candidatePlaces={allPlaces}
                    onSave={(updatedDay) => {
                      onUpdateDayPlan(updatedDay);
                      setEditingDay(null);
                    }}
                    onCancel={() => setEditingDay(null)}
                  />
                )}
                <div className="divide-y divide-neutral-100 dark:divide-[#242424]">
                  {day.activities.map((act, idx) => (
                    <div key={`${day.day}-${idx}`} className="p-5 sm:px-6 grid grid-cols-1 md:grid-cols-12 gap-3 md:gap-6">
                      <div className="md:col-span-2 text-xs font-semibold text-[#DC0000] dark:text-[#FF4A4A]">
                        {act.timeOfDay}
                        <p className="text-neutral-500 dark:text-neutral-400 font-normal mt-0.5 tabular-nums">
                          {act.estimatedDuration}
                        </p>
                      </div>
                      <div className="md:col-span-8">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="font-display text-base font-semibold text-neutral-950 dark:text-white">
                            {act.title}
                          </h3>
                          {act.isIndoorReplacement && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#FF0000]/10 border border-[#FF0000]/30 text-[10px] font-semibold uppercase tracking-wide text-[#DC0000] dark:text-[#FF5555]">
                              <ShieldCheck className="w-3 h-3" />
                              Indoor Swap
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-medium text-neutral-600 dark:text-neutral-400 mt-0.5">
                          {act.placeName}
                          {act.replacesActivityTitle ? (
                            <span className="text-neutral-500 dark:text-neutral-500">
                              {' '}
                              · Replaces: {act.replacesActivityTitle}
                            </span>
                          ) : null}
                        </p>
                        <p className="text-sm text-neutral-600 dark:text-neutral-300 mt-1.5 leading-relaxed">
                          {act.description}
                        </p>
                      </div>
                      <div className="md:col-span-2 md:text-right font-mono text-xs text-neutral-700 dark:text-neutral-300 tabular-nums">
                        {formatINR(act.estimatedCostINR)}
                      </div>
                    </div>
                  ))}
                </div>
              </article>
            ))}
          </div>
        )}

        {/* Attractions Tab */}
        {activeTab === 'attractions' && (
          <div className="space-y-4">
            {trip.attractions.length + trip.sightseeing.length === 0 ? (
              <div className="p-8 text-center rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] text-sm text-neutral-600 dark:text-neutral-400">
                No attractions were returned for this location. Try searching again from the map bar above.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {[...trip.attractions, ...trip.sightseeing].map((place) => (
                  <PlaceCard key={place.id} place={place} onShowOnMap={scrollToMap} />
                ))}
              </div>
            )}
          </div>
        )}

        {/* Hotels Tab */}
        {activeTab === 'hotels' && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {trip.hotels.length === 0 ? (
              <div className="col-span-full p-8 text-center rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] text-sm text-neutral-600 dark:text-neutral-400">
                No hotels returned yet. Click &ldquo;Find Hotels&rdquo; above to search live Google Places data.
              </div>
            ) : (
              trip.hotels.map((hotel) => (
                <PlaceCard key={hotel.id} place={hotel} onShowOnMap={scrollToMap} />
              ))
            )}
          </div>
        )}

        {/* Restaurants Tab */}
        {activeTab === 'restaurants' && (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {trip.restaurants.length === 0 ? (
              <div className="col-span-full p-8 text-center rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] text-sm text-neutral-600 dark:text-neutral-400">
                No restaurants returned yet. Click &ldquo;Find Restaurants&rdquo; above to search live Google Places data.
              </div>
            ) : (
              trip.restaurants.map((rest) => (
                <PlaceCard key={rest.id} place={rest} onShowOnMap={scrollToMap} />
              ))
            )}
          </div>
        )}

        {/* Min Route (MST) Tab */}
        {activeTab === 'mst' && (
          <MstRoutePanel trip={trip} />
        )}

        {/* Expenses & Tips Tab */}
        {activeTab === 'expenses' && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            <div className="lg:col-span-7 rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] p-6">
              <h2 className="font-display text-lg font-bold text-neutral-950 dark:text-white">
                Estimated Expense Breakdown
              </h2>
              <div className="mt-4 divide-y divide-neutral-100 dark:divide-[#262626] tabular-nums">
                {expenseRows.map((row) => (
                  <div key={row.label} className="py-3 flex items-center justify-between text-sm">
                    <span className="text-neutral-700 dark:text-neutral-300">{row.label}</span>
                    <span className="font-mono font-medium text-neutral-950 dark:text-white">
                      {formatINR(row.value)}
                    </span>
                  </div>
                ))}
                <div className="py-3.5 flex items-center justify-between text-base font-bold">
                  <span className="text-neutral-950 dark:text-white">Total Estimated Cost</span>
                  <span className="font-mono text-[#DC0000] dark:text-[#FF3B3B]">
                    {formatINR(trip.overview.expenses.total)}
                  </span>
                </div>
              </div>
              <div className="mt-4 pt-4 border-t border-neutral-100 dark:border-[#262626] space-y-1 text-xs text-neutral-500 dark:text-neutral-400">
                {trip.overview.expenses.assumptions.map((a, i) => (
                  <p key={i}>• {a}</p>
                ))}
              </div>
            </div>

            <div className="lg:col-span-5 space-y-6">
              <div className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] p-6">
                <h2 className="font-display text-lg font-bold text-neutral-950 dark:text-white">
                  Transportation Plan
                </h2>
                <p className="mt-2 text-sm text-neutral-700 dark:text-neutral-300 leading-relaxed">
                  {trip.transportRecommendation.details}
                </p>
                <div className="mt-4 flex items-center gap-4 text-xs text-neutral-600 dark:text-neutral-400 tabular-nums">
                  <span>Mode: {trip.transportRecommendation.mode}</span>
                  <span>·</span>
                  <span>Est. {formatINR(trip.transportRecommendation.estimatedCostINR)}</span>
                </div>
              </div>

              <div className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] p-6">
                <h2 className="font-display text-lg font-bold text-neutral-950 dark:text-white">
                  Travel Tips
                </h2>
                <ul className="mt-3 space-y-2 text-sm text-neutral-700 dark:text-neutral-300">
                  {trip.travelTips.map((tip, i) => (
                    <li key={i} className="leading-relaxed">
                      • {tip}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Expandable MCP Tool Trace */}
      {trip.toolTrace.length > 0 && (
        <section className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] overflow-hidden">
          <button
            type="button"
            onClick={() => setShowToolTrace((v) => !v)}
            aria-expanded={showToolTrace}
            className="w-full px-5 py-3.5 flex items-center justify-between text-sm font-medium text-neutral-800 dark:text-neutral-200 hover:bg-neutral-50 dark:hover:bg-[#222222] transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <Wrench className="w-4 h-4 text-[#DC0000] dark:text-[#FF3B3B]" />
              MCP Tool Calls ({trip.toolTrace.length})
            </span>
            {showToolTrace ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
          {showToolTrace && (
            <div className="border-t border-neutral-200 dark:border-[#262626] divide-y divide-neutral-100 dark:divide-[#242424]">
              {trip.toolTrace.map((t: ToolCallTrace) => (
                <div key={t.id} className="px-5 py-3 text-xs flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span className="font-mono font-semibold text-neutral-950 dark:text-white">{t.toolName}</span>
                    <span className="ml-2 text-neutral-500 dark:text-neutral-400">{t.summary}</span>
                  </div>
                  <div className="font-mono tabular-nums text-neutral-500 dark:text-neutral-400 shrink-0">
                    <span className={t.status === 'ok' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>
                      {t.status === 'ok' ? 'OK' : 'Error'}
                    </span>
                    <span className="ml-2">{t.durationMs}ms</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </main>
  );
}
