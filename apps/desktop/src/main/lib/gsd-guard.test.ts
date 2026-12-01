import { expect, test } from "bun:test";
import { GSD_OFF_NOTE } from "shared/gsd-policy";
import { briefForPrompt, setGsdPanes } from "./gsd-guard";

const context = (answer: string) =>
	JSON.parse(answer).hookSpecificOutput.additionalContext;

test("the brief rides with every prompt of a session in GSD Mode, and the news that it went off once", () => {
	setGsdPanes(["a"], "GSD Mode is on.");
	expect(briefForPrompt("b")).toBe("");
	expect(context(briefForPrompt("a"))).toBe("GSD Mode is on.");
	expect(context(briefForPrompt("a"))).toBe("GSD Mode is on.");
	// The list alone changes: the brief stays as it was sent.
	setGsdPanes([]);
	expect(context(briefForPrompt("a"))).toBe(GSD_OFF_NOTE);
	expect(briefForPrompt("a")).toBe("");
});
