import type { DayPlan, ItineraryActivity, PlaceItem } from '../types/trip';

export function replaceDayInItinerary(itinerary: DayPlan[], updatedDay: DayPlan): DayPlan[] {
  return itinerary.map((day) => (day.day === updatedDay.day ? updatedDay : day));
}

export function applyPlaceSwapToActivity(
  activity: ItineraryActivity,
  place: PlaceItem
): ItineraryActivity {
  const categoryMap: Record<PlaceItem['category'], ItineraryActivity['category']> = {
    restaurant: 'food',
    hotel: 'hotel',
    attraction: 'attraction',
    sightseeing: 'attraction',
    origin: 'transit',
    destination: 'attraction',
  };

  const nextTitle =
    place.category === 'restaurant'
      ? `Dining at ${place.name}`
      : place.category === 'hotel'
        ? `Check-in / Relax at ${place.name}`
        : `Visit ${place.name}`;

  const descParts: string[] = [];
  if (place.summary) descParts.push(place.summary);
  else if (place.address) descParts.push(place.address);
  if (typeof place.rating === 'number') {
    descParts.push(`Rated ${place.rating.toFixed(1)}★ on Google Maps.`);
  }

  return {
    ...activity,
    title: nextTitle,
    placeName: place.name,
    description: descParts.join(' ') || activity.description,
    category: categoryMap[place.category] ?? activity.category,
    replacesActivityTitle:
      activity.placeName && activity.placeName !== place.name
        ? activity.title
        : activity.replacesActivityTitle,
  };
}

export function createBlankActivity(
  timeOfDay: ItineraryActivity['timeOfDay'] = 'Afternoon'
): ItineraryActivity {
  return {
    timeOfDay,
    title: 'New Stop',
    placeName: '',
    description: '',
    estimatedDuration: '2 hours',
    estimatedCostINR: 0,
    category: 'attraction',
  };
}

export function buildDeterministicDayChange(
  day: DayPlan,
  candidatePlaces: PlaceItem[],
  instruction: string
): DayPlan {
  const normalized = instruction.trim().toLowerCase();
  const existingNames = new Set(day.activities.map((a) => a.placeName.trim().toLowerCase()));
  const pool = candidatePlaces.filter(
    (p) => p.name && !existingNames.has(p.name.trim().toLowerCase())
  );

  const wantsFood = /\b(food|dining|restaurant|eat|cafe|lunch|dinner|biryani)\b/i.test(normalized);
  const wantsHotel = /\b(relax|rest|slow|chill|spa|hotel|leisure)\b/i.test(normalized);
  const wantsShopping = /\b(shop|shopping|mall|market|bazaar|souvenir)\b/i.test(normalized);
  const wantsIndoor = /\b(indoor|rain|museum|gallery|mall|cinema|ac)\b/i.test(normalized);

  const scorePlace = (p: PlaceItem): number => {
    const text = `${p.name} ${p.primaryType || ''} ${p.summary || ''}`.toLowerCase();
    let score = typeof p.rating === 'number' ? p.rating : 3.5;
    if (wantsFood && (p.category === 'restaurant' || /restaurant|cafe|bakery|food/.test(text))) {
      score += 5;
    }
    if (wantsHotel && (p.category === 'hotel' || /hotel|resort|spa|lounge/.test(text))) {
      score += 5;
    }
    if (wantsShopping && /mall|market|shopping|bazaar|store|plaza/.test(text)) {
      score += 5;
    }
    if (wantsIndoor && /museum|gallery|mall|cinema|theater|aquarium|bowling|indoor/.test(text)) {
      score += 5;
    }
    return score;
  };

  const ranked = [...(pool.length > 0 ? pool : candidatePlaces)].sort(
    (a, b) => scorePlace(b) - scorePlace(a)
  );
  if (ranked.length === 0) {
    return {
      ...day,
      theme: instruction.trim() ? `${day.theme} (${instruction.trim().slice(0, 32)})` : day.theme,
    };
  }

  let pickIdx = 0;
  const updatedActivities = day.activities.map((act) => {
    const replacement = ranked[pickIdx % ranked.length];
    pickIdx += 1;
    if (!replacement) return act;
    return applyPlaceSwapToActivity(act, replacement);
  });

  const themeSuffix = wantsFood
    ? 'Food & Local Flavours'
    : wantsIndoor
      ? 'Indoor Highlights'
      : wantsShopping
        ? 'Shopping & City Spots'
        : wantsHotel
          ? 'Relaxed Exploration'
          : 'Refreshed Plan';

  return {
    ...day,
    theme: themeSuffix,
    activities: updatedActivities,
  };
}
