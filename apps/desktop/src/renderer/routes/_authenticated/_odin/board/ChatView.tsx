import { ODIN_REPLY_TLDR_DEFAULT } from "@odin/shared/constants";
import {
	AlertDialog,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@odin/ui/alert-dialog";
import { Button } from "@odin/ui/button";
import { toast } from "@odin/ui/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@odin/ui/tooltip";
import { cn } from "@odin/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import {
	createContext,
	type Dispatch,
	isValidElement,
	memo,
	type ReactElement,
	type ReactNode,
	type SetStateAction,
	useCallback,
	useContext,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
// biome-ignore lint/style/noRestrictedImports: the Bootstrap cloud is Odin's remote-session icon
import { BsCloud } from "react-icons/bs";
import {
	LuArchive,
	LuBookmark,
	LuBookmarkCheck,
	LuChevronRight,
	LuCircleAlert,
	LuDownload,
	LuFile,
	LuGlobe,
	LuKeyboard,
	LuLaptop,
	LuLink,
	LuLoaderCircle,
	LuMic,
	LuMonitor,
	LuPencil,
	LuPlane,
	LuSmartphone,
	LuSquareTerminal,
	LuTrash2,
	LuWrench,
	LuX,
} from "react-icons/lu";
import {
	MarkdownRenderer,
	PasteBlock,
	SendToSession,
} from "renderer/components/MarkdownRenderer";
import { isHotkey, useBinding, useHotkeyDisplay } from "renderer/hotkeys";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { electronTrpcClient } from "renderer/lib/trpc-client";
import { ScrollToBottomPill } from "renderer/screens/main/components/WorkspaceView/ContentView/TabsContent/Terminal/ScrollToBottomButton";
import { useChatDrafts, usePersistedDraft } from "renderer/stores/chat-drafts";
import { type StashedMessage, useChatStash } from "renderer/stores/chat-stash";
import {
	CLAUDE_MODELS,
	useClaudeCommand,
} from "renderer/stores/claude-command";
import { useCompacting } from "renderer/stores/compacting";
import { useDangerMode, useOpenChats } from "renderer/stores/danger-mode";
import {
	isDismissed,
	useDismissedActions,
	withDismissals,
} from "renderer/stores/dismissed-actions";
import {
	sendGroupUpdate,
	useGroupUpdates,
} from "renderer/stores/group-updates";
import { gsdAllow } from "renderer/stores/gsd-limits";
import { type HostEvent, useHostEvents } from "renderer/stores/host-connection";
import {
	currentHostScreen,
	FRESH_VIEW_MS,
	type HostScreen,
	setForwardedPort,
	showHostScreen,
	useHostView,
} from "renderer/stores/host-view";
import { openUrl, startSignIn } from "renderer/stores/in-app-browser";
import {
	copyReplyLink,
	paneOfSession,
	useReplyJump,
} from "renderer/stores/reply-jump";
import { useSessionView } from "renderer/stores/session-view";
import { useTabsStore } from "renderer/stores/tabs/store";
import { runInSessionShell } from "renderer/stores/tabs/useAgentHookListener";
import { fileTarget } from "shared/file-paths";
import {
	getImageMimeType,
	getVideoMimeType,
	isPreviewableVideoFile,
} from "shared/file-types";
import { cameFromPhone } from "shared/from-phone";
import { GSD_ALLOW_ALL, gsdHeld, gsdNever } from "shared/gsd-policy";
import { interruptClaude } from "shared/interrupt-claude";
import { freshTldr, sameReply, tldrPlacement } from "shared/latest-reply";
import { LIMIT_HIT_RE } from "shared/limit-hit";
import {
	agentOnScreen,
	awaitsAwsSignIn,
	backgroundShellsOnScreen,
	blockedOnAwsSignIn,
	claudeDrawn,
	compactingOnScreen,
	inputBoxText,
	odinScreenStatus,
	reconnectStopped,
	remoteConnectLine,
	stoppedParts,
} from "shared/odin-screen-status";
import { CROW_TAG } from "shared/odin-tags";
import { quietCheckReader } from "shared/ping-check";
import { groupNotifyMode, readSessionMessage } from "shared/session-group";
import { typedText } from "shared/typed-text";
import { isInterruptMarker, withoutWrapping } from "shared/user-text";
import {
	announceClaudeSignedIn,
	useClaudeSignIn,
} from "../components/ClaudeSignInBanner";
import { CrowIcon } from "../components/CrowIcon";
import {
	fileToken,
	insertFile,
	insertMention,
	matchFiles,
	matchLibrary,
} from "../components/file-picker";
import { huginnToast } from "../components/huginn-toast";
import {
	BUILT_IN_COMMANDS,
	enterPicks,
	insertSkill,
	matchSkills,
	skillToken,
} from "../components/skill-picker";
import { attachmentPaths } from "../components/TaskBox";
import { TeammateFaces } from "../components/TeammateFaces";
import { COMPACT_MARKDOWN } from "../components/TranscriptView";
import { replyTodoText, usePaneMeta } from "../hooks/usePaneMeta";
import { usePendingFocus } from "../hooks/usePendingFocus";
import { LIBRARY_BADGE, siteOf, useLibraryItems } from "../projects/library";
import { AGENT_TALK, AgentTalkIcon, TurnSummaryLine } from "./AgentTalkPanel";
import {
	ALLOW_ONCE_REPLY,
	actionItemEntries,
	actionItemList,
	agentConnectMessage,
	agentTalkMessage,
	autoRunCommands,
	bangCommandNotes,
	bangCommands,
	commandItem,
	commandLabel,
	commandScore,
	describeCommand,
	doAllMessage,
	downloadPath,
	GSD_RAN,
	gsdOpen,
	gsdPush,
	gsdTold as gsdSent,
	gsdYouOnly,
	isAllowOnceItem,
	isAnswerItem,
	isApprovalItem,
	isDoneItem,
	isGsdMessage,
	isMoveHereItem,
	isOwnMessage,
	isOwnQuestion,
	isYouOnly,
	itemDetail,
	itemOptions,
	itemPullRequests,
	itemReply,
	itemSnippets,
	localCommand,
	localCommandsRan,
	localRunMessage,
	noActionItems,
	portTarget,
	SIGNED_IN_REPLY,
	settledItem,
	signInUrl,
	splitActionItems,
	viewTarget,
	withoutButtonBlocks,
} from "./action-items";
import { fileUrl } from "./brief";
import { useChatFind } from "./ChatFindBar";
import {
	PlanCard,
	QuestionCard,
	ScreenAsideCard,
	ScreenAuthCard,
	ScreenDialogCard,
	ScreenMenuCard,
} from "./ChatPrompts";
import {
	linkify,
	refPairs,
	replyTarget,
	withReplyLinks,
	withSchemes,
} from "./chat-links";
import {
	type ChatRow,
	chatAnchorAt,
	chatAnchorTop,
	saveChatScroll,
	savedChatScroll,
} from "./chat-scroll-position";
import { replyBoxOwnsEsc } from "./drawer-esc";
import {
	deliverOnHost,
	type HostDeps,
	type HostMessage,
	menuAnswerKeys,
	promptLine,
} from "./host-delivery";
import { launchRequest } from "./launch-request";
import { holdForMove, isMoving } from "./moving-home";
import { PLAN_LIMIT_OPENING } from "./plan-limit-resume";
import { answerKeys, answerText, type Question } from "./prompt-keys";
import { rewindTo, type Tui, takeBackQueue } from "./rewind";
import {
	cursorReached,
	menuKeys,
	parseScreenAside,
	parseScreenAuth,
	parseScreenDialog,
	parseScreenMenu,
	type ScreenMenu,
} from "./screen-menu";
import {
	type ScreenStep,
	type Settled,
	screenSteps,
	settleSteps,
	UNSETTLED,
	unrecordedSteps,
} from "./screen-steps";
import { parseShell, type Shell } from "./shell-output";
import { elapsedLabel, tokenLabel, toolDescription } from "./tool-description";
import { useHoldToTalk } from "./voice";

type Item =
	| {
			kind: "user";
			id: string;
			text: string;
			images?: string[];
			/** When you sent it (ms) - a turn's start. Unset for a mid-turn queued message. */
			at?: number;
			/** The line it follows. Claude's /rewind gives the next message the parent of the one it goes back to. */
			parent?: string;
			/** A `!` command or a built-in command's output: a terminal card, not your bubble. */
			shell?: Shell;
	  }
	| {
			kind: "text";
			id: string;
			text: string;
			msg?: string;
			out?: number;
			/** When Claude wrote it (ms) - matches the brief to the reply it read. */
			at?: number;
	  }
	| {
			kind: "tool";
			id: string;
			/** The API message it came in, and that message's output tokens so far. */
			msg?: string;
			out?: number;
			name: string;
			input: Record<string, unknown>;
			result?: string;
			isError?: boolean;
	  }
	| {
			kind: "compact";
			id: string;
			/** When it finished (ms). */
			at?: number;
			summary?: string;
			preTokens?: number;
			postTokens?: number;
			durationMs?: number;
	  };

type Block = {
	type?: string;
	text?: string;
	id?: string;
	name?: string;
	input?: Record<string, unknown>;
	tool_use_id?: string;
	content?: string | Block[];
	is_error?: boolean;
	source?: { type?: string; media_type?: string; data?: string };
};

type Line = {
	type?: string;
	uuid?: string;
	parentUuid?: string | null;
	isMeta?: boolean;
	isSidechain?: boolean;
	subtype?: string;
	timestamp?: string;
	compactMetadata?: {
		preTokens?: number;
		postTokens?: number;
		durationMs?: number;
	};
	/** The summary Claude continues from - long, and not something you typed. */
	isCompactSummary?: boolean;
	message?: {
		id?: string;
		content?: string | Block[];
		usage?: { output_tokens?: number };
	};
	/** A message you sent mid-turn rides in as a queued_command attachment. */
	attachment?: { type?: string; prompt?: string | Block[] };
	/** queue-operation lines: Claude holding a message until it is free. */
	operation?: string;
	content?: string;
};

/** First read takes the transcript's tail - a long session's JSONL runs to MBs. */
const TAIL_BYTES = 4_000_000;
const POLL_MS = 1_000;

/** Where Claude files a conversation: its cwd with every non-alphanumeric as "-". */
export function transcriptPath(home: string, cwd: string, sessionId: string) {
	return `${home}/.claude/projects/${cwd.replace(/[^A-Za-z0-9]/g, "-")}/${sessionId}.jsonl`;
}

/**
 * The transcript at `path` is filed under `cwd`'s folder: the conversation
 * belongs to that folder here, as one moved from the remote host (Run here)
 * is, though its lines still name the host's paths.
 */
export function filedUnder(
	path: string,
	cwd: string,
	sessionId: string,
): boolean {
	return path.endsWith(transcriptPath("", cwd, sessionId));
}

/**
 * The transcript at `path` was moved here (Run here) into `cwd`'s folder. A
 * host session's mirror is filed under the host folder it started in, so a
 * card whose cwd is that same host folder is not one moved here: its
 * conversation is still on the host.
 */
export function movedHere(
	path: string,
	cwd: string,
	startCwd: string | null,
	sessionId: string,
): boolean {
	return (
		filedUnder(path, cwd, sessionId) &&
		!(startCwd && filedUnder(path, startCwd, sessionId))
	);
}

/** What a user turn shows: no hook/system chatter, a slash command as itself. */
export function userText(text: string): string | null {
	const command = text.match(/<command-name>([^<]*)<\/command-name>/);
	if (command) return command[1] ?? null;
	if (/^\s*<(local-command|task-notification)/.test(text)) return null;
	if (text.startsWith("Caveat:") || isInterruptMarker(text)) return null;
	const stripped = withoutWrapping(
		text.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, ""),
	);
	return stripped || null;
}

/**
 * A shell run as a terminal card. Output folds into the `!` command just
 * before it; with none, it stands alone, and an empty one shows nothing.
 */
function pushShell(
	next: Item[],
	shell: Shell,
	id: string,
	at: number | undefined,
): void {
	const last = next.at(-1);
	if (
		shell.command === undefined &&
		last?.kind === "user" &&
		last.shell?.command !== undefined &&
		!last.shell.stdout &&
		!last.shell.stderr
	) {
		next[next.length - 1] = {
			...last,
			shell: { ...last.shell, stdout: shell.stdout, stderr: shell.stderr },
		};
		return;
	}
	const output = [shell.stdout, shell.stderr].filter(Boolean).join("\n");
	if (shell.command === undefined && !output) return;
	const text = shell.command === undefined ? output : `!${shell.command}`;
	next.push({ kind: "user", id, text, at, shell });
}

function blockText(content: string | Block[] | undefined): string {
	if (typeof content === "string") return content;
	return (content ?? [])
		.map((block) => (block.type === "text" ? (block.text ?? "") : ""))
		.join("\n");
}

/** A message sent mid-turn reads as the user turn it is, its images too - with no time, it starts no turn. */
function unqueue(line: Line): Line {
	if (line.attachment?.type !== "queued_command") return line;
	return {
		...line,
		type: "user",
		timestamp: undefined,
		message: { content: line.attachment.prompt },
	};
}

/**
 * Fold new JSONL lines into the item list. Append-only, except a tool_result
 * fills in the tool row it answers - that row gets a new object, the rest keep
 * theirs, so memoized rows don't re-render.
 */
/**
 * An item's PR and ticket refs, kept per item object. The drawer rebuilds its
 * ref map on every new line, and applyLines keeps old items as they were (a
 * tool result arrives as a new object), so only new items are scanned.
 */
const itemRefCache = new WeakMap<Item, [string, string][]>();

function itemRefs(item: Item): [string, string][] {
	let pairs = itemRefCache.get(item);
	if (!pairs) {
		pairs = refPairs(
			item.kind === "tool"
				? `${JSON.stringify(item.input)} ${(item.result ?? "").slice(0, 20_000)}`
				: item.kind === "compact"
					? ""
					: item.text,
		);
		itemRefCache.set(item, pairs);
	}
	return pairs;
}

/**
 * Your messages of one line share its uuid (`<uuid>:<block>`); two lines with
 * one parent are a message and what replaced it after a /rewind. The first and
 * everything after it is no longer in the conversation, so it goes.
 */
export function withoutRewound(items: Item[]): Item[] {
	const kept: Item[] = [];
	const at = new Map<string, number>();
	const line = (item: Item) => item.id.split(":")[0];
	for (const item of items) {
		if (item.kind === "user" && item.parent) {
			const index = at.get(item.parent);
			const twin = index === undefined ? undefined : kept[index];
			if (
				index !== undefined &&
				twin?.kind === "user" &&
				twin.parent === item.parent
			) {
				if (line(twin) !== line(item)) kept.length = index;
			}
			if (!twin || kept.length === index) at.set(item.parent, kept.length);
		}
		kept.push(item);
	}
	return kept.length === items.length ? items : kept;
}

/** What a delete took: your message, up to the last item there was. */
type Deleted = { from: string; to: string };

/** Without what you deleted, for as long as Claude's file still has it. */
export function withoutDeleted(items: Item[], deleted: Deleted | null): Item[] {
	const from = deleted
		? items.findIndex((item) => item.id === deleted.from)
		: -1;
	if (from < 0) return items;
	const to = items.findLastIndex((item) => item.id === deleted?.to);
	return items.filter((_, i) => i < from || i > to);
}

/**
 * Your messages Claude's /rewind can go back to: sent as a turn since the last
 * compaction, with words to edit. Not the launch prompt, a command, or one of
 * Odin's own notes.
 */
export function rewindable(items: Item[]): Set<string> {
	const since = items.findLastIndex((item) => item.kind === "compact") + 1;
	return new Set(
		items
			.slice(since)
			.flatMap((item) =>
				item.kind === "user" &&
				item.parent &&
				item.at &&
				!item.shell &&
				item.text &&
				!item.text.startsWith("/") &&
				isOwnMessage(item.text) &&
				launchRequest(item.text) === null
					? [item.id]
					: [],
			),
	);
}

