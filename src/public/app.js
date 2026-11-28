const SEED_ENTRIES = [
  { id:'seed_1', category:'income', person:'Counter Sales', amount:450, note:'Morning tea & snacks sale', createdAt:new Date().toISOString() },
  { id:'seed_2', category:'udhaar', person:'Suresh', amount:150, note:'Suresh ko 150 udhaar diya', createdAt:new Date().toISOString() },
  { id:'seed_3', category:'spend', person:'Milk & Sugar', amount:200, note:'Doodh aur cheeni kharcha', createdAt:new Date().toISOString() }
];

let entries = loadEntries();
let pendingEntry = null;
let recognition = null;
let isListening = false;

const els = {
  languageSelect: document.getElementById('languageSelect'),
  keyStatusBadge: document.getElementById('keyStatusBadge'),
  totalIncome: document.getElementById('totalIncome'),
  totalSpend: document.getElementById('totalSpend'),
  totalUdhaar: document.getElementById('totalUdhaar'),
  micButton: document.getElementById('micButton'),
  micLabel: document.getElementById('micLabel'),
  transcriptInput: document.getElementById('transcriptInput'),
  sendBtn: document.getElementById('sendBtn'),
  undoBtn: document.getElementById('undoBtn'),
  confirmationBox: document.getElementById('confirmationBox'),
  confirmText: document.getElementById('confirmText'),
  confirmYesBtn: document.getElementById('confirmYesBtn'),
  confirmCancelBtn: document.getElementById('confirmCancelBtn'),
  assistantReply: document.getElementById('assistantReply'),
  entriesList: document.getElementById('entriesList'),
  resetDemoBtn: document.getElementById('resetDemoBtn')
};

function loadEntries() {
  try {
    const saved = JSON.parse(localStorage.getItem('bolikhata_entries_v1'));
    if (Array.isArray(saved)) {
      return saved.filter((entry) =>
        entry && ['income','spend','udhaar'].includes(entry.category) &&
        Number.isFinite(Number(entry.amount))
      ).map((entry) => ({ ...entry, amount:Number(entry.amount) }));
    }
  } catch (_) {}
  return [...SEED_ENTRIES];
}

function saveEntries() {
  try { localStorage.setItem('bolikhata_entries_v1', JSON.stringify(entries)); } catch (_) {}
}

function speak(text) {
  if (!('speechSynthesis' in window) || !text) return;
  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = els.languageSelect.value || 'hi-IN';
  window.speechSynthesis.speak(utterance);
}

function escapeHtml(value) {
  return String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#039;');
}

function renderSummaryAndList() {
  const total = (category) => entries.filter((entry) => entry.category === category)
    .reduce((sum, entry) => sum + Number(entry.amount), 0);
  els.totalIncome.textContent = `₹${total('income')}`;
  els.totalSpend.textContent = `₹${total('spend')}`;
  els.totalUdhaar.textContent = `₹${total('udhaar')}`;

  if (!entries.length) {
    els.entriesList.innerHTML = '<li class="entry-item"><span>No entries yet.</span></li>';
    return;
  }
  els.entriesList.innerHTML = entries.map((entry) => `
    <li class="entry-item">
      <div>
        <strong>${escapeHtml(entry.person || 'Entry')}</strong>
        <div class="entry-meta">${escapeHtml(entry.category.toUpperCase())} • ${escapeHtml(entry.note || '')}</div>
      </div>
      <span class="entry-amount amt-${escapeHtml(entry.category)}">₹${Number(entry.amount)}</span>
    </li>`).join('');
}

async function fetchConfig() {
  try {
    const response = await fetch('/api/config');
    if (!response.ok) throw new Error('config failed');
    const config = await response.json();
    if (config.defaultLocale && [...els.languageSelect.options].some((option) => option.value === config.defaultLocale)) {
      els.languageSelect.value = config.defaultLocale;
    }
    if (config.llmConfigured) {
      els.keyStatusBadge.textContent = `LLM active (${config.llmModel})`;
      els.keyStatusBadge.className = 'badge badge-ok';
    }
  } catch (_) {
    els.keyStatusBadge.textContent = 'LLM key not set';
  }
}

