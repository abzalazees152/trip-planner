import type { TransportMode, TravelPreference, TripFormData } from '../types/trip';

const WORD_NUMBERS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
};

const STOP_WORDS_TAIL =
  /\s+(?:for|with|by|under|within|budget|around|on|starting|from|during|next|this|please|and|in|of|at|costing|about|using|via|including)\b.*$/i;

const GENERIC_NON_PLACES = new Set([
  'me',
  'my',
  'you',
  'your',
  'here',
  'there',
  'the',
  'a',
  'an',
  'trip',
  'travel',
  'tour',
  'vacation',
  'holiday',
  'itinerary',
  'plan',
  'hotels',
  'hotel',
  'restaurants',
  'restaurant',
  'places',
  'attractions',
  'sightseeing',
  'city',
  'town',
  'destination',
  'area',
  'nearby',
  'this',
  'that',
  'home',
  'work',
]);

function cleanPlaceName(raw?: string): string | undefined {
  if (!raw) return undefined;
  let cleaned = raw
    .replace(/[*_`"'“”()[\]{}]/g, '')
    .replace(/[.,!?;:]+$/g, '')
    .replace(/^(?:the|a|an)\s+/i, '')
    .trim();
  cleaned = cleaned.replace(STOP_WORDS_TAIL, '').trim();
  cleaned = cleaned.replace(/[.,!?;:]+$/g, '').trim();
  if (!cleaned || cleaned.length < 2 || cleaned.length > 48) return undefined;
  const words = cleaned.split(/\s+/);
  if (words.length > 4) return undefined;
  if (GENERIC_NON_PLACES.has(cleaned.toLowerCase())) return undefined;
  // Capitalize first letter of each word if entirely lowercase
  if (cleaned === cleaned.toLowerCase()) {
    cleaned = words.map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  }
  return cleaned;
}

function parseDays(text: string): number | undefined {
  const numeric = text.match(/\b(\d{1,2})[\s-]+(?:day|days|night|nights)\b/i);
  if (numeric) {
    const val = Number(numeric[1]);
    const isNights = /night/i.test(numeric[0]);
    const days = isNights ? val + 1 : val;
    if (days >= 1 && days <= 21) return days;
  }

  const wordMatch = text.match(
    /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen)[\s-]+(?:day|days|night|nights)\b/i
  );
  if (wordMatch) {
    const val = WORD_NUMBERS[wordMatch[1].toLowerCase()];
    const isNights = /night/i.test(wordMatch[0]);
    if (val) {
      return Math.min(21, isNights ? val + 1 : val);
    }
  }

  if (/\b(?:a\s+)?weekend\b/i.test(text)) return 2;
  if (/\b(?:a|one)\s+week\b/i.test(text)) return 7;
  return undefined;
}

function parseBudget(text: string): number | undefined {
  const lakhMatch = text.match(/(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*(?:lakh|lakhs|lac|lacs)\b/i);
  if (lakhMatch) {
    const val = Math.round(Number(lakhMatch[1]) * 100_000);
    if (val >= 1000) return val;
  }

  const kMatch = text.match(
    /(?:budget|under|within|around|₹|rs\.?|inr)\s*(?:of|is|:)?\s*(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d+)?)\s*k\b/i
  );
  if (kMatch) {
    const val = Math.round(Number(kMatch[1]) * 1000);
    if (val >= 1000) return val;
  }

  const currencyMatch = text.match(
    /(?:₹|rs\.?|inr)\s*([\d,]+(?:\.\d+)?)\b|\b([\d,]{4,})\s*(?:inr|rupees|rs\.?)\b/i
  );
  if (currencyMatch) {
    const rawNum = (currencyMatch[1] || currencyMatch[2] || '').replace(/,/g, '');
    const val = Math.round(Number(rawNum));
    if (Number.isFinite(val) && val >= 1000) return val;
  }

  const budgetWordMatch = text.match(/\bbudget\s*(?:of|is|:|around|under)?\s*([\d,]{4,})\b/i);
  if (budgetWordMatch) {
    const val = Math.round(Number(budgetWordMatch[1].replace(/,/g, '')));
    if (Number.isFinite(val) && val >= 1000) return val;
  }

  return undefined;
}

function parseTravellers(text: string): number | undefined {
  const match = text.match(
    /\b(\d{1,2})\s+(?:people|persons|travellers|travelers|adults|friends|guests|members|pax)\b/i
  );
  if (match) {
    const val = Number(match[1]);
    if (val >= 1 && val <= 30) return val;
  }
  const forMatch = text.match(/\bfor\s+(\d{1,2})\b(?!\s*(?:day|days|night|nights|hour|hours|hr|hrs|km))/i);
  if (forMatch) {
    const val = Number(forMatch[1]);
    if (val >= 1 && val <= 30) return val;
  }
  const wordMatch = text.match(
    /\b(one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:people|persons|travellers|travelers|adults|friends|guests|members)\b/i
  );
  if (wordMatch) {
    return WORD_NUMBERS[wordMatch[1].toLowerCase()];
  }
  if (/\bsolo\b/i.test(text)) return 1;
  if (/\bcouple\b/i.test(text)) return 2;
  return undefined;
}

function parseTransportMode(text: string): TransportMode | undefined {
  if (/\b(?:flight|flights|fly|flying|air|airplane|plane)\b/i.test(text)) return 'Flight';
  if (/\b(?:train|trains|rail|railway)\b/i.test(text)) return 'Train';
  if (/\b(?:bus|buses|coach|sleeper)\b/i.test(text)) return 'Bus';
  if (/\b(?:bike|motorbike|motorcycle|scooter|riding)\b/i.test(text)) return 'Bike';
  if (/\b(?:car|drive|driving|road\s*trip|cab|taxi|suv)\b/i.test(text)) return 'Car';
  return undefined;
}

function parsePreferences(text: string): TravelPreference[] {
  const prefs = new Set<TravelPreference>();
  if (/\b(?:adventure|trek|trekking|hiking|rafting|camping)\b/i.test(text)) {
    prefs.add('Adventure');
  }
  if (/\b(?:nature|hills|waterfalls|forest|wildlife|lake|scenic|park|garden)\b/i.test(text)) {
    prefs.add('Nature');
  }
  if (/\b(?:historic|historical|heritage|fort|palace|monument|museum|history|charminar)\b/i.test(text)) {
    prefs.add('Historical Places');
  }
  if (/\b(?:beach|beaches|coast|coastal|sea|ocean|island)\b/i.test(text)) {
    prefs.add('Beaches');
  }
  if (/\b(?:shopping|mall|malls|market|bazaar|souvenir)\b/i.test(text)) {
    prefs.add('Shopping');
  }
  if (/\b(?:food|restaurant|restaurants|dining|cafe|biryani|street food|cuisine|eat)\b/i.test(text)) {
    prefs.add('Food');
  }
  if (/\b(?:family|kids|children|parents)\b/i.test(text)) {
    prefs.add('Family Trip');
  }
  if (/\b(?:temple|temples|religious|spiritual|pilgrimage|church|mosque|shrine|tirupati)\b/i.test(text)) {
    prefs.add('Religious Places');
  }
  return Array.from(prefs);
}

function parseRoute(text: string): { origin?: string; destination?: string } {
  const fromTo = text.match(
    /\bfrom\s+([A-Za-z][A-Za-z\s.'-]{1,35}?)\s+to\s+([A-Za-z][A-Za-z\s.'-]{1,35}?)(?=[.,!?;:\n]|\s+(?:for|with|by|under|within|budget|on|starting|during|in|next|this)\b|$)/i
  );
  if (fromTo) {
    return {
      origin: cleanPlaceName(fromTo[1]),
      destination: cleanPlaceName(fromTo[2]),
    };
  }

  const tripTo = text.match(
    /\b(?:trip|travel|tour|visit|going|go|head|itinerary|plan)\s+(?:to|for)\s+([A-Za-z][A-Za-z\s.'-]{1,35}?)(?=[.,!?;:\n]|\s+(?:for|with|by|under|within|budget|on|starting|during|from|next|this)\b|$)/i
  );
  if (tripTo) {
    return { destination: cleanPlaceName(tripTo[1]) };
  }

  const nearOrIn = text.match(
    /\b(?:near|in|around|at)\s+([A-Za-z][A-Za-z\s.'-]{1,35}?)(?=[.,!?;:\n]|\s+(?:for|with|by|under|within|budget|on|starting|during|from|next|this)\b|$)/i
  );
  if (nearOrIn) {
    return { destination: cleanPlaceName(nearOrIn[1]) };
  }

  const prefixCity = text.match(
    /\b(?:(?:\d{1,2}|one|two|three|four|five|six|seven)[\s-]+day|weekend)\s+([A-Za-z][A-Za-z\s.'-]{1,30}?)\s+(?:trip|tour|itinerary|getaway|vacation)\b/i
  );
  if (prefixCity) {
    return { destination: cleanPlaceName(prefixCity[1]) };
  }

  return {};
}

function addDaysIso(startDateIso: string, daysToAdd: number): string {
  const base = new Date(`${startDateIso}T00:00:00Z`);
  if (Number.isNaN(base.getTime())) {
    const fallback = new Date();
    fallback.setDate(fallback.getDate() + 3 + daysToAdd);
    return fallback.toISOString().slice(0, 10);
  }
  base.setUTCDate(base.getUTCDate() + daysToAdd);
  return base.toISOString().slice(0, 10);
}

export function ensureOriginForAutoPlan(form: TripFormData): TripFormData {
  const origin = form.origin.trim();
  const destination = form.destination.trim();
  if (destination.length < 2) return form;
  if (origin.length >= 2 && origin.toLowerCase() !== destination.toLowerCase()) {
    return form;
  }
  const fallbackOrigin =
    destination.toLowerCase() === 'hyderabad' ? 'Guntur' : 'Hyderabad';
  return {
    ...form,
    origin: fallbackOrigin,
  };
}

export function canAutoGenerateTrip(form: TripFormData): boolean {
  const origin = form.origin.trim();
  const destination = form.destination.trim();
  return (
    origin.length >= 2 &&
    destination.length >= 2 &&
    origin.toLowerCase() !== destination.toLowerCase()
  );
}

function extractCityFromDetectedPlaces(
  places?: Array<{ name?: string; address?: string }>
): string | undefined {
  if (!places || places.length === 0) return undefined;
  for (const place of places) {
    const addr = (place.address || '').trim();
    if (!addr) continue;
    const rawParts = addr
      .split(',')
      .map((p) => p.trim())
      .filter((p) => p.length >= 2 && !/^india$/i.test(p));
    // Indian addresses typically look like "Street, Area, City, State PIN, India"
    const statePinIdx = rawParts.findIndex((p) => /\b\d{5,6}\b/.test(p));
    if (statePinIdx >= 1) {
      const candidate = cleanPlaceName(rawParts[statePinIdx - 1]);
      if (candidate) return candidate;
    }
    const cleanParts = rawParts.filter((p) => !/\d/.test(p));
    if (cleanParts.length >= 2) {
      const candidate = cleanPlaceName(cleanParts[cleanParts.length - 1]);
      if (candidate) return candidate;
    } else if (cleanParts.length === 1) {
      const candidate = cleanPlaceName(cleanParts[0]);
      if (candidate) return candidate;
    }
  }
  return undefined;
}

export interface ExtractedTripPlan {
  form: TripFormData;
  extractedFields: string[];
}

function stripMarkdown(raw: string): string {
  return raw
    .replace(/\*\*|\*|__|_|`|#+\s*/g, '')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractTripPlanFromConversation(params: {
  userMessage?: string;
  assistantMessage?: string;
  earlierMessages?: Array<{ role: 'user' | 'assistant'; content: string }>;
  baseForm: TripFormData;
  detectedPlaces?: Array<{ name?: string; address?: string }>;
}): ExtractedTripPlan {
  const userText = stripMarkdown(params.userMessage || '');
  const assistantText = stripMarkdown(params.assistantMessage || '');
  const earlier = (params.earlierMessages ?? []).map((m) => ({
    role: m.role,
    content: stripMarkdown(m.content || ''),
  }));
  const earlierUserText = [...earlier]
    .reverse()
    .filter((m) => m.role === 'user')
    .map((m) => m.content)
    .join('. ');
  const earlierAssistantText = [...earlier]
    .reverse()
    .filter((m) => m.role === 'assistant')
    .map((m) => m.content)
    .join('. ');

  const extractedFields: string[] = [];

  const userRoute = parseRoute(userText);
  const assistantRoute = parseRoute(assistantText);
  const earlierUserRoute = parseRoute(earlierUserText);
  const earlierAssistantRoute = parseRoute(earlierAssistantText);
  const placeCity = extractCityFromDetectedPlaces(params.detectedPlaces);

  const origin =
    userRoute.origin ||
    assistantRoute.origin ||
    earlierUserRoute.origin ||
    earlierAssistantRoute.origin ||
    params.baseForm.origin;
  if (
    userRoute.origin ||
    assistantRoute.origin ||
    earlierUserRoute.origin ||
    earlierAssistantRoute.origin
  ) {
    extractedFields.push('origin');
  }

  const destination =
    userRoute.destination ||
    assistantRoute.destination ||
    placeCity ||
    earlierUserRoute.destination ||
    earlierAssistantRoute.destination ||
    params.baseForm.destination;
  if (
    userRoute.destination ||
    assistantRoute.destination ||
    placeCity ||
    earlierUserRoute.destination ||
    earlierAssistantRoute.destination
  ) {
    extractedFields.push('destination');
  }

  const days =
    parseDays(userText) ??
    parseDays(assistantText) ??
    parseDays(earlierUserText) ??
    parseDays(earlierAssistantText);
  const startDate = params.baseForm.startDate;
  const returnDate = days ? addDaysIso(startDate, days - 1) : params.baseForm.returnDate;
  if (days) extractedFields.push('days');

  const budget =
    parseBudget(userText) ??
    parseBudget(assistantText) ??
    parseBudget(earlierUserText) ??
    parseBudget(earlierAssistantText);
  if (budget) extractedFields.push('budget');

  const travellers =
    parseTravellers(userText) ??
    parseTravellers(assistantText) ??
    parseTravellers(earlierUserText) ??
    parseTravellers(earlierAssistantText);
  if (travellers) extractedFields.push('travellers');

  const transportation =
    parseTransportMode(userText) ??
    parseTransportMode(assistantText) ??
    parseTransportMode(earlierUserText) ??
    parseTransportMode(earlierAssistantText);
  if (transportation) extractedFields.push('transportation');

  const parsedPrefs = parsePreferences(
    `${userText} ${assistantText} ${earlierUserText}`
  );
  const preferences: TravelPreference[] =
    parsedPrefs.length > 0 ? parsedPrefs : params.baseForm.preferences;
  if (parsedPrefs.length > 0) extractedFields.push('preferences');

  return {
    form: {
      origin,
      destination,
      startDate,
      returnDate,
      travellers: travellers ?? params.baseForm.travellers,
      budget: budget ?? params.baseForm.budget,
      preferences,
      transportation: transportation ?? params.baseForm.transportation,
    },
    extractedFields,
  };
}
