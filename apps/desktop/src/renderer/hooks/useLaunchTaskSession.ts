import { toast } from "@odin/ui/sonner";
import { useState } from "react";
import {
	currentHostBlocker,
	currentLaunchBlocker,
} from "renderer/hooks/useTaskQueue";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { useReplyWatch } from "renderer/routes/_authenticated/_odin/components/ReplyWatch";
import { usePaneMeta } from "renderer/routes/_authenticated/_odin/hooks/usePaneMeta";
import { claudeLaunch } from "renderer/stores/claude-command";
import { isOnboarding, isPastConnect } from "renderer/stores/first-run-seen";
import {
	type OdinRule,
	rulesPrompt,
	rulesSettings,
	useOdinRules,
} from "renderer/stores/odin-rules";
import { useSessionInstructions } from "renderer/stores/session-instructions";
import { useSimpleMode } from "renderer/stores/simple-mode";
import { useStartingPanes } from "renderer/stores/starting-panes";
import { useTabsStore } from "renderer/stores/tabs/store";
import { cloudOnlyBlocker } from "shared/cloud-only";
import { SHELL_RULE } from "shared/constants";
import { isVideoFile } from "shared/file-types";
import { claimedCheckout } from "shared/launch-gate";
import { neverTurnedOn } from "shared/never-turned-on";
import { CROW_TAG } from "shared/odin-tags";

function slugify(title: string): string {
	return (
		title
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 40) || "task"
	);
}

/** Single-quote a path for the shell - repo paths come off the user's disk. */
export function quote(path: string): string {
	return `'${path.replaceAll("'", `'\\''`)}'`;
}

/** Heads the context a person added when they started the session. */
export const GUIDELINES_HEADER =
	"Context and guidelines from me for this session - keep them in mind throughout:";

/**
 * What every task prompt ends with. Settings -> Advanced can replace it
 * (`useSessionInstructions`); this is what Reset goes back to.
 */
export const DEFAULT_SESSION_INSTRUCTIONS = [
	"Work in the current workspace. Investigate, make the changes, and verify them when practical.",
	// A task can wait on the list for weeks while another session does the
	// same work, and Odin can't know: the task was never started, so it looks
	// new. Seen here building a second backlog next to the one already built.
	"A task can wait on my list for weeks, and another session may have done it meanwhile. Before you build anything, look for what it would produce (the page, PR, ticket or rows). If it is already done, change nothing: say so with its link and end with ACTION ITEMS: none.",
	// A subagent or a background Bash runs it where nobody can see it; the
	// card's Shell is where I'd look for it.
	"",
	SHELL_RULE,
	// Every session lands on the board, and most of them land under "Needs
	// you" - where the only question being asked is "what do I have to do
	// about this one?". A turn that stops at "here's what I found" makes
	// you read the whole transcript to answer it.
	"",
	// "Update the contract to 0" makes me write the SQL myself. But a `!`
	// block is a Run button in the reply, and a merge I could do from the
	// PR page came as one too - the buttons got in the way of reading.
	'Give me a command to run only when I must run it myself - a database write, a production change, something your rules forbid or you lack access to - and no page I can open does the same (to merge a PR, link the PR). Then give me the exact copy-pasteable commands: a read-only preview, the change, and a check that it worked. Never only describe it. Put each command in its own fenced block whose first line starts with `!`, e.g. `! aws sso login --profile dev`: Odin shows a Run button for those. Write each block inside ACTION ITEMS, indented under the item that asks me to run it - never above the section: Odin puts its Run button on the item it is written under, and a block anywhere else lands at the foot of the card. Right above each block, indented under the item too, on its own line, say what that one command does - its real effect, with what it touches, e.g. "Delete these 16 folders (about 11 GB):" or "Show the free space left on the disk:" - never "This command removes them", and never one line for several blocks: that line is the Run button\'s label. Every reply whose ACTION ITEMS ask me to run a command carries that command\'s `!` block under that item - again, even if an earlier reply already gave it. Never point me to "the command from my earlier message". When I run one, its command and output come back into this session on their own: read them and carry on. Never add an item asking me to tell you it ran or to paste its output. Anything else - something you could run yourself, how you verified your work, a convenience - never goes in a `!` block: each one is a button in my reply, and they make it hard to read. A database or schema change is the exception: never give it as a `!` command. Give me the exact query (the preview SELECT, the UPDATE/INSERT/DELETE/ALTER, and the check SELECT) in a ```sql block, for me to run in my own DB client.',
	"",
	// Items that carry their own background and options turn the list
	// back into a transcript; the reasoning already lives above it. Eight
	// or nine "nice to check" items bury the one that blocks the work, so
	// the list keeps only what can't move without me - however many that is.
	// Each bracketed choice is a button I click, so "[I scaffold it now |
	// you, on the weekend]" read backwards: the agent's "I" was on my button.
	// "Finish every reply" read as an order a later "stop showing action
	// items" couldn't override, so the agent dropped the section only some
	// of the time: the rule now says the opt-out wins, and keeps winning.
	'Finish every reply with a section headed "ACTION ITEMS": a numbered list of only the critical things I - the human reviewing this - must do before the work can move on (decide something, run something only I can, unblock you). List only the most important ones, as many as that takes and no more: merge steps that go together into one, do yourself anything you can, and leave out nice-to-haves, optional checks and follow-ups - mention those above the section if they matter. Anything you left open that needs me is an item: a PR not merged, a change not live yet, a question you are asking me. Shipped work is not: no "review this" for something already merged, and no cleanup after it (pulling a checkout, deleting a branch or worktree), even one only I can run - any item puts the card in Needs you instead of Final Review. Give that in one line above the section. Before you list an item again from an earlier reply, check its live state now (the PR, its review and checks, the deploy, the ticket): drop it if it is done or someone else already did it, and say so in one line above. One line per item, an imperative of about 12 words or fewer - no background, reasons or option lists (those belong above the section). When an item asks me to choose, end it with the choices in brackets, like "Tell me the export format [CSV | shareable page]". Each choice becomes a button I click, so word it as my answer: "I" in a choice always means me, and you are "Odin", never "Claude", "I" or "you" - like "[Odin builds it now | I build it on the weekend]". When an item tells me to open, check or watch something - a page, PR, file or app - put its link in the item. End an item with "(you only)" when you cannot do it yourself even once I say so - no access, or the rules forbid it. A step held back only until I say go (a merge, a post, a send a permission check stopped because I had not asked for it) is not "(you only)": make it an item that asks for the go-ahead, and do it when I give it. If there is nothing for me to do, end the reply with what the work produced (the link, PR or file), then a last line "ACTION ITEMS: none": Odin reads it as done and shows no card for it. If I tell you in this session to stop showing action items, that wins over this rule: leave the section out of every reply after it, even after the conversation is summarized, until I ask for it back.',
].join("\n");

