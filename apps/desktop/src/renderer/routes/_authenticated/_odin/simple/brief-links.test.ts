import { expect, test } from "bun:test";
import { taskLinks } from "./brief-links";

const PR = "https://github.com/acme/app/pull/12";
const THREAD = "https://acme.slack.com/archives/C0123/p1700000000000000";
const SHEET = "https://example.com/sheet";
const messages = [
	{ role: "user" as const, at: null, text: `Fix this: ${THREAD}` },
	{
		role: "assistant" as const,
		at: null,
		text: `Opened [Exports in parts](${PR}). More on ${PR}`,
	},
];

test("a task lists your links first, then its session's, each once and by name", () => {
	expect(
		taskLinks({
			messages,
			added: [{ url: SHEET, name: "QA sheet" }, PR],
			skip: [],
		}),
	).toEqual([
		{ url: SHEET, label: "QA sheet" },
		{ url: PR, label: "Exports in parts" },
		{ url: THREAD, label: "Slack thread" },
	]);
});

test("what you hid and what the task already opens are left out", () => {
	expect(taskLinks({ messages, added: [], skip: [PR, THREAD] })).toEqual([]);
});
