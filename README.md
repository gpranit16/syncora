<div align="center">

<h1>Syncora</h1>

<p><strong>Real-time team messaging, WebRTC voice &amp; video meetings, live speech-to-text captions, and AI-automated Kanban — unified in one collaborative workspace.</strong></p>

<p>
  <a href="https://syncora-rho.vercel.app/"><img src="https://img.shields.io/badge/Live_Demo-syncora--rho.vercel.app-10B981?style=flat-square&logo=vercel&logoColor=white" alt="Live Demo" /></a>
  <a href="#benchmarks--verification"><img src="https://img.shields.io/badge/Tests-116%2F116_Passing_(9_Suites)-22C55E?style=flat-square&logo=jest&logoColor=white" alt="Tests Passing" /></a>
  <img src="https://img.shields.io/badge/React-19.2-18181B?style=flat-square&logo=react&logoColor=%2361DAFB" alt="React 19" />
  <img src="https://img.shields.io/badge/TypeScript-6.0-18181B?style=flat-square&logo=typescript&logoColor=%233178C6" alt="TypeScript" />
  <img src="https://img.shields.io/badge/Express-5.2_+_Socket.IO_4.8-18181B?style=flat-square&logo=express&logoColor=white" alt="Express & Socket.IO" />
  <img src="https://img.shields.io/badge/TiDB-Serverless_SQL-18181B?style=flat-square&logo=mysql&logoColor=%234479A1" alt="TiDB SQL" />
</p>

<p>
  <a href="https://syncora-rho.vercel.app/">Live App</a> &nbsp;·&nbsp;
  <a href="#product-tour">Product Tour</a> &nbsp;·&nbsp;
  <a href="#benchmarks--verification">Benchmarks</a> &nbsp;·&nbsp;
  <a href="#architecture">Architecture</a> &nbsp;·&nbsp;
  <a href="#quick-start">Quick Start</a>
</p>

<br />

<img src="assets/screenshots/channel_meetings.png" alt="Syncora Channels, Live Meetings and AI Summaries" width="100%" />

</div>

---

## Why Syncora

Engineering teams split context across separate chat apps, video tools, transcription bots, Kanban boards, and calendars. **Syncora** brings the entire workflow under one roof: discuss in `#channels`, hop on peer-to-peer WebRTC calls with live **Deepgram Nova-3** captions, turn meeting action items or chat messages into tracked Kanban tasks with one click, and keep due dates synced to **Google Calendar**.

<table>
  <tr>
    <td width="50%" valign="top">
      <strong>Messaging &amp; Multi-Tenant Workspaces</strong><br />
      Channels, deterministic 1-on-1 DMs (<code>dm_{min}_{max}</code>), quote-replies, pinned messages, emoji reactions, file uploads, typing indicators, live presence, and <code>Owner / Admin / Member</code> RBAC with channel ban moderation.
    </td>
    <td width="50%" valign="top">
      <strong>WebRTC Calls, Meetings &amp; Live Captions</strong><br />
      1-on-1 voice/video calls and multi-party channel meetings with hardware pre-join checks, seamless camera/screen <code>replaceTrack</code>, host controls, Metered TURN relay fallback, and key-safe server-proxied Deepgram captions.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <strong>Parallel-Raced Multi-LLM Intelligence</strong><br />
      Channel Q&amp;A, structured post-meeting summaries (decisions, blockers, deadlines, action items), and conversational Task AI supporting confirmed <code>create</code>, <code>update</code>, <code>delete</code>, and <code>schedule_meeting</code> actions.
    </td>
    <td width="50%" valign="top">
      <strong>Kanban &amp; Google Calendar Sync</strong><br />
      Three-stage task board (<code>pending</code>, <code>in_progress</code>, <code>completed</code>), message-to-task extraction with provenance, global parallel search, and two-way Google Calendar OAuth2 sync with offline token refresh.
    </td>
  </tr>
</table>

---

## Product Tour

<table>
  <tr>
    <td width="50%" valign="top">
      <img src="assets/screenshots/direct_messages.png" alt="Direct Messages and 1-to-1 WebRTC Calls" width="100%" />
      <p><strong>Direct Messages &amp; 1:1 Calls</strong> — Presence badges, reply threads, reactions, custom ringers, call history cards, and two-sided conversation deletion.</p>
    </td>
    <td width="50%" valign="top">
      <img src="assets/screenshots/tasks_ai.png" alt="Kanban Board and Task AI Assistant" width="100%" />
      <p><strong>Kanban &amp; Natural-Language Task AI</strong> — Create, update, delete, or schedule meetings from plain English with interactive confirmation cards and overdue alerts.</p>
    </td>
  </tr>
