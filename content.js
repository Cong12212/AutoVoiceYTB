// content.js — ISOLATED world: button, speech and sync. Pure helpers live in lib.js.
//
// Two modes:
//  - native: the video has English audio. It plays as it is and only the subtitles are shown.
//  - voice:  the original audio is lowered and the browser reads the English subtitles.
//            A sentence is never cut off: the video slows down to give the voice time and,
//            only if that is not enough, waits ("held") until the voice has finished.
'use strict';

(function () {
  const DEFAULTS = { voiceName: '', rate: 1.0, origVolLevel: 0, showVi: true };

  const currentId = () => new URL(location.href).searchParams.get('v');
  const post = msg => window.postMessage({ source: 'ytev-content', ...msg }, location.origin);

  class Controller {
    constructor() {
      this.settings = { ...DEFAULTS };
      this.active = false;
      this.videoId = currentId();
      this.native = false;
      this.sentences = [];
      this.vietnamese = [];     // Vietnamese text for each sentence
      this.current = -1;        // index of the sentence on screen
      this.replayIndex = null;  // sentence to read again once the video has jumped back
      this.next = 0;            // index of the next sentence to read
      this.speaking = null;     // { index, ... } while a sentence is being read
      this.held = false;        // the extension paused the video, not the user
      this.inAd = false;
      this.video = null;
      this.baseVolume = null;   // the user's volume while the original audio is lowered
      this.userSpeed = null;    // the user's playback speed while the video is slowed down
      this.cps = YTEV.DEFAULT_CPS;
      this.lag = 0.3;           // seconds the voice needs before it starts
      this.localVoiceOnly = false;

      this.onPlay = () => this.handlePlay();
      this.onPause = () => this.handlePause();
      this.onSeeked = () => { if (this.active && !this.inAd) this.resync(); };
      this.onVolume = () => this.applyVolume();
      this.onRate = () => { if (this.userSpeed !== null && Math.abs(this.video.playbackRate - this.slowSpeed) > 0.01) this.userSpeed = this.video.playbackRate; };

      chrome.storage.sync.get(DEFAULTS, s => { this.settings = s; });
      chrome.storage.onChanged.addListener(changes => {
        for (const k in changes) this.settings[k] = changes[k].newValue ?? DEFAULTS[k];
        if (changes.voiceName) this.localVoiceOnly = false;
        this.applyVolume();
        this.renderVietnamese();
      });
      speechSynthesis.getVoices();  // starts loading the list

      window.addEventListener('message', e => this.onMessage(e));
      document.addEventListener('yt-navigate-finish', () => this.onNavigate());
      window.addEventListener('keydown', e => this.onKey(e), true);
      window.addEventListener('pagehide', () => speechSynthesis.cancel());
      setInterval(() => this.tick(), 100);
      setInterval(() => this.ensurePlayer(), 1000);
      this.ensurePlayer();
    }

    // ── Page wiring ─────────────────────────────────────────────────────────

    ensurePlayer() {
      const video = document.querySelector('#movie_player video');
      if (video && video !== this.video) {
        const events = { play: this.onPlay, pause: this.onPause, seeked: this.onSeeked, volumechange: this.onVolume, ratechange: this.onRate };
        for (const [name, fn] of Object.entries(events)) {
          this.video?.removeEventListener(name, fn);
          video.addEventListener(name, fn);
        }
        this.restoreVolume();
        this.restoreSpeed();
        this.video = video;
        this.applyVolume();
      }
      const controls = document.querySelector('#movie_player .ytp-right-controls');
      if (controls && !document.getElementById('ytev-toggle-btn')) this.injectButton(controls);
    }

    injectButton(controls) {
      const btn = document.createElement('button');
      btn.id = 'ytev-toggle-btn';
      btn.className = 'ytp-button';
      btn.style.cssText = 'width:40px;padding:0;display:inline-flex;align-items:center;justify-content:center;vertical-align:top;';
      const label = document.createElement('span');
      label.textContent = 'EN';
      label.style.cssText = 'font:bold 12px/18px Arial,sans-serif;padding:0 5px;border-radius:4px;border:1.5px solid #fff;';
      btn.append(label);
      btn.addEventListener('click', () => (this.active ? this.deactivate() : this.activate()));
      controls.prepend(btn);
      this.updateButton();
    }

    updateButton() {
      const btn = document.getElementById('ytev-toggle-btn');
      if (!btn) return;
      const label = btn.firstElementChild;
      label.style.background = this.active ? '#fff' : 'transparent';
      label.style.color = this.active ? '#c00' : '#fff';
      btn.title = `Giọng đọc tiếng Anh: ${this.active ? 'BẬT' : 'TẮT'}`;
      btn.setAttribute('aria-label', btn.title);
      btn.setAttribute('aria-pressed', String(this.active));
    }

    onNavigate() {
      const id = currentId();
      if (id === this.videoId) return;
      this.videoId = id;
      this.stopSpeech();
      this.held = false;
      this.forgetSubtitles();
      if (!id) { this.deactivate(); return; }
      if (this.active) this.requestSubtitles();  // stays on from one video to the next
    }

    // ── On / off ────────────────────────────────────────────────────────────

    activate() {
      this.active = true;
      this.updateButton();
      this.ensurePlayer();
      this.requestSubtitles();
    }

    deactivate() {
      this.active = false;
      this.updateButton();
      post({ type: 'off' });
      this.stopSpeech();
      this.release();
      this.forgetSubtitles();
      this.showStatus('');
    }

    forgetSubtitles() {
      this.restoreVolume();
      this.restoreSpeed();
      this.clearSubtitles();
      this.sentences = [];
      this.vietnamese = [];
      this.cues = this.viCues = null;
      this.next = 0;
      this.replayIndex = null;
    }

    requestSubtitles() {
      this.showStatus('Đang lấy phụ đề tiếng Anh…');
      post({ type: 'request', videoId: this.videoId });
    }

    onMessage(e) {
      if (e.source !== window || e.data?.source !== 'ytev-page') return;
      const { type, videoId, text, native } = e.data;
      if (!this.active || videoId !== this.videoId) return;
      if (type === 'vietnamese') {
        this.viCues = YTEV.parseJSON3(text);
        this.pairVietnamese();
        this.renderVietnamese();
        return;
      }
      if (this.sentences.length) return;
      if (type === 'subtitles') {
        this.cues = YTEV.parseJSON3(text);
        this.setMode(!!native);
        if (this.sentences.length) { this.showStatus(''); return; }
      }
      this.deactivate();
      this.showStatus(type === 'none'
        ? 'Video này không có phụ đề nào để đọc.'
        : 'Không lấy được phụ đề tiếng Anh. Tải lại trang (F5) rồi bấm EN lại.', 6000);
    }

    setMode(native) {
      this.stopSpeech();
      this.release();
      this.native = native;
      this.sentences = native ? YTEV.buildLines(this.cues) : YTEV.buildSentences(this.cues);
      this.pairVietnamese();
      if (native) { this.restoreVolume(); this.restoreSpeed(); }
      else this.applyVolume();
      this.resync();
    }

    pairVietnamese() {
      const pair = this.native ? YTEV.matchLines : YTEV.alignCues;
      this.vietnamese = pair(this.sentences, this.viCues);
    }

    // ── Original audio ──────────────────────────────────────────────────────

    // YouTube sets the volume again by itself (new video, ads), so this runs on every volumechange.
    applyVolume() {
      if (!this.video || !this.active || this.native || !this.sentences.length) return;
      const now = this.video.volume;
      if (this.baseVolume === null || Math.abs(now - this.loweredVolume) > 0.005) this.baseVolume = now;
      this.loweredVolume = this.baseVolume * (this.settings.origVolLevel / 100);
      if (Math.abs(now - this.loweredVolume) > 0.005) this.video.volume = this.loweredVolume;
    }

    restoreVolume() {
      if (this.baseVolume === null) return;
      const base = this.baseVolume;
      this.baseVolume = null;
      if (this.video) this.video.volume = base;
    }

    slowDown(speed) {
      const v = this.video;
      if (this.userSpeed === null) this.userSpeed = v.playbackRate;
      this.slowSpeed = speed;
      if (Math.abs(v.playbackRate - speed) > 0.01) v.playbackRate = speed;
    }

    restoreSpeed() {
      if (this.userSpeed === null) return;
      const speed = this.userSpeed;
      this.userSpeed = null;
      if (this.video) this.video.playbackRate = speed;
    }

    // ── Sync ────────────────────────────────────────────────────────────────

    handlePlay() {
      // Pressing play/pause while the video is held means "pause".
      if (this.held && this.video && !this.video.paused) {
        this.held = false;
        this.video.pause();
        this.interrupt();
      }
    }

    handlePause() {
      if (!this.active || this.held || !this.video?.paused || this.video.ended) return;
      this.interrupt();
    }

    // Stop now, and read the same sentence again on resume.
    interrupt() {
      if (this.speaking) this.next = this.speaking.index;
      this.stopSpeech();
    }

    resync() {
      this.stopSpeech();
      this.release();
      this.next = this.replayIndex ?? YTEV.indexAt(this.sentences, this.video?.currentTime ?? 0);
      this.replayIndex = null;
      this.clearSubtitles();
    }

    // ── Keys: V shows/hides Vietnamese, R repeats a sentence, E switches the mode ──

    onKey(e) {
      if (!this.active || !this.sentences.length || e.ctrlKey || e.altKey || e.metaKey) return;
      const target = e.composedPath()[0];
      if (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      if (e.code === 'KeyV') {
        this.settings.showVi = !this.settings.showVi;
        this.renderVietnamese();
        chrome.storage.sync.set({ showVi: this.settings.showVi });
      } else if (e.code === 'KeyR') {
        if (!e.repeat) this.replay();
      } else if (e.code === 'KeyE') {
        if (e.repeat || this.inAd) return;
        this.setMode(!this.native);
        this.showStatus(this.native ? 'Đang dùng âm thanh gốc' : 'Đang dùng giọng đọc tiếng Anh', 2000);
      } else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    }

    replay() {
      if (this.inAd || this.current < 0) return;
      // Pressed right after a sentence started: the user means the one before it.
      const justStarted = this.native
        ? this.video.currentTime - this.sentences[this.current].start < 1
        : this.speaking && performance.now() - this.speaking.since < 1000;
      const index = Math.max(0, this.current - (justStarted ? 1 : 0));
      this.stopSpeech();
      this.held = false;
      this.replayIndex = index;
      this.video.currentTime = this.sentences[index].start;  // continues in resync() on "seeked"
      this.video.play().catch(() => {});
    }

    hold() {
      if (this.held || this.video.paused) return;
      this.held = true;
      this.video.pause();
    }

    release() {
      if (!this.held) return;
      this.held = false;
      this.video?.play().catch(() => {});
    }

    tick() {
      if (!this.active || !this.video || !this.sentences.length) return;

      const ad = !!document.querySelector('#movie_player.ad-showing');
      if (ad) {
        if (!this.inAd) { this.inAd = true; this.stopSpeech(); this.release(); this.clearSubtitles(); }
        return;
      }
      if (this.inAd) { this.inAd = false; this.resync(); }

      if (this.replayIndex !== null) return;  // the video is jumping back
      if (this.native) { this.followVideo(); return; }
      this.highlight();

      const t = this.video.currentTime;
      const upcoming = this.sentences[this.next];

      if (this.speaking) {
        if (performance.now() > this.speaking.deadline) this.stopSpeech();  // the voice got stuck
        else {
          if (upcoming && t >= upcoming.start + YTEV.LATE_OK) this.hold();
          return;
        }
      }
      this.release();
      if (!upcoming || t < upcoming.start || (this.video.paused && !this.video.ended)) return;
      this.speak(this.next++);
    }

    // Native mode: show the sentence that belongs to the current time.
    followVideo() {
      const t = this.video.currentTime;
      const index = YTEV.indexOnScreen(this.sentences, t);
      if (index === -1) { if (this.current !== -1) this.clearSubtitles(); return; }
      if (index !== this.current || !this.box?.isConnected) this.renderSentence(index);
      const { wordStarts } = this.sentences[index];
      this.words.forEach((w, i) => w.span.classList.toggle('ytev-read', wordStarts[i] <= t));
    }

    // ── Speech ──────────────────────────────────────────────────────────────

    getVoice() {
      const all = speechSynthesis.getVoices().filter(v => /^en\b/i.test(v.lang.replace('_', '-')));
      const voices = this.localVoiceOnly ? all.filter(v => v.localService) : all;
      return voices.find(v => v.name === this.settings.voiceName)
        || voices.find(v => v.name.includes('Natural'))
        || voices.find(v => v.name.includes('Google'))
        || voices[0] || null;
    }

    speak(index) {
      const { text, end } = this.sentences[index];
      const following = this.sentences[index + 1];
      const t = this.video.currentTime;
      this.slowDown(YTEV.videoSpeed(this.sentences, index, t, {
        rate: this.settings.rate, cps: this.cps, lag: this.lag, userSpeed: this.userSpeed ?? this.video.playbackRate
      }));
      const until = (following ? following.start : end) + YTEV.LATE_OK * 0.5;
      const seconds = (until - t) / this.video.playbackRate - this.lag;
      const rate = YTEV.calcRate(text, seconds, this.settings.rate, this.cps);

      const utter = new SpeechSynthesisUtterance(text);
      const voice = this.getVoice();
      if (voice) utter.voice = voice;
      utter.lang = voice?.lang || 'en-US';
      utter.rate = rate;

      const expected = text.length / (this.cps * rate);
      const now = performance.now();
      const job = { index, utter, since: now, started: 0, charsPerSecond: this.cps * rate, deadline: now + (expected * 2 + 5) * 1000 };
      utter.onstart = () => {
        job.started = performance.now();
        if (this.speaking === job) this.lag = this.lag * 0.7 + Math.min(1.5, (job.started - now) / 1000) * 0.3;
      };
      utter.onboundary = ev => { if (ev.name !== 'sentence') job.boundary = ev.charIndex; };
      utter.onend = () => {
        if (this.speaking !== job) return;   // cancelled earlier: must not touch the new sentence
        const took = (performance.now() - job.started) / 1000;
        if (job.started && text.length > 30 && took > 0.5) {
          const measured = Math.min(25, Math.max(8, text.length / (took * rate)));
          this.cps = this.cps * 0.7 + measured * 0.3;
        }
        this.highlight(Infinity);
        this.speaking = null;
        this.tick();
      };
      utter.onerror = ev => {
        if (this.speaking !== job) return;
        this.speaking = null;
        if (ev.error === 'not-allowed') {
          this.deactivate();
          this.showStatus('Trình duyệt chặn giọng đọc. Bấm EN lại một lần nữa.', 5000);
        } else if (!this.localVoiceOnly) {
          this.localVoiceOnly = true;        // online voice failed: read it again with an offline one
          this.next = index;
        }
      };
      this.speaking = job;
      this.renderSentence(index);
      speechSynthesis.speak(utter);
    }

    stopSpeech() {
      this.speaking = null;
      speechSynthesis.cancel();
    }

    // ── Subtitles: English on top, Vietnamese below ─────────────────────────

    renderSentence(index) {
      const player = document.getElementById('movie_player');
      if (!player) return;
      if (!this.box?.isConnected) {
        this.box = document.createElement('div');
        this.box.id = 'ytev-subs';
        this.enLine = document.createElement('div');
        this.enLine.className = 'ytev-en';
        this.enLine.lang = 'en';
        this.viLine = document.createElement('div');
        this.viLine.className = 'ytev-vi';
        this.viLine.lang = 'vi';
        this.box.append(this.enLine, this.viLine);
        player.append(this.box);
      }
      document.documentElement.classList.add('ytev-on');  // hides YouTube's own subtitles
      this.box.style.fontSize = Math.min(34, Math.max(15, player.clientWidth * 0.021)) + 'px';
      this.current = index;

      let pos = 0;
      this.words = this.sentences[index].text.split(' ').map(text => {
        const span = document.createElement('span');
        span.textContent = text;
        const word = { span, start: pos };
        pos += text.length + 1;
        return word;
      });
      this.enLine.replaceChildren(...this.words.flatMap(w => [w.span, ' ']));
      this.renderVietnamese();
    }

    renderVietnamese() {
      if (!this.viLine) return;
      const text = this.settings.showVi ? this.vietnamese[this.current] || '' : '';
      this.viLine.textContent = text;
      this.viLine.hidden = !text;
    }

    // Lights up the words read so far. Online voices do not report their position, so it is estimated.
    highlight(position) {
      const job = this.speaking;
      if (!job || !this.words) return;
      const estimate = job.started ? (performance.now() - job.started) / 1000 * job.charsPerSecond : -1;
      const at = position ?? job.boundary ?? estimate;
      for (const w of this.words) w.span.classList.toggle('ytev-read', w.start <= at);
    }

    clearSubtitles() {
      document.documentElement.classList.remove('ytev-on');
      this.box?.remove();
      this.box = this.viLine = this.words = null;
      this.current = -1;
    }

    // ── Message on the player ───────────────────────────────────────────────

    showStatus(msg, ms) {
      clearTimeout(this.statusTimer);
      let el = document.getElementById('ytev-status');
      if (!msg) { el?.remove(); return; }
      if (!el) {
        el = document.createElement('div');
        el.id = 'ytev-status';
        el.style.cssText = 'position:absolute;top:16px;left:50%;transform:translateX(-50%);background:rgba(0,0,0,.82);color:#fff;padding:8px 16px;border-radius:6px;font:14px Arial,sans-serif;z-index:9999;pointer-events:none;';
        (document.getElementById('movie_player') || document.body).append(el);
      }
      el.textContent = msg;
      if (ms) this.statusTimer = setTimeout(() => el.remove(), ms);
    }
  }

  new Controller();
})();
