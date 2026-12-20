import { describe, expect, test } from "bun:test";
import { lastTime, needsPrep, slackLines } from "./meeting-prep";

const prep = (over: object) => ({
	id: "a",
	title: "Weekly",
	start: 0,
	text: "",
	writtenAt: 0,
	...over,
});

describe("meeting prep", () => {
	test("written once, again when stale and the meeting is ahead", () => {
		const hour = 60 * 60_000;
		expect(needsPrep(undefined, 10 * hour, 0)).toBe(true);
		expect(needsPrep(prep({ writtenAt: 0 }), 10 * hour, hour)).toBe(false);
		expect(needsPrep(prep({ writtenAt: 0 }), 10 * hour, 7 * hour)).toBe(true);
		expect(needsPrep(prep({ writtenAt: 0 }), 10 * hour, 11 * hour)).toBe(false);
		// New prep instructions rewrite a fresh prep while the meeting is ahead.
		expect(needsPrep(prep({ writtenAt: 0 }), 10 * hour, hour, "ask X")).toBe(
			true,
		);
		expect(
			needsPrep(
				prep({ writtenAt: 0, note: "ask X" }),
				10 * hour,
				hour,
				"ask X",
			),
		).toBe(false);
		expect(
			needsPrep(prep({ writtenAt: 0 }), 10 * hour, 11 * hour, "ask X"),
		).toBe(false);
	});
	test("last time is the newest earlier prep with the same title", () => {
		const all = {
			a: prep({ id: "a", start: 1 }),
			b: prep({ id: "b", start: 5 }),
			c: prep({ id: "c", start: 9 }),
			d: prep({ id: "d", start: 7, title: "Other" }),
		};
		expect(lastTime(all, "Weekly", 9)?.id).toBe("b");
		expect(lastTime(all, "Weekly", 1)).toBeNull();
	});
	test("slack search answer to lines", () => {
		const body = JSON.stringify({
			messages: {
				matches: [
					{
						username: "alex",
						text: "the  export\nis done",
						channel: { name: "dev" },
					},
				],
			},
		});
		expect(slackLines(`HTTP 200\n${body}`)).toBe(
			"- #dev alex: the export is done",
		);
		expect(slackLines("HTTP 401\nnope")).toBeNull();
	});
});
