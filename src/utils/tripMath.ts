import type { ExpenseBreakdown, TransportMode, TripFormData } from '../types/trip';

export const TRAVEL_PREFERENCES = [
  'Adventure',
  'Nature',
  'Historical Places',
  'Beaches',
  'Shopping',
  'Food',
  'Family Trip',
  'Religious Places',
] as const;

export const TRANSPORT_MODES: TransportMode[] = [
  'Car',
  'Bus',
  'Train',
  'Flight',
  'Bike',
];

export function calculateDaysBetween(startDate: string, returnDate: string): number {
  const start = new Date(`${startDate}T00:00:00Z`);
  const end = new Date(`${returnDate}T00:00:00Z`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return 1;
  }
  const diffMs = end.getTime() - start.getTime();
  const diffDays = Math.floor(diffMs / 86_400_000) + 1;
  return Math.max(1, diffDays);
}

export function formatINR(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount) : 0;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(safe);
}

export function calculateStraightLineKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h =
    sinLat * sinLat + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLng * sinLng;
  return R * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export function formatPriceLevel(level?: string): string | null {
  switch (level) {
    case 'PRICE_LEVEL_FREE':
      return 'Free';
    case 'PRICE_LEVEL_INEXPENSIVE':
      return '₹ · Budget';
    case 'PRICE_LEVEL_MODERATE':
      return '₹₹ · Moderate';
    case 'PRICE_LEVEL_EXPENSIVE':
      return '₹₹₹ · Upscale';
    case 'PRICE_LEVEL_VERY_EXPENSIVE':
      return '₹₹₹₹ · Luxury';
    default:
      return null;
  }
}

export function formatDistanceKm(distanceMeters: number): string {
  if (!Number.isFinite(distanceMeters) || distanceMeters <= 0) {
    return '0 km';
  }
  const km = distanceMeters / 1000;
  return km < 10 ? `${km.toFixed(1)} km` : `${Math.round(km).toLocaleString('en-IN')} km`;
}

export function formatDuration(durationSeconds: number): string {
  if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    return '0 min';
  }
  const totalMinutes = Math.round(durationSeconds / 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours === 0) return `${minutes} min`;
  if (minutes === 0) return `${hours} hr`;
  return `${hours} hr ${minutes} min`;
}

export function parseDurationStringSeconds(durationStr?: string): number {
  if (!durationStr) return 0;
  const match = durationStr.match(/^([\d.]+)s$/i);
  if (!match) return 0;
  const parsed = Number(match[1]);
  return Number.isFinite(parsed) ? Math.round(parsed) : 0;
}

export const LOW_BUDGET_PRESETS = [3000, 5000, 8000, 12000] as const;

export type BudgetTier = 'ultra_budget' | 'budget' | 'moderate' | 'luxury';

export function getBudgetTier(budgetINR: number, travellers: number, days: number): BudgetTier {
  const safeTravellers = Math.max(1, Math.round(travellers || 1));
  const safeDays = Math.max(1, Math.round(days || 1));
  if (!Number.isFinite(budgetINR) || budgetINR <= 0) return 'budget';
  const perPersonPerDay = budgetINR / (safeTravellers * safeDays);
  if (perPersonPerDay <= 2000) return 'ultra_budget';
  if (perPersonPerDay <= 4000) return 'budget';
  if (perPersonPerDay <= 9000) return 'moderate';
  return 'luxury';
}

export function isLowBudgetTrip(budgetINR: number, travellers: number, days: number): boolean {
  const tier = getBudgetTier(budgetINR, travellers, days);
  return tier === 'ultra_budget' || tier === 'budget';
}

export interface CostInput {
  distanceKm: number;
  days: number;
  travellers: number;
  mode: TransportMode;
  budgetINR: number;
}