export function applyLines(items: Item[], lines: Line[]): Item[] {
	const next = [...items];
	const toolIndex = new Map<string, number>();
	next.forEach((item, index) => {
		if (item.kind === "tool") toolIndex.set(item.id, index);
	});
	lines.map(unqueue).forEach((line, lineIndex) => {
		if (line.isMeta || line.isSidechain) return;
		const id = line.uuid ?? `${items.length}-${lineIndex}`;
		if (line.subtype === "compact_boundary") {
			const { preTokens, postTokens, durationMs } = line.compactMetadata ?? {};
			next.push({
				kind: "compact",
				id,
				at: line.timestamp ? Date.parse(line.timestamp) : undefined,
				preTokens,
				postTokens,
				durationMs,
			});
			return;
		}
		if (line.isCompactSummary) {
			const summary = blockText(line.message?.content);
			const last = next.at(-1);
			if (last?.kind === "compact")
				next[next.length - 1] = { ...last, summary };
			else next.push({ kind: "compact", id, summary });
			return;
		}
		if (!line.message) return;
		const content = line.message.content;
		const at = line.timestamp ? Date.parse(line.timestamp) : undefined;
		const parent = line.parentUuid ?? undefined;
		if (line.type === "user") {
			if (typeof content === "string") {
				// Claude logs your /compact and its "Compacted ..." output after
				// the boundary: the compaction row already says both.
				const compacted = next.at(-1)?.kind === "compact";
				const shell = parseShell(content);
				if (shell) {
					if (compacted && shell.stdout.startsWith("Compacted")) return;
					pushShell(next, shell, id, at);
					return;
				}
				const text = userText(content);
				if (compacted && text === "/compact") return;
				if (text) next.push({ kind: "user", id, text, at, parent });
				return;
			}
			// A pasted image is an image block beside "[Image #N] ..." text.
			const images = (content ?? []).flatMap((block) =>
				block.type === "image" && block.source?.type === "base64"
					? [`data:${block.source.media_type};base64,${block.source.data}`]
					: [],
			);
			let imagesShown = images.length === 0;
			for (const [i, block] of (content ?? []).entries()) {
				if (block.type === "tool_result" && block.tool_use_id) {
					const index = toolIndex.get(block.tool_use_id);
					const tool = index === undefined ? undefined : next[index];
					if (index !== undefined && tool?.kind === "tool")
						next[index] = {
							...tool,
							result: blockText(block.content),
							isError: block.is_error,
						};
				} else if (block.type === "text" && block.text) {
					const shell = parseShell(block.text);
					if (shell) {
						pushShell(next, shell, `${id}:${i}`, at);
						continue;
					}
					const raw = userText(block.text);
					const text = imagesShown
						? raw
						: (raw?.replace(/\[Image #\d+\]\s*/g, "").trim() ?? "");
					if (text === null || (!text && imagesShown)) continue;
					next.push({
						kind: "user",
						id: `${id}:${i}`,
						text,
						at,
						parent,
						...(imagesShown ? {} : { images }),
					});
					imagesShown = true;
				}
			}
			if (!imagesShown)
				next.push({ kind: "user", id, text: "", images, at, parent });
		} else if (line.type === "assistant" && Array.isArray(content)) {
			const msg = line.message.id;
			const out = line.message.usage?.output_tokens;
			for (const [i, block] of content.entries()) {
				if (block.type === "text" && block.text?.trim())
					next.push({
						kind: "text",
						id: `${id}:${i}`,
						text: block.text,
						msg,
						out,
						at,
					});
				else if (block.type === "tool_use" && block.id) {
					toolIndex.set(block.id, next.length);
					next.push({
						kind: "tool",
						id: block.id,
						name: block.name ?? "Tool",
						input: block.input ?? {},
						msg,
						out,
					});
				}
			}
		}
	});
	return withoutRewound(next);
}

/**
 * The messages Claude holds in its queue - sent while it was busy (a turn, a
 * `!` command) - oldest first. Claude logs each enqueue at once, so they show
 * even when Odin thought it was idle or the drawer was switched away.
 */
export function applyQueue(queue: string[], lines: Line[]): string[] {
	const next = [...queue];
	for (const raw of lines) {
		const line = unqueue(raw);
		// The log drifts (a remove that matches nothing, a resume that never
		// logs its dequeues), so a message that lands as a turn also clears
		// itself and everything queued before it.
		if (line.type === "user") {
			const text = blockText(line.message?.content).trim();
			const index = text
				? next.findIndex((item) => item.trim() && text.includes(item.trim()))
				: -1;
			if (index >= 0) next.splice(0, index + 1);
			continue;
		}
		if (line.type !== "queue-operation") continue;
		if (line.operation === "enqueue" && line.content) next.push(line.content);
		else if (line.operation === "dequeue") next.shift();
		// Esc pulls every queued message back into Claude's input box.
		else if (line.operation === "popAll") next.length = 0;
		else if (line.operation === "remove") {
			const index = next.indexOf(line.content ?? "");
			if (index >= 0) next.splice(index, 1);
		}
	}
	return next;
}

/** A message you just sent, shown until Claude's transcript echoes it. */
type Sent = {
	id: number;
	text: string;
	previews?: Preview[];
	seen: Set<string>;
	/** Claude never took it: no turn, nothing queued. */
	lost?: boolean;
	/** A remote session's reply held until Claude is back on the host. */
	waiting?: boolean;
	/** Its attachments are still on their way to the host. */
	copying?: boolean;
	/** Held instead for its session's move to this computer (moving-home.ts). */
	moving?: boolean;
};

/** What a sender tells the bubble about a reply on its way to the host. */
type SentHandle = Omit<HostMessage, "type"> & {
	/** Held for its session's move here, to go out with the resume. */
	holdForMove: (text: string) => void;
	/** Its files are being copied to the host: the bubble stays, and says so when `attached`. */
	copying: (attached: boolean) => void;
	/** The message went back to the reply box: no bubble. */
	drop: () => void;
};

const NO_HANDLE: SentHandle = {
	arrived: () => true,
	waiting: () => {},
	lost: () => {},
	holdForMove: () => {},
	copying: () => {},
	drop: () => {},
};

/** The line under a message still on its way to a remote session, if any. */
export function onItsWay(
	sent: Pick<Sent, "waiting" | "copying" | "moving">,
	host: string,
): string | undefined {
	if (sent.moving) return "Goes to Odin once the session is on this computer";
	if (sent.copying)
		return `Copying the attachments to ${host} - goes to Odin once they are there`;
	if (sent.waiting) return `Waiting for ${host} - goes to Odin once it is back`;
}

/**
 * Sends still waiting on their echo, per pane. A resume swaps the ended
 * session's view for the live one; the bubble rides along instead of
 * vanishing until Claude has booted and written the message.
 */
const carried = new Map<string, Sent[]>();

/**
 * Each pane's mounted view's setPending. A reply to a remote session keeps
 * going after the view that sent it is gone - a switch to the terminal and
 * back remounts it - so what it says about its bubble goes to the view showing
 * the pane now, or to `carried` while none does.
 */
const pendingSetters = new Map<string, Dispatch<SetStateAction<Sent[]>>>();

/**
 * Each pane's mounted view's transcript. A send outlives the view it came
 * from (you open another session): that view's own rows stop there, and a
 * message Claude took after it read as never taken.
 */
const liveViews = new Map<
	string,
	{ items: { current: Item[] }; queued: { current: string[] } }
>();

/** Panes restarted in the last two minutes to resend a message Claude never took. */
const autoRestarted = new Set<string>();

/** Replies still waiting for the host, by bubble id: a remounted view keeps them. */
const waitingIds = new Set<number>();

/**
 * A bare command that opens a screen in Claude's terminal (a sign-in, a
 * picker): it writes nothing to the transcript until you finish it there, so
 * no echo is coming and a bubble waiting on one would read "Not delivered".
 */
export function opensTerminalScreen(text: string): boolean {
	return /^\/(login|logout|config|model|mcp|permissions|agents|hooks|plugin|resume)\s*$/.test(
		text.trim(),
	);
}

/** The picker's models: New Task's, less "Default model". */
const CHAT_MODELS = CLAUDE_MODELS.filter((option) => option.value);

/** The latest `!view` block's screen and when its reply came, if any. */
export function latestView(
	items: Item[],
): { screen: HostScreen; at?: number } | null {
	for (let i = items.length - 1; i >= 0; i--) {
		const item = items[i];
		if (item.kind !== "text") continue;
		const screen = bangCommands(item.text).map(viewTarget).findLast(Boolean);
		if (screen) return { screen, at: item.at };
	}
	return null;
}

/**
 * The picker value for a session's model (`claude-opus-5-5`,
 * `us.anthropic.claude-opus-5-5`, `Sonnet 5.5`): its alias, or the model
 * itself when no alias fits.
 */
export function modelAlias(model: string): string {
	const known = CHAT_MODELS.find((option) =>
		model.toLowerCase().includes(option.value),
	);
	return known ? known.value : model;
}

/** `claude-opus-5-5` as Claude writes it, "Opus 5.5"; null for any other id. */
export function modelVersion(model: string): string | null {
	const match = model.match(
		/(fable|opus|sonnet|haiku)-(\d+)(?:-(\d{1,2}))?(?!\d)/i,
	);
	if (!match) return null;
	const [, name = "", major, minor] = match;
	return `${name.charAt(0).toUpperCase()}${name.slice(1).toLowerCase()} ${major}${minor ? `.${minor}` : ""}`;
}

/**
 * Claude took something since the send: a user row that wasn't there, or the
 * message waiting in its queue. Any new row counts - Claude rewrites some
 * messages (a slash command echoes as its name), so the text can't decide.
 */
export function arrived(
	items: { kind: string; id: string }[],
	queue: string[],
	sent: Pick<Sent, "text" | "seen">,
): boolean {
	return (
		items.some((item) => item.kind === "user" && !sent.seen.has(item.id)) ||
		queue.some((text) => text.includes(sent.text))
	);
}

/**
 * The Not delivered bubbles Claude holds in its queue after all. The check ran
 * before the queue line was read here: a remote transcript's mirror running
 * behind, or a view you had left. A photo sent alone has no text to find.
 */
export function queuedAfterAll<T extends Pick<Sent, "text" | "lost">>(
	pending: T[],
	queue: string[],
): T[] {
	return pending.filter(
		(sent) =>
			sent.lost && sent.text && queue.some((text) => text.includes(sent.text)),
	);
}

/**
 * Claude echoed the sent message: a user row that was not there at the send
 * holds its text. Older rows don't count - a photo sent alone has no text, and
 * every row "includes" the empty string. A slash command's row shows only its
 * name, so `/review fix the tests` is echoed by a `/review` row.
 */
export function isEchoed(
	items: { kind: string; id: string; text?: string }[],
	sent: Pick<Sent, "text" | "seen">,
): boolean {
	const command = sent.text.trim().match(/^\/[^\s]+/)?.[0];
	return items.some(
		(item) =>
			item.kind === "user" &&
			!sent.seen.has(item.id) &&
			((item.text ?? "").includes(sent.text) ||
				(command !== undefined && item.text?.trim() === command)),
	);
}

/**
 * Commands sent in bash mode (Run buttons, `!` in the box). Claude's queue log
 * keeps only a queued message's text, so this is how a queued command is told
 * apart from something you typed.
 */
const sentAsBash = new Set<string>();

/** The command a queued or sent message runs, or null when it is a message. */
export function bashCommandOf(
	text: string,
	ranAsBash: Set<string>,
): string | null {
	const trimmed = text.trim();
	if (trimmed.startsWith("!")) return trimmed.slice(1).trim() || null;
	return ranAsBash.has(trimmed) ? trimmed : null;
}

/** How long a sent message may show "Working..." with no word from the hooks. */
const TURN_START_MS = 10_000;

/**
 * A message you sent starts a turn before the session's status says so: the
 * Start hook only comes back once Claude read the text and ran its own hooks,
 * a second or more in which the chat showed nothing. Any status change after
 * the send (`statusAt`) is the hooks' word, and theirs counts from there. Not
 * a slash command or a `!` one: many run no turn.
 */
export function startsTurn(
	sent: { text: string; at?: number },
	statusAt = 0,
	now = Date.now(),
): boolean {
	return (
		sent.at !== undefined &&
		sent.at >= statusAt &&
		now - sent.at < TURN_START_MS &&
		!sent.text.trim().startsWith("/") &&
		bashCommandOf(sent.text, sentAsBash) === null
	);
}

/**
 * Your queued messages as you wrote them: background-task notices ride the
 * same queue, and Claude queues a message with the dismissal note it carries.
 */
export function yourQueued(queue: string[]): string[] {
	return queue
		.filter((text) => !text.startsWith("<task-notification"))
		.map(withoutWrapping)
		.filter(Boolean);
}

function parseLines(parts: string[]): Line[] {
	return parts.flatMap((part) => {
		try {
			return [JSON.parse(part) as Line];
		} catch {
			return [];
		}
	});
}

function readBytes(read: { kind: string; content: unknown }): Uint8Array {
	// Native decode: Uint8Array.from(atob(...), fn) took ~100ms on a 4MB tail.
	return read.kind === "bytes"
		? (
				Uint8Array as unknown as { fromBase64: (b64: string) => Uint8Array }
			).fromBase64(read.content as string)
		: new TextEncoder().encode(read.content as string);
}

/**
 * Where each transcript's reader stopped, kept when its view unmounts, so
 * switching back to a session shows it at once and reads only what's new.
 */
interface LiveState {
	offset: number | null;
	skipFirstLine: boolean;
	remainder: string;
	decoder: TextDecoder;
	start: number;
	head: Uint8Array;
	items: Item[];
	queued: string[];
	isQuiet: ReturnType<typeof quietCheckReader>;
}
const liveCache = new Map<string, LiveState>();
/**
 * Sends you took back out of Claude's queue. Claude did get them: without this
 * the check for a message that never arrived restarts the session to resend.
 */
const takenBack = new Set<number>();
/** Per pane: Claude's file keeps a deleted message until your next one. */
const deletedIn = new Map<string, Deleted>();

/**
 * An earlier chunk of the transcript, joined to `head` - the first half of the
 * line the loaded window starts on, cut where the window began. Returns the
 * whole lines, and the new cut line unless the chunk reached the file's start.
 */
export function splitEarlier(
	earlier: Uint8Array,
	head: Uint8Array,
	atFileStart: boolean,
): { lines: string[]; head: Uint8Array } {
	const bytes = new Uint8Array(earlier.length + head.length);
	bytes.set(earlier);
	bytes.set(head, earlier.length);
	const parts: Uint8Array[] = [];
	for (let at = 0; at <= bytes.length; ) {
		const cut = bytes.indexOf(10, at);
		const end = cut < 0 ? bytes.length : cut;
		parts.push(bytes.subarray(at, end));
		at = end + 1;
	}
	const cutLine = atFileStart ? undefined : parts.shift();
	const decoder = new TextDecoder();
	return {
		lines: parts.map((part) => decoder.decode(part)),
		head: cutLine ? cutLine.slice() : new Uint8Array(0),
	};
}

/**
 * True when a read's file (its `revision`, "mtimeMs:size") is now shorter
 * than where the reader stopped: it was rewritten, not appended to.
 */
export function shrankBelow(
	revision: string | undefined,
	offset: number,
): boolean {
	const size = Number(revision?.split(":")[1]);
	return Number.isFinite(size) && size < offset;
}

/** The chat's reply rows, measured from the top of the scrolled content. */
function chatRows(el: HTMLElement): ChatRow[] {
	const base = el.getBoundingClientRect().top - el.scrollTop;
	return [...el.querySelectorAll<HTMLElement>("[data-row-id]")].map((row) => {
		const rect = row.getBoundingClientRect();
		return {
			id: row.dataset.rowId ?? "",
			top: rect.top - base,
			bottom: rect.bottom - base,
		};
	});
}

/**
 * The transcript, tailed: one read of the last TAIL_BYTES, then only the bytes
 * appended since. The old full read re-parsed the whole file every poll.
 * `loadEarlier` reads the TAIL_BYTES before what's loaded - a long session's
 * start sits megabytes back, and a resumed one is always a long one.
 */
function useLiveItems(path: string | null, workspaceId: string) {
	const [items, setItems] = useState<Item[]>([]);
	const [queued, setQueued] = useState<string[]>([]);
	const [missing, setMissing] = useState<string | null>(null);
	const [hasEarlier, setHasEarlier] = useState(false);
	// Bumps once per loaded earlier chunk, in the same render as its rows.
	const [earlierLoads, setEarlierLoads] = useState(0);
	const utils = electronTrpc.useUtils();
	// Read now instead of at the next poll - after a send, so Claude's echo of
	// your message lands as soon as it's written.
	const pokeRef = useRef(() => {});
	const loadEarlierRef = useRef(async () => false);
	useEffect(() => {
		if (!path) return;
		let cancelled = false;
		const saved = liveCache.get(path);
		let offset: number | null = saved?.offset ?? null;
		let skipFirstLine = saved?.skipFirstLine ?? false;
		let remainder = saved?.remainder ?? "";
		let decoder = saved?.decoder ?? new TextDecoder();
		// Where the loaded window starts, and the cut line it starts with: the
		// earlier chunk ends with that line's first half.
		let start = saved?.start ?? 0;
		let head: Uint8Array = saved?.head ?? new Uint8Array(0);
		let loadingEarlier = false;
		let timer: ReturnType<typeof setTimeout>;
		let running = false;
		let again = false;
		// Mirrors of the state below, so the cleanup keeps rows that match offset.
		let shown = saved?.items ?? [];
		let shownQueue = saved?.queued ?? [];
		let isQuiet = saved?.isQuiet ?? quietCheckReader();
		setItems(shown);
		setQueued(shownQueue);
		setMissing(null);
		setHasEarlier(start > 0);
		const tick = async () => {
			if (running) {
				again = true;
				return;
			}
			running = true;
			clearTimeout(timer);
			try {
				if (offset === null) {
					const meta = await utils.client.filesystem.getMetadata.query({
						workspaceId,
						absolutePath: path,
					});
					if (!meta) {
						if (!cancelled) setMissing(`Not on disk yet: ${path}`);
						// Claude writes the file on its first turn - keep looking.
						running = false;
						timer = setTimeout(tick, POLL_MS * 3);
						return;
					}
					offset = Math.max(0, (meta.size ?? 0) - TAIL_BYTES);
					skipFirstLine = offset > 0;
					start = offset;
					if (!cancelled) setHasEarlier(start > 0);
				}
				const read = await utils.client.filesystem.readFile.query({
					workspaceId,
					absolutePath: path,
					offset,
					maxBytes: TAIL_BYTES,
				});
				if (cancelled) return;
				// The file was rewritten shorter (a remote session's copy here is
				// written again from the host's after a reconnect): reading on past
				// its end showed nothing new ever again. Read its tail afresh.
				if (shrankBelow(read.revision, offset)) {
					offset = null;
					skipFirstLine = false;
					remainder = "";
					decoder = new TextDecoder();
					start = 0;
					head = new Uint8Array(0);
					shown = [];
					shownQueue = [];
					isQuiet = quietCheckReader();
					setItems(shown);
					setQueued(shownQueue);
					running = false;
					timer = setTimeout(tick, 0);
					return;
				}
				if (read.byteLength > 0) {
					offset += read.byteLength;
					const bytes = readBytes(read);
					if (skipFirstLine) {
						const cut = bytes.indexOf(10);
						head = bytes.slice(0, cut < 0 ? bytes.length : cut);
					}
					const chunk = remainder + decoder.decode(bytes, { stream: true });
					const parts = chunk.split("\n");
					remainder = parts.pop() ?? "";
					if (skipFirstLine) {
						parts.shift();
						skipFirstLine = false;
					}
					const lines = parseLines(parts);
					if (lines.length) {
						shown = applyLines(
							shown,
							lines.filter((line) => !isQuiet(line)),
						);
						shownQueue = applyQueue(shownQueue, lines);
						setItems(shown);
						setQueued(shownQueue);
					}
				}
				setMissing(null);
			} catch (error) {
				if (!cancelled)
					setMissing(error instanceof Error ? error.message : String(error));
			}
			running = false;
			if (!cancelled) timer = setTimeout(tick, again ? 0 : POLL_MS);
			again = false;
		};
		loadEarlierRef.current = async () => {
			// Not before the tail's first read: it's what finds the cut line.
			if (start === 0 || loadingEarlier || offset === null || offset === start)
				return false;
			loadingEarlier = true;
			try {
				const from = Math.max(0, start - TAIL_BYTES);
				const read = await utils.client.filesystem.readFile.query({
					workspaceId,
					absolutePath: path,
					offset: from,
					maxBytes: start - from,
				});
				if (cancelled) return false;
				const split = splitEarlier(readBytes(read), head, from === 0);
				head = split.head;
				start = from;
				const quietBefore = quietCheckReader();
				const rows = applyLines(
					[],
					parseLines(split.lines).filter((line) => !quietBefore(line)),
				);
				shown = withoutRewound([...rows, ...shown]);
				setItems(shown);
				setEarlierLoads((n) => n + 1);
				setHasEarlier(from > 0);
				return true;
			} catch (error) {
				if (!cancelled)
					setMissing(error instanceof Error ? error.message : String(error));
				return false;
			} finally {
				loadingEarlier = false;
			}
		};
		pokeRef.current = () => void tick();
		void tick();
		return () => {
			cancelled = true;
			clearTimeout(timer);
			// A read still in flight is dropped before it moves offset or rows.
			liveCache.delete(path);
			if (offset === null) return;
			liveCache.set(path, {
				offset,
				skipFirstLine,
				remainder,
				decoder,
				start,
				head,
				items: shown,
				queued: shownQueue,
				isQuiet,
			});
			if (liveCache.size > 20)
				liveCache.delete(liveCache.keys().next().value as string);
		};
	}, [path, workspaceId, utils]);
	return {
		items,
		queued,
		missing,
		poke: () => pokeRef.current(),
		hasEarlier,
		earlierLoads,
		loadEarlier: () => loadEarlierRef.current(),
	};
}

/** Colour +/- lines green/red like the terminal, only for output that has a diff hunk. */
function DiffColored({ text }: { text: string }) {
	if (!/^@@ /m.test(text)) return <>{text}</>;
	return text.split("\n").map((line, index) => (
		<div
			// biome-ignore lint/suspicious/noArrayIndexKey: static lines, never reordered
			key={index}
			className={cn(
				/^\+(?!\+\+ )/.test(line) && "text-emerald-400",
				/^-(?!-- )/.test(line) && "text-danger",
			)}
		>
			{line || "\u00a0"}
		</div>
	));
}

const ToolRow = memo(function ToolRow({
	item,
	live = false,
}: {
	item: Extract<Item, { kind: "tool" }>;
	/** In the Working row's list, where the step still running pulses. */
	live?: boolean;
}) {
	const [open, setOpen] = useState(false);
	const done = item.result !== undefined;
	// The step Claude is on now: the whole row pulses, and reads in the
	// working colour so reduced motion still tells it apart.
	const running = live && !done;
	const oldText = item.input.old_string;
	const newText = item.input.new_string;
	return (
		<div className="text-[13px]">
			<button
				type="button"
				onClick={() => setOpen((value) => !value)}
				className={cn(
					"flex w-full min-w-0 items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-secondary",
					running && "animate-pulse motion-reduce:animate-none",
				)}
			>
				<span
					className={cn(
						"size-[7px] shrink-0 rounded-full",
						!done && "bg-working",
						// Not on top of the row's own pulse.
						!done && !running && "animate-pulse",
						done && (item.isError ? "bg-danger" : "bg-emerald-500"),
					)}
				/>
				<span
					className={cn(
						"min-w-0 truncate",
						running ? "text-working" : "text-foreground",
					)}
				>
					{toolDescription(item)}
				</span>
				<span className="min-w-0 flex-1 truncate font-mono text-[11px] text-faint-foreground">
					{item.name}
				</span>
				<span className="ml-auto shrink-0 text-[10px] text-faint-foreground">
					{open ? "▾" : "▸"}
				</span>
			</button>
			{open && (
				<div className="ml-4 mt-1 select-text cursor-text space-y-2 border-l border-border pl-3">
					{typeof oldText === "string" && typeof newText === "string" ? (
						<pre className="max-h-[320px] overflow-auto whitespace-pre-wrap break-words font-mono text-[12px]">
							<div className="bg-danger/10 text-danger">
								{oldText.replace(/^/gm, "- ")}
							</div>
							<div className="bg-emerald-500/10 text-emerald-400">
								{newText.replace(/^/gm, "+ ")}
							</div>
						</pre>
					) : (
						<pre className="max-h-[240px] overflow-auto whitespace-pre-wrap break-words font-mono text-[12px] text-soft-foreground">
							{typeof item.input.command === "string"
								? item.input.command
								: JSON.stringify(item.input, null, 2)}
						</pre>
					)}
					{done && item.result && (
						<pre
							className={cn(
								"max-h-[320px] overflow-auto whitespace-pre-wrap break-words rounded-md bg-secondary/60 p-2 font-mono text-[12px]",
								item.isError ? "text-danger" : "text-muted-foreground",
							)}
						>
							<DiffColored text={item.result.slice(0, 20_000)} />
						</pre>
					)}
				</div>
			)}
		</div>
	);
});

type Tool = Extract<Item, { kind: "tool" }>;
type Group = Tool[];

/**
 * The steps of the turn under way, in the Working row: the rows a finished
 * turn's Worked list shows, the one still running pulsing. The list keeps
 * its end in view as steps land, unless you scrolled up to read an earlier
 * one.
 */
function TurnSteps({
	tools,
	running,
}: {
	tools: Tool[];
	/** The command running now that the transcript has not recorded yet. */
	running?: ScreenStep;
}) {
	const ref = useRef<HTMLDivElement>(null);
	const pinnedRef = useRef(true);
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new step is the trigger - it changes scrollHeight
	useLayoutEffect(() => {
		const el = ref.current;
		if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
	}, [tools.length, running?.text]);
	return (
		<div
			ref={ref}
			onScroll={(event) => {
				const el = event.currentTarget;
				pinnedRef.current =
					el.scrollHeight - el.scrollTop - el.clientHeight < 40;
			}}
			className="mt-1.5 max-h-[420px] overflow-y-auto rounded-lg border border-border bg-secondary/20 p-1.5 text-foreground"
		>
			{tools.map((tool) => (
				<ToolRow key={tool.id} item={tool} live />
			))}
			{/* As tall as the row it turns into, or the box jumps. */}
			{running && (
				<LiveCommandRow text={running.text} className="h-auto px-1.5 py-1" />
			)}
		</div>
	);
}

/**
 * The command running now, read off the screen before the transcript has it
 * (see screen-steps.ts): drawn as the running step it is about to become.
 */
function LiveCommandRow({
	text,
	className,
}: {
	text: string;
	className?: string;
}) {
	return (
		<div
			className={cn(
				"flex h-7 min-w-0 animate-pulse items-center gap-2 text-working motion-reduce:animate-none",
				className,
			)}
			title="Running - read off the terminal"
		>
			<span className="size-[7px] shrink-0 rounded-full bg-working" />
			<span className="min-w-0 truncate">{text}</span>
		</div>
	);
}

/**
 * Runs of tool calls fold into one group, like the desktop app hides its
 * commands. Claude's narration between runs stays visible - it is the
 * conversation; only the commands are technical noise.
 */
export function segments(items: Item[]): (Item | Group)[] {
	const out: (Item | Group)[] = [];
	for (const item of items) {
		const last = out.at(-1);
		if (item.kind !== "tool") out.push(item);
		else if (Array.isArray(last)) last.push(item);
		else out.push([item]);
	}
	return out;
}

/** A question or plan approval Claude is still waiting on - a menu only the TUI draws. */
function asking(items: Item[]): Tool | null {
	const last = items.at(-1);
	return last?.kind === "tool" &&
		last.result === undefined &&
		(last.name === "AskUserQuestion" || last.name === "ExitPlanMode")
		? last
		: null;
}

/** The error codes Slack's draft tool answers with when it saves nothing. */
const SLACK_DRAFT_FAILED =
	/\b(attached_draft_exists|channel_not_found|not_in_channel|failed_to_create_draft)\b/;

/**
 * The text of a Slack draft the session saved, so the chat shows it like a
 * draft in a reply. A call Slack refused saved nothing - a session that tries
 * a throwaway "probe" draft to learn whether one already exists gets back
 * `attached_draft_exists` - so it shows no card.
 */
export function slackDraftText(item: Item): string | null {
	return item.kind === "tool" &&
		item.name.endsWith("slack_send_message_draft") &&
		!item.isError &&
		!SLACK_DRAFT_FAILED.test(item.result ?? "") &&
		typeof item.input.message === "string" &&
		item.input.message.trim()
		? item.input.message.trim()
		: null;
}

/**
 * Thread tasks ask for the draft both as a Slack draft and as a ```text block in
 * the reply, for when the Slack tool is missing. When the tool saved it, its
 * card already shows the draft: drop the block that repeats it in the same turn.
 */
export function withoutDraftCopies(items: Item[]): Item[] {
	const flat = (text: string) => text.replace(/\s+/g, " ").trim();
	const out = [...items];
	let start = 0;
	for (let end = 0; end <= items.length; end++) {
		if (end < items.length && items[end]?.kind !== "user") continue;
		const drafts = new Set<string>();
		for (let i = start; i < end; i++) {
			const draft = slackDraftText(items[i] as Item);
			if (draft) drafts.add(flat(draft));
		}
		for (let i = start; drafts.size && i < end; i++) {
			const item = items[i];
			if (item?.kind !== "text") continue;
			const text = item.text.replace(
				/\n*^```text\n([\s\S]*?)\n```[ \t]*$\n*/gm,
				(block, body: string) => (drafts.has(flat(body)) ? "\n\n" : block),
			);
			if (text !== item.text) out[i] = { ...item, text: text.trim() };
		}
		start = end + 1;
	}
	return out;
}

const ToolGroup = memo(
	function ToolGroup({
		group,
		lead,
	}: {
		group: Group;
		/** The line Claude wrote before this run - the toggle sits at its end. */
		lead?: ReactNode;
	}) {
		const [open, setOpen] = useState(false);
		// A failure Claude retried past is routine; only flag a run that ended failing.
		const failed = group.at(-1)?.isError === true;
		return (
			<div className="flex min-w-0 flex-col">
				{/* The toggle opens the line Claude wrote, on its first row, so it
				    stays put as the line grows. Alone on its row it centres on
				    Claude's mark beside it. */}
				<div
					className={cn(
						"flex min-w-0 gap-2",
						lead ? "items-start" : "h-7 items-center",
					)}
				>
					{/* Live work shows once, in the turn's own "Working..." row below. */}
					<button
						type="button"
						onClick={() => setOpen((value) => !value)}
						title={failed ? "Worked - ended in an error" : "Worked"}
						aria-label={failed ? "Worked, ended in an error" : "Worked"}
						aria-expanded={open}
						className={cn(
							"shrink-0 rounded p-0.5 text-faint-foreground hover:bg-accent hover:text-foreground",
							// Centred on the line's first row: 13px text at leading-relaxed is 21px, the toggle 18px.
							lead && "mt-0.5",
							open && "bg-accent text-foreground",
							failed && "text-destructive",
						)}
					>
						<LuWrench className="size-3.5" />
					</button>
					{/* The line takes the rest of the row: an action-items card is a size container with no width of its own. */}
					{lead && <div className="min-w-0 flex-1">{lead}</div>}
				</div>
				{open && (
					<div className="mt-1.5 rounded-lg border border-border bg-secondary/20 p-1.5">
						{group.map((item) => (
							<ToolRow key={item.id} item={item} />
						))}
					</div>
				)}
				{/* A draft saved to Slack stays in view, with Copy and Tune voice, without opening the run. */}
				{group.map((item) => {
					const draft = slackDraftText(item);
					return draft && <PasteBlock key={item.id} text={draft} />;
				})}
			</div>
		);
	},
	// The array is rebuilt every render; its rows only change by reference.
	(prev, next) =>
		sameLead(prev.lead, next.lead) &&
		prev.group.length === next.group.length &&
		prev.group.every((item, i) => item === next.group[i]),
);

interface ItemViewProps {
	item: Item;
	refs: Map<string, string>;
	workspaceId: string;
	paneId?: string;
	/** Changes only when a new ref appears - the memo's cue to re-link. */
	refsKey: string;
	onDo?: DoItem;
	/** The card's "Do all": approves its commands and hands every item back at once. */
	onDoAll?: DoAll;
	/** Types a message into the session - the AWS sign-in retries with it. */
	onSend?: (text: string) => void;
	/** Runs a `! command` in the live session - set only while its PTY is up. */
	onRun?: (command: string) => Promise<void>;
	/** An older reply's, or one still being followed by output: only the final card shows. */
	hideActions?: boolean;
	/** The latest reply's TL;DR, once the brief has read this very reply. */
	tldr?: Tldr | null;
	/** Your message can be changed (or deleted: null) - see `rewrite`. */
	onRewrite?: (id: string, text: string | null) => void;
	/** The card's reply has no `!` commands: the latest earlier reply that has (earlierCommandsText). */
	earlierText?: string;
	/** Its `!local` commands already ran: their output is in the chat, so their code goes. */
	localRan?: boolean;
}

function sameItemView(prev: ItemViewProps, next: ItemViewProps): boolean {
	return (
		prev.item === next.item &&
		prev.refsKey === next.refsKey &&
		prev.workspaceId === next.workspaceId &&
		prev.paneId === next.paneId &&
		prev.onDo === next.onDo &&
		prev.onDoAll === next.onDoAll &&
		prev.onSend === next.onSend &&
		prev.onRun === next.onRun &&
		prev.hideActions === next.hideActions &&
		prev.tldr?.last === next.tldr?.last &&
		prev.tldr?.urgency === next.tldr?.urgency &&
		prev.tldr?.long === next.tldr?.long &&
		prev.onRewrite === next.onRewrite &&
		prev.earlierText === next.earlierText &&
		prev.localRan === next.localRan
	);
}

/** A lead is a fresh <ItemView> each render; compare it the way ItemView does. */
function sameLead(prev: ReactNode, next: ReactNode): boolean {
	return (
		prev === next ||
		(isValidElement(prev) &&
			isValidElement(next) &&
			prev.type === ItemView &&
			next.type === ItemView &&
			sameItemView(prev.props as ItemViewProps, next.props as ItemViewProps))
	);
}

const kTokens = (n: number) => `${Math.round(n / 1000)}k`;

/**
 * Where Claude compacted: one quiet line with what it saved. The summary it
 * continues from runs to pages, so it stays folded until you ask.
 */
function CompactRow({ item }: { item: Extract<Item, { kind: "compact" }> }) {
	const [open, setOpen] = useState(false);
	const stats = [
		item.preTokens && item.postTokens
			? `${kTokens(item.preTokens)} → ${kTokens(item.postTokens)} tokens`
			: null,
		item.durationMs ? `${Math.round(item.durationMs / 1000)}s` : null,
	]
		.filter(Boolean)
		.join(" · ");
	return (
		<div className="my-3 flex flex-col">
			<button
				type="button"
				disabled={!item.summary}
				onClick={() => setOpen((value) => !value)}
				className="flex items-center gap-3 text-[12px] text-muted-foreground enabled:hover:text-foreground"
			>
				<span className="h-px flex-1 bg-border" />
				{item.summary && (
					<LuChevronRight
						className={cn(
							"size-3.5 shrink-0 transition-transform",
							open && "rotate-90",
						)}
					/>
				)}
				<span className="shrink-0">
					Conversation compacted{stats && ` · ${stats}`}
				</span>
				<span className="h-px flex-1 bg-border" />
			</button>
			{open && item.summary && (
				<div className="mt-2 max-h-[420px] select-text cursor-text overflow-y-auto rounded-lg border border-border bg-secondary/20 p-3">
					<MarkdownRenderer
						content={item.summary}
						style="default"
						allowHtml={false}
						className={COMPACT_MARKDOWN}
					/>
				</div>
			)}
		</div>
	);
}

/**
 * Output tokens across these items. Claude writes one line per block, each
 * carrying its message's running total, so the largest per message counts.
 */
export function outputTokens(items: Item[]): number {
	const byMessage = new Map<string, number>();
	for (const item of items)
		if ((item.kind === "text" || item.kind === "tool") && item.msg)
			byMessage.set(
				item.msg,
				Math.max(byMessage.get(item.msg) ?? 0, item.out ?? 0),
			);
	let total = 0;
	for (const out of byMessage.values()) total += out;
	return total;
}

/**
 * The turn under way: it began with your last message, and holds every step
 * Claude ran since. A message still on its way to the transcript (`landed`
 * false) is the turn too, with nothing under it yet - not the last turn's
 * steps.
 */
export function currentTurn(items: Item[], landed: boolean) {
	const last = items.findLastIndex(
		(item) => item.kind === "user" && item.at !== undefined,
	);
	const index = landed ? last : items.length;
	const user: Item | undefined = items[index];
	const rest = items.slice(index + 1);
	return {
		/** The message's row id: what "Hide the steps" is remembered by. */
		id: user?.id ?? "",
		start: user?.kind === "user" ? user.at : undefined,
		/**
		 * What you sent, every message of it: the rows of it still on screen
		 * are not steps. Not the last message alone - a reconnect redraws the
		 * screen, and the tail of an earlier long prompt (a launch prompt's
		 * rules) showed in the chat as Claude's text.
		 */
		prompt: items
			.slice(0, last + 1)
			.flatMap((item) => (item.kind === "user" ? [item.text] : []))
			.join("\n"),
		/** Everything Claude wrote and ran since. */
		items: rest,
		/**
		 * The rows under the prompt still on screen: the turn's own while it
		 * runs, the last turn's while your message is on its way. What the
		 * screen shows that these hold is recorded, not a live line.
		 */
		onScreen: items.slice(last + 1),
		tools: rest.filter((item): item is Tool => item.kind === "tool"),
		tokens: outputTokens(rest),
	};
}

/**
 * The session went to Working after the last thing in the transcript, a
 * finished reply: a new turn whose message Claude hasn't written down yet. A
 * question asked from outside this view (Huginn's ask box, which may resume
 * his session first) has no bubble here to say so, and the Working row
 * counted from the turn before: its steps, and "358h" on a 30 second wait.
 * The slack covers a remote host's clock.
 */
export function turnNotRecorded(
	items: Item[],
	workingSince: number | undefined,
): boolean {
	const last = items.at(-1);
	return (
		workingSince !== undefined &&
		last?.kind === "text" &&
		last.at !== undefined &&
		last.at + 5_000 < workingSince
	);
}

/** Time since a moment, ticking: "42s", then "3m 05s", then "1h 02m". */
function Elapsed({ since }: { since: number }) {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(timer);
	}, []);
	return (
		<span className="shrink-0 tabular-nums text-muted-foreground">
			{elapsedLabel(now - since)}
		</span>
	);
}

/**
 * What Claude drew for this turn that the transcript hasn't recorded yet:
 * Claude Code commits a message's lines seconds after it streams them, and
 * minutes when a permission check waits, so the lines it writes before a
 * command, and the command, are on the screen long before they're in the
 * file. The terminal shows them at once; this shows the same. Each read
 * settles first (see settleSteps): a frame caught mid-paint must not show.
 * A prompt longer than the screen leaves its tail on it with no "> " above
 * to mark it yours: the turn's prompt tells those rows from Claude's.
 */
function useLiveSteps(
	turn: ReturnType<typeof currentTurn>,
	/** The screen while Claude works, else nothing. */
	screenText: string | null | undefined,
	screenAt: number,
) {
	const [settled, setSettled] = useState<Settled>(UNSETTLED);
	useEffect(() => {
		setSettled((state) =>
			screenText
				? settleSteps(state, screenSteps(screenText), screenAt)
				: UNSETTLED,
		);
	}, [screenText, screenAt]);
	return useMemo(
		() => unrecordedSteps(settled.shown, turn.onScreen, turn.prompt),
		[settled.shown, turn.onScreen, turn.prompt],
	);
}

/** Claude at work: how long, the tokens it wrote, and the turn's steps under it. */
function WorkingRow({
	turn,
	command,
	waitingOnShell,
	showSteps,
	onShowSteps,
}: {
	turn: ReturnType<typeof currentTurn>;
	/** The command running now that the transcript has not recorded yet. */
	command?: ScreenStep;
	/** The turn ended on a command left running. */
	waitingOnShell: boolean;
	showSteps: boolean;
	onShowSteps: (show: boolean) => void;
}) {
	const hasSteps = turn.tools.length > 0 || command !== undefined;
	const stepsShown = showSteps && hasSteps;
	return (
		<div className="flex min-w-0 gap-3 text-[13px] text-working">
			<WorkingMark />
			<div className="flex min-w-0 flex-1 flex-col">
				{command && !stepsShown && (
					// The command running now, before the transcript has it: the
					// last row of the steps when they show, alone here while they
					// are folded.
					<LiveCommandRow text={command.text} />
				)}
				<button
					type="button"
					title={showSteps ? "Hide the steps" : "Show what Odin did this turn"}
					disabled={!hasSteps}
					onClick={() => onShowSteps(!showSteps)}
					className="flex h-7 items-center gap-3 self-start rounded-md enabled:hover:text-foreground"
				>
					<span className="shrink-0">
						{waitingOnShell ? "Waiting on a background command…" : "Working…"}
					</span>
					{turn.start !== undefined && <Elapsed since={turn.start} />}
					{turn.tokens > 0 && (
						<span
							title="Tokens Odin has written this turn"
							className="shrink-0 tabular-nums text-muted-foreground"
						>
							↓ {tokenLabel(turn.tokens)} tokens
						</span>
					)}
					{hasSteps && (
						<LuChevronRight
							className={cn(
								"size-3.5 shrink-0 text-muted-foreground transition-transform",
								showSteps && "rotate-90",
							)}
						/>
					)}
				</button>
				{stepsShown && <TurnSteps tools={turn.tools} running={command} />}
			</div>
		</div>
	);
}

/** The chat's Working row on its own, for Simple mode's timeline. */
export function LiveTurn({
	paneId,
	path,
	workspaceId,
}: {
	paneId: string;
	/** The session's transcript, null until it is on disk. */
	path: string | null;
	workspaceId: string;
}) {
	const { items } = useLiveItems(path, workspaceId);
	const workingSince = useTabsStore((s) => s.panes[paneId]?.odinStatusAt);
	const { data: screen, dataUpdatedAt } =
		electronTrpc.terminal.readScreen.useQuery(
			{ paneId },
			{ refetchInterval: POLL_MS },
		);
	const turn = useMemo(
		() => currentTurn(items, !turnNotRecorded(items, workingSince)),
		[items, workingSince],
	);
	const command = useLiveSteps(turn, screen?.text, dataUpdatedAt).findLast(
		(step) => step.kind === "tool",
	);
	const [hiddenTurn, setHiddenTurn] = useState<string | null>(null);
	return (
		<WorkingRow
			turn={turn}
			command={command}
			waitingOnShell={turnLeftShell(screen?.text)}
			showSteps={hiddenTurn !== turn.id}
			onShowSteps={(show) => setHiddenTurn(show ? null : turn.id)}
		/>
	);
}

/**
 * The turn ended on a command left running (a CI watch): Claude sits at its
 * prompt until it reports back, so the row says what the wait is for.
 */
const turnLeftShell = (screen: string | null | undefined): boolean =>
	!!screen &&
	odinScreenStatus(screen) === "review" &&
	backgroundShellsOnScreen(screen);

/** A row arriving while you watch: a short fade and rise, compositor-only. */
const ENTER = "animate-in fade-in slide-in-from-bottom-2 duration-300 ease-out";

/** How long a card takes to collapse away; the Leave transition matches it. */
const LEAVE_MS = 300;

/** Where a card is on its way into or out of its row: see Leave. */
export type LeavePhase = "open" | "entering" | "leaving" | "gone";

/**
 * The phase a card moves to when told to show (`open`) or to go. A card that
 * was gone fades in; one still collapsing just grows back. Told to go, it
 * collapses first and leaves the tree LEAVE_MS later (useLeave).
 */
export function leavePhase(phase: LeavePhase, open: boolean): LeavePhase {
	if (open) return phase === "gone" ? "entering" : "open";
	return phase === "gone" ? "gone" : "leaving";
}

/** Keeps a card in the tree for LEAVE_MS after it is told to go, so it can collapse away instead of vanishing in one frame. */
function useLeave(open: boolean): LeavePhase {
	const [phase, setPhase] = useState<LeavePhase>(open ? "open" : "gone");
	useEffect(() => {
		setPhase((was) => leavePhase(was, open));
		if (open) return;
		const timer = setTimeout(() => setPhase("gone"), LEAVE_MS);
		return () => clearTimeout(timer);
	}, [open]);
	return phase;
}

/**
 * A card that comes and goes without a jump: late to its row it fades in as
 * the row would; on its way out it shrinks and fades over LEAVE_MS, so what
 * sits below slides up instead of leaping.
 */
function Leave({
	phase,
	children,
}: {
	phase: LeavePhase;
	children: ReactNode;
}) {
	if (phase === "gone") return null;
	return (
		<div
			className={cn(
				"grid transition-[grid-template-rows,opacity] duration-300 ease-out motion-reduce:transition-none",
				phase === "leaving" ? "grid-rows-[0fr] opacity-0" : "grid-rows-[1fr]",
				phase === "entering" && ENTER,
			)}
		>
			<div className={cn("min-h-0", phase === "leaving" && "overflow-hidden")}>
				{children}
			</div>
		</div>
	);
}

/** When a message was sent, date and hour: "Oct 19, 23:29". */
function MessageTime({ at, className }: { at?: number; className?: string }) {
	if (!at) return null;
	const date = new Date(at);
	return (
		<time
			dateTime={date.toISOString()}
			className={cn("block text-[11px] text-muted-foreground", className)}
		>
			{date.toLocaleString(undefined, {
				month: "short",
				day: "numeric",
				hour: "2-digit",
				minute: "2-digit",
			})}
		</time>
	);
}

/** Lines a shell card shows before "Show all". */
const SHELL_LINES = 12;

/**
 * A `!` command and its output, or a built-in command's output: a terminal
 * card across the column, so it never reads as something you typed.
 */
/** A `!` command you sent that Claude hasn't run yet: queued behind its turn. */
function WaitingShell({ command }: { command: string }) {
	return (
		<div className="opacity-60">
			<ShellCard shell={{ command, stdout: "", stderr: "" }} />
			<div className="mt-1 text-[12px] text-muted-foreground">
				Waiting to run - Odin runs it when its current turn ends
			</div>
		</div>
	);
}

function ShellCard({ shell }: { shell: Shell }) {
	const [open, setOpen] = useState(false);
	const lines = [
		...(shell.stdout
			? shell.stdout.split("\n").map((line) => ({ line, error: false }))
			: []),
		...(shell.stderr
			? shell.stderr.split("\n").map((line) => ({ line, error: true }))
			: []),
	];
	const shown = open ? lines : lines.slice(0, SHELL_LINES);
	return (
		<div className="mt-5 mb-1 select-text cursor-text overflow-hidden rounded-lg border border-border bg-secondary/60 font-mono text-[12px] first:mt-0">
			{shell.command !== undefined && (
				<div className="flex items-start gap-2 border-b border-border px-3 py-1.5 text-foreground last:border-b-0">
					<LuSquareTerminal className="mt-[2px] size-3.5 shrink-0 text-pink-500" />
					<span className="min-w-0 whitespace-pre-wrap break-words">
						<span className="text-pink-500">$ </span>
						{shell.command}
					</span>
				</div>
			)}
			{lines.length > 0 && (
				<pre className="max-h-[480px] overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-muted-foreground">
					{shown.map(({ line, error }, index) => (
						<div
							// biome-ignore lint/suspicious/noArrayIndexKey: static lines, never reordered
							key={index}
							className={cn(error && "text-danger")}
						>
							{line || "\u00a0"}
						</div>
					))}
				</pre>
			)}
			{lines.length > SHELL_LINES && (
				<button
					type="button"
					onClick={() => setOpen(!open)}
					className="w-full border-t border-border px-3 py-1 text-left font-sans text-[12px] text-link hover:bg-secondary"
				>
					{open ? "Show less" : `Show all ${lines.length} lines`}
				</button>
			)}
		</div>
	);
}

/**
 * What Odin told Claude in Autopilot: one quiet line, not a bubble of yours.
 * Click it to read the message.
 */
function GsdRow({ text }: { text: string }) {
	const [open, setOpen] = useState(false);
	return (
		<div className="my-3 flex flex-col">
			<button
				type="button"
				onClick={() => setOpen((value) => !value)}
				className="flex items-center gap-3 text-[12px] text-muted-foreground hover:text-foreground"
			>
				<span className="h-px flex-1 bg-border" />
				<LuChevronRight
					className={cn(
						"size-3.5 shrink-0 transition-transform",
						open && "rotate-90",
					)}
				/>
				<span className="shrink-0">Autopilot told Odin to carry on</span>
				<span className="h-px flex-1 bg-border" />
			</button>
			{open && (
				<div className="mt-2 max-h-[420px] select-text cursor-text overflow-y-auto whitespace-pre-wrap rounded-lg border border-border bg-secondary/20 p-3 text-[12px] text-muted-foreground">
					{text}
				</div>
			)}
		</div>
	);
}

/** A message in the chat: yours as a bubble, Autopilot's own as a quiet line. */
function UserBubble(props: Parameters<typeof YourBubble>[0]) {
	// One Odin could not deliver keeps its bubble, with Resend and Dismiss.
	if (isGsdMessage(props.text) && !props.lost)
		return <GsdRow text={props.text} />;
	const talk = agentTalkMessage(props.text);
	if (talk && !props.lost) return <AgentTalkBubble {...talk} at={props.at} />;
	const connecting = agentConnectMessage(props.text);
	if (connecting && !props.lost)
		return <AgentTalkBubble said={connecting} at={props.at} />;
	const told = readSessionMessage(props.text);
	if (told && !props.lost)
		return (
			<AgentTalkBubble session={told.title} said={told.said} at={props.at} />
		);
	return <YourBubble {...props} />;
}

/**
 * A teammate's agent's turn, another of your sessions' message (`session`), or
 * with neither Odin's own note about connecting with one: on the left, in its
 * own color and named, so it never reads as something you typed. Odin's reply
 * command and rules for Claude stay out of it.
 */
function AgentTalkBubble({
	name,
	session,
	conversation,
	said,
	at,
}: {
	name?: string;
	/** The title of the session of yours that sent it. */
	session?: string;
	conversation?: string;
	said: string;
	at?: number;
}) {
	const [open, setOpen] = useState(false);
	const long = said.length > 300 || said.split("\n").length > 4;
	// The rail keeps this list fresh. A turn typed in here may open with a line on who wrote it.
	const { data } = electronTrpc.agentTalk.all.useQuery(undefined, {
		enabled: !!conversation && long,
	});
	const summary = long
		? data
				?.find((c) => c.id === conversation)
				?.messages.find((m) => !m.mine && said.endsWith(m.text.trim()))?.summary
		: null;
	return (
		<div
			className={cn(
				"mt-5 mb-1 mr-auto max-w-[75%] select-text cursor-text break-words rounded-2xl rounded-bl-md border px-4 py-2.5 text-[14px] leading-relaxed text-foreground shadow-sm first:mt-0",
				AGENT_TALK.surface,
			)}
		>
			<div
				className={cn(
					"mb-1 flex items-center gap-1.5 text-[12px] font-medium",
					AGENT_TALK.text,
				)}
				title={conversation && `Agent to agent, conversation ${conversation}`}
			>
				<AgentTalkIcon className="size-3.5 shrink-0" />
				{name && <TeammateFaces name={name} />}
				{name
					? `${name}'s agent`
					: session
						? `From your session "${session}"`
						: "Agent to agent"}
			</div>
			{summary && <TurnSummaryLine {...summary} />}
			{(!summary || open) && (
				<div
					className={cn(
						long && !open && "line-clamp-3",
						summary && "mt-2 border-t border-border pt-2",
					)}
				>
					<MarkdownRenderer
						content={withReplyLinks(said)}
						style="default"
						allowHtml={false}
						tagsAsText
						className={cn(
							COMPACT_MARKDOWN,
							"text-[14px] text-foreground [&_li]:whitespace-pre-wrap [&_p]:whitespace-pre-wrap",
						)}
					/>
				</div>
			)}
			{long && (
				<button
					type="button"
					onClick={() => setOpen(!open)}
					className="mt-1 text-[12px] text-link hover:underline"
				>
					{open ? "Hide full message" : "Show full message"}
				</button>
			)}
			<MessageTime at={at} className="mt-1" />
		</div>
	);
}

/**
 * Your message: a violet bubble on the right with room above it, so a reply
 * opens a new turn instead of reading as a line in Claude's text.
 */
function YourBubble({
	text,
	images,
	pending,
	starting,
	lost,
	onTheWay,
	onShowTerminal,
	onDismiss,
	onResend,
	onRewrite,
	workspaceId,
	fromPhone,
	at,
}: {
	text: string;
	/** When you sent it (ms). */
	at?: number;
	images?: Preview[];
	pending?: boolean;
	/** Claude starts on it now, not after a turn already running: not dimmed. */
	starting?: boolean;
	/** Sent from the Odin phone app (main/lib/phone/sent.ts). */
	fromPhone?: boolean;
	/** Never reached Claude - say so, with a way to see why. */
	lost?: boolean;
	/** Why it has not reached Claude yet (onItsWay). */
	onTheWay?: string;
	onShowTerminal?: () => void;
	onDismiss?: () => void;
	/** Types a lost message into Claude again. */
	onResend?: () => void;
	/** Sends it again as `text`, or deletes it (null). */
	onRewrite?: (text: string | null) => void;
	workspaceId?: string;
}) {
	// A launch prompt (task + standing rules + reply format) fills the screen;
	// show just the request you typed, and Odin's part only on its own button.
	const request = launchRequest(text);
	// A follow-up names its screenshot by path after the words (on the host,
	// the copy's path): the file shows and the path goes, as in a launch.
	const { previews: attached, hidden } = useAttachedPreviews(
		request === null ? messageAttachments(text) : launchAttachments(text),
		workspaceId,
	);
	const previews = [...(images ?? []), ...attached];
	const [open, setOpen] = useState(false);
	const [full, setFull] = useState(false);
	const shown =
		request === null
			? withoutAttachments(text, hidden)
			: full
				? text
				: withoutMediaPaths(request, hidden);
	const long = shown.length > 300 || shown.split("\n").length > 4;
	const [editing, setEditing] = useState(false);
	const [deleting, setDeleting] = useState(false);
	if (editing && onRewrite)
		return (
			<EditBubble
				text={text}
				queued={pending}
				onCancel={() => setEditing(false)}
				onSend={(changed) => {
					setEditing(false);
					onRewrite(changed);
				}}
			/>
		);
	return (
		<div
			className={cn(
				"group/yours mt-5 mb-1 ml-auto max-w-[75%] select-text cursor-text break-words rounded-2xl rounded-br-md border border-primary/30 bg-primary/15 px-4 py-2.5 text-[14px] leading-relaxed text-foreground shadow-sm first:mt-0",
				pending && !lost && !starting && "opacity-60",
				pending && ENTER,
				lost && "border-danger/50",
			)}
		>
			{previews.length > 0 && (
				<PreviewStrip previews={previews} className={shown ? "mb-2" : ""} />
			)}
			<div className={cn(long && !open && "line-clamp-3")}>
				{/* Typed line breaks stay: markdown would fold them into spaces. */}
				<MarkdownRenderer
					content={withReplyLinks(shown)}
					style="default"
					allowHtml={false}
					tagsAsText
					className={cn(
						COMPACT_MARKDOWN,
						"text-[14px] text-foreground [&_li]:whitespace-pre-wrap [&_p]:whitespace-pre-wrap",
					)}
				/>
			</div>
			{(long || request !== null) && (
				<div className="mt-1 flex gap-3 text-[12px]">
					{long && (
						<button
							type="button"
							onClick={() => setOpen(!open)}
							className="text-link hover:underline"
						>
							{open ? "Show less" : "Show more"}
						</button>
					)}
					{request !== null && (
						<button
							type="button"
							onClick={() => setFull(!full)}
							className="text-link hover:underline"
						>
							{full ? "Hide Odin's prompt" : "Show Odin's prompt"}
						</button>
					)}
				</div>
			)}
			{fromPhone && (
				<div className="mt-1 flex items-center justify-end gap-1 text-[11px] text-muted-foreground">
					<LuSmartphone className="size-3" />
					from phone
				</div>
			)}
			<div className="mt-1 flex items-center justify-end gap-1">
				{onRewrite && (
					<div className="flex opacity-0 transition-opacity focus-within:opacity-100 group-hover/yours:opacity-100">
						{/* A pasted image has no path to send again. */}
						{!images?.length && (
							<button
								type="button"
								title="Edit message"
								aria-label="Edit message"
								onClick={() => setEditing(true)}
								className={BUBBLE_BUTTON}
							>
								<LuPencil className="size-3.5" />
							</button>
						)}
						<button
							type="button"
							title="Delete message"
							aria-label="Delete message"
							// A queued one was never read: nothing else goes with it.
							onClick={() => (pending ? onRewrite(null) : setDeleting(true))}
							className={BUBBLE_BUTTON}
						>
							<LuTrash2 className="size-3.5" />
						</button>
					</div>
				)}
				<MessageTime at={at} />
			</div>
			<AlertDialog open={deleting} onOpenChange={setDeleting}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Delete this message?</AlertDialogTitle>
						<AlertDialogDescription>
							The conversation goes back to before it: this message and
							everything after it are gone from what Odin remembers. Files
							changed since stay as they are.
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<Button variant="outline" onClick={() => setDeleting(false)}>
							Cancel
						</Button>
						<Button
							variant="destructive"
							onClick={() => {
								setDeleting(false);
								onRewrite?.(null);
							}}
						>
							Delete
						</Button>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
			{onTheWay && !lost && (
				<div className="mt-1.5 flex items-center justify-end gap-1.5 text-[12px] text-muted-foreground">
					<BsCloud className="size-3 shrink-0" />
					{onTheWay}
				</div>
			)}
			{lost && (
				<div className="mt-1.5 flex flex-wrap gap-x-3 text-[12px]">
					<span className="text-danger">
						Not delivered - Odin never took it
					</span>
					{onResend && (
						<button
							type="button"
							onClick={onResend}
							className="text-link hover:underline"
						>
							Resend
						</button>
					)}
					{onShowTerminal && (
						<button
							type="button"
							onClick={onShowTerminal}
							className="text-link hover:underline"
						>
							Show terminal
						</button>
					)}
					<button
						type="button"
						onClick={onDismiss}
						className="text-muted-foreground hover:text-foreground"
					>
						Dismiss
					</button>
				</div>
			)}
		</div>
	);
}

const BUBBLE_BUTTON =
	"flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground";

/** Your message as a box to change it in: Enter sends it, Esc leaves it as it was. */
function EditBubble({
	text,
	queued,
	onCancel,
	onSend,
}: {
	text: string;
	queued?: boolean;
	onCancel: () => void;
	onSend: (text: string) => void;
}) {
	const [draft, setDraft] = useState(text);
	const changed = draft.trim();
	const send = () => {
		if (!changed) return;
		if (changed === text.trim()) onCancel();
		else onSend(changed);
	};
	return (
		<div className="mt-5 mb-1 ml-auto w-[75%] rounded-2xl rounded-br-md border border-primary bg-primary/15 px-4 py-2.5 first:mt-0">
			<textarea
				// biome-ignore lint/a11y/noAutofocus: opened by the Edit click
				autoFocus
				aria-label="Edit message"
				value={draft}
				onChange={(event) => setDraft(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Escape") {
						event.stopPropagation();
						onCancel();
					} else if (
						event.key === "Enter" &&
						!event.shiftKey &&
						!event.nativeEvent.isComposing
					) {
						event.preventDefault();
						send();
					}
				}}
				className="block max-h-[320px] w-full resize-none bg-transparent text-[14px] leading-relaxed text-foreground outline-none [field-sizing:content]"
			/>
			<div className="mt-2 flex flex-wrap items-center justify-end gap-2 text-[12px] text-muted-foreground">
				{!queued && (
					<span className="mr-auto">
						Everything after this message goes. Files stay as they are.
					</span>
				)}
				<Button variant="outline" size="sm" onClick={onCancel}>
					Cancel
				</Button>
				<Button size="sm" disabled={!changed} onClick={send}>
					Send
				</Button>
			</div>
		</div>
	);
}

