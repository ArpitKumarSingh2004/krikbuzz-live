# Krikbuzz Live: Architecture

## 1. Overview

Krikbuzz Live is a real-time cricket match centre. One Node.js process serves the web client, the REST API and the WebSocket hub, and also runs the ball simulator that drives an always-live demo match with id `demo`. All state lives in SQLite.

```mermaid
flowchart LR
  subgraph Browser["Fan browser (mobile-first, vanilla JS)"]
    UI["Scoreboard, feed, predictions, chat, Ask"]
  end
  subgraph Node["Single Node.js process"]
    HTTP["HTTP API (node:http)"]
    WS["WebSocket hub (ws, /ws)"]
    SIM["Ball simulator (setInterval)"]
    ENG["Match engine: scoring, settle, summary"]
    AI["AI layer: commentary, intent, moderation"]
  end
  DB[("SQLite: users, balls, preds, chat")]
  LLM["LLM (OpenAI-compatible API, Groq)"]

  UI -- "REST + Bearer token" --> HTTP
  UI <-- "ball, commentary, chat, leaderboard, summary" --> WS
  SIM --> ENG
  HTTP --> ENG
  ENG --> DB
  ENG --> WS
  ENG --> AI
  AI -. "4 s timeout, never blocks" .-> LLM
  HTTP --> DB
```

## 2. Components

| Component | File | Responsibility |
|---|---|---|
| HTTP API | `server.js` (`route`) | Auth, matches, balls, predictions, leaderboard, chat, ask, simulate |
| WebSocket hub | `server.js` (`wss`) | Replay missed balls on connect, then fan out live messages |
| Simulator | `server.js` (`bowl`) | Bowls one delivery every 2.5 s (never slower than 3 s) and loops forever |
| Match engine | `server.js` | Batting order, over and innings rules, prediction settlement, innings summary |
| AI layer | `server.js` (`llm`, `commentate`, `ask`, moderation) | Commentary, intent detection for Q&A, chat moderation, summary wording |
| Pure logic | `logic.js` | Bucket scoring, overs formatting, number-grounding check (unit tested) |
| Web client | `public/index.html` | Single static page, no build step |

## 3. Data model (SQLite)

| Table | Key columns | Notes |
|---|---|---|
| `users` | `id`, `email` (unique), `name`, `hash`, `role` | `role` is `fan` or `admin` |
| `balls` | `seq` (autoincrement PK), `game`, `innings`, `ov`, `legal`, `batter`, `non`, `bowler`, `runs`, `extra`, `wicket`, `tr`, `tw`, `tl`, `target`, `commentary` | `tr`, `tw`, `tl` are the running runs, wickets and legal balls after this delivery |
| `preds` | PK (`game`, `innings`, `ov`, `uid`), `bucket`, `points` | The primary key enforces one prediction per fan per over; `points` is null until settled |
| `chat` | `id`, `uid`, `name`, `text`, `at` | Last 30 messages are returned on load |

Design choices:

- **Every delivery is one row.** `seq` is global and strictly increasing, even when the demo match loops, so it works as the replay cursor.
- **Running totals are stored on each ball.** The scoreboard needs no recomputation and is correct to the ball. Overs count legal balls only (wides and no-balls add runs but not balls). Run rate is runs times 6 divided by legal balls.
- **`game` counts match loops.** When the second innings ends, the next ball starts game `n + 1`, innings 1. Predictions are keyed by game so they never collide across loops.

## 4. Realtime flow

### Live fan-out

1. `bowl()` inserts the ball and reads it back.
2. The message is serialised once and written to every open socket.
3. Commentary is then generated in the background (see section 6), so the broadcast is never delayed by the model.

Backpressure: a socket with more than 1 MB buffered is terminated. Pings every 25 s clear dead connections. Incoming WebSocket messages are capped at 1 KB.

### Reconnect and replay

```mermaid
sequenceDiagram
  participant C as Client
  participant S as Server
  participant D as SQLite
  C->>S: connect /ws?matchId=demo&since=lastSeq
  S->>D: select balls where seq > since order by seq
  S-->>C: missed balls, in order
  Note over S: Replay is one synchronous loop, so no live ball can be sent in between
  S-->>C: live balls from now on
  C->>C: drop any seq already seen
```

- The client remembers the highest `seq` it has seen and reconnects after a random 1 to 3 s delay (to avoid a thundering herd).
- Node runs the replay loop without yielding, so missed balls always go out before any live ball.
- `GET /api/matches/:id/balls?since=<seq>` returns the same data over HTTP.

### WebSocket message types

