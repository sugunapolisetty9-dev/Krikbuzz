# Krikbuzz Live — Real-Time Cricket Match Centre

**Krikbuzz Live** is a full-stack, mobile-first real-time cricket match centre featuring sub-second WebSocket ball delivery fan-out, gap-free sequence catch-up on reconnect, over-by-over run-bucket predictions with a live leaderboard, rate-limited & AI-moderated fan chat, strictly data-grounded "Ask the Match" Q&A, non-blocking one-line AI ball commentary, and 3-highlight AI innings summaries—with horizontal WebSocket scaling across multiple Node instances via Redis Pub/Sub.

---

## Architecture Highlights

- **Frontend (`client/`)**: React 18 + Vite mobile-first SPA with sticky live scoreboard (`aria-live`), ball-by-ball feed, full batting/bowling scorecard, predictions & live leaderboard, moderated fan chat, grounded "Ask Match" analyst, and admin simulator controls.
- **API & WebSocket Hub (`server/`)**: Express + native `ws` server at `/ws?matchId=<id>&since=<seq>` backed by MongoDB for persistent storage (`users`, `matches`, `balls`, `predictions`, `chat_messages`).
- **Always-Live Ball Simulator**: Drives match `demo` continuously (`<= 3s` per delivery, looping cleanly across innings and cycles while maintaining strictly monotonically increasing `seq`).
- **Multi-Instance Scaling (`G1`)**: Redis Pub/Sub (`ioredis`) broadcasts live balls, commentary, chat messages, and innings summaries across instances (`api-1`, `api-2`), paired with a distributed Redis simulator leader lock and sliding-window rate limiter. Falls back seamlessly to an in-process pub/sub hub when `REDIS_URL` is omitted.
- **Grounded AI Layer (`M5`, `M6`, `G2`)**: Supports Gemini, Groq, OpenRouter, or OpenAI-compatible models via `.env`, plus a deterministic data-grounded engine fallback so commentary, moderation, innings summaries, and Q&A work reliably with or without external API keys.

---

## Required API & WebSocket Contract

| Endpoint / Channel | Auth | Behavior |
|---|---|---|
| `GET /api/health` | Public | Returns `{ "status": "ok", ... }` |
| `POST /api/auth/signup` | Public | `{ email, password, name }` → `{ token, user }` (enforces `role: "fan"`) |
| `POST /api/auth/login` | Public | `{ email, password }` → `{ token, user }` |
| `GET /api/matches` | Public | Lists matches including always-live `"demo"` |
| `GET /api/matches/:id/balls?since=<seq>` | Public | Returns `{ "balls": [...] }` for all deliveries with `seq > since` |
| `WS /ws?matchId=<id>&since=<seq>` | Public | Replays missed `seq > since` balls in order before streaming live `type: "ball"` messages |
| `POST /api/matches/:id/predictions` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`), locked once over starts, 1 per fan/over |
| `GET /api/matches/:id/leaderboard` | Public | Live ranked fan leaderboard (`10` pts exact, `3` pts adjacent bucket) |
| `POST /api/matches/:id/chat` | Bearer | `{ text }` — 5 msgs / 10s rate limit (`429`), AI moderation blocks abuse (`422`) |
| `POST /api/matches/:id/ask` | Public/Opt | `{ question }` → `{ "answer": "..." }` grounded strictly in stored match data |
| `POST /api/matches/:id/simulate` | Admin | Simulates delivery / over / cycle reset (`403` for non-admin users) |

---

## Quick Start (Local)

### Prerequisites
- Node.js 20+ (tested on Node 24.20)
- MongoDB 7+ (`MONGO_URI=mongodb://127.0.0.1:27017/krikbuzz`)
- Optional: Redis 7+ (`REDIS_URL=redis://127.0.0.1:6379`) for multi-instance pub/sub
- Optional: LLM API key (`GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, or `OPENAI_API_KEY`)

### 1. Configure & Install
```bash
cp .env.example .env
npm run install:all
```

### 2. Build Frontend & Run Server
```bash
npm run build:client
npm run seed
npm start
```
Open `http://localhost:4000` (or run `npm run dev:server` + `npm run dev:client` on `http://localhost:5173` during development).

### 3. Docker Compose (Full 2-Instance Cluster + MongoDB + Redis + Nginx)
```bash
docker compose up --build
```
Access the load-balanced app at `http://localhost:8080`.

### 4. Run Automated Verification Suite
```bash
npm test
```
Runs API contract tests (`tests/api.test.js`), WebSocket catch-up & simulator tests (`tests/realtime.test.js`), and 2-instance Redis Pub/Sub cluster tests (`tests/cluster.test.js`).

### Default Seeded Admin Credentials
- **Email**: `admin@krikbuzz.live` (override via `ADMIN_EMAIL`)
- **Password**: `Admin@123` (override via `ADMIN_PASSWORD`)
