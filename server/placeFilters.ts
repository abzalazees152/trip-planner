import type { LatLng, PlaceItem } from '../src/types/trip';

export interface OpenMeteoGeoResult {
  id?: number;
  name?: string;
  latitude?: number;
  longitude?: number;
  admin1?: string;
  country?: string;
  country_code?: string;
  population?: number;
  feature_code?: string;
}

export interface NominatimGeoResult {
  place_id?: number;
  osm_id?: number;
  display_name?: string;
  name?: string;
  lat?: string;
  lon?: string;
  type?: string;
  class?: string;
  addresstype?: string;
  importance?: number;
  address?: {
    city?: string;
    town?: string;
    village?: string;
    state?: string;
    country?: string;
    country_code?: string;
  };
}

export interface PhotonFeature {
  geometry?: {
    coordinates?: [number, number];
  };
  properties?: {
    osm_id?: number;
    osm_type?: string;
    osm_key?: string;
    osm_value?: string;
    name?: string;
    housenumber?: string;
    street?: string;
    district?: string;
    locality?: string;
    city?: string;
    county?: string;
    state?: string;
    country?: string;
    countrycode?: string;
    type?: string;
  };
}

const FOREIGN_COUNTRY_HINTS =
  /\b(?:usa|united states|uk|united kingdom|england|london|paris|france|italy|genoa|japan|tokyo|osaka|china|singapore|dubai|uae|thailand|bangkok|bali|indonesia|vietnam|malaysia|australia|sydney|canada|toronto|germany|berlin|spain|switzerland|europe|nepal|kathmandu|sri lanka|colombo|maldives|bhutan|pakistan|bangladesh)\b/i;

export function hasForeignCountryHint(query: string): boolean {
  return FOREIGN_COUNTRY_HINTS.test(query);
}

export function normalizePlaceName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function pickBestOpenMeteoResult(
  results: OpenMeteoGeoResult[],
  query: string
): OpenMeteoGeoResult | null {
  const valid = results.filter(
    (r) => typeof r.latitude === 'number' && typeof r.longitude === 'number'
  );
  if (valid.length === 0) return null;

  const cleanQuery = normalizePlaceName(query.split(',')[0] || query);
  const preferIndia = !hasForeignCountryHint(query);

  const scored = valid.map((r) => {
    const nameNorm = normalizePlaceName(r.name || '');
    let score = 0;
    if (nameNorm === cleanQuery) score += 50;
    else if (nameNorm.startsWith(cleanQuery)) score += 25;
    if (preferIndia && r.country_code?.toUpperCase() === 'IN') score += 60;
    if (r.feature_code && /^PPL[AC]?$/.test(r.feature_code)) score += 15;
    if (r.feature_code === 'AIRP') score -= 40;
    const pop = typeof r.population === 'number' ? r.population : 0;
    score += Math.min(40, Math.log10(Math.max(1, pop)) * 5);
    return { item: r, score, pop };
  });

  scored.sort((a, b) => b.score - a.score || b.pop - a.pop);
  return scored[0]?.item ?? null;
}

