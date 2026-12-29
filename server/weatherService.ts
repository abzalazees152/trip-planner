import { geocodeLocation, MapsApiError, searchNearbyPlaces, searchPlacesText } from './googleMapsService';
import { checkRainProbability, classifyRainDay } from '../src/utils/weatherAnalysis';
import type {
  DailyWeatherForecast,
  LatLng,
  PlaceItem,
  WeatherConditionKind,
  WeatherData,
} from '../src/types/trip';

const WEATHER_TIMEOUT_MS = 10_000;
const WEATHER_CACHE_TTL_MS = 15 * 60 * 1000;

export class WeatherServiceError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 502, code = 'WEATHER_API_ERROR') {
    super(message);
    this.name = 'WeatherServiceError';
    this.status = status;
    this.code = code;
  }
}

const weatherCache = new Map<string, { expiresAt: number; data: WeatherData }>();
const indoorCache = new Map<string, { expiresAt: number; data: PlaceItem[] }>();

function formatShortDayLabel(isoDate: string): string {
  const dt = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(dt.getTime())) return isoDate;
  return dt.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

function mapWmoCode(code: number): { condition: string; kind: WeatherConditionKind } {
  if (code === 0) return { condition: 'Clear sky', kind: 'sunny' };
  if (code === 1) return { condition: 'Mainly clear', kind: 'sunny' };
  if (code === 2) return { condition: 'Partly cloudy', kind: 'partly_cloudy' };
  if (code === 3) return { condition: 'Overcast', kind: 'cloudy' };
  if (code === 45 || code === 48) return { condition: 'Foggy', kind: 'fog' };
  if (code === 51 || code === 53 || code === 55) return { condition: 'Drizzle', kind: 'rain' };
  if (code === 56 || code === 57) return { condition: 'Freezing drizzle', kind: 'rain' };
  if (code === 61 || code === 63) return { condition: 'Rain', kind: 'rain' };
  if (code === 65) return { condition: 'Heavy rain', kind: 'heavy_rain' };
  if (code === 66 || code === 67) return { condition: 'Freezing rain', kind: 'heavy_rain' };
  if (code >= 71 && code <= 77) return { condition: 'Snowfall', kind: 'snow' };
  if (code === 80 || code === 81) return { condition: 'Rain showers', kind: 'rain' };
  if (code === 82) return { condition: 'Heavy rain showers', kind: 'heavy_rain' };
  if (code === 85 || code === 86) return { condition: 'Snow showers', kind: 'snow' };
  if (code === 95 || code === 96 || code === 99) return { condition: 'Thunderstorm', kind: 'thunderstorm' };
  return { condition: 'Variable clouds', kind: 'partly_cloudy' };
}

function mapOwmId(id: number, desc?: string): { condition: string; kind: WeatherConditionKind } {
  const clean = desc ? desc.charAt(0).toUpperCase() + desc.slice(1) : 'Clear';
  if (id >= 200 && id < 300) return { condition: clean, kind: 'thunderstorm' };
  if (id >= 300 && id < 400) return { condition: clean, kind: 'rain' };
  if (id >= 500 && id < 502) return { condition: clean, kind: 'rain' };
  if (id >= 502 && id < 600) return { condition: clean, kind: 'heavy_rain' };
  if (id >= 600 && id < 700) return { condition: clean, kind: 'snow' };
  if (id >= 700 && id < 800) return { condition: clean, kind: 'fog' };
  if (id === 800) return { condition: clean, kind: 'sunny' };
  if (id === 801 || id === 802) return { condition: clean, kind: 'partly_cloudy' };
  return { condition: clean, kind: 'cloudy' };
}

function selectTravelForecasts(
  allDaily: DailyWeatherForecast[],
  startDate?: string,
  returnDate?: string
): { travelDateForecasts: DailyWeatherForecast[]; outsideForecastWindow: boolean } {
  if (!startDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
    return {
      travelDateForecasts: allDaily.slice(0, 5),
      outsideForecastWindow: false,
    };
  }
  const endDate =
    returnDate && /^\d{4}-\d{2}-\d{2}$/.test(returnDate) && returnDate >= startDate
      ? returnDate
      : startDate;

  const matched = allDaily.filter((d) => d.date >= startDate && d.date <= endDate);
  if (matched.length > 0) {
    return {
      travelDateForecasts: matched,
      outsideForecastWindow: endDate > allDaily[allDaily.length - 1].date,
    };
  }
  return {
    travelDateForecasts: allDaily.slice(0, 5),
    outsideForecastWindow: true,
  };
}

