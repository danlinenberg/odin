import { useEffect, useRef } from "react";
import { electronTrpcClient } from "renderer/lib/trpc-client";
import { useDoneStore } from "renderer/stores/done";
import {
	inOffHours,
	runsOnlyPicks,
	useNextInLinePrompt,
	wallClock,
} from "renderer/stores/next-in-line-prompt";
import { useTabsStore } from "renderer/stores/tabs/store";
import { awsSignInNeeded } from "shared/host-setup";
import type { AllItem } from "../all/all-items";
import { useTaskMeta } from "../all/task-meta";
import type { StartResult } from "../all/use-start-item";
import { useNextInLineQueue } from "../board/NextInLine";
import {
	hostPickedItem,
	missedLine,
	missedLogged,
	nextWindows,
	nightExclude,
	PLAN_NIGHTS,
	retryDelayMs,
	type SendFailure,
	sendFailedLine,
	shouldAlert,
} from "./night-send";

const TICK_MS = 60_000;
/** Ticks this far apart mean the runner wasn't running in between. */
const GAP_MS = 5 * TICK_MS;

/**
 * What the night's ranking was asked with, and what it said. `seen` is every
 * row it was shown, so a row that arrived since forces a fresh one.
 */
interface NightRanking {
	instructions: string;
	seen: Set<string>;
	order: Map<string, number>;
	hidden: Set<string>;
}

/**
 * Tonight's window as epoch seconds: the one we're in, or the next one. The
 * host runs on its own clock and timezone, so it gets absolute times. The
 * hours are in `timeZone`, or this computer's zone without one.
 */
export function nightWindow(
	now: Date,
	start: string,
	end: string,
	timeZone?: string,
): { from: number; to: number } {
	// How far the zone's clock is ahead of UTC at `t`, in ms.
	const ahead = (t: number) => {
		const c = wallClock(new Date(t), timeZone);
		return (
			Date.UTC(c.year, c.month, c.day, c.hour, c.minute) -
			Math.floor(t / 60_000) * 60_000
		);
	};
	const at = (day: Date, hhmm: string) => {
		const [h, m] = hhmm.split(":").map(Number);
		if (!timeZone) {
			const d = new Date(day);
			d.setHours(h ?? 0, m ?? 0, 0, 0);
			return d;
		}
		const { year, month, day: date } = wallClock(day, timeZone);
		const wall = Date.UTC(year, month, date, h ?? 0, m ?? 0);
		// Twice, so an hour right after a clock change lands on the new offset.
		return new Date(wall - ahead(wall - ahead(wall)));
	};
	const dayMs = 86_400_000;
	for (const offset of [-1, 0, 1]) {
		const from = at(new Date(now.getTime() + offset * dayMs), start);
		let to = at(from, end);
		if (to <= from) to = new Date(to.getTime() + dayMs);
		if (now < to)
			return {
				from: Math.floor(from.getTime() / 1000),
				to: Math.floor(to.getTime() / 1000),
			};
	}
	throw new Error("no window");
}

/** Plans re-sent this often while the laptop is awake, so the host's tokens stay fresh. */
const RESEND_MS = 30 * 60_000;
/** How often the board checks what the host started. */
const ADOPT_EVERY_TICKS = 5;

/** Your sort words plus the Night Agent ones - what the night ranking obeys. */
export function nightInstructions(sort: string, offHours: string): string {
	return [
		sort,
		offHours &&
			`For the overnight run, which starts these one by one while I'm away:\n${offHours}\nEvery task these say not to run, start or pick up goes in "hide", not "order".`,
	]
		.filter(Boolean)
		.join("\n\n");
}

/**
 * The rows a night may start, in order: pins first, then only rows the
 * ranking put in its order. A row it left out of both its order and its
 * hide list is not started - at night nobody is there to stop a wrong one.
 */
export function nightCandidates<Row extends { key: string }>(
	pinned: Row[],
	unpinned: Row[],
	ranking: Pick<NightRanking, "order" | "hidden">,
): Row[] {
	const { order, hidden } = ranking;
	const ranked = unpinned
		.filter((row) => order.has(row.key))
		.toSorted(
			(a, b) => (order.get(a.key) as number) - (order.get(b.key) as number),
		);
	return [...pinned, ...ranked].filter((row) => !hidden.has(row.key));
}

