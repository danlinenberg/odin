import type { OdinSource } from "renderer/hooks/useLaunchTaskSession";
import { talkTaskWith } from "shared/agent-talk-task";
import type { FeedPath } from "../components/feed-counts";
import { isBot } from "../components/is-bot";
import { buildIssuePrompt, buildReviewPrompt } from "../feed-prompts";
import {
	type OdinTask,
	PRIORITY_LABELS,
	priorityOf,
	taskPrompt,
} from "../hooks/odin-task";
import { buildRowPrompt, type NotionRow } from "../notion/rows";
import { buildThreadPrompt } from "../thread-prompt";

/**
 * Everything useLaunchTaskSession needs for a row except the workspace - so
 * All can start a session itself instead of sending you to the feed that
 * knows how. Built where the row is flattened, because that's the last place
 * the source's own fields (the Slack message text, the PR's kind, the Notion
 * page's properties) still exist.
 */
export interface AllLaunch {
	key: string;
	title: string;
	description: string | null;
	contact: string | null;
	brief: string;
	/** Slack/Notion only - the upstream page a pane is matched back to. */
	pageId?: string;
	/** Absent for my own tasks: they're not work anyone delegated. */
	source?: OdinSource;
	/** My own tasks only - the skill the session opens with. */
	skill?: string;
}

/**
 * One row of the All feed - a task from any source, flattened to the few
 * things every source has: a name, where it came from, where to open it.
 */
export interface AllItem {
	/** Unique across sources - two systems can hand out the same id. */
	key: string;
	source:
		| "Tasks"
		| "Slack"
		| "Jira"
		| "GitHub"
		| "Notion"
		| "Email"
		| "ClickUp"
		| "Calendar"
		| "Airtable"
		| "Determ"
		| "Drive";
	/** The feed this row lives in - clicking the title goes there. */
	to: FeedPath;
	title: string;
	/** Upstream link. My own tasks have none: they only exist in Odin. */
	url: string | null;
	/** A message that is only a screenshot: its src, shown in place of text. */
	image?: string;
	/** Who it's from - the reporter, the author, the person who asked. */
	person: string | null;
	/** Their picture in the source, shown when they aren't in my Slack. */
	photo?: string;
	/** Where it stands upstream. My own tasks have no status but done. */
	status: string | null;
	/** Where it lives - the project, the repo, the channel. */
	context: string | null;
	/** However the source names it - High, Highest, P1. Ours are PRIORITY_LABELS. */
	priority: string | null;
	/** What the source said, when you set your own priority over it. */
	sourcePriority?: string | null;
	/** The same priority in terms every source shares, so one filter fits all. */
	urgency: Urgency;
	/** Sort key in ms. 0 when the source didn't date it. */
	at: number;
	/**
	 * When it landed on your list, in ms - the "Created" sort. A Slack row is
	 * the :eyes: (when Odin first saw it), not the message: an old message you
	 * queue today is new work today. Sources with no such date reuse `at`.
	 */
	createdAt: number;
	/** The date the source itself wants it by - Jira's Due Date. Ours overrides it. */
	dueDate: string | null;
	/** The comment that put it here - Jira's @-mention rows. Null elsewhere. */
	mention: { author: string | null; text: string; at?: string | null } | null;
	/** What the row wants from you and how long it has waited - the band and the reason. */
	ask: Ask;
	/** The long form the card is cut from - a message, a description, a PR body. */
	body: string | null;
	/** Whatever else the source knows that the card has no room for -
	 * label/value pairs for the hover card, in reading order. */
	details: [string, string][];
	/** What to hand `launch` when Start task is clicked on this row. */
	launch: AllLaunch;
	/** The same task in other feeds, folded into this row (merge-duplicates). */
	also?: AllItem[];
	/** Rows you merged into this one by hand (manual-merges): Split undoes it. */
	merged?: boolean;
	/**
	 * My own tasks only: the sessions started on it. Holds the link when a
	 * session's name no longer matches the task's - renamed, retitled from its
	 * brief, or started from New Task with a "/skill" or "!" first line.
	 */
	paneIds?: string[];
}

