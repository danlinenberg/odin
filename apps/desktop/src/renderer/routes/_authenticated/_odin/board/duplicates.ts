import type { SelectWorkLog } from "@odin/local-db";
import { sentryRefs } from "shared/sentry-refs";
import type { Pane } from "shared/tabs-types";
import type { AllItem } from "../all/all-items";

export type LedgerRow = Pick<
	SelectWorkLog,
	"externalId" | "title" | "startedAt"
> & {
	/** The ledger's feed, or "tasks" for a live session on one of my own tasks. */
	source: SelectWorkLog["source"] | "tasks";
	/** The whole ask, for its refs: a live session's brief. The ledger keeps none. */
	text?: string;
	/** One of my own open tasks, not a session: `startedAt` is when it was added. */
	added?: boolean;
};

/** A Jira key or a PR link - what names one piece of work in every feed. */
const REF =
	/\b[A-Z][A-Z0-9]+-\d+\b|https:\/\/github\.com\/[^/\s]+\/[^/\s]+\/pull\/\d+/g;
/**
 * A Slack thread, as a permalink (a reply's carries its parent in thread_ts)
 * or as a Slack row's feed id `C0123:1795628465.453299`. A task made from a
 * pasted thread link and the Slack row for that thread share nothing else.
 */
const SLACK_LINK =
	/slack\.com\/archives\/([A-Z0-9]+)\/p(\d{10})(\d{6})(?:[^\s|>]*?[?&]thread_ts=(\d+\.\d+))?/g;
const SLACK_ID = /^([CDG][A-Z0-9]+):(\d+\.\d+)$/;
const KEY_PREFIX = /^[A-Z][A-Z0-9]+-\d+:\s*/;
// Shorter than this and unrelated asks share a title ("report issue").
const MIN_TITLE_WORDS = 4;
// Words that carry no topic: two wordings of one ask differ mostly in these.
const FILLER = new Set(
	"a an the to from in on of for and or but is are be it its this that with when then so should shouldnt not no dont don t do does please can we i me my our you your there here".split(
		" ",
	),
);
// Share this much of their topic words and two titles are one ask reworded.
const SAME_ASK = 0.75;

export function refs(...texts: (string | null | undefined)[]): string[] {
	return [
		...texts.flatMap((text) => text?.match(REF) ?? []),
		...sentryRefs(...texts),
		...texts.flatMap((text) => {
			const id = text?.match(SLACK_ID);
			if (id) return [`slack:${id[1]}:${id[2]}`];
			return Array.from(
				text?.matchAll(SLACK_LINK) ?? [],
				(m) => `slack:${m[1]}:${m[4] ?? `${m[2]}.${m[3]}`}`,
			);
		}),
	];
}

/**
 * Every Slack message the texts link, and the first message of its thread,
 * as `slack:C0123:1795628465.453299`: the key of a Slack row, and of a
 * message the host's Night Agent picks itself.
 */
export function threadKeys(...texts: (string | null | undefined)[]): string[] {
	return [
		...new Set(
			texts.flatMap((text) =>
				Array.from(text?.matchAll(SLACK_LINK) ?? []).flatMap((m) => [
					`slack:${m[1]}:${m[2]}.${m[3]}`,
					...(m[4] ? [`slack:${m[1]}:${m[4]}`] : []),
				]),
			),
		),
	];
}

/** The title minus its Jira key, case and punctuation - or "" if too short to trust. */
export function titleKey(title: string): string {
	const words = title
		.replace(KEY_PREFIX, "")
		.toLowerCase()
		.split(/[^\p{L}\p{N}]+/u)
		.filter(Boolean);
	return words.length >= MIN_TITLE_WORDS ? words.join(" ") : "";
}

/** A title's topic words, or none if too few to trust. */
export function topicWords(title: string): Set<string> {
	const words = new Set(
		title
			.replace(KEY_PREFIX, "")
			.toLowerCase()
			.split(/[^\p{L}\p{N}]+/u)
			.filter((word) => word && !FILLER.has(word)),
	);
	return words.size >= MIN_TITLE_WORDS ? words : new Set();
}

/** Two titles for one ask in other words: most of their topic words shared. */
export function sameAsk(a: Set<string>, b: Set<string>): boolean {
	if (a.size === 0 || b.size === 0) return false;
	let shared = 0;
	for (const word of a) if (b.has(word)) shared++;
	return shared / (a.size + b.size - shared) >= SAME_ASK;
}

