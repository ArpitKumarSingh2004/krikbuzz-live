# Krikbuzz Live

## Run (Node 24+)
    npm install
    LLM_KEY=... LLM_MODEL=... ADMIN_EMAIL=you@x.com ADMIN_PASSWORD=... SECRET=long-random npm start
    npm test
Open http://localhost:3000. `LLM_URL` defaults to Groq; any OpenAI-compatible endpoint works. Without a key, commentary, summaries and Q&A use templates and keyword rules, and moderation uses a word list only.
Other settings: `OVERS` (default 5), `TICK_MS` (max 3000), `DB`, `PORT`, `SIM=0`.

## Deploy
Use the Dockerfile on a host that supports WebSockets (Render, Railway, Fly). Run ONE instance and mount a persistent disk for `DB`.

## Design notes
- Predictions use 1-based overs. Only the next unstarted over is open.
- Scoring: exact bucket 10, adjacent bucket 3.
- WebSocket messages: `ball`, `commentary`, `chat`, `leaderboard`, `summary`.

## Walkthrough answers
**How does a reconnecting fan get missed balls?** The client remembers its last `seq` and reconnects with `since`. The server reads and sends the missed balls synchronously before any live ball can be sent, and the client drops duplicates.

**How is the AI stopped from inventing stats?** In Q&A the model only picks an intent; SQL and templates supply every number. Commentary and summaries are rejected if they contain a number absent from the source data, and commentary also if it claims a wicket or boundary that did not happen. These checks reduce, but cannot remove, the chance of a wrong descriptive phrase.

**What breaks first at 100,000 fans?** The single Node process: connection memory and the fan-out loop, then reconnect storms replaying from SQLite, then LLM rate limits. Next steps: one ball producer publishing to Redis, several stateless WebSocket nodes behind a load balancer, Postgres, shared rate limits, and cached replay.

## Not included
Redis scale-out (G1), push notifications, offline PWA, voice.