type MatchPane = {
	id?: string;
	odinPageId?: string;
	odinSource?: string;
	odinTaskTitle?: string;
	odinBrief?: string;
};

/** Is this pane the session started on this row? See useStartAllItem's livePaneFor. */
export function paneWorksOn(pane: MatchPane, item: AllItem): boolean {
	return paneMatchRule(pane, item) != null;
}

/** Which rule ties this pane to this row, or null: Open on board logs it. */
export function paneMatchRule(
	pane: MatchPane,
	item: AllItem,
): "paneIds" | "pageId" | "title" | "brief" | null {
	if (pane.id != null && item.paneIds?.includes(pane.id)) return "paneIds";
	if (item.launch.pageId != null && pane.odinPageId === item.launch.pageId)
		return "pageId";
	// A session started on another message of the same source belongs to that
	// message, even when both say the same thing (a bot posting the same text
	// twice). Title and brief only link sessions that carry no id of this source.
	const source = (s?: string) => (s === "slack" ? "reactions" : s);
	if (
		item.launch.pageId != null &&
		pane.odinPageId != null &&
		pane.odinSource != null &&
		source(pane.odinSource) === source(item.launch.source)
	)
		return null;
	if (pane.odinTaskTitle === item.launch.title) return "title";
	if (pane.odinBrief === item.launch.brief) return "brief";
	return null;
}

type RowPane = MatchPane & {
	id: string;
	completed?: boolean;
};

/** When a pane was made: its id carries the ms (tabs/utils generateId). */
const paneBorn = (id: string) => Number(id.split("-")[1]) || 0;

/**
 * Every session still open on this row, newest first - a task can have
 * several. Open on board takes the first.
 */
export function livePanesOn<P extends RowPane>(panes: P[], item: AllItem): P[] {
	return panes
		.filter((pane) => !pane.completed && paneWorksOn(pane, item))
		.sort((a, b) => paneBorn(b.id) - paneBorn(a.id));
}

/**
 * The newest session started on this very row, matched by its brief alone. A
 * repeating meeting's brief carries its time, so last week's session on the
 * same title is not this occurrence's.
 */
export function briefPaneOn<P extends RowPane>(
	panes: P[],
	item: AllItem,
): P | undefined {
	return panes
		.filter((pane) => pane.odinBrief === item.launch.brief)
		.sort((a, b) => paneBorn(b.id) - paneBorn(a.id))[0];
}

/**
 * The sessions on this row that have to-dos in My notes, newest first, so the
 * task's side panel can list them. A finished session still on the board
 * counts: its to-dos are still there to tick.
 */
export function todoPanesOn<P extends RowPane>(
	panes: P[],
	item: AllItem,
	todosByPane: Record<string, readonly unknown[] | undefined>,
): P[] {
	return panes
		.filter((pane) => todosByPane[pane.id]?.length && paneWorksOn(pane, item))
		.sort((a, b) => paneBorn(b.id) - paneBorn(a.id));
}

/**
 * The row this session was started on. A task that holds the session's id wins
 * over one that only shares its title: tasks can have the same title.
 */
export function rowOfPane<Row extends AllItem>(
	rows: Row[],
	pane: MatchPane,
): Row | undefined {
	return (
		rows.find((row) => paneMatchRule(pane, row) === "paneIds") ??
		rows.find((row) => paneWorksOn(pane, row))
	);
}

/**
 * Done on session `paneId` finishes its row too, unless another session on
 * the same row is still open. A session that is another row's by id isn't on
 * this one, even with the same title.
 */
export function rowFinishedWith(
	panes: RowPane[],
	paneId: string,
	item: AllItem,
	rows: AllItem[],
): boolean {
	return !livePanesOn(panes, item).some(
		(pane) =>
			pane.id !== paneId &&
			(paneMatchRule(pane, item) === "paneIds" ||
				!rows.some((row) => paneMatchRule(pane, row) === "paneIds")),
	);
}

