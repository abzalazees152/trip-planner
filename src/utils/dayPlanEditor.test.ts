import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPlaceSwapToActivity,
  buildDeterministicDayChange,
  createBlankActivity,
  replaceDayInItinerary,
} from './dayPlanEditor';
import type { DayPlan, PlaceItem } from '../types/trip';

const SAMPLE_PLACES: PlaceItem[] = [
  {
    id: 'p1',
    name: 'Charminar',
    address: 'Hyderabad Old City',
    location: { lat: 17.3616, lng: 78.4747 },
    category: 'attraction',
    rating: 4.5,
  },
  {
    id: 'p2',
    name: 'Salar Jung Museum',
    address: 'Darulshifa, Hyderabad',
    location: { lat: 17.3713, lng: 78.4804 },
    category: 'attraction',
    primaryType: 'Museum',
    rating: 4.6,
  },
  {
    id: 'p3',
    name: 'Paradise Biryani',
    address: 'Secunderabad, Hyderabad',
    location: { lat: 17.4411, lng: 78.4876 },
    category: 'restaurant',
    primaryType: 'Restaurant',
    rating: 4.2,
  },
  {
    id: 'p4',
    name: 'Inorbit Mall',
    address: 'Madhapur, Hyderabad',
    location: { lat: 17.4348, lng: 78.386 },
    category: 'attraction',
    primaryType: 'Shopping mall',
    rating: 4.5,
  },
];

const SAMPLE_DAY: DayPlan = {
  day: 1,
  dateLabel: 'Fri, 1 Jan',
  theme: 'Heritage Icons',
  activities: [
    {
      timeOfDay: 'Morning',
      title: 'Visit Charminar',
      placeName: 'Charminar',
      description: 'Explore historic monument.',
      estimatedDuration: '2 hours',
      estimatedCostINR: 200,
      category: 'history',
    },
    {
      timeOfDay: 'Afternoon',
      title: 'Lunch break',
      placeName: 'Local Cafe',
      description: 'Midday meal.',
      estimatedDuration: '1 hour',
      estimatedCostINR: 600,
      category: 'food',
    },
  ],
};

test('applyPlaceSwapToActivity updates title, placeName, category, and tracks replaced title', () => {
  const swapped = applyPlaceSwapToActivity(SAMPLE_DAY.activities[0], SAMPLE_PLACES[2]);
  assert.equal(swapped.title, 'Dining at Paradise Biryani');
  assert.equal(swapped.placeName, 'Paradise Biryani');
  assert.equal(swapped.category, 'food');
  assert.equal(swapped.replacesActivityTitle, 'Visit Charminar');
  assert.match(swapped.description, /4\.2/);
});

test('replaceDayInItinerary updates only the matching day', () => {
  const day2: DayPlan = { ...SAMPLE_DAY, day: 2, theme: 'Day 2 Theme' };
  const updated = replaceDayInItinerary([SAMPLE_DAY, day2], {
    ...SAMPLE_DAY,
    theme: 'Updated Day 1',
  });
  assert.equal(updated[0].theme, 'Updated Day 1');
  assert.equal(updated[1].theme, 'Day 2 Theme');
});

test('buildDeterministicDayChange prioritizes food and indoor places from real catalog', () => {
  const foodPlan = buildDeterministicDayChange(SAMPLE_DAY, SAMPLE_PLACES, 'focus on food');
  assert.equal(foodPlan.activities[0].placeName, 'Paradise Biryani');
  assert.equal(foodPlan.theme, 'Food & Local Flavours');

  const indoorPlan = buildDeterministicDayChange(
    SAMPLE_DAY,
    SAMPLE_PLACES,
    'indoor museum and shopping'
  );
  assert.ok(
    indoorPlan.activities.some(
      (a) => a.placeName === 'Salar Jung Museum' || a.placeName === 'Inorbit Mall'
    )
  );
});

test('createBlankActivity returns valid editable defaults', () => {
  const act = createBlankActivity('Evening');
  assert.equal(act.timeOfDay, 'Evening');
  assert.equal(act.estimatedCostINR, 0);
});