</table>

---

## Engineering Highlights

- **98–99% SQL Query Reduction on Real-Time Hot Paths:** Replaced per-recipient N+1 unread loops with batched `GROUP BY` / `IN (...)` queries (`196` → `4` queries at `K = 50` channel members) and message reaction hydration (`200` → `2` queries for `100` messages), while parallelizing `/api/unread` and `/api/search` via `Promise.all`.
- **NAT-Resilient WebRTC Media (`4.40` P2P / `4.29` TURN MOS):** Built `/api/meetings/ice-servers` with 30-minute client caching and preloading across STUN and Metered TURN relays, paired with automatic ICE restarts, `4,000 ms` Socket.IO disconnect grace recovery, and idempotent call-history persistence.
- **Fault-Tolerant Sub-2s LLM Execution:** Engineered `aiProvider` to race top-3 candidate models concurrently via `Promise.any` (`8 s` timeout) across **Groq**, **Gemini**, **OpenRouter** (`openrouter/free` auto-router fallback), and **NVIDIA NIM** — eliminating single-model `404`/`429` failures while stripping leaked `<think>` reasoning tokens and recovering malformed JSON.
- **Zero-Exposure Live Speech Proxy:** Raw browser PCM chunks stream over Socket.IO binary events to a per-socket backend Deepgram (`Nova-3`) WebSocket session so `DEEPGRAM_API_KEY` never leaves the server.
- **Route- & Modal-Level Code Splitting:** Lazy-loaded pages and heavy call/meeting modals in React 19 + Vite 8 (`2,201` modules), keeping the initial production entry bundle at **`117.30 kB` gzip** (`374.33 kB` raw, `0` TypeScript errors).

---

## Benchmarks & Verification

| Area | Metric / Path | Baseline / Target | Measured Result |
| :--- | :--- | :--- | :--- |
| **SQL Fan-Out** | Channel unread broadcast (`K = 50`) | `196` sequential queries | **`4` batched queries (`-98.0%`) · `18.38 ms`** |
| **SQL Hydration** | Reactions on `100` messages | `200` per-message queries | **`2` batched queries (`-99.0%`) · `30.66 ms`** |
| **Parallel Reads** | `/api/unread` &amp; `/api/search` | Sequential awaits | **`15.31 ms` &amp; `15.70 ms`** (`4` queries via `Promise.all`) |
| **Socket Signaling** | WebRTC signal loopback (`n = 20`) | Direct WebSocket relay | **`0.12 ms` p50 · `0.46 ms` p95** |
| **WebRTC (Direct P2P)** | Same-network `host` UDP | Synthetic Chrome stream | **`4.40 / 4.50` MOS · `1.2 ms` RTT · `0.0%` loss · `0` freezes** |
| **WebRTC (Strict NAT)** | Forced `relay` UDP (Metered TURN) | Synthetic Chrome stream | **`4.29 / 4.50` MOS · `375 ms` setup · `0.0%` loss · `0` freezes** |
| **AI Model Racing** | Live OpenRouter completion | `Promise.any` top-3 race | **`1.45 s – 2.09 s`** end-to-end |
| **Test Suite** | `npx jest` (`backend/`) | **9 integration &amp; socket suites** | **`116 / 116` passed (`9.54 s`)** |
| **Frontend Build** | `npm run build` (`frontend/`) | `tsc` + Vite 8 (`2,201` modules) | **`0` errors (`1.02 s`) · `117.30 kB` gzip entry** |

<details>
<summary><strong>Benchmark Methodology</strong></summary>

- **Backend Micro-Benchmarks:** Executed in-process against real controllers (`reactionController.js`, `unreadController.js`, `searchController.js`) and `chatSocket.js` with an injected `5 ms` simulated TiDB RTT per SQL round-trip to isolate query-count amplification.
- **WebRTC Probe:** Run in headless Chrome (`Playwright`) with synthetic media streams (`--use-fake-device-for-media-stream`) across `iceTransportPolicy: "all"` and `"relay"` (Metered TURN), polling `RTCPeerConnection.getStats()` over a 6-second steady window and computing ITU-T G.107 E-model MOS.

</details>

---

## Architecture

