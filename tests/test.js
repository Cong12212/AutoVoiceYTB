// Run with: node --test tests/test.js
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseJSON3, cleanText, buildSentences, buildLines, matchLines, alignCues, calcRate, indexAt, indexOnScreen, videoSpeed } = require('../lib.js');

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
test('alignCues gives each English sentence its Vietnamese part', () => {
  const vi = [
    { start: 0.52, end: 5.48, text: 'Một ông nông dân 62 tuổi đấu với 100' },
    { start: 3.159, end: 7.839, text: 'người mê làm giàu nhanh. Bờ trái là 10' },
    { start: 5.48, end: 10.639, text: 'công ruộng, một căn nhà lá, một con trâu' },
    { start: 7.839, end: 13.28, text: 'già. Bờ phải là phố vàng, có ngân hàng,' }
  ];
  const parts = alignCues(buildSentences(parseJSON3(REAL)), vi);
  assert.equal(parts[0], 'Một ông nông dân 62 tuổi đấu với 100 người mê làm giàu nhanh.');
  assert.equal(parts[1], 'Bờ trái là 10 công ruộng, một căn nhà lá, một con trâu già.');
  assert.equal(parts.filter(Boolean).join(' '), vi.map(c => c.text).join(' '));
  assert.deepEqual(alignCues([], vi), []);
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
test('subtitles drawn twice are read once', () => {
  const line = (utf8, t) => ({ tStartMs: t, dDurationMs: 1500, segs: [{ utf8: '\u200b' }, { utf8 }] });
  const text = JSON.stringify({ events: [
    line('from Squid Game in real life,', 0), line('from Squid Game in real life,', 0),
    line('will win $456,000.', 2000), line('Win $456,000.', 2000),
    line('từ trò chơi', 4000), line('Squid Game ngoài đời thực', 4000)
  ] });
  assert.deepEqual(words(buildSentences(parseJSON3(text))),
    'from Squid Game in real life, will win $456,000. từ trò chơi Squid Game ngoài đời thực'.split(' '));
});
test('automatic subtitles use the real time of each word', () => {
  const text = JSON.stringify({ events: [{ tStartMs: 1000, dDurationMs: 4000, segs: [{ utf8: 'i' }, { utf8: ' recreated', tOffsetMs: 240 }, { utf8: ' every', tOffsetMs: 1040 }] }] });
  const [s] = buildSentences(parseJSON3(text));
  assert.equal(s.text, 'i recreated every');
  assert.deepEqual(s.wordStarts, [1, 1.24, 2.04]);
});
test('buildLines keeps the video\'s own lines and pairs them with Vietnamese', () => {
  const ev = (t, ...texts) => ({ tStartMs: t, dDurationMs: 1800, segs: texts.map((utf8, i) => ({ utf8, tOffsetMs: i * 100 })) });
  const en = JSON.stringify({ events: [
    ev(1000, '\u200b', 'Look at', '\u200b', ' his'), ev(1000, '\u200b', 'Look at', '\u200b', ' his'),
    ev(3000, 'feet.'), ev(3000, 'feet.'),
    ev(5000, '\u200b\u2060', '\u00ad'),           // only invisible characters
    ev(7000, '[Music]'), ev(9000, 'Run!')
  ] });
  const vi = JSON.stringify({ events: [
    ev(1000, 'Nhìn vào'), ev(1000, ''), ev(3000, 'chân kìa.'), ev(3000, 'Chân kìa.'), ev(5000, '\u200b'), ev(7000, '[Âm nhạc]'), ev(9000, 'Chạy!')
  ] });
  const lines = buildLines(parseJSON3(en));
  assert.deepEqual(lines.map(l => l.text), ['Look at his', 'feet.', 'Run!']);
  assert.ok(lines.every(l => l.wordStarts.length === l.text.split(' ').length));
  assert.deepEqual(matchLines(lines, parseJSON3(vi)), ['Nhìn vào', 'chân kìa.', 'Chạy!']);
  assert.deepEqual(matchLines(lines, null), ['', '', '']);
});
test('indexOnScreen follows the video and hides after a pause in speech', () => {
  const s = [{ start: 1, end: 2 }, { start: 3, end: 4 }];
  assert.deepEqual([0, 1.5, 2.5, 3.5, 9].map(t => indexOnScreen(s, t)), [-1, 0, 0, 1, -1]);
});
test('videoSpeed slows down only when the voice needs time', () => {
  const make = len => Array.from({ length: 8 }, (_, i) => ({ start: i * 4, end: i * 4 + 4, text: 'a'.repeat(len) }));
  const o = { rate: 1, cps: 14, lag: 0.3, userSpeed: 1 };
  assert.equal(videoSpeed(make(20), 0, 0, o), 1);
  const slow = videoSpeed(make(70), 0, 0, o);
  assert.ok(slow < 0.9 && slow > 0.6, String(slow));
  assert.equal(videoSpeed(make(900), 0, 0, o), 0.5);
  assert.equal(videoSpeed(make(20), 0, 0, { ...o, userSpeed: 0.75 }), 0.75);
});
