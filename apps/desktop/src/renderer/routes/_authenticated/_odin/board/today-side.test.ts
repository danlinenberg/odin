import { describe, expect, test } from "bun:test";
import {
	linkParts,
	meetingPrepAsk,
	moveSelection,
	type PrepRow,
	prepGuidelines,
	type SideRow,
	todaySide,
	UP_NEXT_SHOWN,
} from "./today-side";

const row = (key: string, extra: Partial<SideRow> = {}): SideRow => ({
	key,
	title: `Task ${key}`,
	source: "Tasks",
	url: null,
	due: null,
	started: false,
	...extra,
});

const days: Record<string, number> = {
	"2026-01-01": -2,
	"2026-01-03": 0,
	"2026-01-05": 2,
	"2026-01-20": 17,
};
const daysUntil = (day: string) => days[day] ?? 99;

describe("todaySide", () => {
	test("due lists late and this week's tasks, nearest first, not later ones", () => {
		const side = todaySide({
			rows: [
				row("later", { due: "2026-01-20" }),
				row("soon", { due: "2026-01-05" }),
				row("late", { due: "2026-01-01" }),
				row("today", { due: "2026-01-03" }),
				row("none"),
			],
			queue: [],
			waiting: {},
			daysUntil,
		});
		expect(side.due.map((r) => [r.key, r.daysLeft])).toEqual([
			["late", -2],
			["today", 0],
			["soon", 2],
		]);
	});

	test("mail lists important mail once, not started, not parked, not already due", () => {
		const mail = (key: string, extra: Partial<SideRow> = {}) =>
			row(key, { source: "Email", important: true, ...extra });
		const side = todaySide({
			rows: [
				mail("m1"),
				mail("plain", { important: false }),
				mail("started", { started: true }),
				mail("parked"),
				mail("dated", { due: "2026-01-03" }),
			],
			queue: ["m1"],
			waiting: { parked: { on: "Alex", until: "2026-01-05" } },
			daysUntil,
		});
		expect(side.mail.map((r) => r.key)).toEqual(["m1"]);
		expect(side.due.map((r) => r.key)).toEqual(["dated"]);
		expect(side.upNext).toEqual([]);
	});

	test("a repeating meeting is listed once, at its next occurrence", () => {
		const meeting = (start: string, due: string) =>
			row(`meeting:standup@${start}`, { source: "Calendar", due });
		const side = todaySide({
			rows: [
				meeting("2026-01-03T09:00:00.000Z", "2026-01-03"),
				meeting("2026-01-05T09:00:00.000Z", "2026-01-05"),
				row("meeting:other@2026-01-05T10:00:00.000Z", {
					source: "Calendar",
					due: "2026-01-05",
				}),
			],
			queue: [],
			waiting: {},
			daysUntil,
		});
		expect(side.due.map((r) => r.key)).toEqual([
			"meeting:standup@2026-01-03T09:00:00.000Z",
			"meeting:other@2026-01-05T10:00:00.000Z",
		]);
	});

	test("up next keeps the queue's order, skips started, due and waiting rows", () => {
		const side = todaySide({
			rows: [
				row("a"),
				row("b", { started: true }),
				row("c", { due: "2026-01-03" }),
				row("d"),
				row("e"),
			],
			queue: ["e", "b", "c", "d", "gone", "a"],
			waiting: { d: { on: "Alex", until: "2026-01-05" } },
			daysUntil,
		});
		expect(side.upNext.map((r) => r.key)).toEqual(["e", "a"]);
	});

	test("up next shows only the top of the queue", () => {
		const keys = Array.from({ length: 9 }, (_, i) => `k${i}`);
		const side = todaySide({
			rows: keys.map((key) => row(key)),
			queue: keys,
			waiting: {},
			daysUntil,
		});
		expect(side.upNext).toHaveLength(UP_NEXT_SHOWN);
	});

	test("waiting lists every parked row, the one back first on top, never as due", () => {
		const side = todaySide({
			rows: [row("x", { due: "2026-01-01", url: "https://example.com/x" })],
			queue: [],
			waiting: {
				gone: { on: "", until: "2026-02-01", title: "Old ask" },
				x: { on: "Riley", until: "2026-01-04" },
			},
			daysUntil,
		});
		expect(side.due).toEqual([]);
		expect(side.waiting.map((w) => [w.key, w.title, w.on])).toEqual([
			["x", "Task x", "Riley"],
			["gone", "Old ask", ""],
		]);
		expect(side.waiting[0]?.url).toBe("https://example.com/x");
	});
});