```mermaid
flowchart TB
    Client["React 19 + TypeScript SPA (Vite 8 Lazy Chunks)"]

    subgraph Server["Node.js + Express 5 + Socket.IO 4.8"]
        API["REST Gateway & JWT / RBAC Middleware"]
        RT["Real-Time Engine (chatSocket + meetingSocket)"]
        AI["Parallel LLM Racer (aiProvider)"]
        STT["Deepgram Nova-3 Audio Proxy"]
        ICE["Cached STUN/TURN Provider"]
        CAL["Google Calendar OAuth2 Sync"]
    end

    subgraph Cloud["Databases & External APIs"]
        DB["TiDB Serverless MySQL (TLSv1.2)"]
        LLM["Groq · Gemini · OpenRouter · NVIDIA NIM"]
        DG["Deepgram Streaming API"]
        TURN["Metered Global TURN Relays"]
        GCAL["Google Calendar v3"]
    end

    Client <-->|"HTTPS REST + Multer"| API
    Client <-->|"WebSockets: Chat, Presence, Signaling, PCM"| RT
    Client <-.->|"DTLS / SRTP Media"| TURN
    API <-->|"mysql2 Pool"| DB
    RT <-->|"Batched Unread & Call Logs"| DB
    API -->|"Promise.any (Top-3 Batch, 8s Timeout)"| AI --> LLM
    RT -->|"Server-Side Audio Stream"| STT <--> DG
    API -->|"30m Client / 1h Server Cache"| ICE --> TURN
    API -->|"Offline Refresh Tokens"| CAL <--> GCAL
```

<details>
<summary><strong>Natural-Language Task AI Flow (Sequence Diagram)</strong></summary>

```mermaid
sequenceDiagram
    autonumber
    actor User
    participant UI as TaskAIAssistant
    participant API as aiController + aiProvider
    participant Models as Top-3 Model Batch (Promise.any)
    participant Tasks as Task REST Controller

    User->>UI: "Delete the deploy hotfix task and move auth review to in progress"
    UI->>API: POST /api/ai/ask-tasks (question, workspaceId)
    API->>API: Load workspace tasks (max 40) & member roster
    par Parallel Model Race (8000 ms timeout)
        API->>Models: Candidate 1
        API->>Models: Candidate 2
        API->>Models: Candidate 3
    end
    Models-->>API: Fastest valid completion
    API->>API: stripThinking() + balanced-brace JSON + fuzzy title/member match
    API-->>UI: Action preview card (create | update | delete | schedule_meeting)
    User->>UI: Confirm
    UI->>Tasks: DELETE /api/tasks/:taskId or PUT /api/tasks/update/:taskId
```

</details>

### WebRTC &amp; Mesh Topology Architecture

Syncora separates **control signaling** (Socket.IO) from **encrypted media transport** (`DTLS/SRTP` over WebRTC), supporting both 1:1 DM calls and multi-party channel meetings with account-free guest access:

```mermaid
flowchart LR
    subgraph Mesh["Multi-Party Channel Meeting (Full-Mesh WebRTC)"]
        direction TB
        Host["Host Browser (user:id)<br/>Camera / Screen Share (replaceTrack)"]
        Member["Member Browser (user:id)<br/>4s Grace + ICE Restart"]
        Guest["Guest Browser (guest:id)<br/>6h Scoped Guest JWT"]

        Host <-->|"DTLS / SRTP Media"| Member
        Member <-->|"DTLS / SRTP Media"| Guest
        Host <-->|"DTLS / SRTP Media"| Guest
    end

    subgraph Signaling["Control Plane (Node.js + Socket.IO)"]
        SIG["Signaling Engine (meetingSocket + chatSocket)<br/>SDP Offer/Answer, Glare Rollback, ICE Candidates<br/>Host Lock (allow_guests) & Idempotent Call Logs"]
        ICE["Cached /api/meetings/ice-servers<br/>(30m Client / 1h Server Cache)"]
        STT["Deepgram Nova-3 Proxy<br/>(Key-Safe PCM Stream)"]
    end

    subgraph Network["NAT Traversal & External Media"]
        STUN["Public STUN Servers<br/>(Public IP Discovery)"]
        TURN["Metered Global TURN Relays<br/>(Strict NAT Fallback · 4.29 MOS)"]
        DG["Deepgram Streaming API"]
    end

    Host <-->|"WebSockets: SDP / ICE / PCM"| SIG
    Member <-->|"WebSockets: SDP / ICE / PCM"| SIG
    Guest <-->|"Scoped Guest Token + SDP / ICE"| SIG
    Mesh -.->|"P2P IP Discovery"| STUN
    Mesh <-.->|"Symmetric NAT Relay Fallback"| TURN
    SIG --> ICE --> TURN
    SIG --> STT <--> DG
```

