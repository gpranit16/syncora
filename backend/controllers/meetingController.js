const crypto = require("crypto");
const jwt = require("jsonwebtoken");
const db = require("../config/db");
const { activeMeetingRooms, saveRoomTranscript } = require("../sockets/meetingSocket");
const { prewarmMeetingSummary } = require("./meetingAIController");
const { recordMeetingEndHistory } = require("../services/meetingHistoryService");
const { syncMeetingToCalendar } = require("../services/googleCalendarService");
const { notifySlackMeetingStarted } = require("../services/slackService");

// Generate 3-3-3 pattern meeting code (e.g. abc-def-ghi)
const generateMeetingCode = () => {
  const chars = "abcdefghjkmnpqrstuvwxyz23456789";
  let code = "";
  const randomBytes = crypto.randomBytes(9);
  for (let i = 0; i < 9; i++) {
    code += chars[randomBytes[i] % chars.length];
    if (i === 2 || i === 5) {
      code += "-";
    }
  }
  return code;
};

const createMeeting = async (req, res) => {
  try {
    const userId = req.user.user_id;
    const workspaceId = req.body.workspace_id || req.body.workspaceId;
    const channelId = req.body.channel_id !== undefined ? req.body.channel_id : (req.body.channelId !== undefined ? req.body.channelId : null);
    const title = req.body.title;
    const mode = req.body.mode || req.body.meeting_type || req.body.meetingType || "video";
    const scheduledStartTime = req.body.scheduled_start_time || req.body.scheduledStartTime || req.body.start_time || null;
    const scheduledEndTime = req.body.scheduled_end_time || req.body.scheduledEndTime || req.body.end_time || null;
    const participantEmails = Array.isArray(req.body.participant_emails) ? req.body.participant_emails : [];
    const rawAllowGuests = req.body.allow_guests !== undefined ? req.body.allow_guests : req.body.allowGuests;
    const allowGuests = rawAllowGuests === undefined ? true : Boolean(rawAllowGuests);

    if (!workspaceId) {
      return res.status(400).json({ success: false, message: "workspace_id is required" });
    }

    const meetingTitle = title && title.trim() ? title.trim() : "Syncora Meeting";
    const meetingMode = mode === "voice" ? "voice" : "video";

    // 1. Verify user is a member of the workspace
    const [membership] = await db.promise().query(
      "SELECT workspace_id FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
      [workspaceId, userId]
    );

    if (membership.length === 0) {
      return res.status(403).json({ success: false, message: "You are not a member of this workspace" });
    }

    // 2. Prevent duplicate simultaneous active meetings in the same channel
    if (channelId) {
      const [activeInChannel] = await db.promise().query(
        `SELECT m.*, u.name AS host_name, u.email AS host_email 
         FROM meetings m
         INNER JOIN users u ON m.host_id = u.user_id
         WHERE m.channel_id = ? AND m.status = 'active'
         ORDER BY m.created_at DESC LIMIT 1`,
        [channelId]
      );

      if (activeInChannel.length > 0) {
        const existingM = activeInChannel[0];
        const existingData = {
          meeting_id: existingM.meeting_id,
          meetingId: existingM.meeting_id,
          meeting_code: existingM.meeting_code,
          meetingCode: existingM.meeting_code,
          workspace_id: Number(existingM.workspace_id),
          workspaceId: Number(existingM.workspace_id),
          channel_id: Number(existingM.channel_id),
          channelId: Number(existingM.channel_id),
          host_id: Number(existingM.host_id),
          hostId: Number(existingM.host_id),
          host_user_id: Number(existingM.host_id),
          host_name: existingM.host_name,
          title: existingM.title,
          mode: existingM.mode,
          meeting_type: existingM.mode,
          allow_guests: existingM.allow_guests === undefined ? true : Boolean(existingM.allow_guests),
          status: "active",
          created_at: existingM.created_at,
          already_active: true,
        };

        return res.status(200).json({
          success: true,
          message: "An active meeting is already in progress in this channel",
          meeting: existingData,
          data: existingData,
          already_active: true,
        });
      }
    }

    // 3. Generate unique meeting code
    let meetingCode = generateMeetingCode();
    let isUnique = false;
    let attempts = 0;

    while (!isUnique && attempts < 5) {
      const [existing] = await db.promise().query(
        "SELECT meeting_id FROM meetings WHERE meeting_code = ?",
        [meetingCode]
      );
      if (existing.length === 0) {
        isUnique = true;
      } else {
        meetingCode = generateMeetingCode();
        attempts++;
      }
    }

    // 4. Insert meeting into database
    const [meetingResult] = await db.promise().query(
      `INSERT INTO meetings (
        meeting_code,
        workspace_id,
        channel_id,
        host_id,
        title,
        mode,
        status,
        scheduled_start_time,
        scheduled_end_time,
        allow_guests
      ) VALUES (?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
      [meetingCode, workspaceId, channelId, userId, meetingTitle, meetingMode, scheduledStartTime, scheduledEndTime, allowGuests ? 1 : 0]
    );

    const meetingId = meetingResult.insertId;

    // 5. Insert creator as host participant
    await db.promise().query(
      `INSERT INTO meeting_participants (
        meeting_id,
        user_id,
        role,
        status
      ) VALUES (?, ?, 'host', 'connected')`,
      [meetingId, userId]
    );

    const meetingData = {
      meeting_id: meetingId,
      meetingId: meetingId,
      meeting_code: meetingCode,
      meetingCode: meetingCode,
      workspace_id: Number(workspaceId),
      workspaceId: Number(workspaceId),
      channel_id: channelId ? Number(channelId) : null,
      channelId: channelId ? Number(channelId) : null,
      host_id: Number(userId),
      hostId: Number(userId),
      host_user_id: Number(userId),
      title: meetingTitle,
      mode: meetingMode,
      meeting_type: meetingMode,
      allow_guests: allowGuests,
      status: "active",
      scheduled_start_time: scheduledStartTime,
      scheduled_end_time: scheduledEndTime,
      created_at: new Date().toISOString(),
    };

    // 6. Sync to Google Calendar in background
    syncMeetingToCalendar(userId, {
      meeting_id: meetingId,
      meeting_code: meetingCode,
      title: meetingTitle,
      mode: meetingMode,
      scheduled_start_time: scheduledStartTime,
      scheduled_end_time: scheduledEndTime,
    }, participantEmails).catch((calErr) =>
      console.warn(`[Calendar] Failed to sync meeting #${meetingId} to Google Calendar:`, calErr.message)
    );

    // 6. Realtime broadcast to channel members
    try {
      const io = req.app.get("io");
      if (io && channelId) {
        io.to(`channel_${channelId}`).emit("meeting_channel_started", {
          channel_id: Number(channelId),
          meeting_id: meetingId,
          meetingId: meetingId,
          meeting_code: meetingCode,
          meetingCode: meetingCode,
          title: meetingTitle,
          mode: meetingMode,
          meeting_type: meetingMode,
          host_id: Number(userId),
          hostId: Number(userId),
          host_name: req.user.name || "Host",
          allow_guests: allowGuests,
          status: "active",
          created_at: new Date().toISOString(),
        });
      }
    } catch (socketErr) {
      console.error("meeting_channel_started socket broadcast err:", socketErr.message);
    }

    notifySlackMeetingStarted(meetingData, req.user.name || "Host").catch((slackErr) =>
      console.warn(`[Slack] Failed to notify meeting #${meetingId}:`, slackErr.message)
    );

    return res.status(201).json({
      success: true,
      message: "Meeting created successfully",
      meeting: meetingData,
      data: meetingData,
    });
  } catch (error) {
    console.error("Create meeting error:", error.message);
    return res.status(500).json({ success: false, message: "Server error while creating meeting" });
  }
};

