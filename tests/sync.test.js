// Runs content.js against a fake player, voice and clock. Run with: node --test tests/sync.test.js
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const YTEV = require('../lib.js');

function setup({ voiceCps = 14, count = 60, native = false } = {}) {
  let holds = 0;
  let now = 0, job = null, ad = false;
  const timers = [], listeners = {}, videoListeners = {}, queue = [], spoken = [], finished = [], pageInbox = [];
  const emit = name => queue.push(() => (videoListeners[name] || []).forEach(f => f()));
  const video = {
    _t: 0, _r: 1, get playbackRate() { return this._r; }, set playbackRate(v) { this._r = v; emit('ratechange'); }, paused: false, ended: false, _v: 0.8,
    get volume() { return this._v; },
    set volume(v) { this._v = v; emit('volumechange'); },
    get currentTime() { return this._t; },
    set currentTime(t) { this._t = t; emit('seeked'); },
    pause() { if (!this.paused) { holds++; this.paused = true; emit('pause'); } },
    play() { if (this.paused) { this.paused = false; emit('play'); } return Promise.resolve(); },
    seek(t) { this.currentTime = t; },
    addEventListener(n, f) { (videoListeners[n] ||= []).push(f); },
    removeEventListener() {}
  };
  const el = () => ({ style: {}, clientWidth: 1000, isConnected: true, replaceChildren() {}, classList: { toggle() {}, add() {}, remove() {} }, append(c) { this.firstElementChild ||= c; }, remove() {}, setAttribute() {}, addEventListener(n, f) { this[n] = f; } });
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
    chrome: { storage: { sync: { get: (d, cb) => cb({ ...d }), set() {} }, onChanged: { addListener() {} } } },
    speechSynthesis: {
      getVoices: () => [{ name: 'Google US English', lang: 'en-US' }],
      speak(u) { spoken.push(u.text); job = { u, at: now + 0.2, end: now + 0.2 + u.text.length / (voiceCps * u.rate) * (0.8 + Math.random() * 0.6) }; },
      cancel() { if (job) { const u = job.u; job = null; queue.push(() => u.onerror({ error: 'canceled' })); } }
    },
    SpeechSynthesisUtterance: function (text) { this.text = text; },
    document: {
      addEventListener() {}, body: el(), documentElement: el(), createElement: el,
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
      if (!video.paused) video._t += 0.05 * video._r;
      while (queue.length) queue.shift()();
      if (job && now >= job.at) { job.u.onstart(); job.at = Infinity; }
      if (job && now >= job.end) { const u = job.u; job = null; finished.push(u.text); u.onend(); }
      for (const t of timers) if (now >= t.at) { t.at = now + t.every; t.f(); }
    }
  };
  const start = () => {
    button.click();
    listeners.message({ source: window, data: { source: 'ytev-page', type: 'subtitles', videoId: 'abc', text: JSON.stringify({ events }), native } });
  };
  const toNumbers = list => list.map(t => +t.match(/number (\d+)/)[1]);
  const numbers = () => toNumbers(finished);
  const press = code => listeners.keydown({ code, composedPath: () => [{ tagName: 'BODY' }], preventDefault() {}, stopImmediatePropagation() {} });
  return { holds: () => holds, press, video, run, start, numbers, spoken: () => toNumbers(spoken), pageInbox, setAd: v => { ad = v; } };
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
  while (s.video.paused) s.run(0.05);
  s.video.pause(); s.run(5);
  const before = s.numbers().length;
  s.run(20);
  assert.equal(s.numbers().length, before);
  s.video.play(); s.run(900);
  assert.deepEqual(s.numbers(), range(60));
});
test('pressing the player button while the video waits for the voice pauses it', () => {
  const s = setup({ voiceCps: 7 });
  s.start();
  while (!s.video.paused) s.run(0.05);
  s.video.play(); s.run(1);
  const before = s.numbers().length;
  s.run(20);
  assert.equal(s.video.paused, true);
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
  s.setAd(true); s.run(0.2);
  const at = s.video.currentTime, n = s.numbers().length;
  s.run(15);
  assert.equal(s.numbers().length, n);
  s.video.currentTime = at; s.setAd(false); s.run(900);
  assert.equal(s.numbers().at(-1), 59);
});
test('R reads the last sentence again and then goes on without gaps', () => {
  const s = setup();
  s.start(); s.run(20);
  s.press('KeyR'); s.run(900);
  const n = s.spoken();
  assert.ok(n.some((x, i) => i && x <= n[i - 1]));                 // something was repeated
  assert.ok(n.every((x, i) => i === 0 || x <= n[i - 1] + 1));      // nothing was skipped
  assert.deepEqual([...new Set(s.numbers())], range(60));
});
test('R also works while the video is paused', () => {
  const s = setup();
  s.start(); s.run(20);
  while (s.video.paused) s.run(0.05);
  s.video.pause(); s.run(3); s.press('KeyR'); s.run(900);
  assert.deepEqual([...new Set(s.numbers())], range(60));
});
test('slows the video down instead of pausing it, and restores the speed', () => {
  const s = setup({ voiceCps: 14 });
  s.start(); s.run(60);
  assert.ok(s.video.playbackRate < 1);
  s.run(900);
  assert.ok(s.holds() <= 5, `${s.holds()} pauses in 60 sentences`);
  s.start(); s.run(0.2);           // off
  assert.equal(s.video.playbackRate, 1);
});
test('English videos keep their sound and speed, without the reading voice', () => {
  const s = setup({ native: true });
  s.start(); s.run(100);
  assert.deepEqual([s.spoken().length, s.holds(), s.video.volume, s.video.playbackRate], [0, 0, 0.8, 1]);
  s.press('KeyE'); s.run(20);      // manual switch to the reading voice
  assert.ok(s.spoken().length > 0);
  assert.equal(s.video.volume, 0);
  s.press('KeyE'); s.run(0.3);
  assert.deepEqual([s.video.volume, s.video.playbackRate], [0.8, 1]);
});