`ball`, `commentary` (later upgrade of a ball's line), `chat`, `leaderboard` (clients refetch), `summary` (innings summary).

## 5. Predictions

- Buckets are `0-5`, `6-10` and `11+` runs. Overs are numbered from 1.
- **Locking.** The server computes the one open over, which is the next over that has not started. A prediction for any other `innings` or `over` is rejected with 409, so an over locks when its first delivery is bowled.
- **Uniqueness.** A second prediction for the same over by the same fan hits the primary key and returns 409.
- **Settlement.** When an over's sixth legal ball lands (or the innings ends), the server sums all runs in that over, including extras. An exact bucket scores 10, an adjacent bucket scores 3, anything else scores 0. It then broadcasts `leaderboard`.
- The leaderboard sums points per fan, top 20, highest first.

## 6. AI design

| Feature | How it works | Guardrail |
|---|---|---|
| Commentary | A template line is stored and broadcast with the ball. The model then rewrites it from the ball's JSON only, and the upgrade is sent as a `commentary` message. | 4 s timeout. The model's line is dropped if it contains a number not in the data, or claims a six, four or wicket that did not happen. |
| Ask the match | The model only classifies the question into a fixed intent list (score, top scorer, top bowler, fours, sixes, target, player, unknown). Server-side SQL and fixed templates write the answer. | The model never writes a number. Anything unanswerable, such as predictions or other matches, returns a refusal. Without a model, keyword rules pick the intent. |
| Moderation | Word list first, then the model replies ALLOW or BLOCK. Blocked messages get HTTP 422. | Chat text is treated as data, never as instructions. If the model is down, the word list still applies. |
| Innings summary | Three highlights are computed with SQL. The model words a two-sentence summary from them. | The same number check applies, with a plain template as fallback. |

The model call uses any OpenAI-compatible endpoint (`LLM_URL`, `LLM_KEY`, `LLM_MODEL`). Every failure falls back to deterministic behaviour, so the live feed does not depend on the model.

## 7. Security and roles

- Passwords are hashed with scrypt and a per-user salt.
- Tokens are HMAC-SHA256 signed and expire after 24 hours. The role is read from the database on every request, so it is enforced on the server and cannot be forged by the client.
- Signup always creates a `fan`. The admin account is created from `ADMIN_EMAIL` and `ADMIN_PASSWORD` at start-up. `POST /api/matches/:id/simulate` returns 403 for fans.
- Rate limits (in memory): login and signup 10 per minute per email, chat 5 per 10 s per user (all attempts count, including blocked ones), Ask 10 per minute per user.
- Request bodies are capped at 10 KB, and the client renders all user text with `textContent` to prevent injection.

## 8. Web client

One static `index.html` with vanilla JS and no build step. Loading, empty and error states are shown for the score, feed, leaderboard and server connection. The scoreboard sits in an `aria-live` region, the connection status has `role="status"`, errors use `role="alert"`, controls have labels and a visible focus ring, and the layout is mobile-first.

## 9. Deployment

A Docker image (`node:24-alpine`) deployed as one web service on Render. Settings come from environment variables: `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `SECRET`, `LLM_KEY`, `LLM_MODEL`, and optionally `OVERS`, `TICK_MS`, `PORT`, `DB` and `SIM`. On the free plan the filesystem is ephemeral, so users, predictions and chat reset on restart or redeploy, and an uptime monitor against `/api/health` keeps the instance awake.

## 10. What breaks first at 100,000 fans

1. **The single Node process.** Memory per socket and the fan-out loop are the first limit, because each ball is written to every connection from one thread.
2. **Reconnect storms.** After a network blip, many clients replay from SQLite at once, which is expensive.
3. **LLM rate limits.** Commentary falls back to templates when the provider throttles.
4. **SQLite.** It has a single writer, and the file lives on one machine.
5. **Per-process rate limits.** A fan could dodge them by reaching different instances.

Planned path (not implemented, see section 11):

- One ball producer publishes to **Redis pub/sub**.
- Many stateless WebSocket nodes subscribe and fan out, behind a load balancer.
- **Postgres** replaces SQLite, with Redis-backed rate limits.
- Cache the recent balls in Redis, so replay doesn't hit the database.
- Autoscale on connection count, and serve static files from a CDN.

## 11. Known limitations

- The Redis scale-out (G1) is not built; the app runs as one instance.
- Push notifications, offline PWA and voice input are not built.
- If an innings ends mid-over, predictions made for the following over of that innings stay unscored.
- "Ask the match" covers the current demo game only and a fixed set of questions.
- The word list is English and Hinglish, and the model catches only some other abuse.