/** Priority, in the three levels every source can be read as. */
export type Urgency = "high" | "medium" | "low" | null;

/** Why a row is on your list at all, and since when (ms; 0 when undated). */
export interface Ask {
	kind:
		| "asked"
		| "mentioned"
		| "review"
		| "assigned"
		| "unread"
		| "own"
		| "meeting";
	at: number;
}

/**
 * Each source names priority its own way - Jira says Highest, Notion says P1,
 * my own tasks say High. One filter can only span them if they answer to the
 * same three words.
 */
export function urgencyOf(priority: string | null | undefined): Urgency {
	const p = (priority ?? "").toLowerCase();
	if (/highest|urgent|critical|blocker|\bhigh\b|\bp[01]\b/.test(p))
		return "high";
	if (/lowest|\blow\b|minor|trivial|\bp[3-9]\b/.test(p)) return "low";
	if (/medium|normal|major|\bp2\b/.test(p)) return "medium";
	return null;
}

/** ISO → ms, and 0 for "no date" so an undated row sinks instead of throwing. */
function ms(iso: string | null | undefined): number {
	const t = iso ? Date.parse(iso) : Number.NaN;
	return Number.isNaN(t) ? 0 : t;
}

/**
 * One formatter for every row: `toLocaleString` with options builds a new
 * Intl.DateTimeFormat per call, and allItems formats a few dates per item on
 * every recompute - the top function in the window's CPU profile.
 */
const WHEN_FORMAT = new Intl.DateTimeFormat(undefined, {
	dateStyle: "medium",
	timeStyle: "short",
});

/** A date as people read it, or null when there isn't one. */
function when(at: string | number | null | undefined): string | null {
	const t = typeof at === "number" ? at : ms(at);
	return t ? WHEN_FORMAT.format(t) : null;
}

/** The pairs that have a value, each label once - an empty field isn't a fact. */
function facts(
	pairs: [string, string | null | undefined][],
): [string, string][] {
	const seen = new Set<string>();
	return pairs.filter((pair): pair is [string, string] => {
		const label = pair[0].toLowerCase();
		if (!pair[1]?.trim() || seen.has(label)) return false;
		seen.add(label);
		return true;
	});
}

/**
 * Every feed as one list, newest first.
 *
 * Same rules the tab badges use - Slack counts only un-started messages, PRs
 * drop the bots - so All holds exactly what the other tabs claim between them
 * rather than being a second, larger truth. `everything` drops those rules, for
 * Search all: a started Slack thread or your own PR is still worth finding.
 */
