require('dotenv').config();
const path = require('path');
const express = require('express');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const LLM_API_KEY = (process.env.LLM_API_KEY || '').trim();
const LLM_BASE_URL = (process.env.LLM_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai').replace(/\/+$/, '');
const LLM_MODEL = (process.env.LLM_MODEL || 'gemini-2.5-flash').trim();
const DEFAULT_LOCALE = (process.env.DEFAULT_LOCALE || 'hi-IN').trim();

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, llmConfigured: Boolean(LLM_API_KEY), defaultLocale: DEFAULT_LOCALE });
});

app.get('/api/config', (_req, res) => {
  res.json({
    llmConfigured: Boolean(LLM_API_KEY),
    llmModel: LLM_API_KEY ? LLM_MODEL : null,
    defaultLocale: DEFAULT_LOCALE,
    statusMessage: LLM_API_KEY
      ? `Live LLM parser active (${LLM_MODEL})`
      : 'LLM key not set - running local Hindi/Hinglish/Telugu/Tenglish parser fallback'
  });
});

function extractIndianNumber(text) {
  const lower = text.toLowerCase();
  const digitMatch = lower.match(/(?:₹|rs\.?|inr)?\s*(\d[\d,]*(?:\.\d+)?)/);
  if (digitMatch) return Number(digitMatch[1].replace(/,/g, '')) || null;

  const words = [
    [/\b(dedh sau|dedhso|one fifty)\b/, 150],
    [/\b(dhai sau|dhaiso|two fifty)\b/, 250],
    [/\b(sadhe tin sau|sadhe teensau)\b/, 350],
    [/\b(pachaas|pachas|fifty)\b/, 50],
    [/\b(sau|hundred)\b/, 100],
    [/\b(do sau|dosau)\b/, 200],
    [/\b(tin sau|teensau)\b/, 300],
    [/\b(paanch sau|panch sau)\b/, 500]
  ];
  for (const [pattern, amount] of words) if (pattern.test(lower)) return amount;

  const thousandMatch = lower.match(/\b(ek|do|tin|teen|char|paanch|panch|das|okati|rendu|moodu)\s+(hazaar|hazar|thousand|velu)\b/);
  if (thousandMatch || /\b(hazaar|hazar|thousand|velu)\b/.test(lower)) {
    const map = { ek: 1, okati: 1, do: 2, rendu: 2, tin: 3, teen: 3, moodu: 3, char: 4, paanch: 5, panch: 5, das: 10 };
    return (thousandMatch ? map[thousandMatch[1]] : 1) * 1000;
  }
  return null;
}

function extractPersonName(text) {
  const stopWords = /\b(aaj|kal|ka|ki|ke|ko|se|par|pe|mein|me|ne|bhi|aur|karo|karna|kardo|banao|likho|likh|rupaye|rupee|rs|udhaar|udhar|baaki|baki|jama|kharcha|income|sale|sales|mila|mili|liya|li|diya|di|kiya|ki|nahi|nhi|galat|undo|change|badlo|batao|kitna|balance|hisab|summary|total|aaya|aayi|hai|hui|hua)\b/gi;
  const cleaned = text.replace(/[^\p{L}\s]/gu, ' ').replace(stopWords, ' ').replace(/\s+/g, ' ').trim();
  const words = cleaned.split(/\s+/).filter((word) => word.length >= 2);
  if (!words.length) return null;
  const candidate = words[0];
  return candidate.charAt(0).toUpperCase() + candidate.slice(1).toLowerCase();
}

function normalizeEntries(entries) {
  if (!Array.isArray(entries)) return [];
  return entries.filter((entry) =>
    entry && typeof entry === 'object' &&
    ['income', 'spend', 'udhaar'].includes(entry.category) &&
    Number.isFinite(Number(entry.amount))
  ).map((entry) => ({ ...entry, amount: Number(entry.amount), person: String(entry.person || '') }));
}

