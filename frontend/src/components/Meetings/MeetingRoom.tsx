import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useMeeting, MeetingParticipantPeer } from '../../context/MeetingContext';
import { useAuth } from '../../context/AuthContext';
import {
  Mic,
  MicOff,
  Video,
  VideoOff,
  PhoneOff,
  Users,
  UserPlus,
  Copy,
  Check,
  Shield,
  Volume2,
  X,
  Search,
  CheckCircle2,
  Loader2,
  MonitorUp,
  MonitorOff,
  MessageSquare,
  Send,
  FileText,
  AlertCircle,
} from 'lucide-react';
import client from '../../api/client';
import { inviteToMeeting } from '../../api/meetings';
import { saveMeetingTranscript } from '../../api/meetingAI';
import {
  useDeepgramTranscription,
  DeepgramTranscriptEntry,
} from '../../hooks/useDeepgramTranscription';
import './MeetingRoom.css';

// Individual Participant Tile (Handles remote stream binding & audio playback)
const ParticipantTile: React.FC<{
  participant: MeetingParticipantPeer;
  stream?: MediaStream;
  isVideoMeeting: boolean;
  isHostUser: boolean;
  isPresenter?: boolean;
  onMute?: (socketId: string) => void;
  onUnmute?: (socketId: string) => void;
  onRemove?: (socketId: string) => void;
  onStopScreenShare?: (socketId: string) => void;
}> = ({
  participant,
  stream,
  isVideoMeeting,
  isHostUser,
  isPresenter,
  onMute,
  onUnmute,
  onRemove,
  onStopScreenShare,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const videoTracks = stream ? stream.getVideoTracks() : [];
  const hasLiveVideoTrack = videoTracks.length > 0 && videoTracks.some((t) => t.readyState === 'live');

  // Video is shown if we have a live video track OR remote participant has camera on with track
  const showVideo = isVideoMeeting && (hasLiveVideoTrack || (!participant.isCameraOff && videoTracks.length > 0));

  // Sync stream to video element whenever stream changes or mounts
  useEffect(() => {
    const videoEl = videoRef.current;
    if (videoEl && stream) {
      if (videoEl.srcObject !== stream) {
        videoEl.srcObject = stream;
      }
      videoEl.play().catch((err) => {
        console.warn('[WebRTC] Participant video play note:', err);
      });
    }
  }, [stream]);

  // Sync stream to audio element
  useEffect(() => {
    const audioEl = audioRef.current;
    if (audioEl && stream) {
      if (audioEl.srcObject !== stream) {
        audioEl.srcObject = stream;
      }
      audioEl.play().catch(() => {});
    }
  }, [stream]);

  return (
    <div className={`meeting-tile ${showVideo ? 'has-video' : 'avatar-only'} ${isPresenter ? 'is-presenter' : ''}`}>
      {/* Remote Audio Track */}
      <audio ref={audioRef} autoPlay playsInline />

      {/* Remote Video Track: ALWAYS in DOM like Google Meet & WhatsApp so pipeline stays hot */}
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        style={{ display: showVideo ? 'block' : 'none' }}
        onLoadedMetadata={(e) => {
          (e.target as HTMLVideoElement).play().catch(() => {});
        }}
        className="participant-video-elem"
      />

      {/* Avatar Display when video is not visible */}
      {!showVideo && (
        <div className="participant-avatar-container">
          <div className="participant-avatar-circle">
            {participant.userAvatar ? (
              <img src={participant.userAvatar} alt={participant.userName} />
            ) : (
              <span>{participant.userName ? participant.userName[0].toUpperCase() : 'U'}</span>
            )}
          </div>
        </div>
      )}

      {/* Tile Overlay Meta */}
      <div className="tile-overlay-bottom">
        <div className="tile-user-info">
          <span className="tile-user-name">{participant.userName}</span>
          {participant.role === 'host' && (
            <span className="tile-role-badge">
              <Shield size={10} /> Host
            </span>
          )}
          {isPresenter && (
            <span className="tile-presenting-badge">
              <MonitorUp size={10} /> Presenting
            </span>
          )}
        </div>

        <div className="tile-indicators">
          {participant.isMuted ? (
            <span className="tile-icon-indicator muted" title="Muted">
              <MicOff size={13} />
            </span>
          ) : (
            <span className="tile-icon-indicator unmuted" title="Speaking / Mic Active">
              <Volume2 size={13} />
            </span>
          )}
        </div>
      </div>

      {/* Host Quick Actions Menu on Hover */}
      {isHostUser && participant.role !== 'host' && (
        <div className="tile-host-controls">
          {isPresenter && onStopScreenShare && (
            <button
              className="tile-action-btn stop-share"
              onClick={() => onStopScreenShare(participant.socketId)}
              title="Stop participant's screen share"
            >
              <MonitorOff size={13} /> Stop Share
            </button>
          )}
          {participant.isMuted ? (
            onUnmute && (
              <button
                className="tile-action-btn unmute"
                onClick={() => onUnmute(participant.socketId)}
                title="Unmute participant"
              >
                <Mic size={13} /> Unmute
              </button>
            )
          ) : (
            onMute && (
              <button
                className="tile-action-btn"
                onClick={() => onMute(participant.socketId)}
                title="Mute participant"
              >
                <MicOff size={13} /> Mute
              </button>
            )
          )}
          {onRemove && (
            <button
              className="tile-action-btn remove"
              onClick={() => onRemove(participant.socketId)}
              title="Remove from meeting"
            >
              <X size={13} /> Remove
            </button>
          )}
        </div>
      )}
    </div>
  );
};

// Local Participant Tile (You)
const LocalTile: React.FC<{
  stream: MediaStream | null;
  userName: string;
  userAvatar?: string | null;
  isHost: boolean;
  isMuted: boolean;
  isCameraOff: boolean;
  isVideoMeeting: boolean;
  isScreenSharing?: boolean;
}> = ({ stream, userName, userAvatar, isHost, isMuted, isCameraOff, isVideoMeeting, isScreenSharing }) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const hasVideoTrack = Boolean(
    stream &&
    stream.getVideoTracks().length > 0 &&
    stream.getVideoTracks().some((t) => t.readyState === 'live' && t.enabled !== false)
  );

  const showVideo = isVideoMeeting && !isCameraOff && hasVideoTrack;

  const setLocalVideoNode = React.useCallback(
    (node: HTMLVideoElement | null) => {
      videoRef.current = node;
      if (node && stream && !isCameraOff) {
        if (node.srcObject !== stream) {
          node.srcObject = stream;
        }
        node.play().catch(() => {});
      }
    },
    [stream, isCameraOff]
  );

  useEffect(() => {
    if (videoRef.current && stream && showVideo) {
      if (videoRef.current.srcObject !== stream) {
        videoRef.current.srcObject = stream;
      }
      videoRef.current.play().catch(() => {});
    }
  }, [stream, showVideo]);

  return (
    <div className={`meeting-tile local-tile ${showVideo ? 'has-video' : 'avatar-only'} ${isScreenSharing ? 'is-presenter' : ''}`}>
      {showVideo ? (
        <video
          ref={setLocalVideoNode}
          autoPlay
          playsInline
          muted
          className="participant-video-elem mirrored"
        />
      ) : (
        <div className="participant-avatar-container">
          <div className="participant-avatar-circle local-avatar">
            {userAvatar ? (
              <img src={userAvatar} alt={userName} />
            ) : (
              <span>{userName ? userName[0].toUpperCase() : 'Y'}</span>
            )}
          </div>
        </div>
      )}

      <div className="tile-overlay-bottom">
        <div className="tile-user-info">
          <span className="tile-user-name">{userName} (You)</span>
          {isHost && (
            <span className="tile-role-badge">
              <Shield size={10} /> Host
            </span>
          )}
          {isScreenSharing && (
            <span className="tile-presenting-badge">
              <MonitorUp size={10} /> Presenting
            </span>
          )}
        </div>

        <div className="tile-indicators">
          {isMuted ? (
            <span className="tile-icon-indicator muted" title="Your mic is muted">
              <MicOff size={13} />
            </span>
          ) : (
            <span className="tile-icon-indicator unmuted" title="Your mic is active">
              <Mic size={13} />
            </span>
          )}
        </div>
      </div>
    </div>
  );
};