export function allItems(
	input: {
		tasks: OdinTask[];
		slack: {
			id: string;
			title: string;
			text: string;
			status: string;
			permalink: string | null;
			channelName: string | null;
			authorName: string | null;
			postedAt: string;
			/** When Odin first saw the :eyes:. Optional: older callers predate it. */
			firstSeenAt?: number;
			image?: string | null;
		}[];
		jira: {
			key: string;
			title: string;
			url: string;
			project: string;
			status: string;
			priority?: string | null;
			reporter?: string | null;
			reporterPhoto?: string;
			updated: string | null;
			dueDate?: string | null;
			mention?: {
				author: string | null;
				text: string;
				at?: string | null;
			} | null;
			issueType?: string | null;
			description?: string | null;
			role?: string;
			created?: string | null;
		}[];
		pulls: {
			id: number;
			url: string;
			title: string;
			repo: string;
			number: number;
			author: string;
			authorPhoto?: string;
			kind: "review" | "mine" | "mentioned";
			updated: string | null;
			draft?: boolean;
			body?: string | null;
			comments?: number;
			created?: string | null;
		}[];
		notion: (NotionRow & {
			pageId: string;
			title: string;
			pageUrl: string;
			status: string | null;
			assignee: string | null;
			priority?: string | null;
			channel?: string | null;
			updatedAt: string | null;
			date: string | null;
		})[];
		/** Unread inbox mail - optional, most callers predate it. */
		emails?: {
			id: string;
			url: string;
			subject: string;
			snippet: string;
			from: string | null;
			fromEmail?: string | null;
			at: string | null;
			junk?: boolean | null;
			important?: boolean | null;
		}[];
		/** Open ClickUp tasks assigned to me - optional, most callers predate it. */
		clickup?: {
			id: string;
			url: string;
			name: string;
			status: string | null;
			priority: string | null;
			list: string | null;
			creator: string | null;
			description: string | null;
			updated: string | null;
			created: string | null;
			dueDate: string | null;
		}[];
		/** Upcoming meetings (main/lib/calendar) - optional, most callers predate it. */
		meetings?: Meeting[];
		/** Records in the linked Airtable views - optional, most callers predate it. */
		airtable?: {
			id: string;
			url: string;
			title: string;
			status: string | null;
			table: string | null;
			created: string | null;
		}[];
		/** The last week of mentions in the linked Determ feeds - optional, most callers predate it. */
		determ?: {
			id: string;
			url: string;
			title: string;
			text: string | null;
			author: string | null;
			type: string | null;
			sentiment: string | null;
			feed: string | null;
			at: string | null;
		}[];
		/** Google Drive files shared with me lately - optional, most callers predate it. */
		drive?: {
			id: string;
			url: string;
			name: string;
			kind: string;
			sharedBy: string | null;
			sharedAt: string | null;
			modified: string | null;
		}[];
	},
	{ everything = false }: { everything?: boolean } = {},
): AllItem[] {
	return [
		...input.tasks.map(
			(task): AllItem => ({
				key: `task:${task.id}`,
				source: "Tasks",
				to: "/my-tasks",
				title: task.title,
				url: null,
				person: talkTaskWith(task.notes),
				status: null,
				context: null,
				priority: PRIORITY_LABELS[priorityOf(task)],
				urgency: urgencyOf(PRIORITY_LABELS[priorityOf(task)]),
				at: task.createdAt,
				createdAt: task.createdAt,
				dueDate: null,
				mention: null,
				ask: { kind: "own", at: task.createdAt },
				body: task.notes || null,
				details: facts([
					["Created", when(task.createdAt)],
					["Skill", task.skill],
				]),
				launch: {
					key: task.id,
					title: task.title,
					description: task.notes || null,
					contact: null,
					brief: taskPrompt(task),
					...(task.skill ? { skill: task.skill } : {}),
				},
				...(task.paneIds?.length || task.paneId
					? { paneIds: task.paneIds ?? [task.paneId as string] }
					: {}),
			}),
		),
		...input.slack
			.filter((row) => everything || row.status === "Not started")
			.map(
				(row): AllItem => ({
					key: `slack:${row.id}`,
					source: "Slack",
					to: "/reactions",
					title: row.title,
					url: row.permalink,
					person: row.authorName,
					// Only Search all sees the others - In progress, Done.
					status: row.status === "Not started" ? null : row.status,
					// A reaction is someone asking me directly - always High.
					priority: "High",
					urgency: "high",
					context: row.channelName,
					at: ms(row.postedAt),
					createdAt: row.firstSeenAt ?? ms(row.postedAt),
					dueDate: null,
					mention: null,
					ask: { kind: "asked", at: row.firstSeenAt ?? ms(row.postedAt) },
					// Read through Odin, which holds the Slack token (main/index.ts).
					...(row.image
						? {
								image: `odin-attachment://slack/${encodeURIComponent(row.image)}`,
							}
						: {}),
					body: row.image ? null : row.text || null,
					details: facts([
						["Channel", row.channelName],
						["From", row.authorName],
						["Posted", when(row.postedAt)],
						["Queued", when(row.firstSeenAt)],
					]),
					launch: {
						key: row.id,
						title: row.title,
						// A queued message always has a permalink; the empty string
						// only keeps the type honest, and the row can't start
						// without one (the page checks `url` first).
						description: buildThreadPrompt(
							row.permalink ?? "",
							row.title,
							row.text,
						),
						contact: row.authorName,
						// The whole message, as the Slack page's Start passes it: the
						// title is a model's few words, or the first line cut at 120.
						brief: row.text || row.title,
						pageId: row.id,
						source: "reactions",
					},
				}),
			),
		...input.jira
			// Tickets I filed wait on someone else - they live on the Jira tab.
			.filter((issue) => everything || issue.role !== "reported")
			.map(
				(issue): AllItem => ({
					key: `jira:${issue.key}`,
					source: "Jira",
					to: "/jira",
					title: `${issue.key}: ${issue.title}`,
					url: issue.url,
					person: issue.reporter ?? null,
					photo: issue.reporterPhoto,
					status: issue.status,
					// An @-mention is someone asking me directly - High, like a reaction.
					priority: issue.mention ? "High" : (issue.priority ?? null),
					urgency: issue.mention ? "high" : urgencyOf(issue.priority),
					context: issue.project,
					at: ms(issue.updated),
					createdAt: ms(issue.created) || ms(issue.updated),
					dueDate: issue.dueDate ?? null,
					mention: issue.mention ?? null,
					ask: issue.mention
						? {
								kind: "mentioned",
								at: ms(issue.mention.at) || ms(issue.updated),
							}
						: { kind: "assigned", at: ms(issue.updated) },
					body: issue.description ?? null,
					details: facts([
						["Type", issue.issueType],
						["Status", issue.status],
						["Priority", issue.priority],
						["Why here", issue.role],
						["Reporter", issue.reporter],
						["Project", issue.project],
						["Created", when(issue.created)],
						["Updated", when(issue.updated)],
						["Due", issue.dueDate],
					]),
					launch: {
						key: issue.key,
						title: `${issue.key}: ${issue.title}`,
						description: buildIssuePrompt(issue.key, issue.url, issue.title),
						contact: issue.reporter ?? null,
						brief: `${issue.key}: ${issue.title}\n${issue.url}`,
						source: "jira",
					},
				}),
			),
		...input.pulls
			// Your own PRs aren't tasks to pick up - they live on the PRs tab.
			.filter(
				(pull) => everything || (pull.kind !== "mine" && !isBot(pull.author)),
			)
			.map(
				(pull): AllItem => ({
					// The PRs feed hides under `pr:<id>` - same key here, so a row
					// dismissed in either place is dismissed in both.
					key: `pr:${pull.id}`,
					source: "GitHub",
					to: "/prs",
					title: `${pull.repo}#${pull.number}: ${pull.title}`,
					url: pull.url,
					person: pull.author,
					photo: pull.authorPhoto,
					status: null,
					priority: null,
					urgency: null,
					// Every repo is the same org - the column is for the repo name.
					context: pull.repo.split("/").at(-1) ?? pull.repo,
					at: ms(pull.updated),
					createdAt: ms(pull.created) || ms(pull.updated),
					dueDate: null,
					mention: null,
					ask: {
						kind:
							pull.kind === "review"
								? "review"
								: pull.kind === "mentioned"
									? "mentioned"
									: "own",
						at: ms(pull.created) || ms(pull.updated),
					},
					body: pull.body ?? null,
					details: facts([
						["Repo", pull.repo],
						["Author", pull.author],
						[
							"Why here",
							pull.kind === "review" ? "review requested" : pull.kind,
						],
						["Draft", pull.draft ? "yes" : null],
						["Comments", pull.comments ? String(pull.comments) : null],
						["Opened", when(pull.created)],
						["Updated", when(pull.updated)],
					]),
					launch: {
						key: pull.url,
						title: `${pull.repo}#${pull.number}: ${pull.title}`,
						description: buildReviewPrompt(
							pull.url,
							pull.title,
							pull.repo,
							pull.kind,
						),
						contact: pull.author,
						brief: `${pull.repo}#${pull.number}: ${pull.title}\n${pull.url}`,
						source: "pr",
					},
				}),
			),
		...input.notion.map(
			(row): AllItem => ({
				key: `notion:${row.pageId}`,
				source: "Notion",
				to: "/notion",
				title: row.title,
				url: row.pageUrl,
				person: row.assignee,
				status: row.status,
				priority: row.priority ?? null,
				urgency: urgencyOf(row.priority),
				context: row.channel ?? null,
				at: ms(row.updatedAt ?? row.date),
				createdAt: ms(row.updatedAt ?? row.date),
				dueDate: null,
				mention: null,
				// A comment that @-mentions me is an ask, like a Slack mention.
				ask: {
					kind: row.status === "Mentioned" ? "mentioned" : "assigned",
					at: ms(row.updatedAt ?? row.date),
				},
				body: null,
				// Every property the database has, as Notion names it.
				details: facts([
					["Status", row.status],
					...Object.entries(row.fields),
					["Updated", when(row.updatedAt)],
				]),
				launch: {
					key: row.pageId,
					title: row.title,
					description: buildRowPrompt(row),
					contact: row.assignee,
					brief: `${row.title}\n${row.pageUrl}`,
					pageId: row.pageId,
					source: "notion",
				},
			}),
		),
		// Junk (the model's call, plus calendar mail) stays in the Email tab behind "All".
		...(input.emails ?? [])
			.filter((email) => everything || email.junk !== true)
			.map(
				(email): AllItem => ({
					key: `email:${email.id}`,
					source: "Email",
					to: "/email",
					title: email.subject,
					url: email.url,
					person: email.from,
					status: null,
					// The triage model's "needs your reply or action soon" - High, and Today lists it.
					priority: email.important ? "High" : null,
					urgency: email.important ? "high" : null,
					context: null,
					at: ms(email.at),
					createdAt: ms(email.at),
					dueDate: null,
					mention: email.snippet
						? { author: email.from, text: email.snippet }
						: null,
					ask: { kind: "unread", at: ms(email.at) },
					body: null,
					details: facts([
						["From", email.fromEmail ?? email.from],
						["Received", when(email.at)],
					]),
					launch: {
						key: email.id,
						title: email.subject,
						description: `Email from ${email.from ?? "unknown"}: ${email.subject}\n${email.snippet}\n${email.url}`,
						contact: email.from,
						brief: `${email.subject}\n${email.url}`,
					},
				}),
			),
		...(input.clickup ?? []).map(
			(task): AllItem => ({
				key: `clickup:${task.id}`,
				source: "ClickUp",
				to: "/clickup",
				title: task.name,
				url: task.url,
				person: task.creator,
				status: task.status,
				priority: task.priority,
				urgency: urgencyOf(task.priority),
				context: task.list,
				at: ms(task.updated),
				createdAt: ms(task.created ?? task.updated),
				dueDate: task.dueDate,
				mention: null,
				ask: { kind: "assigned", at: ms(task.updated) },
				body: task.description,
				details: facts([
					["Status", task.status],
					["List", task.list],
					["Priority", task.priority],
					["Created by", task.creator],
					["Due", when(task.dueDate)],
					["Updated", when(task.updated)],
				]),
				launch: {
					key: task.id,
					title: task.name,
					description: `ClickUp task: ${task.name}\n${task.url}${task.description ? `\n\n${task.description}` : ""}`,
					contact: task.creator,
					brief: `${task.name}\n${task.url}`,
				},
			}),
		),
		...(input.meetings ?? []).map(meetingItem),
		...(input.airtable ?? []).map(
			(record): AllItem => ({
				key: `airtable:${record.id}`,
				source: "Airtable",
				to: "/airtable",
				title: record.title,
				url: record.url,
				person: null,
				status: record.status,
				priority: null,
				urgency: null,
				context: record.table,
				at: ms(record.created),
				createdAt: ms(record.created),
				dueDate: null,
				mention: null,
				ask: { kind: "assigned", at: ms(record.created) },
				body: null,
				details: facts([
					["Status", record.status],
					["Table", record.table],
					["Created", when(record.created)],
				]),
				launch: {
					key: record.id,
					title: record.title,
					description: `Airtable record: ${record.title}\n${record.url}`,
					contact: null,
					brief: `${record.title}\n${record.url}`,
				},
			}),
		),
		...(input.determ ?? []).map(
			(mention): AllItem => ({
				key: `determ:${mention.id}`,
				source: "Determ",
				to: "/determ",
				title: mention.title,
				url: mention.url,
				person: mention.author,
				status: mention.sentiment,
				priority: null,
				urgency: null,
				context: mention.type,
				at: ms(mention.at),
				createdAt: ms(mention.at),
				dueDate: null,
				mention: null,
				ask: { kind: "unread", at: ms(mention.at) },
				body: mention.text,
				details: facts([
					["Source", mention.type],
					["Author", mention.author],
					["Sentiment", mention.sentiment],
					["Feed", mention.feed],
					["Found", when(mention.at)],
				]),
				launch: {
					key: mention.id,
					title: mention.title,
					description: `Determ mention: ${mention.title}\n${mention.url}${mention.text ? `\n\n${mention.text}` : ""}`,
					contact: mention.author,
					brief: `${mention.title}\n${mention.url}`,
				},
			}),
		),
		...(input.drive ?? []).map(
			(file): AllItem => ({
				key: `drive:${file.id}`,
				source: "Drive",
				to: "/drive",
				title: file.name,
				url: file.url,
				person: file.sharedBy,
				status: null,
				priority: null,
				urgency: null,
				context: file.kind,
				at: ms(file.sharedAt),
				createdAt: ms(file.sharedAt),
				dueDate: null,
				mention: null,
				// Shared with you and not looked at in Odin yet - the same ask as new mail.
				ask: { kind: "unread", at: ms(file.sharedAt) },
				body: null,
				details: facts([
					["Kind", file.kind],
					["Shared by", file.sharedBy],
					["Shared", when(file.sharedAt)],
					["Modified", when(file.modified)],
				]),
				launch: {
					key: file.id,
					title: file.name,
					description: `Google Drive ${file.kind.toLowerCase()} shared by ${file.sharedBy ?? "someone"}: ${file.name}\n${file.url}`,
					contact: file.sharedBy,
					brief: `${file.name}\n${file.url}`,
				},
			}),
		),
	].sort((a, b) => b.at - a.at);
}

