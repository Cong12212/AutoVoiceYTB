// content.js — ISOLATED world: button, speech and sync. Pure helpers live in lib.js.
//
// Sync rule: a sentence is never cut off. If the next sentence is due while one is still
// being read, the video waits ("held") and continues when the voice has finished.
'use strict';

(function () {
  const DEFAULTS = { voiceName: '', rate: 1.0, origVolLevel: 0 };
  const LATE_OK = 0.4;  // seconds the video may run into the next sentence before it waits

  const currentId = () => new URL(location.href).searchParams.get('v');
  const post = msg => window.postMessage({ source: 'ytev-content', ...msg }, location.origin);

  class Controller {
    constructor() {
      this.settings = { ...DEFAULTS };
      this.active = false;
      this.videoId = currentId();
      this.sentences = [];
      this.next = 0;            // index of the next sentence to read
      this.speaking = null;     // { index, ... } while a sentence is being read
      this.held = false;        // the extension paused the video, not the user
      this.inAd = false;
      this.video = null;
      this.baseVolume = null;   // the user's volume while the original audio is lowered
      this.cps = YTEV.DEFAULT_CPS;
      this.localVoiceOnly = false;

      this.onPlay = () => this.handlePlay();
      this.onPause = () => this.handlePause();
      this.onSeeked = () => { if (this.active && !this.inAd) this.resync(); };
      this.onVolume = () => this.applyVolume();

      chrome.storage.sync.get(DEFAULTS, s => { this.settings = s; });
      chrome.storage.onChanged.addListener(changes => {
        for (const k in changes) this.settings[k] = changes[k].newValue ?? DEFAULTS[k];
        if (changes.voiceName) this.localVoiceOnly = false;
        this.applyVolume();
      });
      speechSynthesis.getVoices();  // starts loading the list

      window.addEventListener('message', e => this.onMessage(e));
      document.addEventListener('yt-navigate-finish', () => this.onNavigate());
      window.addEventListener('pagehide', () => speechSynthesis.cancel());
      setInterval(() => this.tick(), 100);
      setInterval(() => this.ensurePlayer(), 1000);
      this.ensurePlayer();
    }

    // ── Page wiring ─────────────────────────────────────────────────────────

    ensurePlayer() {
      const video = document.querySelector('#movie_player video');
      if (video && video !== this.video) {
        const events = { play: this.onPlay, pause: this.onPause, seeked: this.onSeeked, volumechange: this.onVolume };
        for (const [name, fn] of Object.entries(events)) {
          this.video?.removeEventListener(name, fn);
          video.addEventListener(name, fn);
        }
        this.restoreVolume();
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
      this.sentences = [];
      this.next = 0;
      this.restoreVolume();
      if (!id) { this.deactivate(); return; }
      if (this.active) this.requestSubtitles();  // stays on from one video to the next
    }

    // ── On / off ────────────────────────────────────────────────────────────

    activate() {
      this.active = true;
      this.updateButton();
      this.ensurePlayer();
      if (this.sentences.length) { this.applyVolume(); this.resync(); }
      else this.requestSubtitles();
    }

    deactivate() {
      this.active = false;
      this.updateButton();
      post({ type: 'cancel' });
      this.stopSpeech();
      this.release();
      this.restoreVolume();
      this.showStatus('');
    }

    requestSubtitles() {
      this.showStatus('Đang lấy phụ đề tiếng Anh…');
      post({ type: 'request', videoId: this.videoId });
    }

    onMessage(e) {
      if (e.source !== window || e.data?.source !== 'ytev-page') return;
      const { type, videoId, text } = e.data;
      if (!this.active || videoId !== this.videoId || this.sentences.length) return;
      if (type === 'subtitles') {
        this.sentences = YTEV.buildSentences(YTEV.parseJSON3(text));
        if (this.sentences.length) {
          this.showStatus('');
          this.applyVolume();
          this.resync();
          return;
        }
      }
      this.deactivate();
      this.showStatus(type === 'none'
        ? 'Video này không có phụ đề nào để đọc.'
        : 'Không lấy được phụ đề tiếng Anh. Tải lại trang (F5) rồi bấm EN lại.', 6000);
    }

    // ── Original audio ──────────────────────────────────────────────────────

    // YouTube sets the volume again by itself (new video, ads), so this runs on every volumechange.
    applyVolume() {
      if (!this.video || !this.active || !this.sentences.length) return;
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
      this.next = YTEV.indexAt(this.sentences, this.video?.currentTime ?? 0);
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
        if (!this.inAd) { this.inAd = true; this.stopSpeech(); this.release(); }
        return;
      }
      if (this.inAd) { this.inAd = false; this.resync(); }

      const t = this.video.currentTime;
      const upcoming = this.sentences[this.next];

      if (this.speaking) {
        if (performance.now() > this.speaking.deadline) this.stopSpeech();  // the voice got stuck
        else {
          if (upcoming && t >= upcoming.start + LATE_OK) this.hold();
          return;
        }
      }
      this.release();
      if (!upcoming || t < upcoming.start || (this.video.paused && !this.video.ended)) return;
      this.speak(this.next++);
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
      const until = (following ? following.start : end) + LATE_OK;
      const seconds = (until - this.video.currentTime) / (this.video.playbackRate || 1);
      const rate = YTEV.calcRate(text, seconds, this.settings.rate, this.cps);

      const utter = new SpeechSynthesisUtterance(text);
      const voice = this.getVoice();
      if (voice) utter.voice = voice;
      utter.lang = voice?.lang || 'en-US';
      utter.rate = rate;

      const expected = text.length / (this.cps * rate);
      const job = { index, utter, deadline: performance.now() + (expected * 2 + 5) * 1000 };
      let started = 0;
      utter.onstart = () => { started = performance.now(); };
      utter.onend = () => {
        if (this.speaking !== job) return;   // cancelled earlier: must not touch the new sentence
        const took = (performance.now() - started) / 1000;
        if (started && text.length > 30 && took > 0.5) {
          const measured = Math.min(25, Math.max(8, text.length / (took * rate)));
          this.cps = this.cps * 0.7 + measured * 0.3;
        }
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
      speechSynthesis.speak(utter);
    }

    stopSpeech() {
      this.speaking = null;
      speechSynthesis.cancel();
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