describe("moveSelection", () => {
	test("down and up move within the rows and stop at the ends", () => {
		expect(moveSelection(1, -1, 3)).toBe(0);
		expect(moveSelection(1, 0, 3)).toBe(1);
		expect(moveSelection(1, 2, 3)).toBe(2);
		expect(moveSelection(-1, 2, 3)).toBe(1);
		expect(moveSelection(-1, 0, 3)).toBe(0);
		expect(moveSelection(-1, -1, 3)).toBe(0);
	});
	test("an empty page picks nothing", () => {
		expect(moveSelection(1, -1, 0)).toBeNull();
	});
});

describe("linkParts", () => {
	test("cuts a url out of the sentence, without its closing punctuation", () => {
		expect(
			linkParts("Merge https://github.com/acme/web/pull/2 (you only)"),
		).toEqual(["Merge ", "https://github.com/acme/web/pull/2", " (you only)"]);
		expect(linkParts("See (https://example.com/a).")).toEqual([
			"See (",
			"https://example.com/a",
			").",
		]);
	});
	test("text with no link is one part", () => {
		expect(linkParts("Approve the plan")).toEqual(["Approve the plan"]);
	});
});

test("prepGuidelines: the ask, the picked sessions' transcripts, then read-later", () => {
	const text = prepGuidelines(" Check the cost numbers ", [
		{ title: "Cost report", sessionId: "abc-123" },
	]);
	expect(text.startsWith("Check the cost numbers\n\n")).toBe(true);
	expect(text).toContain("- Cost report: ~/.claude/projects/*/abc-123.jsonl");
	expect(text).toContain("right before the meeting");
	// It does the homework: checks the facts, recommends and drafts what to say.
	expect(text).toContain("check every number, claim and status");
	expect(text).toContain("your recommendation on each decision");
	expect(text).toContain("a short draft of what I say or post");
	// Nothing typed, nothing picked: only the read-later line.
	expect(prepGuidelines("", [])).not.toContain("\n\n");
});

describe("meetingPrepAsk", () => {
	const row = (over: Partial<PrepRow>): PrepRow => ({
		key: "k",
		title: "",
		source: "Slack",
		person: null,
		details: [],
		launch: { description: "" },
		ask: { kind: "message" },
		...over,
	});
	test("people from organizer and With, tasks that name them or the title", () => {
		const meeting = row({
			key: "meeting:1",
			source: "Calendar",
			title: "Alex / Riley: pricing weekly",
			person: "Alex Smith",
			details: [["With", "Riley Jones, sam@example.com"]],
			launch: { description: "Prepare for this meeting" },
			ask: { kind: "meeting", at: 1000 },
		});
		const ask = meetingPrepAsk(
			meeting,
			[
				meeting,
				row({ key: "a", title: "Pricing page copy" }),
				row({ key: "b", title: "Unrelated weekly thing" }),
				row({ key: "c", title: "Fix login", person: "Riley Jones" }),
				row({ key: "d", source: "Calendar", title: "Pricing again" }),
			],
			[{ sessionId: "s1", title: "Session" }],
		);
		expect(ask.people).toEqual([
			"Alex Smith",
			"Riley Jones",
			"sam@example.com",
		]);
		expect(ask.start).toBe(1000);
		expect(ask.tasks).toEqual([
			"- Slack: Pricing page copy",
			"- Slack: Fix login (Riley Jones)",
		]);
	});
});