/** One meeting occurrence, as the Calendar feed sends it. */
export interface Meeting {
	id: string;
	title: string;
	start: string;
	end: string;
	organizer: string | null;
	attendees: string[];
	location: string | null;
	joinUrl: string | null;
	description: string | null;
	recurring: boolean;
}

/** The feed polls every few minutes; a meeting that's over leaves at once. */
export function upcomingMeetings(meetings: Meeting[], now: number): Meeting[] {
	return meetings.filter((meeting) => ms(meeting.end) > now);
}

const clock = (at: number) =>
	new Date(at).toLocaleTimeString(undefined, {
		hour: "2-digit",
		minute: "2-digit",
	});

/** The people in a meeting, the first few by name. */
function withWhom(attendees: string[]): string {
	const shown = attendees.slice(0, 3).join(", ");
	const more = attendees.length - 3;
	return more > 0 ? `${shown} +${more}` : shown;
}

/**
 * A meeting is a task to prepare for. It's due the day it happens, so today's
 * meetings sit in Now and tomorrow's in Later, and the date column says Today
 * or Tomorrow. The time and who's in it lead the preview line; Open joins the
 * call. Start task hands the agent the agenda and the attendees to prepare
 * from.
 */
function meetingItem(meeting: Meeting): AllItem {
	const start = ms(meeting.start);
	const end = ms(meeting.end);
	const time = `${clock(start)}-${clock(end)}`;
	const people = withWhom(meeting.attendees);
	const summary = people ? `${time} · with ${people}` : time;
	const description = [
		`Prepare for this meeting: ${meeting.title}`,
		`When: ${when(start)} to ${clock(end)}`,
		meeting.organizer && `Organizer: ${meeting.organizer}`,
		meeting.attendees.length > 0 &&
			`Attendees: ${meeting.attendees.join(", ")}`,
		meeting.location && `Location: ${meeting.location}`,
		meeting.joinUrl && `Join: ${meeting.joinUrl}`,
		meeting.description && `\nAgenda:\n${meeting.description}`,
	]
		.filter(Boolean)
		.join("\n");
	return {
		key: `meeting:${meeting.id}`,
		source: "Calendar",
		to: "/calendar",
		title: meeting.title,
		url: meeting.joinUrl,
		person: meeting.organizer,
		status: null,
		priority: null,
		urgency: null,
		context: meeting.location,
		at: start,
		createdAt: start,
		dueDate: start ? localDay(start) : null,
		mention: null,
		ask: { kind: "meeting", at: start },
		body: meeting.description
			? `${summary}\n\n${meeting.description}`
			: summary,
		details: facts([
			["When", `${when(start)} to ${clock(end)}`],
			["Organizer", meeting.organizer],
			["With", meeting.attendees.join(", ")],
			["Where", meeting.location],
			["Join", meeting.joinUrl],
			["Repeats", meeting.recurring ? "Yes" : null],
		]),
		launch: {
			key: meeting.id,
			title: meeting.title,
			description,
			contact: meeting.organizer,
			brief: `${meeting.title}\n${when(start)}`,
		},
	};
}

