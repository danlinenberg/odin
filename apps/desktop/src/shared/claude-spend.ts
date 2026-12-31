/** Usage credits spent this month, on top of the Claude plan. */
export interface ClaudeSpend {
	/** With its currency: "$61.23". */
	used: string;
	/** Null when no monthly limit is set. */
	limit: string | null;
	/** Of the limit; 0 without one. */
	percent: number;
	/** When the month's count starts over. */
	resetsAt: string;
}

/**
 * The `extra_usage` part of Claude's usage response. Amounts come in minor
 * units (cents). Credits that are off still count when some were spent this
 * month: Claude can turn them off once the limit is reached.
 */
export function claudeSpend(extra: unknown, now: Date): ClaudeSpend | null {
	const v = extra as {
		is_enabled?: boolean;
		used_credits?: number | null;
		monthly_limit?: number | null;
		currency?: string | null;
		decimal_places?: number | null;
	} | null;
	if (typeof v?.used_credits !== "number") return null;
	if (!v.is_enabled && v.used_credits === 0) return null;
	const money = new Intl.NumberFormat("en-US", {
		style: "currency",
		currency: v.currency ?? "USD",
		trailingZeroDisplay: "stripIfInteger",
	});
	const format = (minor: number) =>
		money.format(minor / 10 ** (v.decimal_places ?? 2));
	const limit = v.monthly_limit ?? null;
	return {
		used: format(v.used_credits),
		limit: limit === null ? null : format(limit),
		percent: limit ? Math.round((v.used_credits / limit) * 100) : 0,
		resetsAt: new Date(
			Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1),
		).toISOString(),
	};
}