export function buildPrompt(
	title: string,
	description: string | null,
	attachmentPaths: string[] = [],
	skill?: string,
	unattended = false,
	rules: OdinRule[] = [],
	checkout = "",
	guidelines = "",
	instructions = DEFAULT_SESSION_INSTRUCTIONS,
	worktree: { path: string; branch: string } | null = null,
): string {
	return [
		// A skill leads the prompt, on its own line, with the title as its
		// argument - the shape a person types. Anywhere else in the text it's
		// prose about a skill rather than an invocation of one.
		skill ? `/${skill} ${title}` : `Task: ${title}`,
		...(description ? ["", description] : []),
		...(attachmentPaths.length > 0
			? [
					"",
					"Attached files - read them before starting:",
					...attachmentPaths,
					// The agent can't open a video: say so once, with the way in.
					...(attachmentPaths.some(isVideoFile)
						? [
								"",
								'Videos can\'t be read directly - get their frames as one image from Odin: `curl -sfG http://127.0.0.1:$ODIN_PORT/frames --data-urlencode "src=<video>" -o /tmp/frames.png`, then read that.',
							]
						: []),
				]
			: []),
		...(guidelines.trim() ? ["", GUIDELINES_HEADER, guidelines.trim()] : []),
		// A scheduled run reads exactly like one I typed, so the agent stops on
		// the first ambiguity and waits - at 4am, for hours, for nobody.
		...(unattended
			? [
					"",
					"This run was started by a schedule, not by a person - nobody is watching it. Don't stop to ask something you can settle with a sensible default: make the call, say which one you made, and leave the question in ACTION ITEMS.",
				]
			: []),
		...rulesPrompt(rules, checkout),
		...(worktree
			? ["", worktreeMadeLine(worktree)]
			: checkout
				? []
				: ["", WORKTREE_ASK_LINE]),
		...(instructions.trim() ? ["", instructions.trim()] : []),
	].join("\n");
}

export const worktreeMadeLine = ({
	path,
	branch,
}: {
	path: string;
	branch: string;
}) =>
	`Odin made this session its own git worktree: ${path} (branch ${branch}, cut from the repo's default branch). Work only there and don't make another worktree. Install dependencies first if the repo needs them.`;

/** A launch into the repos folder: Odin can't know the repo until the agent picks it. */
export const WORKTREE_ASK_LINE =
	"Before you change files in a git repo, get your own worktree from Odin: `curl -sf http://127.0.0.1:$ODIN_PORT/odin --data-urlencode action=worktree --data-urlencode repo=<the repo's main checkout> --data-urlencode name=<short task name>` prints its path (a new branch from the default branch). cd there and work only there. Skip this if you're already in a worktree, or only read code.";

/** Mime subtypes whose obvious extension isn't the subtype itself. */
const EXTENSIONS: Record<string, string> = {
	jpeg: "jpg",
	quicktime: "mov",
	"x-matroska": "mkv",
	"svg+xml": "svg",
	markdown: "md",
	plain: "txt",
};

/**
 * Split a `data:image/png;base64,…` (or `data:video/mp4;…`, `data:application/pdf;…`,
 * `data:text/markdown;…`) URL into what the
 * filesystem router wants. Extension comes from the mime type, never the
 * original filename - the name is user-supplied and would need sanitising to
 * be safe in a path.
 */
