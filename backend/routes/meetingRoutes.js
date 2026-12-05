const express = require("express");
const router = express.Router();
const authMiddleware = require("../middleware/authMiddleware");
const meetingAuthMiddleware = require("../middleware/meetingAuthMiddleware");
const {
  createMeeting,
  getActiveMeetingByChannel,
  getMeetingByCode,
  getPublicMeetingByCode,
  issueGuestMeetingToken,
  updateGuestAccess,
  endMeeting,
  inviteToMeeting,
  checkDeepgramDiagnostic,
  getIceServers,
} = require("../controllers/meetingController");
const {
  saveTranscript,
  getTranscript,
  generateSummary,
  getSummary,
  createTaskFromActionItem,
} = require("../controllers/meetingAIController");

router.post("/", authMiddleware, createMeeting);
router.post("/create", authMiddleware, createMeeting);
router.get("/channel/:channelId/active", authMiddleware, getActiveMeetingByChannel);
router.get("/public/:meetingCode", getPublicMeetingByCode);
router.post("/public/:meetingCode/guest-token", issueGuestMeetingToken);
router.get("/code/:meetingCode", meetingAuthMiddleware, getMeetingByCode);
router.patch("/:meetingCode/guest-access", authMiddleware, updateGuestAccess);
router.post("/:meetingId/end", authMiddleware, endMeeting);
router.post("/code/:meetingCode/end", authMiddleware, endMeeting);
router.post("/:meetingId/invite", authMiddleware, inviteToMeeting);
router.get("/ice-servers", meetingAuthMiddleware, getIceServers);
router.get("/diagnostic/deepgram", checkDeepgramDiagnostic);

// Meeting AI routes
router.post("/:meetingCode/transcript", authMiddleware, saveTranscript);
router.get("/:meetingCode/transcript", authMiddleware, getTranscript);
router.post("/:meetingCode/summary", authMiddleware, generateSummary);
router.get("/:meetingCode/summary", authMiddleware, getSummary);
router.post("/:meetingCode/action-items/convert-task", authMiddleware, createTaskFromActionItem);

module.exports = router;

