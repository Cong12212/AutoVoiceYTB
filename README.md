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

> **Videos with English audio** keep their own sound; if YouTube picked a dubbed track, the extension switches it to English. Only the bilingual subtitles are added.

> No English subtitles? The extension asks YouTube to translate the existing ones to English. A sentence is never cut off: the video slows down to give the voice time, and waits only if that is not enough.

While it is on, both languages are shown under the video: English (words light up as they are read) and a smaller Vietnamese line.

| Key | Action |
|-----|--------|
| V | Show / hide the Vietnamese line |
| R | Play the last sentence again (press twice for the one before) |
| E | Switch between the original audio and the reading voice |

## Manual test checklist

- [ ] **Basic playback** — video with foreign audio + English CC → TTS reads aloud, lips/audio muted
- [ ] **Button state** — outline when off, white when on
- [ ] **Popup** — voice list shows English voices; Natural/Google appear first; sliders save and reload
- [ ] **Pause/resume** — pause video → TTS stops; resume → reads the interrupted sentence again
- [ ] **Seek** — scrub to new position → TTS re-syncs to new cue, no duplicate reading
- [ ] **Speed change** — set YouTube playback to 1.5× → extension adapts without crashing
- [ ] **Long sentence** — a subtitle that is very long (> ~100 chars in < 2 s) → video slows down, and pauses only briefly if needed
- [ ] **Noise filtering** — `[Music]` / `♪…♪` cues are silently skipped
- [ ] **Ads** — ad plays silently (no TTS during ad), resumes for video
- [ ] **SPA navigation** — click another video without full page reload → old voice stops, stays on for the new video
- [ ] **Vietnamese-only subtitles** — English translation is loaded and read
- [ ] **English video (e.g. MrBeast)** — English original audio plays, no reading voice, the video's own subtitle lines are shown, English and Vietnamese matching
- [ ] **Bilingual lines** — English and Vietnamese match, also in fullscreen; V and R work
- [ ] **No subtitles at all** — a message appears and the original audio stays on

## Running unit tests

```
node --test
```

The tests cover the helpers in `lib.js`: parsing, sentence building, reading rate, video speed and resume position. `sync.test.js` simulates a whole video.

## Files

```
manifest.json       Extension manifest (MV3)
injected.js         MAIN world — English audio track, subtitle download
content.css         Look of the bilingual subtitles
lib.js              Pure helpers (parsing, sentences, rate)
content.js          ISOLATED world — UI, speech synthesis, sync
popup.html/js       Settings popup
icons/              Generated PNGs (run: node generate_icons.js)
tests/              Unit tests and playback simulation (Node.js, no deps)
generate_icons.js   One-time icon generator
```
