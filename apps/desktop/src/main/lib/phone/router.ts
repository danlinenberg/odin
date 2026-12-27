import { readFile } from "node:fs/promises";
import { basename, resolve, sep } from "node:path";
import { initTRPC, TRPCError } from "@trpc/server";
import {
	activeProfileId,
	listProfiles,
	readOdinConfig,
	readProfileConfig,
} from "lib/trpc/routers/odin-config";
import type { PullRequestStatus } from "lib/trpc/routers/terminal/pr-state";
import { appState } from "main/lib/app-state";
import {
	cachedBriefs,
	readTranscript,
	tailPrompt,
	tailTurn,
	transcriptTail,
} from "main/lib/claude-sessions";
import { askRenderer } from "main/lib/notifications/server";
import { appCaller } from "main/lib/odin-api";
import { hostFileSources } from "main/lib/remote-host/host-files";
import { boardLook, loadSessions } from "main/lib/tray";
import {
	addVoiceNote,
	correctionsFromDrafts,
	readVoice,
} from "main/lib/voice-profile";
import { getWorkspaceRuntimeRegistry } from "main/lib/workspace-runtime";
import { NATIVE_API } from "renderer/mobile/native-api";
import {
	localCommand,
	runnableCommands,
} from "renderer/routes/_authenticated/_odin/board/action-items";
import {
	claimOpened,
	jiraIssue,
	notionPage,
	prLabel,
	pullRequests,
	slackThread,
} from "renderer/routes/_authenticated/_odin/board/brief";
import {
	imageLines,
	launchFiles,
	markdownImages,
} from "renderer/routes/_authenticated/_odin/board/launch-request";
import { parseScreenMenu } from "renderer/routes/_authenticated/_odin/board/screen-menu";
import type { PhoneNight } from "renderer/routes/_authenticated/_odin/night-agent/night-log";
import { boardSection } from "shared/board-section";
import { withDismissalNote } from "shared/dismissed-match";
import { getImageMimeType } from "shared/file-types";
import { interruptClaude } from "shared/interrupt-claude";
import { awsSignInExpired, odinScreenStatus } from "shared/odin-screen-status";
import { boardTags, QUEUE_STARTED_TAG } from "shared/odin-tags";
import type { PaneStatus } from "shared/tabs-types";
import stripAnsi from "strip-ansi";
import superjson from "superjson";
import { z } from "zod";
import { typedText } from "../../../shared/typed-text";
import { attachments } from "./attachments";
import { forSession } from "./host-files";
import { hostLinkFor, hostLinksFor } from "./host-link";
import { namedMessages } from "./mention-names";
import { menuKey, menuKeys, rawKey, terminalText } from "./menu-keys";
import { readableTitle, readableTitles } from "./readable-title";
import { readScreens } from "./screens";
import { phoneUse, rememberFromPhone } from "./sent";
import { startedPane, waitingTasks } from "./started-pane";

/**
 * Everything the phone can do, and nothing else: the LAN never reaches the
 * app's own router (window, filesystem, settings). Reads come from main; the
 * backlog belongs to the window, so those go through askRenderer like /odin.
 */
const t = initTRPC.create({ transformer: superjson });

const terminal = () => getWorkspaceRuntimeRegistry().getDefault().terminal;

/** The window owns the backlog - its answer, or a clear error when it's closed. */
async function board(
	action: string,
	args: Record<string, string> = {},
	waitMs?: number,
) {
	const text = await askRenderer(action, args, waitMs);
	if (text === undefined)
		throw new TRPCError({
			code: "PRECONDITION_FAILED",
			message: "Open Odin on your Mac.",
		});
	if (text === null)
		throw new TRPCError({ code: "TIMEOUT", message: "Odin didn't answer." });
	return text;
}

/**
 * How long the board poll waits for each of the window's answers. A window
 * that is off the board (Settings, signing in, reloading) never answers, and
 * the phone drops a board that takes 12s, so it would spin forever. The
 * window answers these at once when it is there.
 */
const BOARD_READ_MS = 4_000;

/** The brief links hidden on the desktop; [] with the window away or older. */
async function hiddenLinks(paneId: string): Promise<string[]> {
	try {
		const urls = JSON.parse(await board("hidden-links", { paneId }));
		return Array.isArray(urls) ? urls.filter((u) => typeof u === "string") : [];
	} catch {
		return [];
	}
}

/** The window's Done shelf; [] from a window that doesn't know the action. */
async function doneShelf(): Promise<
	{
		key: string;
		title: string;
		source: string;
		url: string | null;
		at: number;
	}[]
> {
	try {
		return JSON.parse(await board("done-list", {}, BOARD_READ_MS));
	} catch {
		return [];
	}
}

