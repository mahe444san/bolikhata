# BoliKhata - Voice Ledger for Bharat

BoliKhata is a voice-first ledger prototype for small shops and informal workers. It can log income, spending, and udhaar, correct recent entries, and query balances.

## Run locally

```bash
npm install
npm start
```

Open `http://localhost:3000`.

## Run with Docker

```bash
docker compose up --build
```

The app works without an API key using a local parser. Copy `.env.example` to `.env` to configure an OpenAI-compatible LLM endpoint.

## Tests

```bash
npm test
```
