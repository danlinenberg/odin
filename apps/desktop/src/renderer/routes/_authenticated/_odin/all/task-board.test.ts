import { describe, expect, test } from "bun:test";
import type { AllItem } from "./all-items";
import {
	finishedColumn,
	groupTasks,
	toggleFold,
	turnOfTask,
} from "./task-board";
import type { TaskType } from "./task-meta";

const row = (key: string, extra: Partial<AllItem> = {}) =>
	({ key, source: "Tasks", title: key, urgency: null, ...extra }) as AllItem;

const cards = (columns: ReturnType<typeof groupTasks>) =>
	Object.fromEntries(
		columns.map((column) => [
			column.label,
			column.items.map((item) => item.key),
		]),
	);

describe("groupTasks", () => {
	const types: Record<string, TaskType> = { a: "code", c: "read" };
	const statuses: Record<string, string> = { b: "in-review" };
	const meta = {
		types,
		statusOf: (item: AllItem) => statuses[item.key] ?? "waiting",
		turnOf: () => "you" as const,
	};

	test("by type: your pick, else what the source implies, else No type", () => {
		const items = [
			row("a"),
			row("b"),
			row("c"),
			row("pr", { source: "GitHub" }),
			row("meet", { source: "Calendar" }),
		];
		expect(cards(groupTasks(items, "type", meta))).toEqual({
			"Prepare for meeting": ["meet"],
			"Write code": ["a"],
			"Review code": ["pr"],
			Read: ["c"],
			"No type": ["b"],
		});
	});

	test("by status: every column shows, empty ones too, in a fixed order", () => {
		const columns = groupTasks([row("a"), row("b")], "status", meta);
		expect(columns.map((column) => column.id)).toEqual([
			"waiting",
			"backlog",
			"prioritised",
			"in-progress",
			"in-review",
			"on-hold",
		]);
		expect(cards(columns)["Waiting on you"]).toEqual(["a"]);
		expect(cards(columns)["In review"]).toEqual(["b"]);
	});

	test("by priority: high, medium, low, then unrated; order kept inside a column", () => {
		const items = [
			row("x", { urgency: "low" }),
			row("y", { urgency: "high" }),
			row("z"),
			row("w", { urgency: "high" }),
		];
		expect(cards(groupTasks(items, "priority", meta))).toEqual({
			High: ["y", "w"],
			Medium: [],
			Low: ["x"],
			"No priority": ["z"],
		});
	});

	test("a status with no column of its own lands in the first column", () => {
		const columns = groupTasks([row("old")], "status", {
			types: {},
			statusOf: () => "gone",
			turnOf: () => "you",
		});
		expect(columns[0].items.map((item) => item.key)).toEqual(["old"]);
	});
});

test("toggleFold: a click folds a group, the next one unfolds it, others stay", () => {
	const folded = toggleFold(["later"], "in-progress");
	expect(folded).toEqual(["later", "in-progress"]);
	expect(toggleFold(folded, "later")).toEqual(["in-progress"]);
});

test("turnOfTask: the session decides, then a wait, then whether Odin can do it alone", () => {
	const at = (session: Parameters<typeof turnOfTask>[0]["session"]) =>
		turnOfTask({ session, alone: true, waits: true });
	expect(at("working")).toBe("working");
	expect(at("review")).toBe("ready");
	expect(at("permission")).toBe("you");
	expect(at("failed")).toBe("you");
	expect(at("idle")).toBe("you");
	expect(at(null)).toBe("others");
	expect(turnOfTask({ session: null, alone: true, waits: false })).toBe("odin");
	expect(turnOfTask({ session: null, alone: false, waits: false })).toBe("you");
});

test("a finished session stays ready when its terminal is gone", () => {
	expect(finishedColumn("idle", "review", false)).toBe("review");
	// Died mid-turn, or put in Idle on purpose while alive: not finished.
	expect(finishedColumn("idle", "working", false)).toBe("idle");
	expect(finishedColumn("idle", "review", true)).toBe("idle");
	expect(finishedColumn("permission", "permission", false)).toBe("permission");
});