/**
 * Night Agent: inside the window set in Settings → Backlog, start the top
 * of Next in line, wait for that session to stop working, start the next -
 * until the window closes or the night's ceiling is hit. One at a time, so
 * the morning is a column of finished turns rather than a pile-up.
 *
 * Which row is "the top" is the model's call, asked with your sort words and
 * the Night Agent instructions, so "don't include X" in either keeps X out.
 * Asked again before a start whenever the words changed or new rows came in:
 * an edit applies to the very next session.
 *
 * Odin keeps the computer from idle sleep meanwhile, so no Caffeinate is
 * needed. It runs only on power: on battery it starts nothing and lets go. A closed laptop lid still sleeps it: no app can stop that.
 *
 * Move it to main the day it has to run with the window shut.
 *
 * Every decision lands in the store's `nightLog`, so Huginn (and you) can
 * say what ran and why a night started nothing.
 */
export function useNightAgentRunner() {
	const queue = useNextInLineQueue(true);
	const latest = useRef(queue);
	latest.current = queue;
	// Keys already tried this run, so a launch that doesn't take the row out
	// of the queue can't start it again every minute.
	const tried = useRef(new Set<string>());
	const night = useRef<NightRanking | null>(null);
	// The last plan sent to the remote host, when, and the night it is for.
	const sent = useRef<{ signature: string; at: number; night: number } | null>(
		null,
	);
	// The send failing now, retried with backoff until it goes through.
	const failure = useRef<SendFailure | null>(null);
	// The night the host's plan is for, as it last said; null: none, or not read yet.
	const hostPlanFrom = useRef<number | null>(null);
	// When the host's plan ends (epoch seconds): sent from here or read from the host.
	const hostPlanUntil = useRef<number | null>(null);
	// The night (window start, ms) already alerted about a missing plan.
	const alerted = useRef<number | null>(null);

	useEffect(() => {
		let running = false;
		let ticks = 0;
		let awake = false;
		// Idle sleep would stop the tick and the sessions with it, so Odin holds
		// it off itself for the window, and past it while the last one works.
		const keepAwake = (next: boolean) => {
			if (next === awake) return;
			awake = next;
			void electronTrpcClient.device.keepAwake.mutate(next).catch(() => {
				awake = !next;
			});
		};
		/**
		 * The line for a start: what it started, with a way back to it, or why
		 * it didn't. Written after the launch, so a failed one doesn't read as
		 * started in the morning.
		 */
		const logStart = (
			item: AllItem,
			launched: StartResult,
			how: "pick" | "ranked",
		) => {
			const { logNight } = useNextInLinePrompt.getState();
			if (!launched.ok)
				return logNight(
					`Couldn't start "${item.title}" (${item.source}): ${launched.error}`,
				);
			logNight(
				how === "pick"
					? `Started your pick "${item.title}" (${item.source}).`
					: `Started "${item.title}" (${item.source}), top of the ranking.`,
				{
					started: {
						key: item.key,
						title: item.title,
						source: item.source,
						sessionId: launched.sessionId,
					},
				},
			);
		};
		/**
		 * The night's order: your picks, then the ranking (asked when stale).
		 * `forNight` is the window the plan is for, so its lines file under it.
		 */
		const tonight = async (instructions: string, forNight?: number) => {
			const { offHours, setOffHours, logNight } =
				useNextInLinePrompt.getState();
			const { waiting, rankInput, duplicateFor, pinned, unpinned } =
				latest.current;
			const byKey = new Map(waiting.map((row) => [row.key, row]));
			const picks = offHours.picked
				.map((key) => byKey.get(key))
				.filter((row) => row !== undefined);
			if (waiting.length && picks.length < offHours.picked.length)
				setOffHours({ picked: picks.map((row) => row.key) });
			if (runsOnlyPicks(offHours, picks.length > 0)) return picks;
			const stale =
				night.current?.instructions !== instructions ||
				waiting.some((row) => !night.current?.seen.has(row.key));
			if (stale) {
				const ranking =
					await electronTrpcClient.backlogReview.rankNextInLine.query({
						...rankInput(waiting),
						instructions,
						fresh: true,
					});
				night.current = {
					instructions,
					seen: new Set(waiting.map((row) => row.key)),
					order: new Map(ranking.keys.map((key, i) => [key, i])),
					hidden: new Set(ranking.hidden),
				};
				logNight(
					`Ranked ${waiting.length} waiting rows for the remote host; your instructions ruled out ${ranking.hidden.length}.`,
					{ night: forNight },
				);
			}
			const rest = nightCandidates(
				pinned,
				unpinned,
				night.current as NightRanking,
			).filter((row) => !duplicateFor(row));
			return [...picks, ...rest.filter((row) => !picks.includes(row))];
		};

		/** Remote host mode: send the plan when it changed, adopt what the host started. */
		const runOnHost = async (name: string, now: Date, span: string) => {
			const { offHours, logNight } = useNextInLinePrompt.getState();
			if (ticks++ % ADOPT_EVERY_TICKS === 0) {
				const { started, planFrom, planUntil, missed } =
					await electronTrpcClient.remoteHost.nightStarted.query();
				hostPlanFrom.current = planFrom;
				hostPlanUntil.current = planUntil;
				// Windows that opened there with no plan, while this computer was away.
				const span = `${offHours.start}-${offHours.end}`;
				for (const miss of missed) {
					const night = miss.night * 1000;
					if (missedLogged(useNextInLinePrompt.getState().nightLog, night))
						continue;
					logNight(missedLine(span, name, failure.current?.error ?? null), {
						night,
						at: new Date(miss.at * 1000).toISOString(),
					});
				}
				const panes = Object.values(useTabsStore.getState().panes);
				// The host's ledger holds every night: a run adopted before, or
				// older than a plan reaches, stays off the board once closed there.
				const adoptedLog = useNextInLinePrompt.getState().nightLog;
				const oldest = Date.now() / 1000 - (PLAN_NIGHTS + 1) * 86_400;
				for (const run of started) {
					if (
						// The phone's starts with the Mac closed are useAwayTasksSync's.
						run.away ||
						run.at < oldest ||
						panes.some((pane) => pane.claudeSessionId === run.sessionId) ||
						adoptedLog.some(
							(entry) => entry.started?.sessionId === run.sessionId,
						)
					)
						continue;
					// A message the host picked itself while this computer was away
					// has no row here yet: it gets one built from what the host kept.
					const item =
						latest.current.waiting.find((row) => row.key === run.key) ??
						hostPickedItem(run);
					if (!item) continue;
					const adopted = await latest.current.start(item, {
						instructions: offHours.instructions,
						hostSession: run.sessionId,
					});
					if (!adopted.ok) {
						logNight(
							`Couldn't put "${run.title}" from ${name} on the board: ${adopted.error}`,
						);
						continue;
					}
					// Dated when the host started it, not when this computer woke.
					logNight(
						`"${run.title}" ran on ${name} overnight - it's on the board now.`,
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
			}
			const window = nightWindow(
				now,
				offHours.start,
				offHours.end,
				offHours.timeZone,
			);
			const instructions = nightInstructions(
				latest.current.prompt,
				offHours.instructions,
			);
			const forNight = window.from * 1000;
			// A few past the cap, so a task that fails to start still leaves a night's worth.
			const order = (await tonight(instructions, forNight)).slice(
				0,
				offHours.maxSessions + 3,
			);
			// The next nights too, so a host this computer stops reaching goes on.
			const nights = nextWindows(window, PLAN_NIGHTS, (at) =>
				nightWindow(at, offHours.start, offHours.end, offHours.timeZone),
			);
			const exclude = nightExclude(
				Object.keys(useDoneStore.getState().done),
				useNextInLinePrompt.getState().nightLog,
				latest.current.taken,
			);
			// A night of picks only stays that way on the host too.
			const picksOnly = runsOnlyPicks(offHours, offHours.picked.length > 0);
			const signature = JSON.stringify([
				window,
				offHours.maxSessions,
				offHours.instructions,
				// Notes too, so an edit to one reaches the host now, not at the resend.
				order.map((row) => [
					row.key,
					row.launch.description,
					useTaskMeta.getState().notes[row.key],
				]),
				exclude,
				picksOnly,
			]);
			if (
				sent.current?.signature === signature &&
				Date.now() - sent.current.at < RESEND_MS
			)
				return;
			const tasks = [];
			for (const item of order) {
				const plan = await latest.current.planOnHost(
					item,
					offHours.instructions,
				);
				tasks.push({
					key: item.key,
					title: item.title,
					sessionId: plan.sessionId,
					repoPath: plan.repoPath,
					prompt: plan.prompt,
				});
			}
			const until = (nights[nights.length - 1] ?? window).to;
			await electronTrpcClient.remoteHost.nightPush.mutate({
				...window,
				cap: offHours.maxSessions,
				tasks,
				nights,
				until,
				exclude,
				...(picksOnly
					? {}
					: {
							fallback: {
								rank: instructions,
								instructions: offHours.instructions,
							},
						}),
			});
			if (sent.current?.signature !== signature || failure.current)
				logNight(
					`Sent ${name} tonight's plan: ${tasks.length} tasks in order, at most ${offHours.maxSessions}, ${span}. It runs there with this computer closed.${failure.current ? ` It went through after ${failure.current.attempts} failed ${failure.current.attempts === 1 ? "try" : "tries"}.` : ""}`,
					{ night: forNight },
				);
			sent.current = { signature, at: Date.now(), night: window.from };
			hostPlanFrom.current = window.from;
			hostPlanUntil.current = until;
		};

		const tick = async () => {
			if (running) return;
			const {
				offHours,
				offHoursStarted,
				offHoursFromPicks,
				setOffHours,
				setOffHoursStarted,
				setOffHoursFromPicks,
				logNight,
				nightLastTick,
				setNightLastTick,
			} = useNextInLinePrompt.getState();
			// Still working, or held by the launch gate: the last one isn't done.
			const busy = Object.values(useTabsStore.getState().panes).find(
				(pane) =>
					!pane.completed &&
					pane.odinTags?.includes("off-hours") &&
					(pane.status === "working" || !!pane.odinQueued),
			);
			const now = new Date();
			const inWindow = inOffHours(
				now,
				offHours.start,
				offHours.end,
				offHours.timeZone,
			);
			const span = `${offHours.start}-${offHours.end}`;
			if (inWindow) {
				const last = nightLastTick ? new Date(nightLastTick) : null;
				if (last && now.getTime() - last.getTime() > GAP_MS)
					logNight(
						`No ticks from ${last.toLocaleString()} to ${now.toLocaleString()}: Odin was shut or the computer was asleep (lid closed or on battery).`,
					);
				setNightLastTick(now.toISOString());
			}
			if (!offHours.enabled) {
				if (inWindow)
					logNight(`Off in Settings, so the ${span} window starts nothing.`);
				return keepAwake(false);
			}
			// With the remote host on, the night runs there - lid closed or not.
			// This computer only keeps the host's plan current and puts what the
			// host started on the board; it starts nothing itself.
			const host = (
				await electronTrpcClient.remoteHost.get.query().catch(() => null)
			)?.host;
			if (host?.on) {
				keepAwake(false);
				if (running) return;
				const name = host.name || host.instanceId;
				const window = nightWindow(
					now,
					offHours.start,
					offHours.end,
					offHours.timeZone,
				);
				const forNight = window.from * 1000;
				// An AWS sign-in made since the last failure (the alert's click,
				// Settings, a session) is worth a try right away.
				const failed = failure.current;
				if (
					failed &&
					Date.now() < failed.nextAt &&
					awsSignInNeeded(failed.error) &&
					(await electronTrpcClient.remoteHost.awsSignedIn
						.query()
						.catch(() => false))
				)
					failed.nextAt = 0;
				if (!failure.current || Date.now() >= failure.current.nextAt) {
					running = true;
					try {
						await runOnHost(name, now, span);
						failure.current = null;
					} catch (error) {
						const message =
							error instanceof Error ? error.message : String(error);
						const attempts = (failure.current?.attempts ?? 0) + 1;
						// A new error gets a line; the same one again only retries.
						if (failure.current?.error !== message)
							logNight(
								sendFailedLine(
									name,
									message,
									(hostPlanUntil.current ?? 0) >= window.to,
								),
								{ night: forNight },
							);
						failure.current = {
							error: message,
							attempts,
							nextAt: Date.now() + retryDelayMs(attempts),
						};
					} finally {
						running = false;
					}
				}
				// A plan sent on an earlier night covers this one too, until its last night ends.
				const hasPlan =
					sent.current?.night === window.from ||
					hostPlanFrom.current === window.from ||
					(hostPlanUntil.current ?? 0) >= window.to;
				const failing = failure.current;
				if (
					failing &&
					shouldAlert({
						now: now.getTime(),
						windowFrom: forNight,
						hasPlan,
						alertedFor: alerted.current,
					})
				) {
					alerted.current = forNight;
					logNight(
						`The ${span} window opens soon and ${name} has no plan for it: notified you. ${failing.error}`,
						{ night: forNight },
					);
					void electronTrpcClient.remoteHost.nightAlert
						.mutate({ error: failing.error, opensAt: window.from })
						.catch(() => {});
				}
				if (
					inWindow &&
					failing &&
					!hasPlan &&
					!missedLogged(useNextInLinePrompt.getState().nightLog, forNight)
				)
					logNight(missedLine(span, name, failing.error), {
						night: forNight,
					});
				return;
			}
			// Power only: on battery it starts nothing and lets the computer sleep.
			const onBattery = await electronTrpcClient.device.onBattery
				.query()
				.catch(() => false);
			keepAwake(!onBattery && (inWindow || !!busy));
			if (!inWindow) {
				if (night.current || offHoursStarted)
					logNight(
						`Window ${span} closed: ${offHoursStarted} of at most ${offHours.maxSessions} started.`,
					);
				if (offHoursStarted) setOffHoursStarted(0);
				if (offHoursFromPicks) setOffHoursFromPicks(false);
				tried.current.clear();
				night.current = null;
				return;
			}
			if (onBattery)
				return logNight("On battery: starting nothing until on power.");
			if (offHoursStarted >= offHours.maxSessions)
				return logNight(
					`Reached tonight's cap of ${offHours.maxSessions} sessions.`,
				);
			if (busy)
				return logNight(
					`Waiting for "${busy.odinTaskTitle ?? busy.name}" to stop working.`,
				);
			running = true;
			try {
				const { waiting, rankInput, prompt, start, duplicateFor } =
					latest.current;
				if (offHours.picked.length) {
					// Picks are yours, so the ranking and its hides don't apply to them.
					const byKey = new Map(waiting.map((row) => [row.key, row]));
					// A pick the feed no longer lists is dropped, so it can't hold a cap slot.
					if (waiting.length && offHours.picked.some((key) => !byKey.has(key)))
						setOffHours({
							picked: offHours.picked.filter((key) => byKey.has(key)),
						});
					const item = offHours.picked
						.map((key) => byKey.get(key))
						.find(
							(row) => row && !tried.current.has(row.key) && !duplicateFor(row),
						);
					if (item) {
						tried.current.add(item.key);
						setOffHours({
							picked: offHours.picked.filter((key) => key !== item.key),
						});
						setOffHoursFromPicks(true);
						setOffHoursStarted(offHoursStarted + 1);
						logStart(
							item,
							await start(item, { instructions: offHours.instructions }),
							"pick",
						);
						return;
					}
				}
				// A night with picks runs only picks, unless you said to go on after them.
				if (
					runsOnlyPicks(
						offHours,
						offHours.picked.length > 0 || offHoursFromPicks,
					)
				)
					return logNight(
						offHours.picksOnly
							? "Runs only the tasks you picked, and none is left to start."
							: 'Picks all started, and "after picks" is set to stop: starting nothing more.',
					);
				const instructions = nightInstructions(prompt, offHours.instructions);
				const stale =
					night.current?.instructions !== instructions ||
					waiting.some((row) => !night.current?.seen.has(row.key));
				if (stale) {
					// A failed ranking starts nothing: without it, nothing says which
					// rows your instructions rule out.
					const ranking =
						await electronTrpcClient.backlogReview.rankNextInLine.query({
							...rankInput(waiting),
							instructions,
							fresh: true,
						});
					night.current = {
						instructions,
						seen: new Set(waiting.map((row) => row.key)),
						order: new Map(ranking.keys.map((key, i) => [key, i])),
						hidden: new Set(ranking.hidden),
					};
					const ruledOut = waiting
						.filter((row) => ranking.hidden.includes(row.key))
						.map((row) => `"${row.title}"`);
					logNight(
						`Ranked ${waiting.length} waiting rows; your instructions ruled out ${ruledOut.length}${ruledOut.length ? `: ${ruledOut.join(", ")}` : ""}.`,
					);
				}
				const ranking = night.current as NightRanking;
				const { pinned, unpinned } = latest.current;
				const item = nightCandidates(pinned, unpinned, ranking).find(
					(row) => !tried.current.has(row.key) && !duplicateFor(row),
				);
				if (!item)
					return logNight(
						`Nothing left to start: ${waiting.length} waiting, ${ranking.hidden.size} ruled out, ${tried.current.size} already tried, the rest unranked or marked duplicates.`,
					);
				tried.current.add(item.key);
				setOffHoursStarted(offHoursStarted + 1);
				logStart(
					item,
					await start(item, { instructions: offHours.instructions }),
					"ranked",
				);
			} catch (error) {
				logNight(
					`Ranking failed, so it started nothing: ${error instanceof Error ? error.message : String(error)}`,
				);
			} finally {
				running = false;
			}
		};
		const id = setInterval(() => void tick(), TICK_MS);
		return () => {
			clearInterval(id);
			keepAwake(false);
		};
	}, []);
}
