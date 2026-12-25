import { toast } from "@odin/ui/sonner";
import { useEffect, useRef } from "react";
import { emojify } from "renderer/lib/emoji";
import { electronTrpcClient } from "renderer/lib/trpc-client";
import { useTabsStore } from "renderer/stores/tabs/store";
import { AUTO_START_SOURCES } from "shared/auto-start";
import { QUEUE_STARTED_TAG } from "shared/odin-tags";
import { type AllItem, livePanesOn } from "../all/all-items";
import { useNextInLineQueue } from "../board/NextInLine";
import { dayOf, useReminders } from "../components/Reminders";
import { startedOnHost } from "./host-started";

/** How often the waiting rows are handed to the main process. */
const LOOK_EVERY_MS = 30_000;

const SOURCES = new Set<string>(AUTO_START_SOURCES);

/**
 * Settings > Remote > Auto-start new tasks: while the remote host is on,
 * start a session there on every new task from a source switched on. The
 * main process decides what is new (claimNewTasks) and hands each row out
 * once; a row still waiting is then started as if you clicked Start, on the
 * host, without asking for context or pulling the board into view. Mounted in
 * the Odin shell so it runs whichever view is open.
 */
export function useRemoteAutoStart(): void {
	const queue = useNextInLineQueue(true);
	// The interval reads the latest rows and start without restarting.
	const latest = useRef(queue);
	latest.current = queue;

	useEffect(() => {
		let busy = false;
		const look = async () => {
			if (busy) return;
			busy = true;
			try {
				// Every row, not only the waiting ones: an old task whose session
				// ended would otherwise come back as new and start again.
				const { rows: all, slackTaken, loaded } = latest.current;
				// Only a day you set in Odin holds a task back: a due date from Jira
				// or Notion is a deadline, and the work starts before it.
				const { reminders } = useReminders.getState();
				const today = dayOf(Date.now());
				const rows = [
					...all
						.filter((item) => SOURCES.has(item.source))
						.map((item) => ({
							source: item.source,
							key: item.key,
							later: (reminders[item.key]?.due ?? "") > today,
						})),
					...slackTaken.map((key) => ({ source: "Slack", key })),
				];
				// No rows and no feed answered yet: still loading, nothing to learn.
				if (rows.length === 0 && loaded.length === 0) return;
				const keys = await electronTrpcClient.remoteHost.claimNewTasks.mutate({
					rows,
					loaded,
				});
				for (const key of keys) {
					const item = latest.current.waiting.find((row) => row.key === key);
					// One failed start must not cost the rows claimed after it.
					if (item) await startOne(item).catch(() => {});
				}
			} catch {
				// The next look tries again; a claimed row is not handed out twice.
			} finally {
				busy = false;
			}
		};
		const startOne = async (item: AllItem) => {
			const { start, duplicateFor } = latest.current;
			// The live board, not the last render's: a Huginn or session
			// action=start may have put this task's card up a moment ago.
			const panes = Object.values(useTabsStore.getState().panes);
			if (livePanesOn(panes, item).length) return;
			if (duplicateFor(item)) return;
			// A task on a thread the host's Night Agent already ran, not yet
			// adopted onto the board: the minute this computer wakes.
			if (item.source === "Tasks" && (await startedOnHost(item.launch.brief)))
				return;
			// The Slack launch reaction starts its rows too: one claim for both.
			if (item.source === "Slack") {
				const { claimed } = await electronTrpcClient.slack.claimLaunch.mutate({
					id: item.launch.key,
				});
				if (!claimed) return;
			}
			const result = await start(item, undefined, {
				guidelines: "",
				images: [],
				onHost: true,
				// A Slack reaction is the ask, as with the launch reaction. The
				// launch reaction's own auto-launch reaches its rows first, so a
				// row started here is taken as a Queue-reaction one.
				...(item.source === "Slack"
					? { tags: ["auto-started", QUEUE_STARTED_TAG] }
					: {}),
			});
			if (result.ok)
				toast.success(
					`Auto-started from ${item.source}: ${emojify(item.title)}`,
				);
		};
		const timer = setInterval(() => void look(), LOOK_EVERY_MS);
		return () => clearInterval(timer);
	}, []);
}
