process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret";
process.env.NODE_ENV = "test";

const http = require("http");
const { Server } = require("socket.io");
const { io: Client } = require("socket.io-client");
const jwt = require("jsonwebtoken");

// Mock DB
let mockMeetings = [];
let mockParticipants = [];
let mockWorkspaces = [
  { workspace_id: 1, name: "Workspace 1" }
];
let mockWorkspaceMembers = [
  { workspace_id: 1, user_id: 1, role: "admin" },
  { workspace_id: 1, user_id: 2, role: "member" },
];
let mockUsers = [
  { user_id: 1, name: "Alice", email: "alice@example.com" },
  { user_id: 2, name: "Bob", email: "bob@example.com" },
];

const mockQuery = jest.fn().mockImplementation((sql, params) => {
  const sqlStr = typeof sql === "string" ? sql : "";

  if (sqlStr.includes("FROM workspace_members WHERE workspace_id = ? AND user_id = ?")) {
    const [wId, uId] = params;
    const found = mockWorkspaceMembers.filter(m => m.workspace_id === Number(wId) && m.user_id === Number(uId));
    return Promise.resolve([found, []]);
  }

  if (sqlStr.includes("INSERT INTO meetings")) {
    const [meeting_code, workspace_id, channel_id, host_id, title, mode, _start, _end, allow_guests] = params;
    const newId = mockMeetings.length + 1;
    const meeting = {
      meeting_id: newId,
      workspace_id: workspace_id ? Number(workspace_id) : null,
      channel_id: channel_id ? Number(channel_id) : null,
      host_id: Number(host_id),
      host_user_id: Number(host_id),
      title: title || "Syncora Meeting",
      mode: mode || "video",
      meeting_type: mode || "video",
      allow_guests: allow_guests === undefined ? 1 : Number(allow_guests),
      meeting_code,
      status: "active",
      created_at: new Date(),
      ended_at: null,
    };
    mockMeetings.push(meeting);
    return Promise.resolve([{ insertId: newId }, []]);
  }

  if (sqlStr.includes("UPDATE meetings SET allow_guests = ? WHERE meeting_id = ?")) {
    const [allowGuestsVal, meetingId] = params;
    const m = mockMeetings.find((item) => item.meeting_id === Number(meetingId));
    if (m) {
      m.allow_guests = Number(allowGuestsVal);
    }
    return Promise.resolve([{ affectedRows: m ? 1 : 0 }, []]);
  }

  if (sqlStr.includes("SELECT * FROM meeting_participants WHERE meeting_id = ? AND guest_id = ?")) {
    const [meetingId, guestId] = params;
    const found = mockParticipants.filter(
      (p) => p.meeting_id === Number(meetingId) && p.guest_id === guestId
    );
    return Promise.resolve([found, []]);
  }

  if (sqlStr.includes("INSERT INTO meeting_participants")) {
    if (sqlStr.includes("guest_id")) {
      const [meeting_id, guest_id, guest_name, is_muted, is_camera_off] = params;
      const newId = mockParticipants.length + 1;
      const participant = {
        participant_id: newId,
        meeting_id: Number(meeting_id),
        user_id: null,
        guest_id,
        guest_name,
        role: "participant",
        status: "connected",
        is_muted: is_muted ? 1 : 0,
        is_camera_off: is_camera_off ? 1 : 0,
        joined_at: new Date(),
        left_at: null,
      };
      mockParticipants.push(participant);
      return Promise.resolve([{ insertId: newId }, []]);
    }
    const [meeting_id, user_id, role, is_muted, is_camera_off] = params;
    const newId = mockParticipants.length + 1;
    const participant = {
      participant_id: newId,
      meeting_id: Number(meeting_id),
      user_id: Number(user_id),
      role,
      status: "active",
      is_muted: is_muted ? 1 : 0,
      is_camera_off: is_camera_off ? 1 : 0,
      joined_at: new Date(),
      left_at: null,
    };
    mockParticipants.push(participant);
    return Promise.resolve([{ insertId: newId }, []]);
  }

  if (sqlStr.includes("SELECT meeting_id, meeting_code, channel_id, host_id, status FROM meetings WHERE meeting_code = ?")) {
    const code = params[0];
    const found = mockMeetings.filter((m) => m.meeting_code === code);
    return Promise.resolve([found, []]);
  }

  if (sqlStr.includes("SELECT * FROM meetings WHERE meeting_code = ?")) {
    const code = params[0];
    const found = mockMeetings.filter(m => m.meeting_code === code);
    return Promise.resolve([found, []]);
  }

  if (sqlStr.includes("SELECT") && sqlStr.includes("FROM meetings m") && sqlStr.includes("WHERE m.meeting_code = ?")) {
    const code = params[0];
    const found = mockMeetings
      .filter(m => m.meeting_code === code)
      .map(m => {
        const host = mockUsers.find(u => u.user_id === m.host_user_id) || {};
        return {
          ...m,
          host_name: host.name || "Host",
          host_email: host.email || "host@example.com",
          host_avatar: null,
          channel_name: m.channel_id ? "general" : null,
          workspace_name: "Workspace 1",
        };
      });
    return Promise.resolve([found, []]);
  }

  if (sqlStr.includes("SELECT") && sqlStr.includes("FROM meeting_participants mp") && sqlStr.includes("WHERE mp.meeting_id = ?")) {
    const meetingId = params[0];
    const found = mockParticipants
      .filter(p => p.meeting_id === Number(meetingId))
      .map(p => {
        const user = mockUsers.find(u => u.user_id === p.user_id) || {};
        return {
          ...p,
          user_name: user.name || "User",
          user_avatar: null,
          email: user.email || "user@example.com",
        };
      });
    return Promise.resolve([found, []]);
  }

  if (sqlStr.includes("UPDATE meetings SET status = 'ended'")) {
    const code = params[0];
    const m = mockMeetings.find(item => item.meeting_code === code);
    if (m) {
      m.status = "ended";
      m.ended_at = new Date();
    }
    return Promise.resolve([{ affectedRows: 1 }, []]);
  }

  if (sqlStr.includes("UPDATE meeting_participants SET status = 'left'")) {
    const meetingId = params[0];
    mockParticipants.forEach(p => {
      if (p.meeting_id === Number(meetingId) && !p.left_at) {
        p.status = "left";
        p.left_at = new Date();
      }
    });
    return Promise.resolve([{ affectedRows: 1 }, []]);
  }

  if (sqlStr.includes("FROM channels c") && sqlStr.includes("workspace_members wm")) {
    const uId = params[0];
    const cId = params[1];
    // channel 1 belongs to workspace 1, Alice(1) and Bob(2) are members. User 99 is not.
    if (Number(cId) === 1 && (Number(uId) === 1 || Number(uId) === 2)) {
      return Promise.resolve([[{ channel_id: 1, workspace_id: 1 }], []]);
    }
    return Promise.resolve([[], []]);
  }

  if (sqlStr.includes("SELECT * FROM meetings WHERE channel_id = ? AND status = 'active'")) {
    const [cId] = params;
    const found = mockMeetings.filter(m => m.channel_id === Number(cId) && m.status === 'active');
    return Promise.resolve([found, []]);
  }

  if (sqlStr.includes("FROM meetings m") && sqlStr.includes("WHERE m.channel_id = ? AND m.status = 'active'")) {
    const [cId] = params;
    const found = mockMeetings
      .filter(m => m.channel_id === Number(cId) && m.status === 'active')
      .map(m => {
        const host = mockUsers.find(u => u.user_id === m.host_user_id) || {};
        return {
          ...m,
          host_name: host.name || "Host",
          host_email: host.email || "host@example.com",
          host_avatar: null,
          channel_name: "general",
          workspace_name: "Workspace 1",
        };
      });
    return Promise.resolve([found, []]);
  }

  return Promise.resolve([[], []]);
});

