import type {
  DailyWeatherForecast,
  DayPlan,
  ItineraryActivity,
  PlaceItem,
  RainAffectedActivity,
  RainImpactAnalysis,
  WeatherAlertInfo,
  WeatherData,
} from '../types/trip';

export const RAIN_PROBABILITY_THRESHOLD = 40;
export const HEAVY_RAIN_PROBABILITY_THRESHOLD = 70;
export const HEAVY_RAIN_MM_THRESHOLD = 10;

const OUTDOOR_KEYWORDS = [
  'beach',
  'fort',
  'park',
  'garden',
  'lake',
  'waterfall',
  'trek',
  'hike',
  'hill',
  'peak',
  'viewpoint',
  'sunset',
  'sunrise',
  'boat',
  'cruise',
  'island',
  'safari',
  'zoo',
  'outdoor',
  'stroll',
  'walk',
  'promenade',
  'street',
  'bazaar',
  'ghat',
  'dam',
  'ruins',
  'monument',
  'lighthouse',
  'pier',
  'bridge',
  'amphitheatre',
  'amusement',
  'theme park',
  'river',
  'valley',
  'canyon',
  'forest',
  'sanctuary',
  'national park',
  'trail',
  'kayak',
  'surf',
  'snorkel',
  'diving',
  'scenic',
];

const INDOOR_KEYWORDS = [
  'museum',
  'mall',
  'shopping mall',
  'art gallery',
  'gallery',
  'aquarium',
  'planetarium',
  'cinema',
  'theatre',
  'theater',
  'spa',
  'resort spa',
  'indoor',
  'gaming',
  'bowling',
  'arcade',
  'restaurant',
  'cafe',
  'coffee',
  'bistro',
  'dining',
  'lunch',
  'dinner',
  'breakfast',
  'check-in',
  'check in',
  'hotel',
  'departure',
  'airport',
  'station',
  'library',
  'science centre',
  'science center',
  'convention',
  'exhibition',
  'workshop',
  'cooking class',
];

export function isOutdoorActivity(activity: ItineraryActivity): boolean {
  if (activity.isIndoorReplacement) return false;
  if (activity.category === 'food' || activity.category === 'hotel' || activity.category === 'transit') {
    return false;
  }
  const text = `${activity.title} ${activity.placeName} ${activity.description}`.toLowerCase();

  if (INDOOR_KEYWORDS.some((kw) => text.includes(kw))) {
    // Allow explicit "shopping mall" or museum/gallery to stay indoor even if description mentions city walk
    if (!text.includes('beach') && !text.includes('waterfall') && !text.includes('trek')) {
      return false;
    }
  }
  if (OUTDOOR_KEYWORDS.some((kw) => text.includes(kw))) {
    return true;
  }
  if (activity.category === 'nature' || activity.category === 'history' || activity.category === 'attraction') {
    return true;
  }
  return false;
}

export function classifyRainDay(
  rainProbability: number,
  precipitationMm: number,
  conditionKind: DailyWeatherForecast['conditionKind']
): { isRainy: boolean; isHeavyRain: boolean } {
  const isThunder = conditionKind === 'thunderstorm' || conditionKind === 'heavy_rain';
  const isHeavyRain =
    isThunder ||
    rainProbability >= HEAVY_RAIN_PROBABILITY_THRESHOLD ||
    precipitationMm >= HEAVY_RAIN_MM_THRESHOLD;
  const isRainy =
    isHeavyRain ||
    conditionKind === 'rain' ||
    rainProbability >= RAIN_PROBABILITY_THRESHOLD ||
    precipitationMm >= 2;
  return { isRainy, isHeavyRain };
}

export function checkRainProbability(
  destination: string,
  forecasts: DailyWeatherForecast[]
): WeatherAlertInfo {
  const city = destination.trim() || 'your destination';
  const rainyDays = forecasts.filter((d) => d.isRainy || d.isHeavyRain);
  const heavyDays = forecasts.filter((d) => d.isHeavyRain);
  const maxRainProbability = forecasts.reduce(
    (max, d) => Math.max(max, Number.isFinite(d.rainProbability) ? d.rainProbability : 0),
    0
  );

  if (heavyDays.length > 0) {
    return {
      level: 'heavy_rain',
      title: `⛈️ Heavy Rain Expected in ${city}!`,
      message: `Heavy rain or thunderstorms are forecast on ${heavyDays
        .map((d) => d.dayLabel)
        .join(', ')}. Consider postponing outdoor activities and choosing safer indoor alternatives.`,
      affectedDates: heavyDays.map((d) => d.date),
      maxRainProbability,
    };
  }

  if (rainyDays.length > 0) {
    return {
      level: 'rain',
      title: `🌧️ Rain Expected in ${city}!`,
      message: `Rain is expected on ${rainyDays
        .map((d) => d.dayLabel)
        .join(', ')} (up to ${maxRainProbability}% chance). Your outdoor sightseeing activities may be affected — would you like to change your plan?`,
      affectedDates: rainyDays.map((d) => d.date),
      maxRainProbability,
    };
  }

  return {
    level: 'none',
    title: `☀️ Weather Looks Clear in ${city}`,
    message: `No significant rain is expected during your forecast window (peak rain chance ${maxRainProbability}%). Your outdoor itinerary looks suitable.`,
    affectedDates: [],
    maxRainProbability,
  };
}

