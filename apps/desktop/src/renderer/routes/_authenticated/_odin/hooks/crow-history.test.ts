import { expect, test } from "bun:test";
import { newestTurns } from "./crow-history";

const turn = (role: "user" | "assistant", text: string) => ({
	role,
	text,
	at: "2026-01-02T03:04:05.000Z",
});

test("a session reads oldest first, without what Claude Code files as yours", () => {
	const { text, left } = newestTurns([
		turn("user", "Fix the export"),
		turn("user", "<task-notification>done</task-notification>"),
		turn("assistant", "Fixed it"),
	]);
	expect(text).toBe(
		"[me, 2026-01-02T03:04] Fix the export\n\n[Claude, 2026-01-02T03:04] Fixed it",
	);
	expect(left).toBe(0);
});

test("a long session keeps its newest turns and says how many it left out", () => {
	const { text, left } = newestTurns(
		[
			turn("user", "first"),
			turn("assistant", "x".repeat(5000)),
			turn("user", "last"),
		],
		200,
	);
	expect(text).toBe("[me, 2026-01-02T03:04] last");
	expect(left).toBe(2);
});
