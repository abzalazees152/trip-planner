import type { LatLng, PlaceItem, RouteInfo, TransportMode } from '../src/types/trip';
import {
  mapTransportToGoogleRoutesMode,
  parseDurationStringSeconds,
  sanitizeExternalUrl,
} from '../src/utils/tripMath';

const REQUEST_TIMEOUT_MS = 12_000;
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const OVERPASS_USER_AGENT = 'YatraSaathiAI/1.0 (https://yatrasaathi.local)';
const overpassCache = new Map<string, { expiresAt: number; data: PlaceItem[] }>();
const OVERPASS_CACHE_TTL_MS = 15 * 60 * 1000;

export class MapsApiError extends Error {
  status: number;
  quotaExceeded: boolean;
  code: string;

  constructor(message: string, status = 502, code = 'MAPS_API_ERROR', quotaExceeded = false) {
    super(message);
    this.name = 'MapsApiError';
    this.status = status;
    this.code = code;
    this.quotaExceeded = quotaExceeded;
  }
}

export function getMapsApiKey(): string {
  return (process.env.GOOGLE_MAPS_API_KEY || process.env.VITE_GOOGLE_MAPS_API_KEY || '').trim();
}

export function isMapsConfigured(): boolean {
  return getMapsApiKey().length > 0;
}

function assertMapsKey(): string {
  const key = getMapsApiKey();
  if (!key) {
    throw new MapsApiError(
      'Google Maps API key is not configured on the server.',
      503,
      'MAPS_NOT_CONFIGURED',
      false
    );
  }
  return key;
}

function checkQuotaResponse(status: number, bodyText: string): boolean {
  return (
    status === 429 ||
    bodyText.includes('RESOURCE_EXHAUSTED') ||
    bodyText.includes('OVER_QUERY_LIMIT')
  );
}

interface GeocodeResult {
  formatted_address?: string;
  place_id?: string;
  geometry?: { location?: { lat: number; lng: number } };
  name?: string;
}

const geocodeCache = new Map<string, { expiresAt: number; data: PlaceItem }>();
const GEOCODE_CACHE_TTL_MS = 30 * 60 * 1000;

function parseLatLngLiteral(query: string): LatLng | null {
  const match = query.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return { lat, lng };
}

