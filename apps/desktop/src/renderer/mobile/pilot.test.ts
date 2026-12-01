import { expect, test } from "bun:test";
import { pilotQueue } from "./pilot";

test("Final Review before Needs you, starred first, oldest first; working, idle and waiting left out", () => {
	const queue = pilotQueue([
		{ paneId: "a", column: "permission", statusAt: 1 },
		{ paneId: "b", column: "review", statusAt: 5 },
		{ paneId: "c", column: "working", statusAt: 1 },
		{ paneId: "d", column: "review", statusAt: 9, starred: true },
		{ paneId: "e", column: "review", statusAt: 2 },
		{ paneId: "f", column: "idle", statusAt: 1 },
		{ paneId: "g", column: "review", statusAt: 1, waiting: true },
	]);
	expect(queue.map((s) => s.paneId)).toEqual(["d", "e", "b", "a"]);
});

test("skipped sessions go last, in the order skipped", () => {
	const queue = pilotQueue(
		[
			{ paneId: "a", column: "review", statusAt: 1 },
			{ paneId: "b", column: "review", statusAt: 2 },
			{ paneId: "c", column: "permission", statusAt: 3 },
		],
		["b", "a"],
	);
	expect(queue.map((s) => s.paneId)).toEqual(["c", "b", "a"]);
});
