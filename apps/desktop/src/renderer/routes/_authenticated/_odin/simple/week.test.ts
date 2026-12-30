import { describe, expect, it } from "bun:test";
import type { Placed } from "./simple-rows";
import { runsOfWeek, weekOf } from "./week";

// A Wednesday, at noon.
const NOW = new Date(2026, 5, 10, 12).getTime();
const row = (key: string, over: Partial<Placed> = {}): Placed => ({
	key,
	high: false,
	status: "todo",
	place: "later",
	due: null,
	at: 0,
	...over,
});
const keys = (rows: Placed[]) => rows.map((r) => r.key);

describe("the next seven days", () => {
	it("puts each task on its day, and late or running ones on today", () => {
		const { days, after } = weekOf(
			[
				row("friday", { due: "2026-06-12" }),
				row("late", { due: "2026-06-01" }),
				row("tonight", { place: "tonight" }),
				row("running", { status: "progress", due: "2026-06-12" }),
				row("last day", { due: "2026-06-16" }),
				row("next week", { due: "2026-06-17" }),
				row("no date"),
			],
			NOW,
		);
		expect(days).toHaveLength(7);
		expect(days[0]?.day).toBe("2026-06-10");
		expect(keys(days[0]?.rows ?? [])).toEqual(["late", "tonight", "running"]);
		expect(keys(days[2]?.rows ?? [])).toEqual(["friday"]);
		expect(keys(days[6]?.rows ?? [])).toEqual(["last day"]);
		expect(keys(after)).toEqual(["next week"]);
	});

	it("shows a repeating task on each day it still runs", () => {
		const days = runsOfWeek(
			[
				{ id: "late", title: "Late", cron: "30 18 * * *" },
				{ id: "weekdays", title: "Weekdays", cron: "0 9 * * 1-5" },
				{ id: "midnight", title: "Midnight", cron: "0 0 * * 4" },
				{ id: "off", title: "Off", cron: "0 9 * * *", paused: true },
				{ id: "hourly", title: "Hourly", cron: "0 * * * 0" },
			],
			NOW,
		);
		const ids = days.map((day) => day.map((run) => run.id));
		// Today's 09:00 has passed.
		expect(ids).toEqual([
			["late"],
			["midnight", "weekdays", "late"],
			["weekdays", "late"],
			["late"],
			["hourly", "late"],
			["weekdays", "late"],
			["weekdays", "late"],
		]);
		expect(days[1]?.map((run) => run.when)).toEqual([
			"00:00",
			"09:00",
			"18:30",
		]);
		expect(days[4]?.[0]?.when).not.toBe("00:00");
	});
});
