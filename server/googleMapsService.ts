import type { LatLng, PlaceItem, RouteInfo, TransportMode } from '../src/types/trip';
import {
  mapTransportToGoogleRoutesMode,
  parseDurationStringSeconds,
  sanitizeExternalUrl,
} from '../src/utils/tripMath';
import {
  filterAndMapNominatimPlaces,
  hasForeignCountryHint,
  pickBestNominatimResult,
  pickBestOpenMeteoResult,
  type NominatimGeoResult,
  type NominatimPoiResult,
  type OpenMeteoGeoResult,
} from './placeFilters';

const REQUEST_TIMEOUT_MS = 12_000;
const NOMINATIM_ENDPOINT = 'https://nominatim.openstreetmap.org/search';
const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const OVERPASS_USER_AGENT = 'YatraSaathiAI/1.0 (https://yatrasaathi.local)';
const overpassCache = new Map<string, { expiresAt: number; data: PlaceItem[] }>();
const nominatimPoiCache = new Map<string, { expiresAt: number; data: PlaceItem[] }>();
const OVERPASS_CACHE_TTL_MS = 15 * 60 * 1000;
const NOMINATIM_CACHE_TTL_MS = 15 * 60 * 1000;
const NOMINATIM_MIN_GAP_MS = 350;
let nominatimQueue: Promise<unknown> = Promise.resolve();
let lastNominatimCallAt = 0;
const QUOTA_COOLDOWN_MS = 5 * 60 * 1000;
const OSM_COOLDOWN_MS = 2 * 60 * 1000;
let placesQuotaCooldownUntil = 0;
let nominatimCooldownUntil = 0;
let overpassCooldownUntil = 0;

function runNominatimQueued<T>(fn: () => Promise<T>): Promise<T> {
  const run = async () => {
    const waitMs = Math.max(0, NOMINATIM_MIN_GAP_MS - (Date.now() - lastNominatimCallAt));
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    lastNominatimCallAt = Date.now();
    return fn();
  };
  const next = nominatimQueue.then(run, run);
  nominatimQueue = next.catch(() => {});
  return next;
}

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

const geocodeCache = new Map<string, { expiresAt: number; data: PlaceItem; suggestedRadiusMeters?: number }>();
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

