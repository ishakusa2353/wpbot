# Ishak Ai

WhatsApp bot — Powered By Ishak Nayeem.

## Railway variables
- `PAIRING_NUMBER` — the bot's WhatsApp number (country code, no +)
- `ROOT_SUPER_OWNER` — your own number (country code, no +)
- `BOT_NAME` — Ishak Ai (optional, already the default)
- `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENWEATHER_API_KEY` — optional API keys
- Add a Volume mounted at `/app/data` so the login survives redeploys.

## Run
`npm install --legacy-peer-deps` then `npm start` (or deploy with the included Dockerfile).
