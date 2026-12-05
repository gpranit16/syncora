const jwt = require("jsonwebtoken");
const db = require("../config/db");
const { recordMeetingEndHistory } = require("../services/meetingHistoryService");
const {
  startDeepgramSession,
  sendAudioToDeepgram,
  stopDeepgramSession,
} = require("../services/deepgramService");

// Map<meetingCode, { meetingId, title, hostUserId, allowGuests, participants: Map<socketId, ParticipantObject> }>
const activeMeetingRooms = new Map();
// Grace timers for brief socket reconnects mid-meeting: key `${meetingCode}:${identityKey}`
const pendingMeetingDisconnectTimers = new Map();

const getParticipantIdentityKey = (participant) => {
  if (participant && participant.isGuest && participant.guestId) {
    return `guest:${participant.guestId}`;
  }
  return `user:${Number(participant?.userId)}`;
};

const updateParticipantDb = (meetingId, participant, setSql, extraParams = []) => {
  if (!participant) return;
  if (participant.isGuest && participant.guestId) {
    db.promise()
      .query(
        `UPDATE meeting_participants SET ${setSql} WHERE meeting_id = ? AND guest_id = ?`,
        [...extraParams, meetingId, participant.guestId]
      )
      .catch((err) => console.error("meeting participant guest DB err:", err.message));
  } else if (participant.userId) {
    db.promise()
      .query(
        `UPDATE meeting_participants SET ${setSql} WHERE meeting_id = ? AND user_id = ?`,
        [...extraParams, meetingId, participant.userId]
      )
      .catch((err) => console.error("meeting participant DB err:", err.message));
  }
};

/**
 * Persist a Deepgram final transcript segment to the meeting_transcripts table.
 * Called directly via the onFinalSegment callback — NOT via socket round-trip.
 */
async function persistDeepgramSegment(payload, rooms, dbConn) {
  const { meetingCode, speakerId, speakerName, text, timestamp, language } = payload || {};
  if (!meetingCode || !text || !text.trim()) return;

  let room = rooms.get(meetingCode);
  if (!room) {
    const [meetings] = await dbConn.promise().query(
      "SELECT * FROM meetings WHERE meeting_code = ?",
      [meetingCode]
    );
    if (meetings.length === 0) {
      console.warn(`[Deepgram] persistDeepgramSegment: meeting ${meetingCode} not found in DB`);
      return;
    }
    const m = meetings[0];
    room = {
      meetingId: m.meeting_id,
      title: m.title,
      hostUserId: Number(m.host_id || m.host_user_id),
      meetingType: m.mode || "voice",
      channelId: m.channel_id,
      workspaceId: m.workspace_id,
      createdAt: m.created_at || new Date(),
      participants: new Map(),
      transcriptSegments: [],
    };
    rooms.set(meetingCode, room);
  }

  if (!room.transcriptSegments) room.transcriptSegments = [];

  const cleanText = text.trim();
  const currentTimestamp = timestamp || new Date().toISOString();
  const currentTsMillis = new Date(currentTimestamp).getTime();

  // Deduplication: same speaker, same text, within 2s
  const isDuplicate = room.transcriptSegments.some(
    (s) =>
      s.speaker_id === speakerId &&
      s.text.toLowerCase() === cleanText.toLowerCase() &&
      Math.abs(new Date(s.timestamp).getTime() - currentTsMillis) < 2000
  );

  if (isDuplicate) return;

  room.transcriptSegments.push({
    speaker_id: speakerId,
    speaker_name: speakerName || "Speaker",
    text: cleanText,
    timestamp: currentTimestamp,
    language: language || "multi",
  });

  const fullText = room.transcriptSegments
    .map((s) => `${s.speaker_name || "Speaker"}: ${s.text}`)
    .join("\n");
  const segmentsJson = JSON.stringify(room.transcriptSegments);

  await dbConn.promise().query(
    `INSERT INTO meeting_transcripts (
      meeting_id, meeting_code, workspace_id, channel_id, transcript_text, segments, language
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      transcript_text = VALUES(transcript_text),
      segments = VALUES(segments),
      language = VALUES(language),
      updated_at = CURRENT_TIMESTAMP`,
    [
      room.meetingId,
      meetingCode,
      room.workspaceId || 0,
      room.channelId || null,
      fullText,
      segmentsJson,
      language || "multi",
    ]
  );

  console.log(`[Deepgram] Persisted segment for "${speakerName}" in meeting=${meetingCode}`);
}

