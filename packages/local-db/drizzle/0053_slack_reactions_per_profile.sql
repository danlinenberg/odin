CREATE TABLE `__new_slack_reactions` (
	`id` text NOT NULL,
	`profile_id` text DEFAULT 'default' NOT NULL,
	`channel_id` text NOT NULL,
	`channel_name` text,
	`message_ts` text NOT NULL,
	`author_id` text,
	`author_name` text,
	`text` text DEFAULT '' NOT NULL,
	`permalink` text,
	`first_seen_at` integer NOT NULL,
	`last_seen_at` integer NOT NULL,
	`unreacted_at` integer,
	`started_at` integer,
	`done_at` integer,
	`summary_title` text,
	PRIMARY KEY(`profile_id`, `id`)
);
--> statement-breakpoint
INSERT INTO `__new_slack_reactions`("id", "profile_id", "channel_id", "channel_name", "message_ts", "author_id", "author_name", "text", "permalink", "first_seen_at", "last_seen_at", "unreacted_at", "started_at", "done_at", "summary_title") SELECT "id", "profile_id", "channel_id", "channel_name", "message_ts", "author_id", "author_name", "text", "permalink", "first_seen_at", "last_seen_at", "unreacted_at", "started_at", "done_at", "summary_title" FROM `slack_reactions`;--> statement-breakpoint
DROP TABLE `slack_reactions`;--> statement-breakpoint
ALTER TABLE `__new_slack_reactions` RENAME TO `slack_reactions`;--> statement-breakpoint
CREATE INDEX `slack_reactions_first_seen_at_idx` ON `slack_reactions` (`first_seen_at`);--> statement-breakpoint
CREATE INDEX `slack_reactions_done_at_idx` ON `slack_reactions` (`done_at`);