export function pickBestNominatimResult(
  results: NominatimGeoResult[],
  query: string
): NominatimGeoResult | null {
  const valid = results.filter((r) => {
    const lat = Number(r.lat);
    const lng = Number(r.lon);
    return Number.isFinite(lat) && Number.isFinite(lng);
  });
  if (valid.length === 0) return null;

  const cleanQuery = normalizePlaceName(query.split(',')[0] || query);
  const preferIndia = !hasForeignCountryHint(query);

  const scored = valid.map((r) => {
    const addrType = (r.addresstype || r.type || '').toLowerCase();
    const displayFirst = normalizePlaceName((r.name || r.display_name?.split(',')[0] || ''));
    let score = 0;

    if (preferIndia && r.address?.country_code?.toLowerCase() === 'in') score += 50;
    if (displayFirst === cleanQuery) score += 35;
    else if (displayFirst.includes(cleanQuery) || cleanQuery.includes(displayFirst)) score += 18;

    // Prefer city/town centers over broad union-territory/state centroids (e.g. Puducherry city vs UT)
    if (addrType === 'city' || addrType === 'municipality') score += 45;
    else if (addrType === 'town' || addrType === 'local_authority') score += 35;
    else if (addrType === 'suburb' || addrType === 'county') score += 20;
    else if (addrType === 'state' || addrType === 'province') score += 12;
    else if (addrType === 'village' || addrType === 'hamlet') score += 5;

    if (r.class === 'aeroway' || addrType === 'aerodrome') score -= 40;
    score += (typeof r.importance === 'number' ? r.importance : 0) * 30;
    return { item: r, score };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.item ?? null;
}

const NOISE_HOTEL_REGEX =
  /\b(?:dental|medical|engineering|college|university|school|institute|hospital|girls hostel|boys hostel|pg for|hostel mess|training|canteen)\b/i;

const NOISE_RESTAURANT_REGEX =
  /^(?:restaurant|cafe|hotel|bar|food|dhaba|canteen|mess|beer bar and restaurant)(?:\s*[,|-].*)?$/i;

const NOISE_ATTRACTION_REGEX =
  /^(?:attraction|viewpoint|monument|statue|park|temple|church|mosque|museum|gallery|tower|gate)$/i;

export function isNoisePhotonName(name: string, category: PlaceItem['category']): boolean {
  const clean = name.trim();
  if (clean.length < 3) return true;
  if (/^[\d\s,.-]+$/.test(clean)) return true;

  if (category === 'hotel') {
    if (NOISE_HOTEL_REGEX.test(clean)) return true;
    if (/^hotel$/i.test(clean)) return true;
  }
  if (category === 'restaurant') {
    if (NOISE_RESTAURANT_REGEX.test(clean)) return true;
    if (/\b(?:restaurant|cafe)\s*,\s*[a-z\s]+$/i.test(clean) && clean.split(/\s+/).length <= 4) {
      return true;
    }
    if (/\b(?:beer bar|wine shop|liquor)\b/i.test(clean)) return true;
  }
  if (category === 'attraction' || category === 'sightseeing') {
    if (NOISE_ATTRACTION_REGEX.test(clean)) return true;
  }
  return false;
}

export function computeHaversineKm(a: LatLng, b: LatLng): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const lat1 = (a.lat * Math.PI) / 180;
  const lat2 = (b.lat * Math.PI) / 180;
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function formatPhotonPrimaryType(
  category: PlaceItem['category'],
  osmKey?: string,
  osmValue?: string
): string {
  if (category === 'hotel') {
    if (osmValue === 'guest_house') return 'Guesthouse';
    if (osmValue === 'hostel') return 'Hostel';
    if (osmValue === 'resort') return 'Resort';
    if (osmValue === 'motel') return 'Motel';
    return 'Hotel';
  }
  if (category === 'restaurant') {
    if (osmValue === 'cafe') return 'Cafe';
    return 'Restaurant';
  }
  const raw = osmValue && osmValue !== 'yes' ? osmValue : osmKey || 'attraction';
  return raw.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export function filterAndMapPhotonFeatures(
  features: PhotonFeature[],
  center: LatLng,
  category: PlaceItem['category'],
  cityLabel: string,
  maxCount: number,
  maxRadiusKm = 35
): PlaceItem[] {
  const seen = new Set<string>();
  const candidates: Array<{ place: PlaceItem; score: number }> = [];

  for (const f of features) {
    const props = f.properties;
    const coords = f.geometry?.coordinates;
    if (!props || !coords || coords.length < 2) continue;
    const [lng, lat] = coords;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const name = (props.name || '').trim();
    if (!name || isNoisePhotonName(name, category)) continue;

    const norm = normalizePlaceName(name);
    if (!norm || seen.has(norm)) continue;

    // Also skip exact city-name entries returned as POIs (e.g. "Jaipur" inside hotel search)
    const cityNorm = normalizePlaceName(cityLabel.split(',')[0] || '');
    if (cityNorm && norm === cityNorm) continue;

    const distKm = computeHaversineKm(center, { lat, lng });
    if (distKm > maxRadiusKm) continue;

    seen.add(norm);
    const addrParts = [
      props.housenumber,
      props.street,
      props.locality || props.district,
      props.city || props.county || cityLabel.split(',')[0],
      props.state,
    ].filter((v): v is string => Boolean(v && v.trim()));
    const address =
      Array.from(new Set(addrParts)).join(', ') || cityLabel || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;

    let score = Math.max(0, 20 - distKm * 0.6);
    if (props.street) score += 4;
    if (props.locality || props.district) score += 2;
    if (props.city) score += 2;
    if (props.osm_value === 'museum' || props.osm_value === 'monument' || props.osm_value === 'fort' || props.osm_value === 'palace') {
      score += 6;
    }

    const searchLabel = cityLabel ? `${name} ${cityLabel.split(',')[0]}` : name;
    candidates.push({
      score,
      place: {
        id: `osm-${props.osm_type || 'N'}-${props.osm_id || `${lat.toFixed(5)}-${lng.toFixed(5)}`}`,
        name,
        address,
        location: { lat, lng },
        category,
        primaryType: formatPhotonPrimaryType(category, props.osm_key, props.osm_value),
        googleMapsUri: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(searchLabel)}`,
        directionsUri: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`,
      },
    });
  }

  candidates.sort((a, b) => b.score - a.score || a.place.name.localeCompare(b.place.name));
  return candidates.slice(0, maxCount).map((c) => c.place);
}

export interface NominatimPoiResult extends NominatimGeoResult {
  category?: string;
  extratags?: Record<string, string>;
}

export function filterAndMapNominatimPlaces(
  rows: NominatimPoiResult[],
  center: LatLng,
  category: PlaceItem['category'],
  cityLabel: string,
  maxCount: number,
  maxRadiusKm = 40
): PlaceItem[] {
  const seen = new Set<string>();
  const candidates: Array<{ place: PlaceItem; score: number }> = [];
  const cityNorm = normalizePlaceName(cityLabel.split(',')[0] || '');

  for (const r of rows) {
    const lat = Number(r.lat);
    const lng = Number(r.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

    const rawName = (r.name || r.display_name?.split(',')[0] || '').trim();
    if (!rawName || isNoisePhotonName(rawName, category)) continue;
    // Skip generic colony / residential street names returned under attraction tags
    if (
      (category === 'attraction' || category === 'sightseeing') &&
      /\b(?:colony|layout|sector\s+\d+|apartment|enclave|residency|bc colony)\b/i.test(rawName)
    ) {
      continue;
    }

    const norm = normalizePlaceName(rawName);
    if (!norm || seen.has(norm) || (cityNorm && norm === cityNorm)) continue;

    const distKm = computeHaversineKm(center, { lat, lng });
    if (distKm > maxRadiusKm) continue;

    seen.add(norm);
    const addrParts = (r.display_name || '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0 && normalizePlaceName(s) !== norm)
      .slice(0, 4);
    const address = addrParts.join(', ') || cityLabel || `${lat.toFixed(4)}, ${lng.toFixed(4)}`;

    const rawType = (r.type || r.addresstype || r.class || '').replace(/_/g, ' ').trim();
    const primaryType =
      category === 'hotel'
        ? rawType && /hotel|hostel|guest|resort|motel/i.test(rawType)
          ? rawType.replace(/\b\w/g, (c) => c.toUpperCase())
          : 'Hotel'
        : category === 'restaurant'
          ? /cafe/i.test(rawType)
            ? 'Cafe'
            : 'Restaurant'
          : rawType && rawType !== 'yes' && rawType !== 'attraction'
            ? rawType.replace(/\b\w/g, (c) => c.toUpperCase())
            : 'Tourist Attraction';

    let score = Math.max(0, 20 - distKm * 0.4);
    score += (typeof r.importance === 'number' ? r.importance : 0) * 40;
    if (rawType.toLowerCase().includes('museum') || rawType.toLowerCase().includes('monument')) {
      score += 6;
    }

    const searchLabel = cityLabel ? `${rawName} ${cityLabel.split(',')[0]}` : rawName;
    candidates.push({
      score,
      place: {
        id: `osm-${r.osm_id ?? r.place_id ?? `${lat.toFixed(5)}-${lng.toFixed(5)}`}`,
        name: rawName,
        address,
        location: { lat, lng },
        category,
        primaryType,
        googleMapsUri: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(searchLabel)}`,
        directionsUri: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`,
      },
    });
  }

  candidates.sort((a, b) => b.score - a.score || a.place.name.localeCompare(b.place.name));
  return candidates.slice(0, maxCount).map((c) => c.place);
}
