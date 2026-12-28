import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
	DueChip,
	dayOf,
	daysUntil,
	dueLabel,
	dueToFire,
	dueTone,
	effectiveDue,
	isDue,
	isNote,
	mergeUpstream,
	notDone,
	useReminders,
} from "./Reminders";

/** Late enough in the day that UTC has already rolled over east of Greenwich. */
const LATE_TODAY = new Date(2026, 8, 22, 23, 30).getTime(); // Tue 22 Sep 2026

test("today is the local day, not the UTC one", () => {
	expect(dayOf(LATE_TODAY)).toBe("2026-09-22");
});

test("a date reads as days from today, in whole local days", () => {
	expect(daysUntil("2026-09-22", LATE_TODAY)).toBe(0);
	expect(daysUntil("2026-09-23", LATE_TODAY)).toBe(1);
	expect(daysUntil("2026-09-20", LATE_TODAY)).toBe(-2);
	// Across a DST change the two days aren't 24h apart; it's still one day.
	expect(daysUntil("2026-10-25", new Date(2026, 9, 24, 12).getTime())).toBe(1);
});

test("how a due date reads and looks", () => {
	for (const [due, tone, label] of [
		["2026-09-20", "overdue", "Sep 20"],
		["2026-09-21", "overdue", "Yesterday"],
		["2026-09-22", "today", "Today"],
		["2026-09-23", "soon", "Tomorrow"],
		["2026-09-30", "later", "Sep 30"],
		["2025-10-05", "overdue", "Oct 5, 2025"],
	] as const) {
		expect(dueTone(due, LATE_TODAY)).toBe(tone);
		expect(dueLabel(due, LATE_TODAY)).toBe(label);
	}
});

test("due means today or past - tomorrow isn't due yet", () => {
	expect(isDue("2026-09-20", LATE_TODAY)).toBe(true);
	expect(isDue("2026-09-22", LATE_TODAY)).toBe(true);
	expect(isDue("2026-09-23", LATE_TODAY)).toBe(false);
	expect(isDue(null, LATE_TODAY)).toBe(false);
});

test("Jira's date shows through until Odin has one of its own", () => {
	const mine = { "jira:BUGT-1": { due: "2026-10-01", title: "mine" } };
	// Nothing local: the ticket's own date is what the row carries.
	expect(effectiveDue("jira:BUGT-1", {}, "2026-09-25")).toBe("2026-09-25");
	// Mine wins while it's there - and dropping it gives Jira's back, because
	// Odin overwrites a deadline rather than deleting someone else's.
	expect(effectiveDue("jira:BUGT-1", mine, "2026-09-25")).toBe("2026-10-01");
	expect(effectiveDue("jira:BUGT-1", {}, null)).toBe(null);
	expect(effectiveDue("jira:BUGT-9", mine, undefined)).toBe(null);
});

test("the ping runs on Jira's dates too, with mine laid over them", () => {
	const upstream = [
		{ key: "jira:BUGT-1", due: "2026-09-20", title: "BUGT-1: late" },
		{ key: "jira:BUGT-2", due: "2026-09-22", title: "BUGT-2: today" },
	];
	// Pushed BUGT-1 out myself, so only Jira's other date is still due.
	const mine = { "jira:BUGT-1": { due: "2026-12-01", title: "BUGT-1: moved" } };
	const merged = mergeUpstream(mine, upstream);
	expect(merged["jira:BUGT-1"]?.due).toBe("2026-12-01");
	expect(merged["jira:BUGT-2"]?.due).toBe("2026-09-22");
	expect(dueToFire(merged, {}, LATE_TODAY)).toEqual(["jira:BUGT-2"]);
	// And with nothing of mine, Jira's overdue ticket speaks for itself.
	expect(dueToFire(mergeUpstream({}, upstream), {}, LATE_TODAY)).toEqual([
		"jira:BUGT-1",
		"jira:BUGT-2",
	]);
});

test("a done task's reminder is silent; reading material still reminds", () => {
	const reminders = {
		"task:a": { due: "2026-09-20", title: "done" },
		"task:b": { due: "2026-09-20", title: "open" },
		"task:c": { due: "2026-09-20", title: "to read" },
	};
	const done = { "task:a": {}, "task:c": { reading: true } };
	const tasks = [{ id: "a" }, { id: "b" }, { id: "c" }];
	expect(Object.keys(notDone(reminders, done, tasks))).toEqual([
		"task:b",
		"task:c",
	]);
});

test("a deleted task's reminder goes with it; other reminders stay", () => {
	const reminders = {
		"task:gone": { due: "2026-09-20", title: "Turn it on" },
		"task:kept": { due: "2026-09-20", title: "Recheck, then turn it on" },
		"jira:A-1": { due: "2026-09-20", title: "ticket" },
		"note:x": { due: "2026-09-20", title: "mine" },
	};
	expect(Object.keys(notDone(reminders, {}, [{ id: "kept" }]))).toEqual([
		"task:kept",
		"jira:A-1",
		"note:x",
	]);
});

