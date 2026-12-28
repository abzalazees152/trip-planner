import type { LatLng, PlaceItem, RouteInfo, TransportMode } from '../src/types/trip';
import {
  mapTransportToGoogleRoutesMode,
  parseDurationStringSeconds,
  sanitizeExternalUrl,
} from '../src/utils/tripMath';

const REQUEST_TIMEOUT_MS = 12_000;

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

export async function geocodeLocation(query: string): Promise<PlaceItem> {
  const key = assertMapsKey();
  const clean = query.trim();
  if (!clean) {
    throw new MapsApiError('Location query cannot be empty.', 400, 'INVALID_INPUT');
  }

  const url = new URL('https://maps.googleapis.com/maps/api/geocode/json');
  url.searchParams.set('address', clean);
  url.searchParams.set('key', key);

  const res = await fetch(url.toString(), { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  const text = await res.text();
  if (!res.ok) {
    throw new MapsApiError(
      `Geocoding request failed (${res.status}).`,
      res.status,
      'GEOCODE_FAILED',
      checkQuotaResponse(res.status, text)
    );
  }

  const data = JSON.parse(text) as { status: string; error_message?: string; results?: GeocodeResult[] };
  if (data.status === 'OVER_QUERY_LIMIT') {
    throw new MapsApiError('Google Maps Geocoding quota exceeded.', 429, 'RESOURCE_EXHAUSTED', true);
  }
  if (data.status !== 'OK' || !data.results || data.results.length === 0) {
    throw new MapsApiError(
      data.error_message || `Could not find location "${clean}" via Geocoding API.`,
      data.status === 'ZERO_RESULTS' ? 404 : 502,
      data.status || 'GEOCODE_FAILED'
    );
  }

  const first = data.results[0];
  const loc = first.geometry?.location;
  if (!loc || typeof loc.lat !== 'number' || typeof loc.lng !== 'number') {
    throw new MapsApiError(`Geocoding returned no coordinates for "${clean}".`, 502, 'INVALID_COORDS');
  }

  return {
    id: first.place_id || `${loc.lat},${loc.lng}`,
    name: clean,
    address: first.formatted_address || clean,
    location: { lat: loc.lat, lng: loc.lng },
    category: 'destination',
    googleMapsUri: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
      first.formatted_address || clean
    )}`,
  };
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
  primaryTypeDisplayName?: { text?: string };
  currentOpeningHours?: { openNow?: boolean };
  editorialSummary?: { text?: string };
}

function mapRawPlace(raw: RawNewPlace, category: PlaceItem['category']): PlaceItem | null {
  const lat = raw.location?.latitude;
  const lng = raw.location?.longitude;
  if (typeof lat !== 'number' || typeof lng !== 'number') {
    return null;
  }
  const name = raw.displayName?.text || 'Unnamed Place';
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
    primaryType: raw.primaryTypeDisplayName?.text,
    openNow: raw.currentOpeningHours?.openNow,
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
  'places.primaryTypeDisplayName',
  'places.currentOpeningHours.openNow',
  'places.editorialSummary',
].join(',');

export async function searchPlacesText(
  query: string,
  category: PlaceItem['category'],
  options?: {
    maxResultCount?: number;
    locationBias?: { center: LatLng; radiusMeters: number };
    priceLevels?: string[];
  }
): Promise<PlaceItem[]> {
  const key = assertMapsKey();
  const body: Record<string, unknown> = {
    textQuery: query.trim(),
    maxResultCount: Math.min(12, Math.max(1, options?.maxResultCount ?? 8)),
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
  if (!res.ok) {
    const quota = checkQuotaResponse(res.status, text);
    let message = `Places search failed (${res.status}).`;
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string } };
      if (parsed.error?.message) message = parsed.error.message;
    } catch {
      // keep fallback error message
    }
    throw new MapsApiError(message, res.status, quota ? 'RESOURCE_EXHAUSTED' : 'PLACES_ERROR', quota);
  }

  const data = JSON.parse(text) as { places?: RawNewPlace[] };
  return (data.places ?? [])
    .map((p) => mapRawPlace(p, category))
    .filter((p): p is PlaceItem => p !== null);
}

export async function searchNearbyPlaces(
  center: LatLng,
  radiusMeters: number,
  includedTypes: string[],
  category: PlaceItem['category'],
  maxResultCount = 8
): Promise<PlaceItem[]> {
  const key = assertMapsKey();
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
  if (!res.ok) {
    const quota = checkQuotaResponse(res.status, text);
    throw new MapsApiError(
      `Nearby search failed (${res.status}).`,
      res.status,
      quota ? 'RESOURCE_EXHAUSTED' : 'NEARBY_ERROR',
      quota
    );
  }

  const data = JSON.parse(text) as { places?: RawNewPlace[] };
  return (data.places ?? [])
    .map((p) => mapRawPlace(p, category))
    .filter((p): p is PlaceItem => p !== null);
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

export async function computeRoute(
  origin: string | LatLng,
  destination: string | LatLng,
  mode: TransportMode
): Promise<RouteInfo> {
  const key = assertMapsKey();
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
  if (!res.ok) {
    const quota = checkQuotaResponse(res.status, text);
    let message = `Routes API request failed (${res.status}).`;
    try {
      const parsed = JSON.parse(text) as { error?: { message?: string } };
      if (parsed.error?.message) message = parsed.error.message;
    } catch {
      // keep fallback
    }
    throw new MapsApiError(message, res.status, quota ? 'RESOURCE_EXHAUSTED' : 'ROUTES_ERROR', quota);
  }

  const data = JSON.parse(text) as RawRoutesResponse;
  const route = data.routes?.[0];
  if (!route) {
    throw new MapsApiError('No route found between the specified locations.', 404, 'ROUTE_NOT_FOUND');
  }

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