const getActiveMeetingByChannel = async (req, res) => {
  try {
    const { channelId } = req.params;
    const userId = req.user.user_id;

    if (!channelId) {
      return res.status(400).json({ success: false, message: "Channel ID is required" });
    }

    // 1. Verify user belongs to the workspace of this channel
    const [channelRows] = await db.promise().query(
      `SELECT c.channel_id, c.workspace_id, c.name AS channel_name, wm.user_id
       FROM channels c
       INNER JOIN workspace_members wm ON c.workspace_id = wm.workspace_id AND wm.user_id = ?
       WHERE c.channel_id = ?`,
      [userId, channelId]
    );

    if (channelRows.length === 0) {
      return res.status(403).json({ success: false, message: "You are not authorized to view this channel" });
    }

    // 2. Fetch active meeting in this channel
    const [meetings] = await db.promise().query(
      `SELECT 
        m.meeting_id,
        m.meeting_code,
        m.workspace_id,
        m.channel_id,
        m.host_id,
        u.name AS host_name,
        u.email AS host_email,
        m.title,
        m.mode,
        m.status,
        m.allow_guests,
        m.created_at,
        (SELECT COUNT(*) FROM meeting_participants mp WHERE mp.meeting_id = m.meeting_id AND mp.status = 'connected') AS participant_count
       FROM meetings m
       INNER JOIN users u ON m.host_id = u.user_id
       WHERE m.channel_id = ? AND m.status = 'active'
       ORDER BY m.created_at DESC
       LIMIT 1`,
      [channelId]
    );

    if (meetings.length === 0) {
      return res.status(200).json({
        success: true,
        active_meeting: null,
        meeting: null,
        data: null,
      });
    }

    const meeting = meetings[0];

    // Check if the meeting has an active socket room or is very newly created (< 60s)
    let liveParticipants = 0;
    if (activeMeetingRooms && activeMeetingRooms.has(meeting.meeting_code)) {
      liveParticipants = activeMeetingRooms.get(meeting.meeting_code).participants.size;
    }

    const meetingAgeMs = Date.now() - new Date(meeting.created_at).getTime();
    // If no live socket room and meeting was created more than 60 seconds ago, or has 0 live participants
    if (liveParticipants === 0 && meetingAgeMs > 60000) {
      // Auto-cleanup stale meeting
      await db.promise().query(
        "UPDATE meetings SET status = 'ended', ended_at = NOW() WHERE meeting_id = ?",
        [meeting.meeting_id]
      ).catch(() => {});
      return res.status(200).json({
        success: true,
        active_meeting: null,
        meeting: null,
        data: null,
      });
    }

    const meetingPayload = {
      ...meeting,
      meeting_id: meeting.meeting_id,
      meetingId: meeting.meeting_id,
      meeting_code: meeting.meeting_code,
      meetingCode: meeting.meeting_code,
      workspace_id: meeting.workspace_id,
      workspaceId: meeting.workspace_id,
      channel_id: meeting.channel_id,
      channelId: meeting.channel_id,
      host_id: meeting.host_id,
      hostId: meeting.host_id,
      host_user_id: meeting.host_id,
      meeting_type: meeting.mode,
      allow_guests: meeting.allow_guests === undefined ? true : Boolean(meeting.allow_guests),
      is_host: Number(meeting.host_id) === Number(userId),
      participant_count: liveParticipants || Number(meeting.participant_count || 0),
    };

    return res.status(200).json({
      success: true,
      active_meeting: meetingPayload,
      meeting: meetingPayload,
      data: meetingPayload,
    });
  } catch (error) {
    console.error("Get active meeting by channel error:", error.message);
    return res.status(500).json({ success: false, message: "Server error while fetching active meeting" });
  }
};

