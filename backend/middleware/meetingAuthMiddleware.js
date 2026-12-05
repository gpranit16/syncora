const jwt = require("jsonwebtoken");

/**
 * Allows either an authenticated workspace user (Authorization: Bearer <jwt>)
 * OR a scoped guest meeting token (Authorization: Bearer <guest_jwt> or x-guest-meeting-token).
 */
const meetingAuthMiddleware = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    const guestHeader = req.headers["x-guest-meeting-token"];

    let token = null;
    if (authHeader && authHeader.startsWith("Bearer ")) {
      token = authHeader.split(" ")[1];
    } else if (typeof guestHeader === "string" && guestHeader.trim()) {
      token = guestHeader.trim();
    }

    if (!token) {
      return res.status(401).json({
        success: false,
        message: "Access denied. No token provided",
      });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    if (decoded && decoded.is_guest === true && decoded.guest_id && decoded.meeting_code) {
      req.guest = decoded;
      req.isGuestMeeting = true;
      return next();
    }

    req.user = decoded;
    req.isGuestMeeting = false;
    return next();
  } catch (error) {
    return res.status(401).json({
      success: false,
      message: "Invalid or expired token",
    });
  }
};

module.exports = meetingAuthMiddleware;
