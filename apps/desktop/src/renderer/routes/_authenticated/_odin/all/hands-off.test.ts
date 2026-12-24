import { expect, test } from "bun:test";
import type { AllItem } from "./all-items";
import { mostUrgent, stampOf, unjudged } from "./hands-off";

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

test("what is due now leads the group, whatever the list's order", () => {
	const bands = { a: "later", b: "now", c: "today", d: "now" } as const;
	const order = mostUrgent(
		Object.keys(bands).map((key) => row(key)),
		(item) => bands[item.key as keyof typeof bands],
	);
	expect(order.map((item) => item.key)).toEqual(["b", "d", "c", "a"]);
});

test("a long list is judged from the top, not all of it", () => {
	const rows = Array.from({ length: 900 }, (_, i) => row(`${i}`));
	expect(unjudged(rows, {}, {})).toHaveLength(200);
});