const getMeetingByCode = async (req, res) => {
  try {
    const { meetingCode } = req.params;
    const isGuestRequest = Boolean(req.isGuestMeeting && req.guest);
    const userId = req.user ? req.user.user_id : null;

    if (!meetingCode) {
      return res.status(400).json({ success: false, message: "Meeting code is required" });
    }

    // 1. Fetch meeting and host info
    const [meetings] = await db.promise().query(
      `SELECT
        m.meeting_id,
        m.meeting_code,
        m.workspace_id,
        w.name AS workspace_name,
        m.channel_id,
        c.name AS channel_name,
        m.host_id,
        u.name AS host_name,
        u.email AS host_email,
        m.title,
        m.mode,
        m.status,
        m.allow_guests,
        m.created_at,
        m.ended_at
      FROM meetings m
      INNER JOIN users u ON m.host_id = u.user_id
      INNER JOIN workspaces w ON m.workspace_id = w.workspace_id
      LEFT JOIN channels c ON m.channel_id = c.channel_id
      WHERE m.meeting_code = ?`,
      [meetingCode]
    );

    if (meetings.length === 0) {
      return res.status(404).json({ success: false, message: "Meeting not found" });
    }

    const meeting = meetings[0];
    const activeRoom = activeMeetingRooms ? activeMeetingRooms.get(meetingCode) : null;
    const allowGuests =
      activeRoom && typeof activeRoom.allowGuests === "boolean"
        ? activeRoom.allowGuests
        : (meeting.allow_guests === undefined ? true : Boolean(meeting.allow_guests));

    if (isGuestRequest) {
      if (req.guest.meeting_code !== meeting.meeting_code) {
        return res.status(403).json({ success: false, message: "Guest token does not match this meeting" });
      }
      const alreadyInRoom = Boolean(
        activeRoom &&
          Array.from(activeRoom.participants.values()).some((p) => p.isGuest && p.guestId === req.guest.guest_id)
      );
      if (!allowGuests && !alreadyInRoom) {
        return res.status(403).json({
          success: false,
          requires_auth: true,
          message: "Guest access has been disabled by the meeting host",
        });
      }
    } else {
      // 2. Check if user is a member of the workspace
      const [membership] = await db.promise().query(
        "SELECT workspace_id FROM workspace_members WHERE workspace_id = ? AND user_id = ?",
        [meeting.workspace_id, userId]
      );

      if (membership.length === 0) {
        return res.status(403).json({ success: false, message: "You are not authorized to join meetings in this workspace" });
      }
    }

    if (meeting.status === "ended") {
      return res.status(410).json({
        success: false,
        message: "This meeting has already ended",
        meeting: {
          meeting_id: meeting.meeting_id,
          meeting_code: meeting.meeting_code,
          title: meeting.title,
          status: "ended",
        },
      });
    }

    // 3. Fetch active participants (supports registered users and guests)
    const [participants] = await db.promise().query(
      `SELECT
        mp.participant_id,
        mp.meeting_id,
        mp.user_id,
        mp.guest_id,
        mp.guest_name,
        COALESCE(u.name, mp.guest_name, 'Guest') AS name,
        u.email,
        mp.role,
        mp.status,
        mp.is_muted,
        mp.is_camera_off,
        mp.joined_at
      FROM meeting_participants mp
      LEFT JOIN users u ON mp.user_id = u.user_id
      WHERE mp.meeting_id = ? AND mp.status = 'connected'`,
      [meeting.meeting_id]
    );

    const normalizedParticipants = isGuestRequest
      ? participants.map((p) => ({
          participant_id: p.participant_id,
          meeting_id: p.meeting_id,
          user_id: p.user_id,
          guest_id: p.guest_id || null,
          is_guest: !p.user_id,
          name: p.name || p.user_name || p.guest_name || "Participant",
          role: p.role,
          status: p.status,
          is_muted: p.is_muted,
          is_camera_off: p.is_camera_off,
          joined_at: p.joined_at,
        }))
      : participants.map((p) => ({
          ...p,
          is_guest: !p.user_id,
          name: p.name || p.user_name || p.guest_name || "User",
        }));

    const meetingPayload = isGuestRequest
      ? {
          meeting_id: meeting.meeting_id,
          meeting_code: meeting.meeting_code,
          title: meeting.title,
          mode: meeting.mode,
          meeting_type: meeting.mode,
          status: meeting.status,
          host_name: meeting.host_name,
          allow_guests: allowGuests,
          is_host: false,
          is_guest: true,
          participants: normalizedParticipants,
          created_at: meeting.created_at,
        }
      : {
          ...meeting,
          host_user_id: Number(meeting.host_id),
          meeting_type: meeting.mode,
          allow_guests: allowGuests,
          is_host: Number(meeting.host_id) === Number(userId),
          participants: normalizedParticipants,
        };

    return res.status(200).json({
      success: true,
      meeting: meetingPayload,
      data: meetingPayload,
    });
  } catch (error) {
    console.error("Get meeting by code error:", error.message);
    return res.status(500).json({ success: false, message: "Server error while fetching meeting" });
  }
};

