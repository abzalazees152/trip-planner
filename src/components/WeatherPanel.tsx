import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Cloud,
  CloudDrizzle,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Droplets,
  Loader2,
  MapPin,
  Navigation,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Star,
  Sun,
  Umbrella,
  Wind,
} from 'lucide-react';
import type {
  GeneratedTrip,
  PlaceItem,
  RainImpactAnalysis,
  WeatherConditionKind,
  WeatherData,
} from '../types/trip';
import { calculateStraightLineKm, sanitizeExternalUrl } from '../utils/tripMath';

interface WeatherPanelProps {
  trip: GeneratedTrip;
  onWeatherLoaded: (weather: WeatherData, indoorPlaces?: PlaceItem[]) => void;
  onKeepOriginalPlan: () => void;
  onApplyAlternativePlan: (data: {
    alternativeItinerary: GeneratedTrip['itinerary'];
    indoorPlaces: PlaceItem[];
    analysis: RainImpactAnalysis;
    weather: WeatherData;
  }) => void;
  onTogglePlanVersion: (useAlternative: boolean) => void;
  onShowPlaceOnMap?: (place: PlaceItem) => void;
}

function WeatherIcon({
  kind,
  className = 'w-6 h-6',
}: {
  kind: WeatherConditionKind;
  className?: string;
}) {
  switch (kind) {
    case 'sunny':
      return <Sun className={`${className} text-amber-400`} aria-hidden="true" />;
    case 'partly_cloudy':
      return <CloudSun className={`${className} text-amber-300`} aria-hidden="true" />;
    case 'cloudy':
      return <Cloud className={`${className} text-neutral-400`} aria-hidden="true" />;
    case 'fog':
      return <CloudFog className={`${className} text-neutral-400`} aria-hidden="true" />;
    case 'rain':
      return <CloudRain className={`${className} text-sky-400`} aria-hidden="true" />;
    case 'heavy_rain':
      return <CloudDrizzle className={`${className} text-red-400`} aria-hidden="true" />;
    case 'thunderstorm':
      return <CloudLightning className={`${className} text-red-500`} aria-hidden="true" />;
    case 'snow':
      return <CloudSnow className={`${className} text-sky-200`} aria-hidden="true" />;
    default:
      return <Cloud className={`${className} text-neutral-400`} aria-hidden="true" />;
  }
}

function getTodayHours(openingHours?: string[]): string | null {
  if (!openingHours || openingHours.length === 0) return null;
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const today = days[new Date().getDay()];
  return openingHours.find((l) => l.toLowerCase().startsWith(today.toLowerCase())) ?? openingHours[0] ?? null;
}

