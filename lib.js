// lib.js — pure helpers, shared by content.js and tests/test.js
'use strict';

const YTEV = (() => {
  const DEFAULT_CPS = 14;   // characters per second at rate 1.0, until measured
  const LATE_OK = 1.5;      // seconds the video may run ahead of the voice before it has to wait
  const MIN_VIDEO_SPEED = 0.5;
  const INVISIBLE = /[\p{Cf}\u115f\u1160\u2800\u3164]/gu;  // zero-width and blank characters used for styling
  const HAS_LETTER = /[\p{L}\p{N}]/u;
  const MAX_SPEEDUP = 1.1;   // at most 10% faster than the chosen speed; beyond that the video waits

  function parseJSON3(text) {
    try {
      const data = JSON.parse(text);
      if (!data.events) return null;
      return data.events
        .filter(e => e.segs && e.tStartMs != null)
        .map(e => {
          const cue = {
            start: e.tStartMs / 1000,
            end: (e.tStartMs + (e.dDurationMs || 2000)) / 1000,
            text: e.segs.map(s => s.utf8 || '').join('').replace(INVISIBLE, '').replace(/\s+/g, ' ').trim()
          };
          // Automatic subtitles carry the real time of every word.
          if (e.segs.some(s => s.tOffsetMs)) {
            cue.timed = e.segs.map(s => ({ text: s.utf8 || '', start: (e.tStartMs + (s.tOffsetMs || 0)) / 1000 }));
          }
          return cue;
        })
        .filter(e => e.text);
    } catch { return null; }
  }

  // Drops [Music], ♪ and speaker arrows. Text in (parentheses) is kept: it is often real content.
  function cleanText(text) {
    return text
      .replace(INVISIBLE, '')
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

  // Styled subtitles draw every line twice (text + outline), and the two copies may even be
  // translated differently. Copies become one line; different lines at the same time are joined.
  function mergeCopies(lines) {
    const out = [];
    for (const line of lines) {
      const prev = out[out.length - 1];
      if (!prev || prev.start !== line.start) { out.push(line); continue; }
      const a = prev.text.toLowerCase().split(' '), b = line.text.toLowerCase().split(' ');
      const shared = b.filter(w => a.includes(w)).length;
      if (shared >= Math.min(a.length, b.length) / 2) {
        if (line.text.length > prev.text.length) out[out.length - 1] = line;
      } else {
        out[out.length - 1] = { start: prev.start, end: Math.max(prev.end, line.end), text: prev.text + ' ' + line.text };
      }
    }
    return out;
  }

  // Clean lines in order. YouTube's automatic lines overlap, so each one ends where the next starts.
  function prepareLines(cues) {
    const lines = mergeCopies((cues || [])
      .map(c => ({ ...c, text: cleanText(c.text) }))
      .filter(c => HAS_LETTER.test(c.text))
      .sort((a, b) => a.start - b.start));
    return lines.map((line, i) => {
      const next = lines[i + 1];
      return next ? { ...line, end: Math.min(line.end, Math.max(next.start, line.start)) } : line;
    });
  }

  // Words of one line with their times: real ones when known, else estimated from the length.
  function lineWords(line) {
    if (line.timed) {
      const own = line.timed.flatMap(p => cleanText(p.text).split(' ').filter(Boolean).map(text => ({ text, start: p.start })));
      return own.map((w, k) => {
        const stop = own[k + 1]?.start ?? Math.max(line.end, w.start);
        return { ...w, end: Math.min(stop, w.start + 1) };
      });
    }
    const perChar = (line.end - line.start) / line.text.length;
    let pos = 0;
    return line.text.split(' ').map(text => {
      const word = { text, start: line.start + pos * perChar, end: line.start + (pos + text.length) * perChar };
      pos += text.length + 1;
      return word;
    });
  }

  const toWords = cues => prepareLines(cues).flatMap(lineWords);

  /** The video's own subtitle lines, unchanged. Used when the original audio plays. */
  function buildLines(cues) {
    return prepareLines(cues).map(line => {
      const words = lineWords(line);
      return { start: line.start, end: line.end, text: words.map(w => w.text).join(' '), wordStarts: words.map(w => w.start) };
    });
  }

  // YouTube's translation keeps the time of every line, so the two languages pair up exactly.
  function matchLines(lines, cues) {
    const key = t => Math.round(t * 1000);
    const byStart = new Map(prepareLines(cues).map(c => [key(c.start), c.text]));
    return lines.map(line => byStart.get(key(line.start)) || '');
  }

  /** Turn subtitle lines into sentences to read, without losing a word. */
  function buildSentences(cues, maxLength = 180) {

    const out = [];
    let cur = null;
    const flush = () => { if (cur) out.push(cur); cur = null; };
    for (const w of toWords(cues)) {
      if (cur && (w.start - cur.end > 1 || cur.text.length + w.text.length > maxLength)) flush();
      if (!cur) cur = { start: w.start, end: w.end, text: w.text, wordStarts: [w.start] };
      else { cur.text += ' ' + w.text; cur.end = w.end; cur.wordStarts.push(w.start); }
      const len = cur.text.length;
      if ((endsSentence(w.text) && len >= 25) || (len >= maxLength * 0.6 && /[,;:]$/.test(w.text))) flush();
    }
    flush();
    return out;
  }

  /**
   * Split the Vietnamese subtitles so that each English sentence gets its own part.
   * Every Vietnamese word is used exactly once. Word times are estimates, so a cut moves to
   * a nearby Vietnamese sentence end when the English part is a full sentence too.
   */
  function alignCues(sentences, cues) {
    const words = toWords(cues);
    let from = 0;
    return sentences.map((s, i) => {
      const next = sentences[i + 1];
      let to = words.length;
      if (next) {
        to = from;
        while (to < words.length && (words[to].start + words[to].end) / 2 < next.start) to++;
        if (endsSentence(s.text.split(' ').pop())) {
          let best = 1.5;
          for (let k = from + 1; k <= words.length; k++) {
            const time = k < words.length ? words[k].start : words[k - 1].end;
            if (time > next.start + 1.5) break;
            const distance = Math.abs(time - next.start);
            if (endsSentence(words[k - 1].text) && distance < best) { best = distance; to = k; }
          }
        }
      }
      const text = words.slice(from, to).map(w => w.text).join(' ');
      from = to;
      return text;
    });
  }

  // Speaking rate needed to read `text` within `seconds` of real time.
  function calcRate(text, seconds, baseRate, cps = DEFAULT_CPS) {
    const max = baseRate * MAX_SPEEDUP;
    if (seconds <= 0) return max;
    return Math.min(max, Math.max(baseRate, text.length / (cps * seconds)));
  }

  /**
   * Video speed that gives the voice enough time, looking a few sentences ahead so that the
   * speed changes gently. Never faster than the speed the user chose.
   */
  function videoSpeed(sentences, index, t, { rate, cps, lag, userSpeed }) {
    let need = 0, speed = userSpeed;
    for (let i = index; i < Math.min(index + 5, sentences.length - 1); i++) {
      need += sentences[i].text.length / (cps * rate) + lag;
      speed = Math.min(speed, (sentences[i + 1].start - t + LATE_OK * 0.5) / need);
    }
    return Math.max(Math.min(MIN_VIDEO_SPEED, userSpeed), Math.round(speed * 20) / 20);
  }

  // Sentence on screen at time t when the original audio is used (-1: none).
  function indexOnScreen(sentences, t) {
    let i = -1;
    while (i + 1 < sentences.length && sentences[i + 1].start <= t + 0.15) i++;
    return i >= 0 && t <= sentences[i].end + 0.5 ? i : -1;
  }

  // First sentence still worth reading when playback starts at time t.
  function indexAt(sentences, t) {
    const i = sentences.findIndex(s => s.end > t + 0.3);
    return i === -1 ? sentences.length : i;
  }

  return { DEFAULT_CPS, LATE_OK, MAX_SPEEDUP, parseJSON3, cleanText, buildSentences, buildLines, matchLines, alignCues, calcRate, videoSpeed, indexAt, indexOnScreen };
})();

if (typeof module !== 'undefined') module.exports = YTEV;
