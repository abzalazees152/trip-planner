import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import {
  computeRoute,
  geocodeLocation,
  MapsApiError,
  searchNearbyPlaces,
  searchPlacesText,
} from './googleMapsService';
import { synthesizeSpeech, transcribeAudio, VoiceServiceError } from './voiceService';
import { createTextInteraction, isGeminiConfigured } from './geminiClient';
import { findIndoorPlaces, getWeatherForecast, WeatherServiceError } from './weatherService';
import {
  analyzeExistingItinerary,
  buildAlternativePlanDeterministic,
  checkRainProbability,
} from '../src/utils/weatherAnalysis';
import { estimateTripCost, formatDistanceKm, formatDuration } from '../src/utils/tripMath';
import type { DailyWeatherForecast, DayPlan, PlaceItem, TransportMode, WeatherData } from '../src/types/trip';

function jsonResult(payload: unknown, isError = false) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(payload) }],
    isError,
  };
}

function errorResult(err: unknown) {
  if (err instanceof MapsApiError) {
    return jsonResult(
      {
        error: err.message,
        code: err.code,
        quotaExceeded: err.quotaExceeded,
        status: err.status,
      },
      true
    );
  }
  if (err instanceof VoiceServiceError || err instanceof WeatherServiceError) {
    return jsonResult(
      {
        error: err.message,
        code: err.code,
        status: err.status,
      },
      true
    );
  }
  return jsonResult(
    {
      error: err instanceof Error ? err.message : 'Unexpected MCP tool error.',
      code: 'TOOL_EXECUTION_ERROR',
    },
    true
  );
}

function mapCategoryToPlacesCategory(cat: string): PlaceItem['category'] {
  const lower = cat.toLowerCase();
  if (lower.includes('sightseeing') || lower.includes('viewpoint')) return 'sightseeing';
  if (lower.includes('tourist attraction') || lower.includes('historical') || lower.includes('attractions')) {
    return 'attraction';
  }
  if (lower.includes('hotel') || lower.includes('lodging') || lower.includes('stay')) return 'hotel';
  if (lower.includes('restaurant') || lower.includes('food') || lower.includes('dining') || lower.includes('cafe')) {
    return 'restaurant';
  }
  return 'attraction';
}

function mapCategoryToIncludedTypes(cat: string): string[] {
  const lower = cat.toLowerCase();
  if (lower.includes('hotel') || lower.includes('lodging')) return ['hotel', 'lodging'];
  if (lower.includes('restaurant') || lower.includes('food') || lower.includes('cafe')) return ['restaurant', 'cafe'];
  if (lower.includes('shop')) return ['shopping_mall', 'market'];
  if (lower.includes('religious') || lower.includes('temple')) return ['hindu_temple', 'mosque', 'church'];
  if (lower.includes('park') || lower.includes('nature')) return ['park', 'national_park'];
  return ['tourist_attraction', 'museum', 'park'];
}

function budgetToPriceLevels(budgetINR?: number, days?: number): string[] | undefined {
  if (!budgetINR || budgetINR <= 0) return undefined;
  const perDay = budgetINR / Math.max(1, days || 2);
  if (perDay < 2500) return ['PRICE_LEVEL_FREE', 'PRICE_LEVEL_INEXPENSIVE'];
  if (perDay < 4500) return ['PRICE_LEVEL_INEXPENSIVE', 'PRICE_LEVEL_MODERATE'];
  if (perDay < 9000) return ['PRICE_LEVEL_MODERATE', 'PRICE_LEVEL_EXPENSIVE'];
  return undefined;
}

