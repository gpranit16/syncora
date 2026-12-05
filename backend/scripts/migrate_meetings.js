const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });
const defaultDb = require("../config/db");

const ensureMeetingGuestSchema = async (db = defaultDb) => {
  try {
    const [meetingCols] = await db.promise().query(`
      SELECT COLUMN_NAME
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'meetings'
        AND COLUMN_NAME = 'allow_guests'
    `);
    if (meetingCols.length === 0) {
      await db.promise().query(`
        ALTER TABLE meetings
        ADD COLUMN allow_guests BOOLEAN NOT NULL DEFAULT TRUE
      `);
      console.log("Added 'allow_guests' column to 'meetings' table.");
    }
  } catch (err) {
    console.warn("Notice checking meetings.allow_guests column:", err.message);
  }

  try {
    const [mpCols] = await db.promise().query(`
      SELECT COLUMN_NAME, IS_NULLABLE
      FROM INFORMATION_SCHEMA.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND TABLE_NAME = 'meeting_participants'
        AND COLUMN_NAME IN ('user_id', 'guest_id', 'guest_name')
    `);

    const userIdCol = mpCols.find((c) => c.COLUMN_NAME === "user_id");
    const hasGuestId = mpCols.some((c) => c.COLUMN_NAME === "guest_id");
    const hasGuestName = mpCols.some((c) => c.COLUMN_NAME === "guest_name");

    if (userIdCol && userIdCol.IS_NULLABLE === "NO") {
      await db.promise().query(`
        ALTER TABLE meeting_participants
        MODIFY COLUMN user_id INT NULL DEFAULT NULL
      `);
      console.log("Updated 'meeting_participants.user_id' to allow NULL for guests.");
    }

    if (!hasGuestId) {
      await db.promise().query(`
        ALTER TABLE meeting_participants
        ADD COLUMN guest_id VARCHAR(64) NULL DEFAULT NULL
      `);
      await db.promise().query(`
        ALTER TABLE meeting_participants
        ADD INDEX idx_mp_guest (guest_id)
      `).catch((idxErr) => {
        if (!String(idxErr.message || "").includes("Duplicate key name")) {
          throw idxErr;
        }
      });
      console.log("Added 'guest_id' column to 'meeting_participants' table.");
    }

    if (!hasGuestName) {
      await db.promise().query(`
        ALTER TABLE meeting_participants
        ADD COLUMN guest_name VARCHAR(120) NULL DEFAULT NULL
      `);
      console.log("Added 'guest_name' column to 'meeting_participants' table.");
    }
  } catch (err) {
    console.warn("Notice checking meeting_participants guest columns:", err.message);
  }
};

const run = async () => {
  console.log("Running Phase 2 Meetings database migrations on TiDB...");

  // 1. Create meetings table
  await defaultDb.promise().query(`
    CREATE TABLE IF NOT EXISTS meetings (
      meeting_id INT AUTO_INCREMENT PRIMARY KEY,
      meeting_code VARCHAR(64) UNIQUE NOT NULL,
      workspace_id INT NOT NULL,
      channel_id INT NULL DEFAULT NULL,
      host_id INT NOT NULL,
      title VARCHAR(255) NOT NULL,
      mode ENUM('voice', 'video') NOT NULL DEFAULT 'video',
      status ENUM('active', 'ended') NOT NULL DEFAULT 'active',
      allow_guests BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      ended_at TIMESTAMP NULL DEFAULT NULL,
      INDEX idx_meetings_code (meeting_code),
      INDEX idx_meetings_workspace (workspace_id),
      INDEX idx_meetings_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
  console.log("Checked/created 'meetings' table.");

  // 2. Create meeting_participants table
  await defaultDb.promise().query(`
    CREATE TABLE IF NOT EXISTS meeting_participants (
      participant_id INT AUTO_INCREMENT PRIMARY KEY,
      meeting_id INT NOT NULL,
      user_id INT NULL DEFAULT NULL,
      guest_id VARCHAR(64) NULL DEFAULT NULL,
      guest_name VARCHAR(120) NULL DEFAULT NULL,
      role ENUM('host', 'participant') NOT NULL DEFAULT 'participant',
      status ENUM('connected', 'left', 'removed') NOT NULL DEFAULT 'connected',
      is_muted BOOLEAN NOT NULL DEFAULT FALSE,
      is_camera_off BOOLEAN NOT NULL DEFAULT FALSE,
      joined_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      left_at TIMESTAMP NULL DEFAULT NULL,
      INDEX idx_mp_meeting (meeting_id),
      INDEX idx_mp_user (user_id),
      INDEX idx_mp_guest (guest_id),
      INDEX idx_mp_status (status)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
  `);
  console.log("Checked/created 'meeting_participants' table.");

  await ensureMeetingGuestSchema(defaultDb);

  console.log("MEETINGS MIGRATION COMPLETED SUCCESSFULLY");
  await defaultDb.close().catch(() => {});
  process.exit(0);
};

if (require.main === module) {
  run().catch(async (err) => {
    console.error("Migration failed:", err.message);
    await defaultDb.close().catch(() => {});
    process.exit(1);
  });
}

module.exports = { ensureMeetingGuestSchema };
