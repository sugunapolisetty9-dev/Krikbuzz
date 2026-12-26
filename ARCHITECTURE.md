# Krikbuzz Live — System Architecture

## 1. High-Level System Diagram

```mermaid
flowchart LR
    Client["Web Client (React 18 + Vite)<br/>Mobile-first UI, WS ?since=&lt;seq&gt;, REST"]
    LB["Nginx / Reverse Proxy<br/>/api/* &amp; /ws Upgrade"]

    subgraph Cluster["Stateless API &amp; Real-Time Hub Cluster"]
        API1["API + WS Instance 1 (Express + ws)<br/>Leader Ball Simulator &amp; Async AI Worker"]
        API2["API + WS Instance 2 (Express + ws)<br/>Standby Simulator &amp; Shared REST/WS"]
    end

    Redis["Redis 7<br/>Pub/Sub (krikbuzz:match:*)<br/>Leader Lock (krikbuzz:sim:demo)<br/>Rate Limit ZSET (chat:matchId:userId)"]
    Mongo["MongoDB<br/>users, matches, balls,<br/>predictions, chat_messages"]
    AI["AI Layer<br/>Gemini / Groq / OpenRouter / OpenAI<br/>+ Deterministic Grounded Engine"]

    Client -- "HTTPS + WSS" --> LB
    LB --> API1
    LB --> API2
    API1 -- "Publish / Subscribe" --> Redis
    API2 -- "Subscribe / Publish" --> Redis
    API1 -- "Atomic seq &amp; Persistence" --> Mongo
    API2 -- "Queries &amp; Catch-up Replay" --> Mongo
    API1 -. "Non-blocking Commentary, Summary &amp; Ask" .-> AI
    API2 -. "Moderation &amp; Ask" .-> AI
```

### Gap-Free WebSocket Catch-Up Flow (`M3`)

To guarantee that a fan reconnecting after a temporary network drop receives every missed ball (`seq > since`) in strict order before any live ball—with zero gaps or duplicates during the MongoDB query window—[hub.js](server/src/ws/hub.js) runs a three-phase handshake:

```mermaid
sequenceDiagram
    participant Fan as Fan WebSocket Client
    participant Hub as WS Hub (/ws?matchId=demo&since=10)
    participant DB as MongoDB (balls)
    participant Bus as Redis / In-Memory PubSub

    Fan->>Hub: Connect (?matchId=demo&since=10)
    Hub->>Hub: Set liveReady=false, lastSentSeq=10
    Hub->>DB: Query balls {matchId, seq > 10} sorted by seq ASC
    par Live ball #14 arrives mid-query
        Bus-->>Hub: ball seq=14
        Hub->>Hub: Buffer in pendingBalls[] (since liveReady=false)
    and Replay missed history
        DB-->>Hub: balls seq=11, 12, 13
        Hub-->>Fan: Send ball #11, #12, #13 (lastSentSeq=13)
    end
    Hub->>Hub: Sort pendingBalls[], emit seq > 13 (#14), set liveReady=true
    Hub-->>Fan: Send ball #14 (lastSentSeq=14)
    Bus-->>Hub: ball #15
    Hub-->>Fan: Stream live ball #15 immediately
```

---

## 2. Data Model

### Entity Relationships

```mermaid
erDiagram
    USERS ||--o{ PREDICTIONS : places
    USERS ||--o{ CHAT_MESSAGES : sends
    MATCHES ||--o{ BALLS : records
    MATCHES ||--o{ PREDICTIONS : tracks
    MATCHES ||--o{ CHAT_MESSAGES : hosts

    USERS {
        ObjectId _id PK
        string email UK
        string name
        string passwordHash
        string role
        date createdAt
    }

    MATCHES {
        string _id PK
        int cycle
        string status
        int currentInnings
        int lastSeq
        int oversPerInnings
        int target
        string result
        array inningsData
        date updatedAt
    }

    BALLS {
        ObjectId _id PK
        string matchId
        int cycle
        int seq
        int innings
        int over
        int ballInOver
        string displayOver
        int runs
        int runsOffBat
        int extraRuns
        string extraType
        boolean isLegal
        boolean isWicket
        object scoreSnapshot
        string commentary
        string commentarySource
        date timestamp
    }

    PREDICTIONS {
        ObjectId _id PK
        string matchId
        int cycle
        string userId
        string userName
        int innings
        int over
        string bucket
        string status
        int actualRuns
        string actualBucket
        int pointsAwarded
        date createdAt
    }

    CHAT_MESSAGES {
        ObjectId _id PK
        string matchId
        string userId
        string userName
        string role
        string text
        date createdAt
    }
```

### MongoDB Collections & Indexes ([db.js](server/src/db.js))