const meetingSocket = (io, socket, onlineUsers) => {
  // Join a meeting room (supports both authenticated workspace users and scoped guest tokens)
  socket.on("meeting_join", async (data) => {
    try {
      const {
        meeting_code,
        user_id,
        user_name,
        user_avatar,
        user_email,
        guest_token,
        is_muted = false,
        is_camera_off = false,
      } = data || {};

      if (!meeting_code || (!user_id && !guest_token)) {
        socket.emit("meeting_error", { message: "Meeting code and user ID or guest token required" });
        return;
      }

      let isGuest = false;
      let guestId = null;
      let resolvedUserId = user_id ? Number(user_id) : null;
      let resolvedName = user_name || "User";

      if (guest_token) {
        try {
          const decoded = jwt.verify(guest_token, process.env.JWT_SECRET);
          if (!decoded || decoded.is_guest !== true || decoded.meeting_code !== meeting_code || !decoded.guest_id) {
            socket.emit("meeting_error", { message: "Invalid guest meeting credentials" });
            return;
          }
          isGuest = true;
          guestId = decoded.guest_id;
          resolvedUserId = null;
          resolvedName = decoded.name || user_name || "Guest";
        } catch (tokenErr) {
          socket.emit("meeting_error", { message: "Guest meeting link expired. Please rejoin." });
          return;
        }
      }

      // Check meeting in DB
      const [meetings] = await db.promise().query(
        "SELECT * FROM meetings WHERE meeting_code = ?",
        [meeting_code]
      );

      if (meetings.length === 0) {
        socket.emit("meeting_error", { message: "Meeting not found" });
        return;
      }

      const meeting = meetings[0];
      if (meeting.status === "ended") {
        socket.emit("meeting_error", { message: "This meeting has ended" });
        return;
      }

      const existingRoom = activeMeetingRooms.get(meeting_code);
      const allowGuests =
        existingRoom && typeof existingRoom.allowGuests === "boolean"
          ? existingRoom.allowGuests
          : (meeting.allow_guests === undefined ? true : Boolean(meeting.allow_guests));

      const identityKey = isGuest ? `guest:${guestId}` : `user:${resolvedUserId}`;
      const graceKey = `${meeting_code}:${identityKey}`;

      if (isGuest && !allowGuests) {
        const alreadyActiveOrReconnecting =
          pendingMeetingDisconnectTimers.has(graceKey) ||
          Boolean(
            existingRoom &&
              Array.from(existingRoom.participants.values()).some(
                (p) => p.isGuest && p.guestId === guestId
              )
          );
        if (!alreadyActiveOrReconnecting) {
          socket.emit("meeting_error", {
            message: "Guest access has been turned off by the host. Please sign in to join.",
          });
          return;
        }
      }

      const hostId = meeting.host_id !== undefined ? meeting.host_id : meeting.host_user_id;
      const isHost = !isGuest && Number(hostId) === Number(resolvedUserId);
      const role = isHost ? "host" : "participant";

      // DB participant record
      try {
        if (isGuest) {
          const [existingGuest] = await db.promise().query(
            "SELECT * FROM meeting_participants WHERE meeting_id = ? AND guest_id = ?",
            [meeting.meeting_id, guestId]
          );

          if (existingGuest.length > 0) {
            await db.promise().query(
              "UPDATE meeting_participants SET status = 'connected', left_at = NULL, is_muted = ?, is_camera_off = ? WHERE participant_id = ?",
              [is_muted ? 1 : 0, is_camera_off ? 1 : 0, existingGuest[0].participant_id]
            );
          } else {
            await db.promise().query(
              `INSERT INTO meeting_participants
               (meeting_id, user_id, guest_id, guest_name, role, status, is_muted, is_camera_off, joined_at)
               VALUES (?, NULL, ?, ?, 'participant', 'connected', ?, ?, NOW())`,
              [meeting.meeting_id, guestId, resolvedName, is_muted ? 1 : 0, is_camera_off ? 1 : 0]
            );
          }
        } else {
          const [existing] = await db.promise().query(
            "SELECT * FROM meeting_participants WHERE meeting_id = ? AND user_id = ?",
            [meeting.meeting_id, resolvedUserId]
          );

          if (existing.length > 0) {
            await db.promise().query(
              "UPDATE meeting_participants SET status = 'connected', left_at = NULL, is_muted = ?, is_camera_off = ? WHERE participant_id = ?",
              [is_muted ? 1 : 0, is_camera_off ? 1 : 0, existing[0].participant_id]
            );
          } else {
            await db.promise().query(
              `INSERT INTO meeting_participants 
               (meeting_id, user_id, role, status, is_muted, is_camera_off, joined_at)
               VALUES (?, ?, ?, 'connected', ?, ?, NOW())`,
              [meeting.meeting_id, resolvedUserId, role, is_muted ? 1 : 0, is_camera_off ? 1 : 0]
            );
          }
        }
      } catch (dbErr) {
        console.error("Meeting participant DB update error:", dbErr.message);
      }

      const roomName = `meeting_${meeting_code}`;
      socket.join(roomName);

      // In-memory management
      if (!activeMeetingRooms.has(meeting_code)) {
        activeMeetingRooms.set(meeting_code, {
          meetingId: meeting.meeting_id,
          title: meeting.title,
          hostUserId: Number(hostId),
          meetingType: meeting.mode || meeting.meeting_type || "video",
          channelId: meeting.channel_id,
          workspaceId: meeting.workspace_id,
          allowGuests,
          createdAt: meeting.created_at || new Date(),
          participants: new Map(),
          screenPresenter: null,
          screenShareLocked: false,
          messages: [],
        });
      }

      const room = activeMeetingRooms.get(meeting_code);

      // Cancel any pending disconnect grace timer if this participant reconnected
      if (pendingMeetingDisconnectTimers.has(graceKey)) {
        clearTimeout(pendingMeetingDisconnectTimers.get(graceKey));
        pendingMeetingDisconnectTimers.delete(graceKey);
      }

      // Clean up any stale socket entry for the same identity (e.g. after a brief socket reconnect)
      for (const [oldSocketId, oldParticipant] of room.participants.entries()) {
        if (getParticipantIdentityKey(oldParticipant) === identityKey && oldSocketId !== socket.id) {
          room.participants.delete(oldSocketId);
          socket.to(roomName).emit("meeting_user_left", {
            socket_id: oldSocketId,
            user_id: oldParticipant.userId,
            guest_id: oldParticipant.guestId || null,
            reason: "reconnected",
          });
        }
      }

      const participantInfo = {
        socketId: socket.id,
        userId: resolvedUserId,
        guestId,
        isGuest,
        userName: resolvedName,
        userAvatar: isGuest ? null : (user_avatar || null),
        userEmail: isGuest ? null : (user_email || null),
        role,
        isMuted: !!is_muted,
        isCameraOff: !!is_camera_off,
        joinedAt: new Date().toISOString(),
      };

      // Collect existing participants to send back to the newly joined peer
      const existingParticipants = [];
      for (const [sId, p] of room.participants.entries()) {
        if (sId !== socket.id) {
          existingParticipants.push({
            socket_id: p.socketId,
            user_id: p.userId,
            guest_id: p.guestId || null,
            is_guest: !!p.isGuest,
            user_name: p.userName,
            user_avatar: p.userAvatar,
            user_email: p.userEmail,
            role: p.role,
            is_muted: p.isMuted,
            is_camera_off: p.isCameraOff,
            joined_at: p.joinedAt,
          });
        }
      }

      room.participants.set(socket.id, participantInfo);

      // Send confirmation & existing peers to joining user
      socket.emit("meeting_joined_success", {
        meeting: {
          meeting_id: meeting.meeting_id,
          meeting_code: meeting.meeting_code,
          title: meeting.title,
          meeting_type: meeting.mode || meeting.meeting_type || "video",
          host_user_id: Number(hostId),
          channel_id: meeting.channel_id,
          workspace_id: meeting.workspace_id,
          allow_guests: room.allowGuests,
          role,
        },
        my_socket_id: socket.id,
        allow_guests: room.allowGuests,
        existing_participants: existingParticipants,
        screen_presenter: room.screenPresenter || null,
        screen_share_locked: !!room.screenShareLocked,
        chat_history: room.messages || [],
      });

      // Broadcast new participant to everyone else in the meeting room
      socket.to(roomName).emit("meeting_user_joined", {
        socket_id: socket.id,
        user_id: participantInfo.userId,
        guest_id: participantInfo.guestId || null,
        is_guest: participantInfo.isGuest,
        user_name: participantInfo.userName,
        user_avatar: participantInfo.userAvatar,
        user_email: participantInfo.userEmail,
        role,
        is_muted: participantInfo.isMuted,
        is_camera_off: participantInfo.isCameraOff,
        joined_at: participantInfo.joinedAt,
      });

      if (meeting.channel_id && !isGuest) {
        io.to(`channel_${meeting.channel_id}`).emit("meeting_channel_started", {
          channel_id: Number(meeting.channel_id),
          meeting_id: meeting.meeting_id,
          meetingId: meeting.meeting_id,
          meeting_code: meeting.meeting_code,
          meetingCode: meeting.meeting_code,
          title: meeting.title,
          mode: meeting.mode || meeting.meeting_type || "video",
          meeting_type: meeting.mode || meeting.meeting_type || "video",
          host_id: Number(hostId),
          hostId: Number(hostId),
          host_name: participantInfo.userName,
          allow_guests: room.allowGuests,
          status: "active",
          created_at: meeting.created_at,
        });
      }

      console.log(`${isGuest ? `Guest ${guestId}` : `User ${resolvedUserId}`} (${resolvedName}) joined meeting ${meeting_code} with socket ${socket.id}`);
    } catch (error) {
      console.error("meeting_join error:", error);
      socket.emit("meeting_error", { message: "Internal server error joining meeting" });
    }
  });

  // Relay WebRTC mesh signaling (Offer / Answer / ICE Candidate)
  socket.on("meeting_signal", (data) => {
    const { meeting_code, target_socket_id, signal } = data || {};
    if (!target_socket_id || !signal) {
      return;
    }

    const room = meeting_code ? activeMeetingRooms.get(meeting_code) : null;
    const participant = room ? room.participants.get(socket.id) : null;
    const userId = participant ? participant.userId : onlineUsers.get(socket.id);
    io.to(target_socket_id).emit("meeting_signal", {
      sender_socket_id: socket.id,
      sender_user_id: userId ? Number(userId) : null,
      sender_guest_id: participant?.guestId || null,
      signal,
    });
  });

  // Toggle mic/camera status
  socket.on("meeting_toggle_media", async (data) => {
    const { meeting_code, is_muted, is_camera_off } = data || {};
    if (!meeting_code) return;

    const room = activeMeetingRooms.get(meeting_code);
    if (room && room.participants.has(socket.id)) {
      const p = room.participants.get(socket.id);
      if (typeof is_muted === "boolean") p.isMuted = is_muted;
      if (typeof is_camera_off === "boolean") p.isCameraOff = is_camera_off;

      const roomName = `meeting_${meeting_code}`;
      io.to(roomName).emit("meeting_user_updated", {
        socket_id: socket.id,
        user_id: p.userId,
        guest_id: p.guestId || null,
        is_muted: p.isMuted,
        is_camera_off: p.isCameraOff,
      });

      // Update DB asynchronously
      updateParticipantDb(room.meetingId, p, "is_muted = ?, is_camera_off = ?", [
        p.isMuted ? 1 : 0,
        p.isCameraOff ? 1 : 0,
      ]);
    }
  });

  // Host: Mute a specific participant
  socket.on("meeting_mute_participant", async (data) => {
    const { meeting_code, target_socket_id } = data || {};
    if (!meeting_code || !target_socket_id) return;

    const room = activeMeetingRooms.get(meeting_code);
    const userId = Number(onlineUsers.get(socket.id));
    if (!room || room.hostUserId !== userId) {
      socket.emit("meeting_error", { message: "Only the host can mute participants" });
      return;
    }

    const target = room.participants.get(target_socket_id);
    if (target) {
      target.isMuted = true;
      io.to(target_socket_id).emit("meeting_forced_mute", {
        by_user_id: userId,
      });

      const roomName = `meeting_${meeting_code}`;
      io.to(roomName).emit("meeting_user_updated", {
        socket_id: target_socket_id,
        user_id: target.userId,
        guest_id: target.guestId || null,
        is_muted: true,
        is_camera_off: target.isCameraOff,
      });

      updateParticipantDb(room.meetingId, target, "is_muted = 1");
    }
  });

  // Host: Unmute a specific participant
  socket.on("meeting_unmute_participant", async (data) => {
    const { meeting_code, target_socket_id } = data || {};
    if (!meeting_code || !target_socket_id) return;

    const room = activeMeetingRooms.get(meeting_code);
    const userId = Number(onlineUsers.get(socket.id));
    if (!room || room.hostUserId !== userId) {
      socket.emit("meeting_error", { message: "Only the host can unmute participants" });
      return;
    }

    const target = room.participants.get(target_socket_id);
    if (target) {
      target.isMuted = false;
      io.to(target_socket_id).emit("meeting_forced_unmute", {
        by_user_id: userId,
      });

      const roomName = `meeting_${meeting_code}`;
      io.to(roomName).emit("meeting_user_updated", {
        socket_id: target_socket_id,
        user_id: target.userId,
        guest_id: target.guestId || null,
        is_muted: false,
        is_camera_off: target.isCameraOff,
      });

      updateParticipantDb(room.meetingId, target, "is_muted = 0");
    }
  });

  // Host: Remove a participant
  socket.on("meeting_remove_participant", async (data) => {
    const { meeting_code, target_socket_id } = data || {};
    if (!meeting_code || !target_socket_id) return;

    const room = activeMeetingRooms.get(meeting_code);
    const userId = Number(onlineUsers.get(socket.id));
    if (!room || room.hostUserId !== userId) {
      socket.emit("meeting_error", { message: "Only the host can remove participants" });
      return;
    }

    const target = room.participants.get(target_socket_id);
    if (target) {
      if (room.screenPresenter && room.screenPresenter.socketId === target_socket_id) {
        room.screenPresenter = null;
        io.to(`meeting_${meeting_code}`).emit("meeting_screen_share_status", {
          socket_id: target_socket_id,
          is_sharing: false,
        });
      }

      io.to(target_socket_id).emit("meeting_removed", {
        reason: "You were removed from the meeting by the host",
      });

      room.participants.delete(target_socket_id);
      const roomName = `meeting_${meeting_code}`;
      io.to(roomName).emit("meeting_user_left", {
        socket_id: target_socket_id,
        user_id: target.userId,
        guest_id: target.guestId || null,
        reason: "removed",
      });

      updateParticipantDb(room.meetingId, target, "status = 'left', left_at = NOW()");
    }
  });

  // Host: Toggle guest join access mid-meeting (keeps already-joined guests, blocks new unauthenticated joins when OFF)
  socket.on("meeting_toggle_guest_access", async (data) => {
    const { meeting_code, allow_guests } = data || {};
    if (!meeting_code || typeof allow_guests !== "boolean") return;

    const room = activeMeetingRooms.get(meeting_code);
    const userId = Number(onlineUsers.get(socket.id));
    if (!room || room.hostUserId !== userId) {
      socket.emit("meeting_error", { message: "Only the host can change guest access" });
      return;
    }

    room.allowGuests = Boolean(allow_guests);

    db.promise()
      .query("UPDATE meetings SET allow_guests = ? WHERE meeting_id = ?", [
        room.allowGuests ? 1 : 0,
        room.meetingId,
      ])
      .catch((err) => console.error("meeting_toggle_guest_access DB err:", err.message));

    io.to(`meeting_${meeting_code}`).emit("meeting_guest_access_updated", {
      meeting_code,
      allow_guests: room.allowGuests,
      by_user_id: userId,
    });
  });

  // Screen Share status broadcast (Google Meet style)
  socket.on("meeting_screen_share_status", (data) => {
    const { meeting_code, is_sharing } = data || {};
    if (!meeting_code) return;

    const room = activeMeetingRooms.get(meeting_code);
    if (!room) return;

    const participant = room.participants.get(socket.id);
    const userId = participant ? participant.userId : Number(onlineUsers.get(socket.id));
    const userName = participant?.userName || "User";
    const isActorHost = !participant?.isGuest && Number(userId) === room.hostUserId;

    // Permission check: If host disabled screen sharing, block non-host (including guests) from sharing
    if (is_sharing && room.screenShareLocked && !isActorHost) {
      socket.emit("meeting_error", { message: "Screen sharing is disabled by the meeting host" });
      return;
    }

    if (is_sharing) {
      room.screenPresenter = {
        socketId: socket.id,
        userId: userId,
        userName: userName,
      };
    } else {
      if (room.screenPresenter && room.screenPresenter.socketId === socket.id) {
        room.screenPresenter = null;
      }
    }

    const roomName = `meeting_${meeting_code}`;
    io.to(roomName).emit("meeting_screen_share_status", {
      socket_id: socket.id,
      user_id: userId,
      user_name: userName,
      is_sharing: !!is_sharing,
    });
  });

  // Host: Toggle/Lock screen sharing permissions for the whole meeting
  socket.on("meeting_toggle_screen_share_lock", (data) => {
    const { meeting_code, is_locked } = data || {};
    if (!meeting_code) return;

    const room = activeMeetingRooms.get(meeting_code);
    const userId = Number(onlineUsers.get(socket.id));
    if (!room || room.hostUserId !== userId) {
      socket.emit("meeting_error", { message: "Only the host can toggle screen share permissions" });
      return;
    }

    room.screenShareLocked = !!is_locked;

    // If locked and non-host member is currently sharing, force stop their share
    if (room.screenShareLocked && room.screenPresenter) {
      const presenterSocketId = room.screenPresenter.socketId;
      const presenterUserId = room.screenPresenter.userId;
      if (presenterUserId !== room.hostUserId) {
        room.screenPresenter = null;
        io.to(presenterSocketId).emit("meeting_force_stop_screen_share", {
          by_user_id: userId,
          reason: "Screen sharing was disabled by the host",
        });
        io.to(`meeting_${meeting_code}`).emit("meeting_screen_share_status", {
          socket_id: presenterSocketId,
          is_sharing: false,
        });
      }
    }

    const roomName = `meeting_${meeting_code}`;
    io.to(roomName).emit("meeting_screen_share_lock_updated", {
      is_locked: room.screenShareLocked,
      by_user_id: userId,
    });
  });

  // Host: Stop someone else's screen share
  socket.on("meeting_stop_screen_share", (data) => {
    const { meeting_code, target_socket_id } = data || {};
    if (!meeting_code || !target_socket_id) return;

    const room = activeMeetingRooms.get(meeting_code);
    const userId = Number(onlineUsers.get(socket.id));
    if (!room || room.hostUserId !== userId) {
      socket.emit("meeting_error", { message: "Only the host can stop screen sharing" });
      return;
    }

    if (room.screenPresenter && room.screenPresenter.socketId === target_socket_id) {
      room.screenPresenter = null;
    }

    // Force stop event directly to target presenter
    io.to(target_socket_id).emit("meeting_force_stop_screen_share", {
      by_user_id: userId,
    });

    // Broadcast room status that screen share ended
    const roomName = `meeting_${meeting_code}`;
    io.to(roomName).emit("meeting_screen_share_status", {
      socket_id: target_socket_id,
      is_sharing: false,
    });
  });

  // In-Meeting Chat: Send and broadcast messages to the meeting room
  socket.on("meeting_send_message", (data) => {
    const { meeting_code, message } = data || {};
    if (!meeting_code || !message || !message.trim()) return;

    const room = activeMeetingRooms.get(meeting_code);
    if (!room) return;

    const participant = room.participants.get(socket.id);
    const userId = participant ? participant.userId : Number(onlineUsers.get(socket.id));
    const userName = participant?.userName || "User";
    const userAvatar = participant?.userAvatar || null;
    const isHost = !participant?.isGuest && room.hostUserId === userId;

    if (!room.messages) room.messages = [];

    const msgObj = {
      message_id: `msg_${Date.now()}_${Math.random().toString(36).substr(2, 6)}`,
      meeting_code,
      sender_socket_id: socket.id,
      sender_id: userId,
      sender_guest_id: participant?.guestId || null,
      is_guest: !!participant?.isGuest,
      sender_name: userName,
      sender_avatar: userAvatar,
      is_host: isHost,
      text: message.trim(),
      created_at: new Date().toISOString(),
    };

    // Keep up to 200 in-memory messages per meeting
    room.messages.push(msgObj);
    if (room.messages.length > 200) {
      room.messages.shift();
    }

    const roomName = `meeting_${meeting_code}`;
    io.to(roomName).emit("meeting_new_message", msgObj);
  });

  // ── Deepgram Live Transcription ─────────────────────────────────────────────

  // Client requests to start a Deepgram session (for Meeting or 1-on-1 Call)
  socket.on("deepgram_start", async (data) => {
    try {
      const { meeting_code, call_id, user_id, user_name } = data || {};
      if (!meeting_code && !call_id) return;

      if (meeting_code) {
        socket.join(`meeting_${meeting_code}`);

        const room = activeMeetingRooms.get(meeting_code);
        const participant = room?.participants?.get(socket.id);
        const resolvedUserId = participant?.userId || Number(user_id) || null;
        const resolvedUserName = participant?.userName || user_name || "Speaker";

        console.log(`[Deepgram] Starting session for socket=${socket.id} user="${resolvedUserName}" meeting=${meeting_code}`);

        // Pass onFinalSegment callback — runs directly in-process, no socket round-trip
        await startDeepgramSession(io, socket, {
          meetingCode: meeting_code,
          userId: resolvedUserId,
          userName: resolvedUserName,
          onFinalSegment: async (payload) => {
            await persistDeepgramSegment(payload, activeMeetingRooms, db);
          },
        });
      } else if (call_id) {
        socket.join(`call_${call_id}`);

        const resolvedUserId = Number(user_id) || onlineUsers.get(socket.id) || null;
        const resolvedUserName = user_name || "Speaker";

        console.log(`[Deepgram] Starting session for socket=${socket.id} user="${resolvedUserName}" call=${call_id}`);

        await startDeepgramSession(io, socket, {
          callId: call_id,
          userId: resolvedUserId,
          userName: resolvedUserName,
          onFinalSegment: async (payload) => {
            console.log(`[Deepgram Call] FINAL from "${resolvedUserName}" in call=${call_id}: "${payload.text}"`);
          },
        });
      }
    } catch (err) {
      console.error("[Deepgram] deepgram_start error:", err.message);
    }
  });

  // Client streams raw PCM audio chunks (Binary Buffer/ArrayBuffer)
  socket.on("deepgram_audio_chunk", (audioData) => {
    if (!audioData) return;
    const buffer = Buffer.isBuffer(audioData) ? audioData : Buffer.from(audioData);
    sendAudioToDeepgram(socket.id, buffer);
  });

  // Client requests to stop Deepgram session (e.g. on mute or meeting end)
  socket.on("deepgram_stop", async () => {
    await stopDeepgramSession(socket.id);
  });

  // Client streams call transcript chunk (for 1-on-1 direct calls)
  socket.on("call_transcript_chunk", (data) => {
    try {
      const { call_id, text, user_id, user_name, timestamp } = data || {};
      if (!call_id || !text || !text.trim()) return;
      const payload = {
        callId: call_id,
        speakerId: user_id ? Number(user_id) : null,
        speakerName: user_name || "Speaker",
        text: text.trim(),
        isFinal: true,
        timestamp: timestamp || new Date().toISOString(),
      };
      io.to(`call_${call_id}`).emit("call_transcript_live", payload);
      io.to(`call_${call_id}`).emit("transcript_live", payload);
    } catch (err) {
      console.error("[CallTranscript] Chunk error:", err.message);
    }
  });

  // ── Browser SpeechRecognition transcript chunk handler (fallback) ──
  socket.on("meeting_transcript_chunk", async (data) => {
    try {
      const { meeting_code, text, user_id, user_name, timestamp, language } = data || {};
      if (!meeting_code || !text || !text.trim()) {
        console.warn("[MeetingTranscript] Chunk rejected: empty text or missing meeting_code");
        return;
      }

      let room = activeMeetingRooms.get(meeting_code);
      if (!room) {
        // Recover room from DB if active in memory was missing
        const [meetings] = await db.promise().query(
          "SELECT * FROM meetings WHERE meeting_code = ?",
          [meeting_code]
        );
        if (meetings.length > 0) {
          const m = meetings[0];
          room = {
            meetingId: m.meeting_id,
            title: m.title,
            hostUserId: Number(m.host_id || m.host_user_id),
            meetingType: m.mode || "voice",
            channelId: m.channel_id,
            workspaceId: m.workspace_id,
            createdAt: m.created_at || new Date(),
            participants: new Map(),
            transcriptSegments: [],
          };
          activeMeetingRooms.set(meeting_code, room);
        } else {
          console.warn(`[MeetingTranscript] Chunk rejected: meeting ${meeting_code} not found in DB`);
          return;
        }
      }

      // Validate identity from active room participants or authenticated onlineUsers
      const participant = room.participants.get(socket.id);
      const onlineUserId = Number(onlineUsers.get(socket.id));
      const resolvedUserId = participant?.userId || (onlineUserId > 0 ? onlineUserId : (user_id ? Number(user_id) : null));
      const resolvedUserName = participant?.userName || user_name || "Speaker";

      if (!room.transcriptSegments) room.transcriptSegments = [];

      const cleanText = text.trim();
      const currentTimestamp = timestamp || new Date().toISOString();
      const currentTsMillis = new Date(currentTimestamp).getTime();

      // Deduplication: prevent identical chunk from the same user within 2 seconds
      const isDuplicate = room.transcriptSegments.some(
        (s) =>
          s.speaker_id === resolvedUserId &&
          s.text.toLowerCase() === cleanText.toLowerCase() &&
          Math.abs(new Date(s.timestamp).getTime() - currentTsMillis) < 2000
      );

      if (!isDuplicate) {
        const segment = {
          speaker_id: resolvedUserId,
          speaker_name: resolvedUserName,
          text: cleanText,
          timestamp: currentTimestamp,
          language: language || "en",
        };
        room.transcriptSegments.push(segment);

        console.log(
          `[MeetingTranscript] Chunk accepted for room ${meeting_code} from "${resolvedUserName}" (uid: ${resolvedUserId}): len=${cleanText.length} text="${cleanText.slice(0, 30)}..." (total segments: ${room.transcriptSegments.length})`
        );

        // Broadcast live transcript fragment to peers in room (e.g. for live captions/transcript)
        io.to(`meeting_${meeting_code}`).emit("meeting_transcript_live", segment);

        // Incremental DB upsert so transcript is never lost if server/browser drops
        const fullText = room.transcriptSegments
          .map((s) => `${s.speaker_name || "Speaker"}: ${s.text}`)
          .join("\n");
        const segmentsJson = JSON.stringify(room.transcriptSegments);

        db.promise()
          .query(
            `INSERT INTO meeting_transcripts (
              meeting_id, meeting_code, workspace_id, channel_id, transcript_text, segments, language
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            ON DUPLICATE KEY UPDATE
              transcript_text = VALUES(transcript_text),
              segments = VALUES(segments),
              language = VALUES(language),
              updated_at = CURRENT_TIMESTAMP`,
            [
              room.meetingId,
              meeting_code,
              room.workspaceId || 0,
              room.channelId || null,
              fullText,
              segmentsJson,
              language || "en",
            ]
          )
          .catch((dbErr) =>
            console.error("[MeetingTranscript] Incremental DB upsert error:", dbErr.message)
          );
      }
    } catch (err) {
      console.error("[MeetingTranscript] Error processing transcript chunk:", err.message);
    }
  });


  // Host: End meeting for everyone
  socket.on("meeting_end", async (data) => {
    const { meeting_code } = data || {};
    if (!meeting_code) return;

    const room = activeMeetingRooms.get(meeting_code);
    const userId = Number(onlineUsers.get(socket.id));
    if (!room || room.hostUserId !== userId) {
      socket.emit("meeting_error", { message: "Only the host can end the meeting" });
      return;
    }

    const roomName = `meeting_${meeting_code}`;
    io.to(roomName).emit("meeting_ended", {
      reason: "Meeting ended by the host",
    });

    if (room && room.channelId) {
      io.to(`channel_${room.channelId}`).emit("meeting_channel_ended", {
        channel_id: Number(room.channelId),
        meeting_id: Number(room.meetingId),
        meeting_code: meeting_code,
      });

      const duration = room.createdAt ? Math.floor((Date.now() - new Date(room.createdAt).getTime()) / 1000) : 0;
      recordMeetingEndHistory({
        meetingId: room.meetingId,
        meetingCode: meeting_code,
        channelId: room.channelId,
        hostId: room.hostUserId,
        title: room.title,
        mode: room.meetingType,
        duration,
        io,
      }).catch(err => console.error("recordMeetingEndHistory socket error:", err.message));
    }

    // Auto-save transcript buffer if any
    saveRoomTranscript(room, meeting_code).catch(err => console.error("saveRoomTranscript error:", err.message));

    activeMeetingRooms.delete(meeting_code);

    try {
      await db.promise().query(
        "UPDATE meetings SET status = 'ended', ended_at = NOW() WHERE meeting_code = ?",
        [meeting_code]
      );
      await db.promise().query(
        "UPDATE meeting_participants SET status = 'left', left_at = NOW() WHERE meeting_id = ? AND left_at IS NULL",
        [room.meetingId]
      );
    } catch (err) {
      console.error("meeting_end DB err:", err.message);
    }
  });

  // Leave meeting
  socket.on("meeting_leave", async (data) => {
    const { meeting_code } = data || {};
    if (!meeting_code) return;

    const room = activeMeetingRooms.get(meeting_code);
    if (room && room.participants.has(socket.id)) {
      const p = room.participants.get(socket.id);
      room.participants.delete(socket.id);

      if (room.screenPresenter && room.screenPresenter.socketId === socket.id) {
        room.screenPresenter = null;
        io.to(`meeting_${meeting_code}`).emit("meeting_screen_share_status", {
          socket_id: socket.id,
          is_sharing: false,
        });
      }

      const roomName = `meeting_${meeting_code}`;
      socket.leave(roomName);

      socket.to(roomName).emit("meeting_user_left", {
        socket_id: socket.id,
        user_id: p.userId,
        guest_id: p.guestId || null,
        reason: "left",
      });

      updateParticipantDb(room.meetingId, p, "status = 'left', left_at = NOW()");

      if (room.participants.size === 0) {
        saveRoomTranscript(room, meeting_code).catch(err => console.error("saveRoomTranscript leave error:", err.message));
        activeMeetingRooms.delete(meeting_code);
        if (room.channelId) {
          io.to(`channel_${room.channelId}`).emit("meeting_channel_ended", {
            channel_id: Number(room.channelId),
            meeting_id: Number(room.meetingId),
            meeting_code: meeting_code,
          });

          const duration = room.createdAt ? Math.floor((Date.now() - new Date(room.createdAt).getTime()) / 1000) : 0;
          recordMeetingEndHistory({
            meetingId: room.meetingId,
            meetingCode: meeting_code,
            channelId: room.channelId,
            hostId: room.hostUserId,
            title: room.title,
            mode: room.meetingType,
            duration,
            io,
          }).catch(err => console.error("recordMeetingEndHistory auto-end error:", err.message));
        }
        db.promise().query(
          "UPDATE meetings SET status = 'ended', ended_at = NOW() WHERE meeting_code = ?",
          [meeting_code]
        ).catch(err => console.error("auto-end meeting DB err:", err.message));
      }
    }
  });
};

