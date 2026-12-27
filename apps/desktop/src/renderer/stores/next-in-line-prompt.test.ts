import { describe, expect, test } from "bun:test";
import {
	canPickForTonight,
	inOffHours,
	MAX_NIGHT_PICKS,
	runsOnlyPicks,
	toggleNightPick,
	useNextInLinePrompt,
} from "./next-in-line-prompt";

const at = (hhmm: string) => new Date(`2026-10-01T${hhmm}:00`);

test("a window that wraps midnight", () => {
	expect(inOffHours(at("23:30"), "23:00", "07:00")).toBe(true);
	expect(inOffHours(at("03:00"), "23:00", "07:00")).toBe(true);
	expect(inOffHours(at("07:00"), "23:00", "07:00")).toBe(false);
	expect(inOffHours(at("12:00"), "23:00", "07:00")).toBe(false);
});

test("a same-day window", () => {
	expect(inOffHours(at("13:00"), "12:00", "14:00")).toBe(true);
	expect(inOffHours(at("14:00"), "12:00", "14:00")).toBe(false);
	expect(inOffHours(at("11:59"), "12:00", "14:00")).toBe(false);
});

test("night picks toggle, and stop at the cap", () => {
	const picks = () => useNextInLinePrompt.getState().offHours.picked;
	toggleNightPick("a");
	toggleNightPick("b");
	toggleNightPick("a");
	expect(picks()).toEqual(["b"]);
	for (let i = 0; i < MAX_NIGHT_PICKS + 5; i++) toggleNightPick(`k${i}`);
	expect(picks().length).toBe(MAX_NIGHT_PICKS);
});

test("only rows Next in line holds can be picked for tonight", () => {
	for (const source of ["Tasks", "Slack", "Jira", "GitHub", "Notion"])
		expect(canPickForTonight({ source })).toBe(true);
	expect(canPickForTonight({ source: "Email" })).toBe(false);
	expect(canPickForTonight({ source: "ClickUp" })).toBe(false);
});

describe("logNight", () => {
	test("collapses a repeat of the last line and keeps the newest 300", () => {
		const { logNight } = useNextInLinePrompt.getState();
		useNextInLinePrompt.setState({ nightLog: [] });
		logNight("On battery");
		logNight("On battery");
		expect(useNextInLinePrompt.getState().nightLog).toHaveLength(1);
		for (let i = 0; i < 400; i++) logNight(`line ${i}`);
		const log = useNextInLinePrompt.getState().nightLog;
		expect(log).toHaveLength(300);
		expect(log.at(-1)?.event).toBe("line 399");
	});
});

describe("logNight with a started session", () => {
	test("keeps what it started, and the time it really started", () => {
		const { logNight } = useNextInLinePrompt.getState();
		useNextInLinePrompt.setState({ nightLog: [] });
		logNight('"Fix the build" ran on odin-remote overnight.', {
			started: {
				key: "gh:1",
				title: "Fix the build",
				source: "GitHub",
				sessionId: "abc",
			},
			at: "2026-10-18T23:05:00.000Z",
		});
		logNight("Sent odin-remote tonight's plan.", { night: 1760828400000 });
		const [ran, plan] = useNextInLinePrompt.getState().nightLog;
		expect(ran?.at).toBe("2026-10-18T23:05:00.000Z");
		expect(ran?.started).toEqual({
			key: "gh:1",
			title: "Fix the build",
			source: "GitHub",
			sessionId: "abc",
		});
		expect(plan?.night).toBe(1760828400000);
		expect(plan?.started).toBeUndefined();
	});
});

test("the window follows the picked time zone, not this computer's clock", () => {
	// 02:00 UTC: 21:00 the evening before in New York, 11:00 in Tokyo.
	const now = new Date("2026-12-01T02:00:00Z");
	expect(inOffHours(now, "20:00", "23:00", "America/New_York")).toBe(true);
	expect(inOffHours(now, "20:00", "23:00", "Asia/Tokyo")).toBe(false);
});

test("a night Simple mode turned on never starts what you did not pick", () => {
	const { setOffHours } = useNextInLinePrompt.getState();
	const only = (picks: boolean) =>
		runsOnlyPicks(useNextInLinePrompt.getState().offHours, picks);
	setOffHours({ enabled: true, picksOnly: true, afterPicks: "ranked" });
	expect(only(false)).toBe(true);
	setOffHours({ maxSessions: 3 });
	expect(only(false)).toBe(true);
	// Turned on by hand on the Night Agent page: a full night again.
	setOffHours({ enabled: true });
	expect(only(false)).toBe(false);
	expect(only(true)).toBe(false);
	setOffHours({ afterPicks: "stop" });
	expect(only(true)).toBe(true);
});