/** `YYYY-MM-DD` in local time - the shape a due date has. */
function localDay(at: number): string {
	const d = new Date(at);
	return [
		d.getFullYear(),
		String(d.getMonth() + 1).padStart(2, "0"),
		String(d.getDate()).padStart(2, "0"),
	].join("-");
}

/** What the status picker calls a row its source never gave a status. */
export const NO_STATUS = "No status";

/** Whether a row survives the status picker's value. */
export function matchesStatus(item: AllItem, filter: string): boolean {
	if (!filter) return true;
	const status = item.status ?? NO_STATUS;
	return filter.startsWith("hide:")
		? status !== filter.slice(5)
		: status === filter.slice(5);
}

/** Where a row sits on the list, top to bottom. */
export type Band = "now" | "today" | "later";

const FRESH_ASK_MS = 4 * 3_600_000;

/**
 * A due date wins. A direct ask (a reaction, an @-mention) is Now for its
 * first four hours and Today after - a task you wrote yourself too, unless
 * you rated it Low; a review request is Today; a row its source rated high is
 * Today; everything else is Later, Read later included.
 * The rule is the order, not a score: a row can always say why it is where it is.
 */
export function bandOf(
	item: Pick<AllItem, "ask" | "urgency" | "source">,
	dueNow: boolean,
	now: number,
	reading = false,
): Band {
	if (reading) return "later";
	if (dueNow) return "now";
	const { kind, at } = item.ask;
	const fresh =
		kind === "asked" ||
		kind === "mentioned" ||
		(item.source === "Tasks" && item.urgency !== "low");
	if (fresh) return now - at < FRESH_ASK_MS ? "now" : "today";
	if (kind === "review") return "today";
	return item.urgency === "high" ? "today" : "later";
}

/** A body as one line of plain text - no markdown marks, code or link syntax. */
export function plainText(body: string): string {
	return body
		.replace(/```[\s\S]*?```/g, " ")
		.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
		.replace(/^\s*(#{1,6}|[-*+>]|\d+\.)\s+/gm, "")
		.replace(/[*_~`]+/g, "")
		.replace(/\s+/g, " ")
		.trim();
}

/**
 * The row's second line: what the body says past its title. A Slack title is
 * the message's first line, so the whole body repeated it word for word.
 */
export function previewPastTitle(title: string, preview: string): string {
	const cut = title.endsWith("…");
	const head = plainText(title).replace(/…$/, "");
	if (!head || !preview.startsWith(head)) return preview;
	const rest = preview.slice(head.length).trim();
	// A title cut mid-line: the preview picks up where it stopped.
	return cut && rest ? `…${rest}` : rest;
}
