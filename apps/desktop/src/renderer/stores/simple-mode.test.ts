import { describe, expect, it } from "bun:test";
import {
	MAX_WHEN_PICKS,
	useSimpleMode,
	type WhenPick,
	withPick,
} from "./simple-mode";

describe("simple mode", () => {
	it("starts on in a new profile only, and keeps each profile's answer", () => {
		const { enter, setOn } = useSimpleMode.getState();
		const isOn = () => useSimpleMode.getState().on;
		enter("used", false);
		expect(isOn()).toBe(false);
		// Never in Simple mode, so nothing is kept.
		expect("used" in useSimpleMode.getState().profiles).toBe(false);
		enter("new", true);
		expect(isOn()).toBe(true);
		// It has tasks by now.
		enter("new", false);
		expect(isOn()).toBe(true);
		setOn(false);
		enter("used", false);
		setOn(true);
		enter("new", false);
		expect(isOn()).toBe(false);
		enter("used", false);
		expect(isOn()).toBe(true);
	});

	it("keeps the newest picks and removes a cleared one", () => {
		let picks: Record<string, WhenPick> = {};
		for (let at = 0; at <= MAX_WHEN_PICKS; at++)
			picks = withPick(picks, `task:${at}`, { when: "later", at });
		expect(Object.keys(picks)).toHaveLength(MAX_WHEN_PICKS);
		expect(picks["task:0"]).toBeUndefined();
		expect("task:9" in withPick(picks, "task:9", null)).toBe(false);
	});

	it("stars a task once and takes its star off", () => {
		const { star } = useSimpleMode.getState();
		star("task:1", true);
		star("task:1", true);
		expect(useSimpleMode.getState().stars).toEqual(["task:1"]);
		star("task:1", false);
		expect(useSimpleMode.getState().stars).toEqual([]);
	});
});
