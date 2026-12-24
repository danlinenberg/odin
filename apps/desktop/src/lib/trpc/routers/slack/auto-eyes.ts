/**
 * Auto-eyes @-mentions - Odin adds the Queue emoji to any new Slack message
 * that @-mentions my user id, so it lands in the queue and the sender sees
 * I've seen it. Opt-in: needs the `reactions:write` scope and the Settings
 * switch.
 *
 * Pure helpers live here (no network, no db), so they're testable on their
 * own (see auto-eyes.test.ts). The sync that calls Slack lives in index.ts
 * beside the rest of the Slack feed, where the API client is already set up.
 */

/** A `search.messages` match, trimmed to the fields auto-eyes needs. */
export interface MentionMatch {
	/** Slack ts of the message, "1700000000.123456". */
	ts?: string;
	/** Author's user id. Skipped when it's mine. */
	user?: string;
	/** `bot_message`, `channel_join`, etc. We skip everything but a plain message. */
	subtype?: string;
	text?: string;
	channel?: { id?: string };
}

/** The message ids auto-eyes should react to this sync. */
export interface PickResult {
	/** Rows to call `reactions.add` on, oldest first. */
	toReact: { channelId: string; messageTs: string }[];
	/** Max ts seen across all considered matches, for the "already handled" cursor. */
	newestTs: string | null;
}

/**
 * Which matches to react to, given the matches `search.messages` returned and
 * the cursor of the last ts we already handled.
 *
 * Skips my own messages, bot/system posts, matches older than the baseline,
 * matches at or before the cursor, and anything missing a channel or ts.
 * Returns them oldest first so a crash mid-sync still advances the cursor
 * through the ones that did land.
 */
export function pickAutoEyesTargets({
	matches,
	myUserId,
	baselineMs,
	lastHandledTs,
}: {
	matches: MentionMatch[];
	myUserId: string;
	/** Nothing older than this is reacted to. ms since epoch. */
	baselineMs: number;
	/** Highest ts already handled, or "0" on first run. */
	lastHandledTs: string;
}): PickResult {
	const baselineTs = baselineMs / 1000;
	const toReact: { channelId: string; messageTs: string }[] = [];
	let newestTs: string | null = null;
	for (const match of matches) {
		const ts = match.ts;
		const channelId = match.channel?.id;
		if (!ts || !channelId) continue;
		const n = Number(ts);
		if (!Number.isFinite(n)) continue;
		if (newestTs === null || n > Number(newestTs)) newestTs = ts;
		if (match.subtype) continue;
		if (match.user === myUserId) continue;
		if (n <= baselineTs) continue;
		if (Number(lastHandledTs) && n <= Number(lastHandledTs)) continue;
		toReact.push({ channelId, messageTs: ts });
	}
	toReact.sort((a, b) => Number(a.messageTs) - Number(b.messageTs));
	return { toReact, newestTs };
}

/**
 * Slack's `search.messages` `after:` filter is a whole day and exclusive, so
 * the day before the baseline covers the baseline's own day.
 */
export function afterDateFor(baselineMs: number): string {
	return new Date(baselineMs - 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}
