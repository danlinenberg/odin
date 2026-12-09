import { expect, test } from "bun:test";
import { gsdToSwitchOn } from "./GsdBackground";

test("a session goes on once it is live, and again after a resume", () => {
	const added = new Set<string>();
	const live = new Set(["a"]);
	// "b" is not live yet: left alone.
	expect(gsdToSwitchOn(["a", "b"], live, {}, {}, added)).toEqual(["a"]);
	// It ended while its terminal is still up: not switched on again.
	expect(gsdToSwitchOn(["a"], live, {}, {}, added)).toEqual([]);
	// Terminal gone, then resumed: on again.
	expect(gsdToSwitchOn(["a"], new Set(), {}, {}, added)).toEqual([]);
	expect(gsdToSwitchOn(["a"], live, {}, {}, added)).toEqual(["a"]);
	// Switched off by hand: stays off.
	expect(gsdToSwitchOn(["a"], live, {}, { a: true }, new Set())).toEqual([]);
});