async function fetchFromOpenWeatherMap(
  destinationName: string,
  location: LatLng,
  apiKey: string,
  startDate?: string,
  returnDate?: string
): Promise<WeatherData> {
  const currentUrl = `https://api.openweathermap.org/data/2.5/weather?lat=${location.lat}&lon=${location.lng}&units=metric&appid=${encodeURIComponent(
    apiKey
  )}`;
  const forecastUrl = `https://api.openweathermap.org/data/2.5/forecast?lat=${location.lat}&lon=${location.lng}&units=metric&appid=${encodeURIComponent(
    apiKey
  )}`;

  const [curRes, fcRes] = await Promise.all([
    fetch(currentUrl, { signal: AbortSignal.timeout(WEATHER_TIMEOUT_MS) }),
    fetch(forecastUrl, { signal: AbortSignal.timeout(WEATHER_TIMEOUT_MS) }),
  ]);

  if (!curRes.ok || !fcRes.ok) {
    throw new WeatherServiceError(
      `OpenWeatherMap API failed (${curRes.status}/${fcRes.status}).`,
      curRes.status === 401 ? 401 : 502,
      'OWM_FAILED'
    );
  }

  const cur = (await curRes.json()) as {
    main?: { temp?: number; feels_like?: number; humidity?: number };
    wind?: { speed?: number };
    weather?: Array<{ id?: number; description?: string }>;
  };
  const fc = (await fcRes.json()) as {
    list?: Array<{
      dt_txt?: string;
      main?: { temp_min?: number; temp_max?: number; humidity?: number };
      wind?: { speed?: number };
      pop?: number;
      rain?: { '3h'?: number };
      weather?: Array<{ id?: number; description?: string }>;
    }>;
  };

  const buckets = new Map<
    string,
    {
      tempsMin: number[];
      tempsMax: number[];
      hums: number[];
      winds: number[];
      pops: number[];
      rainMm: number;
      weatherIds: Array<{ id: number; desc?: string }>;
    }
  >();

  for (const item of fc.list ?? []) {
    const date = (item.dt_txt || '').slice(0, 10);
    if (!date) continue;
    const b =
      buckets.get(date) ?? {
        tempsMin: [],
        tempsMax: [],
        hums: [],
        winds: [],
        pops: [],
        rainMm: 0,
        weatherIds: [],
      };
    if (typeof item.main?.temp_min === 'number') b.tempsMin.push(item.main.temp_min);
    if (typeof item.main?.temp_max === 'number') b.tempsMax.push(item.main.temp_max);
    if (typeof item.main?.humidity === 'number') b.hums.push(item.main.humidity);
    if (typeof item.wind?.speed === 'number') b.winds.push(item.wind.speed * 3.6);
    if (typeof item.pop === 'number') b.pops.push(Math.round(item.pop * 100));
    if (typeof item.rain?.['3h'] === 'number') b.rainMm += item.rain['3h'];
    const w0 = item.weather?.[0];
    if (typeof w0?.id === 'number') b.weatherIds.push({ id: w0.id, desc: w0.description });
    buckets.set(date, b);
  }

  const allDaily: DailyWeatherForecast[] = Array.from(buckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, b]) => {
      const worst = b.weatherIds.reduce<{ id: number; desc?: string }>(
        (acc, w) => (w.id >= 200 && w.id < 700 && (acc.id >= 700 || w.id < acc.id) ? w : acc),
        b.weatherIds[0] ?? { id: 800, desc: 'clear sky' }
      );
      const mapped = mapOwmId(worst.id, worst.desc);
      const rainProbability = b.pops.length > 0 ? Math.max(...b.pops) : 0;
      const precipitationMm = Math.round(b.rainMm * 10) / 10;
      const flags = classifyRainDay(rainProbability, precipitationMm, mapped.kind);
      return {
        date,
        dayLabel: formatShortDayLabel(date),
        tempMinC: b.tempsMin.length > 0 ? Math.round(Math.min(...b.tempsMin)) : 0,
        tempMaxC: b.tempsMax.length > 0 ? Math.round(Math.max(...b.tempsMax)) : 0,
        rainProbability,
        precipitationMm,
        humidity: b.hums.length > 0 ? Math.round(b.hums.reduce((s, v) => s + v, 0) / b.hums.length) : 0,
        windSpeedKmh: b.winds.length > 0 ? Math.round(Math.max(...b.winds)) : 0,
        condition: mapped.condition,
        conditionKind: mapped.kind,
        weatherCode: worst.id,
        ...flags,
      };
    });

  const forecast5Day = allDaily.slice(0, 5);
  const { travelDateForecasts, outsideForecastWindow } = selectTravelForecasts(
    allDaily,
    startDate,
    returnDate
  );

  const curW = cur.weather?.[0];
  const curMapped = mapOwmId(curW?.id ?? 800, curW?.description);
  const currentRainProb = forecast5Day[0]?.rainProbability ?? 0;

  return {
    destination: destinationName,
    location,
    source: 'openweathermap',
    fetchedAt: new Date().toISOString(),
    current: {
      temperatureC: Math.round(cur.main?.temp ?? 0),
      feelsLikeC: typeof cur.main?.feels_like === 'number' ? Math.round(cur.main.feels_like) : undefined,
      humidity: Math.round(cur.main?.humidity ?? 0),
      windSpeedKmh: Math.round((cur.wind?.speed ?? 0) * 3.6),
      rainProbability: currentRainProb,
      condition: curMapped.condition,
      conditionKind: curMapped.kind,
      weatherCode: curW?.id,
      observedAt: new Date().toISOString(),
    },
    forecast5Day,
    travelDateForecasts,
    outsideForecastWindow,
    rainAlert: checkRainProbability(destinationName, travelDateForecasts),
  };
}