const saveRoomTranscript = async (room, meetingCode) => {
  if (!room || !room.transcriptSegments || room.transcriptSegments.length === 0) return;
  try {
    const fullText = room.transcriptSegments
      .map(s => `${s.speaker_name || "Speaker"}: ${s.text}`)
      .join("\n");
    const segmentsJson = JSON.stringify(room.transcriptSegments);

    await db.promise().query(
      `INSERT INTO meeting_transcripts (
        meeting_id, meeting_code, workspace_id, channel_id, transcript_text, segments, language
      ) VALUES (?, ?, ?, ?, ?, ?, 'en')
      ON DUPLICATE KEY UPDATE
        transcript_text = VALUES(transcript_text),
        segments = VALUES(segments),
        updated_at = CURRENT_TIMESTAMP`,
      [
        room.meetingId,
        meetingCode,
        room.workspaceId || 0,
        room.channelId || null,
        fullText,
        segmentsJson,
      ]
    );
  } catch (err) {
    console.error("Auto save meeting transcript error:", err.message);
  }
};

// Cleanup helper called on socket disconnect (with grace window for brief socket reconnects)
const handleMeetingDisconnect = async (io, socket) => {
  // Stop any active Deepgram session for this socket
  await stopDeepgramSession(socket.id).catch(() => {});

  for (const [code, room] of activeMeetingRooms.entries()) {
    if (room.participants.has(socket.id)) {
      const p = room.participants.get(socket.id);
      const disconnectedSocketId = socket.id;
      const graceKey = `${code}:${getParticipantIdentityKey(p)}`;

      if (pendingMeetingDisconnectTimers.has(graceKey)) {
        clearTimeout(pendingMeetingDisconnectTimers.get(graceKey));
      }

      const timer = setTimeout(() => {
        pendingMeetingDisconnectTimers.delete(graceKey);
        const latestRoom = activeMeetingRooms.get(code);
        if (!latestRoom || !latestRoom.participants.has(disconnectedSocketId)) return;

        latestRoom.participants.delete(disconnectedSocketId);

        if (latestRoom.screenPresenter && latestRoom.screenPresenter.socketId === disconnectedSocketId) {
          latestRoom.screenPresenter = null;
          io.to(`meeting_${code}`).emit("meeting_screen_share_status", {
            socket_id: disconnectedSocketId,
            is_sharing: false,
          });
        }

        const roomName = `meeting_${code}`;
        io.to(roomName).emit("meeting_user_left", {
          socket_id: disconnectedSocketId,
          user_id: p.userId,
          guest_id: p.guestId || null,
          reason: "disconnected",
        });

        updateParticipantDb(latestRoom.meetingId, p, "status = 'left', left_at = NOW()");

        if (latestRoom.participants.size === 0) {
          saveRoomTranscript(latestRoom, code).catch(err => console.error("saveRoomTranscript disconnect error:", err.message));
          activeMeetingRooms.delete(code);
          if (latestRoom.channelId) {
            io.to(`channel_${latestRoom.channelId}`).emit("meeting_channel_ended", {
              channel_id: Number(latestRoom.channelId),
              meeting_id: Number(latestRoom.meetingId),
              meeting_code: code,
            });

            const duration = latestRoom.createdAt ? Math.floor((Date.now() - new Date(latestRoom.createdAt).getTime()) / 1000) : 0;
            recordMeetingEndHistory({
              meetingId: latestRoom.meetingId,
              meetingCode: code,
              channelId: latestRoom.channelId,
              hostId: latestRoom.hostUserId,
              title: latestRoom.title,
              mode: latestRoom.meetingType,
              duration,
              io,
            }).catch(err => console.error("recordMeetingEndHistory disconnect error:", err.message));
          }
          db.promise().query(
            "UPDATE meetings SET status = 'ended', ended_at = NOW() WHERE meeting_code = ?",
            [code]
          ).catch(err => console.error("auto-end disconnect DB err:", err.message));
        }
      }, 4000);

      pendingMeetingDisconnectTimers.set(graceKey, timer);
    }
  }
};

module.exports = {
  meetingSocket,
  handleMeetingDisconnect,
  activeMeetingRooms,
  saveRoomTranscript,
};