const getPublicMeetingByCode = async (req, res) => {
  try {
    const { meetingCode } = req.params;
    if (!meetingCode) {
      return res.status(400).json({ success: false, message: "Meeting code is required" });
    }

    const [meetings] = await db.promise().query(
      `SELECT
        m.meeting_id,
        m.meeting_code,
        m.title,
        m.mode,
        m.status,
        m.allow_guests,
        m.created_at,
        u.name AS host_name
      FROM meetings m
      INNER JOIN users u ON m.host_id = u.user_id
      WHERE m.meeting_code = ?`,
      [meetingCode]
    );

    if (meetings.length === 0) {
      return res.status(404).json({ success: false, message: "Meeting not found" });
    }

    const meeting = meetings[0];
    if (meeting.status === "ended") {
      return res.status(410).json({
        success: false,
        message: "This meeting has already ended",
      });
    }

    const activeRoom = activeMeetingRooms ? activeMeetingRooms.get(meetingCode) : null;
    const allowGuests =
      activeRoom && typeof activeRoom.allowGuests === "boolean"
        ? activeRoom.allowGuests
        : (meeting.allow_guests === undefined ? true : Boolean(meeting.allow_guests));

    if (!allowGuests) {
      return res.status(403).json({
        success: false,
        requires_auth: true,
        message: "This meeting is restricted to workspace members. Sign in to join.",
      });
    }

    const liveParticipants = activeRoom ? activeRoom.participants.size : 0;

    return res.status(200).json({
      success: true,
      meeting: {
        meeting_id: meeting.meeting_id,
        meeting_code: meeting.meeting_code,
        title: meeting.title,
        mode: meeting.mode,
        meeting_type: meeting.mode,
        status: meeting.status,
        host_name: meeting.host_name,
        allow_guests: true,
        is_host: false,
        is_guest: true,
        participant_count: liveParticipants,
      },
    });
  } catch (error) {
    console.error("Get public meeting error:", error.message);
    return res.status(500).json({ success: false, message: "Server error while loading meeting" });
  }
};

