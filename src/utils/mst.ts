import type { GeneratedTrip, LatLng, PlaceItem } from '../types/trip';
import { calculateStraightLineKm } from './tripMath';

export type MstAlgorithm = 'kruskal' | 'prim';

export interface MstNode {
  id: string;
  name: string;
  category?: PlaceItem['category'] | 'city';
  location: LatLng;
}

export interface MstEdge {
  id: string;
  from: string;
  to: string;
  fromName: string;
  toName: string;
  straightKm: number;
  weightKm: number;
}

export interface MstStep {
  stepNumber: number;
  edge: MstEdge;
  decision: 'accepted' | 'skipped_cycle';
  reason: string;
  runningTotalKm: number;
  acceptedEdgeIds: string[];
}

export interface MstTraversalStop {
  order: number;
  node: MstNode;
  legFromPrevKm: number;
}

export interface MstResult {
  algorithm: MstAlgorithm;
  nodes: MstNode[];
  allEdges: MstEdge[];
  mstEdges: MstEdge[];
  rejectedEdges: MstEdge[];
  steps: MstStep[];
  mstTotalKm: number;
  completeGraphTotalKm: number;
  originalOrderTotalKm: number;
  savedVsCompleteKm: number;
  savedVsOriginalKm: number;
  savedVsOriginalPct: number;
  traversalOrder: MstTraversalStop[];
  traversalTotalKm: number;
  roadFactor: number;
  startNodeId: string;
}

export interface MstPreset {
  id: string;
  label: string;
  description: string;
  nodes: MstNode[];
}

export const ROAD_ESTIMATE_FACTOR = 1.22;

export const MST_PRESETS: MstPreset[] = [
  {
    id: 'hyderabad-circuit',
    label: 'Hyderabad Circuit',
    description: 'Connects major heritage sights across Hyderabad with minimal travel distance.',
    nodes: [
      { id: 'hyd-charminar', name: 'Charminar', category: 'attraction', location: { lat: 17.3616, lng: 78.4747 } },
      { id: 'hyd-salar', name: 'Salar Jung Museum', category: 'sightseeing', location: { lat: 17.3713, lng: 78.4804 } },
      { id: 'hyd-golconda', name: 'Golconda Fort', category: 'attraction', location: { lat: 17.3833, lng: 78.4011 } },
      { id: 'hyd-birla', name: 'Birla Mandir', category: 'attraction', location: { lat: 17.4062, lng: 78.4691 } },
      { id: 'hyd-hussain', name: 'Hussain Sagar', category: 'sightseeing', location: { lat: 17.4239, lng: 78.4738 } },
      { id: 'hyd-ramoji', name: 'Ramoji Film City', category: 'attraction', location: { lat: 17.2543, lng: 78.6808 } },
    ],
  },
  {
    id: 'ap-ts-corridor',
    label: 'AP–TS Corridor',
    description: 'Minimum intercity network linking Guntur, Vijayawada, Hyderabad, and nearby hubs.',
    nodes: [
      { id: 'ap-guntur', name: 'Guntur', category: 'city', location: { lat: 16.3067, lng: 80.4365 } },
      { id: 'ap-vja', name: 'Vijayawada', category: 'city', location: { lat: 16.5062, lng: 80.648 } },
      { id: 'ap-ama', name: 'Amaravati', category: 'city', location: { lat: 16.5131, lng: 80.5165 } },
      { id: 'ts-hyd', name: 'Hyderabad', category: 'city', location: { lat: 17.385, lng: 78.4867 } },
      { id: 'ts-wgl', name: 'Warangal', category: 'city', location: { lat: 17.9689, lng: 79.5941 } },
      { id: 'ts-nsr', name: 'Nagarjuna Sagar', category: 'city', location: { lat: 16.5754, lng: 79.3125 } },
    ],
  },
  {
    id: 'south-india',
    label: 'South India Loop',
    description: 'Finds the shortest spanning backbone across popular South Indian cities.',
    nodes: [
      { id: 'si-blr', name: 'Bengaluru', category: 'city', location: { lat: 12.9716, lng: 77.5946 } },
      { id: 'si-mys', name: 'Mysuru', category: 'city', location: { lat: 12.2958, lng: 76.6394 } },
      { id: 'si-ooty', name: 'Ooty', category: 'city', location: { lat: 11.4102, lng: 76.695 } },
      { id: 'si-chn', name: 'Chennai', category: 'city', location: { lat: 13.0827, lng: 80.2707 } },
      { id: 'si-pdy', name: 'Pondicherry', category: 'city', location: { lat: 11.9416, lng: 79.8083 } },
      { id: 'si-tpt', name: 'Tirupati', category: 'city', location: { lat: 13.6288, lng: 79.4192 } },
    ],
  },
  {
    id: 'golden-triangle',
    label: 'North India Heritage',
    description: 'Connects Delhi, Agra, Jaipur, and Rajasthan heritage stops efficiently.',
    nodes: [
      { id: 'ni-del', name: 'New Delhi', category: 'city', location: { lat: 28.6139, lng: 77.209 } },
      { id: 'ni-agr', name: 'Agra', category: 'city', location: { lat: 27.1767, lng: 78.0081 } },
      { id: 'ni-jai', name: 'Jaipur', category: 'city', location: { lat: 26.9124, lng: 75.7873 } },
      { id: 'ni-jod', name: 'Jodhpur', category: 'city', location: { lat: 26.2389, lng: 73.0243 } },
      { id: 'ni-udp', name: 'Udaipur', category: 'city', location: { lat: 24.5854, lng: 73.7125 } },
    ],
  },
];

