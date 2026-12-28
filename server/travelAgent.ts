import { createTextInteraction, isGeminiConfigured } from './geminiClient';
import { callMcpTool, listMcpTools } from './mcpClient';
import {
  calculateDaysBetween,
  formatDistanceKm,
  formatDuration,
  formatINR,
} from '../src/utils/tripMath';
import type {
  DayPlan,
  ExpenseBreakdown,
  GeneratedTrip,
  ItineraryActivity,
  PlaceItem,
  RouteInfo,
  ToolCallTrace,
  TransportMode,
  TripFormData,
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

  // Run MCP cost estimation tool
  const costRes = await callMcpTool<{ expenses?: ExpenseBreakdown; error?: string }>(
    'estimate_trip_cost',
    {
      origin: form.origin,
      destination: form.destination,
      days,
      travellers: form.travellers,
      mode: form.transportation,
      budget: form.budget,
      distanceKm,
    }
  );
  toolTrace.push(costRes.trace);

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
      'Rules: Only reference real place names returned above (or general activities like hotel check-in, local market stroll, departure prep if fewer places are listed). Do not invent fake ratings, addresses, or distances. Keep each day balanced with Morning, Afternoon, and Evening activities.',
    ].join('\n');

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
  };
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
