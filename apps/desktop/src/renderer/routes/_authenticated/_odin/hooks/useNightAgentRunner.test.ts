import { describe, expect, test } from "bun:test";
import {
	nightCandidates,
	nightInstructions,
	nightWindow,
} from "./useNightAgentRunner";

const at = (iso: string) => new Date(iso);
const secs = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);

describe("nightWindow", () => {
	test("with a time zone, the hours are that zone's", () => {
		// 23:00-07:00 in New York (UTC-5 in December), asked at 21:00 there.
		expect(
			nightWindow(
				new Date("2026-12-01T02:00:00Z"),
				"23:00",
				"07:00",
				"America/New_York",
			),
		).toEqual({
			from: Date.parse("2026-12-01T04:00:00Z") / 1000,
			to: Date.parse("2026-12-01T12:00:00Z") / 1000,
		});
	});

	test("before the window: tonight's, across midnight", () => {
		expect(nightWindow(at("2026-10-19T18:00:00"), "23:00", "07:00")).toEqual({
			from: secs("2026-10-19T23:00:00"),
			to: secs("2026-10-20T07:00:00"),
		});
	});

	test("after midnight inside it: the one that started yesterday", () => {
		expect(nightWindow(at("2026-10-20T02:00:00"), "23:00", "07:00")).toEqual({
			from: secs("2026-10-19T23:00:00"),
			to: secs("2026-10-20T07:00:00"),
		});
	});

	test("a window within one day, already over: tomorrow's", () => {
		expect(nightWindow(at("2026-10-19T16:00:00"), "09:00", "12:00")).toEqual({
			from: secs("2026-10-20T09:00:00"),
			to: secs("2026-10-20T12:00:00"),
		});
	});
});

describe("nightCandidates", () => {
	const row = (key: string) => ({ key });
	test("starts only ranked rows, in rank order, after pins, never hidden ones", () => {
		const ranking = {
			order: new Map([
				["b", 0],
				["a", 1],
			]),
			hidden: new Set(["skipme", "pin2"]),
		};
		const got = nightCandidates(
			[row("pin1"), row("pin2")],
			[row("a"), row("skipme"), row("unranked"), row("b")],
			ranking,
		);
		expect(got.map((r) => r.key)).toEqual(["pin1", "b", "a"]);
	});
});

describe("nightInstructions", () => {
	test("tells the ranking that rows not to run go in hide", () => {
		expect(nightInstructions("", "Do not run deletion requests")).toContain(
			'goes in "hide"',
		);
		expect(nightInstructions("sort", "")).toBe("sort");
	});
});