export const QUICK_ADD_CITIES: MstNode[] = [
  { id: 'city-vizag', name: 'Visakhapatnam', category: 'city', location: { lat: 17.6868, lng: 83.2185 } },
  { id: 'city-goa', name: 'Panaji (Goa)', category: 'city', location: { lat: 15.4909, lng: 73.8278 } },
  { id: 'city-kochi', name: 'Kochi', category: 'city', location: { lat: 9.9312, lng: 76.2673 } },
  { id: 'city-munnar', name: 'Munnar', category: 'city', location: { lat: 10.0889, lng: 77.0595 } },
  { id: 'city-hampi', name: 'Hampi', category: 'city', location: { lat: 15.335, lng: 76.46 } },
  { id: 'city-pune', name: 'Pune', category: 'city', location: { lat: 18.5204, lng: 73.8567 } },
  { id: 'city-mumbai', name: 'Mumbai', category: 'city', location: { lat: 19.076, lng: 72.8777 } },
  { id: 'city-madurai', name: 'Madurai', category: 'city', location: { lat: 9.9252, lng: 78.1198 } },
  { id: 'city-khammam', name: 'Khammam', category: 'city', location: { lat: 17.2473, lng: 80.1514 } },
  { id: 'city-ongole', name: 'Ongole', category: 'city', location: { lat: 15.5057, lng: 80.0499 } },
  { id: 'city-nellore', name: 'Nellore', category: 'city', location: { lat: 14.4426, lng: 79.9865 } },
  { id: 'city-varanasi', name: 'Varanasi', category: 'city', location: { lat: 25.3176, lng: 82.9739 } },
];

function isValidCoord(loc?: LatLng | null): loc is LatLng {
  return Boolean(
    loc &&
      Number.isFinite(loc.lat) &&
      Number.isFinite(loc.lng) &&
      !(loc.lat === 0 && loc.lng === 0) &&
      Math.abs(loc.lat) <= 90 &&
      Math.abs(loc.lng) <= 180
  );
}

function roundKm(val: number): number {
  return Math.round(val * 10) / 10;
}

class DisjointSet {
  private parent: Map<string, string>;
  private rank: Map<string, number>;

  constructor(ids: string[]) {
    this.parent = new Map(ids.map((id) => [id, id]));
    this.rank = new Map(ids.map((id) => [id, 0]));
  }

