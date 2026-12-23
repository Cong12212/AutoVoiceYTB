# YT English Voice

Chrome/Edge extension that mutes the original audio and reads English subtitles aloud using the browser's speech synthesis, synchronized with the video.

## Install (Load unpacked)

1. `chrome://extensions` → enable **Developer mode**
2. Click **Load unpacked** → select this folder (the one containing `manifest.json`)
3. Navigate to any YouTube video with English subtitles

## Usage

| Step | Action |
|------|--------|
| 1 | Open a YouTube video in a non-English language that has subtitles in any language |
| 2 | Click the **EN** button at the left of the right-side controls |
| 3 | The button turns white = on. English subtitles are loaded (or translated by YouTube), then the original audio is lowered and the voice starts |
| 4 | Click again to deactivate and restore volume |
| 5 | Use the extension popup (toolbar icon) to change voice, speed, or original audio level |

> No English subtitles? The extension asks YouTube to translate the existing ones to English. A sentence is never cut off: if the voice needs longer, the video waits.

## Manual test checklist

- [ ] **Basic playback** — video with foreign audio + English CC → TTS reads aloud, lips/audio muted
- [ ] **Button state** — outline when off, white when on
- [ ] **Popup** — voice list shows English voices; Natural/Google appear first; sliders save and reload
- [ ] **Pause/resume** — pause video → TTS stops; resume → reads the interrupted sentence again
- [ ] **Seek** — scrub to new position → TTS re-syncs to new cue, no duplicate reading
- [ ] **Speed change** — set YouTube playback to 1.5× → extension adapts without crashing
- [ ] **Long sentence** — a subtitle that is very long (> ~100 chars in < 2 s) → video briefly pauses while TTS finishes, then auto-resumes
- [ ] **Noise filtering** — `[Music]` / `♪…♪` cues are silently skipped
- [ ] **Ads** — ad plays silently (no TTS during ad), resumes for video
- [ ] **SPA navigation** — click another video without full page reload → old voice stops, stays on for the new video
- [ ] **Vietnamese-only subtitles** — English translation is loaded and read
- [ ] **No subtitles at all** — a message appears and the original audio stays on

## Running unit tests

```
node --test
```

The tests cover the helpers in `lib.js`: parsing, sentence building, reading rate, resume position and track choice. `sync.test.js` simulates a whole video.

## Files

```
manifest.json       Extension manifest (MV3)
injected.js         MAIN world — captures subtitles, requests English
lib.js              Pure helpers (parsing, sentences, rate)
content.js          ISOLATED world — UI, speech synthesis, sync
popup.html/js       Settings popup
icons/              Generated PNGs (run: node generate_icons.js)
tests/              Unit tests and playback simulation (Node.js, no deps)
generate_icons.js   One-time icon generator
```