async function fetchFromOpenMeteo(
  destinationName: string,
  location: LatLng,
  startDate?: string,
  returnDate?: string
): Promise<WeatherData> {
  const params = new URLSearchParams({
    latitude: String(location.lat),
    longitude: String(location.lng),
    current: 'temperature_2m,relative_humidity_2m,apparent_temperature,precipitation,weather_code,wind_speed_10m',
    daily:
      'weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max,wind_speed_10m_max,relative_humidity_2m_mean',
    timezone: 'auto',
    forecast_days: '16',
  });

  const res = await fetch(`https://api.open-meteo.com/v1/forecast?${params.toString()}`, {
    signal: AbortSignal.timeout(WEATHER_TIMEOUT_MS),
  });
  if (!res.ok) {
    throw new WeatherServiceError(`Live weather API returned ${res.status}.`, res.status, 'OPEN_METEO_FAILED');
  }

  const data = (await res.json()) as {
    current?: {
      time?: string;
      temperature_2m?: number;
      apparent_temperature?: number;
      relative_humidity_2m?: number;
      wind_speed_10m?: number;
      weather_code?: number;
      precipitation?: number;
    };
    daily?: {
      time?: string[];
      weather_code?: number[];
      temperature_2m_max?: number[];
      temperature_2m_min?: number[];
      precipitation_sum?: number[];
      precipitation_probability_max?: number[];
      wind_speed_10m_max?: number[];
      relative_humidity_2m_mean?: number[];
    };
  };

  const dailyTimes = data.daily?.time ?? [];
  const allDaily: DailyWeatherForecast[] = dailyTimes.map((date, idx) => {
    const code = data.daily?.weather_code?.[idx] ?? 0;
    const mapped = mapWmoCode(code);
    const rainProbability = Math.round(data.daily?.precipitation_probability_max?.[idx] ?? 0);
    const precipitationMm = Math.round((data.daily?.precipitation_sum?.[idx] ?? 0) * 10) / 10;
    const flags = classifyRainDay(rainProbability, precipitationMm, mapped.kind);
    return {
      date,
      dayLabel: formatShortDayLabel(date),
      tempMinC: Math.round(data.daily?.temperature_2m_min?.[idx] ?? 0),
      tempMaxC: Math.round(data.daily?.temperature_2m_max?.[idx] ?? 0),
      rainProbability,
      precipitationMm,
      humidity: Math.round(data.daily?.relative_humidity_2m_mean?.[idx] ?? 0),
      windSpeedKmh: Math.round(data.daily?.wind_speed_10m_max?.[idx] ?? 0),
      condition: mapped.condition,
      conditionKind: mapped.kind,
      weatherCode: code,
      ...flags,
    };
  });

  const forecast5Day = allDaily.slice(0, 5);
  const { travelDateForecasts, outsideForecastWindow } = selectTravelForecasts(
    allDaily,
    startDate,
    returnDate
  );

  const curCode = data.current?.weather_code ?? 0;
  const curMapped = mapWmoCode(curCode);
  const todayRainProb = forecast5Day[0]?.rainProbability ?? 0;

  return {
    destination: destinationName,
    location,
    source: 'open_meteo',
    fetchedAt: new Date().toISOString(),
    current: {
      temperatureC: Math.round(data.current?.temperature_2m ?? 0),
      feelsLikeC:
        typeof data.current?.apparent_temperature === 'number'
          ? Math.round(data.current.apparent_temperature)
          : undefined,
      humidity: Math.round(data.current?.relative_humidity_2m ?? 0),
      windSpeedKmh: Math.round(data.current?.wind_speed_10m ?? 0),
      rainProbability: todayRainProb,
      condition: curMapped.condition,
      conditionKind: curMapped.kind,
      weatherCode: curCode,
      observedAt: data.current?.time ?? new Date().toISOString(),
    },
    forecast5Day,
    travelDateForecasts,
    outsideForecastWindow,
    rainAlert: checkRainProbability(destinationName, travelDateForecasts),
  };
}

