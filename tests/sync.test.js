// Runs content.js against a fake player, voice and clock. Run with: node --test tests/sync.test.js
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const YTEV = require('../lib.js');

function setup({ voiceCps = 14, count = 60 } = {}) {
  let now = 0, job = null, ad = false;
  const timers = [], listeners = {}, videoListeners = {}, queue = [], finished = [], pageInbox = [];
  const emit = name => queue.push(() => (videoListeners[name] || []).forEach(f => f()));
  const video = {
    currentTime: 0, playbackRate: 1, paused: false, ended: false, _v: 0.8,
    get volume() { return this._v; },
    set volume(v) { this._v = v; emit('volumechange'); },
    pause() { if (!this.paused) { this.paused = true; emit('pause'); } },
    play() { if (this.paused) { this.paused = false; emit('play'); } return Promise.resolve(); },
    seek(t) { this.currentTime = t; emit('seeked'); },
    addEventListener(n, f) { (videoListeners[n] ||= []).push(f); },
    removeEventListener() {}
  };
  const el = () => ({ style: {}, append(c) { this.firstElementChild = c; }, remove() {}, setAttribute() {}, addEventListener(n, f) { this[n] = f; } });
  let button = null;
  const window = {
    addEventListener: (n, f) => { listeners[n] = f; },
    postMessage: m => pageInbox.push(m)
  };
  const ctx = {
    window, YTEV, URL, console, setTimeout: () => 0, clearTimeout() {},
    location: { href: 'https://www.youtube.com/watch?v=abc', origin: 'https://www.youtube.com' },
    performance: { now: () => now * 1000 },
    setInterval: (f, ms) => timers.push({ f, every: ms / 1000, at: 0 }),
    chrome: { storage: { sync: { get: (d, cb) => cb({ ...d }) }, onChanged: { addListener() {} } } },
    speechSynthesis: {
      getVoices: () => [{ name: 'Google US English', lang: 'en-US' }],
      speak(u) { job = { u, at: now + 0.2, end: now + 0.2 + u.text.length / (voiceCps * u.rate) * (0.8 + Math.random() * 0.6) }; },
      cancel() { if (job) { const u = job.u; job = null; queue.push(() => u.onerror({ error: 'canceled' })); } }
    },
    SpeechSynthesisUtterance: function (text) { this.text = text; },
    document: {
      addEventListener() {}, body: el(), createElement: el,
      getElementById: id => (id === 'ytev-toggle-btn' ? button : id === 'movie_player' ? el() : null),
      querySelector: s => s === '#movie_player video' ? video
        : s === '#movie_player.ad-showing' ? (ad ? {} : null)
        : { prepend: b => { button = b; } }
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../content.js'), 'utf8'), ctx);

  const events = Array.from({ length: count }, (_, i) => ({
    tStartMs: i * 3000, dDurationMs: 5000,
    segs: [{ utf8: `Sentence number ${i} has quite a few words in it to read aloud.` }]
  }));
  const run = seconds => {
    const until = now + seconds;
    while (now < until) {
      now += 0.05;
      if (!video.paused) video.currentTime += 0.05;
      while (queue.length) queue.shift()();
      if (job && now >= job.at) { job.u.onstart(); job.at = Infinity; }
      if (job && now >= job.end) { const u = job.u; job = null; finished.push(u.text); u.onend(); }
      for (const t of timers) if (now >= t.at) { t.at = now + t.every; t.f(); }
    }
  };
  const start = () => {
    button.click();
    listeners.message({ source: window, data: { source: 'ytev-page', type: 'subtitles', videoId: 'abc', text: JSON.stringify({ events }) } });
  };
  const numbers = () => finished.map(t => +t.match(/number (\d+)/)[1]);
  return { video, run, start, numbers, pageInbox, setAd: v => { ad = v; } };
}
const range = n => Array.from({ length: n }, (_, i) => i);

for (const voiceCps of [20, 14, 7]) {
  test(`reads every sentence once and in order (voice ${voiceCps} chars/s)`, () => {
    const s = setup({ voiceCps });
    s.start();
    s.run(900);
    assert.deepEqual(s.numbers(), range(60));
    assert.equal(s.video.paused, false);
  });
}
test('original audio stays silent when YouTube resets the volume, and is restored', () => {
  const s = setup();
  s.start(); s.run(2);
  assert.equal(s.video.volume, 0);
  s.video.volume = 0.6; s.run(0.2);
  assert.equal(s.video.volume, 0);
  s.start(); s.run(0.2);           // second click turns it off
  assert.equal(s.video.volume, 0.6);
});
test('pausing stops the voice; resuming loses nothing', () => {
  const s = setup();
  s.start(); s.run(10);
  s.video.pause(); s.run(5);
  const before = s.numbers().length;
  s.run(20);
  assert.equal(s.numbers().length, before);
  s.video.play(); s.run(900);
  assert.deepEqual(s.numbers(), range(60));
});
test('seeking continues from the new position', () => {
  const s = setup();
  s.start(); s.run(5);
  s.video.seek(90); s.run(20);
  assert.ok(s.numbers().includes(30));
  assert.ok(!s.numbers().includes(15));
});
test('is silent during an ad and continues after it', () => {
  const s = setup();
  s.start(); s.run(5);
  s.setAd(true);
  const at = s.video.currentTime, n = s.numbers().length;
  s.run(15);
  assert.equal(s.numbers().length, n);
  s.video.currentTime = at; s.setAd(false); s.run(900);
  assert.equal(s.numbers().at(-1), 59);
});