async function geocodeWithWikipedia(
  query: string
): Promise<{ place: PlaceItem; suggestedRadiusMeters: number } | null> {
  const url = new URL('https://en.wikipedia.org/w/api.php');
  url.searchParams.set('action', 'query');
  url.searchParams.set('prop', 'coordinates|description');
  url.searchParams.set('titles', query);
  url.searchParams.set('redirects', '1');
  url.searchParams.set('format', 'json');

  const res = await fetch(url.toString(), {
    headers: { 'User-Agent': OVERPASS_USER_AGENT },
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    query?: {
      pages?: Record<
        string,
        {
          pageid?: number;
          title?: string;
          description?: string;
          coordinates?: Array<{ lat?: number; lon?: number }>;
        }
      >;
    };
  };
  const pages = Object.values(data.query?.pages ?? {});
  const page = pages.find(
    (p) => typeof p.coordinates?.[0]?.lat === 'number' && typeof p.coordinates?.[0]?.lon === 'number'
  );
  if (!page) return null;
  const lat = page.coordinates![0].lat!;
  const lng = page.coordinates![0].lon!;
  const desc = (page.description || '').trim();
  const isState = /\bstate\b/i.test(desc);
  const label = desc ? `${page.title || query} — ${desc}` : page.title || query;

  // Reject clearly non-Indian matches when the user didn't specify a foreign country
  if (!hasForeignCountryHint(query) && desc && !/\bindia\b|\bindian\b|\b(?:andhra|telangana|karnataka|kerala|tamil|goa|maharashtra|delhi|rajasthan|gujarat|bengal|uttar|madhya|punjab|haryana|bihar|odisha|assam|sikkim|himachal|uttarakhand|ladakh|jammu|kashmir|puducherry|pondicherry|chandigarh|meghalaya|tripura|manipur|nagaland|mizoram|arunachal|jharkhand|chhattisgarh)\b/i.test(desc)) {
    return null;
  }

  return {
    suggestedRadiusMeters: isState ? 30_000 : 15_000,
    place: {
      id: `wiki-geo-${page.pageid ?? `${lat},${lng}`}`,
      name: query,
      address: label,
      location: { lat, lng },
      category: 'destination',
      googleMapsUri: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        `${page.title || query}${!hasForeignCountryHint(query) ? ', India' : ''}`
      )}`,
    },
  };
}

async function geocodeWithNominatim(query: string): Promise<{ place: PlaceItem; suggestedRadiusMeters: number }> {
  if (Date.now() < nominatimCooldownUntil) {
    throw new MapsApiError('Nominatim temporarily rate-limited.', 429, 'NOMINATIM_COOLDOWN');
  }
  const url = new URL(NOMINATIM_ENDPOINT);
  url.searchParams.set('format', 'json');
  url.searchParams.set('q', query);
  url.searchParams.set('limit', '5');
  url.searchParams.set('addressdetails', '1');
  url.searchParams.set('accept-language', 'en');
  if (!hasForeignCountryHint(query)) {
    url.searchParams.set('countrycodes', 'in');
  }

  const res = await runNominatimQueued(() =>
    fetch(url.toString(), {
      headers: { 'User-Agent': OVERPASS_USER_AGENT },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  );
  if (!res.ok) {
    if (res.status === 429 || res.status === 629 || res.status === 503 || res.status === 403) {
      nominatimCooldownUntil = Date.now() + OSM_COOLDOWN_MS;
    }
    throw new MapsApiError(`Nominatim geocoding failed (${res.status}).`, res.status, 'GEOCODE_FAILED');
  }
  const rows = (await res.json()) as NominatimGeoResult[];
  const best = pickBestNominatimResult(Array.isArray(rows) ? rows : [], query);
  if (!best) {
    throw new MapsApiError(`Could not find location "${query}".`, 404, 'ZERO_RESULTS');
  }
  const lat = Number(best.lat);
  const lng = Number(best.lon);
  const label = best.display_name || query;
  const addrType = (best.addresstype || best.type || '').toLowerCase();
  const suggestedRadiusMeters = addrType === 'state' || addrType === 'province' ? 35_000 : 15_000;
  return {
    suggestedRadiusMeters,
    place: {
      id: `nom-${best.place_id ?? best.osm_id ?? `${lat},${lng}`}`,
      name: query,
      address: label,
      location: { lat, lng },
      category: 'destination',
      googleMapsUri: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(label)}`,
    },
  };
}