export function createTripPlannerMcpServer(): McpServer {
  const server = new McpServer({
    name: 'ai-smart-trip-planner-mcp',
    version: '1.0.0',
  });

  // Location Tools
  server.tool(
    'search_destination',
    'Search and geocode a destination or starting location via Google Geocoding API.',
    {
      location: z.string().min(2).describe('City, landmark, or address to search.'),
    },
    async ({ location }) => {
      try {
        const place = await geocodeLocation(location);
        return jsonResult({ place, source: 'google_geocoding_api' });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // Google Maps Tools
  server.tool(
    'search_places',
    'Find tourist attractions, sightseeing locations, hotels, restaurants, or shops using Google Places API (New).',
    {
      location: z.string().min(2).describe('City or area name to search in.'),
      category: z
        .string()
        .default('tourist attractions')
        .describe('Category such as tourist attractions, historical places, sightseeing, beaches, shopping.'),
    },
    async ({ location, category }) => {
      try {
        const placeCategory = mapCategoryToPlacesCategory(category);
        const places = await searchPlacesText(`${category} in ${location}`, placeCategory, {
          maxResultCount: 8,
        });
        return jsonResult({ places, count: places.length, source: 'google_places_api_new' });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    'get_directions',
    'Retrieve real route directions, distance, duration, and encoded polyline via Google Routes API.',
    {
      origin: z.string().min(2).describe('Starting location name or address.'),
      destination: z.string().min(2).describe('Destination location name or address.'),
      mode: z.enum(['Car', 'Bus', 'Train', 'Flight', 'Bike']).default('Car'),
    },
    async ({ origin, destination, mode }) => {
      try {
        const route = await computeRoute(origin, destination, mode as TransportMode);
        return jsonResult({
          route,
          formattedDistance: formatDistanceKm(route.distanceMeters),
          formattedDuration: formatDuration(route.durationSeconds),
          source: route.source,
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    'calculate_distance',
    'Calculate travel distance and estimated road duration between origin and destination using Google Routes API.',
    {
      origin: z.string().min(2).describe('Starting location.'),
      destination: z.string().min(2).describe('Destination location.'),
    },
    async ({ origin, destination }) => {
      try {
        const route = await computeRoute(origin, destination, 'Car');
        return jsonResult({
          origin: route.originLabel,
          destination: route.destinationLabel,
          distanceMeters: route.distanceMeters,
          distanceKm: Math.round((route.distanceMeters / 1000) * 10) / 10,
          durationSeconds: route.durationSeconds,
          formattedDistance: formatDistanceKm(route.distanceMeters),
          formattedDuration: formatDuration(route.durationSeconds),
          source: route.source,
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    'find_nearby_places',
    'Find nearby attractions, hotels, restaurants, or services within a radius around a location using Places API (New).',
    {
      location: z.string().min(2).describe('Location name or "lat,lng" coordinate pair.'),
      radius: z.number().min(500).max(50000).default(5000).describe('Search radius in meters.'),
      category: z.string().default('tourist_attraction').describe('Place category to find nearby.'),
    },
    async ({ location, radius, category }) => {
      try {
        const coordMatch = location.trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
        const center = coordMatch
          ? { lat: Number(coordMatch[1]), lng: Number(coordMatch[2]) }
          : (await geocodeLocation(location)).location;

        const places = await searchNearbyPlaces(
          center,
          radius,
          mapCategoryToIncludedTypes(category),
          mapCategoryToPlacesCategory(category),
          8
        );
        return jsonResult({ center, radius, places, count: places.length, source: 'google_places_nearby_api' });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // Trip Planning Tools
  server.tool(
    'find_hotels',
    'Search real hotels near a destination matched to the trip budget using Google Places API (New).',
    {
      location: z.string().min(2).describe('Destination city or neighborhood.'),
      budget: z.number().min(0).default(8000).describe('Total trip budget in INR.'),
    },
    async ({ location, budget }) => {
      try {
        const priceLevels = budgetToPriceLevels(budget, 3);
        const qualifier =
          budget > 0 && budget <= 10000
            ? 'low budget hostel guesthouse lodge'
            : budget > 0 && budget < 18000
              ? 'budget friendly'
              : budget > 45000
                ? 'luxury'
                : 'top rated';
        let hotels = await searchPlacesText(`${qualifier} hotels in ${location}`, 'hotel', {
          maxResultCount: 8,
          priceLevels,
        });
        if (hotels.length === 0) {
          hotels = await searchPlacesText(`budget hotels in ${location}`, 'hotel', {
            maxResultCount: 8,
          });
        }
        return jsonResult({ hotels, count: hotels.length, source: 'google_places_api_new' });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    'find_restaurants',
    'Search real restaurants near a destination matched to the trip budget using Google Places API (New).',
    {
      location: z.string().min(2).describe('Destination city or neighborhood.'),
      budget: z.number().min(0).default(8000).describe('Total trip budget in INR.'),
    },
    async ({ location, budget }) => {
      try {
        const priceLevels = budgetToPriceLevels(budget, 3);
        const qualifier =
          budget > 0 && budget <= 10000
            ? 'cheap budget local eateries street food'
            : budget > 0 && budget < 18000
              ? 'affordable local restaurants'
              : 'popular local restaurants';
        let restaurants = await searchPlacesText(`${qualifier} in ${location}`, 'restaurant', {
          maxResultCount: 8,
          priceLevels,
        });
        if (restaurants.length === 0) {
          restaurants = await searchPlacesText(`affordable restaurants in ${location}`, 'restaurant', {
            maxResultCount: 8,
          });
        }
        return jsonResult({ restaurants, count: restaurants.length, source: 'google_places_api_new' });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    'estimate_trip_cost',
    'Estimate total and per-person travel expenses in INR using real route distance when available.',
    {
      origin: z.string().min(2),
      destination: z.string().min(2),
      days: z.number().int().min(1).max(21).default(3),
      travellers: z.number().int().min(1).max(30).default(2),
      mode: z.enum(['Car', 'Bus', 'Train', 'Flight', 'Bike']).default('Car'),
      budget: z.number().min(0).default(20000),
      distanceKm: z.number().min(0).optional(),
    },
    async ({ origin, destination, days, travellers, mode, budget, distanceKm }) => {
      try {
        let km = distanceKm ?? 0;
        let source = 'provided_distance';
        if (km <= 0) {
          try {
            const route = await computeRoute(origin, destination, mode as TransportMode);
            km = Math.round((route.distanceMeters / 1000) * 10) / 10;
            source = 'google_routes_api';
          } catch {
            km = 0;
            source = 'distance_unavailable';
          }
        }
        const expenses = estimateTripCost({
          distanceKm: km,
          days,
          travellers,
          mode: mode as TransportMode,
          budgetINR: budget,
        });
        return jsonResult({ origin, destination, days, travellers, mode, distanceKm: km, expenses, source });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    'generate_itinerary',
    'Generate a personalized day-by-day itinerary using real Google Places data and Gemini AI.',
    {
      destination: z.string().min(2),
      days: z.number().int().min(1).max(14).default(3),
      budget: z.number().min(0).default(20000),
      preferences: z.array(z.string()).default(['Historical Places', 'Food']),
    },
    async ({ destination, days, budget, preferences }) => {
      try {
        if (!isGeminiConfigured()) {
          return jsonResult(
            { error: 'GEMINI_API_KEY is not configured on the server.', code: 'GEMINI_NOT_CONFIGURED' },
            true
          );
        }

        const [attractions, restaurants] = await Promise.all([
          searchPlacesText(`${preferences.slice(0, 2).join(' ')} tourist attractions in ${destination}`, 'attraction', {
            maxResultCount: 8,
          }).catch(() => [] as PlaceItem[]),
          searchPlacesText(`best local restaurants in ${destination}`, 'restaurant', {
            maxResultCount: 6,
          }).catch(() => [] as PlaceItem[]),
        ]);

        const placeNames = attractions.map((p) => `${p.name} (${p.address})`).join('\n');
        const restaurantNames = restaurants.map((p) => `${p.name} (${p.address})`).join('\n');

        const interaction = await createTextInteraction({
          system_instruction:
            'You are a precise travel itinerary planner. Only schedule real places provided in the tool context. Never invent place names, ratings, or addresses.',
          input: `Create a ${days}-day itinerary for ${destination} with a budget of INR ${budget} focused on: ${preferences.join(
            ', '
          )}.\nVerified attractions from Google Places:\n${placeNames || 'None returned'}\nVerified restaurants from Google Places:\n${restaurantNames || 'None returned'}`,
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
                          },
                          required: ['timeOfDay', 'title', 'placeName', 'description', 'estimatedDuration', 'estimatedCostINR'],
                        },
                      },
                    },
                    required: ['day', 'theme', 'activities'],
                  },
                },
                travelTips: { type: 'array', items: { type: 'string' } },
              },
              required: ['itinerary', 'travelTips'],
            },
          },
        });

        const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
        return jsonResult({
          destination,
          days,
          attractions,
          restaurants,
          ...parsed,
          source: 'mcp_places_and_gemini',
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // Server-side Voice Service Tools (distinct from browser microphone capture)
  server.tool(
    'speech_to_text',
    'Convert recorded base64 audio into text via Gemini audio transcription.',
    {
      audio: z.string().min(10).describe('Base64-encoded audio data.'),
      mimeType: z.string().default('audio/webm').describe('MIME type of the audio recording.'),
    },
    async ({ audio, mimeType }) => {
      try {
        const result = await transcribeAudio(audio, mimeType);
        return jsonResult(result);
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    'text_to_speech',
    'Convert text into speech audio via Gemini Speech.',
    {
      text: z.string().min(1).max(2500).describe('Text to synthesize into spoken audio.'),
      engine: z.enum(['gemini', 'auto']).default('auto'),
    },
    async ({ text, engine }) => {
      try {
        const result = await synthesizeSpeech(text, { engine });
        return jsonResult({
          engine: result.engine,
          mimeType: result.mimeType,
          audioBytesLength: Buffer.from(result.audioBase64, 'base64').length,
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  // Weather Forecast & Rain Detection Tools
  server.tool(
    'get_weather',
    'Fetch live weather forecast, current conditions, rain probability, humidity, and wind speed for a travel destination and optional date range.',
    {
      destination: z.string().min(2).describe('Destination city or location name.'),
      date: z.string().optional().describe('Travel start date in YYYY-MM-DD format.'),
      returnDate: z.string().optional().describe('Optional travel return date in YYYY-MM-DD format.'),
    },
    async ({ destination, date, returnDate }) => {
      try {
        const weather = await getWeatherForecast({
          destination,
          startDate: date,
          returnDate,
        });
        return jsonResult({ weather, source: weather.source });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    'check_rain_probability',
    'Evaluate rain risk and return a structured alert level (none, rain, heavy_rain) from live weather forecast data.',
    {
      weather_data: z.record(z.string(), z.unknown()).describe('WeatherData JSON object returned by get_weather.'),
    },
    async ({ weather_data }) => {
      try {
        const destination = String(weather_data.destination || 'your destination');
        const rawList = Array.isArray(weather_data.travelDateForecasts)
          ? (weather_data.travelDateForecasts as DailyWeatherForecast[])
          : Array.isArray(weather_data.forecast5Day)
            ? (weather_data.forecast5Day as DailyWeatherForecast[])
            : [];
        const alert = checkRainProbability(destination, rawList);
        return jsonResult({ alert, rainDetected: alert.level !== 'none' });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    'get_indoor_places',
    'Find real nearby indoor alternatives (museums, shopping malls, art galleries, aquariums, indoor entertainment) via Google Maps Places API (New).',
    {
      destination: z.string().min(2).describe('Destination city or location name.'),
    },
    async ({ destination }) => {
      try {
        const places = await findIndoorPlaces(destination);
        return jsonResult({ places, count: places.length, source: 'google_places_api_new' });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    'analyze_existing_itinerary',
    'Analyze a day-by-day trip itinerary against live weather forecast data to identify outdoor activities impacted by rain.',
    {
      itinerary: z.array(z.record(z.string(), z.unknown())).describe('Array of DayPlan objects.'),
      weather_data: z.record(z.string(), z.unknown()).describe('WeatherData object returned by get_weather.'),
      startDate: z.string().optional().describe('Optional trip start date in YYYY-MM-DD format.'),
    },
    async ({ itinerary, weather_data, startDate }) => {
      try {
        const analysis = analyzeExistingItinerary(
          itinerary as unknown as DayPlan[],
          weather_data as unknown as WeatherData,
          startDate
        );
        return jsonResult({ analysis });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    'generate_alternative_plan',
    'Replace rain-affected outdoor activities with real indoor alternatives while keeping original budget and trip duration intact.',
    {
      itinerary: z.array(z.record(z.string(), z.unknown())).describe('Existing DayPlan array.'),
      indoor_places: z.array(z.record(z.string(), z.unknown())).describe('Verified indoor PlaceItem array from Google Places API.'),
      budget: z.number().min(0).default(20000).describe('Total trip budget in INR.'),
      weather_data: z.record(z.string(), z.unknown()).optional().describe('Optional WeatherData object for date-specific swaps.'),
      startDate: z.string().optional(),
    },
    async ({ itinerary, indoor_places, budget, weather_data, startDate }) => {
      try {
        const fallbackWeather =
          (weather_data as unknown as WeatherData | undefined) ??
          ({
            destination: '',
            location: { lat: 0, lng: 0 },
            source: 'open_meteo',
            fetchedAt: new Date().toISOString(),
            current: {
              temperatureC: 0,
              humidity: 0,
              windSpeedKmh: 0,
              rainProbability: 60,
              condition: 'Rain',
              conditionKind: 'rain',
              observedAt: new Date().toISOString(),
            },
            forecast5Day: [],
            travelDateForecasts: [],
            outsideForecastWindow: false,
            rainAlert: {
              level: 'rain',
              title: 'Rain Expected',
              message: 'Swapping outdoor activities for indoor alternatives.',
              affectedDates: [],
              maxRainProbability: 60,
            },
          } as WeatherData);

        const result = buildAlternativePlanDeterministic(
          itinerary as unknown as DayPlan[],
          indoor_places as unknown as PlaceItem[],
          budget,
          fallbackWeather,
          startDate
        );
        return jsonResult({
          alternativeItinerary: result.alternativeItinerary,
          analysis: result.analysis,
          source: 'deterministic_indoor_replanner',
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  server.tool(
    'update_itinerary',
    'Validate and normalize an updated itinerary plan ready to be applied by the user.',
    {
      new_plan: z.array(z.record(z.string(), z.unknown())).describe('Updated DayPlan array.'),
    },
    async ({ new_plan }) => {
      try {
        const normalized = (new_plan as unknown as DayPlan[]).map((day, idx) => ({
          day: idx + 1,
          dateLabel: day.dateLabel || `Day ${idx + 1}`,
          theme: day.theme || `Day ${idx + 1}`,
          activities: Array.isArray(day.activities) ? day.activities : [],
        }));
        return jsonResult({
          itinerary: normalized,
          days: normalized.length,
          status: 'ready_to_apply',
        });
      } catch (err) {
        return errorResult(err);
      }
    }
  );

  return server;
}