export function WeatherPanel({
  trip,
  onWeatherLoaded,
  onKeepOriginalPlan,
  onApplyAlternativePlan,
  onTogglePlanVersion,
  onShowPlaceOnMap,
}: WeatherPanelProps) {
  const [isLoadingWeather, setIsLoadingWeather] = useState(false);
  const [isLoadingIndoor, setIsLoadingIndoor] = useState(false);
  const [isReplanning, setIsReplanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showIndoorList, setShowIndoorList] = useState(
    Boolean(trip.indoorAlternatives && trip.indoorAlternatives.length > 0)
  );

  const weather = trip.weather ?? null;
  const indoorPlaces = trip.indoorAlternatives ?? [];
  const hasAlternativePlan = Boolean(
    trip.alternativeItinerary && trip.alternativeItinerary.length > 0
  );
  const usingAlt = Boolean(trip.usingAlternativePlan && hasAlternativePlan);
  const rainLevel = weather?.rainAlert.level ?? 'none';

  const fetchWeather = async (includeIndoor = false) => {
    setIsLoadingWeather(true);
    setError(null);
    try {
      const destLoc = trip.overview.destination.location;
      const validLoc =
        destLoc && (destLoc.lat !== 0 || destLoc.lng !== 0) ? destLoc : undefined;
      const res = await fetch('/api/weather', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          destination: trip.form.destination,
          location: validLoc,
          startDate: trip.form.startDate,
          returnDate: trip.form.returnDate,
          includeIndoorAlternatives: includeIndoor,
        }),
      });
      const data = (await res.json()) as {
        weather?: WeatherData;
        indoorPlaces?: PlaceItem[];
        error?: string;
      };
      if (!res.ok || !data.weather) {
        setError(data.error || 'Could not load live weather forecast.');
        return;
      }
      onWeatherLoaded(data.weather, data.indoorPlaces);
      if (data.indoorPlaces && data.indoorPlaces.length > 0) {
        setShowIndoorList(true);
      }
    } catch {
      setError('Unable to reach live weather service. Please try again.');
    } finally {
      setIsLoadingWeather(false);
    }
  };

  // Auto-fetch live weather if an existing saved trip does not have forecast data yet
  useEffect(() => {
    if (!trip.weather) {
      void fetchWeather(false);
    }
  }, [trip.id]);

  const handleLoadIndoorOnly = async () => {
    setIsLoadingIndoor(true);
    setError(null);
    try {
      await fetchWeather(true);
      setShowIndoorList(true);
    } finally {
      setIsLoadingIndoor(false);
    }
  };

  const handleChangeMyPlan = async () => {
    setIsReplanning(true);
    setError(null);
    try {
      const baseItinerary = trip.originalItinerary ?? trip.itinerary;
      const destLoc = trip.overview.destination.location;
      const validLoc =
        destLoc && (destLoc.lat !== 0 || destLoc.lng !== 0) ? destLoc : undefined;

      const res = await fetch('/api/trips/replan-weather', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          destination: trip.form.destination,
          destinationLocation: validLoc,
          startDate: trip.form.startDate,
          returnDate: trip.form.returnDate,
          budget: trip.form.budget,
          itinerary: baseItinerary,
          weather: weather ?? undefined,
        }),
      });
      const data = (await res.json()) as {
        alternativeItinerary?: GeneratedTrip['itinerary'];
        indoorPlaces?: PlaceItem[];
        analysis?: RainImpactAnalysis;
        weather?: WeatherData;
        error?: string;
      };
      if (!res.ok || !data.alternativeItinerary || !data.weather || !data.analysis) {
        setError(data.error || 'Could not generate indoor alternative plan.');
        return;
      }
      onApplyAlternativePlan({
        alternativeItinerary: data.alternativeItinerary,
        indoorPlaces: data.indoorPlaces ?? [],
        analysis: data.analysis,
        weather: data.weather,
      });
      setShowIndoorList(true);
    } catch {
      setError('Network error while updating your itinerary for rain.');
    } finally {
      setIsReplanning(false);
    }
  };

  const travelDateSet = useMemo(
    () => new Set((weather?.travelDateForecasts ?? []).map((f) => f.date)),
    [weather]
  );

  const swappedCount = useMemo(() => {
    if (!trip.alternativeItinerary) return 0;
    return trip.alternativeItinerary.reduce(
      (sum, d) => sum + d.activities.filter((a) => a.isIndoorReplacement).length,
      0
    );
  }, [trip.alternativeItinerary]);

  return (
    <section
      aria-label="Weather Forecast and Rain Detection"
      className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] overflow-hidden shadow-sm transition-all"
    >
      {/* Header Bar */}
      <div className="px-5 py-3.5 border-b border-neutral-200 dark:border-[#262626] bg-neutral-50 dark:bg-[#141414] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-lg bg-[#FF0000]/10 text-[#FF0000]">
            <Umbrella className="w-4 h-4" />
          </div>
          <div>
            <h2 className="font-display text-base font-bold text-neutral-950 dark:text-white leading-tight">
              Weather Forecast &amp; Rain Detection
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              {trip.form.destination} · {trip.form.startDate} to {trip.form.returnDate}
              {weather && (
                <span>
                  {' '}
                  · Live via{' '}
                  {weather.source === 'openweathermap' ? 'OpenWeatherMap' : 'Open-Meteo'}
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={isLoadingIndoor || isLoadingWeather}
            onClick={() => void handleLoadIndoorOnly()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-neutral-300 dark:border-[#303030] bg-white dark:bg-[#1E1E1E] hover:border-[#FF0000] text-xs font-medium text-neutral-800 dark:text-neutral-200 cursor-pointer disabled:opacity-60"
          >
            {isLoadingIndoor ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5 text-[#FF0000]" />
            )}
            Indoor Alternatives
          </button>
          <button
            type="button"
            disabled={isLoadingWeather}
            onClick={() => void fetchWeather(showIndoorList)}
            aria-label="Refresh weather forecast"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-neutral-300 dark:border-[#303030] bg-white dark:bg-[#1E1E1E] hover:border-[#FF0000] text-xs font-medium text-neutral-800 dark:text-neutral-200 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isLoadingWeather ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      <div className="p-5 space-y-5">
        {error && (
          <div
            role="alert"
            className="p-3 rounded-lg border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300"
          >
            {error}
          </div>
        )}

        {isLoadingWeather && !weather ? (
          <div className="py-8 flex items-center justify-center gap-2 text-sm text-neutral-500 dark:text-neutral-400">
            <Loader2 className="w-4 h-4 animate-spin text-[#FF0000]" />
            Checking live weather forecast for {trip.form.destination}...
          </div>
        ) : weather ? (
          <>
            {/* Weather-Based Notification & Action Banner */}
            <div
              role={rainLevel === 'none' ? 'status' : 'alert'}
              className={`p-4 rounded-xl border transition-colors ${
                rainLevel === 'heavy_rain'
                  ? 'border-[#FF0000]/70 bg-red-50 dark:bg-[#2A0E0E]'
                  : rainLevel === 'rain'
                    ? 'border-amber-500/60 bg-amber-50/80 dark:bg-[#241A0B]'
                    : 'border-emerald-500/40 bg-emerald-50/60 dark:bg-[#0D1E16]'
              }`}
            >
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  {rainLevel === 'heavy_rain' ? (
                    <CloudLightning className="w-5 h-5 text-[#FF0000] mt-0.5 shrink-0" />
                  ) : rainLevel === 'rain' ? (
                    <AlertTriangle className="w-5 h-5 text-amber-500 mt-0.5 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-5 h-5 text-emerald-500 mt-0.5 shrink-0" />
                  )}
                  <div className="space-y-1">
                    <p className="font-display text-sm font-bold text-neutral-950 dark:text-white">
                      {weather.rainAlert.title}
                    </p>
                    <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
                      {weather.rainAlert.message}
                    </p>
                    {weather.outsideForecastWindow && (
                      <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                        Note: Some travel dates extend beyond the live 16-day meteorological horizon; showing the nearest verified 5-day forecast.
                      </p>
                    )}
                    {trip.rainPlanAnalysis && rainLevel !== 'none' && (
                      <p className="text-[11px] font-medium text-neutral-800 dark:text-neutral-200">
                        {trip.rainPlanAnalysis.summary}
                      </p>
                    )}
                  </div>
                </div>

                {/* Action buttons when rain is detected */}
                {rainLevel !== 'none' && !usingAlt && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={onKeepOriginalPlan}
                      className={`px-3.5 py-2 rounded-lg border text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                        trip.weatherPlanDecision === 'kept_original'
                          ? 'border-neutral-900 dark:border-white bg-neutral-900 dark:bg-white text-white dark:text-neutral-950'
                          : 'border-neutral-300 dark:border-[#3A3A3A] bg-white dark:bg-[#1C1C1C] text-neutral-900 dark:text-white hover:border-[#FF0000]'
                      }`}
                    >
                      Keep My Original Plan
                    </button>
                    <button
                      type="button"
                      disabled={isReplanning}
                      onClick={() => void handleChangeMyPlan()}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#FF0000] hover:bg-[#D90000] disabled:opacity-60 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {isReplanning ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Updating Plan...
                        </>
                      ) : (
                        <>
                          <Sparkles className="w-3.5 h-3.5" />
                          Change My Plan
                        </>
                      )}
                    </button>
                  </div>
                )}

                {/* Switch back controls when alternative plan exists */}
                {hasAlternativePlan && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {usingAlt ? (
                      <button
                        type="button"
                        onClick={() => onTogglePlanVersion(false)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-neutral-300 dark:border-[#3A3A3A] bg-white dark:bg-[#1C1C1C] hover:border-[#FF0000] text-xs font-semibold text-neutral-900 dark:text-white cursor-pointer whitespace-nowrap"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Switch Back to Original Plan
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onTogglePlanVersion(true)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#FF0000] hover:bg-[#D90000] text-xs font-semibold text-white cursor-pointer whitespace-nowrap"
                      >
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Use Indoor Plan ({swappedCount})
                      </button>
                    )}
                  </div>
                )}
              </div>

              {usingAlt && (
                <div className="mt-3 pt-2.5 border-t border-[#FF0000]/20 text-xs font-medium text-[#DC0000] dark:text-[#FF6666] flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>
                    Indoor Alternative Plan active ({swappedCount} outdoor{' '}
                    {swappedCount === 1 ? 'stop' : 'stops'} swapped while preserving your original
                    budget, duration, and original plan backup).
                  </span>
                </div>
              )}
            </div>

            {/* Current Conditions Strip */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center p-4 rounded-xl border border-neutral-200 dark:border-[#2A2A2A] bg-neutral-50/70 dark:bg-[#141414]">
              <div className="md:col-span-5 flex items-center gap-4">
                <div className="p-3 rounded-xl bg-white dark:bg-[#1F1F1F] border border-neutral-200 dark:border-[#2E2E2E] shrink-0">
                  <WeatherIcon kind={weather.current.conditionKind} className="w-9 h-9" />
                </div>
                <div>
                  <div className="flex items-baseline gap-2">
                    <span className="font-display text-3xl font-bold text-neutral-950 dark:text-white tabular-nums">
                      {weather.current.temperatureC}°C
                    </span>
                    {typeof weather.current.feelsLikeC === 'number' && (
                      <span className="text-xs text-neutral-500 dark:text-neutral-400 tabular-nums">
                        Feels {weather.current.feelsLikeC}°C
                      </span>
                    )}
                  </div>
                  <p className="text-sm font-medium text-neutral-800 dark:text-neutral-200">
                    {weather.current.condition}
                  </p>
                </div>
              </div>

              <div className="md:col-span-7 grid grid-cols-3 gap-3 text-center sm:text-left">
                <div className="p-3 rounded-lg bg-white dark:bg-[#1C1C1C] border border-neutral-200 dark:border-[#282828]">
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400 inline-flex items-center gap-1">
                    <Umbrella className="w-3 h-3 text-[#FF0000]" />
                    Rain Chance
                  </p>
                  <p className="mt-1 font-display text-lg font-bold text-neutral-950 dark:text-white tabular-nums">
                    {weather.current.rainProbability}%
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-white dark:bg-[#1C1C1C] border border-neutral-200 dark:border-[#282828]">
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400 inline-flex items-center gap-1">
                    <Droplets className="w-3 h-3 text-sky-400" />
                    Humidity
                  </p>
                  <p className="mt-1 font-display text-lg font-bold text-neutral-950 dark:text-white tabular-nums">
                    {weather.current.humidity}%
                  </p>
                </div>
                <div className="p-3 rounded-lg bg-white dark:bg-[#1C1C1C] border border-neutral-200 dark:border-[#282828]">
                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400 inline-flex items-center gap-1">
                    <Wind className="w-3 h-3 text-neutral-400" />
                    Wind
                  </p>
                  <p className="mt-1 font-display text-lg font-bold text-neutral-950 dark:text-white tabular-nums">
                    {weather.current.windSpeedKmh} km/h
                  </p>
                </div>
              </div>
            </div>

            {/* 5-Day Forecast Cards */}
            <div>
              <div className="flex items-center justify-between gap-2 mb-3">
                <h3 className="font-display text-sm font-semibold text-neutral-950 dark:text-white">
                  5-Day Weather Forecast
                </h3>
                <span className="text-[11px] text-neutral-500 dark:text-neutral-400">
                  Daily outlook for {trip.form.destination}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {weather.forecast5Day.map((day) => {
                  const isTripDay = travelDateSet.has(day.date);
                  return (
                    <article
                      key={day.date}
                      className={`p-3.5 rounded-xl border transition-all flex flex-col justify-between gap-2 ${
                        day.isHeavyRain
                          ? 'border-[#FF0000]/70 bg-red-50/60 dark:bg-[#241010]'
                          : day.isRainy
                            ? 'border-amber-500/60 bg-amber-50/50 dark:bg-[#20190D]'
                            : isTripDay
                              ? 'border-neutral-400 dark:border-[#404040] bg-neutral-50 dark:bg-[#161616]'
                              : 'border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#161616]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-1">
                        <div>
                          <p className="text-xs font-semibold text-neutral-950 dark:text-white">
                            {day.dayLabel}
                          </p>
                          {isTripDay && (
                            <span className="inline-block mt-0.5 text-[10px] font-semibold uppercase tracking-wide text-[#DC0000] dark:text-[#FF5555]">
                              Trip Day
                            </span>
                          )}
                        </div>
                        <WeatherIcon kind={day.conditionKind} className="w-6 h-6 shrink-0" />
                      </div>

                      <div>
                        <p className="font-display text-lg font-bold text-neutral-950 dark:text-white tabular-nums">
                          {day.tempMaxC}°{' '}
                          <span className="text-xs font-normal text-neutral-500 dark:text-neutral-400">
                            / {day.tempMinC}°
                          </span>
                        </p>
                        <p className="text-[11px] text-neutral-600 dark:text-neutral-300 truncate">
                          {day.condition}
                        </p>
                      </div>

                      <div className="pt-2 border-t border-neutral-200/70 dark:border-[#262626] space-y-1 text-[11px] text-neutral-600 dark:text-neutral-400 tabular-nums">
                        <div className="flex items-center justify-between">
                          <span>Rain</span>
                          <span
                            className={`font-semibold ${
                              day.isHeavyRain
                                ? 'text-[#FF0000]'
                                : day.isRainy
                                  ? 'text-amber-600 dark:text-amber-400'
                                  : 'text-neutral-800 dark:text-neutral-200'
                            }`}
                          >
                            {day.rainProbability}%
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span>Humidity</span>
                          <span>{day.humidity}%</span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span>Wind</span>
                          <span>{day.windSpeedKmh} km/h</span>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </div>

            {/* Real Indoor Alternative Places Section */}
            {showIndoorList && (
              <div className="pt-4 border-t border-neutral-200 dark:border-[#262626] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-neutral-950 dark:text-white">
                      Verified Indoor Alternatives in {trip.form.destination}
                    </h3>
                    <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                      Museums, shopping malls, galleries &amp; indoor attractions from Google Maps Places API
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowIndoorList(false)}
                    className="text-xs font-medium text-neutral-500 hover:text-neutral-900 dark:hover:text-white cursor-pointer"
                  >
                    Hide
                  </button>
                </div>

                {indoorPlaces.length === 0 ? (
                  <p className="text-xs text-neutral-500 dark:text-neutral-400">
                    No indoor alternatives loaded yet. Click &ldquo;Indoor Alternatives&rdquo; or
                    &ldquo;Change My Plan&rdquo; to search live Google Places.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {indoorPlaces.slice(0, 6).map((place) => {
                      const destLoc = trip.overview.destination.location;
                      const distKm =
                        destLoc && (destLoc.lat !== 0 || destLoc.lng !== 0)
                          ? calculateStraightLineKm(destLoc, place.location)
                          : null;
                      const todayHours = getTodayHours(place.openingHours);
                      const dirUrl =
                        sanitizeExternalUrl(place.directionsUri) ||
                        sanitizeExternalUrl(
                          `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
                            `${place.location.lat},${place.location.lng}`
                          )}`
                        );

                      return (
                        <article
                          key={place.id}
                          className="p-3.5 rounded-xl border border-neutral-200 dark:border-[#2A2A2A] bg-neutral-50/70 dark:bg-[#151515] flex flex-col justify-between gap-2.5 hover:border-[#FF0000]/60 transition-colors"
                        >
                          <div className="space-y-1">
                            <div className="flex items-start justify-between gap-2">
                              <span className="text-[10px] font-semibold uppercase tracking-wide text-[#DC0000] dark:text-[#FF5555]">
                                {place.primaryType || 'Indoor Venue'}
                              </span>
                              {typeof place.rating === 'number' && (
                                <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-neutral-900 dark:text-white tabular-nums shrink-0">
                                  {place.rating.toFixed(1)}
                                  <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                                </span>
                              )}
                            </div>
                            <h4 className="font-display text-sm font-semibold text-neutral-950 dark:text-white leading-snug">
                              {place.name}
                            </h4>
                            {place.address && (
                              <p className="text-[11px] text-neutral-600 dark:text-neutral-400 line-clamp-2 flex items-start gap-1">
                                <MapPin className="w-3 h-3 mt-0.5 shrink-0 text-neutral-400" />
                                <span>{place.address}</span>
                              </p>
                            )}
                            <div className="flex flex-wrap items-center gap-x-2 text-[11px] text-neutral-600 dark:text-neutral-400 tabular-nums">
                              {distKm !== null && <span>{distKm.toFixed(1)} km away</span>}
                              {typeof place.openNow === 'boolean' && (
                                <span
                                  className={
                                    place.openNow
                                      ? 'text-emerald-600 dark:text-emerald-400 font-semibold'
                                      : 'text-red-500 font-semibold'
                                  }
                                >
                                  {place.openNow ? 'Open now' : 'Closed'}
                                </span>
                              )}
                            </div>
                            {todayHours && (
                              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 flex items-center gap-1 truncate">
                                <Clock className="w-3 h-3 shrink-0" />
                                <span className="truncate">{todayHours}</span>
                              </p>
                            )}
                          </div>

                          <div className="pt-2 border-t border-neutral-200/70 dark:border-[#262626] flex items-center gap-3 text-xs font-semibold">
                            {dirUrl && (
                              <a
                                href={dirUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 text-[#DC0000] dark:text-[#FF4A4A] hover:underline"
                              >
                                <Navigation className="w-3 h-3" />
                                Directions
                              </a>
                            )}
                            {onShowPlaceOnMap && (
                              <button
                                type="button"
                                onClick={() => onShowPlaceOnMap(place)}
                                className="inline-flex items-center gap-1 text-neutral-700 dark:text-neutral-300 hover:underline cursor-pointer"
                              >
                                <MapPin className="w-3 h-3" />
                                Map
                              </button>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </>
        ) : null}
      </div>
    </section>
  );
}
