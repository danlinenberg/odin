import { describe, expect, test } from "bun:test";
import {
	afterDateFor,
	type MentionMatch,
	pickAutoEyesTargets,
} from "./auto-eyes";

const ME = "U_ME";
const BASELINE = Date.UTC(2026, 11, 20); // 2026-12-20

function match(
	ts: string,
	overrides: Partial<MentionMatch> = {},
): MentionMatch {
	return {
		ts,
		user: "U_OTHER",
		channel: { id: "C1" },
		text: `hi <@${ME}>`,
		...overrides,
	};
}

/** ms → Slack ts string (seconds with decimals). */
function tsAt(ms: number): string {
	return (ms / 1000).toFixed(6);
}

describe("pickAutoEyesTargets", () => {
	test("picks a plain message newer than the baseline", () => {
		const m = match(tsAt(BASELINE + 60_000));
		const out = pickAutoEyesTargets({
			matches: [m],
			myUserId: ME,
			baselineMs: BASELINE,
			lastHandledTs: "0",
		});
		expect(out.toReact).toEqual([
			{ channelId: "C1", messageTs: m.ts as string },
		]);
	});

	test("skips my own messages", () => {
		const m = match(tsAt(BASELINE + 60_000), { user: ME });
		const out = pickAutoEyesTargets({
			matches: [m],
			myUserId: ME,
			baselineMs: BASELINE,
			lastHandledTs: "0",
		});
		expect(out.toReact).toEqual([]);
	});

	test("skips bot and system messages", () => {
		const out = pickAutoEyesTargets({
			matches: [
				match(tsAt(BASELINE + 60_000), { subtype: "bot_message" }),
				match(tsAt(BASELINE + 120_000), { subtype: "channel_join" }),
			],
			myUserId: ME,
			baselineMs: BASELINE,
			lastHandledTs: "0",
		});
		expect(out.toReact).toEqual([]);
	});

	test("skips matches at or before the baseline", () => {
		const out = pickAutoEyesTargets({
			matches: [match(tsAt(BASELINE - 60_000)), match(tsAt(BASELINE))],
			myUserId: ME,
			baselineMs: BASELINE,
			lastHandledTs: "0",
		});
		expect(out.toReact).toEqual([]);
	});

	test("skips matches at or before the cursor, picks newer ones", () => {
		const cursor = tsAt(BASELINE + 100_000);
		const m = match(tsAt(BASELINE + 200_000));
		const out = pickAutoEyesTargets({
			matches: [match(cursor), m],
			myUserId: ME,
			baselineMs: BASELINE,
			lastHandledTs: cursor,
		});
		expect(out.toReact).toEqual([
			{ channelId: "C1", messageTs: m.ts as string },
		]);
	});

	test("drops matches without a ts or channel", () => {
		const out = pickAutoEyesTargets({
			matches: [
				match(tsAt(BASELINE + 60_000), { channel: undefined }),
				{ ts: undefined, user: "U_OTHER", channel: { id: "C1" } },
			],
			myUserId: ME,
			baselineMs: BASELINE,
			lastHandledTs: "0",
		});
		expect(out.toReact).toEqual([]);
	});

	test("returns targets oldest first", () => {
		const older = match(tsAt(BASELINE + 60_000));
		const newer = match(tsAt(BASELINE + 120_000), { channel: { id: "C2" } });
		const out = pickAutoEyesTargets({
			matches: [newer, older],
			myUserId: ME,
			baselineMs: BASELINE,
			lastHandledTs: "0",
		});
		expect(out.toReact).toEqual([
			{ channelId: "C1", messageTs: older.ts as string },
			{ channelId: "C2", messageTs: newer.ts as string },
		]);
	});

	test("reports the newest ts seen, even for matches we skipped", () => {
		// A row my own message is still advances the cursor: it's not a fresh
		// mention and we don't want to ask about it again next sync.
		const mine = match(tsAt(BASELINE + 500_000), { user: ME });
		const skipped = match(tsAt(BASELINE - 60_000));
		const out = pickAutoEyesTargets({
			matches: [mine, skipped],
			myUserId: ME,
			baselineMs: BASELINE,
			lastHandledTs: "0",
		});
		expect(out.toReact).toEqual([]);
		expect(out.newestTs).toBe(mine.ts ?? null);
	});
});

describe("afterDateFor", () => {
	test("is the day before the baseline in UTC", () => {
		expect(afterDateFor(Date.UTC(2026, 11, 20, 12))).toBe("2026-12-19");
	});
});
