/**
 * Lightweight, non-blocking Slack Incoming Webhook notifier.
 * Safely no-ops when SLACK_WEBHOOK_URL is not configured so core flows never fail.
 */

const sendSlackNotification = async (text, blocks = null) => {
  const webhookUrl = process.env.SLACK_WEBHOOK_URL;
  if (!webhookUrl || typeof webhookUrl !== "string" || !webhookUrl.startsWith("https://")) {
    return { sent: false, reason: "SLACK_WEBHOOK_URL not configured" };
  }

  const payload = blocks ? { text, blocks } : { text };

  const response = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new Error(`Slack webhook failed (${response.status}): ${body}`);
  }

  return { sent: true };
};

const notifySlackTaskCreated = async (task) => {
  if (!task || !task.title) return { sent: false, reason: "Invalid task" };
  const title = String(task.title).trim();
  const priority = String(task.priority || "medium").toUpperCase();
  const status = String(task.status || "pending");
  const creator = task.created_by_name || "Team Member";
  const assignee = task.assigned_to_name || "Unassigned";

  const text = `New Syncora Task: ${title} [${priority}]`;
  const blocks = [
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*New Task Created in Syncora*\n*Title:* ${title}\n*Priority:* \`${priority}\` | *Status:* \`${status}\`\n*Created by:* ${creator} | *Assigned to:* ${assignee}`,
      },
    },
  ];

  return sendSlackNotification(text, blocks);
};

const notifySlackMeetingStarted = async (meeting, hostName = "Host") => {
  if (!meeting || !meeting.meeting_code) return { sent: false, reason: "Invalid meeting" };
  const title = String(meeting.title || "Syncora Meeting").trim();
  const code = String(meeting.meeting_code);
  const mode = String(meeting.mode || "video");
  const guestLabel = meeting.allow_guests === false ? "Workspace Members Only" : "Guests Allowed";

  const text = `Syncora ${mode} meeting started: ${title} (${code})`;
  const blocks = [
    {
      type: "section",
      text: {
        type: "mrkdwn",
        text: `*Live Meeting Started in Syncora*\n*Title:* ${title}\n*Host:* ${hostName} | *Mode:* \`${mode}\`\n*Code:* \`${code}\` | *Access:* ${guestLabel}`,
      },
    },
  ];

  return sendSlackNotification(text, blocks);
};

module.exports = {
  sendSlackNotification,
  notifySlackTaskCreated,
  notifySlackMeetingStarted,
};