async function geocodeWithOpenMeteo(query: string): Promise<PlaceItem> {
  const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
  url.searchParams.set('name', query);
  url.searchParams.set('count', '1');
  url.searchParams.set('language', 'en');
  url.searchParams.set('format', 'json');

  const res = await fetch(url.toString(), { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!res.ok) {
    throw new MapsApiError(`Fallback geocoding failed (${res.status}).`, res.status, 'GEOCODE_FAILED');
  }
  const data = (await res.json()) as {
    results?: Array<{
      id?: number;
      name?: string;
      latitude?: number;
      longitude?: number;
      admin1?: string;
      country?: string;
    }>;
  };
  const first = data.results?.[0];
  if (!first || typeof first.latitude !== 'number' || typeof first.longitude !== 'number') {
    throw new MapsApiError(`Could not find location "${query}".`, 404, 'ZERO_RESULTS');
  }
  const label = [first.name, first.admin1, first.country].filter(Boolean).join(', ') || query;
  return {
    id: `om-${first.id ?? `${first.latitude},${first.longitude}`}`,
    name: query,
    address: label,
    location: { lat: first.latitude, lng: first.longitude },
    category: 'destination',
    googleMapsUri: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(label)}`,
  };
}

export async function geocodeLocation(query: string): Promise<PlaceItem> {
  const clean = query.trim();
  if (!clean) {
    throw new MapsApiError('Location query cannot be empty.', 400, 'INVALID_INPUT');
  }

  const literal = parseLatLngLiteral(clean);
  if (literal) {
    return {
      id: `${literal.lat},${literal.lng}`,
      name: clean,
      address: `${literal.lat.toFixed(4)}, ${literal.lng.toFixed(4)}`,
      location: literal,
      category: 'destination',
      googleMapsUri: `https://www.google.com/maps/search/?api=1&query=${literal.lat},${literal.lng}`,
    };
  }

  const cacheKey = clean.toLowerCase();
  const hit = geocodeCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return { ...hit.data };
  }

  const storeCache = (item: PlaceItem): PlaceItem => {
    geocodeCache.set(cacheKey, { expiresAt: Date.now() + GEOCODE_CACHE_TTL_MS, data: item });
    if (geocodeCache.size > 100) {
      const oldest = geocodeCache.keys().next().value;
      if (oldest) geocodeCache.delete(oldest);
    }
    return item;
  };

  // 1) Primary: Google Geocoding API (if configured)
  const key = getMapsApiKey();
  if (key) {
    try {
      const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
      url.searchParams.set('address', clean);
      url.searchParams.set('key', key);

      const res = await fetch(url.toString(), { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      const text = await res.text();
      if (res.ok) {
        const data = JSON.parse(text) as {
          status: string;
          error_message?: string;
          results?: GeocodeResult[];
        };
        if (data.status === 'OK' && data.results && data.results.length > 0) {
          const first = data.results[0];
          const loc = first.geometry?.location;
          if (loc && typeof loc.lat === 'number' && typeof loc.lng === 'number') {
            return storeCache({
              id: first.place_id || `${loc.lat},${loc.lng}`,
              name: clean,
              address: first.formatted_address || clean,
              location: { lat: loc.lat, lng: loc.lng },
              category: 'destination',
              googleMapsUri: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                first.formatted_address || clean
              )}`,
            });
          }
        }
      }
    } catch {
      // Fall through to Google Places Text Search / Open-Meteo Geocoding
    }

    // 2) Secondary: Google Places API (New) Text Search (uses real Google Maps place_id & coordinates)
    try {
      const places = await searchPlacesText(clean, 'destination', { maxResultCount: 1 });
      if (places.length > 0) {
        return storeCache({
          ...places[0],
          name: clean,
          category: 'destination',
        });
      }
    } catch {
      // Fall through to Open-Meteo Geocoding
    }
  }

  // 3) Tertiary: Live keyless Open-Meteo Geocoding API (real geographic coordinates)
  return storeCache(await geocodeWithOpenMeteo(clean));
}

interface RawNewPlace {
  id?: string;
  displayName?: { text?: string };
  formattedAddress?: string;
  location?: { latitude?: number; longitude?: number };
  rating?: number;
  userRatingCount?: number;
  priceLevel?: string;
  googleMapsUri?: string;
  googleMapsLinks?: { directionsUri?: string };
  websiteUri?: string;
  primaryTypeDisplayName?: { text?: string };
  currentOpeningHours?: { openNow?: boolean; weekdayDescriptions?: string[] };
  regularOpeningHours?: { weekdayDescriptions?: string[] };
  editorialSummary?: { text?: string };
}

function mapRawPlace(raw: RawNewPlace, category: PlaceItem['category']): PlaceItem | null {
  const lat = raw.location?.latitude;
  const lng = raw.location?.longitude;
  if (typeof lat !== 'number' || typeof lng !== 'number') {
    return null;
  }
  const name = raw.displayName?.text || 'Unnamed Place';
  const weekdayDescriptions =
    raw.currentOpeningHours?.weekdayDescriptions ??
    raw.regularOpeningHours?.weekdayDescriptions;
  return {
    id: raw.id || `${name}-${lat}-${lng}`,
    name,
    address: raw.formattedAddress || '',
    location: { lat, lng },
    category,
    rating: typeof raw.rating === 'number' ? raw.rating : undefined,
    userRatingCount: typeof raw.userRatingCount === 'number' ? raw.userRatingCount : undefined,
    priceLevel: raw.priceLevel,
    googleMapsUri: sanitizeExternalUrl(raw.googleMapsUri),
    directionsUri: sanitizeExternalUrl(raw.googleMapsLinks?.directionsUri),
    websiteUri: sanitizeExternalUrl(raw.websiteUri),
    primaryType: raw.primaryTypeDisplayName?.text,
    openNow: raw.currentOpeningHours?.openNow,
    openingHours: Array.isArray(weekdayDescriptions) ? weekdayDescriptions.slice(0, 7) : undefined,
    summary: raw.editorialSummary?.text,
  };
}

const PLACES_FIELD_MASK = [
  'places.id',
  'places.displayName',
  'places.formattedAddress',
  'places.location',
  'places.rating',
  'places.userRatingCount',
  'places.priceLevel',
  'places.googleMapsUri',
  'places.googleMapsLinks.directionsUri',
  'places.websiteUri',
  'places.primaryTypeDisplayName',
  'places.currentOpeningHours.openNow',
  'places.regularOpeningHours.weekdayDescriptions',
  'places.editorialSummary',
].join(',');

interface OverpassElement {
  type: 'node' | 'way' | 'relation';
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string>;
}

function buildOverpassQuery(
  center: LatLng,
  category: PlaceItem['category'],
  radiusMeters: number
): string {
  const r = Math.min(20_000, Math.max(1500, Math.round(radiusMeters)));
  const lat = center.lat.toFixed(5);
  const lng = center.lng.toFixed(5);

  if (category === 'hotel') {
    return `[out:json][timeout:10];(node["tourism"~"^(hotel|hostel|guest_house|motel|resort)$"]["name"](around:${r},${lat},${lng});way["tourism"~"^(hotel|hostel|guest_house|motel|resort)$"]["name"](around:${r},${lat},${lng}););out center 30;`;
  }
  if (category === 'restaurant') {
    return `[out:json][timeout:10];(node["amenity"~"^(restaurant|cafe)$"]["name"](around:${r},${lat},${lng});way["amenity"~"^(restaurant|cafe)$"]["name"](around:${r},${lat},${lng}););out center 30;`;
  }
  return `[out:json][timeout:10];(node["tourism"~"^(attraction|museum|viewpoint|theme_park|zoo|gallery)$"]["name"](around:${r},${lat},${lng});node["historic"~"^(monument|fort|castle|memorial|palace|ruins)$"]["name"](around:${r},${lat},${lng});way["tourism"~"^(attraction|museum|viewpoint|theme_park|zoo)$"]["name"](around:${r},${lat},${lng}););out center 30;`;
}

function formatOsmPrimaryType(category: PlaceItem['category'], tags: Record<string, string>): string {
  if (category === 'hotel') {
    const t = tags.tourism || 'hotel';
    if (t === 'guest_house') return 'Guesthouse';
    if (t === 'hostel') return 'Hostel';
    if (t === 'resort') return 'Resort';
    if (t === 'motel') return 'Motel';
    return tags.stars ? `${tags.stars}-Star Hotel` : 'Hotel';
  }
  if (category === 'restaurant') {
    const cuisine = tags.cuisine
      ?.split(';')[0]
      ?.replace(/_/g, ' ')
      .trim();
    if (cuisine) {
      const cap = cuisine.charAt(0).toUpperCase() + cuisine.slice(1);
      return tags.amenity === 'cafe' ? `${cap} Cafe` : `${cap} Restaurant`;
    }
    return tags.amenity === 'cafe' ? 'Cafe' : 'Restaurant';
  }
  const rawType = tags.tourism || tags.historic || 'attraction';
  return rawType
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function extractCityFromSearchQuery(query: string): string {
  const clean = query.trim();
  const match = clean.match(/\b(?:in|near|around|at)\s+([A-Za-z][A-Za-z\s.'-]{1,40})$/i);
  if (match && match[1]) return match[1].trim();
  return clean
    .replace(/\b(?:low|budget|friendly|cheap|affordable|top|rated|best|popular|local|luxury|hotels?|hostels?|guesthouses?|lodges?|restaurants?|eateries?|street|food|tourist|attractions?|sightseeing|places?|indoor|museums?|malls?|galleries?)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreOverpassElement(tags: Record<string, string>): number {
  let score = 0;
  if (tags['addr:street'] || tags['addr:full']) score += 3;
  if (tags.website || tags['contact:website']) score += 3;
  if (tags.opening_hours) score += 2;
  if (tags.cuisine) score += 2;
  if (tags.stars) score += 2;
  if (tags.wikidata || tags.wikipedia) score += 4;
  if (tags.phone || tags['contact:phone']) score += 1;
  if (tags['name:en']) score += 1;
  return score;
}

export async function searchPlacesWithOverpass(
  center: LatLng,
  category: PlaceItem['category'],
  options?: {
    radiusMeters?: number;
    maxResultCount?: number;
    cityLabel?: string;
    preferBudget?: boolean;
  }
): Promise<PlaceItem[]> {
  if (category === 'origin' || category === 'destination') return [];
  const radius = options?.radiusMeters ?? (category === 'restaurant' ? 5000 : 8000);
  const maxCount = Math.min(12, Math.max(1, options?.maxResultCount ?? 8));
  const cacheKey = `${category}:${center.lat.toFixed(3)},${center.lng.toFixed(3)}:${Math.round(radius / 1000)}`;
  const hit = overpassCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.data.slice(0, maxCount);
  }

  const query = buildOverpassQuery(center, category, radius);
  let elements: OverpassElement[] = [];

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const body = new URLSearchParams({ data: query }).toString();
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
          'User-Agent': OVERPASS_USER_AGENT,
        },
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as { elements?: OverpassElement[] };
      if (Array.isArray(json.elements) && json.elements.length > 0) {
        elements = json.elements;
        break;
      }
    } catch {
      // Try next Overpass endpoint
    }
  }

  if (elements.length === 0) return [];

  const seenNames = new Set<string>();
  const cityLabel = options?.cityLabel?.trim() || '';
  const mapped: Array<{ place: PlaceItem; score: number }> = [];

  for (const el of elements) {
    const tags = el.tags;
    if (!tags) continue;
    const rawName = (tags['name:en'] || tags.name || '').trim();
    if (!rawName || rawName.length < 2) continue;
    const norm = rawName.toLowerCase();
    if (seenNames.has(norm)) continue;

    const lat = el.type === 'node' ? el.lat : el.center?.lat;
    const lng = el.type === 'node' ? el.lon : el.center?.lon;
    if (typeof lat !== 'number' || typeof lng !== 'number') continue;

    seenNames.add(norm);
    const addressParts = [
      tags['addr:housenumber'],
      tags['addr:street'],
      tags['addr:suburb'] || tags['addr:neighbourhood'],
      tags['addr:city'] || cityLabel,
    ].filter((p): p is string => Boolean(p && p.trim()));
    const address =
      addressParts.length > 0
        ? addressParts.join(', ')
        : cityLabel || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;

    const searchLabel = cityLabel ? `${rawName} ${cityLabel}` : rawName;
    let score = scoreOverpassElement(tags);
    if (options?.preferBudget && category === 'hotel') {
      if (tags.tourism === 'hostel' || tags.tourism === 'guest_house') score += 3;
      if (tags.stars === '1' || tags.stars === '2' || tags.stars === '3') score += 2;
    }

    const priceLevel =
      category === 'hotel' && (tags.tourism === 'hostel' || tags.tourism === 'guest_house')
        ? 'PRICE_LEVEL_INEXPENSIVE'
        : undefined;

    mapped.push({
      score,
      place: {
        id: `osm-${el.type}-${el.id}`,
        name: rawName,
        address,
        location: { lat, lng },
        category,
        priceLevel,
        primaryType: formatOsmPrimaryType(category, tags),
        openingHours: tags.opening_hours ? [tags.opening_hours] : undefined,
        websiteUri: sanitizeExternalUrl(tags.website || tags['contact:website']),
        googleMapsUri: sanitizeExternalUrl(
          `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(searchLabel)}`
        ),
        directionsUri: sanitizeExternalUrl(
          `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`
        ),
        summary: tags.description
          ? tags.description.slice(0, 140)
          : tags.cuisine
            ? `Serves ${tags.cuisine.replace(/;/g, ', ').replace(/_/g, ' ')}.`
            : undefined,
      },
    });
  }

  mapped.sort((a, b) => b.score - a.score || a.place.name.localeCompare(b.place.name));
  const results = mapped.map((m) => m.place);

  overpassCache.set(cacheKey, {
    expiresAt: Date.now() + OVERPASS_CACHE_TTL_MS,
    data: results,
  });
  if (overpassCache.size > 60) {
    const oldest = overpassCache.keys().next().value;
    if (oldest) overpassCache.delete(oldest);
  }

  return results.slice(0, maxCount);
}

export async function searchPlacesText(
  query: string,
  category: PlaceItem['category'],
  options?: {
    maxResultCount?: number;
    locationBias?: { center: LatLng; radiusMeters: number };
    priceLevels?: string[];
  }
): Promise<PlaceItem[]> {
  const maxResultCount = Math.min(12, Math.max(1, options?.maxResultCount ?? 8));
  const key = getMapsApiKey();
  let lastError: MapsApiError | null = null;

  if (key) {
    try {
      const body: Record<string, unknown> = {
        textQuery: query.trim(),
        maxResultCount,
        languageCode: 'en',
      };
      if (options?.locationBias) {
        body.locationBias = {
          circle: {
            center: {
              latitude: options.locationBias.center.lat,
              longitude: options.locationBias.center.lng,
            },
            radius: Math.min(50_000, Math.max(500, options.locationBias.radiusMeters)),
          },
        };
      }
      if (options?.priceLevels && options.priceLevels.length > 0) {
        body.priceLevels = options.priceLevels;
      }

      const res = await fetch('https://places.googleapis.com/v1/places:searchText', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': key,
          'X-Goog-FieldMask': PLACES_FIELD_MASK,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      const text = await res.text();
      if (res.ok) {
        const data = JSON.parse(text) as { places?: RawNewPlace[] };
        const mapped = (data.places ?? [])
          .map((p) => mapRawPlace(p, category))
          .filter((p): p is PlaceItem => p !== null);
        if (mapped.length > 0 || category === 'destination' || category === 'origin') {
          return mapped;
        }
      } else {
        const quota = checkQuotaResponse(res.status, text);
        let message = `Places search failed (${res.status}).`;
        try {
          const parsed = JSON.parse(text) as { error?: { message?: string } };
          if (parsed.error?.message) message = parsed.error.message;
        } catch {
          // keep fallback error message
        }
        lastError = new MapsApiError(
          message,
          res.status,
          quota ? 'RESOURCE_EXHAUSTED' : 'PLACES_ERROR',
          quota
        );
      }
    } catch (err) {
      lastError =
        err instanceof MapsApiError
          ? err
          : new MapsApiError(err instanceof Error ? err.message : 'Places search failed.');
    }
  } else {
    lastError = new MapsApiError(
      'Google Maps API key is not configured on the server.',
      503,
      'MAPS_NOT_CONFIGURED'
    );
  }

  // Live keyless fallback via OpenStreetMap Overpass for real hotels, restaurants, and attractions
  if (category !== 'destination' && category !== 'origin') {
    const cityGuess = extractCityFromSearchQuery(query);
    let center = options?.locationBias?.center ?? null;
    let cityLabel = cityGuess;

    if (!center && cityGuess.length >= 2) {
      try {
        const geo = await geocodeWithOpenMeteo(cityGuess);
        center = geo.location;
        cityLabel = geo.address || cityGuess;
      } catch {
        center = null;
      }
    }

    if (center) {
      const preferBudget = /\b(?:low|budget|cheap|affordable|hostel|guesthouse|lodge)\b/i.test(query);
      const osmPlaces = await searchPlacesWithOverpass(center, category, {
        radiusMeters: options?.locationBias?.radiusMeters ?? (category === 'restaurant' ? 5000 : 8000),
        maxResultCount,
        cityLabel,
        preferBudget,
      });
      if (osmPlaces.length > 0) {
        return osmPlaces;
      }
    }
  }

  if (lastError) throw lastError;
  return [];
}

export async function searchNearbyPlaces(
  center: LatLng,
  radiusMeters: number,
  includedTypes: string[],
  category: PlaceItem['category'],
  maxResultCount = 8
): Promise<PlaceItem[]> {
  const key = getMapsApiKey();
  let lastError: MapsApiError | null = null;

  if (key) {
    try {
      const body = {
        includedTypes,
        maxResultCount: Math.min(12, Math.max(1, maxResultCount)),
        locationRestriction: {
          circle: {
            center: {
              latitude: center.lat,
              longitude: center.lng,
            },
            radius: Math.min(50_000, Math.max(500, radiusMeters)),
          },
        },
      };

      const res = await fetch('https://places.googleapis.com/v1/places:searchNearby', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': key,
          'X-Goog-FieldMask': PLACES_FIELD_MASK,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      const text = await res.text();
      if (res.ok) {
        const data = JSON.parse(text) as { places?: RawNewPlace[] };
        const mapped = (data.places ?? [])
          .map((p) => mapRawPlace(p, category))
          .filter((p): p is PlaceItem => p !== null);
        if (mapped.length > 0 || category === 'destination' || category === 'origin') {
          return mapped;
        }
      } else {
        const quota = checkQuotaResponse(res.status, text);
        lastError = new MapsApiError(
          `Nearby search failed (${res.status}).`,
          res.status,
          quota ? 'RESOURCE_EXHAUSTED' : 'NEARBY_ERROR',
          quota
        );
      }
    } catch (err) {
      lastError =
        err instanceof MapsApiError
          ? err
          : new MapsApiError(err instanceof Error ? err.message : 'Nearby search failed.');
    }
  } else {
    lastError = new MapsApiError(
      'Google Maps API key is not configured on the server.',
      503,
      'MAPS_NOT_CONFIGURED'
    );
  }

  if (category !== 'destination' && category !== 'origin') {
    const osmPlaces = await searchPlacesWithOverpass(center, category, {
      radiusMeters,
      maxResultCount,
    });
    if (osmPlaces.length > 0) return osmPlaces;
  }

  if (lastError) throw lastError;
  return [];
}

interface RawRoutesResponse {
  routes?: Array<{
    distanceMeters?: number;
    duration?: string;
    polyline?: { encodedPolyline?: string };
    travelAdvisory?: {
      tollInfo?: {
        estimatedPrice?: Array<{ currencyCode?: string; units?: string }>;
      };
    };
    legs?: Array<{
      steps?: Array<{
        distanceMeters?: number;
        staticDuration?: string;
        navigationInstruction?: { instructions?: string };
      }>;
    }>;
  }>;
}

async function computeRouteWithOsrm(
  originPlace: PlaceItem,
  destPlace: PlaceItem,
  mode: TransportMode
): Promise<RouteInfo> {
  const url = `https://router.project-osrm.org/route/v1/driving/${originPlace.location.lng},${originPlace.location.lat};${destPlace.location.lng},${destPlace.location.lat}?overview=full&geometries=polyline&steps=true`;
  const res = await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!res.ok) {
    throw new MapsApiError(`Fallback route service failed (${res.status}).`, res.status, 'ROUTES_ERROR');
  }
  const data = (await res.json()) as {
    code?: string;
    routes?: Array<{
      distance?: number;
      duration?: number;
      geometry?: string;
      legs?: Array<{
        steps?: Array<{
          distance?: number;
          duration?: number;
          name?: string;
          maneuver?: { type?: string; modifier?: string };
        }>;
      }>;
    }>;
  };
  const route = data.routes?.[0];
  if (!route || typeof route.distance !== 'number' || typeof route.duration !== 'number') {
    throw new MapsApiError('No route found between the specified locations.', 404, 'ROUTE_NOT_FOUND');
  }

  const steps =
    route.legs?.[0]?.steps
      ?.map((s) => {
        const typeLabel = (s.maneuver?.type || 'Continue').replace(/_/g, ' ');
        const modifier = s.maneuver?.modifier ? ` ${s.maneuver.modifier}` : '';
        const road = s.name ? ` onto ${s.name}` : '';
        const instruction = `${typeLabel.charAt(0).toUpperCase() + typeLabel.slice(1)}${modifier}${road}`;
        return {
          instruction,
          distanceMeters: Math.round(s.distance ?? 0),
          durationSeconds: Math.round(s.duration ?? 0),
        };
      })
      .filter((s) => s.distanceMeters > 0)
      .slice(0, 16) ?? [];

  return {
    originLabel: originPlace.address || originPlace.name,
    destinationLabel: destPlace.address || destPlace.name,
    originCoords: originPlace.location,
    destinationCoords: destPlace.location,
    mode,
    distanceMeters: Math.round(route.distance),
    durationSeconds: Math.round(route.duration),
    encodedPolyline: route.geometry,
    steps,
    source: 'osrm',
  };
}

export async function computeRoute(
  origin: string | LatLng,
  destination: string | LatLng,
  mode: TransportMode
): Promise<RouteInfo> {
  const originPlace =
    typeof origin === 'string'
      ? await geocodeLocation(origin)
      : {
          id: 'origin',
          name: `${origin.lat.toFixed(4)}, ${origin.lng.toFixed(4)}`,
          address: `${origin.lat.toFixed(4)}, ${origin.lng.toFixed(4)}`,
          location: origin,
          category: 'origin' as const,
        };
  const destPlace =
    typeof destination === 'string'
      ? await geocodeLocation(destination)
      : {
          id: 'destination',
          name: `${destination.lat.toFixed(4)}, ${destination.lng.toFixed(4)}`,
          address: `${destination.lat.toFixed(4)}, ${destination.lng.toFixed(4)}`,
          location: destination,
          category: 'destination' as const,
        };

  const key = getMapsApiKey();
  if (key) {
    try {
      const travelMode = mapTransportToGoogleRoutesMode(mode);
      const effectiveMode = travelMode === 'TRANSIT' ? 'DRIVE' : travelMode;

      const body: Record<string, unknown> = {
        origin: {
          location: {
            latLng: {
              latitude: originPlace.location.lat,
              longitude: originPlace.location.lng,
            },
          },
        },
        destination: {
          location: {
            latLng: {
              latitude: destPlace.location.lat,
              longitude: destPlace.location.lng,
            },
          },
        },
        travelMode: effectiveMode,
        computeAlternativeRoutes: false,
        languageCode: 'en-US',
        units: 'METRIC',
      };

      if (effectiveMode === 'DRIVE') {
        body.routingPreference = 'TRAFFIC_UNAWARE';
      }

      const res = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Goog-Api-Key': key,
          'X-Goog-FieldMask': [
            'routes.distanceMeters',
            'routes.duration',
            'routes.polyline.encodedPolyline',
            'routes.legs.steps.distanceMeters',
            'routes.legs.steps.staticDuration',
            'routes.legs.steps.navigationInstruction',
          ].join(','),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });

      const text = await res.text();
      if (res.ok) {
        const data = JSON.parse(text) as RawRoutesResponse;
        const route = data.routes?.[0];
        if (route) {
          const steps =
            route.legs?.[0]?.steps
              ?.map((s) => ({
                instruction: s.navigationInstruction?.instructions || '',
                distanceMeters: s.distanceMeters ?? 0,
                durationSeconds: parseDurationStringSeconds(s.staticDuration),
              }))
              .filter((s) => s.instruction.length > 0)
              .slice(0, 16) ?? [];

          return {
            originLabel: originPlace.address || originPlace.name,
            destinationLabel: destPlace.address || destPlace.name,
            originCoords: originPlace.location,
            destinationCoords: destPlace.location,
            mode,
            distanceMeters: route.distanceMeters ?? 0,
            durationSeconds: parseDurationStringSeconds(route.duration),
            encodedPolyline: route.polyline?.encodedPolyline,
            steps,
            source: 'google_routes_api',
          };
        }
      }
    } catch {
      // Fall through to live OSRM routing API when Google Routes API billing/permission is unavailable
    }
  }

  return computeRouteWithOsrm(originPlace, destPlace, mode);
}

export interface DestinationExploreResult {
  destination: PlaceItem;
  hotels: PlaceItem[];
  restaurants: PlaceItem[];
  attractions: PlaceItem[];
  cached: boolean;
}

const exploreCache = new Map<
  string,
  { expiresAt: number; data: Omit<DestinationExploreResult, 'cached'> }
>();
const EXPLORE_CACHE_TTL_MS = 10 * 60 * 1000;

export async function exploreDestination(query: string): Promise<DestinationExploreResult> {
  const clean = query.trim();
  if (!clean) {
    throw new MapsApiError('Destination query cannot be empty.', 400, 'INVALID_INPUT');
  }
  const cacheKey = clean.toLowerCase();
  const hit = exploreCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return { ...hit.data, cached: true };
  }

  const destination = await geocodeLocation(clean);
  const locationBias = { center: destination.location, radiusMeters: 15_000 };

  const [hotels, restaurants, attractions] = await Promise.all([
    searchPlacesText(`hotels in ${clean}`, 'hotel', { locationBias, maxResultCount: 10 }).catch(
      () => [] as PlaceItem[]
    ),
    searchPlacesText(`best restaurants in ${clean}`, 'restaurant', {
      locationBias,
      maxResultCount: 10,
    }).catch(() => [] as PlaceItem[]),
    searchPlacesText(`top tourist attractions in ${clean}`, 'attraction', {
      locationBias,
      maxResultCount: 10,
    }).catch(() => [] as PlaceItem[]),
  ]);

  const data = { destination, hotels, restaurants, attractions };
  if (hotels.length > 0 || restaurants.length > 0 || attractions.length > 0) {
    exploreCache.set(cacheKey, { expiresAt: Date.now() + EXPLORE_CACHE_TTL_MS, data });
    if (exploreCache.size > 40) {
      const oldestKey = exploreCache.keys().next().value;
      if (oldestKey) exploreCache.delete(oldestKey);
    }
  }

  return { ...data, cached: false };
}
