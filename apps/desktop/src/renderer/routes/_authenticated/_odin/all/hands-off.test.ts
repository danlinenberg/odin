import { expect, test } from "bun:test";
import type { AllItem } from "./all-items";
import { stampOf, unjudged } from "./hands-off";

const row = (key: string, body = "") =>
	({ key, title: key, body }) as unknown as AllItem;

test("a task is judged once, and again when its words or your notes change", () => {
	const task = row("a", "Fix it");
	const notes = { a: { alone: true, line: "Fixes it", of: stampOf(task) } };
	expect(unjudged([task, row("b")], notes, {}).map((i) => i.key)).toEqual([
		"b",
	]);
	expect(unjudged([row("a", "Fix both")], notes, {})).toHaveLength(1);
	expect(unjudged([task], notes, { a: "Use the blue one" })).toHaveLength(1);
});

test("a long list is judged from the top, not all of it", () => {
	const rows = Array.from({ length: 900 }, (_, i) => row(`${i}`));
	expect(unjudged(rows, {}, {})).toHaveLength(200);
});