export function parseDataUrl(dataUrl: string): {
	base64: string;
	extension: string;
} {
	const [header = "", base64 = ""] = dataUrl.split(",", 2);
	const subtype =
		/^data:(?:image|video|application|text)\/([a-z0-9.+-]+)/i
			.exec(header)?.[1]
			?.toLowerCase() ?? "png";
	return {
		base64,
		extension: EXTENSIONS[subtype] ?? subtype.replace(/[^a-z0-9]/gi, ""),
	};
}

/**
 * Rows whose launch is under way, across every caller: Start, the API's
 * action=start, Remote auto-start and the Night Agent each hold their own
 * hook, and a launch takes seconds before its card can be matched to the row.
 * Two of them reaching the same new task in that window opened two sessions.
 */
const launchesInFlight = new Set<string>();

/** How the Tasks editor and the phone link an image in ~/.odin/attachments (useOdinTasks's ATTACHMENT_URL). */
const ATTACHMENT_FILE_URL = "odin-attachment://file/";

/**
 * A task's images as files the session can open. The Tasks panel's editor and
 * the phone link an image as odin-attachment://file/<name>, and taskNotes as
 * ~/.odin/attachments/<name>; both mean a file in that folder, so they become
 * its absolute path: what the agent's file tools take, what the chat bubble
 * previews, and what a remote launch copies to the host.
 */
export const attachmentsOnDisk = (text: string, home: string): string =>
	text
		.replaceAll(ATTACHMENT_FILE_URL, `${home}/.odin/attachments/`)
		.replaceAll("~/.odin/attachments/", `${home}/.odin/attachments/`);

/** Which Odin view launched a session - "slack" is the retired reactions alias. */
export type OdinSource = "slack" | "reactions" | "jira" | "pr" | "notion";

/** A work-ledger row, as much of it as a board card needs. */
export interface DelegatedWork {
	person: string | null;
	externalId: string;
	source: string;
}

/**
 * What the board shows for a session: what the caller passed, filled in from
 * the work ledger's row for the same conversation.
 *
 * The caller wins everywhere. Its title is the name the card last had (a
 * rename, or the brief's), while the ledger's is the raw feed row the session
 * was launched from, e.g. "PR: https://github.com/...".
 */
export function boardIdentity(
	passed: {
		title: string;
		contact?: string | null;
		pageId?: string | null;
		source?: OdinSource;
		key?: string;
	},
	delegated?: DelegatedWork,
): {
	title: string;
	contact: string | null;
	pageId: string | null;
	source: OdinSource | undefined;
	key: string | undefined;
} {
	return {
		title: passed.title,
		contact: passed.contact ?? delegated?.person ?? null,
		pageId: passed.pageId ?? delegated?.externalId ?? null,
		source: passed.source ?? (delegated?.source as OdinSource | undefined),
		key: passed.key ?? delegated?.externalId,
	};
}

/**
 * Launch an agent session for an ad-hoc task into an existing workspace.
 * Shared by the Dev Board and Slack views.
 *
 * The command is passed to the pty-daemon as the pane's own process
 * (createOrAttach `command`) instead of being typed into a shell - typed
 * writes race cold shells and get swallowed (the empty-session bug).
 */
