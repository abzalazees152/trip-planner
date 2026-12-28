import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useAdvancedMarkerRef,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { ExternalLink, Loader2, Navigation, Search } from 'lucide-react';
import type { LatLng, PlaceItem, RouteInfo, TransportMode } from '../types/trip';
import {
  formatDistanceKm,
  formatDuration,
  mapTransportToJsSdkMode,
  sanitizeExternalUrl,
} from '../utils/tripMath';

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
}

type CategoryFilter = 'all' | 'attraction' | 'hotel' | 'restaurant' | 'sightseeing';

function hasValidCoords(loc?: LatLng | null): loc is LatLng {
  return Boolean(
    loc &&
      Number.isFinite(loc.lat) &&
      Number.isFinite(loc.lng) &&
      !(loc.lat === 0 && loc.lng === 0)
  );
}

const PIN_STYLES: Record<
  PlaceItem['category'],
  { bg: string; border: string; glyph: string; label: string }
> = {
  origin: { bg: '#111111', border: '#FFFFFF', glyph: '#FFFFFF', label: 'A' },
  destination: { bg: '#FF0000', border: '#FFFFFF', glyph: '#FFFFFF', label: 'B' },
  attraction: { bg: '#D90429', border: '#FFFFFF', glyph: '#FFFFFF', label: '★' },
  sightseeing: { bg: '#991B1B', border: '#FFFFFF', glyph: '#FFFFFF', label: 'S' },
  hotel: { bg: '#1F2937', border: '#FFFFFF', glyph: '#FFFFFF', label: 'H' },
  restaurant: { bg: '#B45309', border: '#FFFFFF', glyph: '#FFFFFF', label: 'R' },
};

