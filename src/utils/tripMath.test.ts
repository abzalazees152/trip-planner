import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateDaysBetween,
  estimateTripCost,
  formatDistanceKm,
  formatDuration,
  formatINR,
  getBudgetTier,
  isLowBudgetTrip,
  parseDurationStringSeconds,
  sanitizeExternalUrl,
  validateTripForm,
} from './tripMath';

test('calculateDaysBetween returns inclusive days and handles same-day', () => {
  assert.equal(calculateDaysBetween('2026-12-28', '2026-12-30'), 3);
  assert.equal(calculateDaysBetween('2026-12-28', '2026-12-28'), 1);
  assert.equal(calculateDaysBetween('2026-12-30', '2026-12-28'), 1);
});

test('format helpers format INR, distance, and duration accurately', () => {
  assert.equal(formatINR(18500), '₹18,500');
  assert.equal(formatDistanceKm(272400), '272 km');
  assert.equal(formatDistanceKm(4500), '4.5 km');
  assert.equal(formatDuration(18000), '5 hr');
  assert.equal(formatDuration(5400), '1 hr 30 min');
  assert.equal(parseDurationStringSeconds('16200s'), 16200);
});

test('estimateTripCost computes coherent breakdowns for car and flight', () => {
  const car = estimateTripCost({
    distanceKm: 270,
    days: 3,
    travellers: 2,
    mode: 'Car',
    budgetINR: 25000,
  });
  assert.ok(car.transport > 0);
  assert.ok(car.accommodation > 0);
  assert.equal(
    car.total,
    car.transport +
      car.accommodation +
      car.food +
      car.activities +
      car.localTransit +
      car.contingency
  );
  assert.equal(car.perPerson, Math.round(car.total / 2));

  const flight = estimateTripCost({
    distanceKm: 600,
    days: 3,
    travellers: 2,
    mode: 'Flight',
    budgetINR: 40000,
  });
  assert.ok(flight.transport > car.transport);
});

test('validateTripForm flags missing, identical, and invalid ranges', () => {
  const errs = validateTripForm({
    origin: 'Guntur',
    destination: 'guntur',
    startDate: '2026-12-30',
    returnDate: '2026-12-28',
    travellers: 0,
    budget: 200,
    preferences: [],
    transportation: 'Car',
  });
  assert.ok(errs.destination);
  assert.ok(errs.returnDate);
  assert.ok(errs.travellers);
  assert.ok(errs.budget);
  assert.ok(errs.preferences);

  const valid = validateTripForm({
    origin: 'Guntur',
    destination: 'Hyderabad',
    startDate: '2026-12-28',
    returnDate: '2026-12-30',
    travellers: 2,
    budget: 20000,
    preferences: ['Historical Places', 'Food'],
    transportation: 'Car',
  });
  assert.deepEqual(valid, {});
});

test('sanitizeExternalUrl blocks javascript and data URIs', () => {
  assert.equal(sanitizeExternalUrl('https://maps.google.com/?q=test'), 'https://maps.google.com/?q=test');
  assert.equal(sanitizeExternalUrl('javascript:alert(1)'), undefined);
  assert.equal(sanitizeExternalUrl('data:text/html,<script>alert(1)</script>'), undefined);
});

test('getBudgetTier, isLowBudgetTrip, and low-budget estimateTripCost keep totals affordable', () => {
  assert.equal(getBudgetTier(5000, 2, 3), 'ultra_budget');
  assert.equal(getBudgetTier(18000, 2, 3), 'budget');
  assert.equal(getBudgetTier(36000, 2, 3), 'moderate');
  assert.equal(getBudgetTier(80000, 2, 3), 'luxury');
  assert.equal(isLowBudgetTrip(8000, 2, 3), true);
  assert.equal(isLowBudgetTrip(60000, 2, 3), false);

  const lowBudget = estimateTripCost({
    distanceKm: 270,
    days: 3,
    travellers: 2,
    mode: 'Train',
    budgetINR: 8000,
  });
  const moderate = estimateTripCost({
    distanceKm: 270,
    days: 3,
    travellers: 2,
    mode: 'Car',
    budgetINR: 40000,
  });
  assert.ok(lowBudget.total < moderate.total * 0.5);
  assert.equal(lowBudget.withinBudget, true);
  assert.equal(
    lowBudget.total,
    lowBudget.transport +
      lowBudget.accommodation +
      lowBudget.food +
      lowBudget.activities +
      lowBudget.localTransit +
      lowBudget.contingency
  );
});
