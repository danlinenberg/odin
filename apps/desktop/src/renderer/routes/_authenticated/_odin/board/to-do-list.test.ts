import { expect, test } from "bun:test";
import type { AllItem } from "../all/all-items";
import { toDoList } from "./to-do-list";

const now = Date.parse("2026-01-05T12:00:00Z");
const row = (key: string, urgency = "low") =>
	({
		key,
		source: "Jira",
		urgency,
		ask: { kind: "assigned", at: now },
	}) as unknown as AllItem;
const state = {
	queue: [] as string[],
	isParked: (key: string) => key === "parked",
	isDue: (item: AllItem) => item.key === "due",
	isReading: () => false,
	now,
};
const keys = (list: { shown: AllItem[] }) => list.shown.map((item) => item.key);

test("Up next first, then due, then today; later stays in Tasks", () => {
	const rows = [
		row("later"),
		row("high", "high"),
		row("due"),
		row("parked"),
		row("queued"),
	];
	const list = toDoList(rows, { ...state, queue: ["gone", "queued"] });
	expect(keys(list)).toEqual(["queued", "due", "high"]);
	expect(list.more).toBe(1);
	expect(keys(toDoList(rows, { ...state, all: true }))).toEqual([
		"due",
		"high",
		"later",
		"queued",
	]);
});

test("a full inbox stays a short list", () => {
	const rows = Array.from({ length: 300 }, (_, i) => row(`${i}`, "high"));
	const list = toDoList(rows, state);
	expect(list.shown).toHaveLength(8);
	expect(list.more).toBe(292);
});
