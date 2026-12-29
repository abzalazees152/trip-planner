import { createTextInteraction, isGeminiConfigured } from './geminiClient';
import { callMcpTool, listMcpTools } from './mcpClient';
import {
  calculateDaysBetween,
  formatDistanceKm,
  formatDuration,
  formatINR,
  isLowBudgetTrip,
} from '../src/utils/tripMath';
import { findIndoorPlaces, getWeatherForecast } from './weatherService';
import {
  analyzeExistingItinerary,
  buildAlternativePlanDeterministic,
  checkRainProbability,
} from '../src/utils/weatherAnalysis';
import { buildDeterministicDayChange } from '../src/utils/dayPlanEditor';
import type {
  DayPlan,
  ExpenseBreakdown,
  GeneratedTrip,
  ItineraryActivity,
  PlaceItem,
  RainImpactAnalysis,
  RouteInfo,
  ToolCallTrace,
  TransportMode,
  TripFormData,
  WeatherData,
} from '../src/types/trip';

function buildDateLabel(startDate: string, dayOffset: number): string {
  const base = new Date(`${startDate}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) return `Day ${dayOffset + 1}`;
  base.setUTCDate(base.getUTCDate() + dayOffset);
  return base.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

function dedupePlaces(items: PlaceItem[]): PlaceItem[] {
  const seen = new Set<string>();
  const out: PlaceItem[] = [];
  for (const item of items) {
    const key = item.id || item.name.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
}

export async function generateCompleteTrip(form: TripFormData): Promise<GeneratedTrip> {
  const days = calculateDaysBetween(form.startDate, form.returnDate);
  const toolTrace: ToolCallTrace[] = [];
  const warnings: string[] = [];

  // Execute MCP tools in parallel for real Google Maps data
  const prefQuery =
    form.preferences.length > 0 ? form.preferences.slice(0, 3).join(' ') : 'tourist attractions';

  const [
    originRes,
    destRes,
    routeRes,
    attractionsRes,
    sightseeingRes,
    hotelsRes,
    restaurantsRes,
  ] = await Promise.all([
    callMcpTool<{ place?: PlaceItem; error?: string }>('search_destination', {
      location: form.origin,
    }),
    callMcpTool<{ place?: PlaceItem; error?: string }>('search_destination', {
      location: form.destination,
    }),
    callMcpTool<{ route?: RouteInfo; error?: string; quotaExceeded?: boolean }>('get_directions', {
      origin: form.origin,
      destination: form.destination,
      mode: form.transportation,
    }),
    callMcpTool<{ places?: PlaceItem[]; error?: string }>('search_places', {
      location: form.destination,
      category: `${prefQuery} tourist attractions`,
    }),
    callMcpTool<{ places?: PlaceItem[]; error?: string }>('search_places', {
      location: form.destination,
      category: 'famous sightseeing landmarks',
    }),
    callMcpTool<{ hotels?: PlaceItem[]; error?: string }>('find_hotels', {
      location: form.destination,
      budget: form.budget,
    }),
    callMcpTool<{ restaurants?: PlaceItem[]; error?: string }>('find_restaurants', {
      location: form.destination,
      budget: form.budget,
    }),
  ]);

  toolTrace.push(
    originRes.trace,
    destRes.trace,
    routeRes.trace,
    attractionsRes.trace,
    sightseeingRes.trace,
    hotelsRes.trace,
    restaurantsRes.trace
  );

  if (originRes.isError) warnings.push(`Origin lookup: ${originRes.data.error || 'unavailable'}`);
  if (destRes.isError) warnings.push(`Destination lookup: ${destRes.data.error || 'unavailable'}`);
  if (routeRes.isError) warnings.push(`Route calculation: ${routeRes.data.error || 'unavailable'}`);
  if (attractionsRes.isError) warnings.push(`Attractions search: ${attractionsRes.data.error || 'unavailable'}`);
  if (hotelsRes.isError) warnings.push(`Hotels search: ${hotelsRes.data.error || 'unavailable'}`);
  if (restaurantsRes.isError) warnings.push(`Restaurants search: ${restaurantsRes.data.error || 'unavailable'}`);

  const route = !routeRes.isError ? routeRes.data.route ?? null : null;

  // Require real destination coordinates or route destination coordinates — never invent fake lat/lng
  const originPlace: PlaceItem =
    originRes.data.place
      ? { ...originRes.data.place, name: form.origin, category: 'origin' }
      : {
          id: `origin-${form.origin}`,
          name: form.origin,
          address: form.origin,
          location: route?.originCoords ?? { lat: 0, lng: 0 },
          category: 'origin',
        };

  const destPlace: PlaceItem =
    destRes.data.place
      ? { ...destRes.data.place, name: form.destination, category: 'destination' }
      : {
          id: `dest-${form.destination}`,
          name: form.destination,
          address: form.destination,
          location: route?.destinationCoords ?? { lat: 0, lng: 0 },
          category: 'destination',
        };

  const attractions = dedupePlaces(attractionsRes.data.places ?? []);
  const sightseeing = dedupePlaces(sightseeingRes.data.places ?? []);
  const hotels = dedupePlaces(hotelsRes.data.hotels ?? []);
  const restaurants = dedupePlaces(restaurantsRes.data.restaurants ?? []);

  const distanceKm = route ? Math.round((route.distanceMeters / 1000) * 10) / 10 : 0;

  // Run MCP cost estimation tool + live weather check in parallel
  const [costRes, weatherResult] = await Promise.all([
    callMcpTool<{ expenses?: ExpenseBreakdown; error?: string }>('estimate_trip_cost', {
      origin: form.origin,
      destination: form.destination,
      days,
      travellers: form.travellers,
      mode: form.transportation,
      budget: form.budget,
      distanceKm,
    }),
    getWeatherForecast({
      destination: form.destination,
      location:
        destPlace.location.lat !== 0 || destPlace.location.lng !== 0
          ? destPlace.location
          : undefined,
      startDate: form.startDate,
      returnDate: form.returnDate,
    }).catch((err) => {
      warnings.push(
        `Weather forecast unavailable: ${err instanceof Error ? err.message : 'Network error'}`
      );
      return null;
    }),
  ]);
  toolTrace.push(costRes.trace);

  if (weatherResult) {
    weatherResult.rainAlert = checkRainProbability(
      form.destination,
      weatherResult.travelDateForecasts
    );
    toolTrace.push({
      id: `weather-${Date.now()}`,
      toolName: 'get_weather',
      args: { destination: form.destination, date: form.startDate },
      status: 'ok',
      durationMs: 0,
      summary: `${weatherResult.current.temperatureC}°C, ${weatherResult.current.condition} (alert: ${weatherResult.rainAlert.level})`,
      source: weatherResult.source,
    });
  }

  if (!costRes.data.expenses) {
    throw new Error(costRes.data.error || 'Failed to estimate trip expenses.');
  }
  const expenses = costRes.data.expenses;

  let title = `${days}-Day ${form.destination} Trip from ${form.origin}`;
  let summary = `Personalized ${days}-day ${form.transportation.toLowerCase()} trip for ${form.travellers} traveller${
    form.travellers > 1 ? 's' : ''
  } tailored to ${form.preferences.join(', ')}.`;
  let itinerary: DayPlan[] = [];
  let travelTips: string[] = [];
  let transportDetails = route
    ? `${formatDistanceKm(route.distanceMeters)} road distance via ${form.transportation}, estimated travel time ${formatDuration(
        route.durationSeconds
      )}.`
    : `Selected transportation mode: ${form.transportation}. Live route duration was unavailable.`;

  if (isGeminiConfigured()) {
    const contextAttractions = [...attractions, ...sightseeing]
      .slice(0, 12)
      .map((p) => `- ${p.name}${p.rating ? ` (${p.rating}★)` : ''}: ${p.address}`)
      .join('\n');
    const contextHotels = hotels
      .slice(0, 6)
      .map((p) => `- ${p.name}${p.rating ? ` (${p.rating}★)` : ''}: ${p.address}`)
      .join('\n');
    const contextRestaurants = restaurants
      .slice(0, 8)
      .map((p) => `- ${p.name}${p.rating ? ` (${p.rating}★)` : ''}: ${p.address}`)
      .join('\n');

    const prompt = [
      `Plan a detailed, realistic ${days}-day trip from ${form.origin} to ${form.destination}.`,
      `Dates: ${form.startDate} to ${form.returnDate}`,
      `Travellers: ${form.travellers}`,
      `Total Budget: ${formatINR(form.budget)} (Estimated total: ${formatINR(expenses.total)})`,
      `Preferences: ${form.preferences.join(', ')}`,
      `Transportation: ${form.transportation}`,
      route
        ? `Real Route Data: ${formatDistanceKm(route.distanceMeters)}, approx ${formatDuration(route.durationSeconds)}`
        : 'Real Route Data: Unavailable (do NOT invent exact distances or travel hours).',
      '',
      'REAL ATTRACTIONS & SIGHTSEEING (Google Places API):',
      contextAttractions || 'None returned from API.',
      '',
      'REAL HOTELS (Google Places API):',
      contextHotels || 'None returned from API.',
      '',
      'REAL RESTAURANTS (Google Places API):',
      contextRestaurants || 'None returned from API.',
      '',
      weatherResult
        ? `LIVE WEATHER FORECAST (${weatherResult.source}): Current ${weatherResult.current.temperatureC}°C, ${weatherResult.current.condition}, rain alert=${weatherResult.rainAlert.level}. ${weatherResult.rainAlert.message}`
        : 'LIVE WEATHER FORECAST: Unavailable.',
      '',
      isLowBudgetTrip(form.budget, form.travellers, days)
        ? 'LOW-BUDGET MODE: Prioritize free or low-entry attractions (parks, temples, public monuments, lakes, bazaars), budget lodges/hostels/guesthouses, pocket-friendly local eateries/thalis/street food, and public transport (metro, city bus, shared auto). Keep activity cost estimates strictly realistic and low so the trip stays within the user budget, and include concrete money-saving tips.'
        : '',
      'Rules: Only reference real place names returned above (or general activities like hotel check-in, local market stroll, departure prep if fewer places are listed). Do not invent fake ratings, addresses, or distances. Keep each day balanced with Morning, Afternoon, and Evening activities. Do NOT replace outdoor activities automatically; include one brief weather-aware travel tip if rain is expected.',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      const interaction = await createTextInteraction({
        system_instruction:
          'You are an expert Agentic AI travel planner. Return crisp, grounded, actionable itineraries in strict JSON format. Never fabricate Google Maps ratings, addresses, or coordinates.',
        input: prompt,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              summary: { type: 'string' },
              transportDetails: { type: 'string' },
              itinerary: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    day: { type: 'integer' },
                    theme: { type: 'string' },
                    activities: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          timeOfDay: { type: 'string', enum: ['Morning', 'Afternoon', 'Evening'] },
                          title: { type: 'string' },
                          placeName: { type: 'string' },
                          description: { type: 'string' },
                          estimatedDuration: { type: 'string' },
                          estimatedCostINR: { type: 'number' },
                          category: {
                            type: 'string',
                            enum: ['attraction', 'food', 'shopping', 'nature', 'history', 'hotel', 'transit'],
                          },
                        },
                        required: [
                          'timeOfDay',
                          'title',
                          'placeName',
                          'description',
                          'estimatedDuration',
                          'estimatedCostINR',
                          'category',
                        ],
                      },
                    },
                  },
                  required: ['day', 'theme', 'activities'],
                },
              },
              travelTips: {
                type: 'array',
                items: { type: 'string' },
              },
            },
            required: ['title', 'summary', 'transportDetails', 'itinerary', 'travelTips'],
          },
        },
      });

      const parsed = JSON.parse(interaction.output_text?.trim() || '{}') as {
        title?: string;
        summary?: string;
        transportDetails?: string;
        itinerary?: Array<{ day: number; theme: string; activities: ItineraryActivity[] }>;
        travelTips?: string[];
      };

      if (parsed.title) title = parsed.title;
      if (parsed.summary) summary = parsed.summary;
      if (parsed.transportDetails) transportDetails = parsed.transportDetails;
      if (Array.isArray(parsed.itinerary) && parsed.itinerary.length > 0) {
        itinerary = parsed.itinerary.map((d, idx) => ({
          day: idx + 1,
          dateLabel: buildDateLabel(form.startDate, idx),
          theme: d.theme || `Day ${idx + 1} Exploration`,
          activities: d.activities || [],
        }));
      }
      if (Array.isArray(parsed.travelTips) && parsed.travelTips.length > 0) {
        travelTips = parsed.travelTips;
      }
    } catch (err) {
      warnings.push(
        `AI itinerary generation error: ${err instanceof Error ? err.message : 'Unable to reach Gemini API'}.`
      );
    }
  } else {
    warnings.push('GEMINI_API_KEY is not configured; showing places retrieved from Google Maps directly.');
  }

  // Build transparent grounded schedule strictly from API places if AI output was empty
  if (itinerary.length === 0) {
    const combinedAttractions = [...attractions, ...sightseeing];
    for (let i = 0; i < days; i++) {
      const morningPlace = combinedAttractions[i * 2];
      const lunchPlace = restaurants[i];
      const eveningPlace = combinedAttractions[i * 2 + 1];
      itinerary.push({
        day: i + 1,
        dateLabel: buildDateLabel(form.startDate, i),
        theme: i === 0 ? `Arrival & Highlights in ${form.destination}` : `Exploring ${form.destination}`,
        activities: [
          {
            timeOfDay: 'Morning',
            title: morningPlace ? `Visit ${morningPlace.name}` : `Explore ${form.destination}`,
            placeName: morningPlace?.name || form.destination,
            description:
              morningPlace?.address ||
              `Start the day exploring top-rated ${form.preferences[0] || 'local'} spots.`,
            estimatedDuration: '2–3 hours',
            estimatedCostINR: Math.round(expenses.activities / Math.max(1, days * 2)),
            category: 'attraction',
          },
          {
            timeOfDay: 'Afternoon',
            title: lunchPlace ? `Lunch at ${lunchPlace.name}` : 'Local Dining Break',
            placeName: lunchPlace?.name || form.destination,
            description: lunchPlace?.address || 'Sample regional cuisine close to your morning stop.',
            estimatedDuration: '1.5 hours',
            estimatedCostINR: Math.round(expenses.food / Math.max(1, days * 2)),
            category: 'food',
          },
          {
            timeOfDay: 'Evening',
            title: eveningPlace ? `Evening at ${eveningPlace.name}` : 'Evening Sightseeing & Leisure',
            placeName: eveningPlace?.name || form.destination,
            description: eveningPlace?.address || 'Relax with sunset views or a local neighborhood stroll.',
            estimatedDuration: '2 hours',
            estimatedCostINR: Math.round(expenses.activities / Math.max(1, days * 2)),
            category: 'attraction',
          },
        ],
      });
    }
  }

  return {
    id: `trip-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
    form,
    days,
    overview: {
      title,
      summary,
      origin: originPlace,
      destination: destPlace,
      route,
      expenses,
    },
    itinerary,
    attractions,
    hotels,
    restaurants,
    sightseeing,
    travelTips:
      travelTips.length > 0
        ? travelTips
        : isLowBudgetTrip(form.budget, form.travellers, days)
          ? [
              `Save on transport by booking sleeper/second-class ${form.transportation.toLowerCase()} tickets early.`,
              'Choose guesthouses, lodges, or hostels near public bus/metro stations to cut local cab costs.',
              'Eat at local tiffin centers and thali messes, and carry a refillable water bottle.',
              'Prioritize free parks, temples, markets, and heritage walks before paid attractions.',
            ]
          : [
              `Book ${form.transportation.toLowerCase()} tickets and accommodation ahead of peak weekend dates.`,
              'Keep offline copies of your Google Maps links and hotel booking details.',
              'Verify attraction opening hours directly before departing each morning.',
            ],
    transportRecommendation: {
      mode: form.transportation,
      details: transportDetails,
      estimatedTravelTime: route ? formatDuration(route.durationSeconds) : 'Unavailable',
      estimatedCostINR: expenses.transport,
    },
    toolTrace,
    warnings,
    weather: weatherResult,
    originalItinerary: itinerary,
    usingAlternativePlan: false,
    rainPlanAnalysis: weatherResult
      ? analyzeExistingItinerary(itinerary, weatherResult, form.startDate)
      : null,
    weatherPlanDecision: 'pending',
  };
}

