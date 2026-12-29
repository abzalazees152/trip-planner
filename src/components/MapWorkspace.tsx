import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  Clock,
  Compass,
  ExternalLink,
  Globe,
  Hotel,
  Loader2,
  Lock,
  MapPin,
  Navigation,
  Route,
  Search,
  Star,
  Unlock,
  Utensils,
  X,
} from 'lucide-react';
import type { LatLng, PlaceItem, RouteInfo, TransportMode } from '../types/trip';
import {
  calculateStraightLineKm,
  formatDistanceKm,
  formatDuration,
  formatPriceLevel,
  mapTransportToJsSdkMode,
  sanitizeExternalUrl,
} from '../utils/tripMath';

type MapFilter = 'stays_dining' | 'hotels' | 'restaurants' | 'attractions' | 'all';

interface MapWorkspaceProps {
  origin?: PlaceItem | null;
  destination?: PlaceItem | null;
  places: PlaceItem[];
  route?: RouteInfo | null;
  transportMode?: TransportMode;
  selectedPlaceId?: string | null;
  onSelectPlace?: (place: PlaceItem | null) => void;
  onRouteComputed?: (distanceMeters: number, durationSeconds: number) => void;
  onSearchDestination?: (query: string) => void;
  isSearching?: boolean;
  mapsApiKeyAvailable: boolean;
  theme: 'dark' | 'light';
  defaultDestination?: string;
}

const QUICK_DESTINATIONS = [
  'Hyderabad',
  'Goa',
  'Bengaluru',
  'Visakhapatnam',
  'Tirupati',
] as const;

const FILTER_OPTIONS: Array<{
  id: MapFilter;
  label: string;
}> = [
  { id: 'stays_dining', label: 'Hotels & Restaurants' },
  { id: 'hotels', label: 'Hotels' },
  { id: 'restaurants', label: 'Restaurants' },
  { id: 'attractions', label: 'Attractions' },
  { id: 'all', label: 'All' },
];

const PIN_STYLES: Record<
  PlaceItem['category'],
  { bg: string; border: string; glyph: string; label: string }
> = {
  origin: { bg: '#111111', border: '#FFFFFF', glyph: '#FFFFFF', label: 'A' },
  destination: { bg: '#FF0000', border: '#FFFFFF', glyph: '#FFFFFF', label: 'D' },
  hotel: { bg: '#2563EB', border: '#FFFFFF', glyph: '#FFFFFF', label: 'H' },
  restaurant: { bg: '#EA580C', border: '#FFFFFF', glyph: '#FFFFFF', label: 'R' },
  attraction: { bg: '#DC2626', border: '#FFFFFF', glyph: '#FFFFFF', label: '★' },
  sightseeing: { bg: '#DC2626', border: '#FFFFFF', glyph: '#FFFFFF', label: '★' },
};

function hasValidCoords(loc?: LatLng | null): loc is LatLng {
  return Boolean(
    loc &&
      Number.isFinite(loc.lat) &&
      Number.isFinite(loc.lng) &&
      !(loc.lat === 0 && loc.lng === 0)
  );
}

function buildDirectionsUrl(place: PlaceItem, from?: PlaceItem | null): string | undefined {
  const explicit = sanitizeExternalUrl(place.directionsUri);
  if (explicit) return explicit;
  if (!hasValidCoords(place.location)) return undefined;
  const params = new URLSearchParams({
    api: '1',
    destination: `${place.location.lat},${place.location.lng}`,
  });
  if (from && hasValidCoords(from.location) && from.id !== place.id) {
    params.set('origin', `${from.location.lat},${from.location.lng}`);
  }
  return sanitizeExternalUrl(`https://www.google.com/maps/dir/?${params.toString()}`);
}

function getTodayOpeningHours(openingHours?: string[]): string | null {
  if (!openingHours || openingHours.length === 0) return null;
  const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const today = dayNames[new Date().getDay()];
  const match = openingHours.find((line) => line.toLowerCase().startsWith(today.toLowerCase()));
  return match ?? openingHours[0] ?? null;
}

function buildBoundsFromPoints(
  points: LatLng[],
  minSpanDeg = 0.08,
  padFactor = 0.18
): google.maps.LatLngBoundsLiteral | null {
  const valid = points.filter((p) => hasValidCoords(p));
  if (valid.length === 0) return null;
  let minLat = valid[0].lat;
  let maxLat = valid[0].lat;
  let minLng = valid[0].lng;
  let maxLng = valid[0].lng;
  for (const p of valid) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  const latSpan = Math.max(maxLat - minLat, minSpanDeg);
  const lngSpan = Math.max(maxLng - minLng, minSpanDeg);
  const latCenter = (minLat + maxLat) / 2;
  const lngCenter = (minLng + maxLng) / 2;
  const halfLat = (latSpan * (1 + padFactor)) / 2;
  const halfLng = (lngSpan * (1 + padFactor)) / 2;
  return {
    south: Math.max(-85, latCenter - halfLat),
    north: Math.min(85, latCenter + halfLat),
    west: Math.max(-180, lngCenter - halfLng),
    east: Math.min(180, lngCenter + halfLng),
  };
}

function buildSurroundingRestriction(
  center: LatLng,
  points: LatLng[]
): google.maps.LatLngBoundsLiteral {
  const all = [center, ...points.filter((p) => hasValidCoords(p))];
  // Allow exploring the destination city and surrounding ~40-50 km without zooming out to the whole world
  return (
    buildBoundsFromPoints(all, 0.72, 0.55) ?? {
      south: Math.max(-85, center.lat - 0.4),
      north: Math.min(85, center.lat + 0.4),
      west: Math.max(-180, center.lng - 0.4),
      east: Math.min(180, center.lng + 0.4),
    }
  );
}