- **Why Full-Mesh (`O(N²)`):** Delivers `1.2 ms` P2P RTT (`4.40 / 4.50` MOS) with zero media-server hosting cost for 2–8 participants; natural upgrade path for 50+ streams is swapping in an SFU (LiveKit / mediasoup).
- **Mid-Meeting Guest Lock:** Host can toggle **Allow Guests (No Account)** before or during a meeting—turning it off blocks new unauthenticated guests (`403`) while keeping already-connected guests in the room (including `4,000 ms` reconnect grace windows).

### Database ER Diagram (18 Tables across TiDB / MySQL)

- **Core &amp; Access:** `users`, `workspaces`, `workspace_members`, `workspace_banned_users`, `activity_logs`, `notifications`
- **Messaging:** `channels`, `messages`, `message_reactions`, `direct_messages`, `direct_message_reactions`
- **Tasks:** `tasks` (supports `source_message_id` chat/AI provenance)
- **Meetings &amp; AI:** `meetings` (`allow_guests`), `meeting_participants` (`user_id` / `guest_id` / `guest_name`), `meeting_transcripts`, `meeting_summaries`
- **Calendar Sync:** `user_calendar_integrations`, `calendar_sync_events`

```mermaid
erDiagram
    USERS ||--o{ WORKSPACE_MEMBERS : "joins"
    WORKSPACES ||--o{ WORKSPACE_MEMBERS : "contains"
    WORKSPACES ||--o{ WORKSPACE_BANNED_USERS : "moderates"
    WORKSPACES ||--o{ CHANNELS : "owns"
    WORKSPACES ||--o{ TASKS : "tracks"
    WORKSPACES ||--o{ MEETINGS : "hosts"
    CHANNELS ||--o{ MESSAGES : "stores"
    CHANNELS ||--o{ MEETINGS : "launches"
    MESSAGES ||--o{ MESSAGE_REACTIONS : "receives"
    USERS ||--o{ DIRECT_MESSAGES : "exchanges"
    DIRECT_MESSAGES ||--o{ DIRECT_MESSAGE_REACTIONS : "receives"
    MEETINGS ||--o{ MEETING_PARTICIPANTS : "includes"
    MEETINGS ||--o{ MEETING_TRANSCRIPTS : "records"
    MEETINGS ||--o{ MEETING_SUMMARIES : "generates"
    USERS ||--o{ USER_CALENDAR_INTEGRATIONS : "connects"
    USER_CALENDAR_INTEGRATIONS ||--o{ CALENDAR_SYNC_EVENTS : "syncs"
```

<details>
<summary><strong>REST Endpoints &amp; Socket.IO Events Reference</strong></summary>

**REST API (`backend/server.js`)**
- `/api/auth`: `POST /register`, `POST /login` (BCrypt + JWT)
- `/api/workspaces` &amp; `/api/channels`: Multi-tenant workspace CRUD, RBAC roles, user bans, channel CRUD
- `/api/messages` &amp; `/api/direct-messages`: History, edits, soft-deletes, pins, reactions, full DM conversation wipe
- `/api/tasks`: `GET /workspace/:id`, `POST /create`, `POST /create-from-message`, `PUT /update/:taskId`, `PUT /status/:taskId`, `DELETE /:taskId`
- `/api/ai`: `POST /ask` (Channel Q&amp;A), `POST /ask-tasks` (Task Q&amp;A + CRUD / meeting scheduling)
- `/api/meetings`: `POST /create`, `GET /channel/:channelId/active`, `GET /code/:meetingCode`, `POST /:meetingId/end`, `GET /ice-servers`, plus `/:meetingCode/transcript`, `/:meetingCode/summary`, and `/:meetingCode/action-items/convert-task`
- `/api/integrations/google/calendar`: `GET /auth-url`, `GET /callback`, `GET /status`, `PUT /settings`, `POST /disconnect`
- `/api/unread`, `/api/search`, `/api/files`, `/api/users`, `/api/notifications`

**Socket.IO Events (`chatSocket.js` &amp; `meetingSocket.js`)**
- **Rooms:** `user_{userId}`, `channel_{channelId}`, `dm_{min}_{max}`, `meeting_{meetingCode}`
- **1:1 Call Signaling:** `call_user`, `incoming_call`, `answer_call`, `call_accepted`, `reject_call`, `webrtc_signal`, `end_call`
- **Multi-Party Meetings &amp; Captions:** `join_meeting`, `meeting_offer`, `meeting_answer`, `meeting_ice_candidate`, `toggle_mute`, `toggle_camera`, `start_screen_share`, `stop_screen_share`, `host_mute_participant`, `host_remove_participant`, and Deepgram PCM binary events