async function geocodeWithOpenMeteo(query: string): Promise<PlaceItem> {
  const url = new URL('https://geocoding-api.open-meteo.com/v1/search');
  url.searchParams.set('name', query);
  url.searchParams.set('count', '10');
  url.searchParams.set('language', 'en');
  url.searchParams.set('format', 'json');

  const res = await fetch(url.toString(), { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  if (!res.ok) {
    throw new MapsApiError(`Fallback geocoding failed (${res.status}).`, res.status, 'GEOCODE_FAILED');
  }
  const data = (await res.json()) as { results?: OpenMeteoGeoResult[] };
  const best = pickBestOpenMeteoResult(Array.isArray(data.results) ? data.results : [], query);
  if (!best || typeof best.latitude !== 'number' || typeof best.longitude !== 'number') {
    throw new MapsApiError(`Could not find location "${query}".`, 404, 'ZERO_RESULTS');
  }
  const label = [best.name, best.admin1, best.country].filter(Boolean).join(', ') || query;
  return {
    id: `om-${best.id ?? `${best.latitude},${best.longitude}`}`,
    name: query,
    address: label,
    location: { lat: best.latitude, lng: best.longitude },
    category: 'destination',
    googleMapsUri: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(label)}`,
  };
}

async function geocodeLocationWithMeta(query: string): Promise<{ place: PlaceItem; suggestedRadiusMeters: number }> {
  const clean = query.trim();
  if (!clean) {
    throw new MapsApiError('Location query cannot be empty.', 400, 'INVALID_INPUT');
  }

  const literal = parseLatLngLiteral(clean);
  if (literal) {
    return {
      suggestedRadiusMeters: 15_000,
      place: {
        id: `${literal.lat},${literal.lng}`,
        name: clean,
        address: `${literal.lat.toFixed(4)}, ${literal.lng.toFixed(4)}`,
        location: literal,
        category: 'destination',
        googleMapsUri: `https://www.google.com/maps/search/?api=1&query=${literal.lat},${literal.lng}`,
      },
    };
  }

  const cacheKey = clean.toLowerCase();
  const hit = geocodeCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return { place: { ...hit.data }, suggestedRadiusMeters: hit.suggestedRadiusMeters ?? 15_000 };
  }

  const storeCache = (item: PlaceItem, suggestedRadiusMeters = 15_000) => {
    geocodeCache.set(cacheKey, {
      expiresAt: Date.now() + GEOCODE_CACHE_TTL_MS,
      data: item,
      suggestedRadiusMeters,
    });
    if (geocodeCache.size > 100) {
      const oldest = geocodeCache.keys().next().value;
      if (oldest) geocodeCache.delete(oldest);
    }
    return { place: item, suggestedRadiusMeters };
  };

  const preferIndia = !hasForeignCountryHint(clean);

  // 1) Primary: Google Geocoding API (if configured)
  const key = getMapsApiKey();
  if (key) {
    try {
      const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
      url.searchParams.set('address', clean);
      if (preferIndia) url.searchParams.set('region', 'in');
      url.searchParams.set('key', key);

      const res = await fetch(url.toString(), { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      const text = await res.text();
      if (res.ok) {
        const data = JSON.parse(text) as {
          status: string;
          error_message?: string;
          results?: Array<GeocodeResult & { types?: string[] }>;
        };
        if (data.status === 'OK' && data.results && data.results.length > 0) {
          const first = data.results[0];
          const loc = first.geometry?.location;
          if (loc && typeof loc.lat === 'number' && typeof loc.lng === 'number') {
            const isState = Boolean(first.types?.includes('administrative_area_level_1'));
            return storeCache(
              {
                id: first.place_id || `${loc.lat},${loc.lng}`,
                name: clean,
                address: first.formatted_address || clean,
                location: { lat: loc.lat, lng: loc.lng },
                category: 'destination',
                googleMapsUri: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
                  first.formatted_address || clean
                )}`,
              },
              isState ? 35_000 : 15_000
            );
          }
        }
      }
    } catch {
      // Fall through to Google Places Text Search / Nominatim / Open-Meteo
    }

    // 2) Secondary: Google Places API (New) Text Search (uses real Google Maps place_id & coordinates)
    try {
      const places = await searchPlacesText(clean, 'destination', { maxResultCount: 1 });
      if (places.length > 0) {
        return storeCache(
          {
            ...places[0],
            name: clean,
            category: 'destination',
          },
          15_000
        );
      }
    } catch {
      // Fall through to Nominatim / Open-Meteo Geocoding
    }
  }

  // 3) Tertiary: Nominatim (India-aware) -> Wikipedia Coordinates (exact for Goa, Kochi, Pondicherry, etc.)
  try {
    const nom = await geocodeWithNominatim(clean);
    return storeCache(nom.place, nom.suggestedRadiusMeters);
  } catch {
    // Fall through to Wikipedia Coordinates
  }

  try {
    const wiki = await geocodeWithWikipedia(clean);
    if (wiki) return storeCache(wiki.place, wiki.suggestedRadiusMeters);
  } catch {
    // Fall through to Open-Meteo Geocoding
  }

  // 4) Quaternary: Scored Open-Meteo Geocoding API (prefers India & population)
  const om = await geocodeWithOpenMeteo(clean);
  return storeCache(om, 15_000);
}

export async function geocodeLocation(query: string): Promise<PlaceItem> {
  const { place } = await geocodeLocationWithMeta(query);
  return place;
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

  if (Date.now() < overpassCooldownUntil) return [];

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
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) {
        if (res.status === 429 || res.status === 504 || res.status === 503) {
          overpassCooldownUntil = Date.now() + OSM_COOLDOWN_MS;
        }
        continue;
      }
      const json = (await res.json()) as { elements?: OverpassElement[] };
      if (Array.isArray(json.elements) && json.elements.length > 0) {
        elements = json.elements;
        break;
      }
    } catch {
      overpassCooldownUntil = Date.now() + OSM_COOLDOWN_MS;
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

async function fetchNominatimPoiQuery(q: string, viewbox: string, limit = 15): Promise<NominatimPoiResult[]> {
  if (Date.now() < nominatimCooldownUntil) {
    throw new MapsApiError('Nominatim temporarily rate-limited.', 429, 'NOMINATIM_COOLDOWN');
  }
  const params = new URLSearchParams({
    format: 'jsonv2',
    limit: String(limit),
    bounded: '1',
    'accept-language': 'en',
    addressdetails: '1',
    viewbox,
    q,
  });
  const res = await runNominatimQueued(() =>
    fetch(`${NOMINATIM_ENDPOINT}?${params.toString()}`, {
      headers: { 'User-Agent': OVERPASS_USER_AGENT },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
  );
  if (!res.ok) {
    if (res.status === 429 || res.status === 629 || res.status === 503 || res.status === 403) {
      nominatimCooldownUntil = Date.now() + OSM_COOLDOWN_MS;
    }
    throw new MapsApiError(`Nominatim place search failed (${res.status}).`, res.status, 'NOMINATIM_ERROR');
  }
  const rows = (await res.json()) as NominatimPoiResult[];
  return Array.isArray(rows) ? rows : [];
}

const WIKI_NOISE_REGEX =
  /\b(?:district|constituency|tehsil|mandal|taluk|airport|railway station|bus station|college|university|school|hospital|consulate|embassy|ward|block|division|subdivision|corporation|municipality|bank|post office|police|prison|jail|apartment|building|office|company|headquarters)\b/i;

async function searchAttractionsWithWikipedia(
  center: LatLng,
  radiusMeters: number,
  cityLabel: string,
  maxCount: number
): Promise<PlaceItem[]> {
  const gsRadius = Math.min(10_000, Math.max(3000, Math.round(radiusMeters)));
  const url = new URL('https://en.wikipedia.org/w/api.php');
  url.searchParams.set('action', 'query');
  url.searchParams.set('list', 'geosearch');
  url.searchParams.set('gscoord', `${center.lat.toFixed(5)}|${center.lng.toFixed(5)}`);
  url.searchParams.set('gsradius', String(gsRadius));
  url.searchParams.set('gslimit', '25');
  url.searchParams.set('format', 'json');

  const res = await fetch(url.toString(), {
    headers: { 'User-Agent': OVERPASS_USER_AGENT },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) return [];
  const data = (await res.json()) as {
    query?: {
      geosearch?: Array<{ pageid: number; title: string; lat: number; lon: number; dist: number }>;
    };
  };
  const items = data.query?.geosearch ?? [];
  const cityShort = cityLabel.split(',')[0].trim();
  const cityNorm = cityShort.toLowerCase();

  return items
    .filter((it) => {
      const t = it.title.trim();
      if (!t || t.toLowerCase() === cityNorm) return false;
      if (WIKI_NOISE_REGEX.test(t)) return false;
      return true;
    })
    .slice(0, maxCount)
    .map((it) => ({
      id: `wiki-${it.pageid}`,
      name: it.title,
      address: cityLabel || `${it.lat.toFixed(4)}, ${it.lon.toFixed(4)}`,
      location: { lat: it.lat, lng: it.lon },
      category: 'attraction' as const,
      primaryType: 'Tourist Attraction',
      googleMapsUri: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
        cityShort ? `${it.title} ${cityShort}` : it.title
      )}`,
      directionsUri: `https://www.google.com/maps/dir/?api=1&destination=${it.lat},${it.lon}`,
      websiteUri: `https://en.wikipedia.org/?curid=${it.pageid}`,
    }));
}

export async function searchPlacesWithNominatim(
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
  const radiusMeters = Math.min(45_000, Math.max(8000, options?.radiusMeters ?? 16_000));
  const maxCount = Math.min(12, Math.max(1, options?.maxResultCount ?? 10));
  // Share cache across explore & trip-generation calls for the same city regardless of radius
  const cacheKey = `${category}:${center.lat.toFixed(2)},${center.lng.toFixed(2)}`;
  const hit = nominatimPoiCache.get(cacheKey);
  if (hit && hit.expiresAt > Date.now()) {
    return hit.data.slice(0, maxCount);
  }

  const latDelta = Math.max(0.12, radiusMeters / 111_000);
  const lngDelta = Math.max(
    0.12,
    radiusMeters / (111_000 * Math.max(0.2, Math.cos((center.lat * Math.PI) / 180)))
  );
  // Nominatim viewbox order: left(minLng), top(maxLat), right(maxLng), bottom(minLat)
  const viewbox = [
    (center.lng - lngDelta).toFixed(4),
    (center.lat + latDelta).toFixed(4),
    (center.lng + lngDelta).toFixed(4),
    (center.lat - latDelta).toFixed(4),
  ].join(',');

  const queries =
    category === 'hotel'
      ? [options?.preferBudget ? 'hostel' : 'hotel']
      : category === 'restaurant'
        ? ['restaurant']
        : ['[tourism=attraction]'];

  const rows: NominatimPoiResult[] = [];
  for (const q of queries) {
    try {
      const part = await fetchNominatimPoiQuery(q, viewbox, category === 'attraction' ? 15 : 18);
      rows.push(...part);
    } catch {
      // Continue to secondary fallback
    }
  }

  const maxRadiusKm = Math.max(16, Math.round(radiusMeters / 1000) + 6);
  let results =
    rows.length > 0
      ? filterAndMapNominatimPlaces(
          rows,
          center,
          category,
          options?.cityLabel || '',
          maxCount,
          maxRadiusKm
        )
      : [];

  // For attractions, top up with Wikipedia GeoSearch (separate host, real landmarks) when needed
  if (
    (category === 'attraction' || category === 'sightseeing') &&
    results.length < Math.min(6, maxCount)
  ) {
    const wikiPlaces = await searchAttractionsWithWikipedia(
      center,
      radiusMeters,
      options?.cityLabel || '',
      maxCount
    ).catch(() => [] as PlaceItem[]);
    const seen = new Set(results.map((p) => p.name.toLowerCase()));
    for (const p of wikiPlaces) {
      if (!seen.has(p.name.toLowerCase())) {
        seen.add(p.name.toLowerCase());
        results.push(p);
      }
      if (results.length >= maxCount) break;
    }
  }

  if (results.length > 0) {
    nominatimPoiCache.set(cacheKey, {
      expiresAt: Date.now() + NOMINATIM_CACHE_TTL_MS,
      data: results,
    });
    if (nominatimPoiCache.size > 100) {
      const oldest = nominatimPoiCache.keys().next().value;
      if (oldest) nominatimPoiCache.delete(oldest);
    }
  }
  return results;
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

  const placesCooldownActive = Date.now() < placesQuotaCooldownUntil;

  if (key && !placesCooldownActive) {
    try {
      const body: Record<string, unknown> = {
        textQuery: query.trim(),
        maxResultCount,
        languageCode: 'en',
      };
      if (!hasForeignCountryHint(query)) {
        body.regionCode = 'IN';
      }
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
        if (quota) {
          placesQuotaCooldownUntil = Date.now() + QUOTA_COOLDOWN_MS;
        }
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
  } else if (placesCooldownActive) {
    lastError = new MapsApiError(
      'Google Places API daily quota exceeded; using live OpenStreetMap data.',
      429,
      'RESOURCE_EXHAUSTED',
      true
    );
  } else {
    lastError = new MapsApiError(
      'Google Maps API key is not configured on the server.',
      503,
      'MAPS_NOT_CONFIGURED'
    );
  }

  // Live keyless fallback for real hotels, restaurants, and attractions across all cities
  if (category !== 'destination' && category !== 'origin') {
    const cityGuess = extractCityFromSearchQuery(query);
    let center = options?.locationBias?.center ?? null;
    let cityLabel = cityGuess;

    if (!center && cityGuess.length >= 2) {
      try {
        const geo = await geocodeLocationWithMeta(cityGuess);
        center = geo.place.location;
        cityLabel = geo.place.address || cityGuess;
      } catch {
        center = null;
      }
    }

    if (center) {
      const preferBudget = /\b(?:low|budget|cheap|affordable|hostel|guesthouse|lodge)\b/i.test(query);
      const radiusMeters = options?.locationBias?.radiusMeters ?? (category === 'restaurant' ? 12_000 : 16_000);

      // 1) Reliable bounded Nominatim OSM search (accurate for every Indian city)
      const nomPlaces = await searchPlacesWithNominatim(center, category, {
        radiusMeters,
        maxResultCount,
        cityLabel,
        preferBudget,
      }).catch(() => [] as PlaceItem[]);
      if (nomPlaces.length >= Math.min(4, maxResultCount)) {
        return nomPlaces;
      }

      // 2) Secondary: Overpass API only when Nominatim returned fewer than 4 real places
      const osmPlaces = await searchPlacesWithOverpass(center, category, {
        radiusMeters: Math.min(20_000, radiusMeters),
        maxResultCount,
        cityLabel,
        preferBudget,
      }).catch(() => [] as PlaceItem[]);

      const merged = [...nomPlaces];
      const seen = new Set(merged.map((p) => p.name.toLowerCase()));
      for (const p of osmPlaces) {
        const norm = p.name.toLowerCase();
        if (!seen.has(norm)) {
          seen.add(norm);
          merged.push(p);
        }
        if (merged.length >= maxResultCount) break;
      }
      if (merged.length > 0) {
        return merged;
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
    const nomPlaces = await searchPlacesWithNominatim(center, category, {
      radiusMeters,
      maxResultCount,
    }).catch(() => [] as PlaceItem[]);
    if (nomPlaces.length >= Math.min(4, maxResultCount)) return nomPlaces;

    const osmPlaces = await searchPlacesWithOverpass(center, category, {
      radiusMeters,
      maxResultCount,
    }).catch(() => [] as PlaceItem[]);
    if (osmPlaces.length > 0) return [...nomPlaces, ...osmPlaces].slice(0, maxResultCount);
    if (nomPlaces.length > 0) return nomPlaces;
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
  errors?: Partial<Record<'hotels' | 'restaurants' | 'attractions', string>>;
  partial?: boolean;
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

  const { place: destination, suggestedRadiusMeters } = await geocodeLocationWithMeta(clean);
  const locationBias = { center: destination.location, radiusMeters: suggestedRadiusMeters };

  const [hotelsSettled, restaurantsSettled, attractionsSettled] = await Promise.allSettled([
    searchPlacesText(`hotels in ${clean}`, 'hotel', { locationBias, maxResultCount: 10 }),
    searchPlacesText(`best restaurants in ${clean}`, 'restaurant', {
      locationBias,
      maxResultCount: 10,
    }),
    searchPlacesText(`top tourist attractions in ${clean}`, 'attraction', {
      locationBias,
      maxResultCount: 10,
    }),
  ]);

  const errors: Partial<Record<'hotels' | 'restaurants' | 'attractions', string>> = {};
  let sawQuota = false;

  const extractSettled = (
    settled: PromiseSettledResult<PlaceItem[]>,
    key: 'hotels' | 'restaurants' | 'attractions'
  ): PlaceItem[] => {
    if (settled.status === 'fulfilled') return settled.value;
    const err = settled.reason;
    if (err instanceof MapsApiError) {
      if (err.quotaExceeded) sawQuota = true;
      errors[key] = err.message;
    } else {
      errors[key] = err instanceof Error ? err.message : `Failed to load ${key}.`;
    }
    return [];
  };

  const hotels = extractSettled(hotelsSettled, 'hotels');
  const restaurants = extractSettled(restaurantsSettled, 'restaurants');
  const attractions = extractSettled(attractionsSettled, 'attractions');

  const errorKeys = Object.keys(errors);
  if (hotels.length === 0 && restaurants.length === 0 && attractions.length === 0 && errorKeys.length === 3) {
    throw new MapsApiError(
      `Unable to load places for "${clean}". ${errors.hotels || errors.restaurants || errors.attractions || ''}`.trim(),
      sawQuota ? 429 : 502,
      sawQuota ? 'RESOURCE_EXHAUSTED' : 'EXPLORE_FAILED',
      sawQuota
    );
  }

  const partial = errorKeys.length > 0;
  const data: Omit<DestinationExploreResult, 'cached'> = {
    destination,
    hotels,
    restaurants,
    attractions,
    ...(partial ? { errors, partial: true } : {}),
  };

  // Only cache complete responses where all 3 categories returned real places
  if (hotels.length > 0 && restaurants.length > 0 && attractions.length > 0) {
    exploreCache.set(cacheKey, { expiresAt: Date.now() + EXPLORE_CACHE_TTL_MS, data });
    if (exploreCache.size > 40) {
      const oldestKey = exploreCache.keys().next().value;
      if (oldestKey) exploreCache.delete(oldestKey);
    }
  }

  return { ...data, cached: false };
}