const issueGuestMeetingToken = async (req, res) => {
  try {
    const { meetingCode } = req.params;
    const rawName = req.body?.name || req.body?.display_name || "";
    const cleanName = typeof rawName === "string" ? rawName.trim().slice(0, 50) : "";

    if (!meetingCode) {
      return res.status(400).json({ success: false, message: "Meeting code is required" });
    }
    if (cleanName.length < 2) {
      return res.status(400).json({ success: false, message: "Please enter your display name (at least 2 characters)" });
    }

    const [meetings] = await db.promise().query(
      `SELECT
        m.meeting_id,
        m.meeting_code,
        m.title,
        m.mode,
        m.status,
        m.allow_guests,
        u.name AS host_name
      FROM meetings m
      INNER JOIN users u ON m.host_id = u.user_id
      WHERE m.meeting_code = ?`,
      [meetingCode]
    );

    if (meetings.length === 0) {
      return res.status(404).json({ success: false, message: "Meeting not found" });
    }

    const meeting = meetings[0];
    if (meeting.status === "ended") {
      return res.status(410).json({ success: false, message: "This meeting has already ended" });
    }

    const activeRoom = activeMeetingRooms ? activeMeetingRooms.get(meetingCode) : null;
    const allowGuests =
      activeRoom && typeof activeRoom.allowGuests === "boolean"
        ? activeRoom.allowGuests
        : (meeting.allow_guests === undefined ? true : Boolean(meeting.allow_guests));

    if (!allowGuests) {
      return res.status(403).json({
        success: false,
        requires_auth: true,
        message: "Guest access is turned off for this meeting. Please sign in to join.",
      });
    }

    const guestId = `guest_${crypto.randomBytes(8).toString("hex")}`;
    const guestToken = jwt.sign(
      {
        is_guest: true,
        guest_id: guestId,
        name: cleanName,
        meeting_code: meeting.meeting_code,
        meeting_id: meeting.meeting_id,
      },
      process.env.JWT_SECRET,
      { expiresIn: "6h" }
    );

    return res.status(200).json({
      success: true,
      guest_token: guestToken,
      guest: {
        guest_id: guestId,
        name: cleanName,
        is_guest: true,
      },
      meeting: {
        meeting_id: meeting.meeting_id,
        meeting_code: meeting.meeting_code,
        title: meeting.title,
        mode: meeting.mode,
        meeting_type: meeting.mode,
        host_name: meeting.host_name,
        allow_guests: true,
        is_host: false,
        is_guest: true,
      },
    });
  } catch (error) {
    console.error("Issue guest token error:", error.message);
    return res.status(500).json({ success: false, message: "Server error while joining as guest" });
  }
};