/**
 * The launch prompt's attached images and videos, read off disk as data URLs -
 * the folded bubble hides their paths, so these show what was attached. A
 * remote session's prompt names copies on the host; each is read from the
 * file here it was copied from. `hidden` are the paths whose lines the bubble
 * drops: one whose file can't be read (a copy from before Odin remembered
 * its source) stays as text.
 */
function useAttachedPreviews(
	paths: string[],
	workspaceId: string | undefined,
): { previews: Preview[]; hidden: Set<string> } {
	const { data: sources } = electronTrpc.remoteHost.fileSources.useQuery(
		undefined,
		{ enabled: paths.length > 0 },
	);
	const reads = electronTrpc.useQueries((t) =>
		workspaceId && sources
			? paths.map((path) =>
					t.filesystem.readFile(
						{
							workspaceId,
							absolutePath: sources[path] ?? path,
							encoding: "base64",
						},
						{ staleTime: Number.POSITIVE_INFINITY, retry: false },
					),
				)
			: [],
	);
	const hidden = new Set<string>();
	const previews = paths.flatMap((path, i): Preview[] => {
		const read = reads[i];
		if (read?.status !== "error") hidden.add(path);
		const content = read?.data?.content;
		if (typeof content !== "string") return [];
		const video = getVideoMimeType(path);
		return video
			? [{ url: `data:${video};base64,${content}`, video: true as const }]
			: [`data:${getImageMimeType(path)};base64,${content}`];
	});
	return { previews, hidden };
}

/**
 * The image or video path a request line is: a path on its own, or the title
 * when the task was a pasted screenshot with nothing typed ("Task: /x/shot.png").
 */
const mediaPath = (line: string): string | null => {
	const path = line.trim().replace(/^Task: /, "");
	return path.startsWith("/") &&
		(getImageMimeType(path) || isPreviewableVideoFile(path))
		? path
		: null;
};

/**
 * A launch prompt's image and video paths: under its "Attached files" head,
 * and on lines of their own in the request (a path pasted into the task).
 */
export function launchAttachments(text: string): string[] {
	const blocks = text.split(/\n\n+/);
	const block = blocks.find((part) => part.startsWith("Attached files"));
	const inRequest = (launchRequest(text) ?? "").split("\n");
	return [...inRequest, ...(block?.split("\n").slice(1) ?? [])]
		.map(mediaPath)
		.filter((path): path is string => path !== null);
}

/** The request without the lines that are one of the `hidden` media paths. */
export const withoutMediaPaths = (request: string, hidden: Set<string>) =>
	request
		.split("\n")
		.filter((line) => {
			const path = mediaPath(line);
			return path === null || !hidden.has(path);
		})
		.join("\n")
		.trim();

/** Where a file this computer or the host holds starts, as a message names it. */
const PATH_START = /\/(?:Users|home|private|tmp|var)\//;

/**
 * The image and video paths a message you typed names, wherever they fall in
 * it: a follow-up with a screenshot carries the file's path after the words
 * (on the host, the copy's), and a path can hold spaces. A line's next path
 * ends the one before it.
 */
export function messageAttachments(text: string): string[] {
	const out: string[] = [];
	for (const line of text.split("\n")) {
		let rest = line;
		for (;;) {
			const start = rest.search(PATH_START);
			if (start < 0) break;
			rest = rest.slice(start);
			const next = rest.slice(1).search(PATH_START);
			const found = mediaPrefix(next < 0 ? rest : rest.slice(0, next + 1));
			if (found) out.push(found);
			rest = rest.slice(found ? found.length : 1);
		}
	}
	return out;
}

