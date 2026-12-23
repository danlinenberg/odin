import { useEffect, useRef } from "react";
import { electronTrpcClient } from "renderer/lib/trpc-client";
import { useDoneStore } from "renderer/stores/done";
import { useNextInLinePrompt } from "renderer/stores/next-in-line-prompt";
import { useTabsStore } from "renderer/stores/tabs/store";
import { AWAY_TASKS, NIGHT_TASK_PLACEHOLDER } from "shared/away-tasks";
import { type AllItem, allItems } from "../all/all-items";
import { useNextInLineQueue } from "../board/NextInLine";
import { endSession } from "./useDone";
import { useMyTasks } from "./useOdinTasks";
import { usePaneMeta } from "./usePaneMeta";

const TICK_MS = 60_000;
/** Sent again this often while the Mac is awake, so the host's tokens stay fresh. */
const RESEND_MS = 30 * 60_000;
/** How often the board checks what the phone started there. */
const ADOPT_EVERY_TICKS = 5;
/**
 * After the Mac wakes, the board checks on every tick for this many ticks: a
 * row the phone started there can still be loading into Next in line here,
 * and the host can take a moment to be reachable again.
 */
const EAGER_TICKS = 5;

/** The ticks stopped for a while: the Mac slept, and is back. */
export const wokeUp = (lastTick: number, now: number): boolean =>
	now - lastTick > 3 * TICK_MS;

/** A phone start older than the list's reach isn't put on the board. */
const ADOPT_DAYS = 4;

/**
 * What the host's own board leaves out: what is Done here, and every row a
 * session here took (now or ever), which Next in line hides the same way.
 * A taken row never comes back on a newer mention, as here.
 */
export function hostDone(
	done: Record<string, { at: number; url: string | null }>,
	taken: string[],
): Record<string, { at: number; url: string | null }> {
	const out: Record<string, { at: number; url: string | null }> = {};
	for (const key of taken)
		out[key] = { at: Number.MAX_SAFE_INTEGER, url: null };
	for (const [key, row] of Object.entries(done))
		out[key] = { at: row.at, url: row.url };
	return out;
}

/**
 * My own Tasks the host's board can still list. The list keeps every task ever
 * finished, and the host would only drop those again.
 */
export function openTodos<T extends { id: string }>(
	todos: T[],
	done: ReturnType<typeof hostDone>,
): T[] {
	return todos.filter((task) => !done[`task:${task.id}`]);
}

/** A run the board should adopt: the phone's, not on the board, not adopted before. */
export function adoptable(
	run: { away?: boolean; sessionId: string; at: number },
	onBoard: Set<string>,
	now = Date.now(),
): boolean {
	return (
		!!run.away &&
		run.at >= now / 1000 - ADOPT_DAYS * 86_400 &&
		!onBoard.has(run.sessionId)
	);
}

/**
 * Tasks with the Mac closed (Settings > Remote > Phone): while it is on and
 * the remote host is in use, the top of Next in line goes to the host as
 * ready session scripts (main/lib/remote-host/away), with a session template
 * and what is done here, so the host also fetches the board itself
 * (main/lib/phone/host/feeds) and the phone can start any row there with this
 * Mac asleep or shut. When the Mac is back, what the
 * phone started there comes onto the board, attached to its host session.
 */
/** A task typed on the phone there, as a Tasks row the board can adopt (phone/host/inbox). */
export function typedItem(task: {
	key: string;
	title: string;
	text: string;
	at: number;
}) {
	return allItems({
		tasks: [
			{
				id: task.key.slice("task:".length),
				title: task.title,
				notes: task.text.split("\n").slice(1).join("\n").trim(),
				createdAt: task.at,
			},
		],
		slack: [],
		jira: [],
		pulls: [],
		notion: [],
	})[0];
}

/**
 * The board's sessions on a conversation the phone marked Done on the host.
 * One adopted here before the Done would stay on the board, idle, for good.
 */