function PlaceMarker({
  place,
  isSelected,
  onSelect,
}: {
  place: PlaceItem;
  isSelected: boolean;
  onSelect: (p: PlaceItem | null) => void;
}) {
  const [markerRef, marker] = useAdvancedMarkerRef();
  const style = PIN_STYLES[place.category] ?? PIN_STYLES.attraction;
  const mapsUrl = sanitizeExternalUrl(place.googleMapsUri);
  const dirUrl = sanitizeExternalUrl(place.directionsUri);

  return (
    <>
      <AdvancedMarker
        ref={markerRef}
        position={place.location}
        title={place.name}
        zIndex={isSelected ? 100 : place.category === 'destination' || place.category === 'origin' ? 80 : 10}
        onClick={() => onSelect(place)}
      >
        <Pin
          background={style.bg}
          borderColor={style.border}
          glyphColor={style.glyph}
          glyphText={style.label}
          scale={isSelected ? 1.25 : place.category === 'destination' || place.category === 'origin' ? 1.15 : 0.95}
        />
      </AdvancedMarker>

      {isSelected && marker && (
        <InfoWindow
          anchor={marker}
          maxWidth={260}
          onCloseClick={() => onSelect(null)}
        >
          <div className="p-1 text-neutral-900">
            <p className="font-semibold text-sm leading-snug">{place.name}</p>
            <p className="text-xs text-neutral-600 mt-1">{place.address}</p>
            {typeof place.rating === 'number' && (
              <p className="text-xs font-medium text-neutral-800 mt-1.5 tabular-nums">
                {place.rating.toFixed(1)} ★
                {place.userRatingCount ? ` (${place.userRatingCount.toLocaleString('en-IN')})` : ''}
              </p>
            )}
            <div className="mt-2.5 flex items-center gap-3 text-xs font-semibold">
              {mapsUrl && (
                <a
                  href={mapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[#CC0000] hover:underline"
                >
                  Open in Maps
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
              {dirUrl && (
                <a
                  href={dirUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-neutral-800 hover:underline"
                >
                  Directions
                  <Navigation className="w-3 h-3" />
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
  onComputed,
}: {
  origin?: PlaceItem | null;
  destination?: PlaceItem | null;
  mode: TransportMode;
  onComputed?: (distanceMeters: number, durationSeconds: number) => void;
}) {
  const map = useMap();
  const routesLib = useMapsLibrary('routes');
  const polylinesRef = useRef<google.maps.Polyline[]>([]);
  const lastKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{
    key: string;
    promise: ReturnType<typeof google.maps.routes.Route.computeRoutes>;
  } | null>(null);
  const onComputedRef = useRef(onComputed);

  useEffect(() => {
    onComputedRef.current = onComputed;
  });

  const originKey = hasValidCoords(origin?.location)
    ? `${origin.location.lat},${origin.location.lng}`
    : origin?.name?.trim() || '';
  const destKey = hasValidCoords(destination?.location)
    ? `${destination.location.lat},${destination.location.lng}`
    : destination?.name?.trim() || '';
  const sdkMode = mapTransportToJsSdkMode(mode);

  useEffect(() => {
    if (!originKey || !destKey || !routesLib || !map) {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      return;
    }

    const requestKey = `${originKey}->${destKey}:${sdkMode}`;
    if (lastKeyRef.current === requestKey) {
      polylinesRef.current.forEach((p) => {
        if (p.getMap() !== map) p.setMap(map);
      });
      return;
    }

    let cancelled = false;
    const originInput: string | google.maps.LatLngLiteral = hasValidCoords(origin?.location)
      ? origin.location
      : originKey;
    const destInput: string | google.maps.LatLngLiteral = hasValidCoords(destination?.location)
      ? destination.location
      : destKey;

    let activePromise: ReturnType<typeof google.maps.routes.Route.computeRoutes>;
    if (inFlightRef.current?.key === requestKey) {
      activePromise = inFlightRef.current.promise;
    } else {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
      const effectiveMode =
        sdkMode === 'TRANSIT'
          ? ('DRIVING' as google.maps.TravelModeString)
          : (sdkMode as google.maps.TravelModeString);

      activePromise = routesLib.Route.computeRoutes({
        origin: originInput,
        destination: destInput,
        travelMode: effectiveMode,
        fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
      });
      inFlightRef.current = { key: requestKey, promise: activePromise };
    }

    activePromise
      .then(({ routes }) => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) inFlightRef.current = null;
        lastKeyRef.current = requestKey;

        const primary = routes?.[0];
        if (!primary) return;

        const newPolylines = primary.createPolylines();
        newPolylines.forEach((polyline: google.maps.Polyline) => {
          polyline.setOptions({
            strokeColor: '#FF0000',
            strokeWeight: 5,
            strokeOpacity: 0.9,
          });
          polyline.setMap(map);
        });
        polylinesRef.current = newPolylines;

        if (primary.viewport) {
          map.fitBounds(primary.viewport, 48);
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
        if (inFlightRef.current?.key === requestKey) inFlightRef.current = null;
        lastKeyRef.current = requestKey;
        const msg = String(err);
        if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429') || msg.includes('OVER_QUERY_LIMIT')) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [map, routesLib, originKey, destKey, sdkMode]);

  useEffect(() => {
    return () => {
      polylinesRef.current.forEach((p) => p.setMap(null));
      polylinesRef.current = [];
    };
  }, []);

  return null;
}

function MapViewportController({
  focusPlace,
  points,
}: {
  focusPlace?: PlaceItem | null;
  points: PlaceItem[];
}) {
  const map = useMap();
  const focusId = focusPlace?.id ?? '';

  useEffect(() => {
    if (!map) return;
    if (focusPlace && hasValidCoords(focusPlace.location)) {
      map.panTo(focusPlace.location);
      map.setZoom(14);
      return;
    }
    const valid = points.filter((p) => hasValidCoords(p.location));
    if (valid.length === 1) {
      map.panTo(valid[0].location);
      map.setZoom(12);
    } else if (valid.length > 1 && typeof google !== 'undefined' && google.maps?.LatLngBounds) {
      const bounds = new google.maps.LatLngBounds();
      valid.forEach((p) => bounds.extend(p.location));
      map.fitBounds(bounds, 56);
    }
  }, [map, focusId, points.length]);

  return null;
}

export function MapWorkspace({
  origin,
  destination,
  places,
  route,
  transportMode = 'Car',
  selectedPlaceId,
  onSelectPlace,
  onRouteComputed,
  onSearchDestination,
  isSearching = false,
  mapsApiKeyAvailable,
  theme,
}: MapWorkspaceProps) {
  const [filter, setFilter] = useState<CategoryFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(null);

  const effectiveSelectedId = selectedPlaceId !== undefined ? selectedPlaceId : localSelectedId;
  const handleSelect = (place: PlaceItem | null) => {
    setLocalSelectedId(place?.id ?? null);
    onSelectPlace?.(place);
  };

  const markerPlaces = useMemo(() => {
    const out: PlaceItem[] = [];
    if (origin && hasValidCoords(origin.location)) out.push(origin);
    if (destination && hasValidCoords(destination.location)) out.push(destination);
    for (const p of places) {
      if (!hasValidCoords(p.location)) continue;
      if (filter !== 'all' && p.category !== filter) continue;
      out.push(p);
    }
    return out;
  }, [origin, destination, places, filter]);

  const defaultCenter: LatLng = useMemo(() => {
    if (destination && hasValidCoords(destination.location)) return destination.location;
    if (origin && hasValidCoords(origin.location)) return origin.location;
    const first = markerPlaces[0];
    return first ? first.location : { lat: 17.385, lng: 78.4867 };
  }, [origin, destination, markerPlaces]);

  const selectedPlace = useMemo(
    () => markerPlaces.find((p) => p.id === effectiveSelectedId) ?? null,
    [markerPlaces, effectiveSelectedId]
  );

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (searchQuery.trim() && onSearchDestination) {
      onSearchDestination(searchQuery.trim());
    }
  };

  return (
    <div className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] overflow-hidden">
      {/* Map Toolbar */}
      <div className="p-4 border-b border-neutral-200 dark:border-[#262626] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter map markers">
          {(
            [
              { id: 'all', label: 'All Stops' },
              { id: 'attraction', label: 'Attractions' },
              { id: 'hotel', label: 'Hotels' },
              { id: 'restaurant', label: 'Restaurants' },
              { id: 'sightseeing', label: 'Sightseeing' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                filter === tab.id
                  ? 'bg-[#FF0000] text-white'
                  : 'bg-neutral-100 dark:bg-[#121212] text-neutral-700 dark:text-neutral-300 hover:bg-neutral-200 dark:hover:bg-[#262626]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {onSearchDestination && (
          <form onSubmit={handleSearchSubmit} className="flex items-center gap-2">
            <div className="relative flex-1 sm:w-56">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search destination on map…"
                aria-label="Search destination on map"
                className="w-full pl-8 pr-3 py-1.5 rounded-md border border-neutral-300 dark:border-[#303030] bg-white dark:bg-[#121212] text-xs text-neutral-950 dark:text-white focus:border-[#FF0000]"
              />
            </div>
            <button
              type="submit"
              disabled={isSearching || !searchQuery.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-neutral-950 dark:bg-white text-white dark:text-neutral-950 text-xs font-semibold whitespace-nowrap disabled:opacity-50 cursor-pointer"
            >
              {isSearching && <Loader2 className="w-3 h-3 animate-spin" />}
              Search Destination
            </button>
          </form>
        )}
      </div>

      {/* Route Summary Bar */}
      {route && (
        <div className="px-4 py-2.5 bg-neutral-50 dark:bg-[#151515] border-b border-neutral-200 dark:border-[#262626] flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-neutral-700 dark:text-neutral-300 tabular-nums">
          <span className="font-semibold text-neutral-950 dark:text-white">
            {route.originLabel.split(',')[0]} → {route.destinationLabel.split(',')[0]}
          </span>
          <span aria-hidden="true">·</span>
          <span>Distance: {formatDistanceKm(route.distanceMeters)}</span>
          <span aria-hidden="true">·</span>
          <span>Duration: {formatDuration(route.durationSeconds)}</span>
          <span aria-hidden="true">·</span>
          <span>Mode: {route.mode}</span>
        </div>
      )}

      {/* Map Viewport (explicit height prevents 0x0 collapse) */}
      <div className="relative w-full h-[460px] bg-neutral-900" data-testid="google-map-container">
        {mapsApiKeyAvailable ? (
          <GoogleMap
            mapId="DEMO_MAP_ID"
            defaultCenter={defaultCenter}
            defaultZoom={markerPlaces.length > 1 ? 8 : 11}
            gestureHandling="greedy"
            colorScheme={theme === 'dark' ? 'DARK' : 'LIGHT'}
            disableDefaultUI={false}
            streetViewControl={false}
            mapTypeControl={false}
            internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
            className="w-full h-full"
          >
            <MapViewportController focusPlace={selectedPlace} points={markerPlaces} />
            {origin && destination && (
              <ClientRouteOverlay
                origin={origin}
                destination={destination}
                mode={transportMode}
                onComputed={onRouteComputed}
              />
            )}
            {markerPlaces.map((place) => (
              <PlaceMarker
                key={place.id}
                place={place}
                isSelected={place.id === effectiveSelectedId}
                onSelect={handleSelect}
              />
            ))}
          </GoogleMap>
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center text-center p-6 text-neutral-300">
            <p className="font-display text-lg font-semibold text-white">Google Maps Key Missing</p>
            <p className="mt-2 text-sm text-neutral-400 max-w-md">
              Configure <code className="font-mono text-xs">VITE_GOOGLE_MAPS_API_KEY</code> in Settings &gt; Secrets to load the interactive Google Map.
            </p>
          </div>
        )}
      </div>

      {/* Legend Row */}
      <div className="px-4 py-2.5 border-t border-neutral-200 dark:border-[#262626] flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-neutral-600 dark:text-neutral-400">
        <span>A · Origin</span>
        <span>B · Destination</span>
        <span>★ · Attractions</span>
        <span>S · Sightseeing</span>
        <span>H · Hotels</span>
        <span>R · Restaurants</span>
      </div>
    </div>
  );
}