/**
 * Per paneId, what the desktop card shows beside its title: "Dropped: PR
 * merged" and the unread ping. And the column the desktop board files it in
 * (`waiting`: a "Ping me" session waiting on someone else, in Idle), which
 * the pane alone can't tell. {} from a window that doesn't know the action.
 */
async function cardFlags(): Promise<
	Record<
		string,
		{ dropped?: string; ping?: string; column?: PaneStatus; waiting?: true }
	>
> {
	try {
		return JSON.parse(await board("card-flags", {}, BOARD_READ_MS));
	} catch {
		return {};
	}
}

const paneInput = z.object({ paneId: z.string().min(1) });

/** What the window's night-page action answers. */
type NightPage = {
	enabled: boolean;
	start: string;
	end: string;
	maxSessions: number;
	running: boolean;
	startedTonight: number;
	nights: PhoneNight[];
};

const sessionOf = (paneId: string) =>
	appState.data.tabsState.panes?.[paneId]?.claudeSessionId;

const IMAGE_RE = /\.(png|jpe?g|gif|webp|heic)$/i;

/** An uploaded file's path, and only that: the phone can't paste any path. */
const attachment = z
	.string()
	.refine((path) => resolve(path).startsWith(`${attachments.dir}${sep}`));

/** Small JPEGs of pasted images, by the original's data URL: the phone polls. */
const thumbs = new Map<string, string>();
async function thumbnail(dataUrl: string): Promise<string> {
	const hit = thumbs.get(dataUrl);
	if (hit) return hit;
	const { nativeImage } = await import("electron");
	const image = nativeImage.createFromDataURL(dataUrl);
	const small =
		image.getSize().width > 480 ? image.resize({ width: 480 }) : image;
	const thumb = `data:image/jpeg;base64,${small.toJPEG(70).toString("base64")}`;
	// Cleared at 200: a session rarely shows that many.
	if (thumbs.size > 200) thumbs.clear();
	thumbs.set(dataUrl, thumb);
	return thumb;
}

/**
 * A message's images, as thumbnails: a launch prompt's "Attached files", the
 * ![](path) images a task's notes embed, and the photos a reply names on
 * their own lines. A remote host's copy is read from
 * the file it was copied from here; one this Mac can't read is left to the
 * bubble's file names. By
 * path, so the phone's polls don't read the files again.
 */
const attachedThumbs = new Map<string, string | null>();
async function attachedImages(text: string): Promise<string[]> {
	const paths = [
		...new Set([
			...launchFiles(text),
			...markdownImages(text),
			...imageLines(text),
		]),
	]
		.filter(getImageMimeType)
		.slice(0, 4);
	if (!paths.length) return [];
	// A remote session's prompt names the host's copies: read the file here.
	const sources = await hostFileSources();
	const thumbsOf = await Promise.all(
		paths.map(async (path) => {
			if (!attachedThumbs.has(path)) {
				const thumb = await readFile(sources[path] ?? path)
					.then((data) =>
						thumbnail(
							`data:${getImageMimeType(path)};base64,${data.toString("base64")}`,
						),
					)
					.catch(() => null);
				// Cleared at 200, as thumbs is.
				if (attachedThumbs.size > 200) attachedThumbs.clear();
				attachedThumbs.set(path, thumb);
			}
			return attachedThumbs.get(path) ?? null;
		}),
	);
	return thumbsOf.filter((url): url is string => url !== null);
}

/** Enter, Tab, Esc and the arrows: what a menu takes besides numbers. */

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/**
 * The pane as the window last saved it. Start now and Resume answer a paneId
 * the moment the card is up, before the window's save reaches this process,
 * so a pane not here yet gets a few seconds to land.
 */
async function savedPane(paneId: string) {
	for (let i = 0; i < 50; i++) {
		const pane = appState.data.tabsState.panes?.[paneId];
		if (pane) return pane;
		await pause(100);
	}
	throw new TRPCError({ code: "NOT_FOUND", message: "No such session." });
}

/** How often the text's last characters show on Claude's screen. */
async function drawCount(paneId: string, text: string): Promise<number> {
	const squash = (value: string) => value.replace(/\s+/g, "");
	const tail = squash(text).slice(-24);
	const screen = (await terminal().readScreen({ paneId })) ?? "";
	return tail ? squash(screen).split(tail).length - 1 : 0;
}

async function until(done: () => Promise<boolean>, capMs: number) {
	for (let waited = 0; waited < capMs && !(await done()); waited += 50)
		await pause(50);
}

/**
 * The board's composer, from the phone: files first (a bracketed paste of
 * each path, which Claude turns into [Image #N]), then the text, and Enter
 * only once Claude drew them - text and Enter in one read is taken as a paste
 * and sits in the input box.
 */
