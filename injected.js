// injected.js — MAIN world, document_start
// Captures the subtitles the YouTube player downloads. When a video has no English
// subtitles, it asks the player for YouTube's own translation to English.
(function () {
  'use strict';
  if (window.__ytev_hooked) return;
  window.__ytev_hooked = true;

  const english = new Map();  // videoId -> English json3 text
  const anyUrl = new Map();   // videoId -> a subtitle URL signed by the player
  let wanted = null;          // videoId the content script is waiting for
  let running = null;

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const player = () => document.getElementById('movie_player');
  const currentId = () => new URL(location.href).searchParams.get('v');
  const post = msg => window.postMessage({ source: 'ytev-page', ...msg }, location.origin);

  function deliver(id) {
    if (wanted !== id || !english.has(id)) return;
    wanted = null;
    post({ type: 'subtitles', videoId: id, text: english.get(id) });
  }

  function capture(rawUrl, text) {
    if (!text || text.length < 20) return;
    const url = new URL(rawUrl, location.origin);
    const q = url.searchParams;
    const id = q.get('v');
    if (!id) return;
    anyUrl.set(id, url.href);
    const lang = q.get('tlang') || q.get('lang') || '';
    if (/^en\b/i.test(lang) && text.trimStart().startsWith('{')) {
      english.set(id, text);
      deliver(id);
    }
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
          const text = this.responseType === 'json' ? JSON.stringify(this.response) : this.responseText;
          capture(String(url), text);
        } catch {}
      }, { once: true });
    }
    return origOpen.call(this, method, url, ...rest);
  };

  function pickTrack(tracks) {   // same rule as YTEV.pickTrack in lib.js (separate JS world)
    const isEn = t => /^en\b/i.test(t.languageCode || '');
    const manual = t => t.kind !== 'asr';
    const en = tracks.find(t => isEn(t) && manual(t)) || tracks.find(isEn);
    if (en) return { track: en, translate: false };
    return { track: tracks.find(manual) || tracks[0], translate: true };
  }

  function selectEnglish(p, tracks) {
    const { track, translate } = pickTrack(tracks);
    const option = { languageCode: track.languageCode, kind: track.kind || '' };
    if (translate) option.translationLanguage = { languageCode: 'en', languageName: 'English' };
    p.setOption('captions', 'track', option);
  }

  async function fetchTranslation(id) {
    if (!anyUrl.has(id)) return;
    const url = new URL(anyUrl.get(id));
    url.searchParams.set('tlang', 'en');
    url.searchParams.set('fmt', 'json3');
    const res = await origFetch.call(window, url.href);
    if (res.ok) capture(url.href, await res.text());
  }

  async function acquire(id) {
    if (running === id) return;
    running = id;
    try {
      for (let n = 1; n <= 12;) {
        if (wanted !== id || currentId() !== id) return;
        const p = player();
        const response = p?.getPlayerResponse?.();
        if (!p || p.classList.contains('ad-showing') || response?.videoDetails?.videoId !== id) {
          await sleep(1000);
          continue;
        }
        const tracks = response.captions?.playerCaptionsTracklistRenderer?.captionTracks || [];
        if (tracks.length === 0) {
          if (n >= 3) { wanted = null; post({ type: 'none', videoId: id }); return; }
        } else {
          try {
            if (n === 1 || n === 6) {
              const cc = document.querySelector('.ytp-subtitles-button');
              if (cc && cc.getAttribute('aria-pressed') !== 'true') cc.click();
              await sleep(800);
              if (wanted === id && currentId() === id) selectEnglish(p, tracks);
            }
            if (n === 4 || n === 9) await fetchTranslation(id);
          } catch (e) { console.warn('[YT English Voice]', e); }
        }
        n++;
        await sleep(1000);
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
      deliver(wanted);
      if (wanted) acquire(wanted);
    } else if (e.data.type === 'cancel') {
      wanted = null;
    }
  });
})();
