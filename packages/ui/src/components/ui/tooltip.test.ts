import { describe, expect, test } from "bun:test";
import { startedOutside } from "./tooltip";

/** A stand-in for an element: it contains itself and the nodes listed. */
function element(...inside: object[]) {
	const self = {
		contains: (node: unknown) =>
			node === self || inside.includes(node as object),
	};
	return self;
}

describe("startedOutside - a tooltip trigger ignores events from a portal", () => {
	test("a hover on the trigger or on something in it is the trigger's own", () => {
		const link = {};
		const trigger = element(link);
		expect(
			startedOutside({ target: link as EventTarget, currentTarget: trigger }),
		).toBe(false);
		expect(
			startedOutside({
				target: trigger as unknown as EventTarget,
				currentTarget: trigger,
			}),
		).toBe(false);
	});

	test("a hover on a menu item opened from inside the trigger is not", () => {
		const menuItem = {};
		const trigger = element({});
		expect(
			startedOutside({
				target: menuItem as EventTarget,
				currentTarget: trigger,
			}),
		).toBe(true);
	});
});