export function estimateTripCost(input: CostInput): ExpenseBreakdown {
  const days = Math.max(1, Math.min(30, Math.round(input.days || 1)));
  const travellers = Math.max(1, Math.min(50, Math.round(input.travellers || 1)));
  const distanceKm = Math.max(0, Number.isFinite(input.distanceKm) ? input.distanceKm : 0);
  const roundTripKm = distanceKm * 2;
  const budgetINR = Math.max(0, Number.isFinite(input.budgetINR) ? input.budgetINR : 0);
  const nights = Math.max(1, days - 1);
  const tier = getBudgetTier(budgetINR, travellers, days);
  const ultraBudget = tier === 'ultra_budget';
  const budgetFriendly = ultraBudget || tier === 'budget';

  // Per-km/per-ticket planning rates in INR (transparently documented in assumptions)
  let transport = 0;
  let modeAssumption = '';
  switch (input.mode) {
    case 'Car': {
      const vehicles = Math.ceil(travellers / 5);
      const ratePerKm = ultraBudget ? 9.5 : 11.5;
      transport = Math.round(roundTripKm * ratePerKm * vehicles);
      modeAssumption = `Car fuel & tolls estimated at ₹${ratePerKm}/km round-trip (${Math.round(roundTripKm)} km × ${vehicles} vehicle${vehicles > 1 ? 's' : ''}).`;
      break;
    }
    case 'Bike': {
      const bikes = Math.ceil(travellers / 2);
      const ratePerKm = ultraBudget ? 3.5 : 4.2;
      transport = Math.round(roundTripKm * ratePerKm * bikes);
      modeAssumption = `Bike fuel estimated at ₹${ratePerKm}/km round-trip (${Math.round(roundTripKm)} km × ${bikes} bike${bikes > 1 ? 's' : ''}).`;
      break;
    }
    case 'Bus': {
      const rate = ultraBudget ? 1.4 : budgetFriendly ? 1.75 : 2.1;
      const floor = ultraBudget ? 250 : 450;
      const farePerPerson = Math.max(floor, Math.round(roundTripKm * rate));
      transport = farePerPerson * travellers;
      modeAssumption = ultraBudget
        ? `Express/ordinary bus estimated at ₹${farePerPerson.toLocaleString('en-IN')}/person round-trip.`
        : `Bus AC sleeper/semi-sleeper estimated at ₹${farePerPerson.toLocaleString('en-IN')}/person round-trip.`;
      break;
    }
    case 'Train': {
      const rate = ultraBudget ? 1.1 : budgetFriendly ? 1.6 : 2.6;
      const floor = ultraBudget ? 220 : 550;
      const farePerPerson = Math.max(floor, Math.round(roundTripKm * rate));
      transport = farePerPerson * travellers;
      modeAssumption = ultraBudget
        ? `Train sleeper/second class estimated at ₹${farePerPerson.toLocaleString('en-IN')}/person round-trip.`
        : `Train 3AC/chair car estimated at ₹${farePerPerson.toLocaleString('en-IN')}/person round-trip.`;
      break;
    }
    case 'Flight': {
      const farePerPerson = Math.max(5200, Math.round(4500 + distanceKm * 4.5));
      transport = farePerPerson * travellers;
      modeAssumption = `Economy round-trip airfare estimated at ₹${farePerPerson.toLocaleString('en-IN')}/person.`;
      break;
    }
  }

  let nightlyRate = 2400;
  let dailyFoodPerPerson = 700;
  let dailyActivityPerPerson = 550;
  let dailyLocalTransitPerGroup = 500;
  let stayLabel = 'Standard hotel';
  let foodLabel = 'Local & casual dining';
  let transitLabel = 'Local cabs & autos';

  if (tier === 'ultra_budget') {
    nightlyRate = 850;
    dailyFoodPerPerson = 260;
    dailyActivityPerPerson = 140;
    dailyLocalTransitPerGroup = 180;
    stayLabel = 'Budget lodge / hostel / guesthouse';
    foodLabel = 'Budget tiffins, thalis & street food';
    transitLabel = 'City bus, metro & shared auto';
  } else if (tier === 'budget') {
    nightlyRate = 1500;
    dailyFoodPerPerson = 420;
    dailyActivityPerPerson = 280;
    dailyLocalTransitPerGroup = 300;
    stayLabel = 'Clean budget hotel';
    foodLabel = 'Affordable local eateries';
    transitLabel = 'Metro, bus & autos';
  } else if (tier === 'moderate') {
    nightlyRate = 3000;
    dailyFoodPerPerson = 875;
    dailyActivityPerPerson = 690;
    dailyLocalTransitPerGroup = 550;
  } else {
    nightlyRate = 4450;
    dailyFoodPerPerson = 1300;
    dailyActivityPerPerson = 1020;
    dailyLocalTransitPerGroup = 750;
    stayLabel = 'Upscale / boutique hotel';
  }

  const rooms = Math.ceil(travellers / 2);
  const accommodation = nights * rooms * nightlyRate;
  const food = days * travellers * dailyFoodPerPerson;
  const activities = days * travellers * dailyActivityPerPerson;
  const localTransit = days * Math.round(dailyLocalTransitPerGroup * Math.ceil(travellers / 3));

  const subtotal = transport + accommodation + food + activities + localTransit;
  const contingency = Math.round(subtotal * (ultraBudget ? 0.05 : 0.1));
  const total = subtotal + contingency;
  const perPerson = Math.round(total / travellers);
  const withinBudget = budgetINR <= 0 || total <= budgetINR;
  const difference = budgetINR - total;

  return {
    transport,
    accommodation,
    food,
    activities,
    localTransit,
    contingency,
    total,
    perPerson,
    withinBudget,
    difference,
    currency: 'INR',
    assumptions: [
      distanceKm > 0
        ? modeAssumption
        : `Round-trip distance was unavailable; intercity ${input.mode.toLowerCase()} estimate is baseline only.`,
      `${stayLabel}: ${nights} night${nights > 1 ? 's' : ''} × ${rooms} room${rooms > 1 ? 's' : ''} at ₹${nightlyRate.toLocaleString('en-IN')}/night.`,
      `${foodLabel}: ₹${dailyFoodPerPerson.toLocaleString('en-IN')}/person/day across ${days} day${days > 1 ? 's' : ''}.`,
      `${transitLabel}: ₹${dailyLocalTransitPerGroup.toLocaleString('en-IN')}/group/day plus ${ultraBudget ? '5%' : '10%'} contingency buffer.`,
    ],
  };
}