function fitMapAndRestrict(
  map: google.maps.Map,
  fitTarget: google.maps.LatLngBounds | google.maps.LatLngBoundsLiteral,
  restrictionBounds: google.maps.LatLngBoundsLiteral | null,
  minZoomFloor = 9,
  lockExactView = false
) {
  map.setOptions({ restriction: null, minZoom: null, maxZoom: null });
  map.fitBounds(
    fitTarget,
    lockExactView
      ? { top: 68, right: 52, bottom: 48, left: 52 }
      : { top: 44, right: 44, bottom: 44, left: 44 }
  );
  google.maps.event.addListenerOnce(map, 'idle', () => {
    const fittedZoom = map.getZoom();
    const minZoom = lockExactView
      ? (typeof fittedZoom === 'number' ? fittedZoom : minZoomFloor)
      : typeof fittedZoom === 'number'
        ? Math.max(minZoomFloor, Math.min(11, fittedZoom - 2))
        : minZoomFloor;
    const lockedBounds = lockExactView ? map.getBounds()?.toJSON() ?? restrictionBounds : restrictionBounds;
    map.setOptions({
      minZoom,
      ...(lockExactView && typeof fittedZoom === 'number' ? { maxZoom: fittedZoom } : {}),
      ...(lockedBounds
        ? {
            restriction: {
              latLngBounds: lockedBounds,
              strictBounds: lockExactView,
            },
          }
        : {}),
    });
  });
}

