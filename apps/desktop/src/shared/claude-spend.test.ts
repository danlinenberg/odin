import { expect, test } from "bun:test";
import { claudeSpend } from "./claude-spend";

const NOW = new Date("2026-12-30T12:00:00Z");
const extra = {
	is_enabled: true,
	monthly_limit: 150_000,
	used_credits: 126_123,
	currency: "USD",
	decimal_places: 2,
};

test("reads cents as dollars, and starts over on the 1st", () => {
	expect(claudeSpend(extra, NOW)).toEqual({
		used: "$1,261.23",
		limit: "$1,500",
		percent: 84,
		resetsAt: "2027-01-01T00:00:00.000Z",
	});
});

test("no monthly limit: the spend alone", () => {
	expect(claudeSpend({ ...extra, monthly_limit: null }, NOW)).toMatchObject({
		used: "$1,261.23",
		limit: null,
		percent: 0,
	});
});

test("credits turned off: shown only when some were spent", () => {
	const off = { ...extra, is_enabled: false };
	expect(claudeSpend(off, NOW)?.used).toBe("$1,261.23");
	expect(claudeSpend({ ...off, used_credits: 0 }, NOW)).toBeNull();
	expect(claudeSpend({ ...off, used_credits: null }, NOW)).toBeNull();
	expect(claudeSpend(null, NOW)).toBeNull();
	expect(claudeSpend(undefined, NOW)).toBeNull();
});