  find(x: string): string {
    const p = this.parent.get(x);
    if (!p || p === x) return x;
    const root = this.find(p);
    this.parent.set(x, root);
    return root;
  }

  union(a: string, b: string): boolean {
    const rootA = this.find(a);
    const rootB = this.find(b);
    if (rootA === rootB) return false;
    const rankA = this.rank.get(rootA) ?? 0;
    const rankB = this.rank.get(rootB) ?? 0;
    if (rankA < rankB) {
      this.parent.set(rootA, rootB);
    } else if (rankA > rankB) {
      this.parent.set(rootB, rootA);
    } else {
      this.parent.set(rootB, rootA);
      this.rank.set(rootA, rankA + 1);
    }
    return true;
  }
}

export function buildCompleteGraphEdges(
  nodes: MstNode[],
  roadFactor = 1
): MstEdge[] {
  const safeFactor = Number.isFinite(roadFactor) && roadFactor > 0 ? roadFactor : 1;
  const edges: MstEdge[] = [];
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      const straightKm = roundKm(calculateStraightLineKm(a.location, b.location));
      const weightKm = roundKm(straightKm * safeFactor);
      edges.push({
        id: `${a.id}__${b.id}`,
        from: a.id,
        to: b.id,
        fromName: a.name,
        toName: b.name,
        straightKm,
        weightKm,
      });
    }
  }
  return edges;
}

function buildDfsTraversalOrder(
  nodes: MstNode[],
  mstEdges: MstEdge[],
  startNodeId: string,
  roadFactor: number
): { order: MstTraversalStop[]; totalKm: number } {
  if (nodes.length === 0) return { order: [], totalKm: 0 };

  const nodeMap = new Map(nodes.map((n) => [n.id, n]));
  const adj = new Map<string, Array<{ to: string; weightKm: number }>>();
  for (const n of nodes) adj.set(n.id, []);
  for (const e of mstEdges) {
    adj.get(e.from)?.push({ to: e.to, weightKm: e.weightKm });
    adj.get(e.to)?.push({ to: e.from, weightKm: e.weightKm });
  }
  for (const list of adj.values()) {
    list.sort((x, y) => x.weightKm - y.weightKm);
  }

  const start = nodeMap.has(startNodeId) ? startNodeId : nodes[0].id;
  const visited = new Set<string>();
  const sequence: MstNode[] = [];

  const dfs = (curr: string) => {
    visited.add(curr);
    const node = nodeMap.get(curr);
    if (node) sequence.push(node);
    const neighbors = adj.get(curr) ?? [];
    for (const next of neighbors) {
      if (!visited.has(next.to)) dfs(next.to);
    }
  };

  dfs(start);
  // In case of disconnected inputs (should not happen for complete graph)
  for (const n of nodes) {
    if (!visited.has(n.id)) dfs(n.id);
  }

  const safeFactor = Number.isFinite(roadFactor) && roadFactor > 0 ? roadFactor : 1;
  let totalKm = 0;
  const order: MstTraversalStop[] = sequence.map((node, idx) => {
    if (idx === 0) {
      return { order: 1, node, legFromPrevKm: 0 };
    }
    const prev = sequence[idx - 1];
    const legKm = roundKm(calculateStraightLineKm(prev.location, node.location) * safeFactor);
    totalKm += legKm;
    return { order: idx + 1, node, legFromPrevKm: legKm };
  });

  return { order, totalKm: roundKm(totalKm) };
}