export async function generateWeatherAlternativePlan(params: {
  destination: string;
  destinationLocation?: { lat: number; lng: number };
  startDate: string;
  returnDate: string;
  budget: number;
  itinerary: DayPlan[];
  weather?: WeatherData | null;
}): Promise<{
  alternativeItinerary: DayPlan[];
  indoorPlaces: PlaceItem[];
  analysis: RainImpactAnalysis;
  weather: WeatherData;
}> {
  const [weather, indoorPlaces] = await Promise.all([
    params.weather
      ? Promise.resolve(params.weather)
      : getWeatherForecast({
          destination: params.destination,
          location: params.destinationLocation,
          startDate: params.startDate,
          returnDate: params.returnDate,
        }),
    findIndoorPlaces(params.destination, params.destinationLocation),
  ]);

  const deterministic = buildAlternativePlanDeterministic(
    params.itinerary,
    indoorPlaces,
    params.budget,
    weather,
    params.startDate
  );

  let alternativeItinerary = deterministic.alternativeItinerary;

  // Use Gemini to polish activity descriptions strictly grounded on verified indoor Google Places if rain-affected activities exist
  if (
    isGeminiConfigured() &&
    indoorPlaces.length > 0 &&
    deterministic.analysis.affectedActivities.length > 0
  ) {
    try {
      const indoorCatalog = indoorPlaces
        .slice(0, 12)
        .map((p) => `- ${p.name} (${p.primaryType || 'Indoor venue'})${p.address ? `: ${p.address}` : ''}`)
        .join('\n');
      const rainDays = deterministic.analysis.affectedDays.join(', ');

      const interaction = await createTextInteraction({
        system_instruction:
          'You are an intelligent weather-aware travel planner. Only replace affected outdoor activities on rainy days with real indoor places from the provided Google Places list. Never invent place names, addresses, or opening hours. Keep non-rainy days, meals, hotel check-ins, duration, and total budget as close as possible to the original itinerary.',
        input: [
          `Destination: ${params.destination}`,
          `Total Budget: ${formatINR(params.budget)}`,
          `Rainy Day Numbers: ${rainDays}`,
          `Weather Alert: ${weather.rainAlert.message}`,
          '',
          'VERIFIED INDOOR PLACES (Google Places API):',
          indoorCatalog,
          '',
          'ORIGINAL ITINERARY JSON:',
          JSON.stringify(params.itinerary),
          '',
          'Return the updated itinerary JSON with the exact same number of days and dateLabel values. Mark replaced indoor activities with isIndoorReplacement=true and replacesActivityTitle set to the original activity title.',
        ].join('\n'),
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              itinerary: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    day: { type: 'integer' },
                    dateLabel: { type: 'string' },
                    theme: { type: 'string' },
                    activities: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          timeOfDay: { type: 'string', enum: ['Morning', 'Afternoon', 'Evening'] },
                          title: { type: 'string' },
                          placeName: { type: 'string' },
                          description: { type: 'string' },
                          estimatedDuration: { type: 'string' },
                          estimatedCostINR: { type: 'number' },
                          category: {
                            type: 'string',
                            enum: ['attraction', 'food', 'shopping', 'nature', 'history', 'hotel', 'transit'],
                          },
                          isIndoorReplacement: { type: 'boolean' },
                          replacesActivityTitle: { type: 'string' },
                        },
                        required: [
                          'timeOfDay',
                          'title',
                          'placeName',
                          'description',
                          'estimatedDuration',
                          'estimatedCostINR',
                          'category',
                        ],
                      },
                    },
                  },
                  required: ['day', 'dateLabel', 'theme', 'activities'],
                },
              },
            },
            required: ['itinerary'],
          },
        },
      });

      const parsed = JSON.parse(interaction.output_text?.trim() || '{}') as {
        itinerary?: DayPlan[];
      };
      if (Array.isArray(parsed.itinerary) && parsed.itinerary.length === params.itinerary.length) {
        alternativeItinerary = parsed.itinerary.map((day, idx) => ({
          day: idx + 1,
          dateLabel: params.itinerary[idx].dateLabel,
          theme: day.theme || params.itinerary[idx].theme,
          activities: Array.isArray(day.activities) ? day.activities : params.itinerary[idx].activities,
        }));
      }
    } catch {
      // Fall back cleanly to deterministic indoor replanning using real Google Places venues
    }
  }

  return {
    alternativeItinerary,
    indoorPlaces,
    analysis: deterministic.analysis,
    weather,
  };
}

