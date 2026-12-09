import { describe, expect, it } from "bun:test";
import { slackThread } from "./board/brief";
import { buildThreadPrompt } from "./thread-prompt";

const THREAD = "https://acme.slack.com/archives/C0BA028MF7W/p1789357218234749";

describe("buildThreadPrompt", () => {
	it("quotes the message, so the session is about the ask and not the recipe", () => {
		const prompt = buildThreadPrompt(
			THREAD,
			"Hi good morning :sunny:",
			"Hi good morning :sunny:\nCan we stop charging RE users twice for an export?",
		);
		expect(prompt).toContain(
			"Can we stop charging RE users twice for an export?",
		);
	});

	it("has a settled thread end on a DROPPED line, which the board drops it by", () => {
		expect(buildThreadPrompt(THREAD, "hi")).toContain(
			"Make your reply's first line `DROPPED: <who settled it, and how>`",
		);
	});

	it("reads the thread through Odin's connection, not an MCP", () => {
		expect(buildThreadPrompt(THREAD, "hi")).toContain(
			`/read" --data-urlencode "url=${THREAD}"`,
		);
	});

	it("asks for the reply as a Slack draft in the thread, since pasted text never becomes a mention", () => {
		const prompt = buildThreadPrompt(THREAD, "hi");
		expect(prompt).toContain("slack_send_message_draft");
		expect(prompt).toContain("A Slack draft is not a post");
		expect(prompt).toContain(`give me this thread link: ${THREAD}`);
	});

	it("drafts nothing for a bot or a one-word acknowledgement", () => {
		const prompt = buildThreadPrompt(THREAD, "hi");
		expect(prompt).toContain("No draft when the thread's other side is a bot");
		expect(prompt).toContain("one-word acknowledgement");
	});

	it("answers its own questions before a reply asks the thread", () => {
		const prompt = buildThreadPrompt(THREAD, "hi");
		expect(prompt).toContain("Ask only what the other person alone knows");
		expect(prompt).toContain("doesn't end the work");
	});

	it("keeps its own thread link first, above any link in the message", () => {
		const pasted =
			"https://acme.slack.com/archives/C0C1GB6AHCY/p1788966541529909";
		const prompt = buildThreadPrompt(THREAD, "see this", `see this ${pasted}`);
		// The board reads a session's thread off the first Slack link in the
		// transcript - a link someone pasted must never outrank ours.
		expect(slackThread([{ role: "user", text: prompt, at: null }])).toBe(
			THREAD,
		);
	});
});