export function computeMinimumSpanningTree(
  rawNodes: MstNode[],
  options: {
    algorithm?: MstAlgorithm;
    startNodeId?: string;
    roadFactor?: number;
  } = {}
): MstResult {
  const algorithm: MstAlgorithm = options.algorithm ?? 'kruskal';
  const roadFactor = options.roadFactor ?? ROAD_ESTIMATE_FACTOR;

  // Deduplicate by id and drop invalid coordinates
  const seen = new Set<string>();
  const nodes: MstNode[] = [];
  for (const n of rawNodes) {
    if (!seen.has(n.id) && isValidCoord(n.location)) {
      seen.add(n.id);
      nodes.push(n);
    }
  }

  const startNodeId =
    options.startNodeId && nodes.some((n) => n.id === options.startNodeId)
      ? options.startNodeId
      : nodes[0]?.id ?? '';

  if (nodes.length < 2) {
    return {
      algorithm,
      nodes,
      allEdges: [],
      mstEdges: [],
      rejectedEdges: [],
      steps: [],
      mstTotalKm: 0,
      completeGraphTotalKm: 0,
      originalOrderTotalKm: 0,
      savedVsCompleteKm: 0,
      savedVsOriginalKm: 0,
      savedVsOriginalPct: 0,
      traversalOrder: nodes.map((n, i) => ({ order: i + 1, node: n, legFromPrevKm: 0 })),
      traversalTotalKm: 0,
      roadFactor,
      startNodeId,
    };
  }

  const allEdges = buildCompleteGraphEdges(nodes, roadFactor);
  const completeGraphTotalKm = roundKm(
    allEdges.reduce((sum, e) => sum + e.weightKm, 0)
  );

  let originalOrderTotalKm = 0;
  for (let i = 1; i < nodes.length; i++) {
    originalOrderTotalKm += roundKm(
      calculateStraightLineKm(nodes[i - 1].location, nodes[i].location) * roadFactor
    );
  }
  originalOrderTotalKm = roundKm(originalOrderTotalKm);

  const mstEdges: MstEdge[] = [];
  const rejectedEdges: MstEdge[] = [];
  const steps: MstStep[] = [];
  let runningTotalKm = 0;

  if (algorithm === 'kruskal') {
    const sorted = [...allEdges].sort((a, b) => a.weightKm - b.weightKm || a.id.localeCompare(b.id));
    const dsu = new DisjointSet(nodes.map((n) => n.id));
    const targetEdgeCount = nodes.length - 1;

    for (let i = 0; i < sorted.length; i++) {
      const edge = sorted[i];
      if (dsu.union(edge.from, edge.to)) {
        mstEdges.push(edge);
        runningTotalKm = roundKm(runningTotalKm + edge.weightKm);
        steps.push({
          stepNumber: steps.length + 1,
          edge,
          decision: 'accepted',
          reason: `Connects ${edge.fromName} and ${edge.toName} without creating a cycle.`,
          runningTotalKm,
          acceptedEdgeIds: mstEdges.map((e) => e.id),
        });
        if (mstEdges.length === targetEdgeCount) {
          for (let j = i + 1; j < sorted.length; j++) {
            rejectedEdges.push(sorted[j]);
          }
          break;
        }
      } else {
        rejectedEdges.push(edge);
        steps.push({
          stepNumber: steps.length + 1,
          edge,
          decision: 'skipped_cycle',
          reason: `Skipped because ${edge.fromName} and ${edge.toName} are already connected (would form a cycle).`,
          runningTotalKm,
          acceptedEdgeIds: mstEdges.map((e) => e.id),
        });
      }
    }
  } else {
    // Prim's Algorithm starting from startNodeId
    const visited = new Set<string>([startNodeId]);
    while (visited.size < nodes.length) {
      let bestEdge: MstEdge | null = null;
      for (const edge of allEdges) {
        const fromIn = visited.has(edge.from);
        const toIn = visited.has(edge.to);
        if (fromIn === toIn) continue;
        if (
          !bestEdge ||
          edge.weightKm < bestEdge.weightKm ||
          (edge.weightKm === bestEdge.weightKm && edge.id.localeCompare(bestEdge.id) < 0)
        ) {
          bestEdge = edge;
        }
      }
      if (!bestEdge) break;
      const newNodeName = visited.has(bestEdge.from) ? bestEdge.toName : bestEdge.fromName;
      visited.add(bestEdge.from);
      visited.add(bestEdge.to);
      mstEdges.push(bestEdge);
      runningTotalKm = roundKm(runningTotalKm + bestEdge.weightKm);
      steps.push({
        stepNumber: steps.length + 1,
        edge: bestEdge,
        decision: 'accepted',
        reason: `Shortest edge reaching unvisited stop ${newNodeName} from the growing tree.`,
        runningTotalKm,
        acceptedEdgeIds: mstEdges.map((e) => e.id),
      });
    }
    const mstSet = new Set(mstEdges.map((e) => e.id));
    for (const edge of allEdges) {
      if (!mstSet.has(edge.id)) rejectedEdges.push(edge);
    }
  }

  const mstTotalKm = roundKm(mstEdges.reduce((sum, e) => sum + e.weightKm, 0));
  const savedVsCompleteKm = roundKm(Math.max(0, completeGraphTotalKm - mstTotalKm));
  const savedVsOriginalKm = roundKm(originalOrderTotalKm - mstTotalKm);
  const savedVsOriginalPct =
    originalOrderTotalKm > 0
      ? Math.round((Math.max(0, savedVsOriginalKm) / originalOrderTotalKm) * 100)
      : 0;

  const { order: traversalOrder, totalKm: traversalTotalKm } = buildDfsTraversalOrder(
    nodes,
    mstEdges,
    startNodeId,
    roadFactor
  );

  return {
    algorithm,
    nodes,
    allEdges,
    mstEdges,
    rejectedEdges,
    steps,
    mstTotalKm,
    completeGraphTotalKm,
    originalOrderTotalKm,
    savedVsCompleteKm,
    savedVsOriginalKm,
    savedVsOriginalPct,
    traversalOrder,
    traversalTotalKm,
    roadFactor,
    startNodeId,
  };
}

