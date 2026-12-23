'use strict';

const voiceSelect = document.getElementById('voice-select');
const rateSlider  = document.getElementById('rate');
const rateVal     = document.getElementById('rate-val');
const volSlider   = document.getElementById('vol');
const volVal      = document.getElementById('vol-val');
const showVi      = document.getElementById('show-vi');
const saveNote    = document.getElementById('save-note');

let saveTimer = null;

function showSaved() {
  saveNote.textContent = '✓ Saved';
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { saveNote.textContent = ''; }, 1500);
}

function save() {
  chrome.storage.sync.set({
    voiceName: voiceSelect.value,
    rate: parseFloat(rateSlider.value),
    origVolLevel: parseInt(volSlider.value, 10),
    showVi: showVi.checked
  }, showSaved);
}

// Load saved settings
chrome.storage.sync.get({ voiceName: '', rate: 1.0, origVolLevel: 0, showVi: true }, prefs => {
  showVi.checked = prefs.showVi;
  rateSlider.value = prefs.rate;
  rateVal.textContent = parseFloat(prefs.rate).toFixed(2).replace(/\.?0+$/, '') + '×';
  volSlider.value = prefs.origVolLevel;
  volVal.textContent = prefs.origVolLevel + '%';

  // Populate voices — may need a tick for browser to load them
  function fillVoices() {
    const voices = speechSynthesis.getVoices().filter(v =>
      v.lang.toLowerCase().startsWith('en')
    );
    if (voices.length === 0) return;
    // Sort: Natural first, then Google, then rest
    voices.sort((a, b) => {
      const rank = v => v.name.includes('Natural') ? 0 : v.name.includes('Google') ? 1 : 2;
      return rank(a) - rank(b);
    });
    voiceSelect.innerHTML = '<option value="">— auto-select best —</option>';
    voices.forEach(v => {
      const opt = document.createElement('option');
      opt.value = v.name;
      opt.textContent = `${v.name} (${v.lang})`;
      if (v.name === prefs.voiceName) opt.selected = true;
      voiceSelect.appendChild(opt);
    });
  }
  fillVoices();
  if (speechSynthesis.getVoices().length === 0) {
    speechSynthesis.onvoiceschanged = fillVoices;
  }
});

// Live update labels + auto-save
rateSlider.addEventListener('input', () => {
  const v = parseFloat(rateSlider.value);
  rateVal.textContent = v.toFixed(2).replace(/\.?0+$/, '') + '×';
});
rateSlider.addEventListener('change', save);

volSlider.addEventListener('input', () => {
  volVal.textContent = volSlider.value + '%';
});
volSlider.addEventListener('change', save);

voiceSelect.addEventListener('change', save);
showVi.addEventListener('change', save);
