import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeExistingItinerary,
  buildAlternativePlanDeterministic,
  checkRainProbability,
  isOutdoorActivity,
} from './weatherAnalysis';
import type { DailyWeatherForecast, DayPlan, PlaceItem, WeatherData } from '../types/trip';

const sampleForecast = (overrides: Partial<DailyWeatherForecast>): DailyWeatherForecast => ({
  date: '2026-12-30',
  dayLabel: 'Wed, 30 Dec',
  tempMinC: 22,
  tempMaxC: 29,
  rainProbability: 10,
  precipitationMm: 0,
  humidity: 60,
  windSpeedKmh: 12,
  condition: 'Clear sky',
  conditionKind: 'sunny',
  isRainy: false,
  isHeavyRain: false,
  ...overrides,
});

const sampleWeather = (daily: DailyWeatherForecast[]): WeatherData => ({
  destination: 'Goa',
  location: { lat: 15.2993, lng: 74.124 },
  source: 'open_meteo',
  fetchedAt: new Date().toISOString(),
  current: {
    temperatureC: 27,
    humidity: 70,
    windSpeedKmh: 14,
    rainProbability: daily[0]?.rainProbability ?? 0,
    condition: daily[0]?.condition ?? 'Clear sky',
    conditionKind: daily[0]?.conditionKind ?? 'sunny',
    observedAt: new Date().toISOString(),
  },
  forecast5Day: daily,
  travelDateForecasts: daily,
  outsideForecastWindow: false,
  rainAlert: checkRainProbability('Goa', daily),
});

test('checkRainProbability differentiates clear, rain, and heavy rain forecasts', () => {
  const clear = checkRainProbability('Goa', [sampleForecast({})]);
  assert.equal(clear.level, 'none');
  assert.match(clear.title, /Clear/i);

  const rain = checkRainProbability('Goa', [
    sampleForecast({ rainProbability: 55, isRainy: true, condition: 'Rain showers', conditionKind: 'rain' }),
  ]);
  assert.equal(rain.level, 'rain');
  assert.match(rain.title, /Rain Expected in Goa/i);

  const heavy = checkRainProbability('Goa', [
    sampleForecast({
      rainProbability: 85,
      precipitationMm: 18,
      isRainy: true,
      isHeavyRain: true,
      condition: 'Heavy rain',
      conditionKind: 'heavy_rain',
    }),
  ]);
  assert.equal(heavy.level, 'heavy_rain');
  assert.match(heavy.title, /Heavy Rain/i);
});

test('isOutdoorActivity classifies outdoor vs indoor activities accurately', () => {
  assert.equal(
    isOutdoorActivity({
      timeOfDay: 'Morning',
      title: 'Visit Baga Beach',
      placeName: 'Baga Beach',
      description: 'Relax on the sandy shoreline.',
      estimatedDuration: '2 hours',
      estimatedCostINR: 300,
      category: 'nature',
    }),
    true
  );

  assert.equal(
    isOutdoorActivity({
      timeOfDay: 'Afternoon',
      title: 'Lunch at Fisherman Wharf',
      placeName: 'Fisherman Wharf',
      description: 'Coastal dining.',
      estimatedDuration: '1.5 hours',
      estimatedCostINR: 1200,
      category: 'food',
    }),
    false
  );

  assert.equal(
    isOutdoorActivity({
      timeOfDay: 'Evening',
      title: 'Explore Goa State Museum',
      placeName: 'Goa State Museum',
      description: 'Indoor museum exhibits.',
      estimatedDuration: '2 hours',
      estimatedCostINR: 200,
      category: 'attraction',
    }),
    false
  );
});

test('analyzeExistingItinerary and buildAlternativePlanDeterministic only swap rainy outdoor activities', () => {
  const itinerary: DayPlan[] = [
    {
      day: 1,
      dateLabel: 'Wed, 30 Dec',
      theme: 'Beaches',
      activities: [
        {
          timeOfDay: 'Morning',
          title: 'Baga Beach Walk',
          placeName: 'Baga Beach',
          description: 'Beach sightseeing.',
          estimatedDuration: '2 hours',
          estimatedCostINR: 300,
          category: 'nature',
        },
        {
          timeOfDay: 'Afternoon',
          title: 'Seafood Lunch',
          placeName: 'Local Cafe',
          description: 'Lunch indoors.',
          estimatedDuration: '1 hour',
          estimatedCostINR: 900,
          category: 'food',
        },
      ],
    },
    {
      day: 2,
      dateLabel: 'Thu, 31 Dec',
      theme: 'Forts',
      activities: [
        {
          timeOfDay: 'Morning',
          title: 'Fort Aguada',
          placeName: 'Fort Aguada',
          description: 'Sea fort views.',
          estimatedDuration: '2 hours',
          estimatedCostINR: 400,
          category: 'history',
        },
      ],
    },
  ];

  const weather = sampleWeather([
    sampleForecast({ date: '2026-12-30', dayLabel: 'Wed, 30 Dec', rainProbability: 65, isRainy: true, conditionKind: 'rain', condition: 'Rain' }),
    sampleForecast({ date: '2026-12-31', dayLabel: 'Thu, 31 Dec', rainProbability: 5, isRainy: false, conditionKind: 'sunny', condition: 'Clear sky' }),
  ]);

  const indoorPlaces: PlaceItem[] = [
    {
      id: 'm1',
      name: 'Mall De Goa',
      address: 'Porvorim, Goa',
      location: { lat: 15.52, lng: 73.83 },
      category: 'attraction',
      primaryType: 'Shopping mall',
    },
  ];

  const analysis = analyzeExistingItinerary(itinerary, weather, '2026-12-30');
  assert.deepEqual(analysis.affectedDays, [1]);
  assert.equal(analysis.affectedActivities.length, 1);
  assert.equal(analysis.affectedActivities[0].placeName, 'Baga Beach');

  const { alternativeItinerary } = buildAlternativePlanDeterministic(
    itinerary,
    indoorPlaces,
    20000,
    weather,
    '2026-12-30'
  );

  // Day 1 outdoor beach swapped for Mall De Goa; lunch preserved; Day 2 sunny fort preserved
  assert.equal(alternativeItinerary[0].activities[0].placeName, 'Mall De Goa');
  assert.equal(alternativeItinerary[0].activities[0].isIndoorReplacement, true);
  assert.equal(alternativeItinerary[0].activities[1].placeName, 'Local Cafe');
  assert.equal(alternativeItinerary[1].activities[0].placeName, 'Fort Aguada');
  assert.equal(alternativeItinerary.length, itinerary.length);
});
