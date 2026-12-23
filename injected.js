// injected.js — MAIN world, document_start
// Finds out whether a video has English audio, switches to it if needed, and downloads the
// English and Vietnamese subtitles (YouTube translates them when a language is missing).
(function () {
  'use strict';
  if (window.__ytev_hooked) return;
  window.__ytev_hooked = true;

  const signedUrl = new Map();   // videoId -> a subtitle address signed by the player
  const cache = new Map();       // videoId -> { en, vi } json3 texts
  let wanted = null;             // videoId the content script is waiting for
  let running = null;
  let audioBefore = null;        // { videoId, id } of the audio track to go back to

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const player = () => document.getElementById('movie_player');
  const currentId = () => new URL(location.href).searchParams.get('v');
  const post = msg => window.postMessage({ source: 'ytev-page', ...msg }, location.origin);
  const isEnglish = code => /^en\b/i.test(code || '');

  // ── Learn the signed address from the player's own subtitle requests ──────

  function capture(rawUrl, text) {
    if (!text || text.length < 20) return;
    const url = new URL(rawUrl, location.origin);
    const id = url.searchParams.get('v');
    if (id) signedUrl.set(id, url.href);
  }

  const isSubtitleUrl = url => url.includes('/api/timedtext');

  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const res = await origFetch.apply(this, args);
    try {
      const url = args[0] instanceof Request ? args[0].url : String(args[0]);
      if (isSubtitleUrl(url)) res.clone().text().then(t => capture(url, t)).catch(() => {});
    } catch {}
    return res;
  };

  const origOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    if (isSubtitleUrl(String(url))) {
      this.addEventListener('load', () => {
        try {
          capture(String(url), this.responseType === 'json' ? JSON.stringify(this.response) : this.responseText);
        } catch {}
      }, { once: true });
    }
    return origOpen.call(this, method, url, ...rest);
  };

  // ── Audio ─────────────────────────────────────────────────────────────────

  // The player's property names are minified, so the track info is found by its shape.
  function audioId(track) {
    for (const v of Object.values(track || {})) {
      if (v && typeof v === 'object' && typeof v.id === 'string' && 'isAutoDubbed' in v) return v.id;
    }
    return '';
  }

  // Returns true when the video is now playing in English.
  function useEnglishAudio(p, tracks, id) {
    const now = audioId(p.getAudioTrack?.());
    if (isEnglish(now)) return true;
    const list = p.getAvailableAudioTracks?.() || [];
    const english = list.find(t => isEnglish(audioId(t)));
    if (english && p.setAudioTrack) {
      audioBefore = { videoId: id, id: now };
      p.setAudioTrack(english);
      return true;
    }
    // One audio track: automatic subtitles are always in the spoken language.
    return list.length <= 1 && tracks.some(t => t.kind === 'asr' && isEnglish(t.languageCode));
  }

  function restoreAudio() {
    const before = audioBefore;
    audioBefore = null;
    if (!before || before.videoId !== currentId()) return;
    const p = player();
    const track = (p?.getAvailableAudioTracks?.() || []).find(t => audioId(t) === before.id);
    if (track) p.setAudioTrack(track);
  }

  // ── Subtitles ─────────────────────────────────────────────────────────────

  // Values the player adds to its own requests; YouTube returns nothing without them.
  const CLIENT_PARAMS = ['pot', 'potc', 'xorb', 'xobt', 'xovt', 'cbr', 'cbrver', 'c', 'cver', 'cplayer', 'cos', 'cosver', 'cplatform'];

  const inLanguage = (track, lang) => new RegExp(`^${lang}\\b`, 'i').test(track.languageCode || '');

  // English written by people, else automatic English, else whatever can be translated.
  function pickSource(tracks) {
    const manual = t => t.kind !== 'asr';
    const english = tracks.filter(t => inLanguage(t, 'en'));
    return english.find(manual) || english[0] || tracks.find(manual) || tracks[0];
  }

  /** `track` in the language `lang`. Both languages come from one track, so their lines match in time. */
  async function download(id, track, lang) {
    const signed = new URL(signedUrl.get(id)).searchParams;
    const url = new URL(track.baseUrl, location.origin);
    for (const k of CLIENT_PARAMS) if (signed.has(k)) url.searchParams.set(k, signed.get(k));
    url.searchParams.set('fmt', 'json3');
    if (!inLanguage(track, lang)) url.searchParams.set('tlang', lang);
    const res = await origFetch.call(window, url.href);
    const text = res.ok ? await res.text() : '';
    return text.trimStart().startsWith('{') ? text : '';
  }

  async function sendVietnamese(id, source) {
    const saved = cache.get(id);
    for (let n = 0; n < 3 && currentId() === id; n++) {
      try {
        saved.vi ||= await download(id, source, 'vi');
        if (saved.vi) { post({ type: 'vietnamese', videoId: id, text: saved.vi }); return; }
      } catch (e) { console.warn('[YT English Voice]', e); }
      await sleep(3000);
    }
  }

  // Makes the player request subtitles once, so that there is a signed address.
  function triggerRequest(p, tracks, attempt) {
    const cc = document.querySelector('.ytp-subtitles-button');
    if (attempt === 1 && cc) {
      if (cc.getAttribute('aria-pressed') === 'true') cc.click();
      cc.click();
    } else if (attempt === 4 || attempt === 8) {
      p.setOption('captions', 'track', {
        languageCode: tracks[0].languageCode, kind: tracks[0].kind || '',
        translationLanguage: { languageCode: attempt === 4 ? 'en' : 'vi', languageName: '' }
      });
    }
  }

  async function acquire(id) {
    if (running === id) return;
    running = id;
    let native = null;
    try {
      for (let n = 1; n <= 12;) {
        if (wanted !== id || currentId() !== id) return;
        const p = player();
        const response = p?.getPlayerResponse?.();
        if (!p || p.classList.contains('ad-showing') || response?.videoDetails?.videoId !== id) {
          await sleep(700);
          continue;
        }
        const tracks = response.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
        try {
          if (tracks.length === 0) {
            if (n >= 3) { wanted = null; post({ type: 'none', videoId: id }); return; }
          } else {
            native ??= useEnglishAudio(p, tracks, id);
            if (signedUrl.has(id)) {
              const saved = cache.get(id) || {};
              if (!saved.en) {
                saved.source = pickSource(tracks);
                saved.en = await download(id, saved.source, 'en');
              }
              if (saved.en && wanted === id) {
                cache.set(id, saved);
                wanted = null;
                post({ type: 'subtitles', videoId: id, text: saved.en, native });
                sendVietnamese(id, saved.source);
                return;
              }
            } else {
              triggerRequest(p, tracks, n);
            }
          }
        } catch (e) { console.warn('[YT English Voice]', e); }
        n++;
        await sleep(700);
      }
      if (wanted === id) { wanted = null; post({ type: 'failed', videoId: id }); }
    } finally {
      if (running === id) running = null;
    }
  }

  window.addEventListener('message', e => {
    if (e.source !== window || e.data?.source !== 'ytev-content') return;
    if (e.data.type === 'request') {
      wanted = e.data.videoId;
      if (wanted) acquire(wanted);
    } else if (e.data.type === 'off') {
      wanted = null;
      restoreAudio();
    }
  });
})();
