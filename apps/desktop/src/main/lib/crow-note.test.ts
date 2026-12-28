import { expect, test } from "bun:test";
import { crowNote, setCrowNote } from "./crow-note";

test("only the raven's pane gets the note, and the next question replaces it", () => {
	setCrowNote("raven", "On my screen: a session");
	expect(crowNote("raven")).toBe("On my screen: a session");
	expect(crowNote("other")).toBe("");
	setCrowNote("raven", "");
	expect(crowNote("raven")).toBe("");
});
