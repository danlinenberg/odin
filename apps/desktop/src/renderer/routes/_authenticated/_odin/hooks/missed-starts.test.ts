import { expect, test } from "bun:test";
import type { Pane } from "shared/tabs-types";
import { repairMissedStarts } from "./missed-starts";

const WORKING = "✻ Thinking… (12s · ↓ 340 tokens · esc to interrupt)";

/** The panes set to Working after `passes` passes over one session. */
async function repaired(
	pane: Partial<Pane>,
	{ screen = WORKING, passes = 2, hookAt = 0 } = {},
) {
	const set: string[] = [];
	const seen = new Set<string>();
	for (let i = 0; i < passes; i++)
		await repairMissedStarts(seen, {
			panes: () => ({
				p: { id: "p", odinTaskTitle: "A task", ...pane } as Pane,
			}),
			readScreen: async () => screen,
			lastHookAt: () => hookAt,
			setWorking: (id) => set.push(id),
		});
	return set;
}

test("a finished task whose next turn's Start got lost goes to Working", async () => {
	expect(await repaired({ status: "review" })).toEqual(["p"]);
	expect(await repaired({ status: "idle" })).toEqual(["p"]);
});

test("one read is not enough", async () => {
	expect(await repaired({ status: "review" }, { passes: 1 })).toEqual([]);
});

test("a hook or a status change seconds ago wins over the screen", async () => {
	const now = Date.now();
	expect(await repaired({ status: "review" }, { hookAt: now })).toEqual([]);
	expect(await repaired({ status: "idle", odinStatusAt: now })).toEqual([]);
});

test("leaves a session at its prompt, a parked one and a queued one alone", async () => {
	expect(await repaired({ status: "review" }, { screen: "" })).toEqual([]);
	expect(await repaired({ status: "idle", odinParked: true })).toEqual([]);
	expect(
		await repaired({
			status: "idle",
			odinQueued: { reason: "full" } as Pane["odinQueued"],
		}),
	).toEqual([]);
});

test("a finished task that compacts by itself is not a turn", async () => {
	const screen = "✽ Compacting conversation… (37s · ↓ 4.7k tokens)";
	expect(await repaired({ status: "review" }, { screen })).toEqual([]);
	expect(await repaired({ status: "permission" }, { screen })).toEqual([]);
});
