import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeProfileStats,
  getInitials,
  mapFirebaseAuthError,
  sanitizeFirestoreId,
  validateLoginForm,
  validateSignupForm,
} from './authValidation.ts';

test('validateLoginForm catches missing and malformed inputs', () => {
  assert.ok(validateLoginForm('', '').email);
  assert.ok(validateLoginForm('', '').password);
  assert.ok(validateLoginForm('not-an-email', 'secret123').email);
  assert.deepEqual(validateLoginForm('user@example.com', 'secret123'), {});
});

test('validateSignupForm enforces name, email, password length, and match', () => {
  const errs = validateSignupForm('A', 'bad', '123', '456');
  assert.ok(errs.name);
  assert.ok(errs.email);
  assert.ok(errs.password);
  assert.ok(errs.confirmPassword);
  assert.deepEqual(
    validateSignupForm('Abzal Azees', 'abzal@example.com', 'secret123', 'secret123'),
    {}
  );
});

test('mapFirebaseAuthError translates key Firebase Auth codes clearly', () => {
  assert.match(mapFirebaseAuthError({ code: 'auth/invalid-credential' }), /Incorrect email/i);
  assert.match(mapFirebaseAuthError({ code: 'auth/email-already-in-use' }), /already exists/i);
  assert.match(mapFirebaseAuthError({ code: 'auth/operation-not-allowed' }), /Google/i);
});

test('sanitizeFirestoreId strips disallowed characters and enforces max length', () => {
  assert.equal(sanitizeFirestoreId('trip 1/2:3'), 'trip-1-2-3');
  assert.equal(sanitizeFirestoreId('a'.repeat(200)).length, 128);
});

test('getInitials and computeProfileStats calculate expected profile metrics', () => {
  assert.equal(getInitials('Abzal Azees', null), 'AA');
  assert.equal(getInitials('', 'traveler@example.com'), 'TR');

  const stats = computeProfileStats({
    plansCount: 5,
    savedTrips: [
      { form: { destination: 'Hyderabad' }, overview: { expenses: { total: 18000 } } },
      { form: { destination: 'hyderabad' }, overview: { expenses: { total: 22000 } } },
      { form: { destination: 'Goa' }, overview: { expenses: { total: 35000 } } },
    ],
  });
  assert.equal(stats.totalPlansMade, 5);
  assert.equal(stats.savedCount, 3);
  assert.equal(stats.uniqueDestinations, 2);
  assert.equal(stats.totalBudgetPlanned, 75000);
});