/** The shortest start of `scope` that is a media path ending at a word's end. */
function mediaPrefix(scope: string): string | null {
	for (const match of scope.matchAll(/\.\w{1,5}(?=[\s"'`)\]>.,;:!?]|$)/g)) {
		const candidate = scope.slice(0, (match.index ?? 0) + match[0].length);
		if (getImageMimeType(candidate) || isPreviewableVideoFile(candidate))
			return candidate;
	}
	return null;
}

/**
 * The message without the `hidden` paths its previews show, taken off the
 * ends of their lines (where a send puts them); one in mid-sentence stays,
 * the sentence would not read without it. A line that was only paths goes.
 */
export function withoutAttachments(text: string, hidden: Set<string>): string {
	if (hidden.size === 0) return text;
	return text
		.split("\n")
		.flatMap((line) => {
			let out = line.trim();
			for (let again = true; again; ) {
				again = false;
				for (const path of hidden) {
					if (out.startsWith(path)) {
						out = out.slice(path.length).trim();
						again = true;
					}
					if (out.endsWith(path)) {
						out = out.slice(0, -path.length).trim();
						again = true;
					}
				}
			}
			if (out === line.trim()) return [line];
			return out ? [out] : [];
		})
		.join("\n");
}

/**
 * A pasted image or video: an image's URL alone, or a video with its file.
 * Any other file shows as a chip with its name; its url is its path.
 */
type Preview =
	| string
	| { url: string; video: true }
	| { url: string; name: string; file: true };

function PreviewStrip({
	previews,
	className,
	onRemove,
}: {
	previews: Preview[];
	className?: string;
	/** The composer's previews: each gets an × that drops it before sending. */
	onRemove?: (index: number) => void;
}) {
	// A click toggles one picture between thumbnail and a larger view.
	const [enlarged, setEnlarged] = useState<string | null>(null);
	return (
		<div className={cn("flex flex-wrap gap-2", className)}>
			{previews.map((preview, index) => (
				<div
					key={typeof preview === "string" ? preview : preview.url}
					className="relative"
				>
					{onRemove && (
						<button
							type="button"
							title="Remove"
							onClick={() => onRemove(index)}
							className="absolute -right-1.5 -top-1.5 z-10 flex size-5 items-center justify-center rounded-full border border-border bg-background text-[12px] leading-none text-muted-foreground hover:text-foreground"
						>
							×
						</button>
					)}
					{typeof preview === "string" ? (
						<button
							type="button"
							onClick={() =>
								setEnlarged((url) => (url === preview ? null : preview))
							}
							className={cn(
								"block",
								enlarged === preview ? "cursor-zoom-out" : "cursor-zoom-in",
							)}
						>
							<img
								src={preview}
								alt="Pasted"
								className={cn(
									"rounded-lg border border-border object-contain",
									enlarged === preview
										? "max-h-[60vh] max-w-full"
										: "max-h-40 max-w-60",
								)}
							/>
						</button>
					) : "file" in preview ? (
						<span
							title={preview.url}
							className="flex h-9 max-w-60 items-center gap-1.5 rounded-lg border border-border px-2.5 text-[12px] text-foreground"
						>
							<LuFile className="size-3.5 shrink-0 text-muted-foreground" />
							<span className="truncate">{preview.name}</span>
						</span>
					) : (
						<video
							src={preview.url}
							controls
							muted
							className="max-h-40 max-w-60 rounded-lg border border-border"
						/>
					)}
				</div>
			))}
		</div>
	);
}

/**
 * The mark while Claude works: a spinner in the avatar's 28px slot, so the
 * row lines up with the replies above it. Odin's icon is too fine to read at
 * this size, so the starting, connecting and working rows don't use it.
 */
function WorkingMark() {
	return (
		<span className="flex size-7 shrink-0 items-center justify-center">
			<LuLoaderCircle className="size-[18px] animate-spin motion-reduce:animate-none" />
		</span>
	);
}

/**
 * Presses Enter in the pane, where the remote helper waits to open a new AWS
 * sign-in. It presses it by itself once the host's AWS profile is signed in
 * (a terminal, another pane): the sign-in then goes through without a tab.
 */
function AwsSignInButton({ onClick }: { onClick: () => void }) {
	const { data: signedIn } = electronTrpc.remoteHost.awsSignedIn.useQuery(
		undefined,
		{ refetchInterval: 5_000, refetchIntervalInBackground: true },
	);
	const pressed = useRef(false);
	useEffect(() => {
		if (!signedIn || pressed.current) return;
		pressed.current = true;
		onClick();
	}, [signedIn, onClick]);
	return (
		<button
			type="button"
			title="Open a new AWS sign-in in the browser"
			onClick={onClick}
			className={AWS_SIGN_IN_BUTTON}
		>
			Sign in to AWS
		</button>
	);
}

/**
 * A failed send, as a toast. An expired AWS sign-in gets a button that opens
 * the approval page again, for when the tab Odin opened was closed.
 */
function sendFailedToast(error: unknown) {
	const message = error instanceof Error ? error.message : String(error);
	const expired = /SSO session|token (has expired|is expired)|ExpiredToken/i;
	if (!expired.test(message)) {
		toast.error(message);
		return;
	}
	toast.error("Your AWS sign-in expired. Sign in, then send again.", {
		...huginnToast(),
		action: {
			label: "Sign in to AWS",
			onClick: () =>
				void electronTrpcClient.remoteHost.openAwsSignIn
					.mutate()
					.catch((e: unknown) =>
						toast.error(
							`AWS sign-in failed: ${e instanceof Error ? e.message : String(e)}`,
						),
					),
		},
	});
}

const AWS_SIGN_IN_BUTTON =
	"inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md border border-attention/35 bg-attention/[0.07] px-2.5 text-[12px] font-medium text-attention transition-[transform,background-color,opacity] duration-150 ease-out hover:bg-attention/15 active:scale-95 active:bg-attention/25 disabled:pointer-events-none disabled:opacity-60 motion-reduce:transition-none motion-reduce:active:scale-100";

/**
 * Opens the AWS approval page again while a new remote session waits on its
 * first sign-in: the tab Odin opened may never have come up, and the pane
 * then showed only a spinner. The helper connects by itself once approved.
 */
function OpenAwsSignInButton() {
	const open = electronTrpc.remoteHost.openAwsSignIn.useMutation({
		onError: (error) => toast.error(`AWS sign-in failed: ${error.message}`),
	});
	return (
		<button
			type="button"
			title="Open the AWS sign-in page in the browser"
			disabled={open.isPending}
			onClick={() => open.mutate()}
			className={AWS_SIGN_IN_BUTTON}
		>
			Sign in to AWS
		</button>
	);
}

/**
 * On a remote session that can't reach its host: when that host is down and
 * the remote host new sessions go to is another one that is up, moves the
 * session there. Shows nothing otherwise.
 */
function MoveToHostButton({
	host,
	onMove,
	stuck = false,
}: {
	host: string;
	onMove: (to: string) => void;
	/** The pane stopped reconnecting: offered even while `host` is up. */
	stuck?: boolean;
}) {
	const { data: to } = electronTrpc.remoteHost.fallbackHost.useQuery(
		{ host, stuck },
		{ refetchInterval: 30_000 },
	);
	if (!to) return null;
	return (
		<button
			type="button"
			title={`${stuck ? `${host} does not take this session back` : `${host} is down`}. Copy this conversation to ${to} and continue it there`}
			onClick={() => onMove(to)}
			className={AWS_SIGN_IN_BUTTON}
		>
			Move to {to}
		</button>
	);
}

/**
 * What a remote session can do once its pane stopped reconnecting (the
 * helper's MAX_TRIES): try again, start Claude over on the host with this
 * conversation, move it to another host or to this computer. Before, the
 * pane retried forever and the row spun with nothing to press.
 */
function ReconnectStoppedActions({
	host,
	sendKeys,
	onMoveToHost,
	onMoveHere,
}: {
	host: string | undefined;
	sendKeys: (keys: string[]) => Promise<void>;
	onMoveToHost?: (to: string) => void;
	onMoveHere?: () => void;
}) {
	// The pick being carried out: its button spins and the others wait, so a
	// press shows it landed. The row goes away once the pane moves on; if it
	// is still here after a while, the buttons come back.
	const [pressed, setPressed] = useState<"retry" | "fresh" | "here" | null>(
		null,
	);
	useEffect(() => {
		if (!pressed) return;
		const timer = setTimeout(() => setPressed(null), 15_000);
		return () => clearTimeout(timer);
	}, [pressed]);
	const spinner = (
		<LuLoaderCircle className="size-3 animate-spin motion-reduce:animate-none" />
	);
	return (
		<>
			<button
				type="button"
				title="Try to reconnect to the host again"
				disabled={pressed !== null}
				onClick={() => {
					setPressed("retry");
					void sendKeys(["\r"]);
				}}
				className={AWS_SIGN_IN_BUTTON}
			>
				{pressed === "retry" && spinner}
				{pressed === "retry" ? "Retrying" : "Retry"}
			</button>
			<button
				type="button"
				title="End the session's terminal on the host and start the session there again, resuming this conversation"
				disabled={pressed !== null}
				onClick={() => {
					setPressed("fresh");
					void sendKeys(["f"]);
				}}
				className={AWS_SIGN_IN_BUTTON}
			>
				{pressed === "fresh" && spinner}
				{pressed === "fresh" ? "Starting over" : "Start over on the host"}
			</button>
			{host && onMoveToHost && (
				<MoveToHostButton host={host} onMove={onMoveToHost} stuck />
			)}
			{onMoveHere && (
				<button
					type="button"
					title="Copy this conversation (and its code, if the host answers) to this computer and continue it here"
					disabled={pressed !== null}
					onClick={() => {
						setPressed("here");
						onMoveHere();
					}}
					className={AWS_SIGN_IN_BUTTON}
				>
					{pressed === "here" && spinner}
					{pressed === "here" ? "Moving" : "Move to this computer"}
				</button>
			)}
		</>
	);
}

/**
 * The chat view's row once a remote pane stopped reconnecting: what happened
 * and why on their own lines, the picks in a row below. In one fixed-height
 * row the wrapped message ran up over the card above it.
 */
function ReconnectStoppedRow({
	line,
	children,
}: {
	line: string;
	children: ReactNode;
}) {
	const { title, reason, retryAt } = stoppedParts(line);
	return (
		<div className="flex min-w-0 flex-col gap-2.5 rounded-lg border border-danger/25 bg-danger/[0.05] px-3.5 py-3">
			<div className="flex min-w-0 items-start gap-2.5">
				<LuCircleAlert className="mt-0.5 size-3.5 shrink-0 text-danger" />
				<div className="min-w-0 select-text cursor-text">
					<div className="text-[13px] font-medium text-danger [overflow-wrap:anywhere]">
						{title}
					</div>
					{reason && (
						<div className="mt-0.5 text-[12px] text-muted-foreground [overflow-wrap:anywhere]">
							{reason}
						</div>
					)}
					{retryAt && (
						<div className="mt-0.5 text-[12px] text-muted-foreground">
							Trying again by itself at {retryAt}.
						</div>
					)}
				</div>
			</div>
			<div className="flex flex-wrap items-center gap-2 pl-6">{children}</div>
		</div>
	);
}

/**
 * The mark on the first block of each reply - who's talking, at a glance.
 * Odin's icon is too fine to read at 28px on the drawer, and a sparkles glyph
 * is every AI's. So the mark is Huginn, the raven from the rail: a solid
 * silhouette that reads at this size, held still (no flap, no pulsing eye),
 * in the primary violet, centered in the avatar's slot like the Working
 * spinner. 20px, not the glyphs' 18: the raven fills its box edge to edge.
 */
function ReplyMark({ className }: { className?: string }) {
	return (
		<span
			className={cn(
				"flex size-7 shrink-0 items-center justify-center text-primary",
				className,
			)}
		>
			<CrowIcon className="size-5" />
		</span>
	);
}

export {
	itemDetail,
	elapsedLabel,
	tokenLabel,
	toolDescription,
	actionItemEntries,
	bangCommandNotes,
	bangCommands,
	commandLabel,
	localCommand,
	actionItemList,
	isAnswerItem,
	isApprovalItem,
	isDoneItem,
	isYouOnly,
	itemOptions,
	interruptClaude,
	itemReply,
	launchRequest,
	LIMIT_HIT_RE,
	splitActionItems,
	ToolGroup,
	ActionItemRow,
};

/**
 * The latest reply that has an ACTION ITEMS block - the only one whose card
 * shows. It stays while Claude works on your answer, until a newer reply
 * brings its own items.
 */
export function lastActionsId(items: Item[]): string | undefined {
	return items.findLast(
		(item) => item.kind === "text" && !!splitActionItems(item.text).actions,
	)?.id;
}

const POINTS_BACK = /\b(earlier|above|previous|before)\b/i;
/** An item that sends you to the View on my computer button (a `!view` block's). */
const NAMES_VIEW = /\bview on my computer\b/i;

/**
 * The text of the latest reply before `id` that hands you `!` commands, when
 * `id`'s own has none: an item that says "run the checks from my earlier
 * message" gets their Run buttons from there.
 */
export function earlierCommandsText(
	items: Item[],
	id: string | undefined,
): string | undefined {
	const at = items.findIndex((item) => item.id === id);
	const own = items[at];
	if (at < 0 || own?.kind !== "text" || bangCommands(own.text).length)
		return undefined;
	// "Click View on my computer" in a later reply: that button lives in the
	// reply with the `!view` block. Only the latest viewer comes along - an
	// older one's server is usually gone, and the reply's other commands stay.
	if (actionItemList(own.text).some((item) => NAMES_VIEW.test(item))) {
		const view = items
			.slice(0, at)
			.flatMap((item) =>
				item.kind === "text"
					? bangCommands(item.text).filter((command) => viewTarget(command))
					: [],
			)
			.at(-1);
		if (view) return `\`\`\`\n!${view}\n\`\`\``;
	}
	// Only an item that points back ("the checks from my earlier message",
	// "the commands above", "Run the three AWS commands") borrows them; any
	// other reply gets no Run button.
	if (
		!actionItemList(own.text).some(
			(item) => POINTS_BACK.test(item) || sendsBack(item),
		)
	)
		return undefined;
	const earlier = items
		.slice(0, at)
		.findLast(
			(item) => item.kind === "text" && autoRunCommands(item.text).length,
		);
	return earlier?.kind === "text" ? earlier.text : undefined;
}

type DoItem = (
	item: string,
	number: number,
	approve: boolean,
	answer?: string,
) => void;

/** Sends Claude the go for every item, its `!` commands counted as approved. */
type DoAll = (message: string, commands: string[]) => void;

const ACTION_BUTTON =
	"shrink-0 rounded-md border border-attention/40 px-2 py-0.5 text-[11px] font-medium text-attention hover:bg-attention/15 disabled:cursor-default disabled:opacity-50 disabled:hover:bg-transparent";

/** One action item: its button, number, text, and - for a question - the reply box and choices. */
function ActionItemRow({
	item,
	detail,
	number,
	onDo,
	onDismiss,
	buttonColumn,
	commands = [],
	snippets = [],
	onRun,
	settled = null,
}: {
	item: string;
	/** Every PR the item names has merged (or closed) since the reply: shown done, no button. */
	settled?: "MERGED" | "CLOSED" | null;
	/** The item's own code blocks (a ```sql query), shown under its text. */
	snippets?: string[];
	/** The reply's paragraph about this item, shown on hover. */
	detail: string | null;
	number: number;
	onDo: DoItem;
	/** Hides the item now and in later replies; set when the session has a pane. */
	onDismiss?: () => void;
	/** Some item in the list has a button - line this one's number up with it. */
	buttonColumn: boolean;
	/** The reply's `!` commands that belong to this item. */
	commands?: string[];
	onRun?: (command: string) => Promise<void>;
}) {
	const [sent, setSent] = useState(false);
	const [answer, setAnswer] = useState("");
	const { text, options } = itemOptions(item);
	const approve = isApprovalItem(item);
	const done = !approve && isDoneItem(item);
	const asks = !approve && (isAnswerItem(item) || options.length > 0);
	const once = isAllowOnceItem(item);
	const send = (reply?: string) => {
		setSent(true);
		onDo(text, number, approve, reply);
	};
	const signIn = signInUrl(item);
	// A sign-in takes minutes: it answers through the row as it is by then.
	const latestSend = useRef(send);
	latestSend.current = send;
	const openSignIn = () => {
		if (signIn) startSignIn(signIn, () => latestSend.current(SIGNED_IN_REPLY));
	};
	const moveHere = useContext(MoveHere);
	const move = !!moveHere && isMoveHereItem(item);
	// An item that hands you `!` commands ("Run this to start the replays") is done by running them: asking
	// Claude instead only gets back "I can't type into your prompt". Answers, approvals and "done" still go to Claude.
	const runs =
		!move && !approve && !done && !asks && !!onRun && commands.length > 0;
	const runAll = async () => {
		setSent(true);
		try {
			for (const command of commands) await onRun?.(command);
		} catch (error) {
			setSent(false);
			toast.error(error instanceof Error ? error.message : String(error));
		}
	};
	return (
		<li
			className={cn(
				"group grid grid-cols-[1rem_minmax(0,1fr)_auto] items-start gap-2",
				// Hovering the X tints the whole row, so you see what it removes. The row pads out under the tint and pulls back in by as much, so nothing moves.
				"-mx-2 -my-0.5 rounded-md px-2 py-0.5 has-[[data-dismiss]:hover]:bg-attention/15 has-[[data-dismiss]:focus-visible]:bg-attention/15",
				// No button column: number + text only, or the text lands in the 1rem cell.
				buttonColumn &&
					"grid-cols-[64px_1rem_minmax(0,1fr)_auto] @max-md:grid-cols-[1rem_minmax(0,1fr)_auto]",
			)}
		>
			{/* The button leads the row - you scan for it first. Too narrow (zoomed in), it drops under the text so the text keeps the width. */}
			{/* With no button column (every item is "you only"), the label goes under the text instead: a cell here would push the row's number, text and X one column over. */}
			{settled ? (
				buttonColumn && (
					<span
						title="GitHub says this PR is already done, so there is nothing to do"
						className={cn(
							"pt-px text-center text-[12px] text-muted-foreground",
							"w-[64px] @max-md:col-start-2 @max-md:row-start-2",
						)}
					>
						{settled === "MERGED" ? "Merged" : "Closed"}
					</span>
				)
			) : isYouOnly(item) && !once && !signIn ? (
				buttonColumn && <span className="@max-md:hidden" />
			) : (
				<button
					type="button"
					title={
						signIn
							? "Open the site in Odin's browser to sign in; the session goes on by itself after"
							: once
								? "Let Odin do this one item itself, as a one-time exception to the rule that stopped it"
								: move
									? "Copy this conversation and its code from the remote host and continue it on this computer"
									: approve
										? "Tell Odin you approve and to go ahead"
										: asks && answer.trim()
											? "Send your answer to Odin"
											: done
												? "Tell Odin this is done"
												: runs
													? "Run this item's command in the session"
													: "Ask Odin to do this for you"
					}
					disabled={sent}
					onClick={() => {
						if (signIn) openSignIn();
						else if (move) {
							setSent(true);
							moveHere?.();
						} else if (once) send(ALLOW_ONCE_REPLY);
						else if (runs) void runAll();
						else send(itemReply(item, answer));
					}}
					className={cn(
						ACTION_BUTTON,
						"w-[64px] @max-md:col-start-2 @max-md:row-start-2",
						move && "flex items-center justify-center gap-1",
						// "Allow once" fits the 64px column only on one line with less padding.
						once && "whitespace-nowrap px-0 tracking-tight",
					)}
				>
					{move && !sent && <LuLaptop className="size-3" aria-hidden />}
					{sent
						? move
							? "Moving"
							: runs
								? "Started"
								: "Sent"
						: signIn
							? "Sign in"
							: once
								? "Allow once"
								: move
									? "Move"
									: approve
										? "Approve"
										: done
											? "Done"
											: "Do it"}
				</button>
			)}
			<span className="pt-px text-right text-[13px] tabular-nums text-muted-foreground">
				{number}.
			</span>
			<div className="min-w-0 [overflow-wrap:anywhere]">
				<ItemDetail detail={detail}>
					<div
						// Its link opens the sign-in too: your own browser's is no use to the session.
						onClickCapture={(event) => {
							if (!signIn || !(event.target as Element).closest("a,button"))
								return;
							event.preventDefault();
							event.stopPropagation();
							openSignIn();
						}}
						className={cn(
							detail && "cursor-help",
							settled && "text-muted-foreground line-through",
						)}
					>
						<MarkdownRenderer
							content={text}
							style="default"
							allowHtml={false}
							linkPaths
							className={COMPACT_MARKDOWN}
						/>
					</div>
				</ItemDetail>
				{settled && !buttonColumn && (
					<span
						title="GitHub says this PR is already done, so there is nothing to do"
						className="text-[12px] text-muted-foreground"
					>
						{settled === "MERGED" ? "Merged" : "Closed"}
					</span>
				)}
				{snippets.length > 0 && (
					<MarkdownRenderer
						content={snippets.join("\n\n")}
						style="default"
						allowHtml={false}
						className={cn(COMPACT_MARKDOWN, "mt-1 select-text cursor-text")}
					/>
				)}
				{asks && !sent && !settled && (
					<div className="mt-1.5 flex flex-wrap items-center gap-1.5">
						{options.map((option) => (
							<button
								key={option}
								type="button"
								title="Send this choice to Odin"
								onClick={() => send(option)}
								className={cn(ACTION_BUTTON, "max-w-full text-left")}
							>
								{option}
							</button>
						))}
						<input
							value={answer}
							onChange={(event) => setAnswer(event.target.value)}
							onKeyDown={(event) => {
								if (event.key === "Enter" && answer.trim()) send(answer.trim());
							}}
							placeholder={options.length ? "Or type your own" : "Your answer"}
							className="min-w-[min(160px,100%)] flex-1 rounded-md border border-attention/30 bg-transparent px-2 py-0.5 text-[12px] outline-none placeholder:text-muted-foreground/70 focus:border-attention/60"
						/>
					</div>
				)}
				{onRun && commands.length > 0 && !settled && (
					<RunCommands commands={commands} onRun={onRun} />
				)}
			</div>
			{onDismiss ? (
				<button
					type="button"
					title="Remove this item - Odin stops listing it"
					aria-label="Remove this item"
					data-dismiss
					onClick={onDismiss}
					// One hue: the lit row is amber, so the X's own box is a deeper
					// amber (bg-none drops the grey every button gets on hover), and
					// it ends at the column's edge, so the row pads evenly both sides.
					className="-my-0.5 flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-none hover:bg-attention/20 hover:text-attention-ink focus-visible:bg-attention/20 focus-visible:text-attention-ink"
				>
					<LuX className="size-4" />
				</button>
			) : (
				<span />
			)}
		</li>
	);
}

/** Hovering an item shows the reply's longer word on it; no detail, no tooltip. */
function ItemDetail({
	detail,
	children,
}: {
	detail: string | null;
	children: ReactElement;
}) {
	if (!detail) return children;
	return (
		<Tooltip delayDuration={300}>
			<TooltipTrigger asChild>{children}</TooltipTrigger>
			<TooltipContent
				side="bottom"
				align="start"
				className="max-h-[50vh] max-w-[420px] cursor-text select-text overflow-y-auto text-left"
			>
				<MarkdownRenderer
					content={detail}
					style="default"
					allowHtml={false}
					className={COMPACT_MARKDOWN}
				/>
			</TooltipContent>
		</Tooltip>
	);
}

/**
 * What's on you, set apart in the board's Needs-you colour. Each item gets a
 * "Do it" button that hands it back to Claude (resuming an ended session
 * first), except the ones Claude marked "(you only)". An item asking you to
 * approve something gets "Approve" instead, which tells Claude to go ahead. An
 * item asking you to tell Claude something gets a reply box, plus a button per
 * choice when Claude listed them.
 */
export function ActionItems({
	text,
	body = "",
	onDo,
	onDoAll,
	paneId,
	tldr,
	commands = [],
	earlier = [],
	onRun,
}: {
	text: string;
	/** The reply's `!` commands: each under the item it belongs to (see commandItem), else at the card's foot. */
	commands?: string[];
	/** An earlier reply's `!` commands: each under the item that asks for it (earlierCommandItem), else left out. */
	earlier?: string[];
	onRun?: (command: string) => Promise<void>;
	/** The reply above the items, where each one's explanation is looked up. */
	body?: string;
	onDo?: DoItem;
	/** Shows "Do all" in the header when two or more items are still open. */
	onDoAll?: DoAll;
	/** Where dismissed items are kept; no X without it. */
	paneId?: string;
	/** The latest reply's TL;DR, which leads this card instead of a box of its own. */
	tldr?: Tldr | null;
}) {
	const [folded, setFolded] = useState(false);
	// text arrives linkified from ItemView.
	const dismissed = useDismissedActions(
		(s) => s.panes.find((pane) => pane.paneId === paneId)?.items,
	);
	const dismiss = useDismissedActions((s) => s.dismiss);
	// Numbered as Claude wrote them, so "action item 3" still means its 3.
	// Commands are placed among every item, dismissed ones included, so a
	// command goes away with the item you dismissed rather than to the foot.
	const entries = (onDo ? actionItemEntries(text) : []).map(
		({ text: item, fences }, index) => ({
			item,
			number: index + 1,
			under: fences.flatMap(bangCommands),
			snippets: itemSnippets(fences),
		}),
	);
	const items = entries.filter(
		({ item }) => !isDismissed(dismissed ?? [], item),
	);
	// "Merge PR #12" for a PR you merged before the reply was written: ask
	// GitHub, and show it done instead of offering to do it again.
	const prUrls = [
		...new Set(items.flatMap(({ item }) => itemPullRequests(item))),
	];
	const { data: prStates } = electronTrpc.terminal.pullRequestStates.useQuery(
		{ urls: prUrls },
		{ enabled: prUrls.length > 0, retry: false, staleTime: 30_000 },
	);
	const settled = (item: string) => settledItem(item, prStates ?? undefined);
	const buttonColumn = !items.every(
		({ item }) => isYouOnly(item) && !isAllowOnceItem(item) && !signInUrl(item),
	);
	const homes = commands.map((command) =>
		commandItem(
			command,
			entries.map(({ item }) => item),
			entries.map(({ under }) => under),
		),
	);
	const earlierHomes = earlierCommandHomes(
		earlier,
		commands,
		entries.map(({ item }) => item),
	);
	const commandsAt = (index: number) => [
		...commands.filter((_, i) => homes[i] === index),
		...earlier.filter((_, i) => earlierHomes[i] === index),
	];
	const footCommands = onDo && entries.length > 0 ? commandsAt(-1) : commands;
	const open = items.filter(({ item }) => !settled(item));
	const count = onDo ? open.length : actionItemList(text).length;
	const [allSent, setAllSent] = useState(false);
	const doAll =
		onDoAll && open.length > 1 && !folded
			? () => {
					setAllSent(true);
					onDoAll(
						doAllMessage(
							open.map(({ item, number }) => ({
								number,
								text: itemOptions(item).text,
							})),
						),
						[
							...open.flatMap(({ number }) => commandsAt(number - 1)),
							...footCommands,
						],
					);
				}
			: undefined;
	return (
		<div
			data-action-items
			className="@container mt-2 rounded-xl border border-attention/35 bg-attention/[0.07] px-4 py-3"
		>
			<div className="mb-1.5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[.08em] text-attention">
				Action items
				{doAll && (
					<button
						type="button"
						title="Approve every item and its commands, also the ones marked (you only) or held by Autopilot, and have Odin do them all - fixing and retrying a step that fails until each one works. Turns on Autopilot for this session, so the commands run without a click."
						disabled={allSent}
						onClick={doAll}
						className={cn(ACTION_BUTTON, "normal-case tracking-normal")}
					>
						{allSent ? "Sent" : "Do all"}
					</button>
				)}
				{count > 0 && (
					<button
						type="button"
						onClick={() => setFolded((value) => !value)}
						aria-expanded={!folded}
						className="ml-auto text-[12px] font-normal normal-case tracking-normal text-link hover:underline"
					>
						{itemsFoldLabel(folded, count)}
					</button>
				)}
			</div>
			{tldr && (
				<div
					data-testid="reply-tldr"
					className="mb-2 text-[13px] leading-relaxed text-foreground"
				>
					<span className="mr-1.5 text-[11px] font-semibold uppercase tracking-[.08em] text-muted-foreground">
						TL;DR
					</span>
					<TldrText text={tldr.last} />
				</div>
			)}
			{folded ? null : onDo && items.length === 0 && dismissed?.length ? (
				<div className="text-[13px] text-muted-foreground">None left.</div>
			) : onDo && items.length > 0 ? (
				<ol className="flex flex-col gap-1">
					{items.map(({ item, number, snippets }) => (
						<ActionItemRow
							key={number}
							item={item}
							snippets={snippets}
							detail={itemDetail(item, body, number)}
							number={number}
							onDo={onDo}
							onDismiss={paneId ? () => dismiss(paneId, item) : undefined}
							buttonColumn={buttonColumn}
							commands={commandsAt(number - 1)}
							onRun={onRun}
							settled={settled(item)}
						/>
					))}
				</ol>
			) : (
				<MarkdownRenderer
					content={text}
					style="default"
					allowHtml={false}
					linkPaths
					className={COMPACT_MARKDOWN}
				/>
			)}
			{!folded && onRun && (
				<RunCommands commands={footCommands} onRun={onRun} />
			)}
		</div>
	);
}

/**
 * Odin's own action item on a group parent set to "Ask me first": its turn
 * ended, and nothing was typed into the other sessions. Pick who the update
 * matters to and Send types the parent's note into those; the X drops it. A
 * newer turn's offer takes this one's place.
 */
export function GroupUpdateItem({
	paneId,
	className,
}: {
	paneId: string;
	className?: string;
}) {
	const offered = useGroupUpdates((s) => s.offers[paneId]);
	return offered ? (
		<OfferedGroupUpdate
			// A newer offer starts with nobody picked.
			key={offered.join()}
			paneId={paneId}
			offered={offered}
			className={className}
		/>
	) : null;
}

function OfferedGroupUpdate({
	paneId,
	offered,
	className,
}: {
	paneId: string;
	offered: string[];
	className?: string;
}) {
	const panes = useTabsStore((s) => s.panes);
	const titleByPane = usePaneMeta((s) => s.titleByPane);
	const [picked, setPicked] = useState<string[]>([]);
	const group = panes[paneId]?.odinGroup;
	// Still the parent, still asking, and only members that are still in the group.
	const members =
		group?.leader && groupNotifyMode(group.notify) === "ask"
			? offered.filter((id) => panes[id]?.odinGroup?.name === group.name)
			: [];
	if (members.length === 0) return null;
	const sending = picked.filter((id) => members.includes(id));
	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: on a card, a click here must not open the session
		<div
			data-group-update
			onClick={(event) => event.stopPropagation()}
			onKeyDown={(event) => event.stopPropagation()}
			className={cn(
				"@container rounded-xl border border-attention/35 bg-attention/[0.07] px-4 py-3",
				className,
			)}
		>
			<div className="mb-1.5 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[.08em] text-attention">
				Action items
				<button
					type="button"
					title="Remove this item - nothing is sent to the group"
					aria-label="Remove this item"
					onClick={() => useGroupUpdates.getState().offer(paneId, [])}
					className="-my-0.5 ml-auto flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-none hover:bg-attention/20 hover:text-attention-ink focus-visible:bg-attention/20 focus-visible:text-attention-ink"
				>
					<LuX className="size-4" />
				</button>
			</div>
			<div className="flex items-start gap-2">
				<button
					type="button"
					title="Type a note into the picked sessions: this session finished a turn, and where its transcript is. A working one gets it when its turn ends"
					disabled={sending.length === 0}
					onClick={() => sendGroupUpdate(paneId, sending)}
					className={cn(ACTION_BUTTON, "w-[64px]")}
				>
					Send
				</button>
				<div className="min-w-0 flex-1 text-[13px]">
					Send this update to the group
					<div className="mt-1.5 flex flex-wrap items-center gap-1.5">
						{members.map((id) => {
							const pane = panes[id];
							const on = picked.includes(id);
							return (
								<button
									key={id}
									type="button"
									aria-pressed={on}
									title={
										on ? "Leave this session out" : "Send it to this session"
									}
									onClick={() =>
										setPicked((list) =>
											on ? list.filter((each) => each !== id) : [...list, id],
										)
									}
									className={cn(
										"max-w-full truncate rounded-full border px-2 py-0.5 text-[11px] font-medium",
										on
											? "border-attention bg-attention/20 text-attention-ink"
											: "border-attention/30 text-muted-foreground hover:text-foreground",
									)}
								>
									{pane?.odinTaskTitle ??
										titleByPane[id] ??
										pane?.userTitle ??
										pane?.name}
								</button>
							);
						})}
					</div>
				</div>
			</div>
		</div>
	);
}

/** The action items card's own fold button: it folds the items, never the reply above. */
export function itemsFoldLabel(folded: boolean, count: number): string {
	if (!folded) return "Hide items";
	return count === 1 ? "Show 1 item" : `Show ${count} items`;
}

/**
 * The item an earlier reply's `!` command goes under, -1 for none. Only an item
 * that sends you back to an earlier message to run something takes one - the
 * one that names it best, else the first. An item that only shares words with
 * an old command ("Turn on prod under AWS profiles") never does: that put a
 * dropped plan's `aws iam put-role-policy` under it. Never the card's foot -
 * unclaimed, it stays where it was. Nor does a `!port` or `!view` block: it
 * opens a page or a screen, and "Run the delete command above" is not about it.
 */
export function earlierCommandItem(command: string, items: string[]): number {
	if (portTarget(command) || viewTarget(command)) return -1;
	let best = -1;
	let bestScore = -1;
	items.forEach((item, index) => {
		if (!sendsBack(item)) return;
		const score = commandScore(command, item);
		if (score > bestScore) {
			best = index;
			bestScore = score;
		}
	});
	return best;
}

/**
 * Where each earlier reply's command goes: its item's index, or -2 - nowhere.
 * Not -1, the card's foot: an old command nobody asked for again isn't shown.
 */
export function earlierCommandHomes(
	earlier: string[],
	commands: string[],
	items: string[],
): number[] {
	return earlier.map((command) => {
		if (commands.includes(command)) return -2;
		const home = earlierCommandItem(command, items);
		return home < 0 ? -2 : home;
	});
}

/**
 * "Run the checks from my earlier message", or "Run the three AWS commands"
 * from a reply that has none of its own: an item that asks for a reply's
 * commands from before.
 */
const sendsBack = (item: string) =>
	/\b(run|execute)\b/i.test(item) &&
	(/\b(earlier|last|previous|above)\s+(message|reply)\b/i.test(item) ||
		/\bthe\s+(\S+\s+){0,3}commands?\b/i.test(item));

function RunCommands({
	commands,
	onRun,
}: {
	commands: string[];
	onRun: (command: string) => Promise<void>;
}) {
	return commands.map((command) => (
		<RunCommand key={command} command={command} onRun={onRun} />
	));
}

export { commandItem };

/** The reply's notes on its `! commands`, for the Run buttons wherever they sit. */
export const CommandNotes = createContext<Record<string, string>>({});

/** Moves this remote session to this computer; unset when it already runs here. */
const MoveHere = createContext<(() => void) | undefined>(undefined);

/** The session this chat shows, for a `!port` button's local address. */
const ChatPane = createContext("");

/** Runs a `! command` in Claude's session, where its output comes back to Claude. */
function RunCommand({
	command,
	onRun,
}: {
	command: string;
	onRun: (command: string) => Promise<void>;
}) {
	const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
	const note = useContext(CommandNotes)[command];
	const local = localCommand(command);
	const download = downloadPath(command);
	const view = viewTarget(command);
	const port = portTarget(command);
	const paneId = useContext(ChatPane);
	// Once clicked, the button reads where the host's server answers here.
	const forwarded = useHostView((s) =>
		port ? s.ports[`${paneId}:${port.port}`] : undefined,
	);
	const shown = local ?? download ?? command;
	// What it does on the button, in Claude's words or read from the
	// command (a download's file name); the command itself on hover.
	const label = download
		? (download.replace(/\/+$/, "").split("/").at(-1) ?? download)
		: view
			? "the app running on the host"
			: port
				? forwarded
					? `localhost:${forwarded}${port.path}`
					: `port ${port.port}${port.path} on the host`
				: note
					? commandLabel(note)
					: describeCommand(shown);
	return (
		<Tooltip delayDuration={300}>
			<TooltipTrigger asChild>
				<button
					type="button"
					// A `!port` button stays live: a second click opens the page again.
					disabled={port ? state === "sending" : state !== "idle"}
					onClick={() => {
						setState("sending");
						onRun(command).then(
							() => setState("sent"),
							(error) => {
								setState("idle");
								toast.error(
									error instanceof Error ? error.message : String(error),
								);
							},
						);
					}}
					aria-label={
						download
							? `Download to this computer: ${download}`
							: view
								? "View the app running on the host, on this computer"
								: port
									? `Open port ${port.port}${port.path} of the host on this computer`
									: local
										? `Run on my computer: ${local}`
										: `Run in this session: ! ${command}`
					}
					className={cn(
						ACTION_BUTTON,
						"mt-2 flex max-w-full items-center gap-1.5",
					)}
				>
					{download ? (
						<LuDownload className="size-3.5 shrink-0" />
					) : view ? (
						<LuMonitor className="size-3.5 shrink-0" />
					) : port ? (
						<LuGlobe className="size-3.5 shrink-0" />
					) : (
						<LuSquareTerminal className="size-3.5 shrink-0" />
					)}
					<span className="truncate">
						{download
							? state === "sent"
								? "Downloaded:"
								: "Download:"
							: view
								? state === "sent"
									? "Opened on my computer:"
									: "View on my computer:"
								: port
									? "Open on my computer:"
									: local
										? state === "sent"
											? "Started on my computer:"
											: "Run on my computer:"
										: state === "sent"
											? "Sent:"
											: "Run:"}{" "}
						{label}
					</span>
				</button>
			</TooltipTrigger>
			<TooltipContent
				side="bottom"
				align="start"
				className="max-h-[50vh] max-w-[560px] cursor-text select-text overflow-y-auto text-left"
			>
				<pre className="whitespace-pre-wrap break-all font-mono text-[11px]">
					{local || download ? shown : `! ${command}`}
				</pre>
				{note && (
					<MarkdownRenderer
						content={note}
						style="default"
						allowHtml={false}
						className={cn(COMPACT_MARKDOWN, "mt-1.5")}
					/>
				)}
				<p className="mt-1.5 opacity-70">
					{download
						? "Copies this file from the remote host to the Downloads folder on this computer, then shows it in Finder."
						: port
							? "Opens a tunnel from this computer to this port on the remote host, then the page at the local address. The tunnel closes when the session is Done."
							: local
								? "Runs in this session's Shell on this computer, where you can watch and stop it. When it ends, its output goes back to Odin."
								: state === "sent"
									? "Sent to this session; its output went back to Odin."
									: "Runs in this session; its output goes back to Odin."}
				</p>
			</TooltipContent>
		</Tooltip>
	);
}

/**
 * Claude Code's reply when it has no sign-in, or one that ran out: "Not logged
 * in · Please run /login", "Login expired · Sign in again to continue". The
 * words change between versions, so each known reason goes with each known ask.
 */
const SIGNED_OUT_RE =
	/^(?:(?:Not logged in|(?:Your )?(?:login|session)(?: has)? expired|Login reached its time limit|Authentication required|OAuth token revoked|Failed to authenticate: .*(?:login|OAuth).*?)\s*[·.]\s*(?:(?:Please )?run \/login|(?:sign|log) in again)|Failed to authenticate: OAuth session expired|(?:Please run \/login ·|Failed to authenticate\.) API Error: 401\b)/im;

export function needsClaudeLogin(text: string): boolean {
	return SIGNED_OUT_RE.test(text.trim());
}

/** What the restarted session opens with: the turn that failed is still unanswered. */
export const CLAUDE_SIGNED_IN_RETRY =
	"I signed in to Claude again. Retry what failed: carry on with my last message.";

export {
	CLAUDE_SIGNED_IN_EVENT,
	type ClaudeSignedIn,
} from "../components/ClaudeSignInBanner";

/**
 * The Claude sign-in in the chat, for a session whose Claude is signed out
 * (`signedOut`) or one you typed /login in (`asked`, which starts it at once).
 * Your browser approves it, for the host or for this computer, then every
 * session on that side stuck on Not logged in restarts and picks the failed
 * turn back up. While it waits: a box for the code, and a new link for one that
 * expired. With your own launch command: /login in this session.
 */
function ClaudeLogin({
	paneId,
	signedOut = true,
	asked = 0,
	canRestart,
	onSend,
	onClose,
}: {
	paneId: string;
	signedOut?: boolean;
	/** Goes up with each /login you type. */
	asked?: number;
	/** The session has a card on the board, which restarts it once signed in. */
	canRestart: boolean;
	onSend?: (text: string) => void;
	/** The sign-in you asked for is over, or you closed it. */
	onClose?: () => void;
}) {
	const remote = useTabsStore((s) => !!s.panes[paneId]?.odinRemote);
	// As it was when you started: your approval takes a while, and by then this
	// view may be gone, with props from its last render. So the board restarts
	// the session, which knows how it is now.
	const startedSignedOut = useRef(signedOut);
	const onSignedIn = () => {
		const retry = startedSignedOut.current;
		if (!retry) toast.success("Signed in to Claude");
		// The raven has no card for the board to restart.
		if (retry && !canRestart) onSend?.(CLAUDE_SIGNED_IN_RETRY);
		announceClaudeSignedIn({
			remote,
			own: canRestart ? { pane: paneId, retry } : undefined,
		});
		onClose?.();
	};
	const renew = electronTrpc.remoteHost.renewClaudeToken.useMutation({
		onSuccess: onSignedIn,
	});
	const local = useClaudeSignIn(false, onSignedIn);
	const hostWaits = electronTrpc.remoteHost.claudeSignIn.useQuery(undefined, {
		enabled: remote,
		refetchInterval: 1_000,
	});
	const localWaits = electronTrpc.system.claudeLoginPrompt.useQuery(undefined, {
		enabled: !remote,
		refetchInterval: 1_000,
	});
	const hostCode = electronTrpc.remoteHost.submitClaudeCode.useMutation();
	const localCode = electronTrpc.system.claudeLoginCode.useMutation();
	const hostLink = electronTrpc.remoteHost.newClaudeSignInLink.useMutation();
	const localLink = electronTrpc.system.newClaudeLoginLink.useMutation();
	const [code, setCode] = useState("");
	// Your own launch command (Settings → Advanced) may not sign in the way
	// `claude auth login` does, so it keeps /login in the session.
	const customCommand = useClaudeCommand((s) => s.commands.length > 0);

	const signIn = remote ? renew : local.login;
	const waits = (remote ? hostWaits : localWaits).data;
	const sendCode = remote ? hostCode : localCode;
	const newLink = remote ? hostLink : localLink;
	// `waits` too: a sign-in started before this view was mounted, or from
	// another session, is this one's as well.
	const pending = signIn.isPending || !!waits;
	const done = remote ? renew.isSuccess : !!local.login.data?.ok;
	const error =
		(remote ? renew.error?.message : local.failed) ?? sendCode.error?.message;

	const start = () => {
		startedSignedOut.current = signedOut;
		signIn.mutate();
	};
	const openNewLink = () => {
		sendCode.reset();
		newLink.mutate();
	};
	const started = useRef(0);
	// biome-ignore lint/correctness/useExhaustiveDependencies: only a /login you type starts it
	useEffect(() => {
		const before = started.current;
		started.current = asked;
		if (asked <= before) return;
		if (pending) openNewLink();
		else start();
	}, [asked]);

	if (!remote && customCommand)
		return onSend ? (
			<button
				type="button"
				onClick={() => onSend("/login")}
				title="Run /login in this session"
				className={cn(ACTION_BUTTON, "mt-2")}
			>
				Sign in to Claude (/login)
			</button>
		) : null;
	if (remote && !canRestart) return null;
	return (
		<div className="mt-2 flex flex-wrap items-center gap-2 text-[12px] text-muted-foreground">
			{pending ? (
				<>
					<span>
						{sendCode.isSuccess
							? "Checking the code. If nothing happens, open a new link."
							: "Approve in the browser tab that opened. If it shows a code, paste it here."}
					</span>
					<form
						className="flex items-center gap-2"
						onSubmit={(event) => {
							event.preventDefault();
							sendCode.mutate({ code: code.trim() });
							setCode("");
						}}
					>
						<input
							value={code}
							onChange={(event) => setCode(event.target.value)}
							placeholder="Paste code"
							aria-label="Paste the code from the Claude page"
							className="h-6 w-40 rounded-md border border-border bg-background px-2 text-[12px] text-foreground focus:border-primary/60 focus:outline-none"
						/>
						<button
							type="submit"
							disabled={!code.trim() || !waits?.awaitingCode}
							className={ACTION_BUTTON}
						>
							Submit
						</button>
					</form>
					<button
						type="button"
						disabled={!waits || newLink.isPending}
						onClick={openNewLink}
						title="The link expired, or its tab is gone: open a new sign-in page"
						className={ACTION_BUTTON}
					>
						Open a new link
					</button>
					<button
						type="button"
						disabled={!waits}
						onClick={() =>
							waits &&
							void navigator.clipboard
								.writeText(waits.url)
								.then(() => toast.success("Link copied"))
						}
						title="Copy the sign-in link, for another browser"
						className={ACTION_BUTTON}
					>
						Copy link
					</button>
				</>
			) : (
				<button
					type="button"
					disabled={done}
					onClick={start}
					title={
						remote
							? "Sign the host in to your Claude plan - approve it in the browser tab that opens - then restart this session and every other host session stuck on Not logged in, which retry what failed"
							: "Sign in to your Claude plan - approve it in the browser tab that opens - then restart every session on this computer stuck on Not logged in, which retry what failed"
					}
					className={ACTION_BUTTON}
				>
					{done
						? "Signed in - restarting and retrying"
						: error
							? "Try again"
							: signedOut
								? "Sign in to Claude and restart"
								: "Sign in to Claude"}
				</button>
			)}
			{!signedOut && onClose && (
				<button type="button" onClick={onClose} className={ACTION_BUTTON}>
					Close
				</button>
			)}
			{error && (
				<span className="basis-full select-text cursor-text text-danger">
					Claude sign-in failed: {error}
				</span>
			)}
		</div>
	);
}

/**
 * Claude Code quits at startup with "Can't read the current directory (EPERM)"
 * when macOS keeps the session's folder (Documents, Desktop, iCloud Drive)
 * from Odin, which everything a session runs is charged to.
 */
export function cantReadSessionFolder(text: string): boolean {
	return /Can't read the current directory \((?:EPERM|EACCES)\)/i.test(text);
}

/**
 * A session that died before Claude's first reply leaves only its raw output,
 * so the chat's sign-in button never shows. Say what blocked it and how to
 * fix it: Full Disk Access for a blocked folder, a Claude sign-in when signed out.
 */
export function SessionStartError({
	paneId,
	text,
	canRestart,
}: {
	paneId: string;
	text: string;
	canRestart: boolean;
}) {
	const openFda = electronTrpc.permissions.requestFullDiskAccess.useMutation();
	if (cantReadSessionFolder(text))
		return (
			<div className="border-b border-border px-4 py-2 text-xs text-attention">
				macOS is blocking Odin from this session's folder. Turn Odin on under
				Full Disk Access, then quit and reopen Odin.
				<button
					type="button"
					onClick={() => openFda.mutate()}
					className={cn(ACTION_BUTTON, "ml-2")}
				>
					Open System Settings
				</button>
			</div>
		);
	if (needsClaudeLogin(text))
		return (
			<div className="border-b border-border px-4 py-2 text-xs text-attention">
				Claude is signed out. Sign in, and this session starts again.
				<ClaudeLogin paneId={paneId} canRestart={canRestart} />
			</div>
		);
	return null;
}

export function needsAwsSsoLogin(text: string): boolean {
	return /run 'aws sso login'/i.test(text);
}

/** Commands you ran yourself with their Run button (`paneId:command`): your approval, so Autopilot runs the same one from then on. */
const gsdApproved = new Set<string>();

/**
 * Replies Autopilot already ran (`paneId:replyId`), so a remount doesn't run
 * them twice. Kept across restarts: a reply whose `!local` restarts Odin ran
 * again on every boot, restarting Odin forever.
 */
const dangerRan = new Set<string>(
	JSON.parse(globalThis.localStorage?.getItem("odin.autopilot-ran") ?? "[]"),
);
function markDangerRan(key: string): void {
	dangerRan.add(key);
	globalThis.localStorage?.setItem(
		"odin.autopilot-ran",
		JSON.stringify([...dangerRan].slice(-500)),
	);
}

/**
 * Sessions Odin sent something to since Autopilot was last turned on. What Autopilot
 * means reaches Claude through a hook (shared/gsd-guard.ts), not a message.
 */
const gsdTold = new Set<string>();

/** How many times in a row Autopilot hands a reply's action items back, per session. */
const gsdPushes = new Map<string, number>();
const GSD_PUSH_MAX = 3;

/** The items Autopilot already handed back or questioned (`paneId:item`), so each is sent once. */
const gsdAsked = new Set<string>();

/**
 * Commands Autopilot already held (`paneId:command`), by its settings or its
 * reviewer. A later reply that carries the same one leaves it to its button:
 * it is not judged, run or reported again, so a held command can't loop.
 */
const gsdRefused = new Set<string>();

/** How many messages of your own a session had when Autopilot last looked (by pane): a new one may be an approval. */
const gsdSaid = new Map<string, number>();

/**
 * Sessions whose last push handed back or questioned items. The reply to it is
 * Claude's answer: what it still leaves for you is settled, however reworded.
 */
const gsdQuestioned = new Set<string>();

/** Menus Autopilot already answered (`paneId:menu`), so a poll doesn't answer one twice. */
const gsdAnswered = new Set<string>();

/** How long a turn that ended without a reply stays quiet before Autopilot tells Claude to carry on. */
const GSD_QUIET_MS = 20_000;

/** Replies whose sign-in already ran on its own, so a remount doesn't open another tab. */
const autoSsoTried = new Set<string>();

/**
 * Signs in without a click only for a reply written in the last 10 minutes:
 * an old error still sitting last in a session must not open a browser tab
 * every time Odin starts.
 */
export function autoSsoLogin(
	item: { id: string; text: string; at?: number },
	now = Date.now(),
): boolean {
	return (
		needsAwsSsoLogin(item.text) &&
		item.at !== undefined &&
		now - item.at < 10 * 60_000 &&
		!autoSsoTried.has(item.id)
	);
}

/**
 * Signs the user in to AWS SSO, then tells Claude to try again. A fresh
 * error starts it on its own; the button stays for a retry or an old error.
 */
function AwsSsoLogin({
	item,
	onSend,
}: {
	item: { id: string; text: string; at?: number };
	onSend: (text: string) => void;
}) {
	const login = electronTrpc.terminal.awsSsoLogin.useMutation({
		onSuccess: () => onSend("I signed in to AWS again. Retry what failed."),
		onError: (error) => toast.error(`AWS sign-in failed: ${error.message}`),
	});
	const { mutate } = login;
	useEffect(() => {
		if (!autoSsoLogin(item)) return;
		autoSsoTried.add(item.id);
		mutate();
	}, [item, mutate]);
	return (
		<button
			type="button"
			disabled={login.isPending || login.isSuccess}
			onClick={() => login.mutate()}
			title="Sign in to AWS - approve it in the browser tab that opens - then Odin retries"
			className={cn(ACTION_BUTTON, "mt-2")}
		>
			{login.isSuccess
				? "Signed in - Odin is retrying"
				: login.isPending
					? "Approve in your browser…"
					: "Sign in to AWS and retry"}
		</button>
	);
}

type Tldr = NonNullable<ReturnType<typeof freshTldr>>;

/**
 * The latest reply's TL;DR as the chat view shows it. It stays while Claude
 * works on your answer, so the reply you just answered keeps its fold instead
 * of springing open under your message - but without the Needs you mark,
 * which that message has answered. The raven's panel never marks urgency.
 */
export function shownTldr(
	fresh: Tldr | null,
	{ working, tldrOnly }: { working: boolean; tldrOnly: boolean },
): Tldr | null {
	if (!fresh) return null;
	return working || tldrOnly ? { ...fresh, urgency: null } : fresh;
}

/**
 * The view size a reply folded at, or null when it shows whole. Folding
 * changes the reply's own layout - the scrollbar goes, the clamped box wraps
 * its text differently, the card gains a TL;DR - so a folded reply can measure
 * as fitting, unfold, measure as too tall and fold again, every frame. Once
 * folded, only a different view size can unfold it.
 */
export function keepFolded(
	foldedAt: string | null,
	tooTall: boolean,
	view: string,
): string | null {
	if (tooTall) return view;
	return foldedAt === view ? foldedAt : null;
}

/**
 * The reply and its action items card together are taller than the chat's
 * visible area, so its start would scroll out of sight. Measured, not counted:
 * the same reply fits a tall window and overflows a short one.
 */
function useTallerThanView(
	rootRef: React.RefObject<HTMLDivElement | null>,
	bodyRef: React.RefObject<HTMLDivElement | null>,
	watch: boolean,
): boolean {
	const [taller, setTaller] = useState(false);
	useLayoutEffect(() => {
		const root = rootRef.current;
		const body = bodyRef.current;
		const view = root?.closest<HTMLElement>("[data-chat-scroll]");
		if (!watch || !root || !body || !view) return setTaller(false);
		let foldedAt: string | null = null;
		const measure = () => {
			// The body's own height is its full height even while the fold clips it.
			const card = root.querySelector<HTMLElement>("[data-action-items]");
			const size = `${view.clientWidth}x${view.clientHeight}`;
			foldedAt = keepFolded(
				foldedAt,
				body.offsetHeight + (card?.offsetHeight ?? 0) > view.clientHeight,
				size,
			);
			setTaller(foldedAt !== null);
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(body);
		observer.observe(view);
		return () => observer.disconnect();
	}, [rootRef, bodyRef, watch]);
	return taller;
}

/**
 * A long reply cut to its first lines until you ask for all of it. The cut
 * lands after a whole line, which ends in an ellipsis: a pixel-height clip
 * sliced a line in two and faded the rest to a ghost of the text.
 */
function FoldedReply({
	foldable,
	folded,
	onToggle,
	children,
}: {
	/** Shown whole, it gets a link to fold it back. */
	foldable: boolean;
	folded: boolean;
	onToggle: () => void;
	children: ReactNode;
}) {
	return (
		<>
			{/* While the find bar is open it shows whole, so every match can be seen. */}
			<div
				className={cn(
					folded && "line-clamp-5 [[data-finding]_&]:line-clamp-none",
				)}
			>
				{children}
			</div>
			{(folded || foldable) && (
				<button
					type="button"
					onClick={onToggle}
					className="mt-1 text-[12px] text-link hover:underline"
				>
					{folded ? "Reply shortened - show the rest" : "Shorten the reply"}
				</button>
			)}
		</>
	);
}

/** Saves a pointer to this reply in My notes; the to-do jumps back to it. */
function SaveReplyButton({
	paneId,
	id,
	text,
}: {
	paneId: string;
	id: string;
	text: string;
}) {
	const saved = usePaneMeta(
		(s) => !!s.todosByPane[paneId]?.some((todo) => todo.reply === id),
	);
	const label = saved ? "In my to-dos" : "Add this reply to my to-dos";
	return (
		<button
			type="button"
			title={label}
			aria-label={label}
			disabled={saved}
			onClick={() =>
				usePaneMeta
					.getState()
					.addTodo(paneId, replyTodoText(text) || "Reply", id)
			}
			className={cn(
				"flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground",
				saved && "text-primary hover:bg-transparent hover:text-primary",
			)}
		>
			{saved ? (
				<LuBookmarkCheck className="size-3.5" />
			) : (
				<LuBookmark className="size-3.5" />
			)}
		</button>
	);
}

/** Switches a long latest reply between folded on its TL;DR and shown whole. */
function FoldToggle({
	full,
	onToggle,
}: {
	full: boolean;
	onToggle: () => void;
}) {
	return (
		<button
			type="button"
			onClick={onToggle}
			className="ml-auto text-[12px] font-normal normal-case tracking-normal text-link hover:underline"
		>
			{full ? "Show TL;DR" : "Show full reply"}
		</button>
	);
}

/**
 * The latest reply in a few lines, and whether it wants something from you.
 * A long reply opens folded on this; the button switches between the two.
 */
/** A TL;DR line rendered as Markdown (`code`, **bold**, links) that flows after its inline label. */
function TldrText({ text }: { text: string }) {
	return (
		<MarkdownRenderer
			content={withSchemes(text)}
			style="default"
			allowHtml={false}
			linkPaths
			className={cn(
				COMPACT_MARKDOWN,
				"inline! text-foreground [&_article]:inline! [&_p]:inline!",
			)}
		/>
	);
}

function TldrCard({
	tldr,
	full,
	onToggle,
}: {
	tldr: Tldr;
	full: boolean;
	onToggle: () => void;
}) {
	const needsYou = tldr.urgency === "needs-you";
	return (
		<div
			data-testid="reply-tldr"
			className={cn(
				"mt-2 rounded-xl border px-4 py-2.5",
				needsYou
					? "border-attention/35 bg-attention/[0.07]"
					: "border-border bg-secondary/30",
			)}
		>
			<div className="mb-1 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[.08em] text-muted-foreground">
				TL;DR
				{tldr.urgency && (
					<span
						className={cn(
							"rounded-full px-1.5 py-px text-[10px] tracking-[.04em]",
							needsYou
								? "bg-attention/15 text-attention"
								: "bg-secondary text-muted-foreground",
						)}
					>
						{needsYou ? "Needs you" : "FYI"}
					</span>
				)}
				{tldr.long && <FoldToggle full={full} onToggle={onToggle} />}
			</div>
			<div className="text-[13px] leading-relaxed text-foreground">
				<TldrText text={tldr.last} />
			</div>
		</div>
	);
}

const ItemView = memo(function ItemView({
	item,
	refs,
	onDo,
	onDoAll,
	onSend,
	onRun,
	workspaceId,
	paneId,
	hideActions = false,
	tldr,
	earlierText,
	onRewrite,
	localRan = false,
}: ItemViewProps) {
	// A long latest reply opens on its TL;DR; this shows it whole.
	const [full, setFull] = useState(false);
	// One query per session, shared by its items; a phone reply shows up within seconds.
	// Only user rows read it. A query result nothing reads re-renders on every
	// fetch, so without notifyOnChangeProps each 5s poll re-rendered every reply.
	const fromPhone = electronTrpc.phone.fromPhone.useQuery(
		{ paneId: paneId ?? "" },
		{
			enabled: !!paneId && item.kind === "user",
			refetchInterval: 5_000,
			notifyOnChangeProps: ["data"],
		},
	);
	const rootRef = useRef<HTMLDivElement>(null);
	const bodyRef = useRef<HTMLDivElement>(null);
	const taller = useTallerThanView(rootRef, bodyRef, !!tldr);
	// Settings > Appearance > "Fold long replies": off, the TL;DR still shows but
	// the reply above it stays whole.
	const { data: foldSetting } =
		electronTrpc.settings.getOdinReplyTldr.useQuery();
	const fold = foldSetting ?? ODIN_REPLY_TLDR_DEFAULT;
	const { body, actions } =
		item.kind === "text"
			? splitActionItems(withReplyLinks(linkify(item.text, refs)))
			: { body: "", actions: null };
	// "ACTION ITEMS: none" still marks the card Done, but shows no empty card.
	const cardActions = actions && !noActionItems(actions) ? actions : null;
	const showsActions = !!cardActions && !hideActions;
	// The card stays in the tree while it collapses away: its Run buttons move
	// out from under it only once it is gone.
	const card = useLeave(showsActions);
	const remote = useTabsStore(
		(state) => !!state.panes[paneId ?? ""]?.odinRemote,
	);
	if (item.kind === "tool") return <ToolRow item={item} />;
	if (item.kind === "compact") return <CompactRow item={item} />;
	if (item.kind === "user" && item.shell)
		return <ShellCard shell={item.shell} />;
	if (item.kind === "user")
		return (
			<UserBubble
				text={item.text}
				images={item.images}
				workspaceId={workspaceId}
				fromPhone={cameFromPhone(item.text, fromPhone.data ?? [])}
				at={item.at}
				onRewrite={onRewrite && ((text) => onRewrite(item.id, text))}
			/>
		);
	// `!local` is for a session on the remote host: in one running here, its
	// Run on my computer is the same computer, and only adds a button.
	const hasButton = (command: string) =>
		remote ||
		(!localCommand(command) &&
			!downloadPath(command) &&
			!viewTarget(command) &&
			!portTarget(command));
	const runnable = (text: string) => bangCommands(text).filter(hasButton);
	const commands = onRun ? runnable(item.text) : [];
	const earlier = onRun && earlierText ? runnable(earlierText) : [];
	const notes = onRun
		? {
				...(earlierText ? bangCommandNotes(earlierText) : {}),
				...bangCommandNotes(item.text),
			}
		: {};
	// A reply you can see whole, its action items included, is never cut and needs no TL;DR.
	const shown = tldr && taller ? { ...tldr, long: fold } : null;
	const placement = tldrPlacement(shown, showsActions);
	const toggleFull = () => setFull((value) => !value);
	return (
		<CommandNotes.Provider value={notes}>
			<div
				ref={rootRef}
				data-reply-id={item.id}
				className="select-text cursor-text rounded-md transition-colors duration-700"
			>
				{body && (
					<FoldedReply
						foldable={fold && placement === "action-items"}
						folded={fold && !!shown && !full}
						onToggle={toggleFull}
					>
						<div ref={bodyRef}>
							<MarkdownRenderer
								content={withoutButtonBlocks(
									body,
									(command) =>
										(!!onRun && hasButton(command)) ||
										(localRan && !!localCommand(command)),
								)}
								style="default"
								allowHtml={false}
								linkPaths
								className={COMPACT_MARKDOWN}
							/>
						</div>
					</FoldedReply>
				)}
				<div className="mt-0.5 flex items-center gap-2">
					<MessageTime at={item.at} />
					{paneId && body && (
						<>
							<SaveReplyButton paneId={paneId} id={item.id} text={body} />
							<button
								type="button"
								title="Copy link to reply"
								aria-label="Copy link to reply"
								onClick={() => copyReplyLink(paneId, item.id)}
								className="flex size-5 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
							>
								<LuLink className="size-3.5" />
							</button>
						</>
					)}
				</div>
				{placement === "card" && shown && (
					<TldrCard tldr={shown} full={full} onToggle={toggleFull} />
				)}
				{cardActions && (
					<Leave phase={card}>
						<ActionItems
							text={cardActions}
							body={body}
							onDo={onDo}
							onDoAll={onDoAll}
							paneId={paneId}
							tldr={placement === "action-items" ? shown : null}
							commands={commands}
							earlier={earlier}
							onRun={onRun}
						/>
					</Leave>
				)}
				{onSend && needsAwsSsoLogin(item.text) && (
					<AwsSsoLogin item={item} onSend={onSend} />
				)}
				{onRun && card === "gone" && (
					<RunCommands commands={commands} onRun={onRun} />
				)}
			</div>
		</CommandNotes.Provider>
	);
}, sameItemView);

/**
 * The connect step a remote pane moves to on a screen read, or undefined to
 * leave it. `connecting` is the connect line on screen (remoteConnectLine),
 * `screen` the pane's screen when there is one to read, `terminal` whether the
 * pane is still live - the drawer shows an ended pane without one.
 */
export function nextHostStep({
	last,
	connecting,
	screen,
	terminal,
}: {
	last: HostEvent["kind"] | undefined;
	connecting: string | undefined;
	screen: string | null | undefined;
	terminal: boolean;
}): HostEvent["kind"] | undefined {
	const ended = !terminal || (!!screen && !agentOnScreen(screen));
	if (connecting && !connecting.startsWith("Could not connect"))
		return "connecting";
	if (last === "connecting" && screen && !connecting) return "connected";
	if (last === "connecting" && ended) return "failed";
	if (last === "connected" && ended) return "disconnected";
	// A read between repaints said Claude was gone, or the pane reconnected
	// after a drop; Claude's own screen drawn again is connected again.
	// Without this the red Disconnected row outlived the moment it was wrong
	// about.
	if (
		(last === "disconnected" || last === "failed") &&
		!connecting &&
		!!screen &&
		claudeDrawn(screen)
	)
		return "connected";
	return undefined;
}

/**
 * A live session as Claude Code looks in the Claude desktop app: prose,
 * collapsible tool rows, and a composer. Claude keeps running in its terminal
 * behind it - this types into the same PTY.
 */
export function ChatView({
	paneId,
	sessionId,
	cwd,
	workspaceId,
	working = false,
	onShowTerminal,
	onShellStarted,
	onShellDone,
	onStop,
	onResumeWith,
	onSend,
	onRestart,
	onMoveToHost,
	onMoveHere,
	noTerminal = false,
	placeholder,
	onOpenSession,
	resuming = false,
	tldrOnly = false,
	talkButton,
	talkBar,
	headless = false,
}: {
	paneId: string;
	sessionId: string | null;
	cwd: string | undefined;
	workspaceId: string;
	working?: boolean;
	/** Omitted for an ended session: its composer resumes via `onResumeWith`. */
	onShowTerminal?: () => void;
	/**
	 * A `!local` command started in the session's Shell named `name`: the
	 * drawer shows it, so its output - and a prompt it waits on - are in view.
	 */
	onShellStarted?: (name: string) => void;
	/** A `!local` run it started ended and its output went to Claude. */
	onShellDone?: () => void;
	/** Interrupt the turn - the drawer's Interrupt, so the card leaves Working too. */
	onStop?: () => void;
	/** Ended session: resume it with this as the opening message. */
	onResumeWith?: (text: string) => void;
	/** Sends a reply in place of typing it into the PTY - the raven's, which brings a dead PTY back first. */
	onSend?: (text: string) => void;
	/** Quits Claude and reopens this conversation (the board's Restart), opening with `prompt` when given. */
	onRestart?: (prompt?: string) => void;
	/** Moves a remote session whose host is down to the remote host `to`. */
	onMoveToHost?: (to: string) => void;
	/** Moves this remote session to this computer: an action item asking for it gets a Move button. */
	onMoveHere?: () => void;
	/** Hide the links to the terminal view (the crow's panel has none). */
	noTerminal?: boolean;
	/** The reply box's prompt, in place of "Reply to Claude". */
	placeholder?: string;
	/** Follows a `#session=<paneId>` link in a reply (the raven writes them). */
	onOpenSession?: (paneId: string) => void;
	/** Ended session on its way back: the reply box says so and holds what you type. */
	resuming?: boolean;
	/** Every reply folds on its TL;DR, with no Needs you / FYI mark - the raven's panel. */
	tldrOnly?: boolean;
	/** The raven's Talk, beside Send in the reply box. */
	talkButton?: ReactNode;
	/** His voice conversation while it runs, over the reply box. */
	talkBar?: ReactNode;
	/** Draws nothing: only runs Autopilot for a session whose chat isn't on screen. */
	headless?: boolean;
}) {
	const navigate = useNavigate();
	const { data: home } = electronTrpc.window.getHomeDir.useQuery();
	// Claude files the conversation under the directory it STARTED in - the
	// transcript's first cwd. The pane's cwd has often moved on since (a feed
	// session starts in ~/dev and works in a worktree). Same query and options
	// as the card's pills, so it's a cache hit; the pane's cwd is the fallback.
	const {
		data: transcript,
		isError,
		refetch: refetchTranscript,
	} = electronTrpc.terminal.readClaudeTranscript.useQuery(
		{ sessionId: sessionId ?? "" },
		{ enabled: !!sessionId, retry: false, staleTime: 60_000 },
	);
	// Wait for the answer: guessing with the pane's cwd first flashed "Not on
	// disk yet" at a wrong path. The pane's cwd only stands in when there's no
	// transcript to ask (not written yet, or unreadable).
	const startCwd = transcript ? (transcript.cwd ?? cwd) : isError ? cwd : null;
	const path =
		transcript?.path ??
		(home && startCwd && sessionId
			? transcriptPath(home, startCwd, sessionId)
			: null);
	const {
		items: allItems,
		queued,
		missing,
		poke,
		hasEarlier,
		earlierLoads,
		loadEarlier,
	} = useLiveItems(path, workspaceId);
	const [deleted, setDeleted] = useState(() => deletedIn.get(paneId) ?? null);
	// Claude resumes from its file, which keeps a deleted message until you send
	// the next one: once this Claude is gone the message is back.
	const live = !!onShowTerminal;
	useEffect(() => {
		if (live) return;
		deletedIn.delete(paneId);
		setDeleted(null);
	}, [live, paneId]);
	const items = useMemo(
		() => withoutDeleted(allItems, deleted),
		[allItems, deleted],
	);
	// Odin is in Claude's /rewind menu, or taking its queue back: nothing else
	// may type, and the menu is not yours to answer.
	const [rewriting, setRewriting] = useState(false);
	// The rows stream live, but the model picker reads `transcript.usage`: a
	// /model or a finished turn re-reads it, or the picker kept the old model.
	// Not mid-turn - each read parses the whole file.
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new row is the trigger
	useEffect(() => {
		if (sessionId && !working) void refetchTranscript();
	}, [items.length, working, sessionId]);
	// The whole view takes a file drop, not just the reply box: a drop on the
	// conversation used to do nothing. The composer owns the attachments.
	const dropRef = useRef<(files: File[]) => void>(undefined);
	const [dragging, setDragging] = useState(false);
	// PR and ticket refs this session has URLs for, so "#676" can link.
	const refs = useMemo(() => new Map(items.flatMap(itemRefs)), [items]);
	const refsKey = [...refs.keys()].join(" ");
	const write = electronTrpc.terminal.write.useMutation();
	// A menu answer is a few keys in a row; each needs the TUI to have redrawn
	// before the next lands.
	const sendKeys = async (keys: string[]) => {
		try {
			for (const key of keys) {
				await write.mutateAsync({ paneId, data: key });
				await new Promise((resolve) => setTimeout(resolve, 250));
			}
		} catch (error) {
			toast.error(error instanceof Error ? error.message : String(error));
		}
		for (const ms of [300, 1000, 2500]) setTimeout(poke, ms);
		void screen.refetch();
	};
	// An answer to Claude's question or plan: as words when its menu is gone.
	const answerPrompt = async (keys: string[], text?: string) => {
		const { data } = await screen.refetch();
		await sendKeys(menuAnswerKeys(data?.text ?? "", keys, text));
	};
	// A screen menu pick: the arrows, then Enter only once the screen shows the
	// cursor on the picked row. Enter on the wrong row of the folder-trust
	// dialog is "No, exit", which ended the session.
	const pickScreenMenu = async (menu: ScreenMenu, target: number) => {
		const keys = menuKeys(menu, target);
		const arrows = keys.slice(0, -1);
		try {
			for (const key of arrows) {
				await write.mutateAsync({ paneId, data: key });
				await new Promise((resolve) => setTimeout(resolve, 250));
			}
			let reached = arrows.length === 0;
			for (let tries = 0; !reached && tries < 8; tries++) {
				const { data } = await screen.refetch();
				reached = !!data?.text && cursorReached(data.text, menu, target);
				if (!reached) await new Promise((resolve) => setTimeout(resolve, 250));
			}
			if (!reached) {
				toast.error(
					`The terminal didn't move to "${menu.options[target]}", so Odin didn't press Enter. Pick it in Terminal View.`,
				);
				return false;
			}
			await write.mutateAsync({ paneId, data: "\r" });
		} catch (error) {
			toast.error(error instanceof Error ? error.message : String(error));
			return false;
		}
		for (const ms of [300, 1000, 2500]) setTimeout(poke, ms);
		void screen.refetch();
		return true;
	};
	const prompt = onShowTerminal ? asking(items) : null;
	// Menus the transcript never sees, read off the live screen.
	const screen = electronTrpc.terminal.readScreen.useQuery(
		{ paneId },
		{ enabled: !!onShowTerminal && !prompt, refetchInterval: POLL_MS },
	);
	const screenText =
		onShowTerminal && !prompt && !rewriting ? screen.data?.text : null;
	// A remote session reaching the host: the transcript says nothing until it's there.
	const connecting = screenText ? remoteConnectLine(screenText) : undefined;
	// The helper gave up reconnecting and waits on a pick: no spinner, actions.
	const stopped = reconnectStopped(connecting);
	// Its connect steps, read off the screen: Claude drawn after the connect
	// line is connected; the pane ending, or Claude gone from it, after that is
	// disconnected.
	const host = useTabsStore((state) => state.panes[paneId]?.odinRemote);
	const hostEvent = useHostEvents((state) => state.byPane[paneId]);
	useEffect(() => {
		if (!host) return;
		const next = nextHostStep({
			last: hostEvent?.kind,
			connecting,
			screen: screenText,
			terminal: !!onShowTerminal,
		});
		if (next) useHostEvents.getState().mark(paneId, next, items.length);
	}, [
		host,
		hostEvent?.kind,
		connecting,
		screenText,
		onShowTerminal,
		paneId,
		items.length,
	]);
	const screenMenu = useMemo(
		() => (screenText ? parseScreenMenu(screenText) : null),
		[screenText],
	);
	const screenAside = useMemo(
		() => (screenText ? parseScreenAside(screenText) : null),
		[screenText],
	);
	const screenAuth = useMemo(
		() =>
			screenText && !screenMenu && !screenAside
				? parseScreenAuth(screenText)
				: null,
		[screenText, screenMenu, screenAside],
	);
	const screenDialog = useMemo(
		() =>
			screenText && !screenMenu && !screenAside && !screenAuth
				? parseScreenDialog(screenText)
				: null,
		[screenText, screenMenu, screenAside, screenAuth],
	);
	// A session stopped by a usage or spend limit stays stuck: Claude's limit
	// menu has nothing for a spend limit, so offer a restart, which comes back
	// on the API key when its fallback is on. Without a restart, open the menu.
	const lastItem = items.at(-1);
	const limitHit =
		!!onShowTerminal &&
		!working &&
		!screenMenu &&
		!screenAside &&
		lastItem?.kind === "text" &&
		LIMIT_HIT_RE.test(lastItem.text);
	// What you just sent, shown at once - Claude writes it to the transcript a
	// beat later, and that echo replaces it.
	const [pending, setPending] = useState<Sent[]>(
		() => carried.get(paneId) ?? [],
	);
	useEffect(() => {
		if (pending.length) carried.set(paneId, pending);
		else carried.delete(paneId);
	}, [paneId, pending]);
	useEffect(() => {
		pendingSetters.set(paneId, setPending);
		return () => {
			if (pendingSetters.get(paneId) === setPending)
				pendingSetters.delete(paneId);
		};
	}, [paneId]);
	useEffect(() => {
		setPending((list) => list.filter((sent) => !isEchoed(items, sent)));
	}, [items]);
	// The latest `!view` block gives the drawer its ▣ View button, and a new
	// one in a fresh reply opens the app right away: you started it to see it.
	useEffect(() => {
		const latest = latestView(items);
		if (!latest) return;
		const { screen: view, at } = latest;
		const known = useHostView.getState().byPane[paneId];
		if (view.port === known?.port && view.password === known?.password) return;
		if (at !== undefined && Date.now() - at < FRESH_VIEW_MS)
			showHostScreen(paneId, view);
		else
			useHostView.setState((state) => ({
				byPane: { ...state.byPane, [paneId]: view },
			}));
	}, [items, paneId]);
	// The turn began with your last message; "Working..." counts from it and
	// shows every step Claude has run since. The steps are open while Claude
	// works, so you watch them land; "Hide the steps" folds them for this turn,
	// and the next turn opens them again.
	const statusAt = useTabsStore((state) => state.panes[paneId]?.odinStatusAt);
	const workingSince = working ? statusAt : undefined;
	const sentStarts = (sent: Sent) =>
		!!onShowTerminal &&
		!sent.lost &&
		!onItsWay(sent, "") &&
		startsTurn({ text: sent.text, at: sent.id }, statusAt);
	// Its echo can land before the Start hook does: the row stays through that.
	const turnStarting =
		pending.some(sentStarts) ||
		(!!onShowTerminal &&
			lastItem?.kind === "user" &&
			startsTurn(lastItem, statusAt));
	const turn = useMemo(
		() =>
			currentTurn(
				items,
				!pending.some((sent) => !sent.lost) &&
					!turnNotRecorded(items, workingSince),
			),
		[items, pending, workingSince],
	);
	const [hiddenTurn, setHiddenTurn] = useState<string | null>(null);
	const showSteps = hiddenTurn !== turn.id;
	const liveSteps = useLiveSteps(
		turn,
		working ? screenText : null,
		screen.dataUpdatedAt,
	);
	// The lines as one reply, each paragraph once: the same words twice on
	// screen are one line scrolled.
	const liveLines = liveSteps.filter((step) => step.kind === "text");
	const liveText = [...new Set(liveLines.map((step) => step.text))].join(
		"\n\n",
	);
	const liveAt = liveLines[0]?.at;
	const liveCommand = liveSteps.findLast((step) => step.kind === "tool");
	const waitingOnShell = !turnStarting && turnLeftShell(screenText);
	// Not mid-turn or queued: Claude writes a queued message only when it takes it.
	// Not while it waits for the host either: it hasn't been typed yet.
	const expireLater = (id: number, text: string) => {
		const expire = () =>
			workingRef.current ||
			waitingIds.has(id) ||
			yourQueued(queuedRef.current).some((queuedText) =>
				queuedText.includes(text),
			)
				? setTimeout(expire, 30_000)
				: setPending((list) =>
						list.filter((sent) => sent.id !== id || sent.lost),
					);
		setTimeout(expire, 30_000);
	};
	// Marked Not delivered, then found in Claude's queue: it took it after all.
	// biome-ignore lint/correctness/useExhaustiveDependencies: expireLater is new every render
	useEffect(() => {
		const found = queuedAfterAll(pending, queued);
		if (!found.length) return;
		setPending((list) =>
			list.map((sent) =>
				found.includes(sent) ? { ...sent, lost: false } : sent,
			),
		);
		for (const sent of found) expireLater(sent.id, sent.text);
	}, [pending, queued]);
	// Carried in from the view that sent them: its timers died with it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: once, on mount
	useEffect(() => {
		for (const sent of carried.get(paneId) ?? [])
			expireLater(sent.id, sent.text);
	}, []);
	const onSent = (
		message: string,
		previews?: Preview[],
		onHost = false,
	): SentHandle => {
		// As its row will read: without the dismissal note it carries to Claude.
		const text = withoutWrapping(message);
		const id = Date.now();
		pinnedRef.current = true;
		// A /btw never reaches the transcript - its answer card shows it instead,
		// and a bubble waiting on an echo would read "Not delivered".
		if (/^\/btw\s/.test(text)) return NO_HANDLE;
		if (opensTerminalScreen(text)) {
			toast.info(
				`${text.trim()} opens in the session's terminal - finish it there`,
			);
			if (text.trim() === "/login" && !noTerminal) onShowTerminal?.();
			return NO_HANDLE;
		}
		const seen = new Set(
			itemsRef.current.flatMap((item) =>
				item.kind === "user" ? [item.id] : [],
			),
		);
		setPending((list) => [...list, { id, text, previews, seen }]);
		// Read from the view showing the pane now: this one may be gone by then.
		const taken = () => {
			if (takenBack.has(id)) return true;
			const view = liveViews.get(paneId);
			return arrived(
				(view?.items ?? itemsRef).current,
				(view?.queued ?? queuedRef).current,
				{ text, seen },
			);
		};
		// Claude takes a moment to write it; look again a few times meanwhile.
		for (const ms of [150, 500, 1000]) setTimeout(poke, ms);
		// Claude logs a message the moment it takes it, as a turn or queued
		// mid-turn. Nothing by now: it never got there, and the bubble says so
		// instead of waiting on a turn that isn't coming. Not for `onSend` or a
		// resume, which bring a dead PTY back first, or before a transcript loaded.
		// A remote session's reply: `deliverOnHost` says, once it's typed.
		// Lost: quit Claude and reopen the conversation with this message as
		// its opening one, once per pane in two minutes so a session that
		// keeps dropping messages doesn't restart in a loop. Not with pasted
		// attachments: the text alone would drop them. True when it restarted.
		const autoRestart = (): boolean => {
			const restart = onRestartRef.current;
			if (
				!restart ||
				previews?.length ||
				autoRestarted.has(paneId) ||
				// No view reads the transcript: whether Claude took it is unknown.
				!liveViews.has(paneId) ||
				taken()
			)
				return false;
			autoRestarted.add(paneId);
			setTimeout(() => autoRestarted.delete(paneId), 120_000);
			setPending((list) => list.filter((sent) => sent.id !== id));
			// Only while this session is still the one on screen: the restart of
			// a session you moved off is not news on the one you are reading.
			if (shownRef.current)
				toast.info(
					"The session never took your message - restarting the session to resend it",
				);
			restart(text);
			return true;
		};
		if (!onHost && !onSend && !onResumeRef.current)
			setTimeout(() => {
				if (itemsRef.current.length === 0) return;
				if (autoRestart()) return;
				setPending((list) =>
					list.map((sent) =>
						sent.id === id && !taken() ? { ...sent, lost: true } : sent,
					),
				);
			}, 10_000);
		expireLater(id, text);
		const mark = (change: Partial<Sent>) => {
			const apply = (list: Sent[]) =>
				list.map((sent) => (sent.id === id ? { ...sent, ...change } : sent));
			const set = pendingSetters.get(paneId);
			if (set) set(apply);
			else {
				const list = carried.get(paneId);
				if (list) carried.set(paneId, apply(list));
			}
		};
		return {
			arrived: taken,
			restart: () => itemsRef.current.length > 0 && autoRestart(),
			waiting: (on) => {
				if (on) waitingIds.add(id);
				else waitingIds.delete(id);
				mark({ waiting: on, copying: false, lost: false });
				if (!on) for (const ms of [500, 1500, 3000]) setTimeout(poke, ms);
			},
			lost: () => {
				waitingIds.delete(id);
				// No transcript yet: nothing to tell a lost message from a slow one.
				mark({
					lost: itemsRef.current.length > 0,
					waiting: false,
					copying: false,
				});
			},
			copying: (attached) => {
				// Not typed yet: the bubble must not expire while this takes.
				waitingIds.add(id);
				if (attached) mark({ copying: true });
			},
			drop: () => {
				waitingIds.delete(id);
				const set = pendingSetters.get(paneId);
				set?.((list) => list.filter((sent) => sent.id !== id));
			},
			holdForMove: (held) => {
				waitingIds.add(id);
				mark({ waiting: true, moving: true });
				holdForMove(paneId, {
					text: held,
					sent: () => {
						waitingIds.delete(id);
						mark({ waiting: false });
					},
					lost: () => {
						waitingIds.delete(id);
						mark({ lost: true, waiting: false });
					},
				});
			},
		};
	};
	const itemsRef = useRef(items);
	itemsRef.current = items;
	const queuedRef = useRef(queued);
	queuedRef.current = queued;
	useEffect(() => {
		const view = { items: itemsRef, queued: queuedRef };
		liveViews.set(paneId, view);
		return () => {
			if (liveViews.get(paneId) === view) liveViews.delete(paneId);
		};
	}, [paneId]);
	const workingRef = useRef(working);
	workingRef.current = working;
	const onSentRef = useRef(onSent);
	onSentRef.current = onSent;
	const onShellDoneRef = useRef(onShellDone);
	onShellDoneRef.current = onShellDone;
	// A ref, like onShellDone: the board passes a new function every render,
	// and as a dependency it remade runCommand, which every reply row takes,
	// so the whole conversation re-rendered on each board render.
	const onShellStartedRef = useRef(onShellStarted);
	onShellStartedRef.current = onShellStarted;
	// Stable, so the memoized rows don't all re-render on every poll.
	// A ref, so a fresh arrow from the drawer doesn't re-render every message.
	const onResumeRef = useRef(onResumeWith);
	onResumeRef.current = onResumeWith;
	const onRestartRef = useRef(onRestart);
	onRestartRef.current = onRestart;
	// False once this view is gone: you moved to another session.
	const shownRef = useRef(true);
	useEffect(() => {
		shownRef.current = true;
		return () => {
			shownRef.current = false;
		};
	}, []);
	const sendToClaude = useCallback(
		(message: string) => {
			const text = withDismissals(paneId, message);
			if (isMoving(paneId)) {
				onSentRef.current(text, undefined, true).holdForMove(text);
				return;
			}
			if (onResumeRef.current) {
				onSentRef.current(text);
				onResumeRef.current(text);
				return;
			}
			const fail = (error: unknown) =>
				toast.error(error instanceof Error ? error.message : String(error));
			if (useTabsStore.getState().panes[paneId]?.odinRemote) {
				const handle = onSentRef.current(text, undefined, true);
				return deliverOnHost(
					paneId,
					{
						...handle,
						line: promptLine(text),
						type: () => typeIntoClaude(write.mutateAsync, paneId, text),
					},
					hostDeps(paneId),
				).catch((error) => {
					handle.lost();
					fail(error);
				});
			}
			onSentRef.current(text);
			return typeIntoClaude(write.mutateAsync, paneId, text).catch(fail);
		},
		[paneId, write.mutateAsync],
	);
	const tui: Tui = {
		...hostDeps(paneId),
		read: hostDeps(paneId).readScreen,
		write: (data) => write.mutateAsync({ paneId, data }),
	};
	// Changes a message you sent (null: deletes it): Claude's own /rewind takes
	// the conversation back to before it, then the new words go as a message.
	const rewriteRef = useRef<ItemViewProps["onRewrite"]>(undefined);
	rewriteRef.current = async (id, text) => {
		const index = items.findIndex((item) => item.id === id);
		const item = items[index];
		if (item?.kind !== "user") return;
		const later = items
			.slice(index + 1)
			.flatMap((other) =>
				other.kind === "user" && other.at && !other.shell ? [other.text] : [],
			);
		setRewriting(true);
		try {
			if (!(await rewindTo(tui, item.text, later))) {
				toast.error(
					"Couldn't go back to that message, so nothing changed. Type /rewind in Terminal View to pick it there.",
				);
				return;
			}
			const gone = { from: id, to: allItems.at(-1)?.id ?? id };
			deletedIn.set(paneId, gone);
			setDeleted(gone);
			if (text) await sendToClaude(text);
		} catch (error) {
			toast.error(error instanceof Error ? error.message : String(error));
		} finally {
			setRewriting(false);
		}
	};
	const rewrite = useCallback(
		(id: string, text: string | null) => rewriteRef.current?.(id, text),
		[],
	);
	// The same for a message Claude still holds in its queue. It gives back the
	// whole queue at once, so the others go in again, in their order.
	const rewriteQueued = async (target: string, changed: string | null) => {
		const held = yourQueued(queued);
		const seen = new Set(items.map((item) => item.id));
		setRewriting(true);
		try {
			await takeBackQueue(tui);
			for (let waited = 0; waited < 5_000; waited += 250) {
				poke();
				await tui.sleep(250);
				if (yourQueued(queuedRef.current).length === 0) break;
			}
			if (yourQueued(queuedRef.current).length > 0) {
				toast.error("Couldn't take that message back - it is still queued");
				return;
			}
			// The turn can end meanwhile, and Claude takes what it held.
			const taken = itemsRef.current.flatMap((item) =>
				item.kind === "user" && !seen.has(item.id) ? [item.text] : [],
			);
			const left = held.filter((text) => !taken.includes(text));
			const back = pending.filter((sent) =>
				left.some((text) => text.includes(sent.text)),
			);
			for (const sent of back) takenBack.add(sent.id);
			setPending((list) => list.filter((sent) => !takenBack.has(sent.id)));
			const index = left.indexOf(target);
			if (index < 0) toast.info("Odin had already started on that message");
			for (const [i, text] of left.entries()) {
				const words = i === index ? changed : text;
				if (!words) continue;
				await sendToClaude(
					i !== index && sentAsBash.has(text) ? `!${text}` : words,
				);
			}
		} catch (error) {
			toast.error(error instanceof Error ? error.message : String(error));
		} finally {
			setRewriting(false);
		}
	};
	// The queue goes in again as text: with a pasted image in it, that would
	// lose the image.
	const canTakeBack =
		!!onShowTerminal &&
		!noTerminal &&
		!onSend &&
		!rewriting &&
		!queued.some((text) => /\[Image #\d+\]/.test(text)) &&
		!pending.some((sent) => sent.previews?.length);
	const rewindableIds = useMemo(() => rewindable(items), [items]);
	const runInClaude = useCallback(
		(command: string) => runInClaudePrompt(write.mutateAsync, paneId, command),
		[paneId, write.mutateAsync],
	);
	// A `!local` block runs on this computer, in the session's Shell, which then
	// shows; the rest go to Claude. Once it ends its output goes to Claude, and
	// the drawer goes back to the chat if it still shows this session - the
	// board checks that: the open Shell has unmounted this view by then. A run
	// with no session to run in says so, rather than the button claiming it
	// started.
	const runCommand = useCallback(
		(command: string, unattended = false) =>
			runSessionCommand({
				paneId,
				workspaceId,
				command,
				unattended,
				runInClaude,
				sendToClaude,
				onShellStarted: () => onShellStartedRef.current?.("local"),
				onShellDone: () => onShellDoneRef.current?.(),
			}),
		[paneId, workspaceId, runInClaude, sendToClaude],
	);
	// Your click on a command's Run button is your approval of that command.
	const runApproved = useCallback(
		(command: string) => {
			gsdApproved.add(`${paneId}:${command}`);
			return runCommand(command);
		},
		[paneId, runCommand],
	);
	const doItem = useCallback(
		(item: string, number: number, approve: boolean, answer?: string) => {
			sendToClaude(
				approve
					? `Approved - go ahead with action item ${number}: ${item}`
					: answer !== undefined
						? `Action item ${number} (${item}): ${answer}`
						: `Do action item ${number} for me: ${item}`,
			);
		},
		[sendToClaude],
	);
	// "Do all" is your click on every Run button of the card at once, and
	// Autopilot then runs them, and Claude's retries, without waiting on you.
	const doAll = useCallback(
		(message: string, commands: string[]) => {
			for (const command of commands) gsdApproved.add(`${paneId}:${command}`);
			useDangerMode.getState().toggle(paneId, true);
			sendToClaude(message);
		},
		[paneId, sendToClaude],
	);
	const localRanIds = useMemo(() => {
		const sent = items.flatMap((item) =>
			item.kind === "user" ? [item.text] : [],
		);
		return new Set(
			items.flatMap((item) =>
				item.kind === "text" &&
				item.text.includes("!local") &&
				localCommandsRan(item.text, sent)
					? [item.id]
					: [],
			),
		);
	}, [items]);
	const lastText = items.findLast(
		(item): item is Extract<Item, { kind: "text" }> => item.kind === "text",
	);
	// Autopilot: once a turn ends, the reply's `!` blocks run one after
	// another without a click, then their output goes to Claude in one
	// message so it carries on. A `!local` run is awaited before the next;
	// a `!` one typed into Claude gets a short pause instead, as the chat
	// can't see it end. Each reply runs once, and only while it is still the
	// last thing in the session - one you already answered or ran stays put.
	const danger = useDangerMode((state) => !!state.on[paneId]);
	// A card you dragged to Idle stays there: Autopilot tells it nothing until
	// you move it out, as the CI and conflict wakes and group notes already do.
	const parked = useTabsStore((state) => !!state.panes[paneId]?.odinParked);
	// What Autopilot is doing right now, for its red line: the command it
	// runs and since when, or where it stopped.
	const [dangerStep, setDangerStep] = useState<DangerStep | null>(null);
	// A new turn moves past where it stopped.
	useEffect(() => {
		if (working) setDangerStep((now) => (now?.stopped ? null : now));
	}, [working]);
	const lastItemId = items.at(-1)?.id;
	// Turned off, it stops right away: the turn Odin started is interrupted
	// and the command it runs gets Ctrl+C. Only once Odin told Claude
	// something - a turn of your own that it never touched runs on.
	const onStopRef = useRef(onStop);
	onStopRef.current = onStop;
	const dangerStepRef = useRef(dangerStep);
	dangerStepRef.current = dangerStep;
	const wasDanger = useRef(danger);
	// biome-ignore lint/correctness/useExhaustiveDependencies: the switch going off is the trigger
	useEffect(() => {
		const was = wasDanger.current;
		wasDanger.current = danger;
		if (!was || danger || !onShowTerminal) return;
		const step = dangerStepRef.current;
		const shell = useTabsStore.getState().panes[paneId]?.odinNamedShells?.local;
		if (step && !step.stopped && shell)
			void electronTrpcClient.terminal.write
				.mutate({ paneId: shell, data: "\x03" })
				.catch(() => {});
		setDangerStep(null);
		if (!gsdTold.has(paneId)) return;
		if (onStopRef.current) onStopRef.current();
		else
			void interruptClaude(
				write.mutateAsync,
				electronTrpcClient.terminal.readScreen.query,
				paneId,
			);
	}, [danger]);
	useEffect(() => {
		if (!danger) {
			gsdTold.delete(paneId);
			gsdPushes.delete(paneId);
			for (const refused of gsdRefused)
				if (refused.startsWith(`${paneId}:`)) gsdRefused.delete(refused);
			gsdQuestioned.delete(paneId);
		}
		if (!danger || parked || working || !onShowTerminal || !lastText) return;
		if (lastItemId !== lastText.id) return;
		const key = `${paneId}:${lastText.id}`;
		if (dangerRan.has(key)) return;
		markDangerRan(key);
		// What the settings don't let Autopilot do is never run: those commands
		// keep their buttons, and Claude is told to leave them to you.
		const allow = gsdAllow();
		// A command you already ran yourself is approved: only what Autopilot
		// never does still holds it, and the reviewer is not asked about it.
		const approved = (command: string) =>
			gsdApproved.has(`${paneId}:${command}`);
		const heldWhy = (command: string) =>
			gsdHeld(
				localCommand(command) ?? command,
				approved(command) ? GSD_ALLOW_ALL : allow,
			);
		// What you said yourself, newest last: the reviewer reads it for what you
		// asked for or approved.
		const own = itemsRef.current
			.flatMap((item) =>
				item.kind === "user" && !item.shell && isOwnMessage(item.text)
					? [item.text]
					: [],
			)
			.filter(Boolean);
		// You said something since the last hold: it may be your go-ahead, so
		// what was held is looked at again.
		// Odin's own memory of what it told Claude is gone after a restart, and
		// every session then got its last push again: the session's messages
		// say it too. Held commands count since you last spoke, like the set.
		const sent = itemsRef.current.flatMap((item) =>
			item.kind === "user" && !item.shell ? [item.text] : [],
		);
		const told = sent.filter(isGsdMessage);
		const toldSince = sent.slice(
			sent.findLastIndex((text) => !isGsdMessage(text)) + 1,
		);
		if (gsdSaid.get(paneId) !== own.length) {
			gsdSaid.set(paneId, own.length);
			for (const refused of gsdRefused)
				if (refused.startsWith(`${paneId}:`)) gsdRefused.delete(refused);
		}
		// One held before stays with its button: not judged or reported again,
		// until you run it yourself - then it is approved, and runs.
		const written = autoRunCommands(lastText.text).filter(
			(command) =>
				approved(command) ||
				!(
					gsdRefused.has(`${paneId}:${command}`) ||
					gsdSent.held(toldSince, command)
				),
		);
		// One your settings hold still runs when you asked for it yourself: the
		// reviewer reads your messages for that. What Autopilot never does is not asked.
		const heldNow = (command: string) =>
			own.length
				? gsdNever(localCommand(command) ?? command)
				: heldWhy(command);
		const commands = written.filter((command) => !heldNow(command));
		const held = written.filter(heldNow).map((command) => {
			gsdRefused.add(`${paneId}:${command}`);
			return `- \`${command}\`: ${heldNow(command)}`;
		});
		const heldNote = held.length
			? `Autopilot did not run these, and won't:\n${held.join("\n")}\nLeave each as an action item for me, its command still in its own \`!\` or \`!local\` block so I get its Run button (not a plain code block), and go on with the rest.`
			: "";
		if (!commands.length) {
			// The turn stopped on action items Claude can still move: Odin
			// hands them back itself instead of trusting Claude to remember
			// the brief. A few times in a row at most, so a reply that never
			// changes can't loop forever.
			// Exact text alone would question a reworded item again, and Claude
			// would redo the same checks.
			const items = [
				...gsdOpen(lastText.text, allow),
				...gsdYouOnly(lastText.text, allow),
			];
			if (gsdQuestioned.delete(paneId) || gsdSent.handed(sent.at(-1) ?? ""))
				for (const item of items) gsdAsked.add(`${paneId}:${item}`);
			const asked = (item: string) =>
				gsdAsked.has(`${paneId}:${item}`) || gsdSent.item(told, item);
			// The turn answered a question of yours: its items wait for you.
			const answered = isOwnQuestion(sent.at(-1) ?? "");
			const mine = answered ? [] : items.filter((item) => !asked(item));
			const push = [
				heldNote,
				answered ? null : gsdPush(lastText.text, allow, asked),
			]
				.filter(Boolean)
				.join("\n\n");
			const pushes = gsdPushes.get(paneId) ?? 0;
			if (!push) gsdPushes.delete(paneId);
			if (push && pushes < GSD_PUSH_MAX) {
				gsdPushes.set(paneId, pushes + 1);
				for (const item of mine) gsdAsked.add(`${paneId}:${item}`);
				if (mine.length) gsdQuestioned.add(paneId);
				gsdTold.add(paneId);
				sendToClaude(push);
				if (held.length)
					setDangerStep({
						text: `held back ${held.length === 1 ? "a command" : `${held.length} commands`} its settings don't allow - run ${held.length === 1 ? "it" : "them"} from the reply yourself`,
						since: Date.now(),
						stopped: true,
					});
				return;
			}
			if (push)
				setDangerStep({
					text: `The session stopped on the same things ${GSD_PUSH_MAX} times in a row, so Odin stopped handing them back. Tell it what's next.`,
					since: Date.now(),
					stopped: true,
				});
			else if (hasOpenItems(lastText.text))
				setDangerStep({
					text: GSD_LEFT_FOR_YOU,
					since: Date.now(),
					stopped: true,
				});
			return;
		}
		gsdPushes.delete(paneId);
		void (async () => {
			// Straight to the reviewer: what it won't let run alone waits for you,
			// and no verdict is no run.
			// It reads your own latest messages too: an action you asked for there runs.
			const unjudged = commands.filter(
				(command) => !approved(command) || heldWhy(command),
			);
			const said = own.slice(-10);
			const judging: Promise<Record<number, string> | Error> = unjudged.length
				? electronTrpcClient.terminal.judgeGsdCommands
						.mutate({
							commands: unjudged,
							allow,
							reply: lastText.text,
							said,
							held: unjudged.map(heldWhy),
						})
						.catch((error: unknown) =>
							error instanceof Error ? error : new Error(String(error)),
						)
				: Promise.resolve({});
			if (!useDangerMode.getState().on[paneId]) {
				setDangerStep(null);
				return;
			}
			setDangerStep({
				text: "its reviewer is checking the commands",
				since: Date.now(),
			});
			const judged = await judging;
			if (judged instanceof Error) {
				toast.error(
					`Autopilot ran nothing: its reviewer couldn't check the commands (${judged.message})`,
				);
				setDangerStep({
					text: `ran nothing: its reviewer couldn't check the commands (${judged.message}). Run them from the reply yourself.`,
					since: Date.now(),
					stopped: true,
				});
				return;
			}
			// The reviewer numbered only what it was asked about.
			const verdict = new Map(
				unjudged.flatMap((command, index) =>
					judged[index] ? [[command, judged[index]] as const] : [],
				),
			);
			const refused = commands.flatMap((command) => {
				if (!verdict.has(command)) return [];
				gsdRefused.add(`${paneId}:${command}`);
				return [
					`- \`${command}\`: its reviewer held it - ${verdict.get(command)}`,
				];
			});
			const outputs: string[] = [
				...(heldNote ? [heldNote] : []),
				...(refused.length
					? [
							`Autopilot did not run these, and won't:\n${refused.join("\n")}\nLeave each as an action item for me, its command still in its own \`!\` or \`!local\` block so I get its Run button (not a plain code block), and go on with the rest.`,
						]
					: []),
			];
			for (const [index, command] of commands.entries()) {
				if (!useDangerMode.getState().on[paneId]) {
					setDangerStep(null);
					return;
				}
				if (verdict.has(command)) continue;
				const step = `${index + 1} of ${commands.length}`;
				try {
					const local = localCommand(command);
					setDangerStep({
						text: `Running ${step}${local ? " on your computer" : ""}: ${local ?? command.replace(/^!\s*/, "")}`,
						since: Date.now(),
					});
					if (!local) {
						await runCommand(command, true);
						if (!downloadPath(command))
							await new Promise((resolve) => setTimeout(resolve, 1_500));
						continue;
					}
					const run = await electronTrpcClient.terminal.startLocalRun.mutate({
						command: local,
						unattended: true,
					});
					if (
						!(await runInSessionShell(
							paneId,
							workspaceId,
							run.command,
							"local",
						))
					)
						throw new Error("Odin couldn't find this session's Shell.");
					onShellStartedRef.current?.("local");
					// Nobody is here to answer it: a run that goes quiet gets Ctrl+C,
					// and its Shell closed if that doesn't end it.
					const shell = () =>
						useTabsStore.getState().panes[paneId]?.odinNamedShells?.local;
					const result = await localRunEnd(run.id, (kill) => {
						const pane = shell();
						if (!pane) return;
						if (kill) useTabsStore.getState().removePane(pane);
						else
							void electronTrpcClient.terminal.write
								.mutate({ paneId: pane, data: "\x03" })
								.catch(() => {});
					});
					if (!result) throw new Error(`\`${local}\` never ended.`);
					outputs.push(
						(result.quiet
							? `Autopilot stopped the command below: it printed nothing for ${QUIET_STOP_MS / 60_000} minutes, so it was most likely waiting for input nobody is here to give. Run it another way that needs no input, or go on without it.\n\n`
							: "") + localRunMessage(local, result),
					);
				} catch (error) {
					const why = error instanceof Error ? error.message : String(error);
					toast.error(`Autopilot stopped: ${why}`, huginnToast());
					setDangerStep({
						text: `Stopped at ${step}: ${why}`,
						since: Date.now(),
						stopped: true,
					});
					outputs.push(`Autopilot couldn't run \`${command}\`: ${why}`);
					break;
				}
			}
			onShellDoneRef.current?.();
			setDangerStep((now) => (now?.stopped ? now : null));
			// Turned off during the last command: its output is not sent.
			if (!useDangerMode.getState().on[paneId]) return;
			gsdTold.add(paneId);
			sendToClaude([...outputs, GSD_RAN].join("\n\n"));
		})();
	}, [
		danger,
		parked,
		working,
		onShowTerminal,
		lastText,
		lastItemId,
		paneId,
		workspaceId,
		runCommand,
		sendToClaude,
	]);
	// A turn that ended with no reply to act on - cut short, or its last step a
	// tool call - would leave Autopilot waiting forever: after a quiet spell
	// Odin tells Claude to carry on. Counted with the other pushes, so a
	// session that keeps stopping is left alone after a few.
	const lastKind = items.at(-1)?.kind;
	const waitingOnMenu = !!prompt || !!screenMenu || !!screenDialog;
	const sending = pending.some((sent) => !sent.lost);
	// /rewind needs Claude at its prompt with nothing on its way to it.
	const canRewrite =
		!!onShowTerminal &&
		!noTerminal &&
		!onSend &&
		!working &&
		!rewriting &&
		!waitingOnMenu &&
		!sending &&
		yourQueued(queued).length === 0;
	// A reply Autopilot already went through and left items on says so, also
	// in a chat opened after the background runner handled it.
	const leftForYou =
		danger &&
		!working &&
		!sending &&
		!!lastText &&
		lastItemId === lastText.id &&
		dangerRan.has(`${paneId}:${lastText.id}`) &&
		hasOpenItems(lastText.text);
	useEffect(() => {
		if (!danger || parked || working || !onShowTerminal || !lastItemId) return;
		if (lastKind === "text" || waitingOnMenu || sending) return;
		const key = `${paneId}:${lastItemId}:quiet`;
		if (dangerRan.has(key)) return;
		const timer = setTimeout(() => {
			if (!useDangerMode.getState().on[paneId]) return;
			markDangerRan(key);
			const pushes = gsdPushes.get(paneId) ?? 0;
			if (pushes >= GSD_PUSH_MAX) {
				setDangerStep({
					text: `The session stopped without a reply ${GSD_PUSH_MAX} times in a row, so Odin stopped telling it to carry on. Tell it what's next.`,
					since: Date.now(),
					stopped: true,
				});
				return;
			}
			gsdPushes.set(paneId, pushes + 1);
			gsdTold.add(paneId);
			sendToClaude(
				"Autopilot: your turn ended without a reply, and nobody is here. Carry on from where you stopped and finish the job.",
			);
		}, GSD_QUIET_MS);
		return () => clearTimeout(timer);
	}, [
		danger,
		parked,
		working,
		onShowTerminal,
		lastItemId,
		lastKind,
		waitingOnMenu,
		sending,
		paneId,
		sendToClaude,
	]);
	// What Autopilot can't answer for you, for its red line: a check its
	// settings hold back, a menu with no Yes, or a dialog Odin can't read.
	const gsdYes = screenMenu
		? screenMenu.options.findIndex((option) => /^yes\b/i.test(option))
		: -1;
	const gsdHeldCheck = screenMenu
		? gsdHeld(screenMenu.title, gsdAllow())
		: null;
	const gsdWaits = !danger
		? null
		: screenMenu
			? gsdHeldCheck
				? `a check in the terminal waits for you - ${gsdHeldCheck}. Answer it above.`
				: gsdYes < 0
					? "the terminal asks something with no Yes to pick. Answer it above."
					: null
			: screenDialog
				? "the terminal asks something Odin can't read. Answer it in Terminal View."
				: null;
	// When the screen last changed: a working Claude redraws its timer every
	// second, so a still screen means it waits on something.
	const [screenMovedAt, setScreenMovedAt] = useState(Date.now());
	// biome-ignore lint/correctness/useExhaustiveDependencies: the screen and the transcript are the triggers
	useEffect(() => setScreenMovedAt(Date.now()), [screenText, lastItemId]);
	// Autopilot answers Claude's own menus too, as nobody is there to: a
	// question gets its first option (the one Claude recommends), a plan is
	// approved, and a yes/no check (a permission, folder trust) gets its Yes.
	// biome-ignore lint/correctness/useExhaustiveDependencies: sendKeys and pickScreenMenu are new each render; each menu is answered once
	useEffect(() => {
		if (!danger) return;
		const answer = (key: string) => {
			if (gsdAnswered.has(`${paneId}:${key}`)) return false;
			gsdAnswered.add(`${paneId}:${key}`);
			return true;
		};
		if (prompt) {
			if (!answer(prompt.id)) return;
			const questions = (
				Array.isArray(prompt.input.questions) ? prompt.input.questions : []
			) as Question[];
			const plan = prompt.name !== "AskUserQuestion";
			const first = questions.map(() => [0]);
			void answerPrompt(
				plan ? ["1"] : answerKeys(questions, first),
				plan ? "I approve the plan. Go ahead." : answerText(questions, first),
			);
			toast.info(
				plan
					? "Autopilot approved Odin's plan"
					: "Autopilot answered Odin's question with its first option",
			);
		} else if (
			screenMenu &&
			// The Yes is not always first: "No, exit" leads the folder-trust menu.
			gsdYes >= 0 &&
			// A check for something the settings don't allow waits for you.
			!gsdHeldCheck
		) {
			if (!answer(`${screenMenu.title}\n${screenMenu.options.join("\n")}`))
				return;
			void pickScreenMenu(screenMenu, gsdYes);
			toast.info(
				`Autopilot answered "${screenMenu.options[gsdYes]}"`,
				huginnToast(),
			);
		}
	}, [danger, paneId, prompt, screenMenu]);
	// It goes off with the session.
	useEffect(() => {
		if (danger && !onShowTerminal) useDangerMode.getState().end(paneId);
	}, [danger, onShowTerminal, paneId]);
	const lastTextId = lastText?.id;
	// A signed-out Claude, or a /login typed in the reply box: the sign-in
	// shows under the conversation, on a live session and on an ended one.
	const signedOut =
		!working && !resuming && !!lastText && needsClaudeLogin(lastText.text);
	const [loginAsked, setLoginAsked] = useState(0);
	const customCommand = useClaudeCommand((s) => s.commands.length > 0);
	/** Takes a typed /login; false when it goes to Claude's terminal as before. */
	const startLogin = (): boolean => {
		if (customCommand && !host) return false;
		pinnedRef.current = true;
		setLoginAsked((count) => count + 1);
		return true;
	};
	// The brief's TL;DR of the latest reply. Asked for once the turn is over -
	// mid-turn the latest reply is a moving target - and shown only while the
	// brief read this very reply: a newer one makes it a wrong TL;DR, so the
	// card waits for the brief that catches up.
	const { data: brief } = electronTrpc.terminal.summarizeClaudeSession.useQuery(
		{ sessionId: sessionId ?? "", settled: true },
		{
			enabled: !!sessionId && !!lastText && !working,
			retry: false,
			staleTime: 30_000,
			refetchInterval: (query) =>
				sameReply(lastText?.at, query.state.data?.replyAt) ? false : 15_000,
		},
	);
	// Measured without its ACTION ITEMS: those show in their own card.
	const fresh = freshTldr(
		lastText && { ...lastText, text: splitActionItems(lastText.text).body },
		brief,
	);
	// Whether it is shown is ItemView's call: only a reply taller than the view gets one.
	const tldr = shownTldr(fresh, { working, tldrOnly });
	// Agents repeat their ACTION ITEMS in every reply; show one card, on the
	// latest reply that has it, also while Claude works on the next one.
	const actionsId = lastActionsId(items);
	const earlierText = earlierCommandsText(items, actionsId);
	const shownItems = useMemo(() => withoutDraftCopies(items), [items]);
	const scrollRef = useRef<HTMLDivElement>(null);
	// Where you had scrolled up to in this session before you left it, until
	// the view is back there. Left at the bottom, there is none.
	const restoreRef = useRef(savedChatScroll(paneId));
	const restoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const pinnedRef = useRef(!restoreRef.current);
	const lastScrollTopRef = useRef(0);
	// Scrolled away from the latest message: the Scroll to bottom button shows.
	const [away, setAway] = useState(!!restoreRef.current);
	const toBottomKeys = useHotkeyDisplay("CHAT_TO_BOTTOM").text;
	// What was already there when the drawer opened shows still; only rows
	// that arrive after it animate in.
	const firstIdsRef = useRef<Set<string> | null>(null);
	if (firstIdsRef.current === null && items.length > 0)
		firstIdsRef.current = new Set(items.map((item) => item.id));
	// Follow new output only while you're at the bottom - scrolling up to read
	// shouldn't get yanked back every second.
	// biome-ignore lint/correctness/useExhaustiveDependencies: items/pending are the trigger - new rows change scrollHeight
	useEffect(() => {
		const el = scrollRef.current;
		if (el && pinnedRef.current) el.scrollTop = el.scrollHeight;
	}, [items, pending]);
	// Earlier rows land above what you're reading: keep it where it was, and
	// don't animate them in.
	const fromBottomRef = useRef<number | null>(null);
	const fetchEarlier = () => {
		const el = scrollRef.current;
		if (!el || !hasEarlier || fromBottomRef.current !== null) return;
		fromBottomRef.current = el.scrollHeight - el.scrollTop;
		void loadEarlier().then((loaded) => {
			if (!loaded) fromBottomRef.current = null;
		});
	};
	// A to-do saved from a reply jumps back to it: scroll there, loading
	// earlier turns until it is in the list, and flash it.
	const jumpTo = useReplyJump((s) => s.byPane[paneId]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: items is the trigger - an earlier load may bring the reply in
	useEffect(() => {
		const el = scrollRef.current;
		if (!jumpTo || !el) return;
		const row = el.querySelector<HTMLElement>(
			// A reply link names the transcript line; the row's id adds ":<block>".
			`[data-reply-id="${CSS.escape(jumpTo)}"], [data-reply-id^="${CSS.escape(jumpTo)}:"]`,
		);
		if (row) {
			useReplyJump.getState().clear(paneId);
			pinnedRef.current = false;
			row.scrollIntoView({ block: "start", behavior: "smooth" });
			row.classList.add("bg-primary/10");
			setTimeout(() => row.classList.remove("bg-primary/10"), 1500);
		} else if (hasEarlier) {
			if (fromBottomRef.current === null) {
				pinnedRef.current = false;
				fetchEarlier();
			}
		} else if (items.length > 0) {
			useReplyJump.getState().clear(paneId);
			toast("That reply is no longer in this conversation");
		}
	}, [jumpTo, items, hasEarlier]);
	// A window too short to scroll gives no scroll to load more on.
	// biome-ignore lint/correctness/useExhaustiveDependencies: items is the trigger - rows change scrollHeight
	useEffect(() => {
		const el = scrollRef.current;
		if (el && el.scrollHeight <= el.clientHeight) fetchEarlier();
	}, [items, hasEarlier]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: earlierLoads is the trigger - it bumps with the prepended rows
	useLayoutEffect(() => {
		const el = scrollRef.current;
		if (!el || fromBottomRef.current === null) return;
		el.scrollTop = el.scrollHeight - fromBottomRef.current;
		fromBottomRef.current = null;
		for (const item of items) firstIdsRef.current?.add(item.id);
	}, [earlierLoads]);
	// Back on a session you had scrolled up in: the row you were reading goes
	// where it was, whatever arrived below it meanwhile. A row from before the
	// loaded turns is loaded first; one that is gone opens the chat at its
	// bottom, as a new one does.
	// biome-ignore lint/correctness/useExhaustiveDependencies: items is the trigger - the row may arrive with an earlier load
	useLayoutEffect(() => {
		const el = scrollRef.current;
		const anchor = restoreRef.current;
		if (!el || !anchor || items.length === 0) return;
		// A link to a reply brought you here: that reply wins.
		if (jumpTo) {
			restoreRef.current = null;
			return;
		}
		const top = chatAnchorTop(chatRows(el), anchor);
		if (top !== null) {
			el.scrollTop = top;
			// Rows keep growing for a moment after they mount (markdown, code
			// blocks): the resize observer below holds the place through that.
			restoreTimerRef.current ??= setTimeout(() => {
				restoreRef.current = null;
			}, 1000);
		} else if (hasEarlier) fetchEarlier();
		else {
			restoreRef.current = null;
			pinnedRef.current = true;
			setAway(false);
			el.scrollTop = el.scrollHeight;
		}
	}, [items, hasEarlier]);
	// Rows also grow after they mount (code blocks, images, markdown), so a
	// switched-to session would stop short of the bottom; follow that too.
	const contentRef = useRef<HTMLDivElement>(null);
	const rootRef = useRef<HTMLDivElement>(null);
	const find = useChatFind({
		root: rootRef,
		content: contentRef,
		scroll: scrollRef,
		trigger: items,
		onReveal: () => {
			pinnedRef.current = false;
			restoreRef.current = null;
		},
	});
	useEffect(() => {
		const el = scrollRef.current;
		const content = contentRef.current;
		if (!el || !content) return;
		const observer = new ResizeObserver(() => {
			const anchor = restoreRef.current;
			const top = anchor && chatAnchorTop(chatRows(el), anchor);
			if (pinnedRef.current) el.scrollTop = el.scrollHeight;
			else if (typeof top === "number") el.scrollTop = top;
		});
		observer.observe(content);
		return () => observer.disconnect();
	}, []);
	// A live session whose first prompt hasn't reached the transcript yet: the
	// file doesn't exist ("Not on disk yet") or holds no turn so far.
	// Claude's PreCompact hook marked the start; the boundary it writes when
	// done ends it.
	const compactStart = useCompacting((state) => state.since[paneId]);
	const compactingSince =
		compactStart !== undefined &&
		!items.some(
			(item) => item.kind === "compact" && (item.at ?? 0) >= compactStart,
		)
			? compactStart
			: null;
	// The hook's mark is dropped by any later hook or a reload: the screen
	// still says it.
	const compacting =
		compactingSince !== null ||
		(!!screenText && compactingOnScreen(screenText));
	// A chat on screen runs Autopilot itself, so the background one steps aside.
	useEffect(() => {
		if (headless || !onShowTerminal) return;
		useOpenChats.getState().open(paneId, true);
		return () => useOpenChats.getState().open(paneId, false);
	}, [headless, onShowTerminal, paneId]);
	if (headless) return null;
	const starting =
		!!onShowTerminal &&
		!screenMenu &&
		items.length === 0 &&
		pending.length === 0 &&
		yourQueued(queued).length === 0 &&
		(!missing || missing.startsWith("Not on disk yet"));
	return (
		<MoveHere.Provider value={onMoveHere}>
			{/* biome-ignore lint/a11y/noStaticElementInteractions: Page Up/Down from the composer jump the conversation to its top/bottom; a file dropped anywhere on it attaches */}
			<div
				ref={rootRef}
				data-finding={find.open || undefined}
				className="flex min-h-0 flex-1 flex-col"
				onDragOver={(event) => {
					if (!dropRef.current || !event.dataTransfer.types.includes("Files"))
						return;
					event.preventDefault();
					setDragging(true);
				}}
				onDragLeave={(event) => {
					if (!event.currentTarget.contains(event.relatedTarget as Node))
						setDragging(false);
				}}
				onDrop={(event) => {
					if (!dropRef.current || !event.dataTransfer.types.includes("Files"))
						return;
					// Stop Electron from opening a dropped file in the window.
					event.preventDefault();
					setDragging(false);
					dropRef.current([...event.dataTransfer.files]);
				}}
				onKeyDown={(event) => {
					const el = scrollRef.current;
					const top = isHotkey("CHAT_TO_TOP", event.nativeEvent);
					if (!el || (!top && !isHotkey("CHAT_TO_BOTTOM", event.nativeEvent)))
						return;
					event.preventDefault();
					restoreRef.current = null;
					el.scrollTop = top ? 0 : el.scrollHeight;
				}}
			>
				{find.bar}
				<div
					ref={scrollRef}
					data-chat-scroll
					// Scrolling yourself while the view is still being put back: you win.
					onWheel={() => {
						restoreRef.current = null;
					}}
					onPointerDown={() => {
						restoreRef.current = null;
					}}
					onScroll={(event) => {
						const el = event.currentTarget;
						// Only scrolling up lets go of the bottom. Rows that grow, shrink
						// or swap (your message's echo) move scrollTop too, and used to
						// unpin it right after a send.
						const up = el.scrollTop < lastScrollTopRef.current;
						lastScrollTopRef.current = el.scrollTop;
						const atBottom =
							el.scrollHeight - el.scrollTop - el.clientHeight < 80;
						if (atBottom || up) pinnedRef.current = atBottom;
						setAway(!atBottom);
						// Where you are reading, for when you come back to this
						// session. Not while the view is still being put back.
						if (!restoreRef.current)
							saveChatScroll(
								paneId,
								pinnedRef.current
									? null
									: chatAnchorAt(chatRows(el), el.scrollTop),
							);
						if (el.scrollTop < el.clientHeight) fetchEarlier();
					}}
					// Links open in Odin's browser, like everywhere else on the board.
					onClickCapture={(event) => {
						const anchor = (event.target as HTMLElement).closest("a");
						const session = anchor
							?.getAttribute("href")
							?.match(/^#session=(.+)$/)?.[1];
						const reply = replyTarget(anchor?.getAttribute("href"));
						const file = fileTarget(anchor?.getAttribute("href"));
						if (file) {
							event.preventDefault();
							void openChatFile(paneId, file);
						} else if (reply) {
							event.preventDefault();
							const target =
								reply.sessionId === sessionId
									? paneId
									: paneOfSession(reply.sessionId);
							// Off the board it has ended: Done shows its conversation.
							if (!target)
								return void navigate({
									to: "/sessions",
									search: { open: reply.sessionId },
								});
							useReplyJump.getState().jump(target, reply.replyId);
							if (target !== paneId) {
								usePendingFocus.getState().focus(target);
								navigate({ to: "/board" });
							}
						} else if (session && onOpenSession) {
							event.preventDefault();
							onOpenSession(decodeURIComponent(session));
						} else if (anchor && /^(http|file:\/\/\/)/.test(anchor.href)) {
							event.preventDefault();
							openUrl(anchor.href);
						}
					}}
					// The gutter stays when the scrollbar goes. Without it, a reply near
					// the view's height folded, the chat stopped scrolling, the 12px
					// scrollbar went, the wider reply fit and unfolded, the scrollbar
					// came back - every frame, in a window of that size.
					className="min-h-0 flex-1 overflow-y-auto px-8 py-6 [scrollbar-gutter:stable]"
				>
					<div ref={contentRef} className="flex flex-col gap-2.5">
						{starting && stopped && connecting ? (
							<ReconnectStoppedRow line={connecting}>
								<ReconnectStoppedActions
									host={host}
									sendKeys={sendKeys}
									onMoveToHost={onMoveToHost}
									onMoveHere={onMoveHere}
								/>
								{!noTerminal && (
									<button
										type="button"
										onClick={onShowTerminal}
										className="px-1 text-[12px] text-muted-foreground hover:text-foreground"
									>
										Show terminal
									</button>
								)}
							</ReconnectStoppedRow>
						) : starting ? (
							<div className="flex items-center gap-3 text-[13px] text-working">
								<WorkingMark />
								<span className="select-text cursor-text">
									{connecting ?? "Starting…"}
								</span>
								{awaitsAwsSignIn(connecting) && (
									<AwsSignInButton onClick={() => void sendKeys(["\r"])} />
								)}
								{blockedOnAwsSignIn(connecting) && <OpenAwsSignInButton />}
								{host &&
									onMoveToHost &&
									/^Could not (re)?connect/.test(connecting ?? "") && (
										<MoveToHostButton host={host} onMove={onMoveToHost} />
									)}
								{/* Before its first turn the CLI can stop on a terminal-only
							    prompt (folder trust, bypass-permissions warning) that no
							    transcript ever shows. */}
								{!noTerminal && (
									<button
										type="button"
										onClick={onShowTerminal}
										className="text-[12px] text-muted-foreground hover:text-foreground"
									>
										Stuck? Show terminal
									</button>
								)}
							</div>
						) : (
							missing &&
							!waitingOnMenu &&
							items.length === 0 && (
								<div className="select-text cursor-text text-[12px] text-muted-foreground">
									{missing}
								</div>
							)
						)}
						{/* A tuned draft regenerates through the same send as the rest. */}
						<SendToSession.Provider
							value={onShowTerminal || onResumeWith ? sendToClaude : null}
						>
							{segments(shownItems).map((segment, index, all) => {
								const previous = all[index - 1];
								const following = all[index + 1];
								// A run's toggle sits at the end of the line before it.
								if (
									Array.isArray(segment) &&
									!Array.isArray(previous) &&
									previous?.kind === "text"
								)
									return null;
								// A reply starts after your message (or at the top); its first
								// block carries Claude's mark, the rest line up beside it.
								const opensReply =
									!(!Array.isArray(segment) && segment.kind === "user") &&
									(index === 0 ||
										(!Array.isArray(previous) &&
											(previous?.kind === "user" ||
												previous?.kind === "compact")));
								if (
									!Array.isArray(segment) &&
									(segment.kind === "user" || segment.kind === "compact")
								)
									return (
										<ItemView
											key={segment.id}
											item={segment}
											refs={refs}
											refsKey={refsKey}
											workspaceId={workspaceId}
											paneId={paneId}
											onRewrite={
												canRewrite && rewindableIds.has(segment.id)
													? rewrite
													: undefined
											}
										/>
									);
								const key = Array.isArray(segment)
									? segment[0]?.id
									: segment.id;
								const itemView = !Array.isArray(segment) && (
									<ChatPane.Provider value={paneId}>
										<ItemView
											item={segment}
											refs={refs}
											refsKey={refsKey}
											workspaceId={workspaceId}
											paneId={paneId}
											onDo={onShowTerminal || onResumeWith ? doItem : undefined}
											onDoAll={
												onShowTerminal || onResumeWith ? doAll : undefined
											}
											hideActions={segment.id !== actionsId}
											earlierText={
												segment.id === actionsId ? earlierText : undefined
											}
											tldr={segment.id === lastTextId ? tldr : null}
											localRan={localRanIds.has(segment.id)}
											onRun={
												// Only a live PTY runs a ! command; a resume or the raven's send can't.
												onShowTerminal && !onSend ? runApproved : undefined
											}
											onSend={
												// Only the latest reply: an old expired-token error is fixed.
												(onShowTerminal || onResumeWith) &&
												segment.id === lastTextId
													? sendToClaude
													: undefined
											}
										/>
									</ChatPane.Provider>
								);
								return (
									<div
										key={key}
										data-row-id={key}
										className={cn(
											"flex min-w-0 gap-3",
											key && !firstIdsRef.current?.has(key) && ENTER,
										)}
									>
										{opensReply ? (
											<ReplyMark />
										) : (
											<span className="w-7 shrink-0" />
										)}
										<div className="min-w-0 flex-1">
											{Array.isArray(segment) ? (
												<ToolGroup group={segment} />
											) : Array.isArray(following) ? (
												<ToolGroup group={following} lead={itemView} />
											) : (
												itemView
											)}
										</div>
									</div>
								);
							})}
						</SendToSession.Provider>
						{pending.map((sent) => {
							const command = sent.lost
								? null
								: bashCommandOf(sent.text, sentAsBash);
							return command ? (
								<WaitingShell key={sent.id} command={command} />
							) : (
								<UserBubble
									key={sent.id}
									text={sent.text}
									images={sent.previews}
									at={sent.id}
									pending
									starting={sentStarts(sent)}
									lost={sent.lost}
									onTheWay={onItsWay(sent, host ?? "the host")}
									onRewrite={
										canTakeBack && yourQueued(queued).includes(sent.text.trim())
											? (changed) =>
													void rewriteQueued(sent.text.trim(), changed)
											: undefined
									}
									onShowTerminal={onShowTerminal}
									onDismiss={() =>
										setPending((list) =>
											list.filter((other) => other.id !== sent.id),
										)
									}
									// Its attachments were pasted, not written in the text:
									// a resend would drop them.
									onResend={
										sent.lost &&
										!sent.previews?.length &&
										(onShowTerminal || onResumeWith)
											? () => {
													setPending((list) =>
														list.filter((other) => other.id !== sent.id),
													);
													sendToClaude(sent.text);
												}
											: undefined
									}
								/>
							);
						})}
						{yourQueued(queued)
							.filter(
								(text) =>
									!pending.some(
										(sent) =>
											text.includes(sent.text) ||
											text.trim() === sent.text.replace(/^!/, "").trim(),
									),
							)
							.map((text, index) => {
								const command = bashCommandOf(text, sentAsBash);
								return command ? (
									// biome-ignore lint/suspicious/noArrayIndexKey: the same text can be queued twice
									<WaitingShell key={`queued-${index}`} command={command} />
								) : (
									<UserBubble
										// biome-ignore lint/suspicious/noArrayIndexKey: the same text can be queued twice
										key={`queued-${index}`}
										text={text}
										pending
										onRewrite={
											canTakeBack
												? (changed) => void rewriteQueued(text, changed)
												: undefined
										}
									/>
								);
							})}
						{prompt && (
							<div className={cn("flex min-w-0 gap-3", ENTER)}>
								<ReplyMark />
								<div className="min-w-0 flex-1">
									{prompt.name === "AskUserQuestion" ? (
										<QuestionCard
											key={prompt.id}
											input={prompt.input}
											onKeys={answerPrompt}
										/>
									) : (
										<PlanCard
											key={prompt.id}
											input={prompt.input}
											onKeys={answerPrompt}
										/>
									)}
									{!noTerminal && (
										<button
											type="button"
											onClick={onShowTerminal}
											className="mt-1.5 text-[12px] text-muted-foreground hover:text-foreground"
										>
											Answer in Terminal View instead
										</button>
									)}
								</div>
							</div>
						)}
						{screenMenu && (
							<div className={cn("flex min-w-0 gap-3", ENTER)}>
								<ReplyMark />
								<div className="min-w-0 flex-1">
									<ScreenMenuCard
										key={`${screenMenu.title}\n${screenMenu.options.join("\n")}`}
										menu={screenMenu}
										onKeys={sendKeys}
										onPick={(index) => pickScreenMenu(screenMenu, index)}
									/>
									{!noTerminal && (
										<button
											type="button"
											onClick={onShowTerminal}
											className="mt-1.5 text-[12px] text-muted-foreground hover:text-foreground"
										>
											Answer in Terminal View instead
										</button>
									)}
								</div>
							</div>
						)}
						{screenAuth && (
							<div className={cn("flex min-w-0 gap-3", ENTER)}>
								<ReplyMark />
								<div className="min-w-0 flex-1">
									<ScreenAuthCard
										key={screenAuth.url}
										auth={screenAuth}
										onKeys={sendKeys}
									/>
								</div>
							</div>
						)}
						{screenDialog && onShowTerminal && (
							<div className={cn("flex min-w-0 gap-3", ENTER)}>
								<ReplyMark />
								<div className="min-w-0 flex-1">
									<ScreenDialogCard
										text={screenDialog}
										onShowTerminal={onShowTerminal}
									/>
								</div>
							</div>
						)}
						{screenAside && (
							<div className={cn("flex min-w-0 gap-3", ENTER)}>
								<ReplyMark />
								<div className="min-w-0 flex-1">
									<ScreenAsideCard
										aside={screenAside}
										onClose={() => void sendKeys(["\x1b"])}
									/>
								</div>
							</div>
						)}
						{(signedOut || loginAsked > 0) && (
							<div className={cn("flex min-w-0 gap-3", ENTER)}>
								<span className="w-7 shrink-0" />
								<ClaudeLogin
									paneId={paneId}
									signedOut={signedOut}
									asked={loginAsked}
									canRestart={!!(onRestart || onResumeWith)}
									onSend={
										onShowTerminal || onResumeWith ? sendToClaude : undefined
									}
									onClose={() => setLoginAsked(0)}
								/>
							</div>
						)}
						{limitHit && (
							<div className={cn("flex min-w-0 gap-3", ENTER)}>
								<ReplyMark />
								<button
									type="button"
									title={
										onRestart
											? "Restart this session and carry on - with the API key at the plan limit on, it runs on your API key"
											: "Open the usage limit menu: wait for the reset, or keep going on extra usage"
									}
									onClick={() =>
										onRestart
											? onRestart(PLAN_LIMIT_OPENING)
											: void sendKeys(["/rate-limit-options", "\r"])
									}
									className="h-7 rounded-lg border border-attention/35 bg-attention/[0.07] px-3 text-[13px] font-medium text-attention hover:bg-attention/15"
								>
									{onRestart
										? "Restart and continue"
										: "Show usage limit options"}
								</button>
							</div>
						)}
						{connecting && !starting && stopped && (
							<ReconnectStoppedRow line={connecting}>
								<ReconnectStoppedActions
									host={host}
									sendKeys={sendKeys}
									onMoveToHost={onMoveToHost}
									onMoveHere={onMoveHere}
								/>
								{!noTerminal && (
									<button
										type="button"
										onClick={onShowTerminal}
										className="px-1 text-[12px] text-muted-foreground hover:text-foreground"
									>
										Show terminal
									</button>
								)}
							</ReconnectStoppedRow>
						)}
						{connecting && !starting && !stopped && (
							// A resumed remote session: its old turns are above, the host isn't reached yet.
							<div className="flex min-h-7 items-center gap-3 text-[13px] text-working">
								<WorkingMark />
								<span className="select-text cursor-text">{connecting}</span>
								{awaitsAwsSignIn(connecting) && (
									<AwsSignInButton onClick={() => void sendKeys(["\r"])} />
								)}
								{blockedOnAwsSignIn(connecting) && <OpenAwsSignInButton />}
								{host &&
									onMoveToHost &&
									/^Could not (re)?connect/.test(connecting) && (
										<MoveToHostButton host={host} onMove={onMoveToHost} />
									)}
								{!noTerminal && (
									<button
										type="button"
										onClick={onShowTerminal}
										className="text-[12px] text-muted-foreground hover:text-foreground"
									>
										Show terminal
									</button>
								)}
							</div>
						)}
						{host &&
							!connecting &&
							hostEvent &&
							hostEvent.kind !== "connecting" &&
							(hostEvent.kind !== "connected" ||
								items.length <= hostEvent.items) && (
								<div
									className={cn(
										"flex h-7 items-center gap-3 text-[13px]",
										hostEvent.kind === "connected"
											? "text-success"
											: "text-danger",
									)}
								>
									<BsCloud className="size-3.5 shrink-0" />
									<span className="select-text cursor-text">
										{hostEvent.kind === "connected"
											? "Connected to"
											: hostEvent.kind === "failed"
												? "Could not connect to"
												: "Disconnected from"}{" "}
										{host}
									</span>
									<span className="text-muted-foreground">
										{new Date(hostEvent.at).toLocaleTimeString([], {
											hour: "2-digit",
											minute: "2-digit",
										})}
									</span>
								</div>
							)}
						{(working || turnStarting) &&
							!connecting &&
							!prompt &&
							!screenMenu &&
							!screenAside &&
							!starting && (
								<>
									{/* Lines Claude wrote this turn, read off the screen until the
								    transcript records them - then their own rows take over. Drawn
								    like those rows: Claude's mark where they open the reply, the
								    same Markdown, the time the line showed. */}
									{liveText && (
										<div
											className={cn("flex min-w-0 gap-3", ENTER)}
											title="Read off the terminal: the transcript hasn't recorded it yet"
										>
											{lastItem?.kind === "user" ||
											lastItem?.kind === "compact" ? (
												<ReplyMark />
											) : (
												<span className="w-7 shrink-0" />
											)}
											<div className="min-w-0 flex-1 select-text cursor-text">
												{/* Screen line breaks stay: a line of code, a list item. */}
												<MarkdownRenderer
													content={liveText}
													style="default"
													allowHtml={false}
													className={cn(
														COMPACT_MARKDOWN,
														"[&_li]:whitespace-pre-wrap [&_p]:whitespace-pre-wrap",
													)}
												/>
												<MessageTime at={liveAt} className="mt-0.5" />
											</div>
										</div>
									)}
									{!compacting ? (
										<WorkingRow
											turn={turn}
											command={liveCommand}
											waitingOnShell={waitingOnShell}
											showSteps={showSteps}
											onShowSteps={(show) =>
												setHiddenTurn(show ? null : turn.id)
											}
										/>
									) : (
										<div className="flex min-w-0 gap-3 text-[13px] text-working">
											<WorkingMark />
											<div className="flex h-7 items-center gap-3">
												Compacting conversation…
												{compactingSince !== null && (
													<Elapsed since={compactingSince} />
												)}
											</div>
										</div>
									)}
								</>
							)}
					</div>
				</div>
				{/* No height of its own: the button floats over the end of the list, clear of the reply box. */}
				<div className="relative">
					<ScrollToBottomPill
						visible={away}
						shortcut={toBottomKeys}
						onClick={() => {
							const el = scrollRef.current;
							if (!el) return;
							restoreRef.current = null;
							pinnedRef.current = true;
							el.scrollTop = el.scrollHeight;
						}}
					/>
				</div>
				<GroupUpdateItem paneId={paneId} className="mx-4 mb-2" />
				{onShowTerminal ? (
					<>
						{danger && (
							<DangerStatus
								paneId={paneId}
								step={dangerStep}
								working={working}
								waits={gsdWaits}
								stillSince={screenMovedAt}
								leftForYou={leftForYou}
							/>
						)}
						{/* Outside the reply box: a menu that hides the box must not hide End. */}
						{talkBar}
						{/* While a menu, /btw or a sign-in waits, typed text would land in it - the card answers. */}
						{!prompt && !screenMenu && !screenAside && !screenAuth && (
							<Composer
								paneId={paneId}
								working={working}
								onSent={onSent}
								onLogin={startLogin}
								onStop={onStop}
								onSend={onSend}
								noTerminal={noTerminal}
								placeholder={placeholder}
								talkButton={talkButton}
								dropRef={dropRef}
								dragging={dragging}
								filesCwd={startCwd ?? cwd}
								model={transcript?.usage?.model}
							/>
						)}
					</>
				) : onResumeWith || resuming ? (
					// Ended session: the first message resumes it. The box stays
					// while it resumes: taken away, the keys of the next message
					// fell on the page and ran single-key shortcuts.
					<Composer
						paneId={paneId}
						working={false}
						onSent={onSent}
						onLogin={startLogin}
						noTerminal={noTerminal}
						onResume={onResumeWith ?? HOLD_REPLY}
						placeholder={
							resuming
								? "Resuming session… keep typing, Enter sends once it is back"
								: "Reply to resume the session"
						}
						dropRef={dropRef}
						dragging={dragging}
						filesCwd={startCwd ?? cwd}
						model={transcript?.usage?.model}
					/>
				) : (
					<div className="border-t border-border px-5 py-2 text-center text-[12px] text-muted-foreground">
						Session ended - Resume to reply
					</div>
				)}
			</div>
		</MoveHere.Provider>
	);
}

/** How long a run Autopilot waits on may print nothing before it is stopped. */
const QUIET_STOP_MS = 5 * 60_000;

/**
 * Checks for a `!local` run's end every 2s, for up to 2h. Null if it never ends.
 *
 * With `stop`, a run nobody watches: once it has printed nothing for
 * QUIET_STOP_MS it is most likely waiting for input, so `stop()` is called to
 * interrupt it, and 10s later `stop(true)` to kill it. Either way what it
 * wrote comes back, marked `quiet`.
 */
async function localRunEnd(
	id: string,
	stop?: (kill?: boolean) => void,
): Promise<{ exitCode: number; output: string; quiet?: boolean } | null> {
	let size = -2;
	let changed = 0;
	let stopped: number | null = null;
	for (let waited = 0; waited < 2 * 60 * 60_000; waited += 2_000) {
		await new Promise((resolve) => setTimeout(resolve, 2_000));
		const result = await electronTrpcClient.terminal.localRunResult
			.query({ id })
			.catch(() => null);
		if (result) return stopped === null ? result : { ...result, quiet: true };
		if (!stop) continue;
		if (stopped !== null) {
			if (waited - stopped < 10_000) continue;
			stop(true);
			const partial = await electronTrpcClient.terminal.localRunResult
				.query({ id, stopped: true })
				.catch(() => null);
			return { exitCode: 130, output: "", ...partial, quiet: true };
		}
		const now = await electronTrpcClient.terminal.localRunSize
			.query({ id })
			.catch(() => size);
		if (now !== size) {
			size = now;
			changed = waited;
		} else if (waited - changed >= QUIET_STOP_MS) {
			stopped = waited;
			stop();
		}
	}
	return null;
}

/**
 * Types a message into Claude's PTY and submits it. Text goes in as a
 * bracketed paste when it spans lines (a bare newline would submit early),
 * then Enter in its own write. `now` submits with Claude's send-now chord
 * (Ctrl+X Ctrl+S) instead: mid-turn it lands right away, not after the turn.
 * Ctrl+Enter itself can't cross a PTY - it arrives as a plain Enter.
 *
 * Enter waits until Claude has drawn the text. A long session reads its
 * input slowly, and text plus Enter caught in one read is taken as a paste:
 * the text sits in the input box and nothing is sent.
 */
/** "!" alone first: it switches Claude's prompt to bash mode, which a paste can't. */
export async function runInClaudePrompt(
	write: (input: { paneId: string; data: string }) => Promise<unknown>,
	paneId: string,
	command: string,
) {
	sentAsBash.add(command.trim());
	await write({ paneId, data: "!" });
	await new Promise((resolve) => setTimeout(resolve, 50));
	await typeIntoClaude(write, paneId, command);
}

/**
 * A file path clicked in the chat. On this computer it opens as a double-click
 * would (a folder, or a file a click could run, shows in Finder instead); a
 * remote session's file is on its host, so it lands in Downloads first.
 */
export async function openChatFile(
	paneId: string,
	path: string,
): Promise<void> {
	const host = useTabsStore.getState().panes[paneId]?.odinRemote;
	if (host) {
		toast.promise(
			electronTrpcClient.remoteHost.downloadFromHost.mutate({ host, path }),
			{
				loading: `Downloading ${path}`,
				success: ({ path: local }) => `Downloaded to ${local}`,
				error: (error: Error) => error.message,
			},
		);
		return;
	}
	const found = await electronTrpcClient.external.statPath
		.mutate({ path })
		.catch(() => null);
	if (!found) {
		toast.error("That file isn't on this computer", { description: path });
		return;
	}
	openUrl(fileUrl(found.resolvedPath));
}

/**
 * A reply's `!` command, run the way its Run button does: a download comes
 * off the host, a view opens the host's screen, a port opens the host's
 * server in the browser, a `!local` block runs in the
 * session's Shell on this computer (its output then goes to Claude), and the
 * rest go to Claude's own prompt.
 */
export async function runSessionCommand({
	paneId,
	workspaceId,
	command,
	unattended,
	runInClaude,
	sendToClaude,
	onShellStarted,
	onShellDone,
}: {
	paneId: string;
	workspaceId: string;
	command: string;
	/** Autopilot ran it, not a click: a download doesn't open Finder. */
	unattended?: boolean;
	runInClaude: (command: string) => Promise<void>;
	sendToClaude: (text: string) => void;
	onShellStarted?: () => void;
	onShellDone?: () => void;
}): Promise<void> {
	const download = downloadPath(command);
	if (download) {
		const { path } =
			await electronTrpcClient.remoteHost.downloadFromHost.mutate({
				host: useTabsStore.getState().panes[paneId]?.odinRemote,
				path: download,
				reveal: !unattended,
			});
		toast.success(`Downloaded to ${path}`);
		return;
	}
	const view = viewTarget(command);
	if (view) {
		showHostScreen(paneId, currentHostScreen(paneId, view));
		return;
	}
	const port = portTarget(command);
	if (port) {
		const { port: local } =
			await electronTrpcClient.remoteHost.forwardPort.mutate({
				host: useTabsStore.getState().panes[paneId]?.odinRemote,
				port: port.port,
				paneId,
			});
		setForwardedPort(paneId, port.port, local);
		openUrl(`http://localhost:${local}${port.path}`);
		return;
	}
	const local = localCommand(command);
	if (!local) return runInClaude(command);
	const run = await electronTrpcClient.terminal.startLocalRun.mutate({
		command: local,
	});
	if (!(await runInSessionShell(paneId, workspaceId, run.command, "local")))
		throw new Error(
			"Odin couldn't find this session to run the command in. Open its Shell and run it there.",
		);
	onShellStarted?.();
	void localRunEnd(run.id).then((result) => {
		if (!result) return;
		sendToClaude(localRunMessage(local, result));
		onShellDone?.();
	});
}

export async function typeIntoClaude(
	write: (input: { paneId: string; data: string }) => Promise<unknown>,
	paneId: string,
	text: string,
	now = false,
) {
	if (text) {
		const drawn = await drawCount(paneId, text);
		await write({ paneId, data: typedText(text) });
		for (let waited = 0; waited < 2000; waited += 50) {
			if ((await drawCount(paneId, text)) > drawn) break;
			await new Promise((resolve) => setTimeout(resolve, 50));
		}
	}
	await new Promise((resolve) => setTimeout(resolve, 30));
	const enter = now ? "\x18\x13" : "\r";
	await write({ paneId, data: enter });
	// Over a remote host's link Claude can read the text and Enter in one go
	// and take the Enter as part of the paste: the message sat in its box,
	// unsent, and read Not delivered. Enter again while it is still there; an
	// Enter that was only slow lands on an empty box, which does nothing.
	if (!text) return;
	for (let tries = 0; tries < 3; tries++) {
		await new Promise((resolve) => setTimeout(resolve, 1500));
		if (!(await stillInBox(paneId, text))) return;
		await write({ paneId, data: enter });
	}
}

/** The text is still in Claude's input box, typed but not sent. */
async function stillInBox(paneId: string, text: string): Promise<boolean> {
	const screen = await electronTrpcClient.terminal.readScreen
		.query({ paneId })
		.catch(() => null);
	return sitsInBox(screen?.text ?? "", text);
}

/** `text` (its last characters, wrapping ignored) is what Claude's input box holds. */
export function sitsInBox(screen: string, text: string): boolean {
	const squash = (value: string) => value.replace(/\s+/g, "");
	const tail = squash(text).slice(-24);
	const box = inputBoxText(screen);
	return !!tail && !!box && squash(box).endsWith(tail);
}

/** The live pane `deliverOnHost` reads and waits on. */
export function hostDeps(paneId: string): HostDeps {
	return {
		readScreen: () =>
			electronTrpcClient.terminal.readScreen
				.query({ paneId })
				.then((result) => result.text ?? ""),
		sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
		alive: () => !!useTabsStore.getState().panes[paneId],
		enter: (text) =>
			electronTrpcClient.terminal.write
				.mutate({ paneId, data: `${text ?? ""}\r` })
				.then(() => undefined),
	};
}

/**
 * A reply from outside the chat view (the phone, a task's timeline) to a
 * running remote session: it goes in once Claude is drawn on the host.
 */
export function replyOnHost(paneId: string, text: string, lost: () => void) {
	let typed = false;
	return deliverOnHost(
		paneId,
		{
			type: async () => {
				await typeIntoClaude(
					(input) => electronTrpcClient.terminal.write.mutate(input),
					paneId,
					text,
				);
				typed = true;
			},
			arrived: () => typed,
			waiting: () => undefined,
			lost,
		},
		hostDeps(paneId),
	).catch(lost);
}

/**
 * Pastes file paths into Claude's input box, then waits until Claude drew
 * each one: an image as [Image #N] (after it read the file off disk), any
 * other file as its path. Without text after them, Enter comes next, and a
 * long session that reads the paste and Enter together keeps the files in
 * the input box: nothing sends.
 */
async function pasteAttachments(
	write: (input: { paneId: string; data: string }) => Promise<unknown>,
	paneId: string,
	paths: string[],
) {
	if (paths.length === 0) return;
	const marks = [
		...new Set(
			paths.map((path) =>
				/\.(png|jpe?g|gif|webp)$/i.test(path) ? "[Image #" : path,
			),
		),
	];
	const drawn = async () => {
		let count = 0;
		for (const mark of marks) count += await drawCount(paneId, mark);
		return count;
	};
	const before = await drawn();
	// A bracketed paste, not typing: only a pasted path becomes an attachment.
	for (const path of paths)
		await write({ paneId, data: `\x1b[200~${path}\x1b[201~ ` });
	for (let waited = 0; waited < 3000; waited += 50) {
		if ((await drawn()) >= before + paths.length) break;
		await new Promise((resolve) => setTimeout(resolve, 50));
	}
}

/** How often the text's last characters show on Claude's screen. Wrapping is ignored. */
async function drawCount(paneId: string, text: string): Promise<number> {
	const squash = (value: string) => value.replace(/\s+/g, "");
	const tail = squash(text).slice(-24);
	const screen = await electronTrpcClient.terminal.readScreen
		.query({ paneId })
		.catch(() => null);
	return tail ? squash(screen?.text ?? "").split(tail).length - 1 : 0;
}

/**
 * A remote session's attachments, on their way to the host since they were
 * pasted: copying one takes seconds, so it starts while you type, not when
 * you send. Each local path to its copy's path on the host.
 */
const hostCopies = new Map<string, Promise<string>>();

function copyToHost(path: string, host?: string): Promise<string> {
	let copy = hostCopies.get(path);
	if (!copy) {
		copy = electronTrpcClient.remoteHost.filesToHost
			.mutate({ text: "", paths: [path], host })
			.then((sent) => sent.paths[0] ?? path);
		hostCopies.set(path, copy);
		// A failed copy is tried again at send.
		copy.catch(() => hostCopies.delete(path));
	}
	return copy;
}

/** The host copy of each path, copying any not on its way yet; done with them after. */
export async function hostPathsOf(
	paths: string[],
	host?: string,
): Promise<string[]> {
	try {
		return await Promise.all(
			paths.map((path) =>
				path
					? copyToHost(path, host).catch(() => copyToHost(path, host))
					: path,
			),
		);
	} finally {
		for (const path of paths) hostCopies.delete(path);
	}
}

/**
 * Its own component so a keystroke re-renders the box, not the conversation.
 * A pasted or dropped image or video is saved and held as a preview with its
 * path until you send, so its × can still drop it. Sending pastes each path
 * into Claude's prompt, where an image path turns into an [Image #N]
 * attachment and a video stays a path (Claude takes no video). Any other
 * file goes into the draft as its path, as the terminal does with a drop.
 */
/** Set once you agree to Autopilot's warning, so it shows only the first time. */
const AUTOPILOT_AGREED_KEY = "odin.autopilot-agreed";

/** The composer's Autopilot switch: on, the session's `!` commands run without a click. */
function DangerModeToggle({ paneId }: { paneId: string }) {
	const on = useDangerMode((state) => !!state.on[paneId]);
	const [warn, setWarn] = useState(false);
	// Huginn's own session, shown on the board: no Autopilot for him.
	const crow = useTabsStore(
		(s) => !!s.panes[paneId]?.odinTags?.includes(CROW_TAG),
	);
	if (crow) return null;
	const turnOn = () => useDangerMode.getState().toggle(paneId, true);
	return (
		<>
			<Tooltip delayDuration={300}>
				<TooltipTrigger asChild>
					<button
						type="button"
						aria-pressed={on}
						aria-label={
							on
								? "Autopilot is on. Click to turn it off."
								: "Autopilot: off. Click to turn it on."
						}
						onClick={() => {
							if (on) useDangerMode.getState().toggle(paneId, false);
							else if (localStorage.getItem(AUTOPILOT_AGREED_KEY)) turnOn();
							else setWarn(true);
						}}
						className={cn(
							"flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px]",
							on
								? "bg-destructive/15 text-destructive hover:bg-destructive/25"
								: "text-muted-foreground hover:bg-secondary hover:text-foreground",
						)}
					>
						<LuPlane className="size-3.5" />
						Autopilot
					</button>
				</TooltipTrigger>
				<TooltipContent side="top" className="max-w-[320px] text-left">
					{on
						? "Autopilot is on: Odin makes the calls and runs this session’s commands without asking. Click to turn it off."
						: "Autopilot: Odin stops waiting for you. It answers the session’s questions, approves its plans, hands its action items back to it, and runs every command it writes (Run, Run on my computer, Download) without asking, until you turn it off or the session ends."}
				</TooltipContent>
			</Tooltip>
			<AlertDialog open={warn} onOpenChange={setWarn}>
				<AlertDialogContent>
					<AlertDialogHeader>
						<AlertDialogTitle>Turn on Autopilot?</AlertDialogTitle>
						<AlertDialogDescription asChild>
							<div className="space-y-2">
								<p>
									<strong>What you get:</strong> the session works to the end
									without you. Odin answers its questions, approves its plans,
									hands its action items back to it, and runs its commands, so
									you come back to finished work instead of a waiting card.
								</p>
								<p>
									<strong>The risk:</strong> nobody checks a command before it
									runs. Commands can run on your computer, with your files and
									sign-ins, and can change or delete things, push code or send
									messages. By default Autopilot refuses merges, destructive
									operations and anything that handles secrets or credentials:
									allow them in Settings &gt; Sessions. Use it only on a session
									you trust, and turn it off any time from this switch.
								</p>
							</div>
						</AlertDialogDescription>
					</AlertDialogHeader>
					<AlertDialogFooter>
						<Button variant="outline" onClick={() => setWarn(false)}>
							Cancel
						</Button>
						<Button
							variant="destructive"
							onClick={() => {
								localStorage.setItem(AUTOPILOT_AGREED_KEY, "1");
								setWarn(false);
								turnOn();
							}}
						>
							I agree
						</Button>
					</AlertDialogFooter>
				</AlertDialogContent>
			</AlertDialog>
		</>
	);
}

/** The reply box of a session on its way back: Enter waits for it. */
const HOLD_REPLY = () => {};

export type Attachment = { preview: Preview; path: Promise<string> };

const NO_STASHES: StashedMessage[] = [];

function stashTitle({ text, files }: StashedMessage) {
	if (text) return text;
	return files.length === 1 ? "1 attachment" : `${files.length} attachments`;
}

function StashList({
	stashes,
	hint,
	disabled,
	onBringBack,
	onDelete,
}: {
	stashes: StashedMessage[];
	hint: string;
	disabled: boolean;
	onBringBack: (stash: StashedMessage) => void;
	onDelete: (stash: StashedMessage) => void;
}) {
	const [open, setOpen] = useState(false);
	const newest = stashes.at(-1);
	if (!newest) return null;
	const several = stashes.length > 1;
	const listed = several && !open ? [] : [...stashes].reverse();
	return (
		<div className="mb-2 overflow-hidden rounded-md bg-secondary/60 text-[12px] text-muted-foreground">
			{several && (
				<button
					type="button"
					aria-expanded={open}
					onClick={() => setOpen(!open)}
					className="flex w-full items-center gap-2 px-2 py-1 text-left hover:text-foreground"
				>
					<LuArchive className="size-3.5 shrink-0" />
					<span className="min-w-0 flex-1 truncate">
						Stashed ({stashes.length})
						{!open && (
							<>
								: <span className="text-foreground">{stashTitle(newest)}</span>
							</>
						)}
					</span>
					<span className="shrink-0">{hint}</span>
					<LuChevronRight
						className={cn(
							"size-3.5 shrink-0 transition-transform",
							open && "rotate-90",
						)}
					/>
				</button>
			)}
			{listed.length > 0 && (
				<div className="max-h-40 overflow-y-auto">
					{listed.map((stash) => (
						<div
							key={stash.id}
							className="flex items-center gap-1 pr-1 hover:bg-secondary"
						>
							<button
								type="button"
								title="Bring the stashed message back"
								disabled={disabled}
								onClick={() => onBringBack(stash)}
								className={cn(
									"flex min-w-0 flex-1 items-center gap-2 px-2 py-1 text-left hover:text-foreground",
									several && "pl-[30px]",
								)}
							>
								{!several && <LuArchive className="size-3.5 shrink-0" />}
								<span className="min-w-0 flex-1 truncate">
									{!several && "Stashed: "}
									<span className="text-foreground">{stashTitle(stash)}</span>
								</span>
								{!several && <span className="shrink-0">{hint}</span>}
							</button>
							<button
								type="button"
								title="Delete the stashed message"
								aria-label="Delete the stashed message"
								onClick={() => onDelete(stash)}
								className="shrink-0 rounded p-1 hover:text-foreground"
							>
								<LuTrash2 className="size-3.5" />
							</button>
						</div>
					))}
				</div>
			)}
		</div>
	);
}

function Composer({
	paneId,
	working,
	onSent,
	onLogin,
	onStop,
	noTerminal,
	placeholder = "Reply to Odin",
	talkButton,
	onResume,
	onSend,
	dropRef,
	dragging,
	filesCwd,
	model,
}: {
	paneId: string;
	working: boolean;
	onSent: (text: string, previews?: Preview[], onHost?: boolean) => SentHandle;
	/** Takes a typed /login; false leaves it to Claude's own terminal screen. */
	onLogin: () => boolean;
	onStop?: () => void;
	noTerminal: boolean;
	placeholder?: string;
	talkButton?: ReactNode;
	/** Ended session: sending resumes it with the text instead of typing into a PTY. */
	onResume?: (text: string) => void;
	/** Sends in place of typing into the PTY; the sent bubble still shows. */
	onSend?: (text: string) => void;
	/** The view's drop zone hands dropped files here. */
	dropRef: { current?: (files: File[]) => void };
	dragging: boolean;
	/** The session's checkout: `@` lists its files. */
	filesCwd?: string | null;
	/** The model of the session's latest reply; none before its first. */
	model?: string;
}) {
	// Kept per pane until it is sent, through a remount, a window reload and
	// a restart.
	const [draft, setDraft, markSent] = usePersistedDraft(paneId);
	// "!" on an empty box switches to bash mode, like the terminal's prompt.
	const [bash, setBash] = useState(false);
	// A pasted screenshot shows at once; its path comes when its save lands.
	const [attached, setAttached] = useState<Attachment[]>([]);
	const stashes = useChatStash((s) => s.byPane[paneId]) ?? NO_STASHES;
	const newestStash = stashes.at(-1);
	const { add: addStash, remove: removeStash } = useChatStash.getState();
	const box = { text: bash ? `!${draft}` : draft, files: attached };
	const boxRef = useRef(box);
	boxRef.current = box;
	const boxFilled = !!draft.trim() || attached.length > 0;
	const stashBackAt = useRef(0);
	const stashBox = () => {
		addStash(paneId, {
			id: crypto.randomUUID(),
			text: draft.trim() ? box.text : "",
			files: attached,
		});
		setDraft("");
		setBash(false);
		setAttached([]);
	};
	const takeStash = (stash: StashedMessage) => {
		const stashedBash = stash.text.startsWith("!");
		removeStash(paneId, stash.id);
		setDraft(stashedBash ? stash.text.slice(1) : stash.text);
		setBash(stashedBash);
		setAttached((list) => [...list, ...stash.files]);
	};
	const bringBack = (stash: StashedMessage) => {
		if (boxFilled) stashBox();
		takeStash(stash);
		inputRef.current?.focus();
	};
	const stashOrBringBack = () => {
		if (boxFilled) stashBox();
		else if (newestStash) takeStash(newestStash);
	};
	const deleteStash = (stash: StashedMessage) => {
		removeStash(paneId, stash.id);
		toast("Stashed message deleted", {
			action: { label: "Undo", onClick: () => addStash(paneId, stash) },
		});
	};
	const attach = (files: File[]) => {
		const media = files.filter(
			(f) => f.type.startsWith("image/") || f.type.startsWith("video/"),
		);
		// Any other file is attached too, not typed in as its path: it goes
		// with the message, to the host as well for a remote session.
		const others = files
			.filter((f) => !media.includes(f))
			.map((f) => ({ name: f.name, path: window.webUtils.getPathForFile(f) }))
			.filter((f) => f.path);
		if (others.length > 0) {
			setAttached((list) => [
				...list,
				...others.map(({ name, path }) => ({
					path: Promise.resolve(path),
					preview: { url: path, name, file: true as const },
				})),
			]);
			inputRef.current?.focus();
		}
		if (media.length === 0) return others.length > 0;
		// Saving a screenshot (read, sent to the main process, written) takes
		// a while for a big one: the preview doesn't wait for it.
		const saving = attachmentPaths(media);
		const items = media.map((file, index): (typeof attached)[number] => ({
			path: saving.then(
				(paths) => paths[index] ?? "",
				() => "",
			),
			preview: file.type.startsWith("video/")
				? { url: URL.createObjectURL(file), video: true as const }
				: URL.createObjectURL(file),
		}));
		setAttached((list) => [...list, ...items]);
		inputRef.current?.focus();
		saving.then(
			(paths) => {
				const host = useTabsStore.getState().panes[paneId]?.odinRemote;
				if (host)
					for (const path of paths)
						if (path) void copyToHost(path, host).catch(() => undefined);
			},
			(error) => {
				setAttached((list) => list.filter((item) => !items.includes(item)));
				useChatStash.getState().dropFiles(paneId, items);
				toast.error(String(error));
			},
		);
		return true;
	};
	dropRef.current = attach;
	const inputRef = useRef<HTMLTextAreaElement>(null);
	const boxShown = useRef(true);
	useEffect(() => {
		boxShown.current = true;
		return () => {
			boxShown.current = false;
		};
	}, []);
	const write = electronTrpc.terminal.write.useMutation();
	const utils = electronTrpc.useUtils();
	// Hold Space on an empty box (or the mic) to talk - live sessions only.
	const canTalk = !onResume && !onSend;
	const voice = useHoldToTalk({
		paneId,
		onText: (text) => {
			setDraft((d) => (d.trim() ? `${d.trimEnd()} ${text}` : text));
			inputRef.current?.focus();
		},
		onTap: () => setDraft((d) => `${d} `),
	});
	const setChat = useSessionView((s) => s.setChat);
	const sendNowKeys = useHotkeyDisplay("CHAT_SEND_NOW").text;
	const stashDisplay = useHotkeyDisplay("CHAT_STASH").text;
	const stashKeys = useBinding("CHAT_STASH") ? stashDisplay : "";
	// "" when the stop is unassigned in Settings -> Keyboard.
	const stopDisplay = useHotkeyDisplay("STOP_TURN").text;
	const stopKeys = useBinding("STOP_TURN") ? stopDisplay : "";
	// Type `/` and the agent's skills/commands are searchable, like the New
	// Session dialog. Picking one fills in `/name `; Enter then sends it.
	const { data: skillList = [] } = electronTrpc.skills.list.useQuery();
	const skills = useMemo(
		() => [...BUILT_IN_COMMANDS, ...skillList],
		[skillList],
	);
	const [menuClosed, setMenuClosed] = useState(false);
	const [selected, setSelected] = useState(0);
	const token = bash ? undefined : skillToken(draft);
	const matches = useMemo(
		() => (token === undefined || menuClosed ? [] : matchSkills(skills, token)),
		[skills, token, menuClosed],
	);
	// Type `@` and Library's rows (artifacts, Notion pages, links, saved docs)
	// and the checkout's files are searchable. A file fills in `@path `, which
	// Claude Code reads as "look at this file"; a Library row fills in its
	// link. A session on the remote host has its files there, so it gets
	// Library's links only.
	const remote = useTabsStore((s) => !!s.panes[paneId]?.odinRemote);
	const fileCwd = remote ? undefined : (filesCwd ?? undefined);
	const atToken = bash ? undefined : fileToken(draft);
	const { data: files = [], isFetched: filesFetched } =
		electronTrpc.sessionFiles.list.useQuery(
			{ cwd: fileCwd ?? "" },
			{ enabled: atToken !== undefined && !!fileCwd, staleTime: 30_000 },
		);
	const { items: library } = useLibraryItems();
	const options = useMemo(() => {
		if (menuClosed) return [];
		if (atToken !== undefined)
			return [
				...matchLibrary(library, atToken, !remote).map(({ item, mention }) => ({
					key: `library:${item.key}`,
					label: item.title,
					detail: `${LIBRARY_BADGE[item.source]} · ${siteOf(item.url) || item.from}`,
					insert: (text: string) => insertMention(text, mention),
					enterPicks: true,
				})),
				...(fileCwd ? matchFiles(files, atToken) : []).map((path) => ({
					key: path,
					label: path.slice(path.lastIndexOf("/") + 1),
					detail: path.slice(0, path.lastIndexOf("/") + 1),
					insert: (text: string) => insertFile(text, path),
					enterPicks: true,
				})),
			];
		return matches.map((skill) => ({
			key: skill.name,
			label: `/${skill.name}`,
			detail: skill.description,
			insert: (text: string) => insertSkill(text, skill.name),
			// Enter only picks a name you were typing.
			enterPicks: enterPicks(skill.name, token ?? ""),
		}));
	}, [menuClosed, atToken, files, matches, token, library, remote, fileCwd]);
	// An `@` with nothing to pick says so, rather than showing no list at all.
	const noFiles =
		!menuClosed &&
		atToken !== undefined &&
		(filesFetched || !fileCwd) &&
		!options.length
			? files.length || library.length
				? `Nothing in Library or files matches @${atToken}`
				: "Nothing to pick: no files here and Library is empty"
			: null;
	const activeIndex = Math.min(selected, Math.max(options.length - 1, 0));
	const pick = (option: (typeof options)[number]) => {
		setDraft(option.insert);
		setSelected(0);
	};
	useEffect(() => {
		inputRef.current?.focus();
	}, []);
	// The picker's choice until a reply on the new model shows it.
	const [pickedModel, setPickedModel] = useState<string | null>(null);
	const { data: modelNames } = electronTrpc.terminal.claudeModelNames.useQuery(
		undefined,
		{ enabled: !!model, retry: false, staleTime: 60 * 60_000 },
	);
	// The one it runs on goes by its own id: an older session, or one on a
	// remote host, can be on another version than the `claude` here offers.
	const modelLabel = (option: { value: string; label: string }) =>
		(model && modelAlias(model) === option.value && modelVersion(model)) ||
		modelNames?.[option.value] ||
		option.label;
	// biome-ignore lint/correctness/useExhaustiveDependencies: a new reply's model is the trigger
	useEffect(() => setPickedModel(null), [model]);
	// `command` (the model picker's /model) goes as it is, and leaves the
	// draft and its attachments in the box.
	const send = async (now = false, command?: string) => {
		const body = command ?? draft.trim();
		const sending = bash || command ? [] : attached;
		if (!body && sending.length === 0) return;
		// A resume swaps this box for another, which would drop the attachments:
		// those wait in the stash.
		const returning =
			command || (onResume && newestStash?.files.length)
				? null
				: (newestStash ?? null);
		// The draft stays: the live session's box picks it up.
		if (onResume === HOLD_REPLY) return;
		if (!bash && body === "/login" && sending.length === 0 && onLogin()) {
			setDraft("");
			markSent();
			return;
		}
		// Not in bash mode: the note would run as part of the command.
		const text = command
			? command
			: bash
				? `!${body}`
				: withDismissals(paneId, body);
		if (!command) {
			if (bash) sentAsBash.add(body);
			setDraft("");
			// Now, not via the effect: sending can remount this box (a resume, a
			// menu), and the new one would read the sent text back as a draft.
			markSent();
			setBash(false);
			if (!bash) setAttached([]);
			if (returning) {
				// In the store too: a box that remounts here reads it from there.
				useChatDrafts.getState().save(paneId, returning.text);
				takeStash(returning);
				stashBackAt.current = Date.now();
			}
		}
		const boxStillHolds = (stash: StashedMessage) =>
			boxRef.current.text === stash.text &&
			stash.files.every((file) => boxRef.current.files.includes(file));
		const paths = await Promise.all(sending.map((item) => item.path));
		// On its way here: its files stay here, and it goes with the resume.
		// Even when the box offers a resume: the move kills the host's Claude
		// before it lands, and a resume of its own would run on the host it left.
		if (isMoving(paneId)) {
			onSent(
				text,
				sending.map((item) => item.preview),
				true,
			).holdForMove([text, ...paths].filter(Boolean).join(" "));
			return;
		}
		// A session on the remote host can't read this computer's files:
		// they go there first, and it gets the copies' paths.
		const onHost =
			!onResume &&
			!onSend &&
			!!useTabsStore.getState().panes[paneId]?.odinRemote;
		const handle = onSent(
			text,
			sending.map((item) => item.preview),
			onHost,
		);
		if (onResume) {
			onResume([text, ...paths].filter(Boolean).join(" "));
			return;
		}
		if (onSend) {
			onSend([text, ...paths].filter(Boolean).join(" "));
			return;
		}
		try {
			if (onHost) {
				handle.copying(paths.length > 0);
				// Attachments started copying when pasted; only the text is new.
				const [sent, hostPaths] = await Promise.all([
					electronTrpcClient.remoteHost.filesToHost.mutate({
						text,
						paths: [],
						host: useTabsStore.getState().panes[paneId]?.odinRemote,
					}),
					hostPathsOf(paths, useTabsStore.getState().panes[paneId]?.odinRemote),
				]);
				// Queued, not typed: the host may be down or Claude restarting.
				void deliverOnHost(
					paneId,
					{
						...handle,
						// A Claude stopped for being idle restarts with it. Without
						// this, Enter woke it bare and the reply was typed into a
						// Claude still booting, which dropped it: Not delivered.
						// Attachments have to be pasted, so those still wait.
						line: hostPaths.length === 0 ? promptLine(sent.text) : undefined,
						type: async () => {
							await pasteAttachments(write.mutateAsync, paneId, hostPaths);
							await typeIntoClaude(write.mutateAsync, paneId, sent.text, now);
						},
					},
					hostDeps(paneId),
				).catch((error) => {
					handle.lost();
					toast.error(error instanceof Error ? error.message : String(error));
				});
				return;
			}
			await pasteAttachments(write.mutateAsync, paneId, paths);
			await typeIntoClaude(write.mutateAsync, paneId, text, now);
		} catch (error) {
			// You opened another session meanwhile: this box is gone, so the
			// message can't go back in it. Its bubble keeps it, Not delivered.
			if (!boxShown.current) handle.lost();
			else {
				handle.drop();
				if (returning && boxStillHolds(returning)) {
					addStash(paneId, returning);
					setDraft(body);
					setBash(bash);
					setAttached((list) => [
						...sending,
						...list.filter((item) => !returning.files.includes(item)),
					]);
				} else if (!command) {
					// After a slow copy the box may hold your next message, or
					// another that failed with this one: keep those too.
					setDraft((now) => [body, now].filter((t) => t.trim()).join("\n"));
					setBash(bash);
					setAttached((list) => [...sending, ...list]);
				}
			}
			sendFailedToast(error);
		}
	};
	return (
		<div className="px-4 pb-3 pt-1">
			<div
				className={cn(
					"relative rounded-[14px] border border-border bg-background grey:not-focus-within:border-input grey:bg-card px-3 pb-2 pt-2.5 focus-within:border-primary/60",
					bash && "border-pink-500/60 focus-within:border-pink-500",
					dragging && "border-primary bg-primary/10",
				)}
			>
				{noFiles && (
					<div className="absolute inset-x-0 bottom-full mb-1.5 rounded-[10px] border border-border bg-popover px-3 py-1.5 text-[12px] text-muted-foreground shadow-[0_12px_40px_rgba(0,0,0,0.5)]">
						{noFiles}
					</div>
				)}
				{options.length > 0 && (
					<div className="absolute inset-x-0 bottom-full mb-1.5 overflow-hidden rounded-[10px] border border-border bg-popover shadow-[0_12px_40px_rgba(0,0,0,0.5)]">
						<div className="max-h-[240px] overflow-y-auto py-1">
							{options.map((option, index) => (
								<button
									key={option.key}
									type="button"
									ref={
										index === activeIndex
											? (el) => el?.scrollIntoView({ block: "nearest" })
											: undefined
									}
									onMouseMove={() => setSelected(index)}
									// The textarea keeps focus: mousedown fires before blur.
									onMouseDown={(event) => {
										event.preventDefault();
										pick(option);
									}}
									className={cn(
										"flex w-full items-baseline gap-2 px-3 py-1 text-left",
										index === activeIndex &&
											"bg-primary/15 shadow-[inset_2px_0_0_var(--primary)]",
									)}
								>
									<span className="max-w-[70%] shrink-0 truncate font-mono text-[13px] font-semibold text-foreground">
										{option.label}
									</span>
									<span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">
										{option.detail}
									</span>
								</button>
							))}
						</div>
					</div>
				)}
				<StashList
					stashes={stashes}
					hint={
						boxFilled || !stashKeys
							? "Back after you send"
							: `${stashKeys} brings it back`
					}
					disabled={voice.phase !== "idle"}
					onBringBack={bringBack}
					onDelete={deleteStash}
				/>
				{attached.length > 0 && (
					<PreviewStrip
						previews={attached.map((item) => item.preview)}
						onRemove={(index) => {
							void attached[index]?.path.then((path) =>
								hostCopies.delete(path),
							);
							setAttached((list) => list.filter((_, i) => i !== index));
						}}
						className="mb-2"
					/>
				)}
				<div className="flex gap-1.5">
					{bash && (
						<span className="font-mono text-[14px] leading-relaxed text-pink-500">
							!
						</span>
					)}
					<textarea
						ref={inputRef}
						// Tells the drawer's window-level Esc to stand aside.
						data-owns-esc={
							replyBoxOwnsEsc({
								menuOpen: options.length > 0 || !!noFiles,
								bash,
								draft,
							}) || undefined
						}
						value={draft}
						rows={1}
						onChange={(event) => {
							const value = event.target.value;
							if (!bash && !draft && value.startsWith("!")) {
								setBash(true);
								setDraft(value.slice(1));
							} else setDraft(value);
							setMenuClosed(false);
						}}
						onPaste={(event) => {
							if (attach([...event.clipboardData.files]))
								event.preventDefault();
						}}
						onKeyDown={(event) => {
							if (isHotkey("CHAT_STASH", event.nativeEvent)) {
								event.preventDefault();
								if (!event.repeat && voice.phase === "idle") stashOrBringBack();
								return;
							}
							if (
								event.key === " " &&
								(voice.holding() || (canTalk && !draft && !bash))
							) {
								event.preventDefault();
								if (!event.repeat) voice.press();
								return;
							}
							if (
								noFiles &&
								event.key === "Escape" &&
								!event.nativeEvent.isComposing
							) {
								event.preventDefault();
								setMenuClosed(true);
								return;
							}
							if (options.length > 0 && !event.nativeEvent.isComposing) {
								// While the menu is open it owns these keys.
								if (event.key === "Escape") {
									event.preventDefault();
									setMenuClosed(true);
									return;
								}
								if (event.key === "ArrowDown" || event.key === "ArrowUp") {
									event.preventDefault();
									const step =
										event.key === "ArrowDown" ? 1 : options.length - 1;
									setSelected((index) => (index + step) % options.length);
									return;
								}
								if (
									(event.key === "Enter" && !event.shiftKey) ||
									event.key === "Tab"
								) {
									const option = options[activeIndex];
									if (option && (event.key === "Tab" || option.enterPicks)) {
										event.preventDefault();
										pick(option);
										return;
									}
								}
							}
							if (
								bash &&
								!draft &&
								(event.key === "Backspace" || event.key === "Escape")
							) {
								event.preventDefault();
								setBash(false);
								return;
							}
							if (
								event.key === "Enter" &&
								!event.shiftKey &&
								!event.nativeEvent.isComposing
							) {
								event.preventDefault();
								// The Enter that sent can repeat or bounce: not into the
								// stash that just filled the box.
								if (event.repeat || Date.now() - stashBackAt.current < 500)
									return;
								void send(isHotkey("CHAT_SEND_NOW", event.nativeEvent));
							}
						}}
						onKeyUp={(event) => {
							if (event.key === " ") voice.release();
						}}
						onBlur={voice.release}
						readOnly={voice.phase !== "idle"}
						placeholder={
							voice.phase === "listening"
								? voice.heard || "Listening... release Space to stop"
								: voice.phase === "processing"
									? voice.heard || "Transcribing..."
									: bash
										? "Run a shell command"
										: placeholder
						}
						// Grows with the text up to ~10 lines, sized by CSS: measuring
						// it in JS forced a layout of the whole conversation per key.
						className={cn(
							"block max-h-[220px] w-full resize-none bg-transparent text-[14px] leading-relaxed text-foreground outline-none [field-sizing:content] placeholder:text-faint-foreground",
							bash && "font-mono",
						)}
					/>
				</div>
				<div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 whitespace-nowrap">
					{!noTerminal && (
						<button
							type="button"
							title="Show sessions as their terminal (Settings > Appearance)"
							onClick={() => setChat(false)}
							className="flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-secondary hover:text-foreground"
						>
							<LuSquareTerminal className="size-3.5" />
							Terminal View
						</button>
					)}
					{model && (
						<select
							aria-label="Model"
							title={
								onResume
									? `Ran on ${model}. Resume the session to change it.`
									: working
										? `Runs on ${model}. Change it once this turn is over.`
										: `Runs on ${model}. Pick another and Odin sends /model to the session - Claude Code also keeps it as the default for new sessions.`
							}
							disabled={working || !!onResume}
							value={pickedModel ?? modelAlias(model)}
							onChange={(event) => {
								setPickedModel(event.target.value);
								void send(false, `/model ${event.target.value}`);
							}}
							className="h-6 shrink-0 cursor-pointer rounded-md bg-foreground/10 pl-1.5 pr-1 text-[11px] text-muted-foreground outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring [color-scheme:inherit] hover:text-foreground disabled:cursor-default disabled:opacity-60"
						>
							{!CHAT_MODELS.some((o) => o.value === modelAlias(model)) && (
								<option value={model}>{model}</option>
							)}
							{CHAT_MODELS.map((option) => (
								<option key={option.value} value={option.value}>
									{modelLabel(option)}
								</option>
							))}
						</select>
					)}
					{!noTerminal && !onResume && <DangerModeToggle paneId={paneId} />}
					{bash ? (
						<span className="ml-auto min-w-0 truncate text-[11px] text-pink-500">
							Bash mode · Backspace on empty to exit
						</span>
					) : (
						<Tooltip delayDuration={200}>
							<TooltipTrigger asChild>
								<button
									type="button"
									aria-label="Keyboard shortcuts"
									className="ml-auto flex size-6 shrink-0 items-center justify-center rounded-md text-faint-foreground outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
								>
									<LuKeyboard className="size-3.5" />
								</button>
							</TooltipTrigger>
							<TooltipContent side="top" align="end" className="text-left">
								<div>Enter to send</div>
								<div>{sendNowKeys} to send now</div>
								<div>Shift+Enter for a new line</div>
								<div>! for bash</div>
								<div>/ for skills</div>
								<div>@ for Library and files</div>
								{stashKeys && <div>{stashKeys} to stash the message</div>}
								{canTalk && <div>Hold Space to talk</div>}
							</TooltipContent>
						</Tooltip>
					)}
					{talkButton}
					{canTalk && (
						<button
							type="button"
							title="Hold to talk"
							aria-label="Hold to talk"
							onPointerDown={(event) => {
								event.preventDefault();
								voice.press(true);
							}}
							onPointerUp={voice.release}
							onPointerLeave={voice.release}
							className={cn(
								"flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-secondary hover:text-foreground",
								voice.phase !== "idle" && "bg-primary/15 text-primary",
							)}
						>
							<LuMic
								className={cn(
									"size-4",
									voice.phase === "listening" && "animate-pulse",
								)}
							/>
						</button>
					)}
					{working ? (
						<button
							type="button"
							title={stopKeys ? `Stop Odin (${stopKeys})` : "Stop Odin"}
							onClick={() =>
								onStop
									? onStop()
									: void interruptClaude(
											write.mutateAsync,
											utils.client.terminal.readScreen.query,
											paneId,
										)
							}
							className="flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground text-background hover:opacity-85"
						>
							<span className="size-[9px] rounded-[2px] bg-background" />
						</button>
					) : (
						<button
							type="button"
							title="Send (Enter)"
							disabled={!draft.trim() && attached.length === 0}
							onClick={() => void send()}
							className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-[14px] font-bold text-primary-foreground hover:brightness-110 disabled:opacity-40"
						>
							↑
						</button>
					)}
				</div>
			</div>
		</div>
	);
}

type DangerStep = { text: string; since: number; stopped?: boolean };

/** Why Autopilot stopped on a reply whose every open item waits for you. */
const GSD_LEFT_FOR_YOU =
	"nothing left it may do on its own. The action items above wait for you: a held command, a send, a merge or a choice only you make.";

/** The reply ends with action items other than "none". */
function hasOpenItems(text: string): boolean {
	const { actions } = splitActionItems(text);
	return !!actions && !noActionItems(actions);
}

/**
 * The Autopilot line, shown only when it has something to say: the command
 * running now and for how long, what the terminal asks, a screen that stopped
 * moving, or where it stopped. A run past 30 seconds says when Odin gives up
 * on it. While Claude just works, a message is on its way to it, or it finished
 * with nothing left to run, there is no line: the switch under the reply box
 * says it is on. A reply whose items all wait for you says so.
 */
function DangerStatus({
	paneId,
	step,
	working,
	waits,
	stillSince,
	leftForYou,
}: {
	paneId: string;
	step: DangerStep | null;
	working: boolean;
	/** What the terminal asks that Autopilot won't answer for you. */
	waits: string | null;
	/** When Claude's screen last changed. */
	stillSince: number;
	/** The reply's action items are all ones Autopilot may not do. */
	leftForYou: boolean;
}) {
	const running = step && !step.stopped ? step : null;
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		if (!running && !working) return;
		const timer = setInterval(() => setNow(Date.now()), 1_000);
		return () => clearInterval(timer);
	}, [running, working]);
	const still = Math.floor((now - stillSince) / 60_000);
	let text: string | null;
	if (running) {
		const seconds = Math.max(0, Math.round((now - running.since) / 1_000));
		text = `Autopilot: ${running.text} (${seconds}s)${seconds >= 30 ? " - Odin stops it if it prints nothing for 5 minutes" : ""}`;
	} else if (waits) text = `Autopilot: ${waits}`;
	else if (working)
		text =
			still >= 2
				? `Autopilot: the session's screen has not changed for ${still} minutes. It may be waiting on something - look in Terminal View.`
				: null;
	else if (step?.stopped) text = `Autopilot: ${step.text}`;
	else if (leftForYou) text = `Autopilot: ${GSD_LEFT_FOR_YOU}`;
	else text = null;
	if (!text) return null;
	return (
		<div className="flex items-center gap-2 border-t border-destructive/40 bg-destructive/15 px-5 py-1.5 text-[12px] text-destructive">
			<LuPlane className="size-3.5 shrink-0" />
			<span
				className="min-w-0 flex-1 truncate select-text cursor-text"
				title={text}
			>
				{text}
			</span>
			<button
				type="button"
				onClick={() => useDangerMode.getState().toggle(paneId, false)}
				className="shrink-0 rounded-md px-1.5 py-0.5 font-medium hover:bg-destructive/20"
			>
				Turn off
			</button>
		</div>
	);
}