/**
 * The ledger row this item probably repeats: the same ask reaching Next in
 * line through a second feed - a Slack ping about a Jira ticket - after a
 * session already ran on the first. The ledger's own dedupe is per feed id,
 * so it can't see that. Same ticket or PR, or the same title.
 *
 * `ledger` can also carry the live sessions (with their brief as `text`), so
 * a Sentry alert posted to a channel and DMed a minute later is caught while
 * the first session is still running.
 *
 * Only a Slack row's body counts: a message linking a ticket is about it,
 * while a ticket or PR description cites other tickets in passing. Of my own
 * task's notes only a Slack thread link counts: a task made from a thread
 * (its notes open with the link) is that thread's ask.
 */
export function duplicateOf(
	item: AllItem,
	ledger: LedgerRow[],
): LedgerRow | null {
	const mine = new Set(
		refs(
			item.launch.title,
			item.url,
			item.source === "Slack" ? item.launch.key : null,
			item.source === "Slack" ? item.body : null,
		).concat(item.source === "Tasks" ? threadKeys(item.body) : []),
	);
	const title = titleKey(item.launch.title);
	const words = topicWords(item.launch.title);
	return (
		ledger.find((row) => {
			if (row.externalId === item.launch.key) return false;
			// Of two open tasks for one ask, only the later one repeats - and a
			// task already merged into this one is no longer another task.
			if (
				row.added &&
				(row.startedAt >= item.createdAt ||
					item.also?.some((copy) => copy.launch.key === row.externalId))
			)
				return false;
			const keys = rowKeys(row);
			return (
				keys.refs.some((ref) => mine.has(ref)) ||
				(title !== "" && keys.title === title) ||
				sameAsk(words, keys.words)
			);
		}) ?? null
	);
}

/**
 * The older waiting task each task repeats, by row key: the pairs Next in line
 * suggests merging. The same test as duplicateOf, across every feed, so a
 * Slack ping about a ticket still in line finds that ticket.
 */
export function waitingRepeats(waiting: AllItem[]): Map<string, AllItem> {
	const rows = waiting.map(
		(item): LedgerRow => ({
			source: "tasks",
			externalId: item.launch.key,
			title: item.launch.title,
			startedAt: item.createdAt,
			added: true,
			text: [item.url, item.source === "Slack" && item.body]
				.filter(Boolean)
				.join(" "),
		}),
	);
	return new Map(
		waiting.flatMap((item) => {
			const row = duplicateOf(item, rows);
			return row ? [[item.key, waiting[rows.indexOf(row)]] as const] : [];
		}),
	);
}

// Every Next in line row is checked against up to 1000 ledger rows on each
// render, so each row's regexes run once, not once per row per render.
const keyCache = new WeakMap<
	LedgerRow,
	{ refs: string[]; title: string; words: Set<string> }
>();
function rowKeys(row: LedgerRow) {
	let keys = keyCache.get(row);
	if (!keys) {
		keys = {
			refs: refs(row.title, row.externalId, row.text),
			title: titleKey(row.title),
			words: topicWords(row.title),
		};
		keyCache.set(row, keys);
	}
	return keys;
}

/**
 * The task sessions still running, as ledger rows that carry their brief. A
 * session's ledger row has only its title, so two Sentry alerts for one issue
 * - titled by whatever each message said - only match on the brief's link.
 * Sessions on my own tasks count too: they never reach the ledger, so a task
 * "ACME-12: ..." with its session open left the Jira row ACME-12 looking new.
 */
export function liveRows(panes: Pane[], now: number): LedgerRow[] {
	return panes.flatMap((pane) =>
		!pane.completed && (pane.odinPageId || pane.odinTaskTitle)
			? [
					{
						source:
							pane.odinSource === "slack"
								? "reactions"
								: (pane.odinSource ?? "tasks"),
						externalId: pane.odinPageId ?? pane.id,
						title: pane.odinTaskTitle ?? pane.name,
						startedAt: now,
						// A grouped session's brief names its siblings' tickets on
						// purpose (a leader lists every part it hands out), so only
						// its title says what it works on.
						text: pane.odinGroup ? undefined : pane.odinBrief,
					},
				]
			: [],
	);
}

/**
 * My own open tasks, as rows a newer task can repeat: the same ask typed
 * twice, in other words, days apart, never reaches the ledger or a session.
 */
export function ownTaskRows(
	tasks: { id: string; title: string; createdAt: number }[],
): LedgerRow[] {
	return tasks.map((task) => ({
		source: "tasks",
		externalId: task.id,
		title: task.title,
		startedAt: task.createdAt,
		added: true,
	}));
}
