import { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  GitBranch,
  Navigation,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { GeneratedTrip } from '../types/trip';
import {
  MST_PRESETS,
  QUICK_ADD_CITIES,
  ROAD_ESTIMATE_FACTOR,
  buildGoogleMapsMultiStopUrl,
  computeMinimumSpanningTree,
  extractNodesFromTrip,
  projectNodesToSvg,
  type MstAlgorithm,
  type MstNode,
} from '../utils/mst';
import { sanitizeExternalUrl } from '../utils/tripMath';

interface MstRoutePanelProps {
  trip?: GeneratedTrip | null;
  standalone?: boolean;
  onPlanTrip?: () => void;
}

const SVG_WIDTH = 800;
const SVG_HEIGHT = 440;
const SVG_PADDING = 66;

function formatKm(km: number): string {
  if (!Number.isFinite(km) || km <= 0) return '0 km';
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km).toLocaleString('en-IN')} km`;
}

export function MstRoutePanel({
  trip = null,
  standalone = false,
  onPlanTrip,
}: MstRoutePanelProps) {
  const tripNodes = useMemo(() => (trip ? extractNodesFromTrip(trip, 8) : []), [trip]);
  const hasTripStops = tripNodes.length >= 2;

  const [selectedPresetId, setSelectedPresetId] = useState<string>(() =>
    hasTripStops ? 'active-trip' : MST_PRESETS[1].id
  );
  const [nodes, setNodes] = useState<MstNode[]>(() =>
    hasTripStops ? tripNodes : MST_PRESETS[1].nodes
  );
  const [algorithm, setAlgorithm] = useState<MstAlgorithm>('kruskal');
  const [useRoadEstimate, setUseRoadEstimate] = useState(true);
  const [showAllEdges, setShowAllEdges] = useState(true);
  const [startNodeId, setStartNodeId] = useState<string>(() =>
    hasTripStops ? tripNodes[0]?.id ?? '' : MST_PRESETS[1].nodes[0].id
  );
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [cityToAddId, setCityToAddId] = useState<string>(QUICK_ADD_CITIES[0].id);
  const [customName, setCustomName] = useState('');
  const [customLat, setCustomLat] = useState('');
  const [customLng, setCustomLng] = useState('');
  const [addError, setAddError] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  // Sync automatically when a brand-new trip is loaded
  useEffect(() => {
    if (hasTripStops && !standalone) {
      setSelectedPresetId('active-trip');
      setNodes(tripNodes);
      setStartNodeId(tripNodes[0].id);
    }
  }, [hasTripStops, standalone, trip?.id]);

  const roadFactor = useRoadEstimate ? ROAD_ESTIMATE_FACTOR : 1;

  const result = useMemo(
    () =>
      computeMinimumSpanningTree(nodes, {
        algorithm,
        startNodeId,
        roadFactor,
      }),
    [nodes, algorithm, startNodeId, roadFactor]
  );

  // Step playback state (defaults to showing the completed MST)
  const [activeStepIndex, setActiveStepIndex] = useState<number>(Math.max(0, result.steps.length - 1));

  useEffect(() => {
    setIsPlaying(false);
    setActiveStepIndex(Math.max(0, result.steps.length - 1));
  }, [result.steps.length, algorithm, selectedPresetId, nodes.length, roadFactor, startNodeId]);

  useEffect(() => {
    if (!isPlaying) return;
    if (result.steps.length === 0) {
      setIsPlaying(false);
      return;
    }
    const timer = window.setInterval(() => {
      setActiveStepIndex((curr) => {
        if (curr >= result.steps.length - 1) {
          setIsPlaying(false);
          return curr;
        }
        return curr + 1;
      });
    }, 950);
    return () => window.clearInterval(timer);
  }, [isPlaying, result.steps.length]);

  const projectedNodes = useMemo(
    () => projectNodesToSvg(result.nodes, SVG_WIDTH, SVG_HEIGHT, SVG_PADDING),
    [result.nodes]
  );
  const projectedMap = useMemo(
    () => new Map(projectedNodes.map((p) => [p.id, p])),
    [projectedNodes]
  );

  const traversalOrderMap = useMemo(
    () => new Map(result.traversalOrder.map((stop) => [stop.node.id, stop.order])),
    [result.traversalOrder]
  );

  const currentStep = result.steps[activeStepIndex] ?? null;
  const visibleMstEdgeIds = useMemo(() => {
    if (!currentStep) return new Set<string>();
    return new Set(currentStep.acceptedEdgeIds);
  }, [currentStep]);

  const skippedUpToCurrentIds = useMemo(() => {
    const out = new Set<string>();
    for (let i = 0; i <= activeStepIndex && i < result.steps.length; i++) {
      if (result.steps[i].decision === 'skipped_cycle') {
        out.add(result.steps[i].edge.id);
      }
    }
    return out;
  }, [activeStepIndex, result.steps]);

  const googleMapsUrl = useMemo(
    () => sanitizeExternalUrl(buildGoogleMapsMultiStopUrl(result.traversalOrder) ?? undefined),
    [result.traversalOrder]
  );

  const handleSelectPreset = (presetId: string) => {
    setSelectedPresetId(presetId);
    setAddError(null);
    setHoveredNodeId(null);
    if (presetId === 'active-trip' && hasTripStops) {
      setNodes(tripNodes);
      setStartNodeId(tripNodes[0].id);
      return;
    }
    const found = MST_PRESETS.find((p) => p.id === presetId);
    if (found) {
      setNodes(found.nodes);
      setStartNodeId(found.nodes[0].id);
    }
  };

  const handleAddQuickCity = () => {
    setAddError(null);
    const city = QUICK_ADD_CITIES.find((c) => c.id === cityToAddId);
    if (!city) return;
    if (nodes.some((n) => n.id === city.id || n.name.toLowerCase() === city.name.toLowerCase())) {
      setAddError(`${city.name} is already included in this graph.`);
      return;
    }
    if (nodes.length >= 12) {
      setAddError('You can plot up to 12 stops at once for clear visualization.');
      return;
    }
    setNodes((prev) => [...prev, city]);
  };

  const handleAddCustomStop = (e: React.FormEvent) => {
    e.preventDefault();
    setAddError(null);
    const cleanName = customName.trim();
    const lat = Number(customLat);
    const lng = Number(customLng);
    if (cleanName.length < 2) {
      setAddError('Enter a stop name (at least 2 characters).');
      return;
    }
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      setAddError('Enter valid latitude (-90 to 90) and longitude (-180 to 180).');
      return;
    }
    if (nodes.length >= 12) {
      setAddError('You can plot up to 12 stops at once for clear visualization.');
      return;
    }
    const newStop: MstNode = {
      id: `custom-${Date.now()}`,
      name: cleanName,
      category: 'city',
      location: { lat, lng },
    };
    setNodes((prev) => [...prev, newStop]);
    setCustomName('');
    setCustomLat('');
    setCustomLng('');
  };

  const handleRemoveNode = (id: string) => {
    if (nodes.length <= 2) {
      setAddError('Keep at least 2 stops to compute a minimum spanning tree.');
      return;
    }
    setAddError(null);
    const next = nodes.filter((n) => n.id !== id);
    setNodes(next);
    if (startNodeId === id) {
      setStartNodeId(next[0].id);
    }
  };

  const handleTogglePlay = () => {
    if (result.steps.length === 0) return;
    if (isPlaying) {
      setIsPlaying(false);
      return;
    }
    if (activeStepIndex >= result.steps.length - 1) {
      setActiveStepIndex(0);
    }
    setIsPlaying(true);
  };

  const availableQuickCities = QUICK_ADD_CITIES.filter(
    (c) => !nodes.some((n) => n.id === c.id || n.name.toLowerCase() === c.name.toLowerCase())
  );

  const activePresetMeta =
    selectedPresetId === 'active-trip' && trip
      ? {
          label: `Trip Stops (${trip.form.destination})`,
          description: `Minimum network connecting ${result.nodes.length} real stops from your generated trip.`,
        }
      : MST_PRESETS.find((p) => p.id === selectedPresetId) ?? MST_PRESETS[0];

  const isComplete = activeStepIndex >= result.steps.length - 1;
  const glossyRedBtn =
    'bg-gradient-to-br from-[#FF2A2A] via-[#E60000] to-[#8F0000] text-white font-semibold ring-1 ring-white/25 shadow-[0_6px_16px_-4px_rgba(255,0,0,0.55)] transition-all duration-200 hover:scale-[1.03] hover:shadow-[0_8px_20px_-4px_rgba(255,0,0,0.75)] active:scale-95 cursor-pointer';

  const content = (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] p-6">
        <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
          <div className="max-w-3xl">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-[#DC0000] dark:text-[#FF4A4A]">
              <GitBranch className="w-3.5 h-3.5" />
              Minimum Spanning Tree (MST) Route Optimizer
            </p>
            <h1
              className={`mt-1.5 font-display font-bold tracking-tight text-neutral-950 dark:text-white ${
                standalone ? 'text-2xl sm:text-3xl' : 'text-xl sm:text-2xl'
              }`}
            >
              Find the Minimum Travelling Route
            </h1>
            <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-300 leading-relaxed">
              Connects every destination with the shortest total travel distance and zero redundant loops using{' '}
              <span className="font-semibold text-neutral-950 dark:text-white">
                {algorithm === 'kruskal' ? "Kruskal's algorithm (Union-Find)" : "Prim's algorithm (greedy tree growth)"}
              </span>
              .
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {googleMapsUrl && (
              <a
                href={googleMapsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs whitespace-nowrap ${glossyRedBtn}`}
              >
                <Navigation className="w-3.5 h-3.5" />
                Open in Google Maps
                <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {standalone && onPlanTrip && (
              <button
                type="button"
                onClick={onPlanTrip}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-neutral-300 dark:border-[#323232] bg-white dark:bg-[#121212] hover:border-[#FF0000] text-neutral-900 dark:text-white text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                Plan Full Trip
              </button>
            )}
          </div>
        </div>

        {/* Summary Metrics */}
        <div className="mt-6 pt-5 border-t border-neutral-200 dark:border-[#2A2A2A] grid grid-cols-2 lg:grid-cols-4 gap-5 tabular-nums">
          <div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">MST Total Distance</p>
            <p className="mt-1 font-display text-2xl font-bold text-[#DC0000] dark:text-[#FF4A4A]">
              {formatKm(result.mstTotalKm)}
            </p>
            <p className="text-xs mt-0.5 text-neutral-500 dark:text-neutral-400">
              {useRoadEstimate ? 'Est. road network' : 'Straight-line distance'}
            </p>
          </div>
          <div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">Connections Used</p>
            <p className="mt-1 font-display text-2xl font-bold text-neutral-950 dark:text-white">
              {result.mstEdges.length} / {result.allEdges.length}
            </p>
            <p className="text-xs mt-0.5 text-neutral-500 dark:text-neutral-400">
              Exactly V − 1 edges ({result.nodes.length} stops)
            </p>
          </div>
          <div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">Saved vs All Pairs</p>
            <p className="mt-1 font-display text-2xl font-bold text-emerald-700 dark:text-emerald-400">
              {formatKm(result.savedVsCompleteKm)}
            </p>
            <p className="text-xs mt-0.5 text-neutral-500 dark:text-neutral-400">
              Complete graph: {formatKm(result.completeGraphTotalKm)}
            </p>
          </div>
          <div>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              {result.savedVsOriginalKm >= 0 ? 'Saved vs List Order' : 'Direct Path vs MST'}
            </p>
            <p className="mt-1 font-display text-2xl font-bold text-neutral-950 dark:text-white">
              {result.savedVsOriginalKm >= 0
                ? `${formatKm(result.savedVsOriginalKm)} (${result.savedVsOriginalPct}%)`
                : formatKm(result.originalOrderTotalKm)}
            </p>
            <p className="text-xs mt-0.5 text-neutral-500 dark:text-neutral-400">
              Visiting order est.: {formatKm(result.traversalTotalKm)}
            </p>
          </div>
        </div>

        {/* Presets & Algorithm Controls */}
        <div className="mt-5 pt-4 border-t border-neutral-100 dark:border-[#242424] flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {hasTripStops && (
              <button
                type="button"
                onClick={() => handleSelectPreset('active-trip')}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                  selectedPresetId === 'active-trip'
                    ? 'bg-[#FF0000] border-[#FF0000] text-white'
                    : 'bg-neutral-50 dark:bg-[#141414] border-neutral-300 dark:border-[#303030] text-neutral-700 dark:text-neutral-300 hover:border-[#FF0000]'
                }`}
              >
                Active Trip ({tripNodes.length})
              </button>
            )}
            {MST_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                onClick={() => handleSelectPreset(preset.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                  selectedPresetId === preset.id
                    ? 'bg-[#FF0000] border-[#FF0000] text-white'
                    : 'bg-neutral-50 dark:bg-[#141414] border-neutral-300 dark:border-[#303030] text-neutral-700 dark:text-neutral-300 hover:border-[#FF0000]'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Algorithm switch */}
            <div
              role="group"
              aria-label="MST algorithm"
              className="inline-flex rounded-lg p-0.5 bg-neutral-100 dark:bg-[#121212] border border-neutral-200 dark:border-[#2E2E2E]"
            >
              {(['kruskal', 'prim'] as const).map((alg) => (
                <button
                  key={alg}
                  type="button"
                  aria-pressed={algorithm === alg}
                  onClick={() => setAlgorithm(alg)}
                  className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                    algorithm === alg
                      ? 'bg-neutral-950 dark:bg-[#FF0000] text-white'
                      : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-950 dark:hover:text-white'
                  }`}
                >
                  {alg === 'kruskal' ? "Kruskal's" : "Prim's"}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => setUseRoadEstimate((v) => !v)}
              className="px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-[#303030] bg-white dark:bg-[#141414] text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:border-[#FF0000] cursor-pointer"
            >
              {useRoadEstimate ? 'Road Est. (×1.22)' : 'Straight-Line'}
            </button>

            <button
              type="button"
              onClick={() => setShowAllEdges((v) => !v)}
              className="px-3 py-1.5 rounded-lg border border-neutral-300 dark:border-[#303030] bg-white dark:bg-[#141414] text-xs font-medium text-neutral-700 dark:text-neutral-300 hover:border-[#FF0000] cursor-pointer"
            >
              {showAllEdges ? 'Hide Other Edges' : 'Show All Edges'}
            </button>
          </div>
        </div>
      </div>

      {/* Main Graph + Step Controls & Traversal Order */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Interactive SVG Graph Visualizer */}
        <div className="lg:col-span-8 rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-neutral-200 dark:border-[#262626] flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-bold text-neutral-950 dark:text-white">
                {activePresetMeta.label}
              </h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                {activePresetMeta.description}
              </p>
            </div>
            <div className="flex items-center gap-3 text-[11px] text-neutral-600 dark:text-neutral-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3.5 h-0.5 bg-[#FF0000] rounded-full" />
                MST Edge
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3.5 h-0.5 border-t border-dashed border-amber-500" />
                Checking
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3.5 h-0.5 border-t border-dashed border-neutral-400 dark:border-neutral-600" />
                Skipped / Other
              </span>
            </div>
          </div>

          <div className="relative bg-[#FAFAFA] dark:bg-[#111111] p-2 sm:p-4">
            <svg
              viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
              className="w-full h-auto block select-none"
              role="img"
              aria-label={`Minimum Spanning Tree graph for ${activePresetMeta.label} with total distance ${formatKm(result.mstTotalKm)}`}
            >
              <defs>
                <pattern
                  id="mst-grid"
                  width="40"
                  height="40"
                  patternUnits="userSpaceOnUse"
                >
                  <path
                    d="M 40 0 L 0 0 0 40"
                    fill="none"
                    stroke="currentColor"
                    strokeOpacity="0.06"
                    strokeWidth="1"
                  />
                </pattern>
                <filter id="mst-glow" x="-20%" y="-20%" width="140%" height="140%">
                  <feDropShadow dx="0" dy="0" stdDeviation="2.5" floodColor="#FF0000" floodOpacity="0.65" />
                </filter>
              </defs>

              <rect
                x="0"
                y="0"
                width={SVG_WIDTH}
                height={SVG_HEIGHT}
                rx="12"
                fill="url(#mst-grid)"
                className="text-neutral-900 dark:text-white"
              />

              {/* Non-MST / Background Edges */}
              {showAllEdges &&
                result.allEdges.map((edge) => {
                  if (visibleMstEdgeIds.has(edge.id)) return null;
                  const a = projectedMap.get(edge.from);
                  const b = projectedMap.get(edge.to);
                  if (!a || !b) return null;
                  const isActive = currentStep?.edge.id === edge.id;
                  const isSkipped = skippedUpToCurrentIds.has(edge.id);
                  const isConnectedHover =
                    hoveredNodeId !== null && (edge.from === hoveredNodeId || edge.to === hoveredNodeId);

                  return (
                    <line
                      key={edge.id}
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      stroke={
                        isActive
                          ? '#F59E0B'
                          : isSkipped
                            ? '#737373'
                            : isConnectedHover
                              ? '#DC2626'
                              : '#9CA3AF'
                      }
                      strokeOpacity={isActive ? 0.95 : isSkipped ? 0.45 : isConnectedHover ? 0.45 : 0.22}
                      strokeWidth={isActive ? 3.5 : isSkipped ? 1.5 : 1.15}
                      strokeDasharray={isActive ? '6 4' : '4 5'}
                    />
                  );
                })}

              {/* Accepted MST Edges */}
              {result.mstEdges.map((edge) => {
                if (!visibleMstEdgeIds.has(edge.id)) return null;
                const a = projectedMap.get(edge.from);
                const b = projectedMap.get(edge.to);
                if (!a || !b) return null;
                const isCurrent = currentStep?.edge.id === edge.id;
                const isConnectedHover =
                  hoveredNodeId === null || edge.from === hoveredNodeId || edge.to === hoveredNodeId;
                const mx = (a.x + b.x) / 2;
                const my = (a.y + b.y) / 2;
                const segLen = Math.hypot(b.x - a.x, b.y - a.y);
                const showPill = segLen >= 76 || isCurrent || (hoveredNodeId !== null && (edge.from === hoveredNodeId || edge.to === hoveredNodeId));
                const label = `${edge.weightKm % 1 === 0 ? edge.weightKm : edge.weightKm.toFixed(1)} km`;

                return (
                  <g key={edge.id} opacity={isConnectedHover ? 1 : 0.35}>
                    <line
                      x1={a.x}
                      y1={a.y}
                      x2={b.x}
                      y2={b.y}
                      stroke={isCurrent ? '#FF3B3B' : '#FF0000'}
                      strokeWidth={isCurrent ? 4.8 : 3.4}
                      strokeLinecap="round"
                      filter="url(#mst-glow)"
                    >
                      <title>{`${edge.fromName} ↔ ${edge.toName}: ${label}`}</title>
                    </line>
                    {showPill && (
                      <g transform={`translate(${mx}, ${my})`}>
                        <rect
                          x={-28}
                          y={-10}
                          width={56}
                          height={20}
                          rx={6}
                          className="fill-white dark:fill-[#1A1A1A] stroke-[#FF0000]/70"
                          strokeWidth={1.1}
                        />
                        <text
                          x={0}
                          y={4}
                          textAnchor="middle"
                          fontSize="10.5"
                          fontWeight="700"
                          className="fill-neutral-900 dark:fill-white font-mono"
                        >
                          {label}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {/* Nodes */}
              {projectedNodes.map((node) => {
                const isStart = node.id === result.startNodeId;
                const isHovered = hoveredNodeId === node.id;
                const order = traversalOrderMap.get(node.id);
                const labelBelow = node.y < SVG_PADDING + 34;
                const textY = labelBelow ? node.y + 27 : node.y - 19;

                return (
                  <g
                    key={node.id}
                    className="cursor-pointer"
                    onMouseEnter={() => setHoveredNodeId(node.id)}
                    onMouseLeave={() => setHoveredNodeId(null)}
                    onClick={() => setStartNodeId(node.id)}
                  >
                    <title>{`${node.name} — click to set as starting hub`}</title>
                    {(isStart || isHovered) && (
                      <circle
                        cx={node.x}
                        cy={node.y}
                        r={isStart ? 18 : 16}
                        fill="#FF0000"
                        fillOpacity={isStart ? 0.18 : 0.12}
                        stroke="#FF0000"
                        strokeOpacity={isStart ? 0.6 : 0.35}
                        strokeWidth={1.5}
                      />
                    )}
                    <circle
                      cx={node.x}
                      cy={node.y}
                      r={12}
                      className={
                        isStart
                          ? 'fill-[#FF0000] stroke-white dark:stroke-[#111111]'
                          : 'fill-neutral-900 dark:fill-white stroke-[#FF0000]'
                      }
                      strokeWidth={2.2}
                    />
                    <text
                      x={node.x}
                      y={node.y + 4}
                      textAnchor="middle"
                      fontSize="10.5"
                      fontWeight="800"
                      className={
                        isStart
                          ? 'fill-white font-mono'
                          : 'fill-white dark:fill-neutral-950 font-mono'
                      }
                    >
                      {order ?? '•'}
                    </text>
                    <text
                      x={node.x}
                      y={textY}
                      textAnchor="middle"
                      fontSize="11.5"
                      fontWeight="700"
                      className="fill-neutral-900 dark:fill-white stroke-[#FAFAFA] dark:stroke-[#111111]"
                      style={{ paintOrder: 'stroke', strokeWidth: 4, strokeLinejoin: 'round' }}
                    >
                      {node.name}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Step-by-Step Playback Bar */}
          <div className="px-5 py-3.5 border-t border-neutral-200 dark:border-[#262626] bg-neutral-50 dark:bg-[#161616] space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setActiveStepIndex((i) => Math.max(0, i - 1));
                  }}
                  disabled={activeStepIndex <= 0}
                  aria-label="Previous step"
                  className="p-1.5 rounded-lg border border-neutral-300 dark:border-[#303030] bg-white dark:bg-[#1E1E1E] text-neutral-700 dark:text-neutral-200 disabled:opacity-40 hover:border-[#FF0000] cursor-pointer"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={handleTogglePlay}
                  disabled={result.steps.length === 0}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs ${glossyRedBtn} disabled:opacity-50`}
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                  {isPlaying ? 'Pause' : isComplete ? 'Replay Steps' : 'Play Steps'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setActiveStepIndex((i) => Math.min(result.steps.length - 1, i + 1));
                  }}
                  disabled={activeStepIndex >= result.steps.length - 1}
                  aria-label="Next step"
                  className="p-1.5 rounded-lg border border-neutral-300 dark:border-[#303030] bg-white dark:bg-[#1E1E1E] text-neutral-700 dark:text-neutral-200 disabled:opacity-40 hover:border-[#FF0000] cursor-pointer"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsPlaying(false);
                    setActiveStepIndex(Math.max(0, result.steps.length - 1));
                  }}
                  disabled={isComplete}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-neutral-300 dark:border-[#303030] bg-white dark:bg-[#1E1E1E] text-xs font-medium text-neutral-700 dark:text-neutral-200 disabled:opacity-40 hover:border-[#FF0000] cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Full Tree
                </button>
              </div>
              <span className="text-xs font-mono text-neutral-600 dark:text-neutral-400 tabular-nums">
                Step {result.steps.length === 0 ? 0 : activeStepIndex + 1} / {result.steps.length} · Running{' '}
                <strong className="text-neutral-950 dark:text-white">
                  {formatKm(currentStep?.runningTotalKm ?? 0)}
                </strong>
              </span>
            </div>

            {currentStep && (
              <p className="text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed">
                <span
                  className={`font-semibold mr-1.5 ${
                    currentStep.decision === 'accepted'
                      ? 'text-emerald-700 dark:text-emerald-400'
                      : 'text-amber-700 dark:text-amber-400'
                  }`}
                >
                  [{currentStep.decision === 'accepted' ? 'ADDED' : 'CYCLE SKIPPED'}]
                </span>
                {currentStep.edge.fromName} ↔ {currentStep.edge.toName} ({formatKm(currentStep.edge.weightKm)}) —{' '}
                {currentStep.reason}
              </p>
            )}
          </div>
        </div>

        {/* Right Column: Starting Node, Recommended Sequence & Stop Editor */}
        <div className="lg:col-span-4 space-y-5">
          {/* Traversal Sequence */}
          <div className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-sm font-bold text-neutral-950 dark:text-white">
                Recommended Visiting Order
              </h2>
              <span className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                DFS from #{1}
              </span>
            </div>
            <div className="mt-2.5">
              <label
                htmlFor="mst-start-select"
                className="block text-[11px] font-medium text-neutral-500 dark:text-neutral-400 mb-1"
              >
                Starting Hub (click any node on map or pick here)
              </label>
              <select
                id="mst-start-select"
                value={result.startNodeId}
                onChange={(e) => setStartNodeId(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-[#303030] bg-neutral-50 dark:bg-[#121212] text-xs text-neutral-950 dark:text-white focus:border-[#FF0000]"
              >
                {result.nodes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.name}
                  </option>
                ))}
              </select>
            </div>

            <ol className="mt-4 space-y-2">
              {result.traversalOrder.map((stop) => (
                <li
                  key={stop.node.id}
                  className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg border border-neutral-200/80 dark:border-[#262626] bg-neutral-50 dark:bg-[#141414] text-xs"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className={`w-5 h-5 rounded-full text-[10px] font-bold flex items-center justify-center shrink-0 tabular-nums ${
                        stop.order === 1
                          ? 'bg-[#FF0000] text-white'
                          : 'bg-neutral-900 dark:bg-white text-white dark:text-neutral-950'
                      }`}
                    >
                      {stop.order}
                    </span>
                    <span className="font-semibold text-neutral-900 dark:text-white truncate">
                      {stop.node.name}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400 tabular-nums">
                      {stop.order === 1 ? 'Start' : `+${formatKm(stop.legFromPrevKm)}`}
                    </span>
                    {nodes.length > 2 && (
                      <button
                        type="button"
                        onClick={() => handleRemoveNode(stop.node.id)}
                        aria-label={`Remove ${stop.node.name}`}
                        className="text-neutral-400 hover:text-red-500 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </div>

          {/* Add Stops to Re-compute MST Live */}
          <div className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] p-5 space-y-3">
            <h2 className="font-display text-sm font-bold text-neutral-950 dark:text-white">
              Add a Stop to Re-optimize
            </h2>

            {availableQuickCities.length > 0 && (
              <div className="flex items-center gap-2">
                <select
                  aria-label="Choose a city to add"
                  value={cityToAddId}
                  onChange={(e) => setCityToAddId(e.target.value)}
                  className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-neutral-300 dark:border-[#303030] bg-neutral-50 dark:bg-[#121212] text-xs text-neutral-950 dark:text-white"
                >
                  {availableQuickCities.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleAddQuickCity}
                  className={`inline-flex items-center gap-1 px-3 py-2 rounded-lg text-xs shrink-0 ${glossyRedBtn}`}
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add
                </button>
              </div>
            )}

            <form onSubmit={handleAddCustomStop} className="pt-2 border-t border-neutral-100 dark:border-[#262626] space-y-2">
              <p className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                Or add custom coordinates:
              </p>
              <input
                type="text"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder="Stop name (e.g. Araku Valley)"
                className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-[#303030] bg-neutral-50 dark:bg-[#121212] text-xs text-neutral-950 dark:text-white"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="any"
                  value={customLat}
                  onChange={(e) => setCustomLat(e.target.value)}
                  placeholder="Lat (18.3273)"
                  className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-[#303030] bg-neutral-50 dark:bg-[#121212] text-xs text-neutral-950 dark:text-white"
                />
                <input
                  type="number"
                  step="any"
                  value={customLng}
                  onChange={(e) => setCustomLng(e.target.value)}
                  placeholder="Lng (82.8775)"
                  className="w-full px-3 py-2 rounded-lg border border-neutral-300 dark:border-[#303030] bg-neutral-50 dark:bg-[#121212] text-xs text-neutral-950 dark:text-white"
                />
              </div>
              <button
                type="submit"
                className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border border-neutral-300 dark:border-[#323232] bg-neutral-100 dark:bg-[#141414] hover:border-[#FF0000] text-xs font-semibold text-neutral-900 dark:text-white cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Custom Stop
              </button>
            </form>

            {addError && (
              <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                {addError}
              </p>
            )}
          </div>
        </div>
      </div>

      {/* Selected MST Edges Breakdown & Algorithm Note */}
      <div className="rounded-xl border border-neutral-200 dark:border-[#262626] bg-white dark:bg-[#1C1C1C] overflow-hidden">
        <div className="px-6 py-4 border-b border-neutral-200 dark:border-[#262626] flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-base font-bold text-neutral-950 dark:text-white">
            Selected Minimum Spanning Tree Edges ({result.mstEdges.length})
          </h2>
          <span className="text-xs text-neutral-500 dark:text-neutral-400 font-mono">
            Total Weight: {formatKm(result.mstTotalKm)}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-neutral-50 dark:bg-[#141414] text-neutral-500 dark:text-neutral-400 uppercase tracking-wider text-[11px]">
              <tr>
                <th className="py-2.5 px-6 font-semibold">Order</th>
                <th className="py-2.5 px-4 font-semibold">From</th>
                <th className="py-2.5 px-4 font-semibold">To</th>
                <th className="py-2.5 px-4 font-semibold text-right">Air Distance</th>
                <th className="py-2.5 px-6 font-semibold text-right">
                  {useRoadEstimate ? 'Est. Road Distance' : 'Weight'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 dark:divide-[#242424] tabular-nums">
              {result.mstEdges.map((edge, idx) => (
                <tr key={edge.id} className="hover:bg-neutral-50 dark:hover:bg-[#222222]">
                  <td className="py-2.5 px-6 font-mono font-semibold text-[#DC0000] dark:text-[#FF4A4A]">
                    #{idx + 1}
                  </td>
                  <td className="py-2.5 px-4 font-medium text-neutral-900 dark:text-white">
                    {edge.fromName}
                  </td>
                  <td className="py-2.5 px-4 font-medium text-neutral-900 dark:text-white">
                    {edge.toName}
                  </td>
                  <td className="py-2.5 px-4 text-right font-mono text-neutral-500 dark:text-neutral-400">
                    {formatKm(edge.straightKm)}
                  </td>
                  <td className="py-2.5 px-6 text-right font-mono font-semibold text-neutral-950 dark:text-white">
                    {formatKm(edge.weightKm)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="px-6 py-4 bg-neutral-50 dark:bg-[#141414] border-t border-neutral-200 dark:border-[#262626] text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed">
          <strong className="text-neutral-900 dark:text-white">How it minimizes your route:</strong>{' '}
          {algorithm === 'kruskal'
            ? "Kruskal's algorithm sorts every pair of stops from shortest to longest and adds each link that connects two separate groups while skipping any link that creates a cycle."
            : "Prim's algorithm begins at your chosen starting hub and repeatedly adds the single shortest road linking an already visited stop to an unvisited stop until every destination is connected."}
          {' '}Both always reach the exact same mathematically minimum total spanning distance ({formatKm(result.mstTotalKm)}).
        </div>
      </div>
    </div>
  );

  if (standalone) {
    return (
      <main className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {content}
      </main>
    );
  }

  return content;
}
