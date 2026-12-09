import { expect, test } from "bun:test";
import { menuKey, rawKey, terminalText } from "./menu-keys";

test("a named key types its own bytes, and only the listed names pass", () => {
	const typed = Object.fromEntries(
		menuKey.options.map((key) => [key, rawKey(key)]),
	);
	expect(typed).toEqual({
		enter: "\r",
		esc: "\x1b",
		"1": "1",
		"2": "2",
		"3": "3",
		up: "\x1b[A",
		down: "\x1b[B",
		"ctrl-c": "\x03",
	});
	for (const key of ["ctrl-d", "tab", "\x03", "\x1b[A", "ls\r", "10", ""])
		expect(menuKey.safeParse(key).success).toBe(false);
});

test("the terminal's screen keeps its rows and indent, without the padding", () => {
	expect(terminalText("  a  \n\n b\t\n   \n\n")).toBe("  a\n\n b");
	expect(terminalText("")).toBe("");
});