export async function generateUpdatedDayPlan(params: {
  destination: string;
  budget: number;
  instruction: string;
  day: DayPlan;
  candidatePlaces: PlaceItem[];
}): Promise<DayPlan> {
  const fallback = buildDeterministicDayChange(
    params.day,
    params.candidatePlaces,
    params.instruction
  );

  if (!isGeminiConfigured() || params.candidatePlaces.length === 0) {
    return fallback;
  }

  try {
    const placeCatalog = params.candidatePlaces
      .slice(0, 18)
      .map(
        (p) =>
          `- ${p.name} [${p.category}]${typeof p.rating === 'number' ? ` (${p.rating.toFixed(1)}★)` : ''}${
            p.address ? `: ${p.address}` : ''
          }`
      )
      .join('\n');

    const interaction = await createTextInteraction({
      system_instruction:
        'You are an expert travel planner updating ONE day of an itinerary based on the user request. Only use real place names from the provided verified places list. Never invent fake ratings, addresses, or venues. Return strict JSON.',
      input: [
        `Destination: ${params.destination}`,
        `Total Trip Budget: ${formatINR(params.budget)}`,
        `User Change Request: ${params.instruction}`,
        '',
        'CURRENT DAY PLAN JSON:',
        JSON.stringify(params.day),
        '',
        'VERIFIED REAL PLACES (Google Places API):',
        placeCatalog,
        '',
        'Return an updated day plan JSON with theme and 3 balanced activities (Morning, Afternoon, Evening). Keep estimated costs realistic for the budget.',
      ].join('\n'),
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            theme: { type: 'string' },
            activities: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  timeOfDay: { type: 'string', enum: ['Morning', 'Afternoon', 'Evening'] },
                  title: { type: 'string' },
                  placeName: { type: 'string' },
                  description: { type: 'string' },
                  estimatedDuration: { type: 'string' },
                  estimatedCostINR: { type: 'number' },
                  category: {
                    type: 'string',
                    enum: ['attraction', 'food', 'shopping', 'nature', 'history', 'hotel', 'transit'],
                  },
                },
                required: [
                  'timeOfDay',
                  'title',
                  'placeName',
                  'description',
                  'estimatedDuration',
                  'estimatedCostINR',
                  'category',
                ],
              },
            },
          },
          required: ['theme', 'activities'],
        },
      },
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '{}') as {
      theme?: string;
      activities?: ItineraryActivity[];
    };
    if (Array.isArray(parsed.activities) && parsed.activities.length > 0) {
      return {
        day: params.day.day,
        dateLabel: params.day.dateLabel,
        theme: parsed.theme || fallback.theme,
        activities: parsed.activities,
      };
    }
  } catch {
    // Fall back cleanly to deterministic swap using verified real places
  }

  return fallback;
}

