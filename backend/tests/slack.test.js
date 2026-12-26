const {
  sendSlackNotification,
  notifySlackTaskCreated,
  notifySlackMeetingStarted,
} = require("../services/slackService");

describe("Slack Incoming Webhook Integration (slackService)", () => {
  const originalEnv = process.env.SLACK_WEBHOOK_URL;
  const originalFetch = global.fetch;

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.SLACK_WEBHOOK_URL;
    } else {
      process.env.SLACK_WEBHOOK_URL = originalEnv;
    }
    global.fetch = originalFetch;
  });

  test("skips gracefully when SLACK_WEBHOOK_URL is not configured", async () => {
    delete process.env.SLACK_WEBHOOK_URL;
    const result = await sendSlackNotification("Test message");
    expect(result).toEqual({
      sent: false,
      reason: "SLACK_WEBHOOK_URL not configured",
    });
  });

  test("posts formatted task notification to Slack webhook when configured", async () => {
    process.env.SLACK_WEBHOOK_URL = "https://hooks.slack.com/services/T000/B000/XXXX";
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => "ok",
    });

    const result = await notifySlackTaskCreated({
      title: "Verify WebRTC TURN Relay",
      priority: "high",
      status: "in_progress",
      created_by_name: "Pranit",
      assigned_to_name: "Alice",
    });

    expect(result).toEqual({ sent: true });
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, options] = global.fetch.mock.calls[0];
    expect(url).toBe("https://hooks.slack.com/services/T000/B000/XXXX");
    expect(options.method).toBe("POST");
    const parsedBody = JSON.parse(options.body);
    expect(parsedBody.text).toContain("Verify WebRTC TURN Relay");
    expect(parsedBody.blocks[0].text.text).toContain("HIGH");
  });

  test("posts formatted meeting started notification to Slack webhook", async () => {
    process.env.SLACK_WEBHOOK_URL = "https://hooks.slack.com/services/T000/B000/XXXX";
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      status: 200,
      text: async () => "ok",
    });

    const result = await notifySlackMeetingStarted(
      {
        title: "SEPM Review-2 Demo",
        meeting_code: "abc-123-xyz",
        mode: "video",
        allow_guests: true,
      },
      "Pranit"
    );

    expect(result).toEqual({ sent: true });
    const parsedBody = JSON.parse(global.fetch.mock.calls[0][1].body);
    expect(parsedBody.text).toContain("abc-123-xyz");
    expect(parsedBody.blocks[0].text.text).toContain("Guests Allowed");
  });
});
