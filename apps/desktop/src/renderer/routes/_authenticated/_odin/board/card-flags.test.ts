import { expect, test } from "bun:test";
import { PANE_STATUS } from "../pane-status";
import { cardColumn, ownColumn } from "./card-flags";

const none = { column: {}, own: {} };

test("a task's row names the board column, not a flat Working", () => {
	// Before the board was opened the pane alone answers, by the board's rules.
	const label = (pane: Parameters<typeof cardColumn>[0], alive = true) =>
		PANE_STATUS[cardColumn(pane, alive, none)].label;
	expect(label({ id: "a", status: "working" })).toBe("Working");
	expect(label({ id: "a", status: "permission" })).toBe("Needs you");
	expect(label({ id: "a", status: "review" })).toBe("Final Review");
	// Up but with no status: the board files it under Needs you.
	expect(label({ id: "a", status: "idle" })).toBe("Needs you");
	expect(label({ id: "a", status: "failed" })).toBe("Needs you");
	// Moved to Idle by hand.
	expect(label({ id: "a", status: "idle", odinParked: true })).toBe("Idle");
	// Its terminal ended mid-turn: it cannot be working.
	expect(label({ id: "a", status: "working" }, false)).toBe("Idle");
});

test("the board's own column wins while the session has not moved", () => {
	const pane = { id: "a", status: "permission" as const };
	// The board filed it under Working: CI runs on its pull request.
	const flags = {
		column: { a: "working" as const },
		own: { a: ownColumn(pane, true) },
	};
	expect(cardColumn(pane, true, flags)).toBe("working");
});

test("a session that moved since the board looked answers for itself", () => {
	// The board saw it Working; its turn ended while you were on Tasks.
	const flags = {
		column: { a: "working" as const },
		own: { a: "working" as const },
	};
	expect(cardColumn({ id: "a", status: "review" }, true, flags)).toBe("review");
	// The poll has not answered yet: never called dead on a guess.
	expect(cardColumn({ id: "a", status: "working" }, undefined, flags)).toBe(
		"working",
	);
});
