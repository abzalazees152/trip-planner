import { useState } from 'react';
import {
  Bike,
  Bus,
  Calendar,
  Car,
  IndianRupee,
  Loader2,
  LocateFixed,
  MapPin,
  Plane,
  TrainFront,
  Users,
} from 'lucide-react';
import { useAutocompleteSuggestions } from '../hooks/useAutocompleteSuggestions';
import {
  calculateDaysBetween,
  formatINR,
  getBudgetTier,
  LOW_BUDGET_PRESETS,
  TRANSPORT_MODES,
  TRAVEL_PREFERENCES,
  validateTripForm,
} from '../utils/tripMath';
import type { TransportMode, TravelPreference, TripFormData } from '../types/trip';

interface AutocompleteInputProps {
  id: string;
  label: string;
  placeholder: string;
  value: string;
  onChange: (val: string) => void;
  error?: string;
  mapsEnabled: boolean;
  rightSlot?: React.ReactNode;
}

function PlaceAutocompleteInput({
  id,
  label,
  placeholder,
  value,
  onChange,
  error,
  mapsEnabled,
  rightSlot,
}: AutocompleteInputProps) {
  const [focused, setFocused] = useState(false);
  const { suggestions, isLoading, error: acError, retry, resetSession } =
    useAutocompleteSuggestions(value, mapsEnabled && focused);

  const showDropdown = focused && value.trim().length >= 2 && (suggestions.length > 0 || isLoading || Boolean(acError));

  return (
    <div className="relative">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <label htmlFor={id} className="text-sm font-medium text-neutral-800 dark:text-neutral-200">
          {label}
        </label>
        {rightSlot}
      </div>
      <div className="relative">
        <MapPin className="w-4 h-4 text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          id={id}
          type="text"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            window.setTimeout(() => setFocused(false), 180);
          }}
          placeholder={placeholder}
          autoComplete="off"
          className={`w-full pl-10 pr-4 py-2.5 rounded-lg border text-sm bg-white dark:bg-[#121212] text-neutral-950 dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 transition-colors ${
            error
              ? 'border-red-600 focus:border-red-500'
              : 'border-neutral-300 dark:border-[#303030] focus:border-[#FF0000]'
          }`}
        />
      </div>

      {showDropdown && (
        <div
          role="listbox"
          aria-label={`${label} suggestions`}
          className="absolute z-30 left-0 right-0 mt-1.5 rounded-lg border border-neutral-200 dark:border-[#2E2E2E] bg-white dark:bg-[#1C1C1C] shadow-lg max-h-56 overflow-y-auto"
        >
          {isLoading && (
            <div className="px-3.5 py-2.5 text-xs text-neutral-500 flex items-center gap-2">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Searching places…
            </div>
          )}
          {acError && (
            <div className="px-3.5 py-2.5 text-xs text-red-600 dark:text-red-400 flex items-center justify-between gap-2">
              <span>Autocomplete unavailable.</span>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  retry();
                }}
                className="underline font-semibold cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}
          {!isLoading &&
            suggestions.map((suggestion, idx) => {
              const pred = suggestion.placePrediction;
              if (!pred) return null;
              const text = pred.text.text;
              return (
                <button
                  key={pred.placeId || `${text}-${idx}`}
                  type="button"
                  role="option"
                  aria-selected={false}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onChange(text);
                    resetSession();
                    setFocused(false);
                  }}
                  className="w-full text-left px-3.5 py-2.5 text-sm text-neutral-900 dark:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-[#282828] transition-colors flex items-start gap-2 cursor-pointer"
                >
                  <MapPin className="w-3.5 h-3.5 text-[#DC0000] dark:text-[#FF3B3B] mt-1 shrink-0" />
                  <span className="line-clamp-2">{text}</span>
                </button>
              );
            })}
        </div>
      )}

      {error && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{error}</p>}
    </div>
  );
}

const TRANSPORT_ICONS: Record<TransportMode, React.ComponentType<{ className?: string }>> = {
  Car: Car,
  Bus: Bus,
  Train: TrainFront,
  Flight: Plane,
  Bike: Bike,
};

interface TripPlannerFormProps {
  initialData: TripFormData;
  isGenerating: boolean;
  serverError: string | null;
  mapsEnabled: boolean;
  onSubmit: (data: TripFormData) => void;
  onGeolocationCaptured?: (coords: { lat: number; lng: number }) => void;
}