async function typeIntoClaude(
	paneId: string,
	text: string,
	paths: string[],
	now = false,
) {
	const write = (data: string) => terminal().write({ paneId, data });
	const marks = [
		...new Set(paths.map((path) => (IMAGE_RE.test(path) ? "[Image #" : path))),
		...(text ? [text] : []),
	];
	const drawn = async () => {
		let count = 0;
		for (const mark of marks) count += await drawCount(paneId, mark);
		return count;
	};
	const before = await drawn();
	for (const path of paths) write(`\x1b[200~${path}\x1b[201~ `);
	if (text) write(typedText(text));
	const expected = paths.length + (text ? 1 : 0);
	await until(async () => (await drawn()) >= before + expected, 3000);
	await pause(30);
	// Ctrl+X Ctrl+S, the board's Send now: lands mid-turn, not after it.
	write(now ? "\x18\x13" : "\r");
}

/**
 * A message from Odin itself into a session, as the phone's reply goes: an
 * exited session resumes with it, a running one gets it typed in.
 */
export async function deliverToSession(
	paneId: string,
	text: string,
): Promise<void> {
	const answer = await askRenderer("phone-reply", { paneId, text }).catch(
		() => null,
	);
	if (answer !== "resumed" && answer !== "delivered")
		await typeIntoClaude(paneId, text, []);
}

/** A task the phone started: its pane, which notifies the phone from now on. */
function startedHere(text: string, saved?: string) {
	const started = startedPane(text, saved);
	if (started.paneId) phoneUse.mark(started.paneId);
	return started;
}

/** The remote host's copy of a message's files, from the board's own procedure. */
async function filesToHost(message: {
	text: string;
	paths: string[];
	host?: string;
}): Promise<{ text: string; paths: string[] }> {
	// The app router is untyped from here; filesToHost answers the rewritten message.
	const caller = appCaller() as
		| {
				remoteHost: {
					filesToHost: (input: {
						text: string;
						paths: string[];
						host?: string;
					}) => Promise<{ text: string; paths: string[] }>;
				};
		  }
		| undefined;
	if (!caller) throw new Error("Odin is still starting");
	return caller.remoteHost.filesToHost(message);
}

/** A task's notes point at its files the way the desktop Tasks editor does. */
const ATTACHMENT_URL = "odin-attachment://file/";
const taskWithFiles = (text: string, paths: string[]) =>
	[
		text.trim() || "From my phone",
		...paths.map((path) => {
			const name = basename(path);
			return IMAGE_RE.test(path)
				? `![](${ATTACHMENT_URL}${name})`
				: `[${name}](${ATTACHMENT_URL}${name})`;
		}),
	].join("\n\n");

