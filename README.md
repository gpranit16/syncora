<div align="center">

# Syncora — Real-Time Workspace OS, WebRTC Meetings & Multi-Model AI

**Full-stack collaborative engineering workspace unifying low-latency team messaging, P2P/TURN WebRTC calls & meetings, live Deepgram Nova-3 transcription, Google Calendar sync, Kanban task automation, and parallel-raced LLM assistants.**

[![Live Demo](https://img.shields.io/badge/Live_Demo-syncora--rho.vercel.app-10B981?style=for-the-badge&logo=vercel&logoColor=white)](https://syncora-rho.vercel.app/)
[![Backend Tests](https://img.shields.io/badge/Jest_Tests-114_Passed_(9_Suites)-22C55E?style=for-the-badge&logo=jest&logoColor=white)](#testing--verification)
[![React](https://img.shields.io/badge/React-19.2-20232a?style=for-the-badge&logo=react&logoColor=%2361DAFB)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6.0-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Vite](https://img.shields.io/badge/Vite-8.0-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vite.dev/)
[![Express](https://img.shields.io/badge/Express-5.2-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![Socket.IO](https://img.shields.io/badge/Socket.IO-4.8-010101?style=for-the-badge&logo=socketdotio&logoColor=white)](https://socket.io/)
[![TiDB / MySQL](https://img.shields.io/badge/TiDB_Serverless-TLSv1.2_SQL-4479A1?style=for-the-badge&logo=mysql&logoColor=white)](https://www.pingcap.com/tidb-serverless/)

[Live Application](https://syncora-rho.vercel.app/) · [What Is Syncora?](#what-is-syncora) · [Achievements (XYZ)](#key-engineering-achievements) · [Measured Benchmarks](#measured-engineering-metrics) · [System Architecture](#system-architecture) · [Local Setup](#local-development-setup)

</div>

---

## What Is Syncora?

> **For First-Time Visitors (Zero Prior Context Needed):**
> Software teams normally juggle **4–5 separate apps** every day — Slack for chat, Google Meet/Zoom for calls, Otter/Fireflies for transcripts & meeting notes, and Trello/Linear + Google Calendar for task tracking — causing action items and decisions to get lost across tabs.
>
> **Syncora replaces that fragmented stack with one real-time workspace:** team channels & DMs, peer-to-peer WebRTC voice/video meetings, live speech-to-text subtitles, an AI assistant that turns discussions directly into tracked Kanban tasks, and automatic Google Calendar syncing.

### How Everything Connects in 60 Seconds
1. **Chat & Presence:** Create a multi-tenant workspace, organize teams into `#channels`, or jump into `1-on-1 DMs` with live reactions, pinned messages, reply threads, file sharing, and typing indicators.
2. **Meet & Transcribe Live:** Click **Start Meeting** in any channel (or voice/video call any teammate) — audio/video runs over WebRTC (with automatic Metered TURN fallback on restricted networks) while Deepgram Nova-3 streams live captions.
3. **Turn Talk into Tracked Work:** Click **View Summary** after any meeting to generate key decisions, blockers, and action items with **1-click Kanban task conversion** — or ask **Task AI** in plain English (`"Create a high-priority task for API testing due tomorrow"`, `"Delete the hotfix task"`) to manage your board and sync due dates to Google Calendar.

---

## Key Engineering Achievements

Structured in **Google's XYZ Impact Format** (*Accomplished [X], as measured by [Y], by doing [Z]*):

- **Eliminated real-time SQL fan-out bottlenecks (`98.0%` fewer queries)**, as measured by cutting channel unread broadcast load from **`196` sequential queries to `4` batched `GROUP BY`/`IN (...)` queries (`18.38 ms` simulated @ 5 ms TiDB RTT for `K = 50` members)** and reducing 100-message reaction hydration from **`200` → `2` queries (`30.66 ms`)**, by refactoring sequential loops into batched SQL aggregation and `Promise.all` concurrency (`chatSocket.js`, `unreadController.js`, `searchController.js`, `reactionController.js`).
- **Delivered NAT-resilient real-time audio & video calls (`4.40 / 4.50` P2P MOS and `4.29 / 4.50` Forced-TURN MOS)**, as measured by **`0.0%` packet loss**, **`0` video freezes**, **`1.2 ms` P2P RTT**, and **`375 ms` TURN relay setup** in headless Chrome synthetic WebRTC probes, by engineering an env-driven `/api/meetings/ice-servers` endpoint (30-min client cache + preloading), automatic ICE restarts, and a `4,000 ms` disconnect grace timer in `meetingSocket.js`.
- **Achieved fault-tolerant `1.45 s – 2.09 s` LLM response latency across live AI assistants**, as measured by eliminating single-provider `404`/`429` outages while executing structured **create / update / delete / schedule_meeting** task actions, by building a shared parallel model racer (`Promise.any` over top-3 models with `8 s` timeout) across Groq, Gemini, OpenRouter, and NVIDIA NIM (`aiProvider.js`) plus `stripThinking()` sanitization and balanced-brace JSON extraction (`aiController.js`).
- **Enabled live meeting & call subtitles with zero client-side credential exposure**, as measured by streaming multi-participant room captions without shipping `DEEPGRAM_API_KEY` to the browser, by piping raw PCM audio chunks over Socket.IO binary events into a per-socket backend Deepgram (`Nova-3`) WebSocket proxy (`deepgramService.js`).
- **Maintained fast client startup and production regression safety (`114 / 114` passing tests)**, as measured by keeping the initial production entry bundle at **`116.16 kB` gzip (`370.91 kB` raw across `2,201` modules, `2.29 s` Vite 8 build)** with **`0` TypeScript errors** and **9 passing Jest test suites (`12.897 s`)**, by enforcing route/modal `React.lazy` splitting and integration tests covering RBAC, WebRTC call sockets, meeting lifecycles, reactions, and AI parsers.

---

## Product Showcase

### 1. Workspace Channels, Live Audio/Video Meetings & AI Summaries
Real-time multi-channel messaging with inline meeting lifecycle cards, live Deepgram Nova-3 subtitles, screen sharing, and one-click AI meeting summaries (key decisions, blockers, deadlines, and action items convertible into Kanban tasks).

![Channels and AI Meeting Intelligence](assets/screenshots/channel_meetings.png)

### 2. Direct Messages, 1-to-1 WebRTC Calls & Call Telemetry
Deterministic DM rooms (`dm_{min}_{max}`) with live online/last-seen presence, reply threading, emoji reactions, WhatsApp-style voice/video calling with custom ringers, call history cards, and two-sided conversation deletion.

![Direct Messages and Calls](assets/screenshots/direct_messages.png)

### 3. Kanban Board & Natural-Language Task AI Assistant
Three-stage workflow (`pending`, `in_progress`, `completed`) with priorities, overdue highlighting, message-to-task extraction, and a conversational Task AI capable of creating, updating, deleting, and scheduling meetings from natural language with confirmation previews.

![Kanban Board and Task AI Assistant](assets/screenshots/tasks_ai.png)

---

## Measured Engineering Metrics

> All numbers below were measured directly from scripts and test runners in this repository — **synthetic/local benchmark conditions are explicitly noted** so metrics remain transparent and reproducible.

### A. Backend Query, Concurrency & Signaling Benchmarks
*Methodology: Executed in-process against real controllers and `chatSocket.js` with an injected `5 ms` simulated TiDB network RTT per SQL query to isolate round-trip and N+1 amplification (`benchmark_syncora.js`).*

| Benchmark Path | Baseline / Legacy | Current Implementation | Measured Time |
| :--- | :--- | :--- | :--- |
| **Channel Broadcast Unread Fan-Out (`K = 50` members)** | `196` sequential per-user queries | **`4` batched `GROUP BY` / `IN` queries (`-98.0%`)** | **`18.38 ms`** |
| **Message Reaction Hydration (`100` messages)** | `200` per-message queries | **`2` batched SQL queries (`-99.0%`)** | **`30.66 ms`** |
| **Unread Counts (`GET /api/unread`)** | `4` sequential awaits (`~20 ms+`) | **`4` concurrent queries via `Promise.all`** | **`15.31 ms`** |
| **Global Search (`GET /api/search?q=...`, `LIMIT 25` x 4)** | `4` sequential table scans | **`4` concurrent queries via `Promise.all`** | **`15.70 ms`** |
| **Socket.IO WebRTC Signal Loopback (`n = 20` events)** | — | Local Socket.IO v4 WebSocket relay | **`0.12 ms` p50 / `0.46 ms` p95** |

### B. WebRTC Audio, Video & NAT Traversal Quality
*Methodology: Measured via headless Chrome (`Playwright`) peer-to-peer WebRTC sessions using synthetic media streams across two network topologies (`measure_call_quality.py`), collecting `RTCPeerConnection.getStats()` over a 6-second steady window and computing ITU-T G.107 E-model MOS.*

| Network Topology | ICE Route | Setup Time | Avg RTT | Audio Jitter | Packet Loss (A/V) | Bitrate (A / V) | Video FPS & Freezes | Estimated MOS |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Same Network (Default `all`)** | `host` UDP ↔ `host` UDP | `2561 ms` | `1.2 ms` | `1 ms` | **`0.0%` / `0.0%`** | `24.8` / `172.9 kbps` | `20.0 fps` · `0 freezes` | **`4.40 / 4.50`** |
| **Strict NAT Forced Relay (`relay`)** | `relay` UDP ↔ Metered TURN | **`375 ms`** | `242.2 ms` | `20 ms` | **`0.0%` / `0.0%`** | `24.6` / `203.8 kbps` | `19.2 fps` · `0 freezes` | **`4.29 / 4.50`** |

### C. Test Suite & Production Build Verification

| Check | Command | Scope | Result |
| :--- | :--- | :--- | :--- |
| **Backend Automated Test Suite** | `npx jest` (`backend/`) | **9 suites**: RBAC, reactions (REST + Socket), user profile, call history, call signaling sockets, meetings, meeting AI, task AI | **`114 / 114` passed (`12.897 s`)** |
| **Frontend TypeCheck & Bundle** | `npm run build` (`frontend/`) | TypeScript (`tsc`) + Vite 8 production bundle (`2,201` modules) | **`0` errors (`2.29 s`)** · `116.16 kB` gzip entry |

---

## System Architecture

```mermaid
flowchart TB
    Client["React 19 + TypeScript SPA (Vite 8 Lazy Chunks)"]

    subgraph Backend["Node.js + Express 5 + Socket.IO 4.8 Server"]
        API["REST API Gateway & JWT / RBAC Middleware"]
        Sockets["Real-Time Engine (chatSocket + meetingSocket)"]
        AI["AI Engine (aiProvider Parallel Model Racer)"]
        Speech["Deepgram Nova-3 Binary Audio Proxy"]
        ICE["ICE / Metered TURN Config Endpoint"]
        Cal["Google Calendar OAuth2 & Event Sync"]
    end

    subgraph External["Managed Cloud & External Services"]
        TiDB["TiDB Serverless MySQL (TLSv1.2 + isrgrootx1.pem)"]
        LLM["Groq / Gemini / OpenRouter / NVIDIA NIM"]
        DG["Deepgram Streaming WebSocket API"]
        TURN["Metered Global STUN/TURN Relays"]
        GCal["Google Calendar API v3"]
    end

    Client <-->|"HTTPS REST + Multer Uploads"| API
    Client <-->|"WebSockets: Chat, Presence, Signaling, PCM Audio"| Sockets
    Client <-.->|"DTLS / SRTP P2P Media or Relay"| TURN
    API <-->|"mysql2 Connection Pool"| TiDB
    Sockets <-->|"Batched Unread & Call History Writes"| TiDB
    API -->|"Promise.any Race (top-3 models, 8s timeout)"| AI --> LLM
    Sockets -->|"Audio Stream Proxy (Key Hidden Server-Side)"| Speech <--> DG
    API -->|"30-min Cached ICE List"| ICE --> TURN
    API -->|"OAuth2 Offline Refresh Tokens"| Cal <--> GCal
```

### Key Real-Time Flows

#### 1. Multi-Provider AI Racing & Natural-Language Task Automation
```mermaid
sequenceDiagram
    autonumber
    actor User
    participant UI as TaskAIAssistant / Channel AI
    participant API as aiController + aiProvider
    participant Models as Top-3 Model Batch (Promise.any)
    participant Tasks as Task REST Controller

    User->>UI: "Delete the deploy hotfix task and move auth review to in progress"
    UI->>API: POST /api/ai/ask-tasks (question + workspaceId)
    API->>API: Fetch workspace tasks (max 40) & member roster
    par Parallel Model Race (8000 ms AbortController)
        API->>Models: Model 1 (e.g. Groq / Gemini / inclusionai/ling-3.2-flash:free)
        API->>Models: Model 2 (e.g. baidu/ernie-5.5-flash-preview:free)
        API->>Models: Model 3 (e.g. openrouter/free auto-router)
    end
    Models-->>API: Fastest valid completion wins
    API->>API: stripThinking() + extractJsonObjects() + fuzzy title/member resolution
    API-->>UI: Structured reply + action preview card (create | update | delete | schedule_meeting)
    User->>UI: Click Confirm Action
    UI->>Tasks: Execute DELETE /api/tasks/:taskId or PUT /api/tasks/update/:taskId
```

#### 2. Resilient WebRTC Call & Channel Meeting Lifecycle
- **Dynamic ICE & TURN Relay:** On auth/pre-join, `rtcConfig.ts` preloads `/api/meetings/ice-servers` (Google STUN + Twilio STUN + env-configured `TURN_URLS` or dynamically fetched Metered TURN credentials cached for 1 hour on server / 30 min on client).
- **Graceful Disconnect Recovery:** In `meetingSocket.js`, abrupt socket drops start a **`4,000 ms` grace-period timer** (`pendingMeetingDisconnectTimers`) before tearing down peer state — preventing brief Wi-Fi/mobile handoffs or page refreshes from ejecting participants.
- **Socket.IO Production Tuning:** Configured with `pingTimeout: 60000`, `pingInterval: 25000`, and `connectTimeout: 45000` to tolerate reverse-proxy idle timeouts and mobile backgrounding.
- **Zero-Renegotiation Screen Share:** Swaps the outgoing `RTCRtpSender` video track via `replaceTrack()` cleanly back and forth between camera (`1280x720 @ 30fps`) and `getDisplayMedia()`.

---

## Feature Breakdown

| Domain | Implemented Capabilities |
| :--- | :--- |
| **Team Channels & DMs** | Multi-tenant workspaces (`Owner`, `Admin`, `Member`), deterministic DM rooms, quote-replies with scroll-to-highlight, message pinning, soft-deletes, in-place edits, emoji reactions, file attachments (`Multer`), two-sided DM wipe, typing indicators, real-time unread badges. |
| **WebRTC Voice & Video** | 1-on-1 DM voice/video calls with incoming ring modals & timers; multi-participant channel meetings (`/meet/:meetingCode`) with PreJoin hardware preview, host mute/unmute/kick/stop-screenshare moderation, active speaker grid, and auto ICE restarts. |
| **Deepgram Live Captions** | Server-side WebSocket proxy (`deepgramService.js`) streaming client microphone chunks to Deepgram Nova-3 for real-time interim & final transcripts saved to `meeting_transcripts`. |
| **AI Intelligence Suite** | **Channel AI** (Q&A with 30-message context), **Meeting AI** (executive summary, decisions, blockers, deadlines, action items → 1-click task creation), and **Task AI** (conversational queries + confirmed `create` / `update` / `delete` / `schedule_meeting` actions). |
| **Kanban & Search** | Drag/status transitions (`pending`, `in_progress`, `completed`), priority levels (`low`, `medium`, `high`), due-date warnings, message-to-task extraction, and parallelized global search across users, messages, tasks, and channels. |
| **Google Calendar Sync** | Per-user OAuth2 offline token flow (`googleapis`), automatic event syncing on scheduled tasks/meetings, toggleable sync settings, and disconnect revocation. |
| **RBAC & Moderation** | Workspace role promotion/demotion, channel creation guards, and workspace/channel user banning with `workspace_banned_users` enforcement. |

---

## Database Schema (18 Tables)

Across `database/schema.sql` (12 core tables) and automated migration scripts (`backend/scripts/`, 6 additional tables):

- **Core & Auth:** `users`, `workspaces`, `workspace_members`, `workspace_banned_users`, `activity_logs`, `notifications`
- **Messaging & Reactions:** `channels`, `messages`, `message_reactions`, `direct_messages`, `direct_message_reactions`
- **Tasks:** `tasks` (supports `source_message_id` provenance from chat/AI extraction)
- **Meetings & Live AI:** `meetings`, `meeting_participants`, `meeting_transcripts`, `meeting_summaries`
- **Google Calendar Integration:** `user_calendar_integrations`, `calendar_sync_events`

```mermaid
erDiagram
    USERS ||--o{ WORKSPACE_MEMBERS : "joins"
    WORKSPACES ||--o{ WORKSPACE_MEMBERS : "has"
    WORKSPACES ||--o{ WORKSPACE_BANNED_USERS : "restricts"
    WORKSPACES ||--o{ CHANNELS : "owns"
    WORKSPACES ||--o{ TASKS : "tracks"
    WORKSPACES ||--o{ MEETINGS : "hosts"
    CHANNELS ||--o{ MESSAGES : "stores"
    CHANNELS ||--o{ MEETINGS : "launches"
    MESSAGES ||--o{ MESSAGE_REACTIONS : "has"
    USERS ||--o{ DIRECT_MESSAGES : "exchanges"
    DIRECT_MESSAGES ||--o{ DIRECT_MESSAGE_REACTIONS : "has"
    MEETINGS ||--o{ MEETING_PARTICIPANTS : "includes"
    MEETINGS ||--o{ MEETING_TRANSCRIPTS : "records"
    MEETINGS ||--o{ MEETING_SUMMARIES : "generates"
    USERS ||--o{ USER_CALENDAR_INTEGRATIONS : "connects"
    USER_CALENDAR_INTEGRATIONS ||--o{ CALENDAR_SYNC_EVENTS : "syncs"
```

---

## Verified API & Socket Surface

<details>
<summary><strong>REST Endpoints (Mounted in <code>backend/server.js</code>)</strong></summary>

| Prefix | Key Endpoints | Purpose |
| :--- | :--- | :--- |
| `/api/auth` | `POST /register`, `POST /login` | BCrypt password hashing + JWT bearer auth |
| `/api/workspaces` | `GET /my-workspaces`, workspace CRUD, role & ban management | Multi-tenant isolation & RBAC |
| `/api/channels` | `GET /workspace/:id`, channel CRUD | Channel management & membership guards |
| `/api/messages` | `GET /channel/:id`, send/edit/delete/pin/react | Channel messaging & pinned items |
| `/api/direct-messages` | `GET /chat/:id`, `DELETE /conversation/:id`, reactions | 1-on-1 chat, call log cards, full wipe |
| `/api/tasks` | `GET /workspace/:id`, `POST /create`, `POST /create-from-message`, `PUT /update/:taskId`, `PUT /status/:taskId`, `DELETE /:taskId` | Kanban CRUD & message-to-task conversion |
| `/api/ai` | `POST /ask`, `POST /ask-tasks` | Channel Q&A & NL Task CRUD / scheduling |
| `/api/meetings` | `POST /create`, `GET /channel/:channelId/active`, `GET /code/:meetingCode`, `POST /:meetingId/end`, `GET /ice-servers` | Meeting lifecycle & STUN/TURN ICE config |
| `/api/meetings` *(AI)* | `POST /:meetingCode/transcript`, `POST /:meetingCode/summary`, `GET /:meetingCode/summary`, `POST /:meetingCode/action-items/convert-task` | Transcript storage, LLM summaries, action-item tasks |
| `/api/integrations/google/calendar` | `GET /auth-url`, `GET /callback`, `GET /status`, `PUT /settings`, `POST /disconnect` | Google Calendar OAuth2 sync |
| `/api/unread`, `/api/search`, `/api/files`, `/api/users`, `/api/notifications` | `GET /api/unread`, `GET /api/search?q=...`, file uploads | Parallel unread counts, global search, avatars/uploads |

</details>

<details>
<summary><strong>Real-Time Socket.IO Events (<code>chatSocket.js</code> & <code>meetingSocket.js</code>)</strong></summary>

- **Rooms:** `user_{userId}` (presence, unread deltas, task alerts, DM call rings), `channel_{channelId}` (messages, reactions, pins, meeting state), `dm_{min}_{max}` (1-on-1 DMs), `meeting_{meetingCode}` (mesh peer signaling & live transcripts).
- **1-on-1 Call Signaling:** `call_user`, `incoming_call`, `answer_call`, `call_accepted`, `reject_call`, `webrtc_signal` (SDP offer/answer + ICE candidates), `end_call`.
- **Multi-Party Meetings:** `join_meeting`, `meeting_offer`, `meeting_answer`, `meeting_ice_candidate`, `toggle_mute`, `toggle_camera`, `start_screen_share`, `stop_screen_share`, host moderation events (`host_mute_participant`, `host_remove_participant`), and Deepgram binary audio streaming events.

</details>

---

## Architectural Decisions & Trade-Offs

Engineering transparency matters more than hiding compromises:

1. **WebRTC Full-Mesh vs. SFU (Media Server):**
   - *Choice:* Pure peer-to-peer WebRTC mesh (`MeetingContext.tsx`) backed by Metered TURN relays.
   - *Why & Trade-Off:* Zero media-server hosting cost and sub-2 ms local / direct P2P latency for small engineering teams (2–6 participants). Beyond ~8 simultaneous video streams, client upload bandwidth scales as `O(N - 1)`; migrating to an SFU (LiveKit / mediasoup) is the clear next step for large town-halls.
2. **Parallel Model Racing (`Promise.any`) vs. Single Fixed Model:**
   - *Choice:* Race top-3 candidate models concurrently across Groq / Gemini / OpenRouter / NVIDIA NIM (`aiProvider.js`).
   - *Why & Trade-Off:* Free-tier providers frequently rate-limit (`429`) or deprecate slugs (`404`). Parallel racing trades modest redundant request attempts for resilient `~1.5 s–2 s` median responses without single-provider outages breaking the UX.
3. **Multer Local Disk Storage vs. Object Storage (S3/R2):**
   - *Choice:* Files and avatars upload via Multer to `backend/uploads/` served at `/uploads`.
   - *Why & Trade-Off:* Fast local iteration and zero storage dependencies; on ephemeral PaaS containers (e.g., Render free tier restarts), persistent uploads should be moved to S3 or Cloudflare R2.
4. **Explicit Media Constraints Across Meetings vs. DM Calls:**
   - `MeetingContext` enforces `{ echoCancellation: true, noiseSuppression: true, autoGainControl: true }` and `1280x720 @ 30fps`, whereas 1-on-1 `CallContext` currently relies on browser-default `{ audio: true, video }` constraints and unmuted `<video>` alongside `<audio>` in `ActiveCallModal.tsx` (flagged as an immediate follow-up cleanup).

---

## Project Structure

```text
syncora/
├── assets/screenshots/          # Product UI screenshots rendered in this README
├── backend/
│   ├── config/db.js             # TiDB / MySQL2 connection pool + TLSv1.2 verification
│   ├── controllers/             # Auth, Workspace, Channel, DM, Task, AI, Meeting, Calendar, Unread, Search
│   ├── middleware/              # JWT auth, RBAC role guards, Multer upload validation
│   ├── routes/                  # Express 5 REST routers
│   ├── scripts/                 # Schema migration & table initialization scripts
│   ├── services/                # aiProvider (LLM racer), deepgramService, googleCalendarService, call/meeting history
│   ├── sockets/                 # chatSocket.js (chat + 1:1 calls) & meetingSocket.js (multi-party meetings)
│   ├── tests/                   # 9 Jest integration & socket test suites (114 tests)
│   └── server.js                # Express + Socket.IO entrypoint
├── database/
│   ├── schema.sql               # Core 12-table relational schema
│   └── migrations/              # Incremental SQL migrations
└── frontend/
    ├── src/api/                 # Typed Axios API clients
    ├── src/components/          # ChatView, DmView, TaskBoard, TaskAIAssistant, Meetings, Calls, Modals
    ├── src/context/             # Auth, Workspace, Unread, Call, Meeting providers
    ├── src/hooks/               # useDeepgramTranscription, useSocket
    ├── src/pages/               # Lazy-loaded Login, Register, Dashboard, MeetingPage
    └── vite.config.ts           # Dev server (:5173) with proxy to backend (:8001)
```

---

## Local Development Setup

### Prerequisites
- **Node.js** `v18+` (tested on `v20+`) and **npm**
- **TiDB Serverless** or **MySQL 8.0** (TiDB CA certificate `backend/isrgrootx1.pem` is included in the repo)

### 1. Clone & Install Dependencies
```bash
git clone https://github.com/gpranit16/syncora.git
cd syncora

cd backend && npm install
cd ../frontend && npm install
```

### 2. Initialize Database Schema & Feature Tables
Create the database (`smart_team_collab`) and apply the base schema plus meeting/AI/calendar migrations:
```bash
mysql -h <DB_HOST> -P <DB_PORT> -u <DB_USER> -p smart_team_collab < database/schema.sql

cd backend
node scripts/migrate_meetings.js
node scripts/initMeetingAITables.js
node scripts/migrate_call_history.js
node scripts/migrate_task_source.js
node scripts/migrate_calendar_tables.js
```

### 3. Configure Environment Variables (`backend/.env`)
> Note: `frontend/vite.config.ts` proxies `/api`, `/uploads`, and `/socket.io` to **`http://localhost:8001`**, so keep `PORT=8001` in local development.

```env
# Server & Database
PORT=8001
CORS_ORIGIN=http://localhost:5173
DB_HOST=localhost
DB_PORT=4000
DB_USER=root
DB_PASSWORD=your_db_password
DB_NAME=smart_team_collab
JWT_SECRET=replace_with_a_strong_secret

# AI Providers (Configure at least one; priority order: Groq -> Gemini -> OpenRouter -> NVIDIA NIM)
GROQ_API_KEY=
GEMINI_API_KEY=
OPENROUTER_API_KEY=

# Live Speech-to-Text (Meeting & Call Subtitles)
DEEPGRAM_API_KEY=

# WebRTC TURN Relay (Optional for localhost P2P; required for strict NATs)
TURN_URLS=turn:global.relay.metered.ca:80,turn:global.relay.metered.ca:443,turns:global.relay.metered.ca:443?transport=tcp
TURN_USERNAME=
TURN_CREDENTIAL=

# Google Calendar OAuth2 (Optional)
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_REDIRECT_URI=http://localhost:8001/api/v1/integrations/google/calendar/callback
```

### 4. Run Backend & Frontend
```bash
# Terminal 1 — Backend (http://localhost:8001)
cd backend
npm run dev

# Terminal 2 — Frontend (http://localhost:5173)
cd frontend
npm run dev
```

---

## Testing & Verification

```bash
# Run all 9 backend Jest test suites (114 tests)
cd backend
npx jest

# Type-check and build production frontend bundle
cd ../frontend
npm run build
```

---

<div align="center">
  Built by <strong>Pranit Gupta</strong> · <a href="https://syncora-rho.vercel.app/">Live Deployment</a> · <a href="https://github.com/gpranit16/syncora">GitHub Repository</a>
</div>