test("a row pings once a day, and again the next day it's still late", () => {
	const reminders = {
		"jira:BUGT-1": { due: "2026-09-20", title: "late" },
		"jira:BUGT-2": { due: "2026-09-22", title: "today" },
		"jira:BUGT-3": { due: "2026-09-23", title: "tomorrow" },
	};
	expect(dueToFire(reminders, {}, LATE_TODAY)).toEqual([
		"jira:BUGT-1",
		"jira:BUGT-2",
	]);
	// Pinged today: silent until tomorrow, when the overdue one speaks again.
	const notified = { "jira:BUGT-1": "2026-09-22", "jira:BUGT-2": "2026-09-22" };
	expect(dueToFire(reminders, notified, LATE_TODAY)).toEqual([]);
	const tomorrow = new Date(2026, 8, 23, 9).getTime();
	expect(dueToFire(reminders, notified, tomorrow)).toEqual([
		"jira:BUGT-1",
		"jira:BUGT-2",
		"jira:BUGT-3",
	]);
});

test("pings wait for the configured time of day", () => {
	const reminders = { "remind:a": { due: "2026-09-22", title: "a" } };
	const early = new Date(2026, 8, 22, 8, 59).getTime();
	const nine = new Date(2026, 8, 22, 9, 0).getTime();
	expect(dueToFire(reminders, {}, early, "09:00")).toEqual([]);
	expect(dueToFire(reminders, {}, nine, "09:00")).toEqual(["remind:a"]);
	// Default is midnight: any time of the day.
	expect(dueToFire(reminders, {}, early)).toEqual(["remind:a"]);
});

/**
 * An undated row offers a date, and the OS picker is the control. Only the
 * empty chip is rendered here: renderToStaticMarkup reads a zustand store
 * through `getInitialState`, so a seeded one renders empty anyway - what the
 * chip says once a date is on it is `dueLabel`/`dueTone`, tested above.
 */
test("the chip offers a date, with the native picker behind it", () => {
	const html = renderToStaticMarkup(
		<DueChip itemKey="jira:BUGT-1" title="BUGT-1: crash" />,
	);
	expect(html).toContain("+ Due");
	expect(html).toContain('type="date"');
});

test("reminders stay with the profile they were set under", () => {
	const store = useReminders.getState();
	store.setProfile("work");
	store.setDue("jira:A-1", "2026-09-22", "Work thing");
	useReminders.getState().setProfile("private");
	expect(useReminders.getState().reminders).toEqual({});
	useReminders.getState().setProfile("work");
	expect(Object.keys(useReminders.getState().reminders)).toEqual(["jira:A-1"]);
});

test("a standalone reminder needs no task: text and a day, stored with the rest", () => {
	useReminders.getState().setProfile("notes");
	const key = useReminders
		.getState()
		.addNote("  Call the bank  ", "2026-09-23", "15:30");
	expect(isNote(key)).toBe(true);
	const r = useReminders.getState().reminders[key];
	expect(r).toEqual({ due: "2026-09-23", title: "Call the bank", at: "15:30" });
	expect(r?.resume).toBeUndefined();
	// Without a time it falls back to the shared notify time, like the rest.
	const plain = useReminders.getState().addNote("Water plants", "2026-09-23");
	expect(useReminders.getState().reminders[plain]?.at).toBeUndefined();
	expect(plain).not.toBe(key);
	// Done drops it like any other reminder.
	useReminders.getState().clear(key);
	expect(useReminders.getState().reminders[key]).toBeUndefined();
	useReminders.getState().clear(plain);
});

test("a timed reminder fires at its own time on its day, not at notifyAt", () => {
	const reminders = {
		"note:a": { due: "2026-09-22", title: "a", at: "15:30" },
		"note:b": { due: "2026-09-22", title: "b" },
	};
	const nine = new Date(2026, 8, 22, 9, 0).getTime();
	const threeThirty = new Date(2026, 8, 22, 15, 30).getTime();
	expect(dueToFire(reminders, {}, nine, "09:00")).toEqual(["note:b"]);
	expect(dueToFire(reminders, {}, threeThirty, "09:00")).toEqual([
		"note:a",
		"note:b",
	]);
	// An early time beats a late notifyAt.
	const early = { "note:c": { due: "2026-09-22", title: "c", at: "07:00" } };
	expect(
		dueToFire(early, {}, new Date(2026, 8, 22, 7).getTime(), "09:00"),
	).toEqual(["note:c"]);
	// Missed its day: it nags with the others at notifyAt.
	const tomorrow = new Date(2026, 8, 23, 9).getTime();
	expect(dueToFire(reminders, {}, tomorrow, "09:00")).toEqual([
		"note:a",
		"note:b",
	]);
});

test("a timed reminder is due on its day only once the clock reaches it", () => {
	const nine = new Date(2026, 8, 22, 9, 0).getTime();
	expect(isDue("2026-09-22", nine, "15:30")).toBe(false);
	expect(isDue("2026-09-22", nine, "09:00")).toBe(true);
	expect(isDue("2026-09-21", nine, "23:00")).toBe(true);
	expect(isDue("2026-09-22", nine)).toBe(true);
	expect(isDue("2026-09-23", nine)).toBe(false);
});