const updateGuestAccess = async (req, res) => {
  try {
    const { meetingCode } = req.params;
    const userId = req.user.user_id;
    const allowGuests = Boolean(
      req.body?.allow_guests !== undefined ? req.body.allow_guests : req.body?.allowGuests
    );

    const [meetings] = await db.promise().query(
      "SELECT meeting_id, meeting_code, channel_id, host_id, status FROM meetings WHERE meeting_code = ?",
      [meetingCode]
    );

    if (meetings.length === 0) {
      return res.status(404).json({ success: false, message: "Meeting not found" });
    }

    const meeting = meetings[0];
    if (meeting.status === "ended") {
      return res.status(410).json({ success: false, message: "This meeting has already ended" });
    }
    if (Number(meeting.host_id) !== Number(userId)) {
      return res.status(403).json({ success: false, message: "Only the host can change guest access" });
    }

    await db.promise().query(
      "UPDATE meetings SET allow_guests = ? WHERE meeting_id = ?",
      [allowGuests ? 1 : 0, meeting.meeting_id]
    );

    if (activeMeetingRooms && activeMeetingRooms.has(meetingCode)) {
      activeMeetingRooms.get(meetingCode).allowGuests = allowGuests;
    }

    try {
      const io = req.app.get("io");
      if (io) {
        io.to(`meeting_${meetingCode}`).emit("meeting_guest_access_updated", {
          meeting_code: meetingCode,
          allow_guests: allowGuests,
          by_user_id: Number(userId),
        });
      }
    } catch (_) {}

    return res.status(200).json({
      success: true,
      allow_guests: allowGuests,
      message: allowGuests ? "Guests can now join with the link or code" : "New guest joins are now locked",
    });
  } catch (error) {
    console.error("Update guest access error:", error.message);
    return res.status(500).json({ success: false, message: "Server error while updating guest access" });
  }
};

