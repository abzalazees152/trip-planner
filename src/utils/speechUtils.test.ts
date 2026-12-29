import test from 'node:test';
import assert from 'node:assert/strict';
import {
  combineTranscripts,
  getSpeechRecognitionConstructor,
  isSpeechRecognitionSupported,
  mapMediaPermissionError,
  mapSpeechErrorMessage,
  pickPreferredBrowserVoice,
  prepareTextForSpeech,
  splitSpeechChunks,
  type SpeechRecognitionCtor,
} from './speechUtils.ts';

test('getSpeechRecognitionConstructor detects standard and webkit prefixes', () => {
  const FakeCtor = (class {}) as unknown as SpeechRecognitionCtor;
  assert.equal(getSpeechRecognitionConstructor({ SpeechRecognition: FakeCtor }), FakeCtor);
  assert.equal(getSpeechRecognitionConstructor({ webkitSpeechRecognition: FakeCtor }), FakeCtor);
  assert.equal(getSpeechRecognitionConstructor({}), null);
  assert.equal(isSpeechRecognitionSupported({}), false);
  assert.equal(isSpeechRecognitionSupported({ webkitSpeechRecognition: FakeCtor }), true);
});

test('mapSpeechErrorMessage returns actionable messages for key error codes', () => {
  assert.match(mapSpeechErrorMessage('not-allowed'), /permission denied/i);
  assert.match(mapSpeechErrorMessage('service-not-allowed'), /permission denied/i);
  assert.match(mapSpeechErrorMessage('no-speech'), /no speech detected/i);
  assert.match(mapSpeechErrorMessage('audio-capture'), /no microphone/i);
  assert.match(mapSpeechErrorMessage('network'), /network error/i);
  assert.match(mapSpeechErrorMessage('unknown-code'), /could not recognize/i);
});

test('mapMediaPermissionError translates getUserMedia DOMException names', () => {
  const denied = new Error('denied');
  denied.name = 'NotAllowedError';
  assert.match(mapMediaPermissionError(denied), /permission denied/i);

  const missing = new Error('none');
  missing.name = 'NotFoundError';
  assert.match(mapMediaPermissionError(missing), /no microphone/i);

  const busy = new Error('busy');
  busy.name = 'NotReadableError';
  assert.match(mapMediaPermissionError(busy), /already in use/i);
});

test('combineTranscripts merges base input, final text, and interim text cleanly', () => {
  assert.equal(combineTranscripts('', 'Plan a trip', 'to Hyderabad'), 'Plan a trip to Hyderabad');
  assert.equal(combineTranscripts('Find', 'hotels near', 'Charminar  '), 'Find hotels near Charminar');
  assert.equal(combineTranscripts('  ', '', '  hello '), 'hello');
  assert.equal(combineTranscripts('', '', ''), '');
});

test('prepareTextForSpeech cleans markdown, currency, arrows, and links for natural playback', () => {
  const out = prepareTextForSpeech('**Trip** Guntur → Hyderabad! Budget ₹15,000 https://example.com');
  assert.equal(out, 'Trip Guntur to Hyderabad! Budget 15,000 rupees');
});

test('splitSpeechChunks splits long responses into Chromium-safe sentence chunks', () => {
  const text =
    'Day 1 starts at Charminar and Chowmahalla Palace in the old city. ' +
    'Day 2 explores Golconda Fort and Qutub Shahi Tombs with great views. ' +
    'Day 3 visits Salar Jung Museum before departing back home in the evening.';
  const chunks = splitSpeechChunks(text, 100);
  assert.ok(chunks.length >= 2);
  for (const c of chunks) {
    assert.ok(c.length <= 100, `Chunk too long: ${c.length}`);
  }
});

test('pickPreferredBrowserVoice prefers local Indian/US/UK English voices', () => {
  const voices = [
    { name: 'French Voice', lang: 'fr-FR', localService: true },
    { name: 'Remote US', lang: 'en-US', localService: false },
    { name: 'Local India', lang: 'en-IN', localService: true },
  ];
  assert.equal(pickPreferredBrowserVoice(voices)?.name, 'Local India');
  assert.equal(pickPreferredBrowserVoice([]), null);
});