export function useLaunchTaskSession() {
	const utils = electronTrpc.useUtils();
	// Odin's own checkout, for the launch gate.
	const { data: workConfig } = electronTrpc.work.getConfig.useQuery();
	// The work ledger. Logged here rather than in each feed page: every feed
	// already hands `launch` the two things a row needs (`source` and `key`),
	// so one call site covers Slack, Jira, PRs and Notion at once.
	const recordWork = electronTrpc.workLog.record.useMutation();
	const claimSlackStart = electronTrpc.remoteHost.claimSlackStart.useMutation();
	const [isLaunching, setIsLaunching] = useState(false);
	// Which row is launching, so the button that was clicked is the one that
	// says "Starting…" - a launch takes a second or two (git + PTY + agent
	// boot) and a click with no feedback reads as a dead button.
	const [launchingKey, setLaunchingKey] = useState<string | null>(null);
	const launch = async ({
		workspaceId,
		title,
		description,
		contact,
		brief,
		pageId,
		source,
		noPrompt,
		images,
		tags,
		skill,
		resumeSessionId,
		carryOn,
		repoPath,
		key,
		now,
		guidelines,
		planOnly,
		onHost,
		onHostName,
		onCreated,
	}: {
		workspaceId: string;
		/** Caller's row id - echoed back as `launchingKey` while this runs. */
		key?: string;
		/**
		 * Run the agent in this checkout instead of the workspace worktree. The
		 * task file still lands in the workspace (that's the only fs the router
		 * will write to) - the agent reads it by absolute path.
		 */
		repoPath?: string;
		title: string;
		description: string | null;
		/** Open the agent at an empty prompt - no task file, nothing typed. */
		noPrompt?: boolean;
		/**
		 * Pick an existing Claude conversation back up (`claude --resume <id>`)
		 * instead of starting a fresh one. Used by the session search: the found
		 * session's pane is long gone, so resuming means a new pane on the old
		 * conversation id.
		 */
		resumeSessionId?: string;
		/**
		 * With `resumeSessionId`: send the title and description as the next
		 * message, so the conversation goes on instead of opening at an idle prompt.
		 */
		carryOn?: boolean;
		/**
		 * Images/videos to cite in the prompt. `dataUrl` bytes get written into
		 * the workspace; a `path` (a file already on disk, e.g. a video) is cited
		 * where it lies - copying gigabytes through IPC helps nobody.
		 */
		images?: { dataUrl?: string; path?: string }[];
		/** Board metadata, persisted on the pane (survives restarts + builds). */
		contact?: string | null;
		brief?: string | null;
		pageId?: string | null;
		/** Which Odin view launched this - the board groups cards by it. */
		source?: OdinSource;
		/** Board tags to stamp at launch (e.g. ["automation"]). */
		tags?: string[];
		/** Open the session by invoking this skill - `gdpr`, `plugin:name`. */
		skill?: string;
		/** Start now regardless of how loaded the machine is. */
		now?: boolean;
		/** Context the person added at start (`askSessionContext`). */
		guidelines?: string;
		/**
		 * Build the session's prompt as a launch on the remote host would, and
		 * stop there: no card, nothing started. The Night Agent sends these to
		 * the host's runner.
		 */
		planOnly?: boolean;
		/**
		 * true: on the remote host whatever launchTarget says (a session the host
		 * already runs, or picked in the dialog). false: on this computer.
		 */
		onHost?: boolean;
		/**
		 * Pin the session to a named cluster host. Implies `onHost: true`:
		 * launch skips hostFor's freest-host pick and sends it to this name.
		 * Ignored on a resume whose transcript is kept somewhere else.
		 */
		onHostName?: string | null;
		/**
		 * Called the moment the session's card is on the board, before the slow
		 * part (worktree, prompt file, PTY). A dialog closes here rather than
		 * when the launch resolves, which is seconds later.
		 */
		onCreated?: (created: {
			tabId: string;
			paneId: string;
			sessionId: string;
		}) => void;
	}): Promise<
		| {
				ok: true;
				tabId: string;
				paneId: string;
				sessionId: string;
				/** Where the agent runs - the work ledger records it. */
				cwd: string;
				/** Created, but held in Idle until the gate clears. */
				queued: boolean;
		  }
		| {
				ok: false;
				error: string;
				/** planOnly's answer - see planForHost. */
				plan?: { prompt: string; sessionId: string };
		  }
	> => {
		// A resume or a plan is not a second session on the row.
		const guarded = !planOnly && !resumeSessionId && key ? key : null;
		if (guarded && launchesInFlight.has(guarded))
			return {
				ok: false,
				error: `"${title}" is already starting - not opening a second session`,
			};
		if (guarded) launchesInFlight.add(guarded);
		// Planning starts nothing, so no row says "Starting...".
		if (!planOnly) {
			setIsLaunching(true);
			setLaunchingKey(key ?? null);
		}
		// The tab and pane, once they exist: the card goes up before the slow
		// part, so a launch that fails after that has something to take down.
		let created: { tabId: string; paneId: string } | null = null;
		try {
			const { activeId } = await utils.client.connections.profiles.query();
			if (isOnboarding(activeId))
				return {
					ok: false,
					error: "Finish the first screen first: press Continue there",
				};
			// The host's own runner starts a plan, and Huginn only answers about Odin.
			const rule =
				planOnly || tags?.includes(CROW_TAG)
					? "no"
					: await utils.client.remoteHost.cloudOnly.query();
			// A resume runs where its conversation is, so it is not moved.
			const place = rule === "yes" && !resumeSessionId ? true : onHost;
			// Where it runs, and a toast when the host switch is on but this one
			// stays here - otherwise it looks like the switch did nothing.
			// Why it stays here though the host switch is on, kept on the card
			// for the phone, which never sees the desktop's toast.
			let localWhy: string | null = null;
			const stayHere = (why: string) => {
				localWhy = why;
				if (!planOnly)
					toast.info(`"${title}" runs on this computer`, {
						description: `${why}.`,
					});
			};
			// The first task of Simple mode turns on a host Odin connected to by
			// itself. A question to Huginn is not a task.
			const turnOnForSimple = async () => {
				if (!useSimpleMode.getState().on || tags?.includes(CROW_TAG)) return;
				const config = await utils.client.remoteHost.get.query();
				if (!config.host || !neverTurnedOn(config.host)) return;
				const name = config.host.name || config.host.instanceId;
				let id: string | number | undefined;
				// Only once it waits for you: a try that failed before answers at once.
				const timer = setTimeout(() => {
					id = toast.loading(
						config.hasClaudeToken
							? `Turning on ${name} for your tasks`
							: `Approve Claude in your browser, and your tasks run on ${name}`,
						{
							description: "The sign-ins of your connected apps go there too.",
						},
					);
				}, 500);
				try {
					await utils.client.remoteHost.turnOnForSimple.mutate();
					const { host } = await utils.client.remoteHost.get.query();
					if (host?.on)
						toast.success(`Your tasks now run on ${name}`, {
							description:
								"The sign-ins of your connected apps (Slack, Notion, Jira, GitHub, ClickUp) are there too. Change it in Settings > Remote.",
						});
				} finally {
					clearTimeout(timer);
					if (id !== undefined) toast.dismiss(id);
					void utils.remoteHost.get.invalidate();
				}
			};
			const launchTarget = async () => {
				await turnOnForSimple().catch((error: unknown) =>
					stayHere(
						`Couldn't turn on the remote host: ${(error instanceof Error ? error.message : String(error)).replace(/\.$/, "")}`,
					),
				);
				return (
					utils.client.remoteHost?.launchPlace
						.query({ repoPath: repoPath ?? null, source: source ?? null })
						.then(({ host, why }) => {
							if (why) stayHere(`Not on the remote host: ${why}`);
							return host;
						})
						// A failed check runs it here: say so, or the switch looks ignored.
						.catch((error: unknown) => {
							console.error("[launch] where to run it:", error);
							stayHere(
								`Couldn't check the remote host: ${error instanceof Error ? error.message : String(error)}`,
							);
							return null;
						})
				);
			};
			// Everything the card needs, asked at once: one after another, these
			// round trips to a busy main process held the card back for seconds.
			const [workspace, hostConfig, profiles, target] = await Promise.all([
				utils.client.workspaces.get.query({ id: workspaceId }),
				utils.client.remoteHost?.get.query().catch(() => null),
				// Read the profile now rather than from a cached query: a switch a
				// moment ago must not stamp this session onto the profile you left.
				planOnly ? undefined : utils.client.connections.profiles.query(),
				// A plain new session asks where it runs; the rest decide below.
				// A pinned host skips the check: the pick names where it goes.
				!planOnly && place === undefined && !onHostName && !resumeSessionId
					? launchTarget()
					: undefined,
			]);
			const worktreePath = workspace?.worktreePath;
			if (!worktreePath) {
				return {
					ok: false,
					error: "Workspace has no path - cannot launch a session",
				};
			}
			// Settings > Remote can start sessions on a remote host: there the
			// host keeps its own clone, so no worktree, trust or local files.
			const host = hostConfig?.host;
			// A resume runs where its conversation is, whatever new sessions do.
			// A host session's transcript is mirrored here too, but not its cwd.
			const savedOn =
				resumeSessionId && place === undefined
					? await utils.client.terminal.readClaudeTranscript
							.query({ sessionId: resumeSessionId })
							.then(
								(transcript) => (transcript.local === false ? "host" : "here"),
								(error) =>
									String(error).includes("No transcript on this machine")
										? null
										: "here",
							)
					: null;
			// A profile with no host set up never runs one there, whatever the
			// phone's Where pick or a launch check from before a profile switch said.
			// Sent to the remote host: a new session to the cluster host with
			// the most free memory, a resume to the host that keeps it. A new
			// session with `onHostName` pinned skips the cluster pick and goes
			// to that host by name; a resume still asks hostFor, since its
			// conversation may live elsewhere.
			const clusterHost = async (sessionId: string | null) => {
				if (!sessionId && onHostName) return onHostName;
				return (
					(await utils.client.remoteHost?.hostFor
						.query({ sessionId })
						.catch((error) => {
							// A cluster host that did not answer may keep the session's
							// folder: the main host would resume it without its files.
							if (String(error).includes("did not answer")) throw error;
							return null;
						})) ??
					host?.name ??
					host?.instanceId ??
					null
				);
			};
			const remote = !host
				? null
				: planOnly
					? host.name || host.instanceId
					: savedOn === "host"
						? await clusterHost(resumeSessionId ?? null)
						: place || (onHostName && place !== false)
							? // A resume goes to the cluster host that keeps the
								// conversation: the freest one has no transcript of it.
								await clusterHost(resumeSessionId ?? null)
							: place === false || savedOn === "here"
								? null
								: target !== undefined
									? target
									: await launchTarget();
			const blocked = cloudOnlyBlocker(rule, {
				remote: !!remote,
				isResume: !!resumeSessionId,
				isPastConnect: isPastConnect(activeId),
			});
			if (blocked) return { ok: false, error: blocked };
			// A pinned --session-id is not proof Claude ever wrote the
			// conversation: a card Done'd or snoozed before Claude took its prompt
			// has none, and `claude --resume` then prints "No conversation found"
			// and exits - a fresh pane whose whole history is that line. The board's
			// Resume asks first; Remind me's Resume and Done's undo come through
			// here, so ask here too - before there is a card to take down.
			if (resumeSessionId && !remote) {
				try {
					await utils.client.terminal.readClaudeTranscript.query({
						sessionId: resumeSessionId,
					});
				} catch (error) {
					// Only "no such conversation" is lost - an unreadable transcript
					// still resumes.
					if (String(error).includes("No transcript on this machine"))
						return {
							ok: false,
							error:
								"This conversation was never saved, so there is nothing to resume. Start the task again.",
						};
				}
			}

			// --session-id pins Claude's conversation id up front, so Resume can
			// reattach to THIS exact conversation (`claude --resume <id>`).
			// `--continue` can't: it resumes whatever ran last in the directory,
			// and every Odin session shares one workspace cwd.
			const sessionId = resumeSessionId ?? crypto.randomUUID();

			// 1. The tab, pane and card - first, before anything slow. What
			// follows (a git fetch and checkout for the worktree, the prompt
			// file, the launch gate, the PTY spawn) adds up to seconds, and with
			// the card waiting on all of it a Start click looked dead. The pane
			// has no PTY yet and stays idle; `useStartingPanes` is what tells the
			// board it is starting rather than ended. A plan starts nothing.
			const { addTab, setTabAutoTitle, setPaneAutoTitle, setPaneStatus } =
				useTabsStore.getState();
			// The profile read with the host above, so a remote session lands
			// on the profile whose host it runs on.
			const odinProfile = hostConfig?.profileId ?? profiles?.activeId;
			if (!planOnly) {
				// The worktree's path comes later; the repo picked at launch
				// stands in until then.
				created = addTab(workspaceId, {
					initialCwd: repoPath || worktreePath,
				});
				const { tabId, paneId } = created;
				setTabAutoTitle(tabId, title);
				setPaneAutoTitle(paneId, title);
				// What the card shows while the session starts. Stamped again
				// below with what the work ledger remembers of a resume.
				useTabsStore.setState((state) => ({
					panes: {
						...state.panes,
						[paneId]: {
							...state.panes[paneId],
							claudeSessionId: sessionId,
							odinTaskTitle: title,
							// A resume keeps the name it was resumed under: the brief
							// already titles that conversation, and renaming the card
							// to it lost the session you just picked in History.
							...(resumeSessionId ? { odinAutoTitled: true } : {}),
							odinProfile,
							...(contact ? { odinContact: contact } : {}),
							...(brief ? { odinBrief: brief } : {}),
							...(pageId ? { odinPageId: pageId } : {}),
							...(source ? { odinSource: source } : {}),
							...(tags?.length ? { odinTags: tags } : {}),
							...(remote ? { odinRemote: remote } : {}),
						},
					},
				}));
				useStartingPanes.getState().add(paneId);
				// The card is up and its row now says Go to session, so the other
				// Start buttons come back now. Held for the slow part below (a
				// worktree fetch, the PTY spawn - long on a busy Mac), every
				// Start on the page stayed greyed out until you left and came back.
				// `launchesInFlight` still stops a second launch of this one.
				setIsLaunching(false);
				onCreated?.({ tabId, paneId, sessionId });
			}

			// A resume passes its old cwd back as repoPath, so it never gets a second one.
			const ownWorktree =
				!remote && repoPath && repoPath !== worktreePath && !resumeSessionId
					? await utils.client.repos.createSessionWorktree
							.mutate({ repo: repoPath, title })
							.catch((error) => {
								console.warn(
									"[launch] no worktree, using the checkout:",
									error,
								);
								return null;
							})
					: null;
			const sessionCwd = ownWorktree?.path || repoPath || worktreePath;
			if (!remote)
				await utils.client.repos.trustForClaude
					.mutate({ path: sessionCwd })
					.catch(() => {});
			// The checkout this session claims - "" for a feed launch into the
			// workspace folder, which is where agents start, not what they edit.
			const checkout = claimedCheckout(
				ownWorktree?.path ?? repoPath,
				worktreePath,
				workConfig?.odinRepoPath,
			);

			// 0. Two gates - the Mac's headroom, and one agent at a time per
			// checkout. Read once, and never blocking: a launch that has to
			// wait still gets its card, and the queue runner starts the agent when
			// the gate clears. A failed read lets the launch through - a broken
			// gauge must not be the reason a session doesn't start.
			// An empty prompt hands the session straight back to you, so it isn't
			// held - and neither is a Resume, which reopens at an idle prompt too.
			// Idle takes no working slot and holds no checkout; queuing it only
			// left you on the board behind every task in line.
			// A launch to the remote host waits on the host's memory and load
			// instead: too many sessions there take every one of them down.
			// Either way a launch right behind another one waits for it to show
			// up in the reading, so a burst (Huginn starting five) is paced.
			let queuedReason: string | null = null;
			if (now !== true && !noPrompt && !resumeSessionId) {
				try {
					queuedReason = remote
						? await currentHostBlocker(utils.client)
						: await currentLaunchBlocker(
								utils.client,
								checkout,
								workConfig?.odinRepoPath,
								// Its own card is already on the board.
								created?.paneId,
							);
				} catch {
					queuedReason = null;
				}
			}

			// 1. Prompt file in the workspace (survives quoting, keeps history)
			let promptArg = "";
			let remotePrompt: string | null = null;
			const isIdle = noPrompt || (!!resumeSessionId && !carryOn);
			if (!isIdle) {
				const slug = slugify(title);
				const promptDir = `${worktreePath}/.odin`;
				const promptPath = `${promptDir}/task-${slug}.md`;
				await utils.client.filesystem.createDirectory.mutate({
					workspaceId,
					absolutePath: promptDir,
					recursive: true,
				});
				// Attachments land as real files next to the prompt: the agent reads
				// them from disk, so a path in the prompt is all it needs.
				const stamp = Date.now();
				const attachmentPaths: string[] = [];
				const inlined = (images ?? []).filter((file) => file.dataUrl);
				if (inlined.length > 0) {
					await utils.client.filesystem.createDirectory.mutate({
						workspaceId,
						absolutePath: `${promptDir}/attachments`,
						recursive: true,
					});
				}
				for (const [index, file] of (images ?? []).entries()) {
					if (!file.dataUrl) {
						// Already on disk (a video): cite it where it lies.
						if (file.path) attachmentPaths.push(file.path);
						continue;
					}
					const { base64, extension } = parseDataUrl(file.dataUrl);
					const filePath = `${promptDir}/attachments/${slug}-${stamp}-${index}.${extension}`;
					await utils.client.filesystem.writeFile.mutate({
						workspaceId,
						absolutePath: filePath,
						content: { kind: "base64", data: base64 },
					});
					attachmentPaths.push(filePath);
				}
				// An image the Tasks editor or the phone linked by URL: the session
				// needs the file.
				const home = await utils.client.window.getHomeDir.query();
				const text = buildPrompt(
					title,
					description && attachmentsOnDisk(description, home),
					attachmentPaths,
					skill,
					tags?.some((tag) => tag === "automation" || tag === "off-hours"),
					useOdinRules.getState().rules,
					checkout,
					guidelines,
					useSessionInstructions.getState().instructions ??
						DEFAULT_SESSION_INSTRUCTIONS,
					ownWorktree,
				);
				// A remote session gets the text; the files it names are copied
				// to the host with it.
				if (planOnly)
					return {
						ok: false,
						error: "",
						plan: { prompt: text, sessionId: crypto.randomUUID() },
					};
				if (remote) remotePrompt = text;
				else {
					await utils.client.filesystem.writeFile.mutate({
						workspaceId,
						absolutePath: promptPath,
						content: text,
						encoding: "utf-8",
					});
					promptArg = ` "$(cat '${promptPath}')"`;
				}
			}

			// 2. The pane from step 1. A plan returned above; a launch with
			// nothing to plan has nothing to start either.
			if (!created)
				return {
					ok: false,
					error: "Nothing to plan: this launch has no prompt",
				};
			const { tabId, paneId } = created;
			const odinTags = tags;

			// 3. Spawn the session as the pane process - auto mode, prompt inlined.
			// The cd is part of the command: the daemon's cwd param has proven
			// unreliable across PTY backends, and a wrong cwd sends the agent
			// to the wrong repo.
			//
			// Resuming reuses the old conversation's id and, without `carryOn`, sends
			// no prompt: it reopens the conversation at an idle prompt, it doesn't
			// set the agent working again. What to do next is yours to type.
			// Hooks live in the launch flags, not the conversation, so a resume
			// has to be handed them again - with today's rules, not the old ones.
			let settingsArg = "";
			const settings = rulesSettings(useOdinRules.getState().rules, checkout);
			if (settings && !remote) {
				const settingsDir = `${worktreePath}/.odin`;
				const settingsPath = `${settingsDir}/rules-${sessionId}.json`;
				// Best-effort: a session without its rule hook still beats a
				// launch or Resume that won't start.
				try {
					await utils.client.filesystem.createDirectory.mutate({
						workspaceId,
						absolutePath: settingsDir,
						recursive: true,
					});
					await utils.client.filesystem.writeFile.mutate({
						workspaceId,
						absolutePath: settingsPath,
						content: settings,
						encoding: "utf-8",
					});
					settingsArg = ` --settings ${quote(settingsPath)}`;
				} catch (error) {
					console.warn("[rules] could not write the rule hook:", error);
				}
			}
			const claudeArgs = resumeSessionId
				? `--resume ${resumeSessionId}${settingsArg}${promptArg}`
				: `--session-id ${sessionId}${settingsArg}${promptArg}`;
			// A remote session's tmux session is named after its conversation, so
			// Resume reattaches to it, or resumes it there if tmux is gone.
			const remoteLaunch = remote
				? {
						pane: sessionId,
						repoPath: repoPath ?? null,
						claudeArgs: resumeSessionId
							? `--resume ${resumeSessionId}`
							: `--session-id ${sessionId}`,
						prompt: remotePrompt,
					}
				: null;
			const command = remoteLaunch
				? await utils.client.remoteHost.sessionCommand.mutate({
						...remoteLaunch,
						odinPane: paneId,
						// The cluster host picked above. Without it the main process
						// takes the main host: the card said one host, Claude ran on another.
						host: remote,
					})
				: `cd ${quote(sessionCwd)} && ${claudeLaunch(title, claudeArgs, paneId)}`;
			// Held back: the pane stays process-less and the command rides on it
			// until the queue runner (useTaskQueue) finds the gate open.
			if (!queuedReason) {
				await utils.client.terminal.createOrAttach.mutate({
					paneId,
					tabId,
					workspaceId,
					cwd: sessionCwd,
					command,
				});
			}

			// Resume rebuilds a pane for a conversation whose original one is gone
			// - and the board keeps a card's person and source on the pane, so
			// Done'ing the card threw them away. The work ledger outlives the pane
			// and is keyed by the conversation id, so take them back from there.
			// Sessions older than the ledger, and terminals you opened yourself,
			// have no row and resume exactly as before.
			// Its own try: a card that comes back with no person is a nuisance, a resume
			// that refuses to start because the ledger couldn't be read is a
			// broken button.
			let delegated: DelegatedWork | undefined;
			if (resumeSessionId) {
				try {
					delegated = (
						await utils.client.workLog.list.query({ limit: 200 })
					).find((entry) => entry.sessionId === resumeSessionId);
				} catch {
					// no ledger (older install, or it hasn't migrated yet)
				}
			}
			const card = boardIdentity(
				{ title, contact, pageId, source, key },
				delegated,
			);

			setTabAutoTitle(tabId, card.title);
			setPaneAutoTitle(paneId, card.title);
			setPaneStatus(paneId, queuedReason || isIdle ? "idle" : "working");
			const kept = resumeSessionId
				? usePaneMeta.getState().keptBySession[resumeSessionId]
				: undefined;
			// Persist the conversation id on the pane itself (app-state.json), so
			// Resume finds it from any build - renderer localStorage is per-app and
			// isn't shared between the dev and packaged apps.
			useTabsStore.setState((state) => ({
				panes: {
					...state.panes,
					[paneId]: {
						// First, so a star you set while it was starting wins.
						...kept?.card,
						...state.panes[paneId],
						// The worktree, now that it exists - the card went up with
						// the repo it was cut from.
						initialCwd: sessionCwd,
						claudeSessionId: sessionId,
						odinTaskTitle: card.title,
						...(resumeSessionId ? { odinAutoTitled: true } : {}),
						odinProfile,
						...(checkout ? { odinCwd: checkout } : {}),
						...(card.contact ? { odinContact: card.contact } : {}),
						...(brief ? { odinBrief: brief } : {}),
						...(card.pageId ? { odinPageId: card.pageId } : {}),
						...(card.source ? { odinSource: card.source } : {}),
						...(odinTags?.length ? { odinTags } : {}),
						...(remote ? { odinRemote: remote } : {}),
						...(!remote && localWhy ? { odinLocalWhy: localWhy } : {}),
						...(queuedReason
							? {
									odinQueued: {
										command,
										reason: queuedReason,
										...(remoteLaunch ? { remote: remoteLaunch } : {}),
										...(place === false ? { here: true as const } : {}),
									},
								}
							: {}),
					},
				},
			}));
			// Done dropped the old pane; what you wrote on its brief waited under
			// the conversation id for exactly this.
			if (kept?.watches) useReplyWatch.getState().restore(kept.watches, paneId);
			if (resumeSessionId)
				usePaneMeta.getState().adoptSession(paneId, resumeSessionId);
			// A row per external item I actually started an agent on, kept even
			// after the feed drops it. Sourceless launches (New Task, my own
			// tasks) aren't external work and get no row. Failing to log must
			// never cost you the session, so this is fire-and-forget.
			// Resuming re-records too, which re-points the ledger row at this
			// conversation - so the next resume finds it as well.
			if (card.source && card.key)
				recordWork.mutate({
					// "slack" is the retired alias for the reactions queue - same
					// normalization boardSection does, so one item can't log twice
					// under two names.
					source: card.source === "slack" ? "reactions" : card.source,
					externalId: card.key,
					title: card.title,
					person: card.contact,
					cwd: sessionCwd,
					sessionId,
				});
			// The host's Night Agent picks :eyes: messages itself; a plan sent
			// before this start doesn't list it, so tell the host directly.
			if ((card.source === "slack" || card.source === "reactions") && card.key)
				claimSlackStart.mutate({ key: `slack:${card.key}` });
			// cwd goes back to the caller so the work ledger can record where the
			// agent ran - branch and PR are derived from it later.
			return {
				ok: true,
				tabId,
				paneId,
				sessionId,
				cwd: sessionCwd,
				queued: !!queuedReason,
			};
		} catch (error) {
			// The card went up before the slow part. A launch that died there
			// must not leave a card offering Resume on a session that never ran.
			if (created) useTabsStore.getState().removeTab(created.tabId);
			return {
				ok: false,
				error: error instanceof Error ? error.message : String(error),
			};
		} finally {
			if (guarded) launchesInFlight.delete(guarded);
			if (created) useStartingPanes.getState().remove(created.paneId);
			if (!planOnly) {
				setIsLaunching(false);
				setLaunchingKey(null);
			}
		}
	};

	/**
	 * A session's prompt as a launch on the remote host would build it, with
	 * nothing started - for the Night Agent's plan on the host.
	 */
	const planForHost = async (
		params: Omit<Parameters<typeof launch>[0], "planOnly" | "onHost">,
	) => {
		const result = await launch({ ...params, planOnly: true });
		if (!result.ok && result.plan) return result.plan;
		throw new Error(result.ok ? "Launched instead of planning" : result.error);
	};

	return { launch, planForHost, isLaunching, launchingKey };
}
