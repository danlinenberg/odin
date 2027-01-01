import { desc, eq } from "drizzle-orm";
import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import { type InsertSlackReaction, slackReactions } from "./schema";

/**
 * Store a message that is new to this profile. When another profile on the
 * same Slack workspace already has it, its started and done marks come along:
 * finished work would otherwise show as new, and a launch reaction would start
 * the same message twice.
 */
export function insertSlackReaction(
	db: Pick<BaseSQLiteDatabase<"sync", unknown>, "select" | "insert">,
	row: InsertSlackReaction,
): void {
	const handled = db
		.select({
			startedAt: slackReactions.startedAt,
			doneAt: slackReactions.doneAt,
			summaryTitle: slackReactions.summaryTitle,
		})
		.from(slackReactions)
		.where(eq(slackReactions.id, row.id))
		.orderBy(desc(slackReactions.lastSeenAt))
		.limit(1)
		.get();
	db.insert(slackReactions)
		.values({ ...row, ...handled })
		.onConflictDoNothing()
		.run();
}
