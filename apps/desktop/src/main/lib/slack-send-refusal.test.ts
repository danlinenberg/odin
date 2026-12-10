import { describe, expect, test } from "bun:test";
import { slackSendRefusal } from "./read-link";

describe("slackSendRefusal", () => {
	test("refuses posting and scheduling while sending is off", () => {
		for (const path of [
			"chat.postMessage",
			"/chat.postMessage",
			"chat.scheduleMessage?channel=C0123",
			"chat.update",
		])
			expect(slackSendRefusal("slack", path, false)).toContain(
				"Sending Slack messages is off",
			);
	});

	test("lets reads through, and everything once sending is on", () => {
		expect(
			slackSendRefusal("slack", "conversations.history", false),
		).toBeNull();
		expect(slackSendRefusal("slack", "chat.getPermalink", false)).toBeNull();
		expect(slackSendRefusal("slack", "chat.postMessage", true)).toBeNull();
		expect(slackSendRefusal("github", "chat.postMessage", false)).toBeNull();
	});
});

describe("remote host proxy", () => {
	test("asks Odin on the laptop for the calling session's tick", async () => {
		const { HOST_SERVICE_PY } = await import("./remote-host/host-service");
		expect(HOST_SERVICE_PY).toContain(
			'and not session_may_send(form.get("pane", ""))',
		);
		expect(HOST_SERVICE_PY).toContain('"/slack/send-allowed?pane="');
		expect(HOST_SERVICE_PY).toContain("Let this session send Slack messages");
	});
});