export function validateTripForm(
  form: Partial<TripFormData>
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!form.origin || form.origin.trim().length < 2) {
    errors.origin = 'Enter a starting location (at least 2 characters).';
  }
  if (!form.destination || form.destination.trim().length < 2) {
    errors.destination = 'Enter a destination (at least 2 characters).';
  }
  if (
    form.origin &&
    form.destination &&
    form.origin.trim().toLowerCase() === form.destination.trim().toLowerCase()
  ) {
    errors.destination = 'Destination must differ from starting location.';
  }
  if (!form.startDate || Number.isNaN(new Date(`${form.startDate}T00:00:00Z`).getTime())) {
    errors.startDate = 'Select a valid travel start date.';
  }
  if (!form.returnDate || Number.isNaN(new Date(`${form.returnDate}T00:00:00Z`).getTime())) {
    errors.returnDate = 'Select a valid return date.';
  }
  if (form.startDate && form.returnDate) {
    const start = new Date(`${form.startDate}T00:00:00Z`).getTime();
    const end = new Date(`${form.returnDate}T00:00:00Z`).getTime();
    if (!Number.isNaN(start) && !Number.isNaN(end) && end < start) {
      errors.returnDate = 'Return date must be on or after the start date.';
    } else if (!Number.isNaN(start) && !Number.isNaN(end)) {
      const days = Math.floor((end - start) / 86_400_000) + 1;
      if (days > 21) {
        errors.returnDate = 'Trips can be planned up to 21 days at a time.';
      }
    }
  }
  if (!form.travellers || !Number.isFinite(form.travellers) || form.travellers < 1 || form.travellers > 30) {
    errors.travellers = 'Enter between 1 and 30 travellers.';
  }
  if (!form.budget || !Number.isFinite(form.budget) || form.budget < 1000) {
    errors.budget = 'Enter a total budget of at least ₹1,000.';
  }
  if (!form.transportation || !TRANSPORT_MODES.includes(form.transportation)) {
    errors.transportation = 'Choose a transportation mode.';
  }
  if (!form.preferences || form.preferences.length === 0) {
    errors.preferences = 'Select at least one travel preference.';
  }
  return errors;
}