export async function getWeatherForecast(options: {
  destination: string;
  location?: LatLng;
  startDate?: string;
  returnDate?: string;
}): Promise<WeatherData> {
  const cleanDest = options.destination.trim();
  if (!cleanDest) {
    throw new WeatherServiceError('Destination is required to check weather.', 400, 'INVALID_INPUT');
  }

  let loc = options.location;
  if (
    !loc ||
    !Number.isFinite(loc.lat) ||
    !Number.isFinite(loc.lng) ||
    (loc.lat === 0 && loc.lng === 0)
  ) {
    const geo = await geocodeLocation(cleanDest);
    loc = geo.location;
  }

  const cacheKey = `${loc.lat.toFixed(2)},${loc.lng.toFixed(2)}:${options.startDate || ''}:${options.returnDate || ''}`;
  const hit = weatherCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.data;
  }

  const owmKey = (process.env.OPENWEATHERMAP_API_KEY || '').trim();
  let result: WeatherData | null = null;

  if (owmKey) {
    try {
      result = await fetchFromOpenWeatherMap(cleanDest, loc, owmKey, options.startDate, options.returnDate);
    } catch {
      // Gracefully fall back to live Open-Meteo if OpenWeatherMap key is invalid or rate-limited
      result = null;
    }
  }

  if (!result) {
    result = await fetchFromOpenMeteo(cleanDest, loc, options.startDate, options.returnDate);
  }

  weatherCache.set(cacheKey, { expiresAt: Date.now() + WEATHER_CACHE_TTL_MS, data: result });
  if (weatherCache.size > 50) {
    const oldest = weatherCache.keys().next().value;
    if (oldest) weatherCache.delete(oldest);
  }
  return result;
}

export async function findIndoorPlaces(
  destination: string,
  center?: LatLng
): Promise<PlaceItem[]> {
  const clean = destination.trim();
  if (!clean) return [];

  const cacheKey = clean.toLowerCase();
  const hit = indoorCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.data;
  }

  let biasCenter = center;
  if (
    !biasCenter ||
    !Number.isFinite(biasCenter.lat) ||
    !Number.isFinite(biasCenter.lng) ||
    (biasCenter.lat === 0 && biasCenter.lng === 0)
  ) {
    try {
      const geo = await geocodeLocation(clean);
      biasCenter = geo.location;
    } catch {
      biasCenter = undefined;
    }
  }

  const locationBias = biasCenter ? { center: biasCenter, radiusMeters: 18_000 } : undefined;

  let combined: PlaceItem[] = [];
  let sawQuota = false;

  if (biasCenter) {
    try {
      combined = await searchNearbyPlaces(
        biasCenter,
        18_000,
        ['museum', 'art_gallery', 'shopping_mall', 'aquarium', 'movie_theater', 'bowling_alley'],
        'attraction',
        12
      );
    } catch (err) {
      if (err instanceof MapsApiError && err.quotaExceeded) {
        sawQuota = true;
      }
      combined = [];
    }
  }

  if (combined.length < 3) {
    try {
      const textPlaces = await searchPlacesText(
        `museums malls art galleries in ${clean}`,
        'attraction',
        {
          locationBias,
          maxResultCount: 10,
        }
      );
      combined = [...combined, ...textPlaces];
    } catch (err) {
      if (err instanceof MapsApiError && err.quotaExceeded) {
        sawQuota = true;
      }
    }
  }

  const seen = new Set<string>();
  const deduped: PlaceItem[] = [];
  for (const place of combined) {
    if (!seen.has(place.id) && !seen.has(place.name.toLowerCase())) {
      seen.add(place.id);
      seen.add(place.name.toLowerCase());
      deduped.push(place);
    }
  }

  if (deduped.length > 0) {
    indoorCache.set(cacheKey, { expiresAt: Date.now() + WEATHER_CACHE_TTL_MS, data: deduped });
    if (indoorCache.size > 40) {
      const oldest = indoorCache.keys().next().value;
      if (oldest) indoorCache.delete(oldest);
    }
  } else if (sawQuota) {
    throw new MapsApiError(
      'Google Places daily search quota reached. Please add your own API key or try again tomorrow.',
      429,
      'RESOURCE_EXHAUSTED',
      true
    );
  }
  return deduped;
}
