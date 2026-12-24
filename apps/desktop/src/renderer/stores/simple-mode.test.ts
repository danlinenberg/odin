import { describe, expect, it } from "bun:test";
import {
	MAX_WHEN_PICKS,
	useSimpleMode,
	type WhenPick,
	withPick,
} from "./simple-mode";

describe("simple mode", () => {
	it("is off until you turn it on", () => {
		expect(useSimpleMode.getInitialState().on).toBe(false);
	});

	it("keeps the newest picks and removes a cleared one", () => {
		let picks: Record<string, WhenPick> = {};
		for (let at = 0; at <= MAX_WHEN_PICKS; at++)
			picks = withPick(picks, `task:${at}`, { when: "later", at });
		expect(Object.keys(picks)).toHaveLength(MAX_WHEN_PICKS);
		expect(picks["task:0"]).toBeUndefined();
		expect("task:9" in withPick(picks, "task:9", null)).toBe(false);
	});
});
