// lib.js — pure helpers, shared by content.js and tests/test.js
'use strict';

const YTEV = (() => {
  const DEFAULT_CPS = 14;   // characters per second at rate 1.0, until measured
  const MAX_SPEEDUP = 1.1;   // at most 10% faster than the chosen speed; beyond that the video waits

  function parseJSON3(text) {
    try {
      const data = JSON.parse(text);
      if (!data.events) return null;
      return data.events
        .filter(e => e.segs && e.tStartMs != null)
        .map(e => ({
          start: e.tStartMs / 1000,
          end: (e.tStartMs + (e.dDurationMs || 2000)) / 1000,
          text: e.segs.map(s => s.utf8 || '').join('').replace(/\s+/g, ' ').trim()
        }))
        .filter(e => e.text);
    } catch { return null; }
  }

  // Drops [Music], ♪ and speaker arrows. Text in (parentheses) is kept: it is often real content.
  function cleanText(text) {
    return text
      .replace(/<[^>]+>/g, '')
      .replace(/\[[^\]]*\]/g, ' ')
      .replace(/[♪♫]/g, ' ')
      .replace(/(^|\s)>>+\s*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const ABBREVIATION = /^(mr|mrs|ms|dr|st|vs|etc|prof|jr|sr|no|[a-z])\.$/i;
  function endsSentence(word) {
    return /[.?!…]["'”’)]*$/.test(word) && !ABBREVIATION.test(word);
  }

  /**
   * Turn subtitle lines into sentences to read, without losing a word.
   * YouTube's automatic lines overlap in time, so each one is cut at the start of the next.
   */
  function buildSentences(cues) {
    const lines = (cues || [])
      .map(c => ({ ...c, text: cleanText(c.text) }))
      .filter(c => c.text)
      .sort((a, b) => a.start - b.start);

    const words = [];
    lines.forEach((line, i) => {
      const next = lines[i + 1];
      const end = next ? Math.min(line.end, Math.max(next.start, line.start)) : line.end;
      const perChar = (end - line.start) / line.text.length;
      let pos = 0;
      for (const w of line.text.split(' ')) {
        words.push({ text: w, start: line.start + pos * perChar, end: line.start + (pos + w.length) * perChar });
        pos += w.length + 1;
      }
    });

    const out = [];
    let cur = null;
    const flush = () => { if (cur) out.push(cur); cur = null; };
    for (const w of words) {
      if (cur && (w.start - cur.end > 1 || cur.text.length + w.text.length > 180)) flush();
      if (!cur) cur = { start: w.start, end: w.end, text: w.text };
      else { cur.text += ' ' + w.text; cur.end = w.end; }
      const len = cur.text.length;
      if ((endsSentence(w.text) && len >= 25) || (len >= 110 && /[,;:]$/.test(w.text))) flush();
    }
    flush();
    return out;
  }

  // Speaking rate needed to read `text` within `seconds` of real time.
  function calcRate(text, seconds, baseRate, cps = DEFAULT_CPS) {
    const max = baseRate * MAX_SPEEDUP;
    if (seconds <= 0) return max;
    return Math.min(max, Math.max(baseRate, text.length / (cps * seconds)));
  }

  // First sentence still worth reading when playback starts at time t.
  function indexAt(sentences, t) {
    const i = sentences.findIndex(s => s.end > t + 0.3);
    return i === -1 ? sentences.length : i;
  }

  /** Prefer real English subtitles, then automatic English, then YouTube's translation to English. */
  function pickTrack(tracks) {
    const list = tracks || [];
    const isEn = t => /^en\b/i.test(t.languageCode || '');
    const manual = t => t.kind !== 'asr';
    const en = list.find(t => isEn(t) && manual(t)) || list.find(isEn);
    if (en) return { track: en, translate: false };
    const other = list.find(manual) || list[0];
    return other ? { track: other, translate: true } : null;
  }

  return { DEFAULT_CPS, MAX_SPEEDUP, parseJSON3, cleanText, buildSentences, calcRate, indexAt, pickTrack };
})();

if (typeof module !== 'undefined') module.exports = YTEV;