function parseLocally(transcript, currentEntries) {
  const text = String(transcript).trim();
  const lower = text.toLowerCase();
  const entries = normalizeEntries(currentEntries);

  const correctionWords = /\b(nahi|nhi|galat|undo|wapas|badlo|change)\b/;
  if (correctionWords.test(lower) && entries.length) {
    const newAmount = extractIndianNumber(text);
    const targetPerson = extractPersonName(text);
    let targetIndex = 0;
    if (targetPerson) {
      const found = entries.findIndex((entry) => (entry.person || '').toLowerCase() === targetPerson.toLowerCase());
      if (found !== -1) targetIndex = found;
    }
    const previous = entries[targetIndex];
    const amount = newAmount && newAmount > 0 ? newAmount : previous.amount;
    return {
      action: 'correct',
      targetId: previous.id,
      entry: { ...previous, amount, note: `${previous.note || ''} (corrected)` },
      reply: `Theek hai, ${previous.person || 'last entry'} ka amount ₹${amount} kar diya hai.`
    };
  }

  const isQuery = /\b(batao|bataiye|kitna|kitni|balance|hisab|hisab-kitab|summary|total|baaki|baki|udhaar|udhar)\b/.test(lower);
  if (isQuery) {
    const person = extractPersonName(text);
    if (person) {
      const pending = entries
        .filter((entry) => entry.category === 'udhaar' && (entry.person || '').toLowerCase() === person.toLowerCase())
        .reduce((sum, entry) => sum + entry.amount, 0);
      return { action: 'query', person, reply: `${person} par abhi ₹${pending} ka udhaar/hisab dikh raha hai.` };
    }
    const income = entries.filter((entry) => entry.category === 'income').reduce((sum, entry) => sum + entry.amount, 0);
    const spend = entries.filter((entry) => entry.category === 'spend').reduce((sum, entry) => sum + entry.amount, 0);
    const udhaar = entries.filter((entry) => entry.category === 'udhaar').reduce((sum, entry) => sum + entry.amount, 0);
    return { action: 'query', reply: `Aaj ki income ₹${income}, kharcha ₹${spend}, aur pending udhaar ₹${udhaar} hai.` };
  }

  const amount = extractIndianNumber(text);
  if (!amount || amount <= 0) {
    return { action: 'clarify', reply: 'Amount saaf nahi samajh aaya. Kripya amount ke saath dobara boliye.' };
  }

  let category = 'income';
  if (/\b(udhaar|udhar|baaki|baki|loan|credit)\b/.test(lower)) category = 'udhaar';
  else if (/\b(kharcha|spend|expense|bill|kiraya|rent|sabzi|tea|chai|petrol|khana)\b/.test(lower)) category = 'spend';
  else if (/\b(income|sale|sales|bikri|mila|mili|kamai|aaya|aayi)\b/.test(lower)) category = 'income';

  const person = extractPersonName(text) || (category === 'udhaar' ? 'Customer' : 'Counter');
  const needsConfirmation = category === 'udhaar' && !/\b(diya|di|liya|li|mila|mili)\b/.test(lower);
  return {
    action: 'add',
    needsConfirmation,
    entry: {
      id: `txn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      category,
      person,
      amount,
      rawTranscript: text,
      note: text,
      createdAt: new Date().toISOString()
    },
    reply: needsConfirmation
      ? `${person} ka ₹${amount} udhaar mila ya diya? Kripya confirm kijiye.`
      : `${person} ke liye ₹${amount} ${category} entry add kar di gayi hai.`
  };
}

async function parseWithLLM(transcript, currentEntries) {
  const response = await fetch(`${LLM_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${LLM_API_KEY}`
    },
    body: JSON.stringify({
      model: LLM_MODEL,
      temperature: 0.1,
      response_format: { type: 'json_object' },
      messages: [
        {
          role: 'system',
          content: 'You are BoliKhata, a voice ledger parser. Parse Hindi, Hinglish, Telugu, Tenglish, Tamil, or English into JSON: action (add/correct/query/clarify), category (income/spend/udhaar/null), person, amount, targetPerson, reply.'
        },
        {
          role: 'user',
          content: JSON.stringify({ transcript, recentEntries: normalizeEntries(currentEntries).slice(0, 8) })
        }
      ]
    })
  });

  if (!response.ok) throw new Error(`LLM request failed with status ${response.status}`);
  const data = await response.json();
  const content = data?.choices?.[0]?.message?.content;
  const parsed = typeof content === 'string' ? JSON.parse(content) : content;
  const fallback = parseLocally(transcript, currentEntries);
  if (!parsed?.action) return fallback;

  if (parsed.action === 'query') {
    return { action: 'query', person: parsed.person || null, reply: parsed.reply || fallback.reply };
  }

  if (parsed.action === 'correct' && normalizeEntries(currentEntries).length) {
    const entries = normalizeEntries(currentEntries);
    const targetName = String(parsed.targetPerson || parsed.person || '').toLowerCase();
    const index = targetName ? entries.findIndex((entry) => (entry.person || '').toLowerCase() === targetName) : 0;
    const previous = entries[index >= 0 ? index : 0];
    const amount = Number(parsed.amount) > 0 ? Number(parsed.amount) : previous.amount;
    return {
      action: 'correct',
      targetId: previous.id,
      entry: { ...previous, amount, note: `${previous.note || ''} (corrected)` },
      reply: parsed.reply || `Theek hai, ${previous.person} ka amount ₹${amount} update kar diya.`
    };
  }

  if (parsed.action === 'add' && Number(parsed.amount) > 0) {
    const category = ['income', 'spend', 'udhaar'].includes(parsed.category) ? parsed.category : 'income';
    const person = String(parsed.person || '').trim() || (category === 'udhaar' ? 'Customer' : 'Counter');
    const amount = Number(parsed.amount);
    return {
      action: 'add',
      needsConfirmation: false,
      entry: {
        id: `txn_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        category,
        person,
        amount,
        rawTranscript: transcript,
        note: transcript,
        createdAt: new Date().toISOString()
      },
      reply: parsed.reply || `${person} ka ₹${amount} ${category} entry save ho gaya.`
    };
  }
  return fallback;
}

app.post('/api/parse-voice', async (req, res) => {
  const transcript = typeof req.body?.transcript === 'string' ? req.body.transcript.trim() : '';
  if (!transcript) return res.status(400).json({ error: 'Transcript is required.' });
  const entries = normalizeEntries(req.body.entries);

  if (!LLM_API_KEY) {
    return res.json({ ...parseLocally(transcript, entries), parserMode: 'local-fallback', llmConfigured: false });
  }

  try {
    const result = await parseWithLLM(transcript, entries);
    return res.json({ ...result, parserMode: 'llm', llmConfigured: true });
  } catch (error) {
    console.warn('LLM fallback triggered:', error.message);
    return res.json({ ...parseLocally(transcript, entries), parserMode: 'local-fallback-after-error', llmConfigured: true });
  }
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`BoliKhata running at http://localhost:${PORT} (LLM configured: ${Boolean(LLM_API_KEY)})`);
  });
}

module.exports = { app, parseLocally, extractIndianNumber, extractPersonName };
