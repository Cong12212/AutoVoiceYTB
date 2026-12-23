// Run with: node --test tests/test.js
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseJSON3, cleanText, buildSentences, calcRate, indexAt, pickTrack } = require('../lib.js');

const words = list => list.map(c => c.text).join(' ').split(/\s+/);

// Real shape of YouTube's translated automatic subtitles: overlapping lines plus "\n" events.
const REAL = JSON.stringify({ events: [
  { tStartMs: 0, dDurationMs: 900000 },
  { tStartMs: 520, dDurationMs: 4960, segs: [{ utf8: 'A 62-year-old farmer is up against 100' }] },
  { tStartMs: 3149, dDurationMs: 2331, aAppend: 1, segs: [{ utf8: '\n' }] },
  { tStartMs: 3159, dDurationMs: 4680, segs: [{ utf8: 'people obsessed with getting rich quick.  On the left bank are 10' }] },
  { tStartMs: 5480, dDurationMs: 5159, segs: [{ utf8: 'acres of rice fields, a thatched house, and an' }] },
  { tStartMs: 7839, dDurationMs: 5441, segs: [{ utf8: 'old buffalo.  The right bank is the golden street, with banks,' }] }
] });

test('parseJSON3 skips empty and newline events', () => {
  const cues = parseJSON3(REAL);
  assert.equal(cues.length, 4);
  assert.equal(cues[0].start, 0.52);
});
test('parseJSON3 joins segments and rejects bad input', () => {
  assert.equal(parseJSON3('{"events":[{"tStartMs":0,"segs":[{"utf8":"a\\n"},{"utf8":"b"}]}]}')[0].text, 'a b');
  assert.equal(parseJSON3('nope'), null);
  assert.equal(parseJSON3('{}'), null);
});
test('cleanText drops noise but keeps parentheses', () => {
  assert.equal(cleanText('[Music] >> Hello ♪ (really)'), 'Hello (really)');
});
test('buildSentences keeps every word, in order', () => {
  const cues = parseJSON3(REAL);
  assert.deepEqual(words(buildSentences(cues)), words(cues));
});
test('buildSentences splits at sentence ends across lines', () => {
  const s = buildSentences(parseJSON3(REAL));
  assert.equal(s[0].text, 'A 62-year-old farmer is up against 100 people obsessed with getting rich quick.');
  assert.ok(s[1].text.endsWith('an old buffalo.'));
});
test('buildSentences output never overlaps', () => {
  const s = buildSentences(parseJSON3(REAL));
  for (let i = 1; i < s.length; i++) assert.ok(s[i].start >= s[i - 1].end - 1e-9);
});
test('buildSentences limits length without losing words', () => {
  const cues = [{ start: 0, end: 60, text: 'word '.repeat(200).trim() }];
  const s = buildSentences(cues);
  assert.ok(s.every(x => x.text.length <= 180));
  assert.equal(words(s).length, 200);
});
test('buildSentences splits at silence and handles empty input', () => {
  assert.equal(buildSentences([{ start: 0, end: 1, text: 'one' }, { start: 5, end: 6, text: 'two' }]).length, 2);
  assert.deepEqual(buildSentences(null), []);
  assert.deepEqual(buildSentences([{ start: 0, end: 1, text: '[Music]' }]), []);
});
test('calcRate stays between the base rate and the maximum', () => {
  assert.equal(calcRate('short', 10, 1), 1);
  assert.equal(calcRate('a'.repeat(300), 2, 1), 1.1);
  assert.ok(calcRate('a'.repeat(300), 2, 0.8) < 0.9);
  assert.equal(calcRate('short', 10, 1.8), 1.8);
  assert.equal(calcRate('text', 0, 1), 1.1);
});
test('indexAt finds where to resume', () => {
  const s = [{ start: 0, end: 2 }, { start: 2, end: 4 }];
  assert.equal(indexAt(s, 0), 0);
  assert.equal(indexAt(s, 2.5), 1);
  assert.equal(indexAt(s, 9), 2);
});
test('pickTrack prefers real English, then translates', () => {
  const vi = { languageCode: 'vi', kind: 'asr' };
  const enAuto = { languageCode: 'en', kind: 'asr' };
  const en = { languageCode: 'en-GB' };
  assert.deepEqual(pickTrack([vi, enAuto, en]), { track: en, translate: false });
  assert.deepEqual(pickTrack([vi]), { track: vi, translate: true });
  assert.equal(pickTrack([]), null);
});