function PlaceMarker({
  place,
  destinationCoords,
  originPlace,
  isSelected,
  onSelect,
}: {
  place: PlaceItem;
  destinationCoords?: LatLng | null;
  originPlace?: PlaceItem | null;
  isSelected: boolean;
  onSelect: (p: PlaceItem | null) => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const style = PIN_STYLES[place.category] ?? PIN_STYLES.attraction;
  const dirUrl = buildDirectionsUrl(place, originPlace);
  const websiteUrl = sanitizeExternalUrl(place.websiteUri);
  const priceText = formatPriceLevel(place.priceLevel);
  const distanceKm =
    place.category !== 'destination' &&
    place.category !== 'origin' &&
    destinationCoords &&
    hasValidCoords(destinationCoords) &&
    hasValidCoords(place.location)
      ? calculateStraightLineKm(destinationCoords, place.location)
      : null;
  const todayHours = place.category === 'restaurant' ? getTodayOpeningHours(place.openingHours) : null;

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={place.location}
        title={place.name}
        zIndex={
          isSelected
            ? 200
            : place.category === 'destination' || place.category === 'origin'
              ? 120
              : 20
        }
        onClick={() => onSelect(place)}
      >
        <Pin
          background={style.bg}
          borderColor={isSelected ? '#FFFFFF' : style.border}
          glyphColor={style.glyph}
          glyphText={style.label}
          scale={
            isSelected
              ? 1.3
              : place.category === 'destination' || place.category === 'origin'
                ? 1.15
                : 0.96
          }
        />
      </AdvancedMarker>

      {isSelected && marker && (
        <InfoWindow
          anchor={marker}
          maxWidth={270}
          onCloseClick={() => onSelect(null)}
        >
          <div className="p-1 text-neutral-900 space-y-1.5">
            <div className="flex items-start justify-between gap-2">
              <p className="font-semibold text-sm leading-snug">{place.name}</p>
            </div>
            {(place.primaryType || distanceKm !== null) && (
              <p className="text-[11px] text-neutral-600 flex flex-wrap items-center gap-x-1.5">
                {place.primaryType && <span className="capitalize">{place.primaryType}</span>}
                {place.primaryType && distanceKm !== null && <span aria-hidden="true">·</span>}
                {distanceKm !== null && <span className="tabular-nums">{distanceKm.toFixed(1)} km away</span>}
              </p>
            )}
            {place.address && (
              <p className="text-xs text-neutral-600 leading-snug">{place.address}</p>
            )}
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs tabular-nums">
              {typeof place.rating === 'number' && (
                <span className="font-semibold text-neutral-900">
                  {place.rating.toFixed(1)} ★
                  {place.userRatingCount
                    ? ` (${place.userRatingCount.toLocaleString('en-IN')})`
                    : ''}
                </span>
              )}
              {priceText && (
                <span className="text-neutral-700 font-medium">{priceText}</span>
              )}
              {typeof place.openNow === 'boolean' && (
                <span
                  className={
                    place.openNow
                      ? 'text-emerald-700 font-semibold'
                      : 'text-red-700 font-semibold'
                  }
                >
                  {place.openNow ? 'Open now' : 'Closed'}
                </span>
              )}
            </div>
            {todayHours && (
              <p className="text-[11px] text-neutral-600 leading-snug">{todayHours}</p>
            )}
            <div className="pt-1.5 flex flex-wrap items-center gap-3 text-xs font-semibold border-t border-neutral-200">
              {dirUrl && (
                <a
                  href={dirUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[#CC0000] hover:underline"
                >
                  <Navigation className="w-3 h-3" />
                  Directions
                </a>
              )}
              {websiteUrl && (
                <a
                  href={websiteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-blue-700 hover:underline"
                >
                  <Globe className="w-3 h-3" />
                  Website
                </a>
              )}
            </div>
          </div>
        </InfoWindow>
      )}
    </>
  );
}

function ClientRouteOverlay({
  origin,
  destination,
  mode,
  enabled,
  onComputed,
}: {
  origin?: PlaceItem | null;
  destination?: PlaceItem | null;
  mode: TransportMode;
  enabled: boolean;
  onComputed?: (distanceMeters: number, durationSeconds: number) => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastKeyRef = useRef<string | null>(null);
  const onComputedRef = useRef(onComputed);

  useEffect(() => {
    onComputedRef.current = onComputed;
  });

  const originKey = hasValidCoords(origin?.location)
    ? `${origin.location.lat},${origin.location.lng}`
    : '';
  const destKey = hasValidCoords(destination?.location)
    ? `${destination.location.lat},${destination.location.lng}`
    : '';
  const sdkMode = mapTransportToJsSdkMode(mode);

  useEffect(() => {
    if (!enabled || !originKey || !destKey || !routesLib || !map) {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      return;
    }

    const requestKey = `${originKey}->${destKey}:${sdkMode}`;
    if (lastKeyRef.current === requestKey && polylinesRef.current.length > 0) {
      polylinesRef.current.forEach((p) => p.setMap(map));
      const bounds = new google.maps.LatLngBounds();
      polylinesRef.current.forEach((pl) => {
        const path = pl.getPath();
        for (let i = 0; i < path.getLength(); i++) bounds.extend(path.getAt(i));
      });
      if (!bounds.isEmpty()) {
        fitMapAndRestrict(map, bounds, null, 4);
      }
      return;
    }

    let cancelled = false;
    polylinesRef.current.forEach((p) => p.setMap(null));
    polylinesRef.current = [];

    const effectiveMode =
      sdkMode === 'TRANSIT'
        ? ('DRIVING' as google.maps.TravelModeString)
        : (sdkMode as google.maps.TravelModeString);

    routesLib.Route.computeRoutes({
      origin: origin!.location,
      destination: destination!.location,
      travelMode: effectiveMode,
      fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
    })
      .then(({ routes }) => {
        if (cancelled) return;
        lastKeyRef.current = requestKey;
        const primary = routes?.[0];
        if (!primary) return;

        const newPolylines = primary.createPolylines();
        const pathBounds = new google.maps.LatLngBounds();
        newPolylines.forEach((polyline: google.maps.Polyline) => {
          polyline.setOptions({
            strokeColor: '#FF0000',
            strokeWeight: 5,
            strokeOpacity: 0.92,
          });
          polyline.setMap(map);
          const path = polyline.getPath();
          for (let i = 0; i < path.getLength(); i++) {
            pathBounds.extend(path.getAt(i));
          }
        });
        polylinesRef.current = newPolylines;

        if (!pathBounds.isEmpty()) {
          fitMapAndRestrict(map, pathBounds, null, 4);
        } else if (primary.viewport) {
          fitMapAndRestrict(map, primary.viewport, null, 4);
        }

        if (primary.distanceMeters && primary.durationMillis) {
          onComputedRef.current?.(
            primary.distanceMeters,
            Math.round(primary.durationMillis / 1000)
          );
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg = String(err);
        if (
          msg.includes('RESOURCE_EXHAUSTED') ||
          msg.includes('429') ||
          msg.includes('OVER_QUERY_LIMIT')
        ) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [enabled, map, routesLib, originKey, destKey, sdkMode]);

  useEffect(() => {
    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, []);

  return null;
}

function DestinationViewportController({
  destination,
  places,
  focusPlace,
  fitTick,
  showTripRoute,
  isLocked,
}: {
  destination?: PlaceItem | null;
  places: PlaceItem[];
  focusPlace?: PlaceItem | null;
  fitTick: number;
  showTripRoute: boolean;
  isLocked: boolean;
}) {
  const map = useMap();
  const lastDestKeyRef = useRef<string | null>(null);
  const lastFocusIdRef = useRef<string | null>(null);

  const destKey =
    destination && hasValidCoords(destination.location)
      ? `${destination.id}:${destination.location.lat.toFixed(4)},${destination.location.lng.toFixed(4)}`
      : '';

  // Fit map tightly around the drop point & nearby hotels/restaurants (lock strictly when isLocked is true)
  useEffect(() => {
    if (!map || showTripRoute || !destination || !hasValidCoords(destination.location)) return;
    const triggerKey = `${destKey}#${fitTick}#${isLocked ? 'L' : 'U'}`;
    if (lastDestKeyRef.current === triggerKey) return;
    lastDestKeyRef.current = triggerKey;

    const stayDiningCoords = places
      .filter((p) => (p.category === 'hotel' || p.category === 'restaurant') && hasValidCoords(p.location))
      .map((p) => p.location);
    const sourceCoords =
      stayDiningCoords.length > 0
        ? stayDiningCoords
        : places.map((p) => p.location).filter(hasValidCoords);

    // Prefer tight city framing (<=20km) when enough nearby stays/dining exist; expand up to 55km for coastal regions like Goa
    const cityCoords = sourceCoords.filter(
      (pt) => calculateStraightLineKm(destination.location, pt) <= 20
    );
    const nearbyCoords =
      cityCoords.length >= 4
        ? cityCoords
        : sourceCoords.filter((pt) => calculateStraightLineKm(destination.location, pt) <= 55);

    const fitBounds = buildBoundsFromPoints(
      [destination.location, ...nearbyCoords],
      0.06,
      isLocked ? 0.16 : 0.24
    );
    const restrictionBounds = buildSurroundingRestriction(destination.location, nearbyCoords);

    if (fitBounds) {
      fitMapAndRestrict(map, fitBounds, restrictionBounds, 9, isLocked);
    } else {
      map.setOptions({ restriction: null, minZoom: null, maxZoom: null });
      map.setCenter(destination.location);
      map.setZoom(13);
      if (isLocked) {
        google.maps.event.addListenerOnce(map, 'idle', () => {
          const lockedBounds = map.getBounds()?.toJSON();
          map.setOptions({
            minZoom: 13,
            maxZoom: 13,
            ...(lockedBounds
              ? { restriction: { latLngBounds: lockedBounds, strictBounds: true } }
              : {}),
          });
        });
      }
    }
  }, [map, destKey, fitTick, showTripRoute, isLocked, destination, places]);

  // Smoothly pan & zoom to selected place only when the map is unlocked
  useEffect(() => {
    if (!map || !focusPlace || !hasValidCoords(focusPlace.location)) {
      lastFocusIdRef.current = null;
      return;
    }
    if (isLocked) return;
    if (lastFocusIdRef.current === focusPlace.id) return;
    lastFocusIdRef.current = focusPlace.id;

    map.panTo(focusPlace.location);
    const currentZoom = map.getZoom() ?? 12;
    if (currentZoom < 14) {
      map.setZoom(14);
    }
  }, [map, focusPlace, isLocked]);

  return null;
}

function SidePanelCard({
  place,
  destinationCoords,
  originPlace,
  isSelected,
  onSelect,
}: {
  place: PlaceItem;
  destinationCoords?: LatLng | null;
  originPlace?: PlaceItem | null;
  isSelected: boolean;
  onSelect: (place: PlaceItem) => void;
}) {
  const [showAllHours, setShowAllHours] = useState(false);
  const priceText = formatPriceLevel(place.priceLevel);
  const dirUrl = buildDirectionsUrl(place, originPlace);
  const websiteUrl = sanitizeExternalUrl(place.websiteUri);
  const distanceKm =
    destinationCoords && hasValidCoords(destinationCoords) && hasValidCoords(place.location)
      ? calculateStraightLineKm(destinationCoords, place.location)
      : null;
  const todayHours = place.category === 'restaurant' ? getTodayOpeningHours(place.openingHours) : null;

  const badgeStyle =
    place.category === 'hotel'
      ? 'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/30'
      : place.category === 'restaurant'
        ? 'bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-500/30'
        : 'bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/30';

  const CategoryIcon =
    place.category === 'hotel' ? Hotel : place.category === 'restaurant' ? Utensils : Star;

  const categoryLabel =
    place.category === 'hotel'
      ? 'Hotel'
      : place.category === 'restaurant'
        ? place.primaryType || 'Restaurant'
        : place.primaryType || 'Tourist Attraction';

  return (
    <article
      id={`map-card-${place.id}`}
      onClick={() => onSelect(place)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect(place);
        }
      }}
      className={`p-3.5 rounded-xl border transition-all cursor-pointer text-left ${
        isSelected
          ? 'border-[#FF0000] bg-red-50/60 dark:bg-red-950/20 shadow-sm'
          : 'border-neutral-200 dark:border-[#2A2A2A] bg-white dark:bg-[#161616] hover:border-[#FF0000]/60'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-medium border ${badgeStyle}`}
          >
            <CategoryIcon className="w-3 h-3 shrink-0" />
            <span className="truncate max-w-[160px] capitalize">{categoryLabel}</span>
          </span>
          <h4 className="mt-1.5 font-display text-sm font-semibold text-neutral-950 dark:text-white leading-snug">
            {place.name}
          </h4>
        </div>
        {typeof place.rating === 'number' && (
          <span className="shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-[#242424] text-xs font-semibold text-neutral-900 dark:text-white tabular-nums">
            {place.rating.toFixed(1)}
            <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
          </span>
        )}
      </div>

      {place.address && (
        <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400 line-clamp-2 flex items-start gap-1">
          <MapPin className="w-3 h-3 mt-0.5 shrink-0 text-neutral-400" />
          <span>{place.address}</span>
        </p>
      )}

      <div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-neutral-700 dark:text-neutral-300 tabular-nums">
        {place.userRatingCount ? (
          <span>{place.userRatingCount.toLocaleString('en-IN')} reviews</span>
        ) : null}
        {priceText && <span className="font-medium text-neutral-900 dark:text-neutral-100">{priceText}</span>}
        {distanceKm !== null && (
          <span className="text-neutral-600 dark:text-neutral-400">
            {distanceKm.toFixed(1)} km away
          </span>
        )}
        {typeof place.openNow === 'boolean' && (
          <span
            className={`font-semibold ${
              place.openNow
                ? 'text-emerald-700 dark:text-emerald-400'
                : 'text-red-600 dark:text-red-400'
            }`}
          >
            {place.openNow ? 'Open now' : 'Closed'}
          </span>
        )}
      </div>

      {place.category === 'restaurant' && todayHours && (
        <div className="mt-1.5 text-[11px] text-neutral-600 dark:text-neutral-400">
          <div className="flex items-start gap-1">
            <Clock className="w-3 h-3 mt-0.5 shrink-0" />
            <div className="min-w-0">
              <p className="truncate">{todayHours}</p>
              {place.openingHours && place.openingHours.length > 1 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowAllHours((v) => !v);
                  }}
                  className="text-[11px] font-medium text-[#DC0000] dark:text-[#FF5555] hover:underline mt-0.5 cursor-pointer"
                >
                  {showAllHours ? 'Hide hours' : 'View weekly hours'}
                </button>
              )}
              {showAllHours && place.openingHours && (
                <ul className="mt-1 space-y-0.5 text-[11px] text-neutral-600 dark:text-neutral-400">
                  {place.openingHours.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      <div
        className="mt-2.5 pt-2 border-t border-neutral-100 dark:border-[#262626] flex flex-wrap items-center gap-3 text-xs font-semibold"
        onClick={(e) => e.stopPropagation()}
      >
        {dirUrl && (
          <a
            href={dirUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-[#DC0000] dark:text-[#FF4A4A] hover:underline"
          >
            <Navigation className="w-3.5 h-3.5" />
            Directions
          </a>
        )}
        {websiteUrl && (
          <a
            href={websiteUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline"
          >
            <Globe className="w-3.5 h-3.5" />
            Website
            <ExternalLink className="w-3 h-3" />
          </a>
        )}
      </div>
    </article>
  );
}

interface ExploredState {
  query: string;
  destination: PlaceItem;
  hotels: PlaceItem[];
  restaurants: PlaceItem[];
  attractions: PlaceItem[];
  errors?: Partial<Record<'hotels' | 'restaurants' | 'attractions', string>>;
}

export function MapWorkspace({
  origin,
  destination: tripDestination,
  places: tripPlaces,
  route,
  transportMode = 'Car',
  selectedPlaceId,
  onSelectPlace,
  onRouteComputed,
  isSearching: externalSearching = false,
  mapsApiKeyAvailable,
  theme,
  defaultDestination = 'Hyderabad',
}: MapWorkspaceProps) {
  const [searchInput, setSearchInput] = useState(
    tripDestination?.name || defaultDestination
  );
  const [activeFilter, setActiveFilter] = useState<MapFilter>('stays_dining');
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(null);
  const [explored, setExplored] = useState<ExploredState | null>(null);
  const [isExploring, setIsExploring] = useState(false);
  const [exploreError, setExploreError] = useState<string | null>(null);
  const [lastFailedQuery, setLastFailedQuery] = useState<string | null>(null);
  const [mapAuthError, setMapAuthError] = useState(false);
  const [fitTick, setFitTick] = useState(0);
  const [showTripRoute, setShowTripRoute] = useState(false);
  const [isMapLocked, setIsMapLocked] = useState(true);

  const requestSeqRef = useRef(0);
  const autoLoadedRef = useRef(false);

  useEffect(() => {
    const onAuthError = () => setMapAuthError(true);
    window.addEventListener('gmp-auth-error', onAuthError);
    return () => window.removeEventListener('gmp-auth-error', onAuthError);
  }, []);

  const effectiveSelectedId =
    selectedPlaceId !== undefined ? selectedPlaceId : localSelectedId;

  const handleSelect = useCallback(
    (place: PlaceItem | null) => {
      setLocalSelectedId(place?.id ?? null);
      onSelectPlace?.(place);
    },
    [onSelectPlace]
  );

  // Sync search input when a brand-new trip destination arrives and lock at the drop point showing hotels & restaurants
  useEffect(() => {
    if (tripDestination?.name) {
      setSearchInput(tripDestination.name);
      setExplored(null);
      setShowTripRoute(false);
      setIsMapLocked(true);
      setActiveFilter('stays_dining');
      setExploreError(null);
      setFitTick((t) => t + 1);
    }
  }, [tripDestination?.id, tripDestination?.name]);

  const exploreCity = useCallback(
    async (rawQuery: string) => {
      const clean = rawQuery.trim();
      if (clean.length < 2) {
        setExploreError('Enter at least 2 characters for a city or destination.');
        return;
      }

      const seq = ++requestSeqRef.current;
      setIsExploring(true);
      setExploreError(null);
      setLastFailedQuery(null);
      setSearchInput(clean);
      setShowTripRoute(false);
      handleSelect(null);
      // Clear stale results when switching to a different city so counts & pins never mismatch
      setExplored((prev) =>
        prev && prev.query.toLowerCase() === clean.toLowerCase() ? prev : null
      );

      try {
        const res = await fetch('/api/destination/explore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ destination: clean }),
        });
        const text = await res.text();
        let data: {
          destination?: PlaceItem;
          hotels?: PlaceItem[];
          restaurants?: PlaceItem[];
          attractions?: PlaceItem[];
          errors?: Partial<Record<'hotels' | 'restaurants' | 'attractions', string>>;
          error?: string;
          quotaExceeded?: boolean;
        } = {};
        try {
          data = JSON.parse(text);
        } catch {
          throw new Error(`Server returned an unexpected response (${res.status}).`);
        }

        if (seq !== requestSeqRef.current) return;

        if (!res.ok || !data.destination) {
          if (res.status === 429 || data.quotaExceeded) {
            window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
          }
          setLastFailedQuery(clean);
          setExploreError(data.error || `Could not load places for "${clean}". Please try again.`);
          return;
        }

        setExplored({
          query: clean,
          destination: data.destination,
          hotels: data.hotels ?? [],
          restaurants: data.restaurants ?? [],
          attractions: data.attractions ?? [],
          errors: data.errors,
        });
        if (data.errors && Object.keys(data.errors).length > 0) {
          const failedCats = Object.keys(data.errors).join(', ');
          setLastFailedQuery(clean);
          setExploreError(
            `Some live categories (${failedCats}) could not be loaded for "${clean}". Please retry.`
          );
        }
        setIsMapLocked(true);
        setFitTick((t) => t + 1);
      } catch (err) {
        if (seq !== requestSeqRef.current) return;
        setLastFailedQuery(clean);
        setExploreError(
          err instanceof Error && err.message
            ? `Failed to search "${clean}": ${err.message}`
            : 'Network error while searching destination. Please check your connection and try again.'
        );
      } finally {
        if (seq === requestSeqRef.current) {
          setIsExploring(false);
        }
      }
    },
    [handleSelect]
  );

  // Auto-load a focused default destination (e.g. Hyderabad) when no active trip is loaded,
  // or backfill hotels & restaurants if a generated/saved trip returned zero stays & dining.
  const backfilledTripIdRef = useRef<string | null>(null);
  useEffect(() => {
    if (tripDestination && hasValidCoords(tripDestination.location)) {
      const hasStaysOrDining = tripPlaces.some(
        (p) => (p.category === 'hotel' || p.category === 'restaurant') && hasValidCoords(p.location)
      );
      if (!hasStaysOrDining && backfilledTripIdRef.current !== tripDestination.id) {
        backfilledTripIdRef.current = tripDestination.id;
        void exploreCity(tripDestination.name);
      }
      return;
    }
    if (autoLoadedRef.current) return;
    autoLoadedRef.current = true;
    void exploreCity(defaultDestination);
  }, [tripDestination, tripPlaces, defaultDestination, exploreCity]);

  const activeDestination = explored?.destination ?? tripDestination ?? null;
  const usingExplored = Boolean(explored);
  const canShowTripRoute = Boolean(
    !usingExplored &&
      origin &&
      hasValidCoords(origin.location) &&
      tripDestination &&
      hasValidCoords(tripDestination.location)
  );

  const categorizedPlaces = useMemo(() => {
    if (explored) {
      return {
        hotels: explored.hotels.filter((p) => hasValidCoords(p.location)),
        restaurants: explored.restaurants.filter((p) => hasValidCoords(p.location)),
        attractions: explored.attractions.filter((p) => hasValidCoords(p.location)),
      };
    }
    const hotels: PlaceItem[] = [];
    const restaurants: PlaceItem[] = [];
    const attractions: PlaceItem[] = [];
    for (const p of tripPlaces) {
      if (!hasValidCoords(p.location)) continue;
      if (p.category === 'hotel') hotels.push(p);
      else if (p.category === 'restaurant') restaurants.push(p);
      else if (p.category === 'attraction' || p.category === 'sightseeing') {
        attractions.push(p);
      }
    }
    return { hotels, restaurants, attractions };
  }, [explored, tripPlaces]);

  const allPlacesList = useMemo(
    () => [
      ...categorizedPlaces.hotels,
      ...categorizedPlaces.restaurants,
      ...categorizedPlaces.attractions,
    ],
    [categorizedPlaces]
  );

  const filteredPlaces = useMemo(() => {
    switch (activeFilter) {
      case 'stays_dining':
        return [...categorizedPlaces.hotels, ...categorizedPlaces.restaurants];
      case 'hotels':
        return categorizedPlaces.hotels;
      case 'restaurants':
        return categorizedPlaces.restaurants;
      case 'attractions':
        return categorizedPlaces.attractions;
      case 'all':
      default:
        return allPlacesList;
    }
  }, [activeFilter, categorizedPlaces, allPlacesList]);

  // Clear selection if user switches filter and the selected place is no longer visible
  useEffect(() => {
    if (!effectiveSelectedId) return;
    const stillVisible =
      activeDestination?.id === effectiveSelectedId ||
      (showTripRoute && origin?.id === effectiveSelectedId) ||
      filteredPlaces.some((p) => p.id === effectiveSelectedId);
    if (!stillVisible) {
      handleSelect(null);
    }
  }, [activeFilter, filteredPlaces, activeDestination, origin, showTripRoute, effectiveSelectedId, handleSelect]);

  // Scroll side-panel card into view when a marker is clicked on the map
  useEffect(() => {
    if (!effectiveSelectedId) return;
    const el = document.getElementById(`map-card-${effectiveSelectedId}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [effectiveSelectedId]);

  const markerPlaces = useMemo(() => {
    const out: PlaceItem[] = [];
    const seen = new Set<string>();
    const pushUnique = (item?: PlaceItem | null) => {
      if (!item || !hasValidCoords(item.location) || seen.has(item.id)) return;
      seen.add(item.id);
      out.push(item);
    };
    if (showTripRoute && canShowTripRoute) {
      pushUnique(origin);
    }
    pushUnique(activeDestination);
    for (const p of filteredPlaces) pushUnique(p);
    return out;
  }, [showTripRoute, canShowTripRoute, origin, activeDestination, filteredPlaces]);

  const selectedPlace = useMemo(
    () => markerPlaces.find((p) => p.id === effectiveSelectedId) ?? null,
    [markerPlaces, effectiveSelectedId]
  );

  const filterCounts: Record<MapFilter, number> = {
    stays_dining: categorizedPlaces.hotels.length + categorizedPlaces.restaurants.length,
    hotels: categorizedPlaces.hotels.length,
    restaurants: categorizedPlaces.restaurants.length,
    attractions: categorizedPlaces.attractions.length,
    all: allPlacesList.length,
  };

  const initialCenter: LatLng = hasValidCoords(activeDestination?.location)
    ? activeDestination.location
    : { lat: 17.385, lng: 78.4867 }; // Hyderabad default center (never world zoom)

  const loading = isExploring || externalSearching;

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void exploreCity(searchInput);
  };

  return (
    <div className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] overflow-hidden shadow-sm">
      {/* Destination Search Bar & Quick Cities */}
      <div className="p-4 bg-neutral-50 dark:bg-[#141414] border-b border-neutral-200 dark:border-[#262626] space-y-3">
        <form onSubmit={handleSearchSubmit} className="flex flex-col sm:flex-row gap-2">
          <div className="relative flex-1">
            <Search
              className="w-4 h-4 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search destination city (e.g., Hyderabad, Goa, Bengaluru)..."
              aria-label="Search destination on map"
              className="w-full pl-9 pr-9 py-2.5 rounded-lg border border-neutral-300 dark:border-[#303030] bg-white dark:bg-[#1E1E1E] text-sm text-neutral-950 dark:text-white placeholder:text-neutral-500 focus:outline-none focus:ring-2 focus:ring-[#FF0000]"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                aria-label="Clear destination search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded text-neutral-400 hover:text-neutral-700 dark:hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#FF0000] hover:bg-[#D90000] disabled:opacity-60 text-white text-sm font-semibold whitespace-nowrap shrink-0 transition-colors cursor-pointer"
          >
            {loading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Searching...
              </>
            ) : (
              <>
                <Search className="w-4 h-4" />
                Search
              </>
            )}
          </button>
        </form>

        {/* Quick Destination Chips & Filter Controls */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[11px] font-medium uppercase tracking-wider text-neutral-500 dark:text-neutral-400 mr-1">
              Quick:
            </span>
            {QUICK_DESTINATIONS.map((city) => {
              const isCurrent =
                activeDestination?.name.toLowerCase().includes(city.toLowerCase()) &&
                !showTripRoute;
              return (
                <button
                  key={city}
                  type="button"
                  onClick={() => void exploreCity(city)}
                  disabled={loading}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                    isCurrent
                      ? 'bg-[#FF0000] border-[#FF0000] text-white'
                      : 'bg-white dark:bg-[#1E1E1E] border-neutral-300 dark:border-[#303030] text-neutral-700 dark:text-neutral-200 hover:border-[#FF0000]'
                  }`}
                >
                  {city}
                </button>
              );
            })}
            {usingExplored && tripDestination && (
              <button
                type="button"
                onClick={() => {
                  setExplored(null);
                  setSearchInput(tripDestination.name);
                  setActiveFilter('stays_dining');
                  setIsMapLocked(true);
                  setFitTick((t) => t + 1);
                }}
                className="px-2.5 py-1 rounded-md text-xs font-medium border border-neutral-300 dark:border-[#3A3A3A] text-neutral-800 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-[#2A2A2A] cursor-pointer"
              >
                Back to Trip
              </button>
            )}
          </div>

          <div
            role="group"
            aria-label="Map place filters"
            className="flex flex-wrap items-center gap-1.5"
          >
            {FILTER_OPTIONS.map((opt) => {
              const active = activeFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setActiveFilter(opt.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-semibold border transition-colors whitespace-nowrap cursor-pointer tabular-nums ${
                    active
                      ? 'bg-neutral-950 dark:bg-[#FF0000] border-neutral-950 dark:border-[#FF0000] text-white'
                      : 'bg-white dark:bg-[#1E1E1E] border-neutral-300 dark:border-[#303030] text-neutral-700 dark:text-neutral-300 hover:border-[#FF0000]'
                  }`}
                >
                  {opt.label} ({filterCounts[opt.id]})
                </button>
              );
            })}
          </div>
        </div>

        {exploreError && (
          <div
            role="alert"
            className="px-3 py-2 rounded-lg border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-3"
          >
            <span>{exploreError}</span>
            {lastFailedQuery && !loading && (
              <button
                type="button"
                onClick={() => void exploreCity(lastFailedQuery)}
                className="px-2.5 py-1 rounded bg-[#FF0000] hover:bg-[#D90000] text-white font-semibold shrink-0 cursor-pointer"
              >
                Retry
              </button>
            )}
          </div>
        )}
      </div>

      {/* Active Destination Bar */}
      <div className="px-4 py-2 bg-white dark:bg-[#1A1A1A] border-b border-neutral-200 dark:border-[#262626] flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-neutral-700 dark:text-neutral-300">
          <span className="inline-flex items-center gap-1.5 font-semibold text-neutral-950 dark:text-white">
            <MapPin className="w-3.5 h-3.5 text-[#FF0000]" />
            Drop Point: {activeDestination ? activeDestination.name : 'Select a destination'}
          </span>
          {activeDestination?.address && activeDestination.address !== activeDestination.name && (
            <span className="text-neutral-500 dark:text-neutral-400 truncate max-w-[320px]">
              {activeDestination.address}
            </span>
          )}
          {showTripRoute && route && (
            <span className="text-[#DC0000] dark:text-[#FF5555] font-medium tabular-nums">
              Route: {formatDistanceKm(route.distanceMeters)} · {formatDuration(route.durationSeconds)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {activeDestination && hasValidCoords(activeDestination.location) && !showTripRoute && (
            <button
              type="button"
              onClick={() => {
                setIsMapLocked((prev) => {
                  const next = !prev;
                  if (next) handleSelect(null);
                  return next;
                });
                setFitTick((t) => t + 1);
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border transition-colors cursor-pointer ${
                isMapLocked
                  ? 'bg-[#FF0000]/10 border-[#FF0000]/40 text-[#DC0000] dark:text-[#FF5555] hover:bg-[#FF0000]/20'
                  : 'border-neutral-300 dark:border-[#303030] text-neutral-700 dark:text-neutral-200 hover:border-[#FF0000]'
              }`}
              title={isMapLocked ? 'Click to unlock panning and zooming' : 'Click to lock map at drop point'}
            >
              {isMapLocked ? (
                <>
                  <Lock className="w-3.5 h-3.5" />
                  Locked · Unlock
                </>
              ) : (
                <>
                  <Unlock className="w-3.5 h-3.5" />
                  Lock Drop Point
                </>
              )}
            </button>
          )}
          {canShowTripRoute && (
            <button
              type="button"
              onClick={() => {
                setShowTripRoute((prev) => {
                  const next = !prev;
                  if (!next) {
                    setIsMapLocked(true);
                    setFitTick((t) => t + 1);
                  }
                  return next;
                });
              }}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors cursor-pointer ${
                showTripRoute
                  ? 'bg-[#FF0000] border-[#FF0000] text-white'
                  : 'border-neutral-300 dark:border-[#303030] text-neutral-700 dark:text-neutral-200 hover:border-[#FF0000]'
              }`}
            >
              <Route className="w-3.5 h-3.5" />
              {showTripRoute ? 'Lock Drop Point' : 'Show Trip Route'}
            </button>
          )}
          {activeDestination && hasValidCoords(activeDestination.location) && !showTripRoute && !isMapLocked && (
            <button
              type="button"
              onClick={() => {
                handleSelect(null);
                setFitTick((t) => t + 1);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-neutral-300 dark:border-[#303030] text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:border-[#FF0000] transition-colors cursor-pointer"
            >
              <Compass className="w-3.5 h-3.5" />
              Recenter
            </button>
          )}
        </div>
      </div>

      {/* Main Map + Interactive Side Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12">
        {/* Interactive Destination-Focused Map */}
        <div
          className="relative lg:col-span-8 h-[420px] sm:h-[480px] lg:h-[540px] bg-neutral-900"
          data-testid="google-map-container"
        >
          {mapsApiKeyAvailable ? (
            <GoogleMap
              mapId="DEMO_MAP_ID"
              defaultCenter={initialCenter}
              defaultZoom={12}
              gestureHandling={isMapLocked && !showTripRoute ? 'none' : 'greedy'}
              zoomControl={!(isMapLocked && !showTripRoute)}
              disableDoubleClickZoom={isMapLocked && !showTripRoute}
              keyboardShortcuts={!(isMapLocked && !showTripRoute)}
              cameraControl={false}
              streetViewControl={false}
              mapTypeControl={false}
              fullscreenControl={false}
              clickableIcons={false}
              colorScheme={theme === 'dark' ? 'DARK' : 'LIGHT'}
              internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              className="w-full h-full"
            >
              <DestinationViewportController
                destination={activeDestination}
                places={allPlacesList}
                focusPlace={selectedPlace}
                fitTick={fitTick}
                showTripRoute={showTripRoute && canShowTripRoute}
                isLocked={isMapLocked && !showTripRoute}
              />
              {canShowTripRoute && (
                <ClientRouteOverlay
                  origin={origin}
                  destination={tripDestination}
                  mode={transportMode}
                  enabled={showTripRoute}
                  onComputed={onRouteComputed}
                />
              )}
              {markerPlaces.map((place) => (
                <PlaceMarker
                  key={place.id}
                  place={place}
                  destinationCoords={activeDestination?.location}
                  originPlace={origin}
                  isSelected={place.id === effectiveSelectedId}
                  onSelect={handleSelect}
                />
              ))}
            </GoogleMap>
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center text-center p-6 text-neutral-300">
              <p className="font-display text-lg font-semibold text-white">
                Google Maps Key Missing
              </p>
              <p className="mt-2 text-sm text-neutral-400 max-w-md">
                Configure <code className="font-mono text-xs">VITE_GOOGLE_MAPS_API_KEY</code> in
                Settings &gt; Secrets to load the live map.
              </p>
            </div>
          )}

          {mapAuthError && (
            <div
              role="alert"
              className="absolute top-3 left-3 right-3 z-20 px-3.5 py-2.5 rounded-lg border border-amber-300 dark:border-amber-700/70 bg-amber-50/95 dark:bg-amber-950/90 text-xs text-amber-950 dark:text-amber-100 shadow-md"
            >
              Google Maps JavaScript API could not authorize this domain or quota was reached. Live hotels, restaurants, and Google Maps links remain available in the panel.
            </div>
          )}

          {loading && (
            <div className="absolute inset-0 bg-black/35 backdrop-blur-[1px] flex items-center justify-center pointer-events-none">
              <div className="px-4 py-2.5 rounded-lg bg-[#161616]/95 border border-[#303030] text-white text-xs font-medium inline-flex items-center gap-2 shadow-lg">
                <Loader2 className="w-4 h-4 animate-spin text-[#FF0000]" />
                Loading destination &amp; nearby places...
              </div>
            </div>
          )}
        </div>

        {/* Interactive Side Panel */}
        <aside
          aria-label="Nearby places"
          className="lg:col-span-4 border-t lg:border-t-0 lg:border-l border-neutral-200 dark:border-[#262626] bg-neutral-50/70 dark:bg-[#121212] flex flex-col h-[420px] lg:h-[540px]"
        >
          <div className="px-4 py-3 border-b border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#181818] flex items-center justify-between gap-2 shrink-0">
            <div>
              <h3 className="font-display text-sm font-semibold text-neutral-950 dark:text-white">
                {activeFilter === 'stays_dining'
                  ? 'Hotels & Restaurants'
                  : activeFilter === 'hotels'
                    ? 'Nearby Hotels'
                    : activeFilter === 'restaurants'
                      ? 'Nearby Restaurants'
                      : activeFilter === 'attractions'
                        ? 'Tourist Attractions'
                        : 'Nearby Places'}
              </h3>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400 tabular-nums">
                {filteredPlaces.length} results
                {activeDestination ? ` near ${activeDestination.name}` : ''}
              </p>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto scrollbar-thin p-3 space-y-2.5">
            {loading ? (
              Array.from({ length: 4 }).map((_, i) => (
                <div
                  key={i}
                  className="p-3.5 rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#181818] animate-pulse space-y-2"
                >
                  <div className="h-4 w-20 rounded bg-neutral-200 dark:bg-[#2A2A2A]" />
                  <div className="h-4 w-3/4 rounded bg-neutral-200 dark:bg-[#2A2A2A]" />
                  <div className="h-3 w-full rounded bg-neutral-200 dark:bg-[#2A2A2A]" />
                  <div className="h-3 w-1/2 rounded bg-neutral-200 dark:bg-[#2A2A2A]" />
                </div>
              ))
            ) : filteredPlaces.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center p-6 text-neutral-500 dark:text-neutral-400">
                <MapPin className="w-7 h-7 mb-2 text-neutral-400" />
                <p className="text-sm font-medium text-neutral-800 dark:text-neutral-200">
                  {exploreError ||
                  (activeFilter === 'hotels' && explored?.errors?.hotels) ||
                  (activeFilter === 'restaurants' && explored?.errors?.restaurants) ||
                  (activeFilter === 'attractions' && explored?.errors?.attractions)
                    ? 'Unable to load places'
                    : 'No places found'}
                </p>
                <p className="mt-1 text-xs">
                  {activeFilter === 'hotels' && explored?.errors?.hotels
                    ? explored.errors.hotels
                    : activeFilter === 'restaurants' && explored?.errors?.restaurants
                      ? explored.errors.restaurants
                      : activeFilter === 'attractions' && explored?.errors?.attractions
                        ? explored.errors.attractions
                        : exploreError
                          ? exploreError
                          : 'Search a city above or switch filters to explore nearby hotels, restaurants, and attractions.'}
                </p>
                {(exploreError || (explored?.errors && Object.keys(explored.errors).length > 0)) && (
                  <button
                    type="button"
                    onClick={() => void exploreCity(lastFailedQuery || searchInput || defaultDestination)}
                    className="mt-3 px-3.5 py-1.5 rounded-md bg-[#FF0000] hover:bg-[#D90000] text-white text-xs font-semibold cursor-pointer"
                  >
                    Retry Search
                  </button>
                )}
              </div>
            ) : (
              filteredPlaces.map((place) => (
                <SidePanelCard
                  key={place.id}
                  place={place}
                  destinationCoords={activeDestination?.location}
                  originPlace={origin}
                  isSelected={place.id === effectiveSelectedId}
                  onSelect={handleSelect}
                />
              ))
            )}
          </div>
        </aside>
      </div>

      {/* Color-Coded Marker Legend */}
      <div className="px-4 py-2.5 border-t border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#181818] flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-neutral-600 dark:text-neutral-400">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#FF0000]" aria-hidden="true" />
          D · Drop Point
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#2563EB]" aria-hidden="true" />
          H · Hotels
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-full bg-[#EA580C]" aria-hidden="true" />
          R · Restaurants
        </span>
        {(activeFilter === 'attractions' || activeFilter === 'all') && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#DC2626]" aria-hidden="true" />
            ★ · Tourist Attractions
          </span>
        )}
        {showTripRoute && canShowTripRoute && (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#111111] border border-neutral-400" aria-hidden="true" />
            A · Trip Origin
          </span>
        )}
      </div>
    </div>
  );
}
