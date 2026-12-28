export type TravelPreference =
  | 'Adventure'
  | 'Nature'
  | 'Historical Places'
  | 'Beaches'
  | 'Shopping'
  | 'Food'
  | 'Family Trip'
  | 'Religious Places';

export type TransportMode = 'Car' | 'Bus' | 'Train' | 'Flight' | 'Bike';

export interface LatLng {
  lat: number;
  lng: number;
}

export interface TripFormData {
  origin: string;
  destination: string;
  startDate: string;
  returnDate: string;
  travellers: number;
  budget: number;
  preferences: TravelPreference[];
  transportation: TransportMode;
}

export interface PlaceItem {
  id: string;
  name: string;
  address: string;
  location: LatLng;
  category: 'attraction' | 'hotel' | 'restaurant' | 'sightseeing' | 'origin' | 'destination';
  rating?: number;
  userRatingCount?: number;
  priceLevel?: string;
  estimatedCostINR?: number;
  googleMapsUri?: string;
  directionsUri?: string;
  primaryType?: string;
  openNow?: boolean;
  summary?: string;
}

export interface RouteStep {
  instruction: string;
  distanceMeters: number;
  durationSeconds: number;
}

export interface RouteInfo {
  originLabel: string;
  destinationLabel: string;
  originCoords: LatLng;
  destinationCoords: LatLng;
  mode: TransportMode;
  distanceMeters: number;
  durationSeconds: number;
  encodedPolyline?: string;
  steps?: RouteStep[];
  tollInfo?: string;
  source: 'google_routes_api' | 'client_sdk' | 'unavailable';
}

export interface ExpenseBreakdown {
  transport: number;
  accommodation: number;
  food: number;
  activities: number;
  localTransit: number;
  contingency: number;
  total: number;
  perPerson: number;
  withinBudget: boolean;
  difference: number;
  currency: 'INR';
  assumptions: string[];
}

export interface ItineraryActivity {
  timeOfDay: 'Morning' | 'Afternoon' | 'Evening';
  title: string;
  placeName: string;
  description: string;
  estimatedDuration: string;
  estimatedCostINR: number;
  category: 'attraction' | 'food' | 'shopping' | 'nature' | 'history' | 'hotel' | 'transit';
}

export interface DayPlan {
  day: number;
  dateLabel: string;
  theme: string;
  activities: ItineraryActivity[];
}

export interface ToolCallTrace {
  id: string;
  toolName: string;
  args: Record<string, unknown>;
  status: 'ok' | 'error';
  durationMs: number;
  summary: string;
  source?: string;
}

export interface GeneratedTrip {
  id: string;
  createdAt: string;
  form: TripFormData;
  days: number;
  overview: {
    title: string;
    summary: string;
    origin: PlaceItem;
    destination: PlaceItem;
    route: RouteInfo | null;
    expenses: ExpenseBreakdown;
  };
  itinerary: DayPlan[];
  attractions: PlaceItem[];
  hotels: PlaceItem[];
  restaurants: PlaceItem[];
  sightseeing: PlaceItem[];
  travelTips: string[];
  transportRecommendation: {
    mode: TransportMode;
    details: string;
    estimatedTravelTime: string;
    estimatedCostINR: number;
  };
  toolTrace: ToolCallTrace[];
  warnings: string[];
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  toolTrace?: ToolCallTrace[];
  places?: PlaceItem[];
  error?: boolean;
}

export interface McpToolMeta {
  name: string;
  description: string;
  category: 'location' | 'maps' | 'planning' | 'voice';
  inputSchema?: Record<string, unknown>;
}

export interface VoiceStatus {
  elevenLabsConfigured: boolean;
  geminiSpeechConfigured: boolean;
  preferredEngine: 'elevenlabs' | 'gemini' | 'browser';
  voiceId?: string;
}