async function handleTranscript(text) {
  const transcript = text.trim();
  if (!transcript) return;
  els.assistantReply.textContent = 'Processing voice input...';
  els.sendBtn.disabled = true;

  try {
    const response = await fetch('/api/parse-voice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transcript, entries })
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Request failed');

    if (data.action === 'add' && data.entry) {
      if (data.needsConfirmation) {
        pendingEntry = data.entry;
        els.confirmText.textContent = data.reply;
        els.confirmationBox.classList.remove('hidden');
      } else {
        entries = [data.entry, ...entries];
        saveEntries();
        renderSummaryAndList();
      }
    } else if (data.action === 'correct' && data.entry) {
      entries = entries.map((entry) => entry.id === data.targetId ? data.entry : entry);
      saveEntries();
      renderSummaryAndList();
    } else {
      els.confirmationBox.classList.add('hidden');
    }
    els.assistantReply.textContent = data.reply || 'Done.';
    speak(data.reply || '');
  } catch (_) {
    els.assistantReply.textContent = 'Could not process input. Please try again.';
  } finally {
    els.sendBtn.disabled = false;
  }
}

function setListening(value) {
  isListening = value;
  els.micButton.classList.toggle('listening', value);
  els.micButton.setAttribute('aria-pressed', String(value));
  els.micLabel.textContent = value ? 'Listening... Tap to stop' : 'Tap & Speak';
}

function setupSpeechRecognition() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) return;
  recognition = new SpeechRecognition();
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  recognition.onresult = (event) => {
    const spoken = event.results[0][0].transcript;
    els.transcriptInput.value = spoken;
    handleTranscript(spoken);
  };
  recognition.onend = () => setListening(false);
  recognition.onerror = () => {
    setListening(false);
    els.assistantReply.textContent = 'Mic unavailable or noisy - type or tap a sample phrase.';
  };
}

els.micButton.addEventListener('click', () => {
  if (!recognition) {
    els.assistantReply.textContent = 'Browser speech recognition is not supported - type or tap a sample phrase.';
    return;
  }
  if (isListening) {
    recognition.stop();
  } else {
    recognition.lang = els.languageSelect.value;
    setListening(true);
    try { recognition.start(); } catch (_) { setListening(false); }
  }
});

els.sendBtn.addEventListener('click', () => handleTranscript(els.transcriptInput.value));
els.transcriptInput.addEventListener('keydown', (event) => {
  if (event.key === 'Enter') handleTranscript(els.transcriptInput.value);
});
document.querySelectorAll('.chip').forEach((chip) => {
  chip.addEventListener('click', () => {
    els.transcriptInput.value = chip.dataset.phrase;
    handleTranscript(chip.dataset.phrase);
  });
});
els.confirmYesBtn.addEventListener('click', () => {
  if (!pendingEntry) return;
  entries = [pendingEntry, ...entries];
  pendingEntry = null;
  els.confirmationBox.classList.add('hidden');
  saveEntries();
  renderSummaryAndList();
  els.assistantReply.textContent = 'Entry confirmed and saved.';
  speak('Entry confirmed and saved.');
});
els.confirmCancelBtn.addEventListener('click', () => {
  pendingEntry = null;
  els.confirmationBox.classList.add('hidden');
  els.assistantReply.textContent = 'Entry cancelled.';
});
els.undoBtn.addEventListener('click', () => {
  if (!entries.length) return;
  const removed = entries.shift();
  saveEntries();
  renderSummaryAndList();
  els.assistantReply.textContent = `Removed last entry (${removed.person}: ₹${removed.amount}).`;
  speak(els.assistantReply.textContent);
});
els.resetDemoBtn.addEventListener('click', () => {
  entries = [...SEED_ENTRIES];
  saveEntries();
  renderSummaryAndList();
  els.assistantReply.textContent = 'Demo ledger reset.';
});

fetchConfig();
renderSummaryAndList();
setupSpeechRecognition();