const mockDb = {
  promise: () => ({
    query: mockQuery,
  }),
};

jest.mock("../config/db", () => mockDb);

const express = require("express");
const meetingRoutes = require("../routes/meetingRoutes");
const { meetingSocket } = require("../sockets/meetingSocket");

describe("Meeting API and Sockets", () => {
  let app;
  let server;
  let io;
  let port;
  let aliceToken;
  let bobToken;

  beforeAll((done) => {
    aliceToken = jwt.sign({ user_id: 1, email: "alice@example.com" }, process.env.JWT_SECRET);
    bobToken = jwt.sign({ user_id: 2, email: "bob@example.com" }, process.env.JWT_SECRET);

    app = express();
    app.use(express.json());
    app.use("/api/meetings", meetingRoutes);

    server = http.createServer(app);
    io = new Server(server);
    app.set("io", io);

    const onlineUsers = new Map();
    io.on("connection", (socket) => {
      meetingSocket(io, socket, onlineUsers);
      socket.on("user_online", (userId) => onlineUsers.set(socket.id, userId));
    });

    server.listen(() => {
      port = server.address().port;
      done();
    });
  });

  afterAll((done) => {
    io.close();
    server.close(done);
  });

  beforeEach(() => {
    mockMeetings = [];
    mockParticipants = [];
    jest.clearAllMocks();
  });

  test("POST /api/meetings - Creates meeting successfully with valid code", async () => {
    const request = require("supertest");
    const res = await request(app)
      .post("/api/meetings")
      .set("Authorization", `Bearer ${aliceToken}`)
      .send({
        title: "Sprint Review",
        meeting_type: "video",
        workspace_id: 1,
      });

    expect(res.status).toBe(201);
    expect(res.body.success).toBe(true);
    expect(res.body.data.meeting_code).toMatch(/^[a-z0-9]{3}-[a-z0-9]{3}-[a-z0-9]{3}$/);
    expect(res.body.data.title).toBe("Sprint Review");
    expect(res.body.data.host_user_id).toBe(1);
    expect(res.body.data.meeting_type).toBe("video");
  });

  test("GET /api/meetings/code/:meetingCode - Retrieves meeting details", async () => {
    const request = require("supertest");
    // First create
    const createRes = await request(app)
      .post("/api/meetings")
      .set("Authorization", `Bearer ${aliceToken}`)
      .send({
        title: "Daily Standup",
        meeting_type: "voice",
        workspace_id: 1,
      });

    const code = createRes.body.data.meeting_code;

    const getRes = await request(app)
      .get(`/api/meetings/code/${code}`)
      .set("Authorization", `Bearer ${bobToken}`);

    expect(getRes.status).toBe(200);
    expect(getRes.body.success).toBe(true);
    expect(getRes.body.data.meeting_code).toBe(code);
    expect(getRes.body.data.meeting_type).toBe("voice");
  });

  test("GET /api/meetings/channel/:channelId/active - Retrieves active meeting in channel", async () => {
    const request = require("supertest");
    // Create an active meeting in channel 1
    const createRes = await request(app)
      .post("/api/meetings")
      .set("Authorization", `Bearer ${aliceToken}`)
      .send({
        title: "Channel Sprint Sync",
        meeting_type: "video",
        workspace_id: 1,
        channel_id: 1,
      });

    expect(createRes.status).toBe(201);
    const createdCode = createRes.body.data.meeting_code;

    // Bob queries channel 1 active meeting
    const res = await request(app)
      .get("/api/meetings/channel/1/active")
      .set("Authorization", `Bearer ${bobToken}`);

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.data).not.toBeNull();
    expect(res.body.data.meeting_code).toBe(createdCode);
    expect(res.body.data.title).toBe("Channel Sprint Sync");
  });

  test("GET /api/meetings/channel/:channelId/active - Returns 403 for unauthorized channel access", async () => {
    const request = require("supertest");
    const intruderToken = jwt.sign({ user_id: 99, email: "intruder@example.com" }, process.env.JWT_SECRET);

    const res = await request(app)
      .get("/api/meetings/channel/1/active")
      .set("Authorization", `Bearer ${intruderToken}`);

    expect(res.status).toBe(403);
    expect(res.body.success).toBe(false);
  });

  test("Duplicate active meeting prevention in the same channel", async () => {
    const request = require("supertest");
    // Alice creates meeting in channel 1
    const res1 = await request(app)
      .post("/api/meetings")
      .set("Authorization", `Bearer ${aliceToken}`)
      .send({
        title: "First Meeting",
        meeting_type: "video",
        workspace_id: 1,
        channel_id: 1,
      });
    expect(res1.status).toBe(201);
    const firstCode = res1.body.data.meeting_code;

    // Alice or Bob attempts to create another meeting in channel 1
    const res2 = await request(app)
      .post("/api/meetings")
      .set("Authorization", `Bearer ${bobToken}`)
      .send({
        title: "Second Meeting Attempt",
        meeting_type: "voice",
        workspace_id: 1,
        channel_id: 1,
      });

    expect(res2.status).toBe(200);
    expect(res2.body.success).toBe(true);
    // Returns existing meeting
    expect(res2.body.data.meeting_code).toBe(firstCode);
    expect(mockMeetings.filter(m => m.channel_id === 1 && m.status === "active").length).toBe(1);
  });

  test("Socket WebRTC Signaling and Participant Flow", (done) => {
    // Create meeting in mock
    mockMeetings.push({
      meeting_id: 10,
      workspace_id: 1,
      channel_id: null,
      host_user_id: 1,
      title: "Team Sync",
      meeting_type: "video",
      meeting_code: "abc-def-ghi",
      status: "active",
      created_at: new Date(),
      ended_at: null,
    });

    const clientAlice = Client(`http://localhost:${port}`);
    const clientBob = Client(`http://localhost:${port}`);

    clientAlice.on("connect", () => {
      clientAlice.emit("user_online", 1);
      clientAlice.emit("meeting_join", {
        meeting_code: "abc-def-ghi",
        user_id: 1,
        user_name: "Alice",
      });
    });

    clientAlice.on("meeting_joined_success", (data) => {
      expect(data.meeting.meeting_code).toBe("abc-def-ghi");
      expect(data.meeting.role).toBe("host");

      // Bob connects and joins
      clientBob.emit("user_online", 2);
      clientBob.emit("meeting_join", {
        meeting_code: "abc-def-ghi",
        user_id: 2,
        user_name: "Bob",
      });
    });

    clientAlice.on("meeting_user_joined", (userJoined) => {
      expect(userJoined.user_id).toBe(2);
      expect(userJoined.user_name).toBe("Bob");

      // Alice sends signaling offer to Bob
      clientAlice.emit("meeting_signal", {
        meeting_code: "abc-def-ghi",
        target_socket_id: userJoined.socket_id,
        signal: { type: "offer", sdp: "mock-sdp-offer" },
      });
    });

    clientBob.on("meeting_signal", (signalData) => {
      expect(signalData.signal.type).toBe("offer");
      expect(signalData.signal.sdp).toBe("mock-sdp-offer");
      expect(signalData.sender_user_id).toBe(1);

      // Cleanup
      clientAlice.disconnect();
      clientBob.disconnect();
      done();
    });
  });

  test("Socket Screen Share and In-Meeting Chat Flow", (done) => {
    mockMeetings.push({
      meeting_id: 101,
      workspace_id: 1,
      host_user_id: 1,
      title: "Screen Share & Chat Test",
      meeting_type: "video",
      meeting_code: "xyz-123-789",
      status: "active",
      created_at: new Date(),
      ended_at: null,
    });

    const clientAlice = Client(`http://localhost:${port}`);
    const clientBob = Client(`http://localhost:${port}`);

    clientAlice.on("connect", () => {
      clientAlice.emit("user_online", 1);
      clientAlice.emit("meeting_join", {
        meeting_code: "xyz-123-789",
        user_id: 1,
        user_name: "Alice",
      });
    });

    clientAlice.on("meeting_joined_success", () => {
      clientBob.emit("user_online", 2);
      clientBob.emit("meeting_join", {
        meeting_code: "xyz-123-789",
        user_id: 2,
        user_name: "Bob",
      });
    });

    clientBob.on("meeting_joined_success", (data) => {
      expect(data.meeting.meeting_code).toBe("xyz-123-789");
      expect(data.chat_history).toEqual([]);

      // Bob starts screen sharing
      clientBob.emit("meeting_screen_share_status", {
        meeting_code: "xyz-123-789",
        is_sharing: true,
      });
    });

    clientAlice.on("meeting_screen_share_status", (shareStatus) => {
      if (shareStatus.is_sharing) {
        expect(shareStatus.user_id).toBe(2);
        expect(shareStatus.user_name).toBe("Bob");

        // Alice (Host) tests in-meeting chat
        clientAlice.emit("meeting_send_message", {
          meeting_code: "xyz-123-789",
          message: "Hello team! Can you see Bob's screen?",
        });
      }
    });

    clientBob.on("meeting_new_message", (msg) => {
      expect(msg.sender_id).toBe(1);
      expect(msg.sender_name).toBe("Alice");
      expect(msg.is_host).toBe(true);
      expect(msg.text).toBe("Hello team! Can you see Bob's screen?");

      // Alice (Host) stops Bob's screen share
      clientAlice.emit("meeting_stop_screen_share", {
        meeting_code: "xyz-123-789",
        target_socket_id: clientBob.id,
      });
    });

    clientBob.on("meeting_force_stop_screen_share", (stopData) => {
      expect(stopData.by_user_id).toBe(1);

      clientAlice.disconnect();
      clientBob.disconnect();
      done();
    });
  });

  test("Public Guest Flow: default allow_guests=true, guest token + ICE access, and host lock keeps existing guests while blocking new ones", async () => {
    const request = require("supertest");
    const createRes = await request(app)
      .post("/api/meetings")
      .set("Authorization", `Bearer ${aliceToken}`)
      .send({
        title: "Open Guest Sync",
        meeting_type: "video",
        workspace_id: 1,
      });

    expect(createRes.status).toBe(201);
    expect(createRes.body.data.allow_guests).toBe(true);
    const code = createRes.body.data.meeting_code;

    // 1. Public lookup works without login and leaks no workspace_name/host_email
    const pubRes = await request(app).get(`/api/meetings/public/${code}`);
    expect(pubRes.status).toBe(200);
    expect(pubRes.body.meeting.title).toBe("Open Guest Sync");
    expect(pubRes.body.meeting.allow_guests).toBe(true);
    expect(pubRes.body.meeting.workspace_name).toBeUndefined();
    expect(pubRes.body.meeting.host_email).toBeUndefined();

    // 2. Guest requests token with display name and fetches ICE servers
    const tokenRes = await request(app)
      .post(`/api/meetings/public/${code}/guest-token`)
      .send({ name: "Rahul Guest" });
    expect(tokenRes.status).toBe(200);
    expect(tokenRes.body.guest_token).toBeTruthy();
    expect(tokenRes.body.guest.name).toBe("Rahul Guest");

    const iceRes = await request(app)
      .get("/api/meetings/ice-servers")
      .set("x-guest-meeting-token", tokenRes.body.guest_token);
    expect(iceRes.status).toBe(200);
    expect(Array.isArray(iceRes.body.iceServers)).toBe(true);

    // 3. Non-host cannot toggle guest access
    const bobLockRes = await request(app)
      .patch(`/api/meetings/${code}/guest-access`)
      .set("Authorization", `Bearer ${bobToken}`)
      .send({ allow_guests: false });
    expect(bobLockRes.status).toBe(403);

    // 4. Host locks guest access -> new public lookup & guest-token are blocked (403 requires_auth)
    const hostLockRes = await request(app)
      .patch(`/api/meetings/${code}/guest-access`)
      .set("Authorization", `Bearer ${aliceToken}`)
      .send({ allow_guests: false });
    expect(hostLockRes.status).toBe(200);
    expect(hostLockRes.body.allow_guests).toBe(false);

    const blockedPubRes = await request(app).get(`/api/meetings/public/${code}`);
    expect(blockedPubRes.status).toBe(403);
    expect(blockedPubRes.body.requires_auth).toBe(true);

    const blockedTokenRes = await request(app)
      .post(`/api/meetings/public/${code}/guest-token`)
      .send({ name: "Late Guest" });
    expect(blockedTokenRes.status).toBe(403);
    expect(blockedTokenRes.body.requires_auth).toBe(true);
  });

  test("Socket Guest Join, Mid-Meeting Host Lock Preserves Joined Guest & Blocks New Guest", (done) => {
    mockMeetings.push({
      meeting_id: 202,
      workspace_id: 1,
      host_id: 1,
      host_user_id: 1,
      title: "Guest Socket Test",
      mode: "video",
      meeting_type: "video",
      allow_guests: 1,
      meeting_code: "gst-111-222",
      status: "active",
      created_at: new Date(),
      ended_at: null,
    });

    const guest1Token = jwt.sign(
      { is_guest: true, guest_id: "guest_a1", name: "Guest One", meeting_code: "gst-111-222", meeting_id: 202 },
      process.env.JWT_SECRET
    );
    const guest2Token = jwt.sign(
      { is_guest: true, guest_id: "guest_b2", name: "Guest Two", meeting_code: "gst-111-222", meeting_id: 202 },
      process.env.JWT_SECRET
    );

    const clientHost = Client(`http://localhost:${port}`);
    const clientGuest1 = Client(`http://localhost:${port}`);
    const clientGuest2 = Client(`http://localhost:${port}`);

    let guest1Removed = false;
    clientGuest1.on("meeting_removed", () => {
      guest1Removed = true;
    });

    clientHost.on("connect", () => {
      clientHost.emit("user_online", 1);
      clientHost.emit("meeting_join", {
        meeting_code: "gst-111-222",
        user_id: 1,
        user_name: "Alice",
      });
    });

    clientHost.on("meeting_joined_success", () => {
      clientGuest1.emit("meeting_join", {
        meeting_code: "gst-111-222",
        guest_token: guest1Token,
        user_name: "Guest One",
      });
    });

    clientGuest1.on("meeting_joined_success", (data) => {
      expect(data.allow_guests).toBe(true);
      expect(data.meeting.role).toBe("participant");
      expect(data.existing_participants.length).toBe(1);

      // Host locks guest access mid-meeting
      clientHost.emit("meeting_toggle_guest_access", {
        meeting_code: "gst-111-222",
        allow_guests: false,
      });
    });

    clientGuest1.on("meeting_guest_access_updated", (updateData) => {
      expect(updateData.allow_guests).toBe(false);
      // Already-joined guest was NOT kicked
      expect(guest1Removed).toBe(false);

      // New guest trying to join while locked should receive meeting_error
      clientGuest2.emit("meeting_join", {
        meeting_code: "gst-111-222",
        guest_token: guest2Token,
        user_name: "Guest Two",
      });
    });

    clientGuest2.on("meeting_error", (err) => {
      expect(err.message).toMatch(/Guest access has been turned off/i);
      clientHost.disconnect();
      clientGuest1.disconnect();
      clientGuest2.disconnect();
      done();
    });
  });
});

