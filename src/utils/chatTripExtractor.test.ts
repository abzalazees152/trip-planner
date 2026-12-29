import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAutoGenerateTrip,
  ensureOriginForAutoPlan,
  extractTripPlanFromConversation,
} from './chatTripExtractor';
import type { TripFormData } from '../types/trip';

const BASE_FORM: TripFormData = {
  origin: 'Bengaluru',
  destination: '',
  startDate: '2026-12-31',
  returnDate: '2027-01-02',
  travellers: 2,
  budget: 20000,
  preferences: ['Historical Places', 'Food'],
  transportation: 'Car',
};

test('extracts origin, destination, and word-form days from example prompt', () => {
  const result = extractTripPlanFromConversation({
    userMessage: 'Plan a three-day trip from Guntur to Hyderabad.',
    assistantMessage: 'Here is a quick overview for your trip from Guntur to Hyderabad.',
    baseForm: BASE_FORM,
  });

  assert.equal(result.form.origin, 'Guntur');
  assert.equal(result.form.destination, 'Hyderabad');
  assert.equal(result.form.startDate, '2026-12-31');
  assert.equal(result.form.returnDate, '2027-01-02');
});

test('extracts numeric days, travellers, budget, transport, and preferences', () => {
  const result = extractTripPlanFromConversation({
    userMessage:
      'Plan a 5 days trip from Vijayawada to Goa for 4 people with budget ₹45,000 by train for beaches and food',
    baseForm: BASE_FORM,
  });

  assert.equal(result.form.origin, 'Vijayawada');
  assert.equal(result.form.destination, 'Goa');
  assert.equal(result.form.returnDate, '2027-01-04');
  assert.equal(result.form.travellers, 4);
  assert.equal(result.form.budget, 45000);
  assert.equal(result.form.transportation, 'Train');
  assert.ok(result.form.preferences.includes('Beaches'));
  assert.ok(result.form.preferences.includes('Food'));
});

test('extracts destination from near/in queries while preserving base defaults', () => {
  const result = extractTripPlanFromConversation({
    userMessage: 'Find tourist attractions near Tirupati.',
    assistantMessage: 'Top temples and scenic spots in Tirupati include Sri Venkateswara Temple.',
    baseForm: BASE_FORM,
  });

  assert.equal(result.form.origin, 'Bengaluru');
  assert.equal(result.form.destination, 'Tirupati');
  assert.equal(result.form.budget, 20000);
  assert.ok(result.form.preferences.includes('Religious Places'));
});

test('handles lakh and k budget formats plus flight transport', () => {
  const res1 = extractTripPlanFromConversation({
    userMessage: 'Plan a 4-day trip to Visakhapatnam by flight with budget 1.5 lakh',
    baseForm: BASE_FORM,
  });
  assert.equal(res1.form.destination, 'Visakhapatnam');
  assert.equal(res1.form.transportation, 'Flight');
  assert.equal(res1.form.budget, 150000);
  assert.equal(res1.form.returnDate, '2027-01-03');

  const res2 = extractTripPlanFromConversation({
    userMessage: 'Weekend Goa trip under 25k',
    baseForm: BASE_FORM,
  });
  assert.equal(res2.form.destination, 'Goa');
  assert.equal(res2.form.budget, 25000);
  assert.equal(res2.form.returnDate, '2027-01-01');
});

test('falls back to assistant reply when user message omits route', () => {
  const result = extractTripPlanFromConversation({
    userMessage: 'Show nearby hotels.',
    assistantMessage: 'Here are recommended hotels in Hyderabad for your stay.',
    baseForm: BASE_FORM,
  });

  assert.equal(result.form.destination, 'Hyderabad');
});

test('uses detectedPlaces address city fallback and validates auto-generation readiness', () => {
  const result = extractTripPlanFromConversation({
    userMessage: 'Show top spots.',
    assistantMessage: 'Here are popular places to visit.',
    baseForm: { ...BASE_FORM, origin: '' },
    detectedPlaces: [
      {
        name: 'Charminar',
        address: 'Charminar Rd, Old City, Hyderabad, Telangana 500002, India',
      },
    ],
  });

  assert.equal(result.form.destination, 'Hyderabad');
  assert.equal(canAutoGenerateTrip(result.form), false);
  assert.equal(canAutoGenerateTrip({ ...result.form, origin: 'Guntur' }), true);
  assert.equal(canAutoGenerateTrip({ ...result.form, origin: 'Hyderabad' }), false);
});

test('recovers route and days from earlierMessages, strips markdown, and fills fallback origin', () => {
  const mdResult = extractTripPlanFromConversation({
    userMessage: 'Show nearby hotels.',
    assistantMessage: 'Here are great stays for your trip from **Guntur** to **Hyderabad**.',
    earlierMessages: [
      { role: 'user', content: 'Plan a 4-day trip from Vijayawada to Goa under ₹12,000 by train.' },
      { role: 'assistant', content: 'Sure, here is a Goa overview.' },
    ],
    baseForm: { ...BASE_FORM, origin: '' },
  });
  assert.equal(mdResult.form.origin, 'Guntur');
  assert.equal(mdResult.form.destination, 'Hyderabad');
  assert.equal(mdResult.form.budget, 12000);
  assert.equal(mdResult.form.transportation, 'Train');

  const followUp = extractTripPlanFromConversation({
    userMessage: 'Give me budget tips.',
    assistantMessage: 'Book sleeper trains early and eat local tiffins.',
    earlierMessages: [
      { role: 'user', content: 'Plan a 3-day trip to Hyderabad.' },
    ],
    baseForm: { ...BASE_FORM, origin: '' },
  });
  const ready = ensureOriginForAutoPlan(followUp.form);
  assert.equal(ready.destination, 'Hyderabad');
  assert.equal(ready.origin, 'Guntur');
  assert.equal(canAutoGenerateTrip(ready), true);

  const goaReady = ensureOriginForAutoPlan({ ...BASE_FORM, origin: '', destination: 'Goa' });
  assert.equal(goaReady.origin, 'Hyderabad');
  assert.equal(canAutoGenerateTrip(goaReady), true);
});