</details>

<details>
<summary><strong>Architectural Trade-Offs &amp; Project Structure</strong></summary>

1. **WebRTC Full-Mesh vs. SFU:** Full-mesh (`MeetingContext.tsx`) delivers minimal hop latency and zero media-server hosting overhead for small-to-medium teams (2–6 participants); scaling to large town-halls (`10+` cameras) is the natural point to swap in an SFU (LiveKit / mediasoup).
2. **Parallel LLM Racing vs. Fixed Provider:** Racing top-3 candidates avoids free-tier `429` rate limits and deprecated model `404`s at the cost of extra concurrent provider attempts.
3. **Multer Local Storage vs. Object Storage:** Attachments and avatars write to `backend/uploads/` for zero-config local dev; ephemeral PaaS hosts should back `/uploads` with S3 or R2.
4. **Meeting vs. 1:1 Call Media Constraints:** `MeetingContext` explicitly enforces `echoCancellation`, `noiseSuppression`, `autoGainControl`, and `1280x720 @ 30fps` while muting participant `<video>` tags alongside `<audio>`; bringing those same constraints and `<video muted>` parity to `CallContext` / `ActiveCallModal` is queued next.

```text
syncora/
├── assets/screenshots/          # Product UI screenshots
├── backend/
│   ├── config/db.js             # TiDB / MySQL2 pool + TLSv1.2 verification
│   ├── controllers/             # Auth, Workspaces, Channels, DMs, Tasks, AI, Meetings, Calendar, Search, Unread
│   ├── middleware/              # JWT auth, RBAC role guards, Multer validation
│   ├── routes/                  # Express 5 routers
│   ├── scripts/                 # Migration & table initialization scripts
│   ├── services/                # aiProvider, deepgramService, googleCalendarService, call/meeting history
│   ├── sockets/                 # chatSocket.js & meetingSocket.js
│   ├── tests/                   # 9 Jest suites (116 passing tests)
│   └── server.js                # Express + Socket.IO entrypoint
├── database/                    # schema.sql + SQL migrations
└── frontend/
    └── src/                     # React 19, TypeScript, Vite 8 (api, components, context, hooks, pages)
```

</details>

---

## Quick Start

### 1. Install Dependencies
```bash
git clone https://github.com/gpranit16/syncora.git
cd syncora
cd backend && npm install
cd ../frontend && npm install
```

### 2. Initialize Database & Feature Tables
Requires **Node.js 18+** and **TiDB Serverless** or **MySQL 8.0** (`backend/isrgrootx1.pem` is included for TiDB TLSv1.2):
```bash
mysql -h <DB_HOST> -P <DB_PORT> -u <DB_USER> -p smart_team_collab < database/schema.sql

cd backend
node scripts/migrate_meetings.js
node scripts/initMeetingAITables.js
node scripts/migrate_call_history.js
node scripts/migrate_task_source.js
node scripts/migrate_calendar_tables.js
```

### 3. Configure `backend/.env`
`frontend/vite.config.ts` proxies `/api`, `/uploads`, and `/socket.io` to `http://localhost:8001`.

```env
PORT=8001
CORS_ORIGIN=http://localhost:5173
DB_HOST=localhost
DB_PORT=4000
DB_USER=root
DB_PASSWORD=your_db_password
DB_NAME=smart_team_collab
JWT_SECRET=replace_with_a_strong_secret

# AI Providers (configure at least one: Groq -> Gemini -> OpenRouter -> NVIDIA NIM)
GROQ_API_KEY=
GEMINI_API_KEY=
OPENROUTER_API_KEY=

# Live Transcription & Optional Strict-NAT TURN / Google Calendar OAuth2
DEEPGRAM_API_KEY=
TURN_URLS=turn:global.relay.metered.ca:80,turn:global.relay.metered.ca:443,turns:global.relay.metered.ca:443?transport=tcp
TURN_USERNAME=
TURN_CREDENTIAL=
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=http://localhost:8001/api/v1/integrations/google/calendar/callback
```

### 4. Run Locally & Verify
```bash
# Terminal 1 — Backend (:8001)
cd backend && npm run dev

# Terminal 2 — Frontend (:5173)
cd frontend && npm run dev

# Verification
cd backend && npx jest          # 9 suites, 116 tests
cd ../frontend && npm run build # tsc + Vite production bundle
```

---

<div align="center">
  <sub>Built by <a href="https://github.com/gpranit16">Pranit Gupta</a> · <a href="https://syncora-rho.vercel.app/">Live Deployment</a></sub>
</div>