const endMeeting = async (req, res) => {
  try {
    const { meetingId, meetingCode } = req.params;
    const userId = req.user.user_id;

    const [meetings] = await db.promise().query(
      "SELECT meeting_id, meeting_code, channel_id, host_id, status FROM meetings WHERE meeting_id = ? OR meeting_code = ?",
      [meetingId || null, meetingCode || meetingId || null]
    );

    if (meetings.length === 0) {
      return res.status(404).json({ success: false, message: "Meeting not found" });
    }

    const meeting = meetings[0];

    if (Number(meeting.host_id) !== Number(userId)) {
      return res.status(403).json({ success: false, message: "Only the host can end the meeting" });
    }

    await db.promise().query(
      "UPDATE meetings SET status = 'ended', ended_at = NOW() WHERE meeting_id = ?",
      [meeting.meeting_id]
    );

    await db.promise().query(
      "UPDATE meeting_participants SET status = 'left', left_at = NOW() WHERE meeting_id = ? AND status = 'connected'",
      [meeting.meeting_id]
    );

    // Broadcast channel ended event and persist meeting history if meeting belongs to a channel
    try {
      const io = req.app.get("io");
      if (io && meeting.channel_id) {
        io.to(`channel_${meeting.channel_id}`).emit("meeting_channel_ended", {
          channel_id: Number(meeting.channel_id),
          meeting_id: Number(meeting.meeting_id),
          meeting_code: meeting.meeting_code,
        });

        const duration = meeting.created_at ? Math.floor((Date.now() - new Date(meeting.created_at).getTime()) / 1000) : 0;
        recordMeetingEndHistory({
          meetingId: meeting.meeting_id,
          meetingCode: meeting.meeting_code,
          channelId: meeting.channel_id,
          hostId: meeting.host_id,
          title: meeting.title,
          mode: meeting.mode,
          duration,
          io,
        }).catch(err => console.error("recordMeetingEndHistory endMeeting err:", err.message));
      }
    } catch (socketErr) {
      console.error("meeting_channel_ended socket broadcast err:", socketErr.message);
    }

    // Auto-save transcript buffer if room exists, then pre-warm AI summary in background
    if (activeMeetingRooms && activeMeetingRooms.has(meeting.meeting_code)) {
      const activeRoom = activeMeetingRooms.get(meeting.meeting_code);
      saveRoomTranscript(activeRoom, meeting.meeting_code)
        .then(() => prewarmMeetingSummary(meeting.meeting_code, "en"))
        .catch(err =>
          console.error("saveRoomTranscript controller endMeeting error:", err.message)
        );
      activeMeetingRooms.delete(meeting.meeting_code);
    } else {
      prewarmMeetingSummary(meeting.meeting_code, "en").catch(() => {});
    }

    return res.status(200).json({ success: true, message: "Meeting ended successfully" });
  } catch (error) {
    console.error("End meeting error:", error.message);
    return res.status(500).json({ success: false, message: "Server error while ending meeting" });
  }
};

const inviteToMeeting = async (req, res) => {
  try {
    const { meetingId } = req.params;
    const { target_user_ids } = req.body;
    const inviterId = req.user.user_id;

    if (!target_user_ids || !Array.isArray(target_user_ids) || target_user_ids.length === 0) {
      return res.status(400).json({ success: false, message: "target_user_ids array is required" });
    }

    // Verify meeting exists and is active
    const [meetings] = await db.promise().query(
      `SELECT m.meeting_id, m.meeting_code, m.workspace_id, m.title, m.mode, m.status, u.name AS inviter_name
       FROM meetings m
       INNER JOIN users u ON u.user_id = ?
       WHERE m.meeting_id = ?`,
      [inviterId, meetingId]
    );

    if (meetings.length === 0 || meetings[0].status === "ended") {
      return res.status(404).json({ success: false, message: "Meeting not found or already ended" });
    }

    const meeting = meetings[0];

    // Verify target users belong to workspace
    const [validMembers] = await db.promise().query(
      "SELECT user_id FROM workspace_members WHERE workspace_id = ? AND user_id IN (?)",
      [meeting.workspace_id, target_user_ids]
    );

    const validUserIds = validMembers.map((m) => m.user_id);

    return res.status(200).json({
      success: true,
      message: `Invitations sent to ${validUserIds.length} members`,
      invited_user_ids: validUserIds,
      meeting_code: meeting.meeting_code,
    });
  } catch (error) {
    console.error("Invite to meeting error:", error.message);
    return res.status(500).json({ success: false, message: "Server error while inviting to meeting" });
  }
};

