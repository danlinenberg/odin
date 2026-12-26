import { expect, it } from "bun:test";
import { nextGroupOf, splitTitle } from "./next-groups";

const now = new Date(2026, 2, 10, 12).getTime();
const HOUR = 3_600_000;
const ticket = {
	source: "Jira" as const,
	urgency: null,
	ask: { kind: "assigned" as const, at: now - 50 * HOUR },
};
const ask = {
	source: "Slack" as const,
	urgency: "high" as const,
	ask: { kind: "asked" as const, at: now - HOUR },
};
const none = { due: null, queued: false, parked: false, now };

it("puts a task in the group that says who acts and when", () => {
	expect(nextGroupOf(ticket, none)).toBe("any");
	expect(nextGroupOf(ask, none)).toBe("now");
	expect(nextGroupOf(ask, { ...none, now: now + 9 * HOUR })).toBe("today");
	expect(nextGroupOf(ticket, { ...none, due: "2026-03-10" })).toBe("now");
	expect(nextGroupOf(ticket, { ...none, due: "2026-03-08" })).toBe("now");
	expect(nextGroupOf(ask, { ...none, due: "2026-03-11" })).toBe("dated");
});

it("lets your own choice win, except over a date that has come", () => {
	expect(nextGroupOf(ticket, { ...none, queued: true })).toBe("today");
	expect(
		nextGroupOf(ticket, { ...none, queued: true, due: "2026-03-20" }),
	).toBe("today");
	expect(
		nextGroupOf(ticket, { ...none, queued: true, due: "2026-03-09" }),
	).toBe("now");
	expect(nextGroupOf(ask, { ...none, parked: true, due: "2026-03-09" })).toBe(
		"waiting",
	);
});

it("takes the number off a ticket's or PR's title, and no other", () => {
	expect(
		splitTitle({ source: "GitHub", title: "acme/web#83: fix: a charge" }),
	).toEqual({ id: "web#83", title: "fix: a charge" });
	expect(splitTitle({ source: "Jira", title: "SUP-9: Wrong total" })).toEqual({
		id: "SUP-9",
		title: "Wrong total",
	});
	expect(splitTitle({ source: "Slack", title: "SUP-9: any news?" })).toEqual({
		id: null,
		title: "SUP-9: any news?",
	});
});