export function sanitizeExternalUrl(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function mapTransportToGoogleRoutesMode(
  mode: TransportMode
): 'DRIVE' | 'TWO_WHEELER' | 'TRANSIT' {
  switch (mode) {
    case 'Bike':
      return 'TWO_WHEELER';
    case 'Bus':
    case 'Train':
    case 'Flight':
      return 'TRANSIT';
    case 'Car':
    default:
      return 'DRIVE';
  }
}

export function mapTransportToJsSdkMode(
  mode: TransportMode
): 'DRIVING' | 'TWO_WHEELER' | 'TRANSIT' {
  switch (mode) {
    case 'Bike':
      return 'TWO_WHEELER';
    case 'Bus':
    case 'Train':
    case 'Flight':
      return 'TRANSIT';
    case 'Car':
    default:
      return 'DRIVING';
  }
}

export function formatTripForDownload(trip: {
  form: TripFormData;
  days: number;
  overview: {
    title: string;
    summary: string;
    expenses: ExpenseBreakdown;
    route: { distanceMeters: number; durationSeconds: number } | null;
  };
  itinerary: Array<{
    day: number;
    dateLabel: string;
    theme: string;
    activities: Array<{
      timeOfDay: string;
      title: string;
      placeName: string;
      description: string;
      estimatedDuration: string;
      estimatedCostINR: number;
    }>;
  }>;
  hotels: Array<{ name: string; address: string; rating?: number }>;
  restaurants: Array<{ name: string; address: string; rating?: number }>;
  travelTips: string[];
}): string {
  const lines: string[] = [];
  lines.push(`${trip.overview.title}`);
  lines.push(`${trip.form.origin} -> ${trip.form.destination}`);
  lines.push(`Dates: ${trip.form.startDate} to ${trip.form.returnDate} (${trip.days} days)`);
  lines.push(`Travellers: ${trip.form.travellers} | Mode: ${trip.form.transportation}`);
  lines.push(`Budget: ${formatINR(trip.form.budget)} | Estimated Total: ${formatINR(trip.overview.expenses.total)}`);
  if (trip.overview.route) {
    lines.push(
      `Route Distance: ${formatDistanceKm(trip.overview.route.distanceMeters)} | Duration: ${formatDuration(trip.overview.route.durationSeconds)}`
    );
  }
  lines.push('');
  lines.push('OVERVIEW');
  lines.push(trip.overview.summary);
  lines.push('');
  lines.push('DAY-BY-DAY ITINERARY');
  for (const day of trip.itinerary) {
    lines.push(`\nDay ${day.day} (${day.dateLabel}) - ${day.theme}`);
    for (const act of day.activities) {
      lines.push(
        `  [${act.timeOfDay}] ${act.title} (${act.placeName}) - ${act.estimatedDuration}, ~${formatINR(act.estimatedCostINR)}`
      );
      lines.push(`    ${act.description}`);
    }
  }
  lines.push('\nEXPENSE BREAKDOWN');
  lines.push(`  Transportation: ${formatINR(trip.overview.expenses.transport)}`);
  lines.push(`  Accommodation:  ${formatINR(trip.overview.expenses.accommodation)}`);
  lines.push(`  Food:           ${formatINR(trip.overview.expenses.food)}`);
  lines.push(`  Activities:     ${formatINR(trip.overview.expenses.activities)}`);
  lines.push(`  Local Transit:  ${formatINR(trip.overview.expenses.localTransit)}`);
  lines.push(`  Contingency:    ${formatINR(trip.overview.expenses.contingency)}`);
  lines.push(`  Total:          ${formatINR(trip.overview.expenses.total)} (${formatINR(trip.overview.expenses.perPerson)}/person)`);

  if (trip.hotels.length > 0) {
    lines.push('\nRECOMMENDED HOTELS');
    for (const h of trip.hotels) {
      lines.push(`  - ${h.name}${h.rating ? ` (${h.rating}★)` : ''} — ${h.address}`);
    }
  }
  if (trip.restaurants.length > 0) {
    lines.push('\nRECOMMENDED RESTAURANTS');
    for (const r of trip.restaurants) {
      lines.push(`  - ${r.name}${r.rating ? ` (${r.rating}★)` : ''} — ${r.address}`);
    }
  }
  if (trip.travelTips.length > 0) {
    lines.push('\nTRAVEL TIPS');
    for (const tip of trip.travelTips) {
      lines.push(`  - ${tip}`);
    }
  }
  return lines.join('\n');
}