const checkDeepgramDiagnostic = async (req, res) => {
  const { DeepgramClient } = require("@deepgram/sdk");
  const rawKey = process.env.DEEPGRAM_API_KEY || "";
  const apiKey = rawKey.trim().replace(/^["']|["']$/g, "").replace(/[\r\n\t]/g, "");

  if (!apiKey) {
    return res.status(200).json({
      configured: false,
      message: "DEEPGRAM_API_KEY is not set in environment",
    });
  }

  const prefix = apiKey.slice(0, 6);
  const suffix = apiKey.slice(-4);
  const keyLength = apiKey.length;

  try {
    const deepgram = new DeepgramClient({ apiKey });
    const live = await deepgram.listen.v1.connect({ model: "nova-3" });

    let resolved = false;
    const testPromise = new Promise((resolve) => {
      live.on("open", () => {
        if (!resolved) {
          resolved = true;
          try { live.close(); } catch (_) {}
          resolve({ success: true, message: "Connected to Deepgram Nova-3 successfully" });
        }
      });
      live.on("error", (err) => {
        if (!resolved) {
          resolved = true;
          resolve({ success: false, error: err?.message || String(err) });
        }
      });
      live.connect();
    });

    const timeoutPromise = new Promise((resolve) => {
      setTimeout(() => {
        if (!resolved) {
          resolved = true;
          try { live.close(); } catch (_) {}
          resolve({ success: false, error: "Connection timed out after 5s" });
        }
      }, 5000);
    });

    const result = await Promise.race([testPromise, timeoutPromise]);

    return res.status(200).json({
      configured: true,
      keyLength,
      prefix: `${prefix}...`,
      suffix: `...${suffix}`,
      result,
    });
  } catch (err) {
    return res.status(200).json({
      configured: true,
      keyLength,
      prefix: `${prefix}...`,
      suffix: `...${suffix}`,
      result: { success: false, error: err.message },
    });
  }
};

let cachedMeteredIceServers = null;
let cachedMeteredExpiresAt = 0;

/**
 * GET /api/meetings/ice-servers
 * Returns public STUN servers plus env-configured TURN relay servers
 * (supports TURN_URLS/TURN_USERNAME/TURN_CREDENTIAL or Metered API key).
 */
const getIceServers = async (req, res) => {
  const iceServers = [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:global.stun.twilio.com:3478" },
    { urls: "stun:stun.relay.metered.ca:80" },
  ];

  const turnUrlsRaw = (process.env.TURN_URLS || "").trim();
  const turnUsername = (process.env.TURN_USERNAME || "").trim();
  const turnCredential = (process.env.TURN_CREDENTIAL || "").trim();

  if (turnUrlsRaw && turnUsername && turnCredential) {
    const urls = turnUrlsRaw
      .split(",")
      .map((u) => u.trim())
      .filter(Boolean);
    for (const url of urls) {
      iceServers.push({
        urls: url,
        username: turnUsername,
        credential: turnCredential,
      });
    }
  }

  const meteredDomain = (process.env.METERED_DOMAIN || "").trim();
  const meteredApiKey = (process.env.METERED_API_KEY || "").trim();

  if (meteredDomain && meteredApiKey) {
    if (cachedMeteredIceServers && Date.now() < cachedMeteredExpiresAt) {
      return res.status(200).json({ success: true, iceServers: [...iceServers, ...cachedMeteredIceServers] });
    }
    try {
      const controller = new AbortController();
      const tid = setTimeout(() => controller.abort(), 3000);
      const response = await fetch(
        `https://${meteredDomain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredApiKey)}`,
        { signal: controller.signal }
      );
      clearTimeout(tid);
      if (response.ok) {
        const dynamicServers = await response.json();
        if (Array.isArray(dynamicServers)) {
          cachedMeteredIceServers = dynamicServers.filter((s) => s && s.urls && String(s.urls).startsWith("turn"));
          cachedMeteredExpiresAt = Date.now() + 60 * 60 * 1000;
          return res.status(200).json({ success: true, iceServers: [...iceServers, ...cachedMeteredIceServers] });
        }
      }
    } catch (err) {
      console.warn("[ICE] Metered API fetch note:", err.message);
    }
  }

  return res.status(200).json({ success: true, iceServers });
};

module.exports = {
  createMeeting,
  getActiveMeetingByChannel,
  getMeetingByCode,
  getPublicMeetingByCode,
  issueGuestMeetingToken,
  updateGuestAccess,
  endMeeting,
  inviteToMeeting,
  generateMeetingCode,
  checkDeepgramDiagnostic,
  getIceServers,
};