export function panesOnSession(
	sessionId: string,
	panes: Record<string, { claudeSessionId?: string | null }>,
	sessionIdByPane: Record<string, string | undefined>,
): string[] {
	if (!sessionId) return [];
	return Object.keys(panes).filter(
		(id) => (panes[id].claudeSessionId ?? sessionIdByPane[id]) === sessionId,
	);
}

/**
 * The Done marks not taken in before. A mark stays on the host until the
 * host's own lists leave its row out, so the same one is read again: taken in
 * once, a Done undone here since is not put back.
 */
export function newMarks<
	T extends { key: string | null; sessionId: string; at: number },
>(marks: T[], seen: Set<string>): T[] {
	return marks.filter((mark) => {
		const id = `${mark.key}|${mark.sessionId}|${mark.at}`;
		if (seen.has(id)) return false;
		seen.add(id);
		return true;
	});
}

export function useAwayTasksSync() {
	const queue = useNextInLineQueue();
	const latest = useRef(queue);
	latest.current = queue;
	const myTasks = useMyTasks();
	const mine = useRef(myTasks);
	mine.current = myTasks;

	useEffect(() => {
		let running = false;
		let ticks = 0;
		let sent: { signature: string; at: number } | null = null;
		let lastTick = Date.now();
		let eager = 0;
		const seenMarks = new Set<string>();
		/** The newest Done mark taken in that the host still keeps. */
		let marksUntil = 0;
		// The host forgets the Done marks only once it has what they stood for:
		// the Done list (awayPush) and the board (awayInbox sends it first).
		// Dropped when read, a push that failed, or the Mac asleep again before
		// it, left the host listing the task or session again.
		const forgetMarks = async () => {
			if (!marksUntil) return;
			await electronTrpcClient.remoteHost.awayInbox.mutate({
				before: marksUntil,
				only: "done",
			});
			marksUntil = 0;
		};
		const tick = async () => {
			// Back from sleep: what the phone started there comes onto the
			// board now, not at the next five-minute check.
			if (wokeUp(lastTick, Date.now())) eager = EAGER_TICKS;
			lastTick = Date.now();
			if (running) return;
			const host = (
				await electronTrpcClient.remoteHost.get.query().catch(() => null)
			)?.host;
			if (!host?.on || !host.awayTasks) {
				sent = null;
				return;
			}
			running = true;
			try {
				const name = host.name || host.instanceId;
				const due = ticks++ % ADOPT_EVERY_TICKS === 0;
				if (due || eager-- > 0) {
					const { started } =
						await electronTrpcClient.remoteHost.nightStarted.query();
					const { nightLog, logNight } = useNextInLinePrompt.getState();
					const onBoard = new Set<string>();
					for (const pane of Object.values(useTabsStore.getState().panes))
						if (pane.claudeSessionId) onBoard.add(pane.claudeSessionId);
					for (const entry of nightLog)
						if (entry.started?.sessionId) onBoard.add(entry.started.sessionId);
					// What the phone typed and put away there meanwhile.
					const inbox = await electronTrpcClient.remoteHost.awayInbox.mutate();
					const fresh = newMarks(inbox.done, seenMarks);
					marksUntil = Math.max(marksUntil, ...inbox.done.map((row) => row.at));
					for (const mark of inbox.done) {
						// A session ended there isn't put on the board.
						onBoard.add(mark.sessionId);
						// One already on the board ends here too.
						for (const paneId of panesOnSession(
							mark.sessionId,
							useTabsStore.getState().panes,
							usePaneMeta.getState().sessionIdByPane,
						))
							endSession(paneId);
						if (mark.key && fresh.includes(mark))
							useDoneStore.getState().setDone(mark.key, {
								title: mark.title,
								source: "",
								url: null,
							});
					}
					const startedKeys = new Set(started.map((run) => run.key));
					for (const task of inbox.added) {
						if (startedKeys.has(task.key)) continue;
						const id = mine.current.add(task.text);
						// Typed and marked Done on the phone before this Mac saw it:
						// it gets a new id here, so the Done goes on that one.
						if (id && inbox.done.some((mark) => mark.key === task.key))
							useDoneStore.getState().setDone(`task:${id}`, {
								title: task.title,
								source: "Tasks",
								url: null,
							});
						logNight(
							`"${task.title}" was added from your phone - it's in Tasks now.`,
						);
					}
					const typed = (key: string) => {
						const task = inbox.added.find((row) => row.key === key);
						return task ? typedItem(task) : undefined;
					};
					for (const run of started) {
						if (!adoptable(run, onBoard)) continue;
						const item =
							latest.current.waiting.find((row) => row.key === run.key) ??
							typed(run.key);
						if (!item) continue;
						const adopted = await latest.current.start(item, {
							instructions: "",
							hostSession: run.sessionId,
							away: true,
						});
						if (!adopted.ok) continue;
						onBoard.add(run.sessionId);
						logNight(
							`"${run.title}" was started on ${name} from your phone - it's on the board now.`,
							{
								started: {
									key: run.key,
									title: run.title,
									source: item.source,
									sessionId: run.sessionId,
								},
								at: new Date(run.at * 1000).toISOString(),
							},
						);
					}
					// Taken in: the host forgets what was typed. The Done marks
					// stay until the host has the Done list and the board.
					const last = Math.max(0, ...inbox.added.map((row) => row.at));
					if (last)
						await electronTrpcClient.remoteHost.awayInbox.mutate({
							before: last,
							only: "added",
						});
				}
				const { pinned, unpinned, duplicateFor, planOnHost, taken } =
					latest.current;
				const order = [...pinned, ...unpinned]
					.filter((row) => !duplicateFor(row))
					.slice(0, AWAY_TASKS);
				// Done or started here, so the host's own board leaves it out too.
				const doneHere = useDoneStore.getState().done;
				const done = hostDone(doneHere, taken);
				// My own Tasks, for the host's board.
				const todos = openTodos(mine.current.todos, done).map(
					({ id, title, notes, createdAt, priority, skill }) => ({
						id,
						title,
						notes,
						createdAt,
						priority,
						skill,
					}),
				);
				const signature = JSON.stringify([
					order.map((row) => row.key),
					todos.map((task) => [task.id, task.title, task.notes]),
					Object.keys(doneHere).length,
					Math.max(0, ...Object.values(doneHere).map((row) => row.at)),
					taken.toSorted(),
				]);
				if (sent?.signature === signature && Date.now() - sent.at < RESEND_MS) {
					await forgetMarks();
					return;
				}
				const tasks = [];
				for (const item of order) {
					const plan = await planOnHost(item, "", true);
					tasks.push({
						key: item.key,
						title: item.title,
						sessionId: plan.sessionId,
						repoPath: plan.repoPath,
						prompt: plan.prompt,
					});
				}
				// The session any row the host fetches itself starts in: your
				// rules and instructions, its text in place of the placeholder.
				const template = await planOnHost(
					{
						launch: {
							key: "host-board",
							title: NIGHT_TASK_PLACEHOLDER,
							description: null,
							contact: null,
							brief: "",
						},
					} as AllItem,
					"",
					true,
				);
				await electronTrpcClient.remoteHost.awayPush.mutate({
					tasks,
					template: template.prompt,
					done,
					todos,
				});
				sent = { signature, at: Date.now() };
				await forgetMarks();
			} catch (error) {
				console.warn("[away-tasks]", error);
			} finally {
				running = false;
			}
		};
		void tick();
		const id = setInterval(() => void tick(), TICK_MS);
		// The network is back, as it is after a wake: check at once.
		const online = () => {
			eager = EAGER_TICKS;
			void tick();
		};
		window.addEventListener("online", online);
		return () => {
			clearInterval(id);
			window.removeEventListener("online", online);
		};
	}, []);
}