export function matchDayForecast(
  dayIndex: number,
  startDate: string | undefined,
  weatherData: WeatherData
): DailyWeatherForecast | null {
  const pool =
    weatherData.travelDateForecasts.length > 0
      ? weatherData.travelDateForecasts
      : weatherData.forecast5Day;
  if (pool.length === 0) return null;

  if (startDate) {
    const base = new Date(`${startDate}T00:00:00Z`);
    if (!Number.isNaN(base.getTime())) {
      base.setUTCDate(base.getUTCDate() + dayIndex);
      const targetIso = base.toISOString().slice(0, 10);
      const exact = pool.find((f) => f.date === targetIso);
      if (exact) return exact;
    }
  }
  return pool[dayIndex] ?? null;
}

export function analyzeExistingItinerary(
  itinerary: DayPlan[],
  weatherData: WeatherData,
  startDate?: string
): RainImpactAnalysis {
  const affectedDaysSet = new Set<number>();
  const affectedActivities: RainAffectedActivity[] = [];

  itinerary.forEach((day, idx) => {
    const forecast = matchDayForecast(idx, startDate, weatherData);
    if (!forecast || (!forecast.isRainy && !forecast.isHeavyRain)) {
      return;
    }
    const reason = forecast.isHeavyRain
      ? `${forecast.condition} (${forecast.rainProbability}% rain chance, ${forecast.precipitationMm.toFixed(1)} mm)`
      : `${forecast.condition} (${forecast.rainProbability}% rain chance)`;

    for (const act of day.activities) {
      if (isOutdoorActivity(act)) {
        affectedDaysSet.add(day.day);
        affectedActivities.push({
          day: day.day,
          dateLabel: day.dateLabel,
          timeOfDay: act.timeOfDay,
          title: act.title,
          placeName: act.placeName,
          reason,
        });
      }
    }
  });

  const affectedDays = Array.from(affectedDaysSet).sort((a, b) => a - b);
  const summary =
    affectedActivities.length > 0
      ? `${affectedActivities.length} outdoor ${
          affectedActivities.length === 1 ? 'activity' : 'activities'
        } across ${affectedDays.length} rainy ${
          affectedDays.length === 1 ? 'day' : 'days'
        } can be swapped for indoor attractions.`
      : weatherData.rainAlert.level === 'none'
        ? 'Forecast is suitable for your outdoor itinerary — no changes needed.'
        : 'Rain is forecast, but your scheduled activities are already mostly indoors or dining-focused.';

  return {
    affectedDays,
    affectedActivities,
    summary,
  };
}

export function buildAlternativePlanDeterministic(
  itinerary: DayPlan[],
  indoorPlaces: PlaceItem[],
  budgetINR: number,
  weatherData: WeatherData,
  startDate?: string
): { alternativeItinerary: DayPlan[]; analysis: RainImpactAnalysis } {
  const analysis = analyzeExistingItinerary(itinerary, weatherData, startDate);
  const affectedDaySet = new Set(analysis.affectedDays);
  const usableIndoor = indoorPlaces.filter((p) => Boolean(p.name?.trim()));
  let indoorCursor = 0;

  // Estimate modest cost cap for swapped indoor stops so total stays near original budget
  const originalActivitiesTotal = itinerary.reduce(
    (sum, d) => sum + d.activities.reduce((s, a) => s + (a.estimatedCostINR || 0), 0),
    0
  );
  const maxReplacementCost =
    budgetINR > 0
      ? Math.max(250, Math.round(Math.min(budgetINR * 0.08, originalActivitiesTotal / Math.max(1, itinerary.length * 2))))
      : 450;

  const alternativeItinerary: DayPlan[] = itinerary.map((day, idx) => {
    if (!affectedDaySet.has(day.day)) {
      return {
        ...day,
        activities: day.activities.map((a) => ({ ...a })),
      };
    }

    const forecast = matchDayForecast(idx, startDate, weatherData);
    const weatherNote = forecast?.isHeavyRain
      ? 'Indoor swap for heavy rain safety.'
      : 'Indoor swap due to expected rain.';

    const updatedActivities = day.activities.map((act) => {
      if (!isOutdoorActivity(act)) {
        return { ...act };
      }
      const replacement = usableIndoor.length > 0 ? usableIndoor[indoorCursor % usableIndoor.length] : null;
      indoorCursor += 1;

      if (!replacement) {
        return { ...act };
      }

      const preservedCost =
        act.estimatedCostINR > 0
          ? Math.min(act.estimatedCostINR, Math.max(act.estimatedCostINR, maxReplacementCost))
          : maxReplacementCost;

      return {
        ...act,
        title: `Visit ${replacement.name}`,
        placeName: replacement.name,
        description: `${weatherNote} ${replacement.primaryType ? `${replacement.primaryType} — ` : ''}${
          replacement.address || 'Comfortable indoor alternative nearby.'
        }`,
        estimatedCostINR: preservedCost,
        category:
          replacement.primaryType?.toLowerCase().includes('mall') ||
          replacement.primaryType?.toLowerCase().includes('shop')
            ? ('shopping' as const)
            : ('attraction' as const),
        isIndoorReplacement: true,
        replacesActivityTitle: act.title,
      };
    });

    return {
      ...day,
      theme: day.theme.includes('Rain-Safe') ? day.theme : `${day.theme} (Rain-Safe Indoor Plan)`,
      activities: updatedActivities,
    };
  });

  return { alternativeItinerary, analysis };
}