export function extractNodesFromTrip(trip: GeneratedTrip, maxStops = 8): MstNode[] {
  const result: MstNode[] = [];
  const seen = new Set<string>();
  const addPlace = (place?: PlaceItem | null) => {
    if (!place || result.length >= maxStops) return;
    if (!isValidCoord(place.location)) return;
    const normName = place.name.trim().toLowerCase();
    if (seen.has(place.id) || seen.has(normName)) return;
    seen.add(place.id);
    seen.add(normName);
    result.push({
      id: place.id,
      name: place.name.length > 28 ? `${place.name.slice(0, 26).trim()}…` : place.name,
      category: place.category,
      location: place.location,
    });
  };

  addPlace(trip.overview.destination);
  for (const p of trip.attractions) addPlace(p);
  for (const p of trip.sightseeing) addPlace(p);
  for (const p of trip.hotels.slice(0, 2)) addPlace(p);
  for (const p of trip.restaurants.slice(0, 2)) addPlace(p);

  // If destination only has < 3 local stops, include origin as well
  if (result.length < 3 && isValidCoord(trip.overview.origin?.location)) {
    const originNode: MstNode = {
      id: trip.overview.origin.id,
      name: trip.overview.origin.name,
      category: 'origin',
      location: trip.overview.origin.location,
    };
    if (!seen.has(originNode.id)) {
      result.unshift(originNode);
    }
  }

  return result;
}

export interface ProjectedNode extends MstNode {
  x: number;
  y: number;
}

