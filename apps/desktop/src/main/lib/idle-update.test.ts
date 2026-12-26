import { describe, expect, test } from "bun:test";
import type { Pane } from "shared/tabs-types";
import { isFullyIdle } from "./idle-update";

const MINUTE = 60_000;
const now = 1_000 * MINUTE;
const pane = (over: Partial<Pane>): Pane => ({
	id: "p1",
	tabId: "t1",
	type: "terminal",
	name: "p1",
	...over,
});
const idle = (over: Partial<Parameters<typeof isFullyIdle>[0]> = {}) =>
	isFullyIdle({
		now,
		inputIdleMs: 60 * MINUTE,
		phoneUsedAt: 0,
		playingSound: false,
		panes: [],
		alive: new Set(["p1"]),
		...over,
	});

describe("isFullyIdle", () => {
	test("an hour away with nothing running", () => {
		expect(idle()).toBe(true);
	});

	test("not while someone is at the computer or the phone, or sound plays", () => {
		expect(idle({ inputIdleMs: 59 * MINUTE })).toBe(false);
		expect(idle({ phoneUsedAt: now - 10 * MINUTE })).toBe(false);
		expect(idle({ playingSound: true })).toBe(false);
	});

	test("not while a session works, waits in the queue or just stopped", () => {
		expect(idle({ panes: [pane({ status: "working" })] })).toBe(false);
		expect(
			idle({
				panes: [pane({ odinQueued: { command: "claude", reason: "busy" } })],
				alive: new Set(),
			}),
		).toBe(false);
		expect(
			idle({ panes: [pane({ status: "review", odinStatusAt: now - MINUTE })] }),
		).toBe(false);
	});

	test("sessions waiting on you, ended or put away don't hold it", () => {
		expect(idle({ panes: [pane({ status: "permission" })] })).toBe(true);
		expect(
			idle({ panes: [pane({ status: "working" })], alive: new Set() }),
		).toBe(true);
		expect(
			idle({ panes: [pane({ status: "working", completed: true })] }),
		).toBe(true);
	});
});