// Google Meet Spotlight Presentation View
const PresentationStage: React.FC<{
  stream?: MediaStream | null;
  presenterName: string;
  isLocalPresenter: boolean;
  isHostUser: boolean;
  targetSocketId?: string;
  onStopSelfSharing?: () => void;
  onHostStopSharing?: (socketId: string) => void;
}> = ({
  stream,
  presenterName,
  isLocalPresenter,
  isHostUser,
  targetSocketId,
  onStopSelfSharing,
  onHostStopSharing,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [, setTrackVersion] = useState(0);

  // Listen to track events on stream so adding/removing/unmuting video updates UI immediately
  useEffect(() => {
    if (!stream) return;
    const handleTrackUpdate = () => {
      setTrackVersion((v) => v + 1);
    };
    stream.addEventListener('addtrack', handleTrackUpdate);
    stream.addEventListener('removetrack', handleTrackUpdate);
    stream.getVideoTracks().forEach((track) => {
      track.addEventListener('unmute', handleTrackUpdate);
      track.addEventListener('mute', handleTrackUpdate);
      track.addEventListener('ended', handleTrackUpdate);
    });

    return () => {
      stream.removeEventListener('addtrack', handleTrackUpdate);
      stream.removeEventListener('removetrack', handleTrackUpdate);
      stream.getVideoTracks().forEach((track) => {
        track.removeEventListener('unmute', handleTrackUpdate);
        track.removeEventListener('mute', handleTrackUpdate);
        track.removeEventListener('ended', handleTrackUpdate);
      });
    };
  }, [stream]);

  const liveVideoTracks = stream ? stream.getVideoTracks().filter((t) => t.readyState === 'live') : [];
  const hasVideoTrack = liveVideoTracks.length > 0;

  // Callback ref ensures video element is assigned srcObject as soon as it mounts into DOM
  const setPresentationVideoNode = useCallback(
    (node: HTMLVideoElement | null) => {
      videoRef.current = node;
      if (node && stream) {
        if (node.srcObject !== stream) {
          node.srcObject = stream;
        }
        node.play().catch((err) => {
          console.warn('[ScreenShare] Presentation video play error:', err);
        });
      }
    },
    [stream]
  );

  useEffect(() => {
    const videoEl = videoRef.current;
    if (videoEl && stream && hasVideoTrack) {
      if (videoEl.srcObject !== stream) {
        videoEl.srcObject = stream;
      }
      videoEl.play().catch((err) => {
        console.warn('[ScreenShare] Presentation video play error:', err);
      });
    }
  }, [stream, hasVideoTrack]);

  return (
    <div className="presentation-spotlight-box">
      {/* Video element ALWAYS mounted in DOM so WebRTC decoder stays active and displays immediately */}
      <video
        ref={setPresentationVideoNode}
        autoPlay
        playsInline
        muted={isLocalPresenter}
        onLoadedMetadata={(e) => {
          (e.target as HTMLVideoElement).play().catch((err) => {
            console.warn('[ScreenShare] Presentation video metadata play error:', err);
          });
        }}
        className={`presentation-video-element ${hasVideoTrack ? 'active' : 'hidden'}`}
        style={{
          display: hasVideoTrack ? 'block' : 'none',
          width: '100%',
          height: '100%',
          objectFit: 'contain',
        }}
      />
      {!hasVideoTrack && (
        <div className="presentation-placeholder">
          <MonitorUp size={44} className="presentation-pulse-icon" />
          <h3>{isLocalPresenter ? 'You are sharing your screen' : `${presenterName} is sharing their screen`}</h3>
          <p>Connecting to live display stream...</p>
        </div>
      )}

      {/* Presentation Top Control Bar */}
      <div className="presentation-stage-header">
        <div className="presentation-presenter-pill">
          <MonitorUp size={14} className="screen-active-icon" />
          <span>{isLocalPresenter ? 'You are presenting to everyone' : `${presenterName} is presenting`}</span>
        </div>

        <div className="presentation-actions">
          {isLocalPresenter ? (
            <button
              className="stop-presenting-pill-btn"
              onClick={onStopSelfSharing}
              title="Stop sharing your screen"
            >
              <MonitorOff size={14} /> Stop Presenting
            </button>
          ) : (
            isHostUser && targetSocketId && (
              <button
                className="stop-presenting-pill-btn host-action"
                onClick={() => onHostStopSharing && onHostStopSharing(targetSocketId)}
                title="Stop participant's screen share (Host Control)"
              >
                <MonitorOff size={14} /> Stop Screen Share (Host)
              </button>
            )
          )}
        </div>
      </div>
    </div>
  );
};

export const MeetingRoom: React.FC = () => {
  const { user } = useAuth();
  const {
    meeting,
    meetingStatus,
    guestSession,
    allowGuests,
    localStream,
    remoteStreams,
    participants,
    isMuted,
    isCameraOff,
    isScreenSharing,
    isScreenShareLocked,
    screenPresenter,
    screenStream,
    mySocketId,
    meetingMessages,
    isHost,
    toggleMute,
    toggleCamera,
    startScreenShare,
    stopScreenShare,
    toggleScreenShareLock,
    toggleGuestAccess,
    hostStopParticipantScreenShare,
    sendMeetingChatMessage,
    leaveMeeting,
    endMeetingForEveryone,
    hostMuteParticipant,
    hostUnmuteParticipant,
    hostRemoveParticipant,
  } = useMeeting();

  const [copiedLink, setCopiedLink] = useState(false);
  const [showRoster, setShowRoster] = useState(false);
  const [showChat, setShowChat] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [callDuration, setCallDuration] = useState(0);

  // Transcript state — Map of speaker ID → { final entries } + interim per speaker
  // finalEntries: permanently committed transcript lines
  // interimMap: one interim entry per speaker (replaced on every interim update, cleared on final)
  const [finalTranscriptEntries, setFinalTranscriptEntries] = useState<DeepgramTranscriptEntry[]>([]);
  const [interimTranscriptMap, setInterimTranscriptMap] = useState<Map<string, DeepgramTranscriptEntry>>(new Map());
  const [transcriptionStatus, setTranscriptionStatus] = useState<'idle' | 'connecting' | 'active' | 'error' | 'muted'>('idle');
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);

  // In-Meeting Chat state
  const [chatInputText, setChatInputText] = useState('');
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const chatMessagesEndRef = useRef<HTMLDivElement | null>(null);

  // In-Meeting Invite state
  const [workspaceMembers, setWorkspaceMembers] = useState<any[]>([]);
  const [selectedInviteIds, setSelectedInviteIds] = useState<number[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [isInviting, setIsInviting] = useState(false);
  const [inviteSuccessMsg, setInviteSuccessMsg] = useState<string | null>(null);

  const isVideoMeeting = meeting ? (meeting.mode || meeting.meeting_type) === 'video' : true;
  const localUserName = user?.name || guestSession?.name || 'Guest';

  // Deepgram transcript callback — handles interim/final correctly
  const handleTranscriptUpdate = useCallback((entry: DeepgramTranscriptEntry) => {
    if (entry.isFinal) {
      // Commit to final entries and clear this speaker's interim
      setFinalTranscriptEntries((prev) => {
        // Avoid duplicate: check last entry from this speaker within 1.5s
        const now = new Date(entry.timestamp).getTime();
        const hasDup = prev.some(
          (e) =>
            e.speakerId === entry.speakerId &&
            e.text.toLowerCase() === entry.text.toLowerCase() &&
            Math.abs(new Date(e.timestamp).getTime() - now) < 1500
        );
        if (hasDup) return prev;
        return [...prev, { ...entry, id: `final_${Date.now()}_${Math.random()}` }];
      });
      setInterimTranscriptMap((prev) => {
        const updated = new Map(prev);
        updated.delete(entry.id); // entry.id is speaker_<userId>
        return updated;
      });
    } else {
      // Update/replace this speaker's interim result
      setInterimTranscriptMap((prev) => {
        const updated = new Map(prev);
        updated.set(entry.id, entry); // entry.id is speaker_<userId>
        return updated;
      });
    }
  }, []);

  const isInMeeting = meetingStatus === 'in_meeting';

  // Deepgram transcription hook — replaces old SpeechRecognition
  useDeepgramTranscription({
    localStream,
    meetingCode: meeting?.meeting_code,
    userId: user?.user_id,
    userName: localUserName,
    isMuted,
    isInMeeting,
    onTranscriptUpdate: handleTranscriptUpdate,
    onStatusChange: setTranscriptionStatus,
  });

  // Keep ref of finalTranscriptEntries for exit persistence
  const finalTranscriptEntriesRef = useRef<DeepgramTranscriptEntry[]>([]);
  finalTranscriptEntriesRef.current = finalTranscriptEntries;

  const persistTranscriptToDatabase = useCallback(async () => {
    if (!user) return;
    const entries = finalTranscriptEntriesRef.current;
    const code = meeting?.meeting_code;
    if (!code || entries.length === 0) return;

    try {
      const fullText = entries
        .map((e) => `${e.speakerName || 'Speaker'}: ${e.text}`)
        .join('\n');
      const segments = entries.map((e) => ({
        speaker_id: e.speakerId,
        speaker_name: e.speakerName,
        text: e.text,
        timestamp: e.timestamp,
        language: e.language || 'en',
      }));

      await saveMeetingTranscript(code, {
        transcript_text: fullText,
        segments,
        language: 'en',
      });
      console.log('[MeetingRoom] Successfully saved meeting transcript buffer to DB via API');
    } catch (err: any) {
      console.warn('[MeetingRoom] Note on saving transcript buffer:', err?.message || err);
    }
  }, [meeting?.meeting_code, user]);

  // Periodic incremental transcript persistence to TiDB
  useEffect(() => {
    if (finalTranscriptEntries.length === 0 || !meeting?.meeting_code) return;
    const timeout = setTimeout(() => {
      persistTranscriptToDatabase().catch(() => {});
    }, 4000);
    return () => clearTimeout(timeout);
  }, [finalTranscriptEntries.length, meeting?.meeting_code, persistTranscriptToDatabase]);

  const handleLeaveMeeting = async () => {
    await persistTranscriptToDatabase().catch(() => {});
    leaveMeeting();
  };

  const handleEndMeetingForEveryone = async () => {
    await persistTranscriptToDatabase().catch(() => {});
    await endMeetingForEveryone();
  };

  // Most recent spoken caption (interim preferred, or latest final if < 4s old)
  const activeInterimList = Array.from(interimTranscriptMap.values());
  const latestInterim = activeInterimList.length > 0 ? activeInterimList[activeInterimList.length - 1] : null;
  const latestFinal = finalTranscriptEntries.length > 0 ? finalTranscriptEntries[finalTranscriptEntries.length - 1] : null;
  const isLatestFinalRecent = latestFinal && (Date.now() - new Date(latestFinal.timestamp).getTime()) < 4000;
  const activeLiveCaption = latestInterim || (isLatestFinalRecent ? latestFinal : null);

  // Auto-scroll transcript
  useEffect(() => {
    if (showTranscript) {
      transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [finalTranscriptEntries, showTranscript]);

  // Meeting duration timer
  useEffect(() => {
    const timer = setInterval(() => {
      setCallDuration((prev) => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Track unread chat messages & auto-scroll
  useEffect(() => {
    if (showChat) {
      setUnreadChatCount(0);
      chatMessagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    } else if (meetingMessages.length > 0) {
      setUnreadChatCount((prev) => prev + 1);
    }
  }, [meetingMessages, showChat]);

  // Reset unread counter when opening chat
  const handleToggleChat = () => {
    const nextState = !showChat;
    setShowChat(nextState);
    if (nextState) {
      setUnreadChatCount(0);
      setShowRoster(false); // Clean panel toggle
    }
  };

  const handleToggleRoster = () => {
    const nextState = !showRoster;
    setShowRoster(nextState);
    if (nextState) {
      setShowChat(false);
      setShowTranscript(false);
    }
  };

  const handleToggleTranscript = () => {
    const nextState = !showTranscript;
    setShowTranscript(nextState);
    if (nextState) {
      setShowChat(false);
      setShowRoster(false);
    }
  };

  const handleSendChatMessage = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!chatInputText.trim()) return;
    sendMeetingChatMessage(chatInputText);
    setChatInputText('');
  };

  const meetingCodeRef = useRef<string | null>(null);
  meetingCodeRef.current = meeting?.meeting_code || null;

  const userRef = useRef(user);
  userRef.current = user;

  // (Old SpeechRecognition refs removed — replaced by useDeepgramTranscription hook)

  const formatDuration = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const formatMessageTime = (isoString?: string) => {
    if (!isoString) return '';
    try {
      const d = new Date(isoString);
      return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    } catch {
      return '';
    }
  };

  const handleCopyLink = () => {
    if (!meeting) return;
    const url = `${window.location.origin}/meet/${meeting.meeting_code}`;
    navigator.clipboard.writeText(url);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 2000);
  };

  // Load workspace members for invite modal (authenticated workspace users only)
  useEffect(() => {
    if (showInviteModal && meeting?.workspace_id && user) {
      client
        .get(`/workspaces/${meeting.workspace_id}/members`)
        .then((res) => {
          const members = res.data.members || res.data.data || [];
          setWorkspaceMembers(members);
        })
        .catch((err) => console.error('Failed to load workspace members:', err));
    }
  }, [showInviteModal, meeting?.workspace_id, user]);

  const handleSendInvites = async () => {
    if (!meeting || selectedInviteIds.length === 0) return;
    setIsInviting(true);
    setInviteSuccessMsg(null);

    try {
      await inviteToMeeting(meeting.meeting_id, selectedInviteIds);
      setInviteSuccessMsg('Invitations sent!');
      setSelectedInviteIds([]);
      setTimeout(() => {
        setShowInviteModal(false);
        setInviteSuccessMsg(null);
      }, 1500);
    } catch (err) {
      console.error('Failed to invite:', err);
    } finally {
      setIsInviting(false);
    }
  };

  const participantsList = Array.from(participants.values());
  const totalCount = participantsList.length + 1; // +1 for local user

  // Determine if this client instance is the active presenter
  const isLocalPresenter = isScreenSharing || Boolean(screenPresenter && mySocketId && screenPresenter.socketId === mySocketId);

  // Determine presenter socket ID for remote stream lookup (match socketId first, then participant list if needed)
  const presenterSocketId = screenPresenter
    ? (screenPresenter.socketId && screenPresenter.socketId !== mySocketId
        ? screenPresenter.socketId
        : (participantsList.find((p) => p.userId === screenPresenter.userId && p.socketId !== mySocketId)?.socketId || screenPresenter.socketId))
    : null;

  const activePresentationStream = isLocalPresenter
    ? (screenStream || localStream)
    : (presenterSocketId ? remoteStreams.get(presenterSocketId) : null);

  return (
    <div className="meeting-room-container">
      {/* Top Header Bar */}
      <header className="meeting-header-bar">
        <div className="header-left">
          <h2 className="meeting-title">{meeting?.title || 'Syncora Meeting'}</h2>
          <span className={`meeting-mode-pill ${isVideoMeeting ? 'video' : 'voice'}`}>
            {isVideoMeeting ? <Video size={12} /> : <Mic size={12} />}
            {isVideoMeeting ? 'Video' : 'Voice'}
          </span>
          <span className="meeting-timer-badge">{formatDuration(callDuration)}</span>

          {screenPresenter && (
            <span className="meeting-presenting-pill">
              <MonitorUp size={12} />
              {isLocalPresenter ? 'You are sharing screen' : `${screenPresenter.userName} is presenting`}
            </span>
          )}
        </div>

        <div className="header-right">
          <button className="copy-code-btn" onClick={handleCopyLink}>
            {copiedLink ? <Check size={14} className="copied-icon" /> : <Copy size={14} />}
            <span>{copiedLink ? 'Link Copied' : meeting?.meeting_code}</span>
          </button>

          {/* Chat Toggle Header Button */}
          <button
            className={`roster-toggle-btn ${showChat ? 'active' : ''}`}
            onClick={handleToggleChat}
            title="In-call messages"
          >
            <MessageSquare size={16} />
            {unreadChatCount > 0 && <span className="participant-count-badge chat-unread">{unreadChatCount}</span>}
          </button>

          {/* Participants Toggle Header Button */}
          <button
            className={`roster-toggle-btn ${showRoster ? 'active' : ''}`}
            onClick={handleToggleRoster}
            title="Toggle Participants"
          >
            <Users size={16} />
            <span className="participant-count-badge">{totalCount}</span>
          </button>
        </div>
      </header>

      {/* Main Stage Layout */}
      <main className="meeting-stage-layout">
        {screenPresenter ? (
          /* Spotlight Presentation View Mode */
          <div className="presentation-layout-container">
            <div className="presentation-main-stage">
              <PresentationStage
                stream={activePresentationStream}
                presenterName={screenPresenter.userName}
                isLocalPresenter={isLocalPresenter}
                isHostUser={isHost}
                targetSocketId={screenPresenter.socketId}
                onStopSelfSharing={stopScreenShare}
                onHostStopSharing={hostStopParticipantScreenShare}
              />
            </div>

            {/* Participant Filmstrip alongside Presentation */}
            <div className="presentation-filmstrip">
              <LocalTile
                stream={localStream}
                userName={localUserName}
                userAvatar={(user as any)?.avatar || null}
                isHost={isHost}
                isMuted={isMuted}
                isCameraOff={isCameraOff}
                isVideoMeeting={isVideoMeeting}
                isScreenSharing={isLocalPresenter}
              />

              {participantsList.map((peer) => (
                <ParticipantTile
                  key={peer.socketId}
                  participant={peer}
                  stream={remoteStreams.get(peer.socketId)}
                  isVideoMeeting={isVideoMeeting}
                  isHostUser={isHost}
                  isPresenter={screenPresenter?.socketId === peer.socketId}
                  onMute={hostMuteParticipant}
                  onUnmute={hostUnmuteParticipant}
                  onRemove={hostRemoveParticipant}
                  onStopScreenShare={hostStopParticipantScreenShare}
                />
              ))}
            </div>
          </div>
        ) : (
          /* Standard Multi-Participant Grid Mode */
          <div className={`meeting-tiles-grid grid-count-${Math.min(totalCount, 12)}`}>
            {/* Local User Tile */}
            <LocalTile
              stream={localStream}
              userName={localUserName}
              userAvatar={(user as any)?.avatar || null}
              isHost={isHost}
              isMuted={isMuted}
              isCameraOff={isCameraOff}
              isVideoMeeting={isVideoMeeting}
              isScreenSharing={isScreenSharing}
            />

            {/* Remote Participants Tiles */}
            {participantsList.map((peer) => (
              <ParticipantTile
                key={peer.socketId}
                participant={peer}
                stream={remoteStreams.get(peer.socketId)}
                isVideoMeeting={isVideoMeeting}
                isHostUser={isHost}
                isPresenter={false}
                onMute={hostMuteParticipant}
                onUnmute={hostUnmuteParticipant}
                onRemove={hostRemoveParticipant}
                onStopScreenShare={hostStopParticipantScreenShare}
              />
            ))}
          </div>
        )}

        {/* In-Meeting Chat Drawer (Google Meet style) */}
        {showChat && (
          <aside className="meeting-chat-sidebar">
            <div className="chat-sidebar-header">
              <div className="chat-title-group">
                <MessageSquare size={16} />
                <div>
                  <h3>In-call messages</h3>
                  <span className="chat-disclaimer">Messages are visible to participants in this call</span>
                </div>
              </div>
              <button className="roster-close-btn" onClick={() => setShowChat(false)}>
                <X size={16} />
              </button>
            </div>

            <div className="chat-messages-container">
              {meetingMessages.length === 0 ? (
                <div className="chat-empty-state">
                  <MessageSquare size={32} className="chat-empty-icon" />
                  <p className="chat-empty-text">No messages yet</p>
                  <span>Send a message to everyone in the call.</span>
                </div>
              ) : (
                meetingMessages.map((msg) => {
                  const isMine = Boolean(
                    (user && msg.sender_id === user.user_id) ||
                    (!user && guestSession && msg.sender_guest_id === guestSession.guest_id)
                  );

                  return (
                    <div key={msg.message_id} className={`chat-message-item ${isMine ? 'mine' : ''}`}>
                      <div className="chat-msg-header">
                        <div className="chat-msg-sender-info">
                          <span className="chat-sender-name">{msg.sender_name}</span>
                          {isMine && <span className="chat-tag-badge you">You</span>}
                          {msg.is_host && <span className="chat-tag-badge host">Host</span>}
                          {msg.is_guest && !isMine && <span className="chat-tag-badge guest">Guest</span>}
                        </div>
                        <span className="chat-msg-time">{formatMessageTime(msg.created_at)}</span>
                      </div>
                      <div className="chat-msg-bubble">
                        <p>{msg.text}</p>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={chatMessagesEndRef} />
            </div>

            <form className="chat-input-form" onSubmit={handleSendChatMessage}>
              <input
                type="text"
                placeholder="Send a message to everyone..."
                value={chatInputText}
                onChange={(e) => setChatInputText(e.target.value)}
                maxLength={500}
              />
              <button
                type="submit"
                className="chat-send-btn"
                disabled={!chatInputText.trim()}
                title="Send message"
              >
                <Send size={15} />
              </button>
            </form>
          </aside>
        )}

        {/* Participants Sidebar / Roster */}
        {showRoster && (
          <aside className="meeting-roster-sidebar">
            <div className="roster-header">
              <div className="roster-title-group">
                <Users size={16} />
                <h3>Participants ({totalCount})</h3>
              </div>
              <button className="roster-close-btn" onClick={() => setShowRoster(false)}>
                <X size={16} />
              </button>
            </div>

            {/* Host Meeting Controls */}
            {isHost && (
              <>
                <div className="roster-host-controls-banner">
                  <div className="host-control-label-group">
                    <span className="host-control-heading">Participant Screen Sharing</span>
                    <span className="host-control-subtext">
                      {isScreenShareLocked ? 'Only host can present' : 'Everyone can share screen'}
                    </span>
                  </div>
                  <label className="syncora-toggle-switch" title="Toggle screen sharing permission for participants">
                    <input
                      type="checkbox"
                      checked={!isScreenShareLocked}
                      onChange={(e) => toggleScreenShareLock(!e.target.checked)}
                    />
                    <span className="syncora-toggle-slider" />
                  </label>
                </div>

                <div className="roster-host-controls-banner">
                  <div className="host-control-label-group">
                    <span className="host-control-heading">Allow Guests (No Account)</span>
                    <span className="host-control-subtext">
                      {allowGuests
                        ? 'Anyone with link/code can join'
                        : 'Locked to members (current guests stay)'}
                    </span>
                  </div>
                  <label className="syncora-toggle-switch" title="Toggle guest joining without an account">
                    <input
                      type="checkbox"
                      checked={allowGuests}
                      onChange={(e) => toggleGuestAccess(e.target.checked)}
                    />
                    <span className="syncora-toggle-slider" />
                  </label>
                </div>
              </>
            )}

            <div className="roster-list">
              {/* Local User in Roster */}
              <div className="roster-item local-roster-item">
                <div className="roster-avatar">
                  {(user as any)?.avatar ? (
                    <img src={(user as any).avatar} alt={localUserName} />
                  ) : (
                    <span>{localUserName[0].toUpperCase()}</span>
                  )}
                </div>
                <div className="roster-user-details">
                  <span className="roster-name">{localUserName} (You)</span>
                  {isHost && <span className="roster-role-tag host">Host</span>}
                  {!user && <span className="roster-role-tag guest">Guest</span>}
                  {isScreenSharing && <span className="roster-role-tag presenting">Sharing</span>}
                </div>
                <div className="roster-status-icons">
                  {isMuted ? <MicOff size={14} className="muted-icon" /> : <Mic size={14} />}
                  {isVideoMeeting && (isCameraOff ? <VideoOff size={14} className="muted-icon" /> : <Video size={14} />)}
                </div>
              </div>

              {/* Remote Participants in Roster */}
              {participantsList.map((peer) => {
                const isPeerPresenting = screenPresenter?.socketId === peer.socketId;

                return (
                  <div key={peer.socketId} className="roster-item">
                    <div className="roster-avatar">
                      {peer.userAvatar ? (
                        <img src={peer.userAvatar} alt={peer.userName} />
                      ) : (
                        <span>{peer.userName ? peer.userName[0].toUpperCase() : 'U'}</span>
                      )}
                    </div>
                    <div className="roster-user-details">
                      <span className="roster-name">{peer.userName}</span>
                      {peer.role === 'host' && <span className="roster-role-tag host">Host</span>}
                      {peer.isGuest && <span className="roster-role-tag guest">Guest</span>}
                      {isPeerPresenting && <span className="roster-role-tag presenting">Sharing</span>}
                    </div>
                    <div className="roster-status-icons">
                      {peer.isMuted ? <MicOff size={14} className="muted-icon" /> : <Mic size={14} />}
                      {isVideoMeeting && (peer.isCameraOff ? <VideoOff size={14} className="muted-icon" /> : <Video size={14} />)}
                    </div>

                    {/* Host Action Controls in Roster */}
                    {isHost && peer.role !== 'host' && (
                      <div className="roster-host-actions">
                        {isPeerPresenting && (
                          <button
                            className="roster-action-btn stop-share"
                            onClick={() => hostStopParticipantScreenShare(peer.socketId)}
                            title="Stop screen share"
                          >
                            <MonitorOff size={13} />
                          </button>
                        )}
                        {peer.isMuted ? (
                          <button
                            className="roster-action-btn unmute"
                            onClick={() => hostUnmuteParticipant(peer.socketId)}
                            title="Unmute user"
                          >
                            <Mic size={13} />
                          </button>
                        ) : (
                          <button
                            className="roster-action-btn"
                            onClick={() => hostMuteParticipant(peer.socketId)}
                            title="Mute user"
                          >
                            <MicOff size={13} />
                          </button>
                        )}
                        <button
                          className="roster-action-btn remove"
                          onClick={() => hostRemoveParticipant(peer.socketId)}
                          title="Remove user"
                        >
                          <X size={13} />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {user && (
              <div className="roster-footer">
                <button className="roster-invite-btn" onClick={() => setShowInviteModal(true)}>
                  <UserPlus size={15} /> Invite People
                </button>
              </div>
            )}
          </aside>
        )}

        {/* Live Transcript Sidebar (Deepgram Real-Time) */}
        {showTranscript && (
          <aside className="meeting-chat-sidebar transcript-sidebar">
            <div className="chat-sidebar-header">
              <div className="chat-title-group">
                <FileText size={16} />
                <div>
                  <h3>Live Transcript</h3>
                  <span className="chat-disclaimer">
                    {transcriptionStatus === 'active' && (
                      <span style={{ color: '#22c55e', display: 'flex', alignItems: 'center', gap: 4 }}>
                        <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#22c55e', display: 'inline-block', animation: 'pulse 1.5s infinite' }} />
                        Live Transcription
                      </span>
                    )}
                    {transcriptionStatus === 'connecting' && 'Connecting to transcription...'}
                    {transcriptionStatus === 'muted' && 'Transcription paused (muted)'}
                    {transcriptionStatus === 'error' && (
                      <span style={{ color: '#ef4444', display: 'flex', alignItems: 'center', gap: 4 }}>
                        <AlertCircle size={12} /> Microphone access needed
                      </span>
                    )}
                    {transcriptionStatus === 'idle' && 'Waiting to start...'}
                  </span>
                </div>
              </div>
              <button className="roster-close-btn" onClick={() => setShowTranscript(false)}>
                <X size={16} />
              </button>
            </div>

            <div className="chat-messages-container">
              {finalTranscriptEntries.length === 0 && interimTranscriptMap.size === 0 ? (
                <div className="chat-empty-state">
                  <FileText size={32} className="chat-empty-icon" />
                  <p className="chat-empty-text">No transcript yet</p>
                  <span>Speak to start live transcription.</span>
                </div>
              ) : (
                <>
                  {/* Final committed transcript entries */}
                  {finalTranscriptEntries.map((entry) => (
                    <div key={entry.id} className="chat-message-item transcript-entry-final">
                      <div className="chat-msg-header">
                        <div className="chat-msg-sender-info">
                          <span className="chat-sender-name">{entry.speakerName}</span>
                          {Boolean(user && entry.speakerId === user.user_id) && (
                            <span className="chat-tag-badge you">You</span>
                          )}
                        </div>
                        <span className="chat-msg-time">{formatMessageTime(entry.timestamp)}</span>
                      </div>
                      <div className="chat-msg-bubble">
                        <p>{entry.text}</p>
                      </div>
                    </div>
                  ))}

                  {/* Interim results per speaker (replace on each update) */}
                  {Array.from(interimTranscriptMap.values()).map((entry) => (
                    <div key={entry.id} className="chat-message-item transcript-entry-interim">
                      <div className="chat-msg-header">
                        <div className="chat-msg-sender-info">
                          <span className="chat-sender-name">{entry.speakerName}</span>
                          {Boolean(user && entry.speakerId === user.user_id) && (
                            <span className="chat-tag-badge you">You</span>
                          )}
                        </div>
                        <span className="chat-msg-time" style={{ opacity: 0.5 }}>live...</span>
                      </div>
                      <div className="chat-msg-bubble transcript-interim-bubble">
                        <p style={{ opacity: 0.7, fontStyle: 'italic' }}>{entry.text}</p>
                      </div>
                    </div>
                  ))}
                </>
              )}
              <div ref={transcriptEndRef} />
            </div>
          </aside>
        )}
      </main>

      {/* Live Floating Caption / Subtitle (Google Meet Style) */}
      {activeLiveCaption && !showTranscript && (
        <div className="meeting-floating-caption-container">
          <div className="meeting-floating-caption-pill">
            <span className="caption-dot-pulse" />
            <span className="caption-speaker">{activeLiveCaption.speakerName}:</span>
            <span className="caption-text">{activeLiveCaption.text}</span>
          </div>
        </div>
      )}

      {/* Floating Bottom Controls Dock (Google Meet Style) */}
      <footer className="meeting-controls-dock" role="toolbar" aria-label="Meeting controls">
        <div className="dock-actions-row">
          {/* Mic Toggle */}
          <button
            type="button"
            className={`dock-btn ${isMuted ? 'danger-active' : ''}`}
            onClick={toggleMute}
            title={isMuted ? 'Unmute microphone' : 'Mute microphone'}
            aria-label={isMuted ? 'Unmute microphone' : 'Mute microphone'}
          >
            {isMuted ? <MicOff size={19} /> : <Mic size={19} />}
            <span className="dock-btn-label">{isMuted ? 'Unmute' : 'Mute'}</span>
          </button>

          {/* Camera Toggle (Video meeting only) */}
          {isVideoMeeting && (
            <button
              type="button"
              className={`dock-btn ${isCameraOff ? 'danger-active' : ''}`}
              onClick={toggleCamera}
              title={isCameraOff ? 'Turn on camera' : 'Turn off camera'}
              aria-label={isCameraOff ? 'Turn on camera' : 'Turn off camera'}
            >
              {isCameraOff ? <VideoOff size={19} /> : <Video size={19} />}
              <span className="dock-btn-label">{isCameraOff ? 'Start Video' : 'Stop Video'}</span>
            </button>
          )}

          {/* Live Screen Share Toggle Button (Both Video & Voice meets) */}
          <button
            type="button"
            className={`dock-btn ${isScreenSharing ? 'screen-share-active' : ''} ${isScreenShareLocked && !isHost && !isScreenSharing ? 'disabled-control' : ''}`}
            onClick={isScreenSharing ? stopScreenShare : startScreenShare}
            disabled={isScreenShareLocked && !isHost && !isScreenSharing}
            title={
              isScreenSharing
                ? 'Stop sharing screen'
                : isScreenShareLocked && !isHost
                ? 'Screen sharing is disabled by the host'
                : 'Share entire screen or window'
            }
            aria-label={isScreenSharing ? 'Stop sharing screen' : 'Share screen'}
          >
            {isScreenSharing ? <MonitorOff size={19} /> : <MonitorUp size={19} />}
            <span className="dock-btn-label">{isScreenSharing ? 'Stop Share' : 'Share Screen'}</span>
          </button>

          {/* In-Meeting Chat Toggle Button */}
          <button
            type="button"
            className={`dock-btn ${showChat ? 'active' : ''}`}
            onClick={handleToggleChat}
            title="In-call chat"
            aria-label="In-call chat"
          >
            <div className="dock-icon-with-badge">
              <MessageSquare size={19} />
              {unreadChatCount > 0 && <span className="dock-badge chat-badge">{unreadChatCount}</span>}
            </div>
            <span className="dock-btn-label">Chat</span>
          </button>

          {/* Participants Toggle */}
          <button
            type="button"
            className={`dock-btn ${showRoster ? 'active' : ''}`}
            onClick={handleToggleRoster}
            title="Participants"
            aria-label="Participants list"
          >
            <div className="dock-icon-with-badge">
              <Users size={19} />
              <span className="dock-badge">{totalCount}</span>
            </div>
            <span className="dock-btn-label">People</span>
          </button>

          {/* Live Transcript Toggle Button */}
          <button
            type="button"
            className={`dock-btn ${showTranscript ? 'active' : ''}`}
            onClick={handleToggleTranscript}
            title="Live transcript (Deepgram Nova-3)"
            aria-label="Live transcript"
          >
            <div className="dock-icon-with-badge">
              <FileText size={19} />
              {transcriptionStatus === 'active' && (
                <span
                  className="dock-badge"
                  style={{
                    background: '#22c55e',
                    minWidth: 8,
                    height: 8,
                    borderRadius: '50%',
                    padding: 0,
                    top: -2,
                    right: -2,
                  }}
                />
              )}
            </div>
            <span className="dock-btn-label">Transcript</span>
          </button>

          {/* Invite Button (workspace members only; guests can copy link from header) */}
          {user && (
            <button
              type="button"
              className="dock-btn invite-btn-dock"
              onClick={() => setShowInviteModal(true)}
              title="Invite participants"
              aria-label="Invite participants"
            >
              <UserPlus size={19} />
              <span className="dock-btn-label">Invite</span>
            </button>
          )}

          {/* Leave Meeting (Cut Call) */}
          <button
            type="button"
            className="dock-btn leave-btn"
            onClick={handleLeaveMeeting}
            title="Leave / Cut Call"
            aria-label="Leave meeting"
          >
            <PhoneOff size={19} />
            <span className="leave-text">Leave</span>
          </button>

          {/* Host End for Everyone */}
          {isHost && (
            <button
              type="button"
              className="dock-btn end-all-btn"
              onClick={handleEndMeetingForEveryone}
              title="End meeting for all participants"
              aria-label="End meeting for all"
            >
              <Shield size={16} />
              <span className="end-text">End All</span>
            </button>
          )}
        </div>
      </footer>

      {/* In-Meeting Invite Modal */}
      {showInviteModal && (
        <div className="meeting-modal-backdrop" onClick={() => setShowInviteModal(false)}>
          <div className="meeting-modal-content invite-modal-content" onClick={(e) => e.stopPropagation()}>
            <div className="meeting-modal-header">
              <div className="meeting-modal-title-group">
                <div className="meeting-modal-icon-badge">
                  <UserPlus size={20} />
                </div>
                <div>
                  <h3>Invite Participants</h3>
                  <p className="meeting-modal-subtitle">Add members to this active meeting</p>
                </div>
              </div>
              <button className="meeting-modal-close" onClick={() => setShowInviteModal(false)}>
                <X size={18} />
              </button>
            </div>

            {inviteSuccessMsg && <div className="invite-success-banner">{inviteSuccessMsg}</div>}

            <div className="invite-share-link-box">
              <div className="share-link-info">
                <span className="share-link-label">Share link with teammates:</span>
                <code className="share-link-url">{window.location.origin}/meet/{meeting?.meeting_code}</code>
              </div>
              <button className="meeting-btn-secondary share-copy-btn" onClick={handleCopyLink}>
                {copiedLink ? <Check size={14} /> : <Copy size={14} />}
                {copiedLink ? 'Copied' : 'Copy'}
              </button>
            </div>

            <div className="invite-search-box">
              <Search size={16} className="search-icon" />
              <input
                type="text"
                placeholder="Search workspace members..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>

            <div className="invite-members-list">
              {workspaceMembers
                .filter(
                  (m) =>
                    m.user_id !== user?.user_id &&
                    (m.name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
                      m.email?.toLowerCase().includes(searchQuery.toLowerCase()))
                )
                .map((m) => {
                  const isSelected = selectedInviteIds.includes(m.user_id);
                  const isAlreadyInMeeting = participantsList.some((p) => p.userId === m.user_id);

                  return (
                    <div
                      key={m.user_id}
                      className={`invite-member-item ${isSelected ? 'selected' : ''} ${isAlreadyInMeeting ? 'in-meeting' : ''}`}
                      onClick={() => {
                        if (isAlreadyInMeeting) return;
                        if (isSelected) {
                          setSelectedInviteIds(selectedInviteIds.filter((id) => id !== m.user_id));
                        } else {
                          setSelectedInviteIds([...selectedInviteIds, m.user_id]);
                        }
                      }}
                    >
                      <div className="member-avatar-circle">
                        {m.avatar ? <img src={m.avatar} alt={m.name} /> : <span>{m.name ? m.name[0].toUpperCase() : 'U'}</span>}
                      </div>
                      <div className="member-meta">
                        <span className="member-name">{m.name}</span>
                        <span className="member-email">{m.email}</span>
                      </div>

                      {isAlreadyInMeeting ? (
                        <span className="already-joined-badge">In Call</span>
                      ) : (
                        <div className={`checkbox-circle ${isSelected ? 'checked' : ''}`}>
                          {isSelected && <CheckCircle2 size={16} />}
                        </div>
                      )}
                    </div>
                  );
                })}
            </div>

            <div className="meeting-modal-actions">
              <button
                type="button"
                className="meeting-btn-secondary"
                onClick={() => setShowInviteModal(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="meeting-btn-primary"
                onClick={handleSendInvites}
                disabled={isInviting || selectedInviteIds.length === 0}
              >
                {isInviting ? (
                  <>
                    <Loader2 size={16} className="spin-icon" /> Sending...
                  </>
                ) : (
                  `Invite (${selectedInviteIds.length})`
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