// Restrict agent function declarations to query/planning MCP tools
const AGENT_ALLOWED_TOOLS = new Set([
  'search_destination',
  'search_places',
  'get_directions',
  'calculate_distance',
  'find_nearby_places',
  'find_hotels',
  'find_restaurants',
  'estimate_trip_cost',
  'generate_itinerary',
  'get_weather',
  'check_rain_probability',
  'get_indoor_places',
  'analyze_existing_itinerary',
  'generate_alternative_plan',
  'update_itinerary',
]);

export interface AgentChatOptions {
  message: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  tripContext?: {
    origin?: string;
    destination?: string;
    days?: number;
    budget?: number;
    travellers?: number;
    transportation?: TransportMode;
    preferences?: string[];
  };
  userLocation?: { lat: number; lng: number };
}

export async function runTravelAgentChat(options: AgentChatOptions): Promise<{
  reply: string;
  toolTrace: ToolCallTrace[];
  places: PlaceItem[];
}> {
  if (!isGeminiConfigured()) {
    throw new Error('GEMINI_API_KEY is not configured. Check Settings > Secrets.');
  }

  const mcpTools = await listMcpTools();
  const geminiTools = mcpTools
    .filter((t) => AGENT_ALLOWED_TOOLS.has(t.name))
    .map((t) => {
      const schema = t.inputSchema as { properties?: Record<string, unknown>; required?: string[] } | undefined;
      return {
        type: 'function' as const,
        name: t.name,
        description: t.description,
        parameters: {
          type: 'object' as const,
          properties: schema?.properties ?? {},
          required: schema?.required ?? [],
        },
      };
    });

  const contextLines: string[] = [];
  if (options.tripContext?.origin) contextLines.push(`Active origin: ${options.tripContext.origin}`);
  if (options.tripContext?.destination) contextLines.push(`Active destination: ${options.tripContext.destination}`);
  if (options.tripContext?.days) contextLines.push(`Trip duration: ${options.tripContext.days} days`);
  if (options.tripContext?.budget) contextLines.push(`Budget: INR ${options.tripContext.budget}`);
  if (options.tripContext?.travellers) contextLines.push(`Travellers: ${options.tripContext.travellers}`);
  if (options.tripContext?.transportation) contextLines.push(`Transport: ${options.tripContext.transportation}`);
  if (options.userLocation) {
    contextLines.push(`User GPS coordinates (with permission): ${options.userLocation.lat},${options.userLocation.lng}`);
  }

  const systemInstruction = [
    'You are the YatraSaathi AI Agent travel assistant with real MCP tools backed by Google Maps Platform and a deterministic INR cost estimator.',
    'Batch any independent MCP tool calls together in a single turn. Never invent places, hotels, restaurants, ratings, distances, or routes.',
    'Reply quickly in short, clear, voice-friendly plain text (avoid heavy markdown, under 6 concise lines). Format INR amounts cleanly (e.g. ₹18,500). If a tool returns an error, state it clearly.',
    contextLines.length > 0 ? `\nCurrent Trip Context:\n${contextLines.join('\n')}` : '',
  ].join('\n');

  // Build stateless replay input from conversation history
  const conversationInput: Array<Record<string, unknown>> = [];
  const recentHistory = (options.history ?? []).slice(-6);
  for (const msg of recentHistory) {
    conversationInput.push({
      type: msg.role === 'user' ? 'user_input' : 'model_output',
      content: [{ type: 'text', text: msg.content }],
    });
  }
  conversationInput.push({
    type: 'user_input',
    content: [{ type: 'text', text: options.message }],
  });

  const toolTrace: ToolCallTrace[] = [];
  const collectedPlaces: PlaceItem[] = [];
  let latestSteps: unknown[] = [...conversationInput];
  let finalReply = '';

  const maxTurns = 5;
  for (let turn = 0; turn < maxTurns; turn++) {
    const interaction = await createTextInteraction({
      system_instruction: systemInstruction,
      input: latestSteps as never,
      tools: geminiTools as never,
      store: false,
    });

    const steps = (interaction.steps ?? []) as Array<{
      type: string;
      id?: string;
      name?: string;
      arguments?: Record<string, unknown>;
    }>;

    const functionCalls = steps.filter((s) => s.type === 'function_call' && s.name && s.id);
    if (functionCalls.length === 0) {
      finalReply = interaction.output_text?.trim() || '';
      break;
    }

    const resultSteps = await Promise.all(
      functionCalls.map(async (call) => {
        const callArgs = (call.arguments ?? {}) as Record<string, unknown>;
        const toolResult = await callMcpTool<Record<string, unknown>>(call.name!, callArgs);
        toolTrace.push(toolResult.trace);

        // Extract any real Google Places items returned by the tool for UI cards/map
        const candidates = [
          ...(Array.isArray(toolResult.data.places) ? (toolResult.data.places as PlaceItem[]) : []),
          ...(Array.isArray(toolResult.data.hotels) ? (toolResult.data.hotels as PlaceItem[]) : []),
          ...(Array.isArray(toolResult.data.restaurants) ? (toolResult.data.restaurants as PlaceItem[]) : []),
        ];
        if (toolResult.data.place && typeof toolResult.data.place === 'object') {
          candidates.push(toolResult.data.place as PlaceItem);
        }
        collectedPlaces.push(...candidates);

        return {
          type: 'function_result' as const,
          call_id: call.id!,
          name: call.name!,
          result: JSON.stringify(toolResult.data),
        };
      })
    );

    latestSteps = [...latestSteps, ...steps, ...resultSteps];
  }

  if (!finalReply) {
    finalReply = 'I completed the requested lookups, but could not compose a final answer. Please rephrase your question.';
  }

  return {
    reply: finalReply,
    toolTrace,
    places: dedupePlaces(collectedPlaces).slice(0, 12),
  };
}
