import { describe, expect, it } from "bun:test";
import type { SessionGroup } from "shared/session-group";
import {
	backlogOf,
	childCount,
	groupsOf,
	needsYouCount,
	type Placed,
	parentOf,
	placeOf,
	rowWith,
	type SimpleStatus,
	sourceRating,
	statusOf,
	unfoldedRows,
	whoOf,
	withFamilies,
} from "./simple-rows";

const AT = new Date(2026, 5, 10, 12).getTime();
const base = {
	status: "todo" as SimpleStatus,
	band: "later" as const,
	tonight: false,
	waiting: false,
	due: null,
	dueNow: false,
};

describe("statusOf", () => {
	it("says who acts next", () => {
		expect(statusOf(null)).toBe("todo");
		expect(statusOf("idle")).toBe("todo");
		expect(statusOf("idle", true)).toBe("progress");
		expect(statusOf("working")).toBe("progress");
		expect(statusOf("permission")).toBe("needs");
		expect(statusOf("failed")).toBe("needs");
		expect(statusOf("review")).toBe("review");
	});
});

describe("placeOf", () => {
	it("uses Odin's own order when you picked nothing", () => {
		expect(placeOf({ ...base, band: "now" })).toBe("now");
		expect(placeOf(base)).toBe("later");
	});

	it("never leaves a question on Later by itself", () => {
		expect(placeOf({ ...base, status: "needs" })).toBe("today");
		expect(
			placeOf({ ...base, status: "needs", pick: { when: "later", at: AT } }),
		).toBe("later");
	});

	it("brings a task back when its date comes after the pick", () => {
		const pick = { when: "later" as const, at: AT };
		const due = { ...base, pick, dueNow: true };
		expect(placeOf({ ...due, due: "2026-06-12" })).toBe("now");
		// Already late when you put it off: it stays off.
		expect(placeOf({ ...due, due: "2026-06-08" })).toBe("later");
	});

	it("keeps tonight's picks on Tonight until they run", () => {
		expect(placeOf({ ...base, tonight: true, dueNow: true })).toBe("tonight");
		expect(placeOf({ ...base, tonight: true, status: "progress" })).toBe(
			"today",
		);
	});
});

describe("groupsOf", () => {
	it("shows every open task in exactly one group", () => {
		const rows: Placed[] = [];
		for (const status of ["needs", "review", "progress", "todo"] as const)
			for (const place of ["now", "today", "later", "tonight"] as const)
				for (const due of [null, "2026-06-10"])
					rows.push({
						key: `${status}-${place}-${due}`,
						high: false,
						status,
						place,
						due,
						at: 0,
					});
		const shown = groupsOf(rows).flatMap((g) => g.rows.map((r) => r.key));
		expect(shown.sort()).toEqual(rows.map((r) => r.key).sort());
		expect(needsYouCount(rows)).toBe(4);
	});

	it("keeps finished work apart from questions", () => {
		const row = { place: "today" as const, due: null, at: 0, high: false };
		const groups = groupsOf([
			{ ...row, key: "result", status: "review" },
			{ ...row, key: "question", status: "needs" },
		]);
		expect(groups.map((g) => [g.id, g.rows[0]?.key])).toEqual([
			["needs", "question"],
			["finished", "result"],
		]);
	});

	it("puts what is for now first, then high priority, then the nearest date", () => {
		const row = { status: "todo" as const, due: null, at: 0, high: false };
		const [todo] = groupsOf([
			{ ...row, key: "a", place: "today", due: "2026-06-10" },
			{ ...row, key: "high", place: "today", high: true },
			{ ...row, key: "b", place: "now" },
		]);
		expect(todo?.rows.map((r) => r.key)).toEqual(["b", "high", "a"]);
	});

	it("puts a starred task above everything else in its group", () => {
		const row = { status: "todo" as const, due: null, at: 0, high: false };
		const [todo] = groupsOf([
			{ ...row, key: "now", place: "now", high: true },
			{ ...row, key: "star", place: "today", starred: true },
		]);
		expect(todo?.rows.map((r) => r.key)).toEqual(["star", "now"]);
	});
});

describe("sourceRating", () => {
	it("leaves out the High every message to you gets", () => {
		const own = { ask: { kind: "own" as const, at: 0 }, priority: "High" };
		expect(sourceRating({ ...own, ask: { kind: "asked", at: 0 } })).toBeNull();
		expect(sourceRating(own)).toBe("High");
		expect(sourceRating({ ...own, sourcePriority: null })).toBeNull();
	});
});