export function TripPlannerForm({
  initialData,
  isGenerating,
  serverError,
  mapsEnabled,
  onSubmit,
  onGeolocationCaptured,
}: TripPlannerFormProps) {
  const [form, setForm] = useState<TripFormData>(initialData);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [locating, setLocating] = useState(false);
  const [geoMessage, setGeoMessage] = useState<string | null>(null);

  const togglePreference = (pref: TravelPreference) => {
    setForm((prev) => {
      const exists = prev.preferences.includes(pref);
      const next = exists
        ? prev.preferences.filter((p) => p !== pref)
        : [...prev.preferences, pref];
      return { ...prev, preferences: next };
    });
    if (errors.preferences) {
      setErrors((prev) => ({ ...prev, preferences: '' }));
    }
  };

  const handleUseCurrentLocation = () => {
    if (!navigator.geolocation) {
      setGeoMessage('Geolocation is not supported by your browser.');
      return;
    }
    setLocating(true);
    setGeoMessage(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = {
          lat: Number(pos.coords.latitude.toFixed(5)),
          lng: Number(pos.coords.longitude.toFixed(5)),
        };
        setForm((prev) => ({ ...prev, origin: `${coords.lat}, ${coords.lng}` }));
        onGeolocationCaptured?.(coords);
        setGeoMessage('Current coordinates captured.');
        setLocating(false);
      },
      (err) => {
        setGeoMessage(
          err.code === err.PERMISSION_DENIED
            ? 'Location permission denied. Type your city manually.'
            : 'Unable to fetch current location.'
        );
        setLocating(false);
      },
      { timeout: 10_000, maximumAge: 60_000 }
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const validationErrors = validateTripForm(form);
    setErrors(validationErrors);
    if (Object.keys(validationErrors).length > 0) return;
    onSubmit(form);
  };

  return (
    <main className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
      <div className="mb-8">
        <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-neutral-950 dark:text-white">
          Plan Your Trip
        </h1>
        <p className="mt-2 text-sm sm:text-base text-neutral-600 dark:text-neutral-400">
          Enter your route, dates, budget in INR, and interests. The AI agent will query Google Maps Places, Routes, and Hotels to build your itinerary.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        noValidate
        className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] p-6 sm:p-8 space-y-7"
      >
        {/* Row 1: Origin & Destination */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <PlaceAutocompleteInput
            id="trip-origin"
            label="Starting location"
            placeholder="e.g., Guntur"
            value={form.origin}
            onChange={(val) => {
              setForm((p) => ({ ...p, origin: val }));
              if (errors.origin) setErrors((p) => ({ ...p, origin: '' }));
            }}
            error={errors.origin}
            mapsEnabled={mapsEnabled}
            rightSlot={
              <button
                type="button"
                onClick={handleUseCurrentLocation}
                disabled={locating}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#DC0000] dark:text-[#FF4A4A] hover:underline disabled:opacity-50 cursor-pointer"
              >
                {locating ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <LocateFixed className="w-3 h-3" />
                )}
                Use my location
              </button>
            }
          />

          <PlaceAutocompleteInput
            id="trip-destination"
            label="Destination"
            placeholder="e.g., Hyderabad"
            value={form.destination}
            onChange={(val) => {
              setForm((p) => ({ ...p, destination: val }));
              if (errors.destination) setErrors((p) => ({ ...p, destination: '' }));
            }}
            error={errors.destination}
            mapsEnabled={mapsEnabled}
          />
        </div>

        {geoMessage && (
          <p className="text-xs text-neutral-600 dark:text-neutral-400 -mt-4">{geoMessage}</p>
        )}

        {/* Row 2: Dates, Travellers, Budget */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          <div>
            <label
              htmlFor="trip-start-date"
              className="block text-sm font-medium text-neutral-800 dark:text-neutral-200 mb-1.5"
            >
              Travel start date
            </label>
            <div className="relative">
              <Calendar className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="trip-start-date"
                type="date"
                value={form.startDate}
                onChange={(e) => {
                  setForm((p) => ({ ...p, startDate: e.target.value }));
                  if (errors.startDate) setErrors((p) => ({ ...p, startDate: '' }));
                }}
                className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-neutral-300 dark:border-[#303030] bg-white dark:bg-[#121212] text-sm text-neutral-950 dark:text-white tabular-nums focus:border-[#FF0000]"
              />
            </div>
            {errors.startDate && (
              <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors.startDate}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="trip-return-date"
              className="block text-sm font-medium text-neutral-800 dark:text-neutral-200 mb-1.5"
            >
              Return date
            </label>
            <div className="relative">
              <Calendar className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="trip-return-date"
                type="date"
                value={form.returnDate}
                onChange={(e) => {
                  setForm((p) => ({ ...p, returnDate: e.target.value }));
                  if (errors.returnDate) setErrors((p) => ({ ...p, returnDate: '' }));
                }}
                className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-neutral-300 dark:border-[#303030] bg-white dark:bg-[#121212] text-sm text-neutral-950 dark:text-white tabular-nums focus:border-[#FF0000]"
              />
            </div>
            {errors.returnDate && (
              <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors.returnDate}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="trip-travellers"
              className="block text-sm font-medium text-neutral-800 dark:text-neutral-200 mb-1.5"
            >
              Travellers
            </label>
            <div className="relative">
              <Users className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="trip-travellers"
                type="number"
                min={1}
                max={30}
                value={form.travellers}
                onChange={(e) => {
                  setForm((p) => ({ ...p, travellers: Number(e.target.value) }));
                  if (errors.travellers) setErrors((p) => ({ ...p, travellers: '' }));
                }}
                className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-neutral-300 dark:border-[#303030] bg-white dark:bg-[#121212] text-sm text-neutral-950 dark:text-white tabular-nums focus:border-[#FF0000]"
              />
            </div>
            {errors.travellers && (
              <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors.travellers}</p>
            )}
          </div>

          <div>
            <label
              htmlFor="trip-budget"
              className="block text-sm font-medium text-neutral-800 dark:text-neutral-200 mb-1.5"
            >
              Total budget (₹)
            </label>
            <div className="relative">
              <IndianRupee className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="trip-budget"
                type="number"
                min={1000}
                step={500}
                value={form.budget}
                onChange={(e) => {
                  setForm((p) => ({ ...p, budget: Number(e.target.value) }));
                  if (errors.budget) setErrors((p) => ({ ...p, budget: '' }));
                }}
                className="w-full pl-9 pr-3 py-2.5 rounded-lg border border-neutral-300 dark:border-[#303030] bg-white dark:bg-[#121212] text-sm text-neutral-950 dark:text-white tabular-nums focus:border-[#FF0000]"
              />
            </div>
            {errors.budget && (
              <p className="mt-1 text-xs text-red-600 dark:text-red-400">{errors.budget}</p>
            )}
          </div>
        </div>

        {/* Low-Budget Quick Presets */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-neutral-600 dark:text-neutral-400">
              Quick low budgets:
            </span>
            {LOW_BUDGET_PRESETS.map((amount) => {
              const selected = form.budget === amount;
              return (
                <button
                  key={amount}
                  type="button"
                  onClick={() => {
                    setForm((p) => ({
                      ...p,
                      budget: amount,
                      transportation:
                        amount <= 8000 && p.transportation === 'Flight'
                          ? 'Train'
                          : p.transportation,
                    }));
                    if (errors.budget) setErrors((p) => ({ ...p, budget: '' }));
                  }}
                  className={`px-3 py-1.5 rounded-md border text-xs font-semibold tabular-nums transition-colors cursor-pointer ${
                    selected
                      ? 'bg-[#FF0000] border-[#FF0000] text-white'
                      : 'bg-neutral-50 dark:bg-[#121212] border-neutral-300 dark:border-[#2E2E2E] text-neutral-800 dark:text-neutral-200 hover:border-[#FF0000]'
                  }`}
                >
                  {formatINR(amount)}
                </button>
              );
            })}
            <button
              type="button"
              onClick={() => {
                setForm((p) => ({
                  ...p,
                  budget: 5000,
                  transportation: 'Train',
                }));
                if (errors.budget) setErrors((p) => ({ ...p, budget: '' }));
              }}
              className="px-3 py-1.5 rounded-md border border-[#FF0000]/50 bg-[#FF0000]/10 hover:bg-[#FF0000]/20 text-xs font-semibold text-[#DC0000] dark:text-[#FF4A4A] transition-colors cursor-pointer"
            >
              Ultra-Low Budget (₹5,000 + Train)
            </button>
          </div>
          {form.budget >= 1000 && form.travellers >= 1 && (() => {
            const days = calculateDaysBetween(form.startDate, form.returnDate);
            const perPersonDay = Math.round(form.budget / (form.travellers * days));
            const tier = getBudgetTier(form.budget, form.travellers, days);
            const tierLabel =
              tier === 'ultra_budget'
                ? 'Ultra-Low Budget'
                : tier === 'budget'
                  ? 'Budget Friendly'
                  : tier === 'moderate'
                    ? 'Moderate'
                    : 'Luxury';
            return (
              <p className="text-xs text-neutral-600 dark:text-neutral-400 tabular-nums">
                ~{formatINR(perPersonDay)}/person/day ·{' '}
                <span className={tier === 'ultra_budget' || tier === 'budget' ? 'font-semibold text-emerald-700 dark:text-emerald-400' : 'font-medium'}>
                  {tierLabel}
                </span>
              </p>
            );
          })()}
        </div>

        {/* Row 3: Travel Preferences */}
        <div>
          <span className="block text-sm font-medium text-neutral-800 dark:text-neutral-200 mb-2.5">
            Travel preferences
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {TRAVEL_PREFERENCES.map((pref) => {
              const selected = form.preferences.includes(pref);
              return (
                <button
                  key={pref}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => togglePreference(pref)}
                  className={`px-3.5 py-2.5 rounded-lg border text-sm font-medium text-left transition-colors cursor-pointer whitespace-nowrap truncate ${
                    selected
                      ? 'bg-[#FF0000] border-[#FF0000] text-white'
                      : 'bg-neutral-50 dark:bg-[#121212] border-neutral-300 dark:border-[#2E2E2E] text-neutral-800 dark:text-neutral-200 hover:border-[#FF0000]'
                  }`}
                >
                  {pref}
                </button>
              );
            })}
          </div>
          {errors.preferences && (
            <p className="mt-1.5 text-xs text-red-600 dark:text-red-400">{errors.preferences}</p>
          )}
        </div>

        {/* Row 4: Transportation */}
        <div>
          <span className="block text-sm font-medium text-neutral-800 dark:text-neutral-200 mb-2.5">
            Transportation
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
            {TRANSPORT_MODES.map((mode) => {
              const Icon = TRANSPORT_ICONS[mode];
              const active = form.transportation === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    setForm((p) => ({ ...p, transportation: mode }));
                    if (errors.transportation) setErrors((p) => ({ ...p, transportation: '' }));
                  }}
                  className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg border text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    active
                      ? 'bg-neutral-950 dark:bg-white border-neutral-950 dark:border-white text-white dark:text-neutral-950'
                      : 'bg-neutral-50 dark:bg-[#121212] border-neutral-300 dark:border-[#2E2E2E] text-neutral-800 dark:text-neutral-200 hover:border-[#FF0000]'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {mode}
                </button>
              );
            })}
          </div>
          {errors.transportation && (
            <p className="mt-1.5 text-xs text-red-600 dark:text-red-400">{errors.transportation}</p>
          )}
        </div>

        {serverError && (
          <div
            role="alert"
            className="p-4 rounded-lg border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 text-sm text-red-800 dark:text-red-200"
          >
            {serverError}
          </div>
        )}

        <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-t border-neutral-200 dark:border-[#282828]">
          <p className="text-xs text-neutral-600 dark:text-neutral-400">
            Retrieves live Google Maps geocoding, routes, attractions, hotels, and restaurants via MCP tools.
          </p>
          <button
            type="submit"
            disabled={isGenerating}
            className="inline-flex items-center justify-center gap-2 px-7 py-3 rounded-xl bg-gradient-to-br from-[#FF2A2A] via-[#E60000] to-[#8F0000] text-white text-sm font-semibold whitespace-nowrap shrink-0 ring-1 ring-white/25 shadow-[0_6px_18px_-4px_rgba(255,0,0,0.6)] transition-all duration-200 hover:scale-105 hover:shadow-[0_8px_22px_-3px_rgba(255,0,0,0.75)] active:scale-95 disabled:opacity-60 disabled:hover:scale-100 cursor-pointer"
          >
            {isGenerating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Generating Trip…
              </>
            ) : (
              'Generate My Trip'
            )}
          </button>
        </div>
      </form>
    </main>
  );
}