| Collection | Purpose | Key Fields | Indexes |
|---|---|---|---|
| `users` | Authentication & RBAC (`fan`, `admin`) | `_id`, `email`, `name`, `passwordHash`, `role`, `createdAt` | `{ email: 1 }` (**unique**) |
| `matches` | Canonical live scoreboard & per-innings state (`_id: "demo"`) | `_id`, `cycle`, `status` (`live` \| `innings_break` \| `completed`), `currentInnings`, `lastSeq`, `oversPerInnings`, `target`, `result`, `inningsData[]` (batters, bowlers, extras, fallOfWickets, AI `summary`) | Primary `_id` index (atomic `$inc: { lastSeq: 1 }`) |
| `balls` | Immutable delivery ledger for catch-up replay & analytics | `matchId`, `cycle`, `seq`, `innings`, `over`, `ballInOver`, `displayOver`, `batsman`, `bowler`, `runs`, `runsOffBat`, `extraRuns`, `extraType`, `isLegal`, `isFour`, `isSix`, `isWicket`, `wicketType`, `scoreSnapshot`, `commentary`, `commentarySource`, `timestamp` | `{ matchId: 1, seq: 1 }` (**unique**)<br>`{ matchId: 1, cycle: 1, innings: 1, over: 1 }` |
| `predictions` | Over run-bucket picks (`0-5`, `6-10`, `11+`) & leaderboard scoring (`10` / `3` / `0`) | `matchId`, `cycle`, `userId`, `userName`, `innings`, `over`, `bucket`, `status` (`pending` \| `scored`), `actualRuns`, `actualBucket`, `pointsAwarded`, `scoredAt` | `{ matchId: 1, cycle: 1, userId: 1, innings: 1, over: 1 }` (**unique**)<br>`{ matchId: 1, status: 1, innings: 1, over: 1 }` |
| `chat_messages` | Persisted match fan chat history | `matchId`, `userId`, `userName`, `role`, `text`, `createdAt` | `{ matchId: 1, createdAt: -1 }` |

### Ephemeral Redis Keyspace ([pubsub.js](server/src/services/pubsub.js), [rateLimiter.js](server/src/services/rateLimiter.js), [simulator.js](server/src/services/simulator.js))

- **`krikbuzz:match:<matchId>`** (Pub/Sub channel): Fan-out bus carrying `ball`, `commentary`, `chat`, `over_completed`, `innings_summary`, and `match_state` JSON frames across all API instances.
- **`krikbuzz:sim:demo`** (`SET ... PX 4500 NX`): Distributed leader lock ensuring only one instance runs the automatic demo ball simulator at a time.
- **`chat:<matchId>:<userId>`** (Redis `ZSET` sorted by epoch ms): Distributed 10-second sliding-window rate limiter enforcing max 5 chat messages per 10 seconds across instances.

---

## 3. Architectural Trade-Offs

| Decision | Choice Made | Alternative Considered | Trade-Off & Rationale |
|---|---|---|---|
| **WebSocket Transport** | Native `ws` + lightweight JSON framing at `/ws` | Socket.IO | **Pros:** Zero protocol overhead, direct compatibility with the required `/ws?matchId=<id>&since=<seq>` contract, easy load testing and Nginx proxying.<br>**Cons:** Custom heartbeat (`25s` ping/pong) and client exponential reconnect loop had to be written explicitly in [hub.js](server/src/ws/hub.js) and [App.jsx](client/src/App.jsx). |
| **Reconnect Catch-Up** | Client tracks `lastSeq` (`?since=<seq>`); server buffers live Pub/Sub events while replaying missed MongoDB `balls` | Pure Pub/Sub (missed balls lost) or HTTP polling | **Pros:** Zero missed or duplicated deliveries even if a live ball lands mid-reconnect.<br>**Cons:** Slightly more state per connecting socket (`pendingBalls[]` until `liveReady=true`), and assumes `balls` fit cleanly in memory for a match replay. |
| **Data Storage Split** | Snapshot match state on `matches` + append-only `balls` log in MongoDB | Recomputing full match state from `balls` on every request, or normalized SQL tables | **Pros:** Sub-millisecond scoreboard reads and atomic `$inc: { lastSeq: 1 }` sequencing; rich nested `inningsData` fits document storage naturally.<br>**Cons:** Match state mutations must be serialized per match (`enqueueForMatch` in [matchService.js](server/src/services/matchService.js)), and multi-cycle demo replays rely on `cycle` partitioning to separate innings stats while keeping `seq` monotonic. |
| **Pub/Sub Scaling** | Dual-mode `PubSubHub` (Redis `ioredis` when `REDIS_URL` is set, in-memory fallback otherwise) | Mandatory Redis everywhere | **Pros:** Zero-friction single-node local startup while supporting true multi-instance WebSocket fan-out (`api-1` ↔ `api-2`) and shared rate limiting when `REDIS_URL` is enabled.<br>**Cons:** Multi-instance horizontal scaling requires `REDIS_URL` to be configured; otherwise instances stay isolated in memory mode. |
| **AI Execution & Grounding** | Asynchronous `setImmediate` workers for commentary/summaries + multi-provider LLM with deterministic grounded fallback | Synchronous inline LLM calls on ball delivery, or LLM-only Q&A | **Pros:** Live ball fan-out is never blocked by LLM latency (<10ms publish path), system still runs 100% accurately without external API keys, and unstored questions (weather, toss, speeds) are explicitly refused without hallucination.<br>**Cons:** Ball cards briefly show `"Generating live AI commentary..."` until the follow-up `commentary` event arrives; deterministic Q&A pattern coverage handles known stats categories when no LLM key is set. |
| **Chat Moderation & Rate Limit Order** | Peek rate limit → run AI/leetspeak moderation (`422`) → consume rate limit (`429`) | Incrementing rate-limit counter before moderation | **Pros:** Blocked abusive messages (`422`) do not consume a fan's legitimate 5-msg/10s quota while still preventing flooding.<br>**Cons:** A burst of abusive messages can still trigger moderation checks until blocked, though the sliding-window peek already caps total throughput. |
| **Deployment Topology** | Stateful Node.js backend + static React/Vite frontend (Docker Compose or Render + Vercel) | All-in-one serverless functions (e.g., Vercel Functions only) | **Pros:** Persistent `ws` connections and the continuous `demo` simulator loop run reliably without serverless execution timeouts.<br>**Cons:** Cross-origin deployments (Vercel frontend + Render backend) require explicit CORS headers and `VITE_API_BASE` / `VITE_WS_BASE` configuration. |
