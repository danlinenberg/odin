import { expect, it } from "bun:test";
import { neverTurnedOn } from "./never-turned-on";

it("tells a host nobody turned on from one you turned off", () => {
	expect(neverTurnedOn({ on: false })).toBe(true);
	expect(neverTurnedOn({ on: false, connectors: ["slack"] })).toBe(false);
	// Every connector taken off by hand is still an answer.
	expect(neverTurnedOn({ on: false, connectors: [] })).toBe(false);
	expect(neverTurnedOn({ on: true })).toBe(false);
});