describe("whoOf", () => {
	it("is Odin while it works or when it starts by itself", () => {
		const row = { key: "a", due: null, at: 0, high: false };
		expect(whoOf({ ...row, status: "progress", place: "today" })).toBe("Odin");
		expect(whoOf({ ...row, status: "todo", place: "tonight" })).toBe("Odin");
		expect(whoOf({ ...row, status: "review", place: "today" })).toBe("You");
	});
});

it("the backlog is every task nobody started, whichever list it is on", () => {
	const row = (key: string, over: object) => ({
		key,
		high: false,
		status: "todo" as const,
		place: "today" as const,
		due: null,
		at: 0,
		pane: null as object | null,
		...over,
	});
	const [group] = backlogOf(
		groupsOf([
			row("later", { place: "later" }),
			row("today", {}),
			row("paused", { pane: {} }),
			row("needs", { status: "needs", pane: {} }),
			row("tonight", { place: "tonight" }),
		]),
	);
	expect(group?.rows.map((r) => r.key)).toEqual(["today", "tonight", "later"]);
	expect(backlogOf(groupsOf([row("paused", { pane: {} })]))).toEqual([]);
});

describe("rowWith", () => {
	it("finds a task by the copy of it that another row took in", () => {
		const ticket = { key: "jira:A-1", item: { also: [{ key: "slack:1" }] } };
		const rows = [{ key: "session:p1" }, ticket];
		expect(rowWith(rows, "slack:1")).toBe(ticket);
		expect(rowWith(rows, "jira:A-1")).toBe(ticket);
		expect(rowWith(rows, "slack:2")).toBeUndefined();
	});
});

describe("withFamilies", () => {
	const row = (key: string, status: SimpleStatus, over: object = {}) => ({
		key,
		high: false,
		status,
		place: "today" as const,
		due: null,
		at: 0,
		pane: undefined as { odinGroup?: SessionGroup } | undefined,
		...over,
	});
	const inGroup = (name: string, leader = false) => ({
		pane: {
			odinGroup: {
				name,
				color: "blue" as const,
				...(leader && { leader: true }),
			},
		},
	});
	const shape = (rows: ReturnType<typeof row>[]) =>
		withFamilies(groupsOf(rows)).map((group) => ({
			id: group.id,
			count: group.count,
			rows: group.rows.map(({ key }) =>
				group.children.has(key) ? `> ${key}` : key,
			),
		}));

	it("puts children under their parent, where the most urgent one is", () => {
		expect(
			shape([
				row("asks", "needs", inGroup("Launch")),
				row("other", "needs"),
				row("works", "progress", inGroup("Launch")),
				row("parent", "progress", inGroup("Launch", true)),
				row("alone", "progress"),
			]),
		).toEqual([
			{ id: "needs", count: 2, rows: ["parent", "> asks", "> works", "other"] },
			{ id: "progress", count: 1, rows: ["alone"] },
		]);
	});

	it("leaves a group with no parent, and a parent put off, as they are", () => {
		expect(
			shape([
				row("a", "needs", inGroup("Loose")),
				row("b", "progress", inGroup("Loose")),
				row("child", "progress", inGroup("Launch")),
				row("parent", "todo", {
					...inGroup("Launch", true),
					place: "later",
				}),
			]),
		).toEqual([
			{ id: "needs", count: 1, rows: ["a"] },
			{ id: "progress", count: 2, rows: ["b", "child"] },
			{ id: "later", count: 1, rows: ["parent"] },
		]);
	});

	it("folds a parent's children away, but for the one to keep", () => {
		const [group] = withFamilies(
			groupsOf([
				row("parent", "needs", inGroup("Launch", true)),
				row("a", "needs", inGroup("Launch")),
				row("b", "needs", inGroup("Launch")),
				row("other", "needs", inGroup("Loose")),
			]),
		);
		if (!group) throw new Error("no group");
		const shown = (folded: string[], keep = "") =>
			unfoldedRows(group, folded, ({ key }) => key === keep).map(
				({ key }) => key,
			);
		expect(shown([])).toEqual(["parent", "a", "b", "other"]);
		expect(shown(["Launch", "Loose"])).toEqual(["parent", "other"]);
		expect(shown(["Launch"], "b")).toEqual(["parent", "b", "other"]);
		expect(group.rows.map((r) => childCount(group, r))).toEqual([2, 0, 0, 0]);
	});

	it("names a child's parent, and none for the parent itself", () => {
		const parent = row("parent", "todo", inGroup("Launch", true));
		const child = row("child", "needs", inGroup("Launch"));
		const rows = [parent, child, row("loose", "needs", inGroup("Loose"))];
		expect(parentOf(rows, child)).toBe(parent);
		expect(parentOf(rows, parent)).toBeUndefined();
		expect(parentOf(rows, rows[2])).toBeUndefined();
	});
});