export const phoneRouter = t.router({
	/**
	 * The remote host's phone server, for this phone to reach its sessions with
	 * the Mac asleep: a link with no code, as the host lets in every phone
	 * paired here (host-link.ts). Null with no remote host, or before Odin
	 * read the link from it.
	 */
	hostLink: t.procedure.query(() =>
		hostLinkFor(readOdinConfig().remoteHost?.instanceId, activeProfileId()),
	),

	/** Running sessions (Needs you first) and the backlog not started yet. */
	board: t.procedure.query(async () => {
		// The window's three answers and the session list don't wait on each
		// other: the phone gives up on a board that takes 12s.
		const [sessions, tasks, flags, done] = await Promise.all([
			// The profile Odin is in, as the desktop board shows it.
			loadSessions(true, activeProfileId()),
			// My own tasks and the feeds' rows; the ask also has the window
			// fetch a feed older than its poll.
			board("phone-tasks", {}, BOARD_READ_MS).catch(() => "[]"),
			cardFlags(),
			doneShelf(),
		]);
		const backlog = waitingTasks(
			JSON.parse(tasks) as {
				id: string;
				title: string;
				started: boolean;
				ran?: boolean;
				repo?: string;
				notes?: string;
				due?: string;
				upNext?: number;
				priority?: number;
				/** Slack, Jira, GitHub or Notion; absent on my own tasks. */
				source?: string;
				onHost?: boolean;
			}[],
		);
		const [sessionRows, backlogRows, doneRows] = await Promise.all([
			readableTitles(sessions.map((s) => ({ ...s, ...flags[s.paneId] }))),
			readableTitles(backlog),
			readableTitles(done),
		]);
		return { sessions: sessionRows, backlog: backlogRows, done: doneRows };
	}),

	/**
	 * The Tasks screen's refresh button: the window fetches every feed the
	 * phone lists now, whatever its age. The board asked after it is fresh.
	 */
	refresh: t.procedure.mutation(async () => {
		await board("phone-sync", {}, 20_000);
	}),

	/** The conversation, prose only, plus the brief's TL;DR when one is cached or quick. */
	session: t.procedure.input(paneInput).query(async ({ input }) => {
		const asked = Date.now();
		const pane = await savedPane(input.paneId);
		const paneAt = Date.now();
		const sessionId = sessionOf(input.paneId);
		// Each read is its own round trip: asked at once, not one after another.
		const [tail, rawScreen, connected] = await Promise.all([
			// The log's end only: a long session's log runs to tens of MB.
			sessionId ? transcriptTail({ sessionId }).catch(() => []) : [],
			terminal()
				.readScreen(input)
				.catch(() => null),
			// The ssh session to the host is this pane's terminal.
			terminal()
				.management.listSessions()
				.then(({ sessions }) =>
					sessions.some((s) => s.sessionId === input.paneId && s.isAlive),
				)
				.catch(() => undefined),
		]);
		const readAt = Date.now();
		const withImages = await Promise.all(
			tail.map(async (message) => {
				const images = [
					...(await Promise.all((message.images ?? []).map(thumbnail))),
					...(message.role === "user"
						? await attachedImages(message.text)
						: []),
				];
				return images.length ? { ...message, images } : message;
			}),
		);
		// A draft's <@U123> reads "@Name", as the desktop's draft card shows it.
		const messages = await namedMessages(withImages, async (id) =>
			(await import("lib/trpc/routers/slack")).slackUserNameById(id),
		);
		const fullScreen = stripAnsi(rawScreen ?? "");
		// What the board's chat answers in cards: Claude's question or plan,
		// else a menu the terminal draws (folder trust, the usage limit menu).
		const prompt = sessionId ? tailPrompt(sessionId) : null;
		const menu = prompt ? null : parseScreenMenu(fullScreen);
		const screen = fullScreen
			.split("\n")
			.map((line) => line.trimEnd())
			.filter(Boolean)
			.slice(-14)
			.join("\n");
		const title = await readableTitle(pane.odinTaskTitle ?? "Session");
		const done = Date.now();
		// The phone server logs a slow call; this says which part was slow.
		if (done - asked > 1_000)
			console.log(
				`[phone] session ${input.paneId}: pane ${paneAt - asked}ms, reads ${readAt - paneAt}ms, rest ${done - readAt}ms`,
			);
		return {
			title,
			// Claude's spinner on the screen is Working now: the board's saved
			// status catches up late, so a reply just sent read as stuck.
			status:
				odinScreenStatus(fullScreen) === "working"
					? "working"
					: (pane.status ?? "idle"),
			starred: !!pane.odinStarred,
			// What the board card shows: who it's for, where it runs, its tags.
			details: {
				contact: pane.odinContact ?? null,
				source: boardSection(pane),
				remote: pane.odinRemote ?? null,
				// Why it isn't on the host, and why it hasn't started yet.
				localWhy: pane.odinLocalWhy ?? null,
				queued: pane.odinQueued?.reason ?? null,
				// Start now can run it: a Resume held for the host's room can't move here.
				startable:
					!!pane.odinQueued &&
					(!pane.odinQueued.remote || !!pane.odinQueued.remote.prompt),
				connected,
				// The Mac's AWS sign-in expired: the pane can't reach the host.
				awsSignIn: !!pane.odinRemote && awsSignInExpired(fullScreen),
				tags: boardTags(pane.odinTags, boardLook().customTags),
				launchEmoji: pane.odinTags?.includes("auto-started")
					? pane.odinTags.includes(QUEUE_STARTED_TAG)
						? boardLook().queueEmoji
						: boardLook().launchEmoji
					: undefined,
				repo:
					(pane.cwd ?? pane.initialCwd)?.split("/").filter(Boolean).pop() ??
					null,
			},
			messages,
			screen,
			prompt,
			menu,
			// What Claude ran since your last message, for the Working line.
			turn: sessionId ? tailTurn(sessionId) : null,
		};
	}),

	/**
	 * The session's written brief: the TL;DR line and, for the card opened in
	 * full, its goal, what it did, where it stands and what's next; plus the
	 * latest reply's TL;DR (`last`), as the board's chat leads it. Separate
	 * from `session`: a brief that isn't cached runs `claude -p`.
	 */
	brief: t.procedure.input(paneInput).query(async ({ input }) => {
		const sessionId = sessionOf(input.paneId);
		if (!sessionId) return null;
		// Only the one already written: writing one runs `claude -p` for
		// seconds, and Odin on the Mac writes them as the board shows them.
		const brief = (await cachedBriefs().catch(() => null))?.get(sessionId);
		if (!brief) return null;
		const { goal, done, status, next, last, urgency, replyAt } = brief;
		return {
			tldr: done ?? status ?? goal,
			goal,
			done,
			status,
			next,
			// The latest reply's own TL;DR, and which reply it describes.
			last,
			urgency,
			replyAt: replyAt ?? null,
		};
	}),

	/**
	 * What the session's brief links to, live: its PRs with their state and
	 * CI, its Jira ticket's status, its Slack thread and Notion page - found
	 * in the transcript the way the desktop's session brief finds them.
	 */
	links: t.procedure.input(paneInput).query(async ({ input }) => {
		const sessionId = sessionOf(input.paneId);
		const transcript = sessionId
			? await readTranscript({ sessionId }).catch(() => null)
			: null;
		const source = transcript ? (transcript.links ?? transcript.messages) : [];
		const prs = pullRequests(source).slice(-8);
		const issue = jiraIssue(source);
		// The app router is untyped from here; these are its answers' shapes.
		const caller = appCaller() as
			| {
					terminal: {
						pullRequestStates: (input: {
							urls: string[];
						}) => Promise<Record<string, PullRequestStatus | null>>;
					};
					work: {
						jiraIssueStates: (input: {
							keys: string[];
						}) => Promise<Record<string, { status: string }>>;
					};
			  }
			| undefined;
		const [states, jira, hidden] = await Promise.all([
			prs.length && caller
				? caller.terminal
						.pullRequestStates({ urls: prs.map((pr) => pr.url) })
						.then((found) => claimOpened(source, found))
						.catch(() => ({}))
				: {},
			issue && caller
				? caller.work.jiraIssueStates({ keys: [issue.key] }).catch(() => ({}))
				: {},
			hiddenLinks(input.paneId),
		]);
		const state = (url: string) =>
			(states as Record<string, PullRequestStatus | null>)[url] ?? null;
		return {
			prs: prs.map((pr) => ({
				url: pr.url,
				label: prLabel(pr, state(pr.url)?.title),
				/** Its repo's name: a session's PRs can span repos, as the board groups them. */
				repo: pr.repo.split("/").pop() ?? pr.repo,
				status: state(pr.url),
			})),
			jira: issue && {
				...issue,
				status:
					(jira as Record<string, { status: string }>)[issue.key]?.status ??
					null,
			},
			slack: slackThread(source),
			notion: notionPage(source),
			/** What the desktop brief's hide moved under "Hidden". */
			hidden,
		};
	}),

	/** The brief's hide / show on a link, shared with the desktop brief. */
	setHidden: t.procedure
		.input(
			paneInput.extend({
				url: z.string().url().max(2_000),
				hidden: z.boolean(),
			}),
		)
		.mutation(({ input }) =>
			board("set-hidden", {
				paneId: input.paneId,
				url: input.url,
				hidden: String(input.hidden),
			}),
		),

	/** The checkouts a new task can run in - New task's repo picker. */
	repos: t.procedure.query(async () => {
		// The app router is untyped from here; repos.list answers sorted paths.
		const caller = appCaller() as
			| { repos: { list: () => Promise<string[]> } }
			| undefined;
		return (await caller?.repos.list()) ?? [];
	}),

	/**
	 * The remote host New task's Where picker offers, and whether Settings'
	 * switch sends sessions there. Null while none is set up.
	 */
	host: t.procedure.query(() => {
		const host = readOdinConfig().remoteHost;
		return host ? { name: host.name || host.instanceId, on: !!host.on } : null;
	}),

	/** Star or unstar a session; the window owns pane state, so it goes there. */
	star: t.procedure
		.input(paneInput.extend({ starred: z.boolean() }))
		.mutation(({ input }) =>
			board("star", {
				paneId: input.paneId,
				starred: String(input.starred),
			}),
		),

	reply: t.procedure
		.input(
			paneInput
				.extend({
					text: z.string().max(20_000),
					paths: z.array(attachment).max(100).default([]),
					/** Claude reads it mid-turn instead of once the turn ends. */
					now: z.boolean().default(false),
				})
				.refine((input) => input.text.trim() || input.paths.length),
		)
		.mutation(async ({ input }) => {
			phoneUse.mark(input.paneId);
			const pane = appState.data.tabsState.panes?.[input.paneId];
			const sent = await forSession(
				pane,
				{ text: input.text.trim(), paths: input.paths },
				(message) => filesToHost({ ...message, host: pane?.odinRemote }),
			);
			// As a reply from the board: it carries the items you dismissed since.
			const untold: string[] = await board("dismissed", {
				paneId: input.paneId,
				take: "true",
			})
				.then((answer) => JSON.parse(answer).untold ?? [])
				.catch(() => []);
			const text = withDismissalNote(sent.text, untold);
			// Claude has exited that session: the board resumes it with the reply,
			// files named on their own lines, as its chat box does.
			const opening = [...sent.paths, text].filter(Boolean).join("\n");
			const answer = await askRenderer("phone-reply", {
				paneId: input.paneId,
				text: opening,
			}).catch(() => null);
			// "delivered": a remote session the board types into once the host is back.
			if (answer !== "resumed" && answer !== "delivered")
				await typeIntoClaude(input.paneId, text, sent.paths, input.now);
			rememberFromPhone(input.paneId, input.text);
		}),

	/** The action items you dismissed in this session, as the board hides them. */
	dismissed: t.procedure.input(paneInput).query(async ({ input }) => {
		const answer = await board("dismissed", { paneId: input.paneId }).catch(
			() => null,
		);
		return answer ? (JSON.parse(answer).items as string[]) : [];
	}),

	/** The board's X on an action item: hidden from now on, and Claude is told. */
	dismiss: t.procedure
		.input(paneInput.extend({ item: z.string().min(1).max(4_000) }))
		.mutation(({ input }) =>
			board("dismiss-item", { paneId: input.paneId, item: input.item }),
		),

	/**
	 * Every session's conversation, searched as Task History does (the
	 * desktop's ⌘F): titles, prompts and what was said. A session on the board
	 * comes with its paneId, which the phone opens.
	 */
	search: t.procedure
		.input(z.object({ query: z.string().trim().min(2).max(200) }))
		.query(async ({ input }) => {
			const { searchSessions } = await import("main/lib/claude-sessions");
			const { cardTitles } = await import("main/lib/card-titles");
			const { profileHistory } = await import(
				"lib/trpc/routers/terminal/session-people"
			);
			const panes = Object.values(appState.data.tabsState.panes ?? {});
			const titles: Record<string, string> = {};
			for (const [id, brief] of await cachedBriefs())
				if (brief.title) titles[id] = brief.title;
			// The name its card has on the board: what you'd type to find it.
			for (const pane of panes)
				if (pane.claudeSessionId && pane.odinTaskTitle)
					titles[pane.claudeSessionId] = pane.odinTaskTitle;
			Object.assign(titles, cardTitles());
			const { sessions } = await searchSessions({
				query: input.query,
				limit: 30,
				titles,
				...profileHistory(activeProfileId()),
			});
			// The board's column for a session on it, as its card shows it.
			const flags = await cardFlags();
			const columns = new Map(
				(await loadSessions(true, activeProfileId())).map((row) => [
					row.paneId,
					flags[row.paneId]?.column ?? row.column,
				]),
			);
			return readableTitles(
				sessions
					.map((session) => {
						const paneId =
							panes.find((pane) => pane.claudeSessionId === session.sessionId)
								?.id ?? null;
						return {
							sessionId: session.sessionId,
							paneId,
							title: session.title,
							snippet: session.snippets[0]?.text ?? session.prompt ?? "",
							person: session.person,
							updatedAt: session.updatedAt,
							status: (paneId && columns.get(paneId)) || null,
						};
					})
					// Last activity first: the session you were just in is the one you want.
					.sort((a, b) => b.updatedAt - a.updatedAt),
			);
		}),

	/**
	 * Resume a session that left the board (Done, or closed), as Session
	 * History's Resume does: a new card running `claude --resume` where it ran.
	 * The new card's paneId, which the phone opens.
	 */
	resume: t.procedure
		.input(
			z.object({
				sessionId: z.string().min(1),
				title: z.string().max(500).default(""),
			}),
		)
		.mutation(async ({ input }) => {
			const { transcriptOf, lastCwd, firstPrompt } = await import(
				"main/lib/claude-sessions"
			);
			const file = await transcriptOf(input.sessionId);
			if (!file)
				throw new TRPCError({
					code: "NOT_FOUND",
					message: "That conversation isn't on your Mac.",
				});
			const jsonl = await readFile(file.path, "utf8");
			const cwd = lastCwd(jsonl);
			if (!cwd)
				throw new TRPCError({
					code: "PRECONDITION_FAILED",
					message: "This transcript has no recorded directory.",
				});
			const answer = JSON.parse(
				await board("resume", {
					sessionId: input.sessionId,
					cwd,
					title: input.title,
					prompt: firstPrompt(jsonl) ?? "",
				}),
			) as { paneId?: string; error?: string };
			if (!answer.paneId)
				throw new TRPCError({
					code: "INTERNAL_SERVER_ERROR",
					message: answer.error ?? "Odin couldn't resume it.",
				});
			phoneUse.mark(answer.paneId);
			return { paneId: answer.paneId };
		}),

	/** The board's Stop: Ctrl+C the turn, never at an idle prompt. */
	interrupt: t.procedure.input(paneInput).mutation(async ({ input }) => {
		const sent = await interruptClaude(
			async (keys) => terminal().write(keys),
			async (pane) => ({
				text: (await terminal().readScreen(pane)) ?? null,
			}),
			input.paneId,
		);
		// Claude fires no Stop hook on an interrupt: the card says so now.
		await askRenderer("interrupted", {
			paneId: input.paneId,
			sent: String(sent),
		}).catch(() => null);
		return { sent };
	}),

	/**
	 * A `!` block's Run button: in Claude's session (its output goes back to
	 * Claude), or a `!local` one in the session's Shell on this Mac. Only a
	 * command Claude's latest reply hands you: the phone can't run its own.
	 */
	run: t.procedure
		.input(paneInput.extend({ command: z.string().min(1).max(8_000) }))
		.mutation(async ({ input }) => {
			const sessionId = sessionOf(input.paneId);
			const tail = sessionId
				? await transcriptTail({ sessionId }).catch(() => [])
				: [];
			if (!runnableCommands(tail).includes(input.command))
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "That command isn't in Odin's latest reply.",
				});
			phoneUse.mark(input.paneId);
			const local = localCommand(input.command);
			if (local) {
				await board("run-local", { paneId: input.paneId, command: local });
				return;
			}
			// As the board's Run: `!` puts Claude in bash mode, then the command.
			terminal().write({ paneId: input.paneId, data: "!" });
			await pause(50);
			await typeIntoClaude(input.paneId, input.command, []);
		}),

	/**
	 * The keys a question, plan or menu card answers with, as the board's
	 * sendKeys writes them: a number, an arrow, Tab, Enter, Esc, or a line of
	 * typed text - no other control keys.
	 */
	keys: t.procedure
		.input(
			paneInput.extend({
				keys: menuKeys,
			}),
		)
		.mutation(async ({ input }) => {
			phoneUse.mark(input.paneId);
			for (const key of input.keys) {
				terminal().write({ paneId: input.paneId, data: key });
				await pause(250);
			}
		}),

	/**
	 * Newer screens for the phone to run (renderer/mobile/boot.ts): Odin's
	 * own build, when the phone's native side is the one they were built for
	 * and it doesn't run them already. Null otherwise.
	 */
	screens: t.procedure
		.input(
			z.object({
				/** The version the phone runs; "built-in" for its app's own. */
				have: z.string().max(100),
				/** The phone app's NATIVE_API. */
				native: z.number().int(),
			}),
		)
		.query(async ({ input }) => {
			if (input.native !== NATIVE_API) return null;
			const screens = await readScreens();
			if (!screens || screens.version === input.have) return null;
			return { ...screens, native: NATIVE_API };
		}),

	/**
	 * The installed app is older than the screens this Odin has: they need
	 * native code it lacks, so `screens` sends none, and the phone shows a
	 * banner to update the app itself.
	 */
	appOutdated: t.procedure
		.input(z.object({ native: z.number().int() }))
		.query(({ input }) => input.native < NATIVE_API),

	/** The session's terminal screen as it is now, as text: the phone's Terminal view. */
	terminal: t.procedure.input(paneInput).query(async ({ input }) => ({
		screen: terminalText(
			stripAnsi(
				(await terminal()
					.readScreen(input)
					.catch(() => null)) ?? "",
			),
		),
	})),

	/** One key by name (menu-keys.ts): Enter, Esc, an arrow, Ctrl+C, a digit. */
	key: t.procedure
		.input(paneInput.extend({ key: menuKey }))
		.mutation(({ input }) => {
			phoneUse.mark(input.paneId);
			terminal().write({ paneId: input.paneId, data: rawKey(input.key) });
		}),

	add: t.procedure
		.input(
			z
				.object({
					text: z.string().max(20_000),
					paths: z.array(attachment).max(100).default([]),
					/** A checkout from `repos`; none = the default the window picks. */
					repo: z.string().optional(),
					/** Start it on the board now, not just save it to the backlog. */
					start: z.boolean().default(false),
					/** With start: true on the remote host, false on this Mac; none = Settings' rule. */
					onHost: z.boolean().optional(),
				})
				.refine((input) => input.text.trim() || input.paths.length),
		)
		.mutation(async ({ input }) => {
			const text = await board("add", {
				text: taskWithFiles(input.text, input.paths),
				...(input.repo && { repo: input.repo }),
				...(input.start && { start: "true", open: "true" }),
				...(input.onHost !== undefined && { host: String(input.onHost) }),
			});
			return input.start
				? startedHere(text, "Saved to your tasks, but it didn't start: ")
				: {};
		}),

	/**
	 * Odin's profiles, and the one it's in. Each with its remote host's link
	 * (hostLink above), which the phone keeps: with the Mac away it switches
	 * to a profile that has one, and greys out the rest. `clusterLinks` are
	 * the profile's other cluster hosts, which the phone asks beside it.
	 */
	profiles: t.procedure.query(() => ({
		activeId: activeProfileId(),
		profiles: listProfiles().map(({ id, name }) => {
			const config = readProfileConfig(id);
			return {
				id,
				name,
				hostLink: hostLinkFor(config.remoteHost?.instanceId, id),
				clusterLinks: config.remoteHost
					? hostLinksFor(
							(config.clusterHosts ?? []).map((host) => host.instanceId),
							id,
						)
					: [],
			};
		}),
	})),

	/** Switches Odin's profile, as the desktop's profile menu does. */
	setProfile: t.procedure
		.input(z.object({ id: z.string().min(1) }))
		.mutation(async ({ input }) => {
			if (!listProfiles().some((profile) => profile.id === input.id))
				throw new Error("No such profile");
			await board("profile", { id: input.id });
			// The window's switch is a round trip of its own: answer once it landed.
			for (let i = 0; i < 40 && activeProfileId() !== input.id; i++)
				await new Promise((resolve) => setTimeout(resolve, 50));
		}),

	start: t.procedure
		.input(
			z.object({
				id: z.string().min(1),
				/** Goes in the session's first message, under the task. */
				context: z.string().max(20_000).optional(),
				/** This Mac or the remote host; unset keeps the switch in Settings. */
				onHost: z.boolean().optional(),
			}),
		)
		.mutation(async ({ input }) =>
			startedHere(
				await board("start", {
					ids: input.id,
					open: "true",
					...(input.context && { context: input.context }),
					...(input.onHost !== undefined && { host: String(input.onHost) }),
				}),
			),
		),

	/** The drawer's Start now on a session the launch gate held back. */
	startQueued: t.procedure.input(paneInput).mutation(async ({ input }) => {
		phoneUse.mark(input.paneId);
		const answer = await board(
			"start-queued",
			{ paneId: input.paneId },
			120_000,
		);
		if (answer !== "ok")
			throw new TRPCError({ code: "PRECONDITION_FAILED", message: answer });
	}),

	/**
	 * Move on a remote session: its conversation and code come to this Mac
	 * and it continues here, as the card menu's Move to this computer.
	 */
	moveHere: t.procedure.input(paneInput).mutation(async ({ input }) => {
		const answer = await board("move-here", { paneId: input.paneId }, 110_000);
		if (answer !== "ok")
			throw new TRPCError({ code: "PRECONDITION_FAILED", message: answer });
	}),

	done: t.procedure
		.input(paneInput)
		.mutation(({ input }) => board("done", { paneId: input.paneId })),

	/** A backlog task's Done, as the desktop row's: off Tasks, back from All tasks' Done list. */
	drop: t.procedure
		.input(z.object({ id: z.string().min(1) }))
		.mutation(async ({ input }) => {
			const answer = await board("drop", { ids: input.id });
			if (!answer.startsWith("Dropped"))
				throw new TRPCError({ code: "NOT_FOUND", message: answer });
		}),

	/** Remind me: off the board now, back on `day` (YYYY-MM-DD), at `at` (HH:MM) if given, as the board's bell. */
	remind: t.procedure
		.input(
			paneInput.extend({
				day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
				at: z
					.string()
					.regex(/^([01]\d|2[0-3]):[0-5]\d$/)
					.optional(),
			}),
		)
		.mutation(({ input }) =>
			board("remind", {
				paneId: input.paneId,
				day: input.day,
				...(input.at && { at: input.at }),
			}),
		),

	/** The Night Agent page: its schedule, whether it runs now, and its nights. */
	night: t.procedure.query(async () => {
		const page = JSON.parse(await board("night-page")) as NightPage;
		return {
			...page,
			nights: await Promise.all(
				page.nights.map(async (night) => ({
					...night,
					started: await readableTitles(night.started),
				})),
			),
		};
	}),

	/** The Night Agent's switch, as its page's on the Mac. */
	setNight: t.procedure
		.input(z.object({ enabled: z.boolean() }))
		.mutation(({ input }) => board("night", { on: String(input.enabled) })),

	/**
	 * Tune voice under a draft: one rule on how drafts should sound, or the
	 * draft with what I would have written instead, saved to Your voice as the
	 * desktop's draft block does. Answers the rules it saved (none when a
	 * rewrite shows no style change), null for a rewrite while Your voice is off.
	 */
	voice: t.procedure
		.input(
			z.union([
				z.object({ note: z.string().trim().min(1).max(300) }),
				z.object({
					draft: z.string().min(1).max(20_000),
					rewrite: z.string().trim().min(1).max(20_000),
				}),
			]),
		)
		.mutation(async ({ input }) => {
			if ("note" in input) {
				await addVoiceNote(input.note);
				return [input.note];
			}
			if (!(await readVoice()).enabled) return null;
			return correctionsFromDrafts([
				{ draft: input.draft, sent: [input.rewrite] },
			]);
		}),
});

export type PhoneRouter = typeof phoneRouter;