export function projectNodesToSvg(
  nodes: MstNode[],
  width = 800,
  height = 440,
  padding = 64
): ProjectedNode[] {
  if (nodes.length === 0) return [];
  if (nodes.length === 1) {
    return [{ ...nodes[0], x: width / 2, y: height / 2 }];
  }

  const avgLat = nodes.reduce((sum, n) => sum + n.location.lat, 0) / nodes.length;
  const lngScale = Math.max(0.25, Math.cos((avgLat * Math.PI) / 180));

  const rawPts = nodes.map((n) => ({
    node: n,
    rx: n.location.lng * lngScale,
    ry: -n.location.lat, // north up
  }));

  const minX = Math.min(...rawPts.map((p) => p.rx));
  const maxX = Math.max(...rawPts.map((p) => p.rx));
  const minY = Math.min(...rawPts.map((p) => p.ry));
  const maxY = Math.max(...rawPts.map((p) => p.ry));

  const spanX = maxX - minX;
  const spanY = maxY - minY;
  const usableW = Math.max(10, width - padding * 2);
  const usableH = Math.max(10, height - padding * 2);

  if (spanX < 1e-6 && spanY < 1e-6) {
    // Spread identical coordinates neatly on a circle
    const radius = Math.min(usableW, usableH) * 0.34;
    return nodes.map((n, i) => {
      const angle = (2 * Math.PI * i) / nodes.length - Math.PI / 2;
      return {
        ...n,
        x: Math.round(width / 2 + radius * Math.cos(angle)),
        y: Math.round(height / 2 + radius * Math.sin(angle)),
      };
    });
  }

  const scale = Math.min(
    spanX > 1e-6 ? usableW / spanX : Infinity,
    spanY > 1e-6 ? usableH / spanY : Infinity
  );

  const offsetX = (width - spanX * scale) / 2;
  const offsetY = (height - spanY * scale) / 2;

  const placed: ProjectedNode[] = rawPts.map(({ node, rx, ry }) => ({
    ...node,
    x: offsetX + (rx - minX) * scale,
    y: offsetY + (ry - minY) * scale,
  }));

  // Deterministic relaxation pass so closely clustered real coordinates (e.g. Guntur/Amaravati/Vijayawada)
  // never collide on the diagram while keeping relative compass directions intact.
  const minXDist = 112;
  const minYDist = 74;
  const minBoundX = padding + 10;
  const maxBoundX = width - padding - 10;
  const minBoundY = padding;
  const maxBoundY = height - padding;

  for (let iter = 0; iter < 140; iter++) {
    let moved = false;
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i];
        const b = placed[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const absX = Math.abs(dx);
        const absY = Math.abs(dy);
        if (absX < minXDist && absY < minYDist) {
          moved = true;
          if (absX < 1 && absY < 1) {
            const angle = ((i + j + 1) * 1.1) % (Math.PI * 2);
            dx = Math.cos(angle) * 2;
            dy = Math.sin(angle) * 2;
          }
          const nx = dx / Math.max(1, Math.hypot(dx, dy));
          const ny = dy / Math.max(1, Math.hypot(dx, dy));
          const overlapX = (minXDist - absX) * 0.24;
          const overlapY = (minYDist - absY) * 0.24;
          const pushX = Math.sign(dx || nx) * overlapX;
          const pushY = Math.sign(dy || ny) * overlapY;
          a.x -= pushX;
          a.y -= pushY;
          b.x += pushX;
          b.y += pushY;
        }
      }
    }
    for (const p of placed) {
      p.x = Math.max(minBoundX, Math.min(maxBoundX, p.x));
      p.y = Math.max(minBoundY, Math.min(maxBoundY, p.y));
    }
    if (!moved) break;
  }

  return placed.map((p) => ({
    ...p,
    x: Math.round(p.x),
    y: Math.round(p.y),
  }));
}

export function buildGoogleMapsMultiStopUrl(order: MstTraversalStop[]): string | null {
  if (order.length < 2) return null;
  const origin = `${order[0].node.location.lat},${order[0].node.location.lng}`;
  const destination = `${order[order.length - 1].node.location.lat},${order[order.length - 1].node.location.lng}`;
  const params = new URLSearchParams({
    api: '1',
    origin,
    destination,
    travelmode: 'driving',
  });
  const middle = order.slice(1, -1).slice(0, 8);
  if (middle.length > 0) {
    params.set(
      'waypoints',
      middle.map((s) => `${s.node.location.lat},${s.node.location.lng}`).join('|')
    );
  }
  return `https://www.google.com/maps/dir/?${params.toString()}`;
}
