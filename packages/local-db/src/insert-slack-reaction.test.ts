import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { insertSlackReaction } from "./insert-slack-reaction";
import { slackReactions } from "./schema";

const MIGRATIONS = join(import.meta.dir, "../drizzle");

test("a second profile on the same Slack workspace gets the same messages", () => {
	const sqlite = new Database(":memory:");
	// The table's own migrations: others need functions only the app registers.
	for (const file of readdirSync(MIGRATIONS).sort()) {
		if (!file.endsWith(".sql")) continue;
		const sql = readFileSync(join(MIGRATIONS, file), "utf-8");
		if (!sql.includes("slack_reactions")) continue;
		// Rows stored before the key was per profile are kept, marks and all.
		if (file.startsWith("0053"))
			sqlite.exec(
				`INSERT INTO slack_reactions (id, channel_id, message_ts, first_seen_at, last_seen_at, started_at, done_at, summary_title)
				VALUES ('C0123:1.1', 'C0123', '1.1', 1, 1, NULL, NULL, NULL),
				('C0123:2.2', 'C0123', '2.2', 1, 1, 4, 5, 'Fix login')`,
			);
		sqlite.exec(sql);
	}
	const db = drizzle(sqlite);
	const add = (messageTs: string) =>
		insertSlackReaction(db, {
			id: `C0123:${messageTs}`,
			profileId: "second",
			channelId: "C0123",
			messageTs,
			firstSeenAt: 9,
			lastSeenAt: 9,
		});
	add("1.1");
	add("2.2");
	// Storing a message twice adds nothing.
	add("1.1");

	const rows = (profileId: string) =>
		db
			.select()
			.from(slackReactions)
			.where(eq(slackReactions.profileId, profileId))
			.all()
			.map((r) => [r.id, r.startedAt, r.doneAt, r.summaryTitle]);
	const expected = [
		["C0123:1.1", null, null, null],
		["C0123:2.2", 4, 5, "Fix login"],
	];
	expect(rows("default")).toEqual(expected);
	expect(rows("second")).toEqual(expected);
});
