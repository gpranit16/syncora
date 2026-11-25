const db = require("../config/db");

const globalSearch = async (req, res) => {
  try {
    const searchText = req.query.q;

    if (!searchText || !searchText.trim()) {
      return res.status(400).json({
        success: false,
        message: "Search keyword is required",
      });
    }

    const keyword = `%${searchText.trim()}%`;
    const connection = db.promise();

    const [[users], [messages], [tasks], [channels]] = await Promise.all([
      connection.query(
        `SELECT user_id, name, email, avatar_url, is_online, last_seen
         FROM users
         WHERE name LIKE ? OR email LIKE ?
         LIMIT 25`,
        [keyword, keyword]
      ),
      connection.query(
        `SELECT message_id, channel_id, sender_id, message_text, created_at
         FROM messages
         WHERE is_deleted = FALSE AND message_text LIKE ?
         ORDER BY created_at DESC
         LIMIT 25`,
        [keyword]
      ),
      connection.query(
        `SELECT task_id, workspace_id, assigned_to, created_by, title, description, status, priority, due_date, created_at
         FROM tasks
         WHERE title LIKE ? OR description LIKE ?
         ORDER BY created_at DESC
         LIMIT 25`,
        [keyword, keyword]
      ),
      connection.query(
        `SELECT channel_id, workspace_id, name, description, created_at
         FROM channels
         WHERE name LIKE ?
         LIMIT 25`,
        [keyword]
      ),
    ]);

    return res.status(200).json({
      users,
      messages,
      tasks,
      channels,
    });
  } catch (error) {
    console.error("Search error:", error.message);

    return res.status(500).json({
      success: false,
      message: "Server error while searching",
    });
  }
};

module.exports = {
  globalSearch,
};
