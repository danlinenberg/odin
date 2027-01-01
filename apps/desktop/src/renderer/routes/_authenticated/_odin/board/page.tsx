import type { SelectProject, SelectWorkspace } from "@odin/local-db";
import { BRIEF_DIR } from "@odin/shared/constants";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@odin/ui/dropdown-menu";
import {
	HoverCard,
	HoverCardContent,
	HoverCardTrigger,
} from "@odin/ui/hover-card";
import { toast } from "@odin/ui/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@odin/ui/tooltip";
import { cn } from "@odin/ui/utils";
import { createFileRoute } from "@tanstack/react-router";
import {
	type CSSProperties,
	Fragment,
	memo,
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import type { IconType } from "react-icons";
// biome-ignore lint/style/noRestrictedImports: the Bootstrap cloud is Odin's remote-session icon
import { BsCloud, BsCloudSlash } from "react-icons/bs";
import {
	LuBellPlus,
	LuBellRing,
	LuBookOpen,
	LuCalendarPlus,
	LuCheck,
	LuChevronDown,
	LuChevronLeft,
	LuChevronRight,
	LuCircleCheck,
	LuClipboardCheck,
	LuClock,
	LuCode,
	LuCoffee,
	LuCornerDownRight,
	LuFileText,
	LuFlame,
	LuGitMerge,
	LuGitPullRequest,
	LuHourglass,
	LuInfo,
	LuLaptop,
	LuLayers,
	LuLayoutGrid,
	LuListChecks,
	LuMessageSquare,
	LuMoon,
	LuNetwork,
	LuPause,
	LuPencil,
	LuPlane,
	LuPlay,
	LuPlus,
	LuRadioTower,
	LuRepeat,
	LuRotateCw,
	LuSquareTerminal,
	LuStar,
	LuSun,
	LuTerminal,
} from "react-icons/lu";
import { SiJira, SiNotion, SiSlack } from "react-icons/si";
import { useLaunchTaskSession } from "renderer/hooks/useLaunchTaskSession";
import {
	addToQueuedHostPrompt,
	currentHostBlocker,
	currentLaunchBlocker,
	moveQueuedToMac,
	startQueuedPane,
} from "renderer/hooks/useTaskQueue";
import {
	isHotkey,
	useBinding,
	useHotkey,
	useHotkeyDisplay,
} from "renderer/hotkeys";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { emojify } from "renderer/lib/emoji";
import { formatRelativeTime } from "renderer/lib/formatRelativeTime";
import { canClaimKeyboard } from "renderer/lib/keyboard";
import { SlackEmoji, SlackText } from "renderer/lib/SlackEmoji";
import { electronTrpcClient } from "renderer/lib/trpc-client";
import { coldRestoreState } from "renderer/screens/main/components/WorkspaceView/ContentView/TabsContent/Terminal/state";
import { Terminal } from "renderer/screens/main/components/WorkspaceView/ContentView/TabsContent/Terminal/Terminal";
import * as terminalCache from "renderer/screens/main/components/WorkspaceView/ContentView/TabsContent/Terminal/v1-terminal-cache";
import {
	claudeLaunch,
	remoteControlName,
	remoteControlOn,
	useClaudeCommand,
} from "renderer/stores/claude-command";
import { useDangerMode } from "renderer/stores/danger-mode";
import { sessionDocKey, useDoneStore } from "renderer/stores/done";
import {
	setGroupUpdateSender,
	setSessionMessageSender,
	useGroupUpdates,
} from "renderer/stores/group-updates";
import { useGsdModeEnabled } from "renderer/stores/gsd-mode-enabled";
import { useIdleClose } from "renderer/stores/idle-close";
import { useIdleCompact } from "renderer/stores/idle-compact";
import { useLimitReset } from "renderer/stores/limit-reset";
import { useRecentlyViewed } from "renderer/stores/recently-viewed";
import { useSessionView } from "renderer/stores/session-view";
import { useStartingPanes } from "renderer/stores/starting-panes";
import { useTabsStore } from "renderer/stores/tabs/store";
import type { Pane, PaneStatus } from "renderer/stores/tabs/types";
import { lastAgentHookAt } from "renderer/stores/tabs/useAgentHookListener";
import { useTodayOverview } from "renderer/stores/today-overview";
import {
	boardColumn,
	parkedAfterResume,
	withWaiting,
} from "shared/board-column";
import {
	type BoardSection,
	bySection,
	SECTION_LABEL,
} from "shared/board-section";
import { SAVE_DOC_PROMPT } from "shared/constants";
import { duplicateSessions } from "shared/duplicate-sessions";
import { type BriefUrgency, latestReply, sameReply } from "shared/latest-reply";
import { claimedCheckout } from "shared/launch-gate";
import { sessionUsageLabel } from "shared/machine-load";
import { profileOf } from "shared/odin-profile";
import {
	agentOnScreen,
	backgroundAgentsOnScreen,
	backgroundShellsOnScreen,
	escIsHandledOnScreen,
	inputBoxEmpty,
	limitWaitOnScreen,
	missedStart,
	odinScreenStatus,
	odinScreenWrite,
	remoteConnectLine,
	spacesForCursorForward,
	waitForClaudeDrawn,
} from "shared/odin-screen-status";
import {
	BOARD_TAGS,
	boardTags,
	CUSTOM_TAGS_KEY,
	normalizeTag,
	QUEUE_STARTED_TAG,
	readCustomTags,
} from "shared/odin-tags";
import { isQueuedResume, openingWithQueued } from "shared/queued-resume";
import { remoteCardsToReconnect, tmuxSession } from "shared/remote-reconnect";
import {
	answeredConnectNote,
	answeredLeaderNote,
	GROUP_COLORS,
	GROUP_HEX,
	type GroupColor,
	type GroupNotifyMode,
	type GroupSummary,
	groupName,
	groupNotifyMode,
	keepGroupsTogether,
	leaderNote,
	leaderNoteTargets,
	listGroups,
	memberNote,
	memberNoteTarget,
	noteDelivery,
	type SessionGroup,
	turnEnded,
	withGroup,
	withGroupColor,
	withGroupNotify,
	withLeader,
	withPlaceOf,
} from "shared/session-group";
import {
	PRIORITY_LABEL,
	SESSION_PRIORITIES,
	type SessionPriority,
} from "shared/session-priority";
import { hostsNotTakingLogins, loginFailing } from "./host-stuck";
import {
	moveBlocker,
	setPhoneMove,
	setPhoneReply,
	setPhoneStart,
} from "./phone-resume";
import { useReadableSlackTitles, useSlackReadable } from "./slack-titles";

/** Tags the card shows as their own pill instead of in the #tag line. */
const PILL_TAGS = ["automation", "auto-started", "off-hours"];

/** The ▣ View button's dot: whether the open viewer reaches the app on the host. */
const HOST_LINK_DOT: Record<HostLink, string> = {
	connecting: "bg-amber-400 animate-pulse",
	connected: "bg-emerald-500",
	lost: "bg-red-500",
};
const HOST_LINK_LABEL: Record<HostLink, string> = {
	connecting: "Connecting to the host",
	connected: "Connected to the host",
	lost: "Not connected to the host",
};

import {
	closeHostScreen,
	type HostLink,
	openHostScreen,
	useHostView,
} from "renderer/stores/host-view";
import { openUrl, useInAppBrowser } from "renderer/stores/in-app-browser";
import { rowFinishedWith, rowOfPane } from "../all/all-items";
import { nextSelection, visibleSelection } from "../all/selection";
import {
	MAX_CUSTOM_OPTIONS,
	projectNamed,
	useTaskMeta,
} from "../all/task-meta";
import { useSearchableItems } from "../all/use-all-items";
import { DropHint, useDropTask } from "../components/DropHint";
import { ROW_ICON_BUTTON, useSearchHotkey } from "../components/FeedChrome";
import {
	cardBody,
	type PromptImage,
	restartPrompt,
	sessionTitle,
	untruncatedTitle,
} from "../components/OdinPromptDialog";
import { PersonChip, PersonMark, useTeammate } from "../components/PersonChip";
import { BUTTON, PILL } from "../components/pill";
import {
	DueChip,
	dayOf,
	dueLabel,
	OverdueMark,
	useReminders,
} from "../components/Reminders";
import {
	conditionPrompt,
	hasWatchFor,
	restartedWatches,
	resumeWatchPrompt,
	sessionThread,
	stopWatchPrompt,
	useReplyWatch,
	WatchMark,
	WatchPill,
	WatchReply,
	WatchRowLine,
	WHEN,
	watchConditions,
	watchingFor,
} from "../components/ReplyWatch";
import { QuickAddTask } from "../components/TaskBox";
import {
	CHIP,
	EDGE,
	GroupHeading,
	STACK,
	TaskPicture,
	type Tone,
} from "../components/TaskList";
import { TeammateFaces } from "../components/TeammateFaces";
import { TranscriptView } from "../components/TranscriptView";
import { guardDone } from "../hooks/done-guard";
import { sessionNote, typeWhenFree } from "../hooks/session-messages";
import { autoDoneRun } from "../hooks/useAutomationRunner";
import {
	droppedByHand,
	useBacklogReview,
	useReview,
} from "../hooks/useBacklogReview";
import { CROW_TAG } from "../hooks/useCrow";
import { endSession, useDone } from "../hooks/useDone";
import { useFirstRun } from "../hooks/useFirstRun";
import { useOdinFeeds } from "../hooks/useOdinFeeds";
import { useOdinProfile } from "../hooks/useOdinProfile";
import { useMyTasks, useOdinTasks } from "../hooks/useOdinTasks";
import { useOdinWorkspace } from "../hooks/useOdinWorkspace";
import { usePaneMeta } from "../hooks/usePaneMeta";
import {
	PENDING_FOCUS_TTL_MS,
	usePendingFocus,
} from "../hooks/usePendingFocus";
import { PANE_STATUS } from "../pane-status";
import { BoardProjectSection } from "../projects/BoardProjectSection";
import { groupTaskKeys } from "../projects/project-sections";
import { type SweptRow, sessionFor } from "../review/verdicts";
import { AgentsView, SubagentsButton, SubagentsPill } from "./AgentsView";
import {
	AGENT_TALK,
	AgentTalkIcon,
	AgentTalkPanel,
	TalkWithTeammate,
	TalkWithTeammateButton,
} from "./AgentTalkPanel";
import type { BriefMessage } from "./brief";
import {
	actionItemPullRequests,
	askedPullRequests,
	briefPullRequests,
	ciRunning,
	claimOpened,
	droppedReason,
	elapsedLabel,
	lastMessageAt,
	launchPullRequest,
	launchSlackLink,
	listedPullRequests,
	mergeCheckUrls,
	mergeConflicts,
	mergeReady,
	mergeTargets,
	nextCronFire,
	nothingLeft,
	notionPage,
	onlyLookLeft,
	onlyMergeLeft,
	type PrBlocker,
	postedMessage,
	prBlockers,
	prsDropped,
	pullRequests,
	reviewEnded,
	reviewedPullRequest,
	slackThread,
	sourceLink,
	watchedPullRequests,
} from "./brief";
import {
	ChatView,
	CLAUDE_SIGNED_IN_EVENT,
	CLAUDE_SIGNED_IN_RETRY,
	type ClaudeSignedIn,
	filedUnder,
	GroupUpdateItem,
	hostDeps,
	interruptClaude,
	movedHere,
	needsClaudeLogin,
	replyOnHost,
	SessionStartError,
	typeIntoClaude,
} from "./ChatView";
import { droppedFlags, ownColumn, useCardFlags } from "./card-flags";
import { catchUpSuggestion } from "./catch-up";
import {
	ciWakeMessage,
	ciWakePlan,
	conflictWakeMessage,
	conflictWakePlan,
	conflictWoke,
	gaveUpPanes,
	isMergeColumn,
	skippedForApproval,
	skippedOnBase,
	useCiWake,
	wakesColumn,
	woke,
} from "./ci-wake";
import { DiffIcon, DiffView } from "./DiffView";
import { drawerEscAction, escStaysWithTarget } from "./drawer-esc";
import { drawerViewSwitch } from "./drawer-view-switch";
import {
	type DrawerView,
	loadDrawerFractions,
	saveDrawerFractions,
} from "./drawer-width";
import { HostScreenView } from "./HostScreenView";
import { hostStartDelay } from "./host-start-gap";
import { onIdleArrival, restoreAfterCompact } from "./idle-compact";
import { atResettableLimit, resetsSoon, takeLimitReset } from "./limit-reset";
import { MCP_SIGNED_IN_RETRY, mcpRestartKey } from "./mcp-sign-in-restart";
import { menuTop } from "./menu-fit";
import { withTranscripts } from "./merge-transcripts";
import {
	endMove,
	type HeldMessage,
	holdForMove,
	startMove,
	withHeld,
} from "./moving-home";
import { NextInLine, NextInLineStrip } from "./NextInLine";
import { NightAgentLive } from "./NightAgentLive";
import {
	PING_WHEN_TITLE,
	PingItems,
	type PingOptions,
	PingWhenButton,
	PingWhenForm,
} from "./PingWhenButton";
import {
	invalidKeyResumeKey,
	PLAN_LIMIT_OPENING,
	planLimitEnds,
	planLimitNotice,
	planLimitResumeKey,
	restartedOnKey,
} from "./plan-limit-resume";
import {
	type BriefDrop,
	HoverBrief,
	PrLine,
	SessionBrief,
} from "./SessionBrief";
import {
	PREFIX as REMIND_PREFIX,
	RemindButton,
	remindSession,
	SessionReminders,
} from "./SessionReminders";
import { scanScreen } from "./scan-screen";
import {
	clampSessionListWidth,
	DEFAULT_SESSION_LIST_W,
	loadSessionListWidth,
	saveSessionListWidth,
	sessionListControls,
} from "./session-list-width";
import {
	SWITCH_SORTS,
	SWITCH_SORTS_SHORT,
	type SwitchSort,
	sessionOrder,
	statusAt,
} from "./session-order";
import { mergePrompt, parkable, resumable } from "./session-pick";
import { type TodayCard, TodayOverview, TodayWarm } from "./TodayOverview";
import { shouldShowToday } from "./today";
import { TRANSIENT_RETRY, transientRetryKey } from "./transient-retry";
import { moveToVsCode } from "./vscode-move";
import { FirstTaskStopped, Welcome } from "./Welcome";

/**
 * The same marks the feed tabs use, so a section header reads as its source at
 * a glance. Kept here rather than in shared/board-section - that module is
 * imported by the main process, which has no business loading React icons.
 */
const SECTION_ICON: Record<BoardSection, IconType> = {
	// Not a source - the sessions you marked as the ones that matter.
	starred: LuStar,
	// Not a source - its turn ended in the last JUST_DONE_MS.
	recent: LuCircleCheck,
	// Not a source - a task that exists but hasn't started.
	queued: LuHourglass,
	// Not a source - "Ping me" is on and nobody has answered yet.
	waiting: LuBellRing,
	// Not a source - a session you put down on purpose.
	parked: LuPause,
	slack: SiSlack,
	reactions: SiSlack,
	jira: SiJira,
	pr: LuGitPullRequest,
	notion: SiNotion,
	// Not from a feed - a session you opened yourself.
	normal: LuTerminal,
};

export const Route = createFileRoute("/_authenticated/_odin/board/")({
	component: BoardOrWelcome,
});

/** A profile with no session and no task gets the welcome screen here. */
function BoardOrWelcome() {
	const { stage, isWelcome } = useFirstRun();
	if (stage === "checking") return null;
	return isWelcome ? <Welcome /> : <DevBoardPage />;
}

/**
 * Dev Board - kanban over live agent state, styled per the agreed mock.
 * Columns are the pane statuses the app already tracks; cards jump to the
 * pane; the input launches a new agent session into the selected workspace.
 */

const COLUMNS: { status: PaneStatus }[] = [
	{ status: "working" },
	{ status: "permission" },
	// Turn ended clean, no prompt on screen - nothing to do but ✓ done it.
	{ status: "review" },
	// Statuses reset to idle on app reload (upstream can't trust them), but the
	// PTYs live on in the daemon - alive-but-idle sessions land here instead of
	// vanishing from the board.
	{ status: "idle" },
];

interface BoardCard {
	pane: Pane;
	tabId: string;
	tabName: string;
	workspaceId: string;
	/** The workspace's own checkout - where a card with no pane cwd runs. */
	repoPath: string;
	status: PaneStatus;
	/** The status it is shown under: its group's, when that differs from its own. */
	place?: PaneStatus;
}

/** Which status a group sits under: its most urgent member's. */
const GROUP_PLACE: PaneStatus[] = ["permission", "review", "working", "idle"];
const groupPlace = (status: PaneStatus) => GROUP_PLACE.indexOf(status);

/**
 * What the mounted terminal is showing right now, as plain text. The board's
 * other screen reads go through the daemon and come back on a timer; a
 * keypress can't wait for that, and the xterm in the drawer already holds the
 * same rows.
 */
/** The top bar's empty slot (layout.tsx) the board fills with ViewToggle. */
const VIEW_TOGGLE_SLOT_ID = "odin-view-toggle";

/** List view / Board view / Today: icon-only, in the top bar's slot. */
function ViewToggle({
	sessionsOpen,
	sessionsDisabled,
	sessionsKey,
	todayOpen,
	onSessions,
	onBoard,
	onToday,
}: {
	sessionsOpen: boolean;
	sessionsDisabled?: boolean;
	sessionsKey: string;
	todayOpen: boolean;
	onSessions: () => void;
	onBoard: () => void;
	onToday: () => void;
}) {
	const segment = (active: boolean) =>
		cn(
			"flex items-center px-2 py-[3px] disabled:opacity-40",
			active
				? "bg-primary text-primary-foreground"
				: "text-foreground/80 hover:bg-accent hover:text-foreground",
		);
	return (
		<div className="flex shrink-0 overflow-hidden rounded-full border border-primary/60 bg-card shadow-sm">
			<button
				type="button"
				aria-label="List view"
				aria-pressed={sessionsOpen}
				title={`List view - the first task in flight, with the task list beside it (${sessionsKey})`}
				disabled={sessionsDisabled}
				onClick={onSessions}
				className={segment(sessionsOpen)}
			>
				<LuSquareTerminal className="size-3.5" aria-hidden />
			</button>
			<button
				type="button"
				aria-label="Board view"
				aria-pressed={!sessionsOpen && !todayOpen}
				title="Board view (the sessions keep running)"
				onClick={onBoard}
				className={segment(!sessionsOpen && !todayOpen)}
			>
				<LuLayoutGrid className="size-3.5" aria-hidden />
			</button>
			<button
				type="button"
				aria-label="Today view"
				aria-pressed={!sessionsOpen && todayOpen}
				title="Today view - your open work in plain words: what needs you, what is running, what waits on someone, and what is due"
				onClick={onToday}
				className={segment(!sessionsOpen && todayOpen)}
			>
				<LuSun className="size-3.5" aria-hidden />
			</button>
		</div>
	);
}

/**
 * The live screen - the last `rows` lines (`baseY`), not the viewport. Scrolled
 * up into the history, the viewport shows no Claude chrome: the agent-gone scan
 * read that as Claude quitting, the drawer dropped the terminal for the chat
 * view, and a cached xterm left scrolled up made the chat view flip between
 * its live and history forms every few seconds.
 */
function visibleScreen(paneId: string): string {
	const xterm = terminalCache.get(paneId)?.xterm;
	if (!xterm) return "";
	const buffer = xterm.buffer.active;
	const lines: string[] = [];
	for (let row = 0; row < xterm.rows; row++) {
		const y = buffer.baseY + row;
		// A row the pane wrapped at a space ends in that space: trimmed, the
		// two words ran together ("tryingagain") in the card's status line.
		const wraps = buffer.getLine(y + 1)?.isWrapped ?? false;
		lines.push(buffer.getLine(y)?.translateToString(!wraps) ?? "");
	}
	return lines.join("\n");
}

/** What a session is called on claude.ai under Remote Control. */
function taskName(card: BoardCard): string {
	return card.pane.odinTaskTitle ?? card.tabName;
}

/**
 * Which checkout this session runs in. `cwd` is only filled in once the pane's
 * terminal mounts (seeded there, then confirmed by OSC-7) - until someone opens
 * the session, the repo picked at launch lives only in `initialCwd`. Mounting
 * the terminal clears `initialCwd` and can leave `cwd` empty; `odinCwd`
 * survives both, so a Resume doesn't fall back to the workspace folder, where
 * `claude --resume` finds no conversation.
 */
function sessionCwd(pane: Pane): string | undefined {
	return pane.cwd ?? pane.initialCwd ?? pane.odinCwd ?? undefined;
}

/**
 * The checkout a card runs in, in one word. Feed-launched sessions have no
 * repo of their own - they run in the workspace's checkout, so name that.
 */
function repoLabel(card: BoardCard): string {
	return (sessionCwd(card.pane) ?? card.repoPath).split("/").pop() || "repo";
}

/** The repo a card works on - a worktree session counts as its parent repo. */
function repoName(card: BoardCard): string {
	return (
		(sessionCwd(card.pane) ?? card.repoPath)
			.replace(/\/\.(claude\/)?worktrees\/.*$/, "")
			.split("/")
			.pop() || "repo"
	);
}

/** Same slug rule as useLaunchTaskSession - to locate a task's prompt file. */
function slugify(title: string): string {
	return (
		title
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, "-")
			.replace(/^-+|-+$/g, "")
			.slice(0, 40) || "task"
	);
}

/**
 * How long a pane's agent hooks have to stay silent before screen-reading is
 * allowed to overrule them. Long enough that an active turn is left alone
 * entirely, short enough that a card stranded by a lost hook is corrected while
 * you're still looking at it.
 *
 * Two minutes rather than the twenty seconds this used to be: a healthy turn
 * goes quiet for as long as its longest single tool call, and measured against
 * real sessions that is over a minute - a test run, a subagent, a big search.
 * Every one of those gaps handed a mid-turn card to the scan below.
 */
const SETTLED_MS = 120_000;
/** How long after a (re)start Continue stays clickable on a live session. */
const RECENT_RESTART_MS = 5 * 60_000;
/**
 * How long the board watches a compaction it started for Claude's prompt to
 * come back, and how often it looks. A long conversation summarizes slowly.
 */
const COMPACT_WATCH_MS = 10 * 60_000;
const COMPACT_POLL_MS = 2_500;

/** The pane whose drawer was open, so a reload reopens it. */
const OPEN_DRAWER_KEY = "odin-open-drawer";

/** Width of the Odin icon rail in layout.tsx - the drawer stops here. */
const RAIL_W = 52;

/** Narrowest the drawer goes, in px. */
const MIN_DRAWER_W = 480;

// Built via string escapes - ANSI sequences are control chars by definition
/** How much of a live session's scrollback the board polls. */
const SCROLLBACK_LIVE_TAIL_BYTES = 512 * 1024;

const ANSI_RE =
	// biome-ignore lint/suspicious/noControlCharactersInRegex: matching them is the point
	/\x1b\[[0-9;?<>]*[a-zA-Z]|\x1b\][^\x07]*(?:\x07|\x1b\\)|\x1b[()][A-Z0-9]|\x1b[=>]|[\x00-\x08\x0b-\x1f]/g;
/**
 * Read-only history for a dead pane (killed or previous-run), without
 * respawning anything. A Claude session shows its conversation: Claude Code
 * draws in the alternate screen, so its scrollback is hundreds of cursor-placed
 * repaints that read as run-together words once the escapes are stripped.
 */
function HistoryView({
	card,
	live,
	onDo,
	resuming = false,
}: {
	card: BoardCard;
	live: boolean;
	/** Resume the session with this as its opening message. */
	onDo?: (text: string) => void;
	/** Resume clicked, PTY not up yet: keep the conversation (and what you sent) on screen. */
	resuming?: boolean;
}) {
	const sessionId = useCardSessionId(card);
	// Same query the card's pills run, so this is a cache hit. Claude prunes old
	// transcripts; when the file is gone, the saved screen is all that's left.
	const { error } = useCardTranscript(card, false);
	const chatView = useSessionView((s) => s.chat);
	const pane = useTabsStore((s) => s.panes[card.pane.id]) ?? card.pane;
	if (sessionId && !live && !error && chatView) {
		return (
			<ChatView
				// Its sent bubbles are per pane: reused for another card, they
				// were saved under that card and showed in its chat.
				key={card.pane.id}
				paneId={card.pane.id}
				sessionId={sessionId}
				cwd={sessionCwd(card.pane) ?? card.repoPath}
				workspaceId={card.workspaceId}
				onResumeWith={resuming ? undefined : onDo}
				resuming={resuming}
			/>
		);
	}
	// A fresh launch: the conversation file isn't written until Claude's first
	// turn, and the daemon poll hasn't seen the PTY yet. Not one that already
	// exited: a remote session that failed to connect stays "working" with no
	// transcript, and showed "Starting session..." for good.
	// The live pane: the drawer's card is a copy from when it opened, from
	// before a launch that died at once (command not found) had its exit cause.
	if (error && pane.status === "working" && !pane.odinExitCause)
		return <StartingView label="Starting…" />;
	if (sessionId && !live && !error) {
		return (
			<div className="flex min-h-0 flex-1 flex-col">
				<div className="border-b border-border px-4 py-1.5 text-[10px] font-semibold uppercase tracking-[.4px] text-muted-foreground">
					Conversation history · session ended
				</div>
				<TranscriptView sessionId={sessionId} />
			</div>
		);
	}
	return <ScrollbackView card={card} live={live} onDo={onDo} />;
}

/** Spinner for the gap before a session has anything to show. */
function StartingView({
	label,
	onStartOnMac,
}: {
	label: string;
	/** A task waiting on the remote host's room: start it on this Mac instead. */
	onStartOnMac?: () => void;
}) {
	return (
		<div className="flex flex-1 flex-col items-center justify-center gap-3">
			<div className="flex items-center gap-2 text-[13px] text-working">
				<span className="size-[12px] animate-spin rounded-full border-2 border-working border-t-transparent" />
				{label}
			</div>
			{onStartOnMac && (
				<button
					type="button"
					onClick={onStartOnMac}
					className={cn(
						"rounded-[7px] px-3 py-1.5 text-xs font-semibold",
						BUTTON.secondary,
					)}
				>
					Start on this computer instead
				</button>
			)}
		</div>
	);
}

/** The persisted PTY output, for panes with no Claude conversation behind them. */
function ScrollbackView({
	card,
	live,
	onDo,
}: {
	card: BoardCard;
	live: boolean;
	/** Resume the session with this as its opening message. */
	onDo?: (text: string) => void;
}) {
	// Read the persisted scrollback from disk - always reliable, unlike the
	// embedded xterm which intermittently renders blank in this drawer. Poll
	// while the session is live so the transcript stays current.
	// While live, poll only the tail: the whole file (up to 5MB) was re-read,
	// sent over IPC and ANSI-stripped every 1.5s. The full history shows once
	// the session ends.
	const { data, isLoading } = electronTrpc.terminal.readHistory.useQuery(
		{
			paneId: card.pane.id,
			workspaceId: card.workspaceId,
			...(live ? { tailBytes: SCROLLBACK_LIVE_TAIL_BYTES } : {}),
		},
		live ? { refetchInterval: 1500 } : undefined,
	);
	const ref = useRef<HTMLDivElement>(null);
	const text = (data?.scrollback ?? "").replace(ANSI_RE, "");
	// biome-ignore lint/correctness/useExhaustiveDependencies: new text is the trigger to pin the view to the bottom
	useEffect(() => {
		if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
	}, [text]);

	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<div className="border-b border-border px-4 py-1.5 text-[10px] font-semibold uppercase tracking-[.4px] text-muted-foreground">
				{live
					? "Session transcript · live"
					: "Conversation history · session ended"}
			</div>
			{!live && (
				<SessionStartError
					paneId={card.pane.id}
					text={text}
					canRestart={!!onDo}
				/>
			)}
			<div
				ref={ref}
				className="min-h-0 flex-1 select-text cursor-text overflow-y-auto whitespace-pre-wrap break-words bg-background px-4 py-3 font-mono text-[12px] leading-relaxed text-soft-foreground"
			>
				{isLoading
					? "loading history…"
					: text.trim()
						? text
						: "No saved history for this session."}
			</div>
		</div>
	);
}

/**
 * What "Ping me" watches for a session: its Slack thread or Jira ticket, and
 * every PR it launched on or opened, for approval. Not just the newest few - a
 * session often opens the PR you wait on, then a dozen that auto-merge with no
 * review. Merged ones cost one check, then the watcher skips them.
 */
function useSessionWatchKeys(card: BoardCard | undefined): string[] {
	const paneId = card?.pane.id ?? "";
	const mirrored = usePaneMeta((s) => s.sessionIdByPane[paneId]);
	const added = usePaneMeta((s) => s.linksByPane[paneId]);
	const brief = usePaneMeta((s) => s.briefByPane[paneId]);
	const sessionId = card?.pane.claudeSessionId ?? mirrored ?? null;
	const { data: transcript } =
		electronTrpc.terminal.readClaudeTranscript.useQuery(
			{ sessionId: sessionId ?? "" },
			{ enabled: !!sessionId, retry: false, staleTime: 60_000 },
		);
	if (!card) return [];
	const thread = sessionThread({
		...card.pane,
		brief,
		links: [
			transcript ? slackThread(transcript.links ?? transcript.messages) : null,
			...(added ?? []).map((link) =>
				typeof link === "string" ? link : link.url,
			),
		],
	});
	// The conversations it left a draft in: once you send it, you wait there.
	const drafts = (transcript?.slackDrafts ?? []).map((id) => `slack:${id}`);
	const prs = watchedPullRequests(
		card.pane.odinBrief,
		transcript,
		added ?? [],
	).map((pr) => `pr:${pr.url}`);
	return [...new Set([thread, ...drafts, ...prs])].filter(
		(k): k is string => !!k,
	);
}

/**
 * Keeps each watched session's watch list current: a draft or PR it makes
 * after you turned Ping me on is watched too.
 */
function WatchKeySyncs({ cards }: { cards: BoardCard[] }) {
	// A string, so the board only re-renders this when the watched set changes.
	const watched = useReplyWatch((s) =>
		[...new Set(Object.values(s.watches).flatMap((w) => w.paneId ?? []))]
			.sort()
			.join("\n"),
	).split("\n");
	return cards
		.filter((card) => watched.includes(card.pane.id))
		.map((card) => <WatchKeySync key={card.pane.id} card={card} />);
}

function WatchKeySync({ card }: { card: BoardCard }) {
	const keys = useSessionWatchKeys(card);
	const joined = keys.join("\n");
	const paneId = card.pane.id;
	useEffect(() => {
		if (joined) useReplyWatch.getState().add(joined.split("\n"), paneId);
	}, [joined, paneId]);
	return null;
}

/** The conversation behind a card, for the pills that read it. */
function useCardSessionId(card: BoardCard): string | null {
	const mirrored = usePaneMeta((s) => s.sessionIdByPane[card.pane.id]);
	return card.pane.claudeSessionId ?? mirrored ?? null;
}

/**
 * "This one shipped a PR" - the fact you scan the board for, on the card
 * instead of behind a click. Read from the same transcript the drawer reads, so
 * react-query shares one fetch per session. Newest PR only; the drawer lists
 * the rest.
 */
function useCardTranscript(card: BoardCard, live: boolean) {
	const sessionId = useCardSessionId(card);
	return electronTrpc.terminal.readClaudeTranscript.useQuery(
		{ sessionId: sessionId ?? "" },
		{
			enabled: !!sessionId,
			retry: false,
			staleTime: 60_000,
			// The transcript only grows while the agent is working; a parked
			// session's is frozen.
			refetchInterval: live ? 60_000 : false,
		},
	);
}

/**
 * The Review sweep said the thing this session is working is done or gone -
 * a merged PR, a closed ticket, a thread someone else answered. Same link
 * Review uses to name the session, read the other way round. A suggestion:
 * the card is still yours to close.
 *
 * Never on an auto-started card: your launch reaction is the ask, so "nobody
 * asked" is wrong by construction.
 */
function useDropFor(pane: Pane | undefined) {
	return useReview((review) => dropRowFor(review.swept, pane));
}

function dropRowFor(swept: SweptRow[], pane: Pane | undefined) {
	return pane && !pane.odinTags?.includes("auto-started")
		? swept.find(
				(r) =>
					r.verdict === "DROP" && sessionFor(r, [pane], new Map()) === pane.id,
			)
		: undefined;
}

function DropPill({
	card,
	actions,
}: {
	card: BoardCard;
	actions: CardActions;
}) {
	const row = useDropFor(card.pane);
	return row ? <DropHint row={row} end={() => actions.endCard(card)} /> : null;
}

/** Another live card is on the same ask. The click opens it; Merge makes them one. */
function DuplicateHint({
	card,
	other,
	actions,
}: {
	card: BoardCard;
	other: BoardCard | undefined;
	actions: CardActions;
}) {
	if (!other) return null;
	return (
		<div
			className={cn(
				"mt-1 flex items-start gap-2 rounded-[5px] px-[7px] py-px text-[11px] font-medium",
				PILL.attention,
			)}
		>
			<button
				type="button"
				title="Looks like the same ask as another session - open it"
				onClick={(event) => {
					// The card itself opens its own drawer; the hint opens the other one.
					event.stopPropagation();
					usePendingFocus.getState().focus(other.pane.id);
				}}
				className="line-clamp-2 min-w-0 flex-1 text-left hover:brightness-125"
			>
				Duplicate? Same ask as “{actions.cardTitle(other)}”
			</button>
			<button
				type="button"
				title="Merge - one new session carries both on as one task; these two go to Done"
				onClick={(event) => {
					event.stopPropagation();
					actions.mergeCards([card, other]);
				}}
				className="flex shrink-0 items-center gap-1 underline underline-offset-2 hover:brightness-125"
			>
				<LuGitMerge className="size-3" aria-hidden />
				Merge
			</button>
		</div>
	);
}

function MergeOnlyPill({ card }: { card: BoardCard }) {
	const { data } = useCardTranscript(card, card.status === "working");
	if (!data || !onlyMergeLeft(data.messages)) return null;
	// The PR the merge item names ("Merge #12"), else the newest one.
	const pr = mergeTargets(data.messages)[0];
	return (
		<button
			type="button"
			disabled={!pr}
			title={
				pr
					? `Open ${pr.url} to merge it`
					: "The only action item left is merging the PR"
			}
			onClick={(event) => {
				// The card itself opens the drawer; the pill opens GitHub.
				event.stopPropagation();
				if (pr) openUrl(pr.url);
			}}
			className={cn(
				"inline-flex items-center gap-1 rounded-[5px] px-[7px] text-[11px] font-medium enabled:hover:brightness-125",
				PILL.success,
			)}
		>
			<LuGitMerge className="size-3" />
			Just merge{pr ? ` #${pr.number}` : ""}
		</button>
	);
}

/**
 * The PRs a card is about. A card launched on a PR leads with that PR: the
 * newest one the agent quoted is often just a related PR it mentioned.
 */
function useCardPrs(card: BoardCard, live: boolean) {
	const { data } = useCardTranscript(card, live);
	const quoted = data ? pullRequests(data.messages) : [];
	const launched = launchPullRequest(card.pane.odinBrief);
	const prs = launched
		? [launched, ...quoted.filter((pr) => pr.url !== launched.url)]
		: quoted;
	return {
		prs,
		review: reviewedPullRequest(card.pane.odinBrief, data?.messages ?? []),
	};
}

/**
 * A Today session line's facts in plain words: where it runs, its repo, how
 * long since its last message, and each of its pull requests with its state.
 */
function TodayFacts({ card }: { card: BoardCard }) {
	const live = card.status === "working";
	// The same PRs the session's brief lists, by the same rule, so the two
	// never disagree: every one it quoted across the session, less the ones
	// you hid and others' PRs it only linked.
	const { data: transcript } = useCardTranscript(card, live);
	const added = usePaneMeta((s) => s.linksByPane[card.pane.id]);
	const hidden = usePaneMeta((s) => s.hiddenByPane[card.pane.id]);
	const quoted = watchedPullRequests(
		card.pane.odinBrief,
		transcript,
		added ?? [],
	);
	const urls = quoted.map((pr) => pr.url);
	const { data } = electronTrpc.terminal.pullRequestStates.useQuery(
		{ urls },
		{ enabled: urls.length > 0, retry: false, staleTime: 60_000 },
	);
	const launchThread = launchSlackLink(card.pane.odinBrief);
	const prs = briefPullRequests(
		quoted,
		data,
		new Set([
			...(launchPullRequest(card.pane.odinBrief)?.url ?? []),
			...listedPullRequests(
				launchThread && postedMessage(transcript?.messages ?? [], launchThread),
			),
			...askedPullRequests(transcript?.links ?? transcript?.messages ?? []),
			...actionItemPullRequests(transcript?.messages ?? []),
			...(added ?? []).map((link) =>
				typeof link === "string" ? link : link.url,
			),
		]),
		hidden ?? [],
	).slice(0, 3);
	const host = card.pane.odinRemote;
	// A dot before every fact but the first: one that has nothing to say
	// (no age yet, no pull request) leaves no stray dot.
	const sep = "before:mr-1.5 before:content-['·']";
	return (
		<>
			<span>{host ? `runs on ${host}` : "runs on this computer"}</span>
			<span className={sep}>
				in <RepoPill card={card} />
			</span>
			<AgePill
				card={card}
				live={live}
				fallback={undefined}
				prefix="last message "
				className={sep}
			/>
			{prs.length > 0 && (
				// Under the facts, one line each, as the session's brief shows them.
				<span className="flex min-w-0 basis-full flex-col gap-0.5 pt-0.5">
					{prs.map((pr) => (
						<PrLine key={pr.url} pr={pr} status={data?.[pr.url]} />
					))}
				</span>
			)}
		</>
	);
}

/** Someone else's PR, waiting on my review. The pill opens it on GitHub. */
function ReviewPill({ card }: { card: BoardCard }) {
	const { review } = useCardPrs(card, card.status === "working");
	if (!review) return null;
	return (
		<button
			type="button"
			title={`Open ${review.url} to review it`}
			onClick={(event) => {
				// The card itself opens the drawer; the pill opens GitHub.
				event.stopPropagation();
				openUrl(review.url);
			}}
			className={cn(
				"inline-flex items-center gap-1 rounded-[5px] px-[7px] text-[11px] font-medium hover:brightness-125",
				PILL.attention,
			)}
		>
			<LuGitPullRequest className="size-3" />
			Review #{review.number}
		</button>
	);
}

function PrPill({ card, live }: { card: BoardCard; live: boolean }) {
	const { prs } = useCardPrs(card, live);
	const pr = prs[0];
	if (!pr) return null;
	// Plain text: a click falls through to the card and opens the drawer.
	return (
		<span>
			PR #{pr.number}
			{prs.length > 1 ? ` +${prs.length - 1}` : ""}
		</span>
	);
}

/**
 * The card's chip while its session is in Autopilot; nothing when it is off,
 * or when Autopilot is on for every session (Settings > Sessions): a chip on
 * every card then says nothing.
 */
function GsdPill({ paneId }: { paneId: string }) {
	const on = useDangerMode((state) => !!state.on[paneId]);
	const global = useGsdModeEnabled((s) => s.global);
	if (!on || global) return null;
	return (
		<span
			title="Autopilot is on: Odin makes the calls itself and runs this session's commands without asking"
			className="inline-flex items-center gap-1 font-medium text-destructive"
		>
			<LuPlane className="size-3" aria-hidden />
			Autopilot
		</span>
	);
}

/** "2 agents" while this card's session has subagents out - see AgentsView. */
function AgentsPill({ card }: { card: BoardCard }) {
	const sessionId = useCardSessionId(card);
	return (
		<SubagentsPill sessionId={sessionId} live={card.status === "working"} />
	);
}

/** Who this session's agent talks with (a teammate's agent), if anyone. */
function useAgentTalk(paneId: string) {
	const on = electronTrpc.agentTalk.settings.useQuery().data?.on === true;
	// One query for the whole board, shared by every card and row through the cache.
	const talk = electronTrpc.agentTalk.talking.useQuery(undefined, {
		enabled: on,
		refetchInterval: 15_000,
	}).data?.[paneId];
	return on ? talk : undefined;
}

/** The session list's Agent to agent mark: the board pill's bot icon, who it is on hover. */
function AgentTalkMark({ paneId }: { paneId: string }) {
	const talk = useAgentTalk(paneId);
	if (!talk) return null;
	const label = `Agent to agent: talking with ${talk.name}'s agent${talk.quiet ? ` (${talk.quiet})` : ""}`;
	return (
		<Tooltip delayDuration={150}>
			<TooltipTrigger asChild>
				<span className="mr-1 inline-flex align-[-2px]">
					<AgentTalkIcon
						role="img"
						aria-label={label}
						className={cn(
							"size-3.5",
							talk.quiet ? "text-muted-foreground" : AGENT_TALK.text,
						)}
					/>
				</span>
			</TooltipTrigger>
			<TooltipContent side="bottom" className="max-w-[280px]">
				{label}
			</TooltipContent>
		</Tooltip>
	);
}

/** "Agent to agent" on a card whose session talks with a teammate's agent: the drawer shows the conversation. */
function AgentTalkPill({
	card,
	title,
	contact,
}: {
	card: BoardCard;
	title: string;
	contact: string | null;
}) {
	const talk = useAgentTalk(card.pane.id);
	const shown = useCardTeammate(card, title, contact);
	if (!talk) return null;
	// The outer span takes the row's "·" separator, so it sits before the chip, not inside it.
	return (
		<span className="inline-flex min-w-0 items-center">
			<span
				title={`Talking with ${talk.name}'s agent${talk.quiet ? ` (${talk.quiet})` : ""} - open the session to read it`}
				className={cn(
					"inline-flex min-w-0 items-center gap-1 rounded-[5px] px-[7px] text-[11px] font-medium",
					talk.quiet ? PILL.neutral : AGENT_TALK.badge,
				)}
			>
				<AgentTalkIcon className="size-3 shrink-0" aria-hidden />
				<TeammateFaces
					name={talk.name}
					except={shown?.name}
					className="size-3.5"
				/>
				<span className="truncate">Agent to agent · {talk.name}</span>
			</span>
		</span>
	);
}

/** The drawer's "Agents" button, for the session the drawer shows. */
function DrawerAgentsButton({
	card,
	...rest
}: {
	card: BoardCard;
	alive: boolean;
	open: boolean;
	onClick: () => void;
}) {
	const sessionId = useCardSessionId(card);
	return <SubagentsButton sessionId={sessionId} {...rest} />;
}

function NotionPill({ card, live }: { card: BoardCard; live: boolean }) {
	const { data } = useCardTranscript(card, live);
	const page = data ? notionPage(data.messages) : null;
	if (!page) return null;
	// Plain text, like PrPill: a click falls through to the card and opens the drawer.
	return <span title={page.title ?? page.url}>Notion</span>;
}

/**
 * Which repo this card's work landed in.
 *
 * The pane only records where it was launched, and every feed-started session
 * launches in the same catch-all directory - so the old label read `dev` on
 * card after card. The transcript records where the agent actually went, and
 * a worktree resolves to the repo that owns it rather than its branch name.
 * Falls back to the launch directory while the transcript is still loading, or
 * for a pane too old to carry a conversation id.
 */
function RepoPill({ card }: { card: BoardCard }) {
	const sessionId = useCardSessionId(card);
	const { data } = electronTrpc.repos.workingRepoName.useQuery(
		{ claudeSessionId: sessionId ?? "" },
		{ enabled: !!sessionId, retry: false, staleTime: 60_000 },
	);
	return (
		<span
			title={data?.checkout ?? sessionCwd(card.pane) ?? card.repoPath}
			className="truncate"
		>
			{data?.name ?? repoLabel(card)}
		</span>
	);
}

/**
 * Where a session's shell really is, next to where the session's work is: its
 * PRs' worktrees and the checkout it worked in.
 */
function useShellPlace(card: BoardCard, shell: Pane) {
	const sessionId = useCardSessionId(card);
	const { data } = electronTrpc.repos.workingRepoName.useQuery(
		{ claudeSessionId: sessionId ?? "" },
		{ enabled: !!sessionId, retry: false, staleTime: 60_000 },
	);
	// Live PTYs and where each one really is. zsh here sends no OSC-7, so a
	// pane's `cwd` only knows where Odin opened it; the process table knows more.
	// Polled by the shell header (OdinShell): an interval here would add a timer per card.
	// `select` down to strings: the snapshot changes every poll, and returning it
	// whole re-rendered every card with a shell every 5s.
	const { data: livePids = "" } =
		electronTrpc.resourceMetrics.getSnapshot.useQuery(undefined, {
			select: (data) =>
				data.workspaces
					.flatMap((w) => w.sessions)
					.map((session) => session.pid)
					.join(","),
		});
	const { data: shellPid } = electronTrpc.resourceMetrics.getSnapshot.useQuery(
		undefined,
		{
			select: (data) =>
				data.workspaces
					.flatMap((w) => w.sessions)
					.find((session) => session.paneId === shell.id)?.pid,
		},
	);
	const { data: shellCwd } = electronTrpc.terminal.shellCwds.useQuery(
		{ pids: livePids ? livePids.split(",").map(Number) : [] },
		{
			enabled: !!livePids,
			refetchInterval: 5_000,
			select: (cwds) => (shellPid ? cwds[shellPid] : undefined),
		},
	);
	const here = shellCwd ?? shell.cwd ?? shell.initialCwd;
	const inside = (dir: string | null | undefined, root: string) =>
		!!dir && (dir === root || dir.startsWith(`${root}/`));
	/**
	 * In `root` itself - a worktree checked out under it (`.worktrees/x`) is its
	 * own checkout, not the clone's.
	 */
	const inCheckout = (dir: string | null | undefined, root: string) =>
		inside(dir, root) &&
		!/^\/(?:\.claude\/)?\.?worktrees\//.test(
			(dir as string).slice(root.length),
		);
	const workplaces = [
		...(data?.pullRequests ?? []).map((pr) => pr.worktree),
		data?.worktree,
		data?.checkout,
	].filter((dir): dir is string => !!dir);
	const atWork = workplaces.some((root) => inCheckout(here, root));
	return { here, atWork };
}

/**
 * ❯ Shell's dot: green when the shell is live and in this session's work or
 * running what its agent launched, amber when it's live but somewhere else,
 * red when its PTY is gone.
 */
function ShellDot({
	card,
	shell,
	alive,
}: {
	card: BoardCard;
	shell: Pane;
	alive: boolean;
}) {
	const { here, atWork } = useShellPlace(card, shell);
	const where = here?.replace(/^\/Users\/[^/]+/, "~");
	const [title, color] = !alive
		? ["Disconnected - open it to start a new one", "bg-danger"]
		: atWork || shell.odinAgentRun
			? [`Live, in ${where}`, "bg-success"]
			: [
					`Live, but in ${where ?? "an unknown directory"} - not in this session's worktree`,
					"bg-attention",
				];
	return (
		<span
			title={title}
			className={cn("inline-block size-[6px] rounded-full", color)}
		/>
	);
}

/**
 * The session's Shells - the main one and each named one an agent ran - and
 * the folder the shown one is in. Picking a Shell switches the drawer to it.
 */
function ShellPlaceMenu({
	card,
	shell,
	shells,
	onSelectShell,
	onOpenInVsCode,
	onOpenOnHost,
}: {
	card: BoardCard;
	shell: Pane;
	/** Every Shell of the session, by name ("" is the main one). */
	shells: (readonly [string, Pane])[];
	onSelectShell: (name: string) => void;
	onOpenInVsCode: (dir: string) => void;
	/** A session on the host: its folder there, in VS Code over SSH. */
	onOpenOnHost?: () => void;
}) {
	const { here } = useShellPlace(card, shell);
	const basename = (dir: string) => dir.split("/").pop() || dir;
	const where = here?.replace(/^\/Users\/[^/]+/, "~");
	const [open, setOpen] = useState(false);
	const shownName = shells.find(([, pane]) => pane.id === shell.id)?.[0];
	return (
		<DropdownMenu open={open} onOpenChange={setOpen}>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					title={where ? `Shell is in ${where}` : "This session's Shells"}
					className="flex min-w-0 max-w-[200px] items-center gap-1 rounded-r-md border-l border-background bg-secondary px-2 py-1 text-xs font-medium text-muted-foreground hover:text-foreground"
				>
					<span className="truncate">
						{shownName || (here ? basename(here) : "…")}
					</span>
					<span className="text-[10px] opacity-70">▾</span>
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end" className="w-80">
				<DropdownMenuLabel className="text-[10px] font-normal text-muted-foreground">
					This session's Shells
				</DropdownMenuLabel>
				{shells.map(([name, pane]) => (
					<DropdownMenuItem
						key={pane.id}
						onSelect={() => onSelectShell(name)}
						className="flex items-center gap-2 text-xs"
					>
						<span className="w-3 text-primary">
							{pane.id === shell.id ? "✓" : ""}
						</span>
						<span className="flex items-center gap-1 font-semibold">
							<LuTerminal className="size-3" />
							{name || "Shell"}
						</span>
					</DropdownMenuItem>
				))}
				{card.pane.odinRemote && onOpenOnHost && (
					<>
						<DropdownMenuSeparator />
						<DropdownMenuItem
							title="Open this session's folder on the host in VS Code, over SSH"
							onSelect={onOpenOnHost}
							className="flex items-center gap-2 text-xs"
						>
							<span className="w-3" />
							<span className="min-w-0 flex-1 truncate text-muted-foreground">
								On {card.pane.odinRemote}
							</span>
							<span className="shrink-0 rounded bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
								VS Code
							</span>
						</DropdownMenuItem>
					</>
				)}
				{here && (
					<>
						<DropdownMenuSeparator />
						<DropdownMenuItem
							title="Open this folder in VS Code, and continue this conversation there"
							onSelect={() => onOpenInVsCode(here)}
							className="flex items-center gap-2 text-xs"
						>
							<span className="w-3" />
							<span className="min-w-0 flex-1 truncate text-muted-foreground">
								{where}
							</span>
							<span className="shrink-0 rounded bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground">
								VS Code
							</span>
						</DropdownMenuItem>
					</>
				)}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

/**
 * How long this card has been sitting - measured from the last message in the
 * conversation, which is the thing you actually want to know ("nobody has
 * touched this in two days"). The board's own "in this status since" clock is
 * only a fallback: it starts when the board process first saw the pane, so it
 * reads a few minutes for every card after a reload.
 */
function AgePill({
	card,
	live,
	fallback,
	prefix = "",
	className,
}: {
	card: BoardCard;
	live: boolean;
	fallback: number | undefined;
	/** Words before the age, e.g. "last message ". */
	prefix?: string;
	className?: string;
}) {
	const { data } = useCardTranscript(card, live);
	const label = elapsedLabel(
		(data ? lastMessageAt(data.messages) : null) ?? fallback,
	);
	if (!label) return null;
	return (
		<span
			title="Since the last message in this session"
			className={cn("whitespace-nowrap", className)}
		>
			{prefix}
			{label === "now" ? label : `${label} ago`}
		</span>
	);
}

/** How long a card that just landed in Done keeps saying so. */
const JUST_DONE_MS = 10 * 60_000;

/**
 * When the app last took focus; Infinity while it's in the background. The
 * just-done countdown only runs while you're looking, so a card that finished
 * while you were away still says so when you come back.
 */
function useFocusedAt(): number {
	const [focusedAt, setFocusedAt] = useState(() =>
		document.hasFocus() ? 0 : Number.POSITIVE_INFINITY,
	);
	useEffect(() => {
		const onFocus = () => setFocusedAt(Date.now());
		const onBlur = () => setFocusedAt(Number.POSITIVE_INFINITY);
		window.addEventListener("focus", onFocus);
		window.addEventListener("blur", onBlur);
		return () => {
			window.removeEventListener("focus", onFocus);
			window.removeEventListener("blur", onBlur);
		};
	}, []);
	return focusedAt;
}

/**
 * Time left on the just-done countdown, which starts at whichever is later:
 * entering the column, or the app taking focus. `since` 0 (restored off disk)
 * never counts.
 */
function justDoneLeft(
	since: number | undefined,
	focusedAt: number,
	now = Date.now(),
): number {
	if (!since) return 0;
	return Math.max(since, focusedAt) + JUST_DONE_MS - now;
}

/**
 * "just done" on a card whose turn ended in the last JUST_DONE_MS you had the
 * app open, so the one that finished while you looked away stands out.
 */
function JustDonePill({
	since,
	focusedAt,
}: {
	since: number | undefined;
	focusedAt: number;
}) {
	const [now, setNow] = useState(Date.now);
	const left = justDoneLeft(since, focusedAt, now);
	useEffect(() => {
		if (left <= 0 || left === Number.POSITIVE_INFINITY) return;
		const id = setTimeout(() => setNow(Date.now()), left);
		return () => clearTimeout(id);
	}, [left]);
	if (left <= 0) return null;
	return (
		<span
			title="Its turn ended in the last 10 minutes you had Odin open"
			className={cn(
				"inline-flex items-center rounded-[5px] px-[7px] text-[11px] font-medium",
				PILL.success,
			)}
		>
			just done
		</span>
	);
}

/**
 * This session is running under `/loop` - it will wake itself up again, so an
 * idle card isn't done. Read from the schedule calls in its transcript; only
 * asked of a session whose claude is still running, since the schedule dies
 * with it.
 */
function LoopPill({ card }: { card: BoardCard }) {
	const { data, refetch } = useCardTranscript(card, true);
	// The schedule is booked at the very end of a turn - re-read as the card
	// settles, or the last poll mid-turn misses it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: re-read on status change only
	useEffect(() => {
		void refetch();
	}, [card.status]);
	// Tick so the countdown moves on an idle card nobody re-renders.
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const id = setInterval(() => setNow(Date.now()), 30_000);
		return () => clearInterval(id);
	}, []);
	const loop = data?.loop;
	if (!loop) return null;
	const nextAt =
		loop.kind === "wakeup"
			? Date.parse(loop.schedule)
			: nextCronFire(loop.schedule, now);
	// A wakeup past its fire time is mid-turn, not "in -3m".
	const countdown = nextAt && nextAt > now ? elapsedLabel(now, nextAt) : null;
	const at = nextAt
		? new Date(nextAt).toLocaleTimeString([], {
				hour: "2-digit",
				minute: "2-digit",
			})
		: null;
	const next = [
		loop.kind === "cron" && `cron ${loop.schedule}`,
		at && `next run ${at}`,
	]
		.filter(Boolean)
		.join(" - ");
	return (
		<span
			title={`Under /loop - ${next}${loop.prompt ? `\n${loop.prompt}` : ""}`}
			className={cn(
				"inline-flex items-center gap-1 rounded-[5px] px-[7px] text-[11px] font-medium",
				PILL.attention,
			)}
		>
			<LuRepeat className="size-3" aria-hidden />
			{countdown
				? `Loop · ${countdown === "now" ? "<1m" : `in ${countdown}`}`
				: "Loop"}
		</span>
	);
}

/**
 * The badge that answers "which of these is eating the Mac". The header chip
 * already says nine sessions hold 11 GB; this says which three of them do.
 *
 * Same snapshot the chip reads - one query, shared by every card through the
 * React Query cache. Only a heavy session gets one; a parked session's few
 * hundred MB is noise on the card.
 */
function LoadPill({ card }: { card: BoardCard }) {
	// The shell header polls the snapshot; `select` re-renders this pill only
	// when its own session's reading changes.
	const { data: usage } = electronTrpc.resourceMetrics.getSnapshot.useQuery(
		undefined,
		{
			select: (data) =>
				data.workspaces
					.flatMap((workspace) => workspace.sessions)
					.find((session) => session.paneId === card.pane.id),
		},
	);
	if (!usage) return null;
	const { label, heavy } = sessionUsageLabel(usage);
	if (!heavy) return null;
	return (
		<span
			title="What this session's processes are holding right now"
			className={cn(
				"inline-flex items-center gap-1 rounded-[5px] px-[7px] text-[11px] font-medium tabular-nums",
				PILL.attention,
			)}
		>
			<LuFlame className="size-3 shrink-0" aria-hidden />
			{label}
		</span>
	);
}

/**
 * The session's shell, and whether anything is still running in it. A dev
 * server that crashed leaves the shell alive at its prompt - blue would lie.
 * `busy` comes from the same process snapshot LoadPill reads; until it has
 * answered (or on a build whose main process predates it) the chip stays blue.
 */
function ShellChip({
	shellPaneId,
	alive,
}: {
	shellPaneId: string;
	alive: boolean;
}) {
	// Polled by the shell header, like LoadPill.
	const { data: busy } = electronTrpc.resourceMetrics.getSnapshot.useQuery(
		undefined,
		{
			select: (data) =>
				data.workspaces
					.flatMap((workspace) => workspace.sessions)
					.find((session) => session.paneId === shellPaneId)?.busy,
		},
	);
	const [title, label, className] = !alive
		? [
				"This session's shell has exited - open it to start a new one",
				"Shell exited",
				`${PILL.danger} font-semibold`,
			]
		: busy === false
			? [
					"The shell is at its prompt - whatever you ran in it has stopped",
					"Shell stopped",
					`${PILL.attention} font-semibold`,
				]
			: ["This session has a shell running", "Shell", PILL.success];
	return (
		<span
			title={title}
			className={cn(
				"inline-flex items-center gap-1 rounded-[5px] px-[7px] text-[11px] font-medium",
				className,
			)}
		>
			<LuTerminal className="size-3" aria-hidden />
			{label}
		</span>
	);
}

/**
 * Hover info for a board card: full title, status, and the session's latest
 * output (one-shot snapshot of live panes).
 */
function CardHoverContent({
	card,
	text,
}: {
	card: BoardCard;
	/** The full message, when the board has it (Slack feed, launch brief). */
	text: string | null;
}) {
	// Hover shows ONE thing: what this task is about. The live terminal output
	// belongs in the drawer, not a tooltip.
	//
	// Prefer what was persisted on the pane at launch (shared by every build);
	// then the legacy localStorage mirror; then the task's prompt file on disk,
	// which is all an older session left behind.
	const legacyBrief = usePaneMeta((s) => s.briefByPane[card.pane.id]);
	const legacyTitle = usePaneMeta((s) => s.titleByPane[card.pane.id]);
	const legacyContact = usePaneMeta((s) => s.contactByPane[card.pane.id]);
	const title = emojify(
		card.pane.odinTaskTitle ??
			legacyTitle ??
			card.pane.userTitle ??
			card.pane.name ??
			card.tabName,
	);
	const contact = card.pane.odinContact ?? legacyContact ?? null;
	const known = card.pane.odinBrief ?? legacyBrief ?? null;

	const promptPath = card.pane.cwd
		? `${card.pane.cwd}/${BRIEF_DIR}/task-${slugify(title)}.md`
		: null;
	const { data: promptFile } = electronTrpc.filesystem.readFile.useQuery(
		{
			workspaceId: card.workspaceId,
			absolutePath: promptPath ?? "",
			encoding: "utf-8",
		},
		{ enabled: !known && !!promptPath, retry: false },
	);
	const fileBrief =
		promptFile && "content" in promptFile
			? String(promptFile.content)
					.replace(/^Task:\s*/i, "")
					.replace(/\n+Work in the current workspace\.[\s\S]*$/i, "")
					.trim()
			: null;
	// The launch-time brief is usually just the title - don't repeat it.
	const summary =
		text ?? (known && known.trim() !== title.trim() ? known : fileBrief);
	const sessionId = useCardSessionId(card);

	return (
		<div className="flex flex-col gap-2">
			<div className="whitespace-pre-wrap break-words text-[13px] font-semibold text-foreground">
				<SlackText text={title} />
			</div>
			{contact && <PersonChip name={contact} />}
			{summary && (
				<div className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-soft-foreground">
					{summary}
				</div>
			)}
			<HoverBrief sessionId={sessionId} />
		</div>
	);
}

/**
 * Right-click menu for a session card: star it, and the board's tags to toggle.
 * Positioned at the cursor; closes on Escape or click-outside.
 *
 * The built-in list is closed (shared/odin-tags); the field at the bottom adds
 * your own, and × forgets one - its cards keep it in app-state, just unshown.
 */
/** The tower a session wears beside its title while Remote Control is on for it. */
function RemoteMark({ paneId }: { paneId: string }) {
	const on = useClaudeCommand(
		(s) => s.remoteControl === "selected" && s.remotePanes.includes(paneId),
	);
	if (!on) return null;
	return (
		<LuRadioTower
			title="Remote Control on - follow it in claude.ai/code or the Claude app"
			className="mr-1 inline size-3.5 align-[-2px] text-primary"
		/>
	);
}

type HostState = "live" | "connecting" | "off";

/**
 * A remote pane is "live" only once Claude is drawn on its screen. One still
 * reaching its host is "connecting" (the expired AWS sign-in it waits on
 * included), and so is a blank screen: a Restart clears it before the helper
 * prints anything. One whose connect failed is "off".
 */
function connectStateOf(screen: string): HostState {
	const line = remoteConnectLine(screen);
	if (line) return line.startsWith("Could not connect") ? "off" : "connecting";
	return agentOnScreen(screen) ? "live" : "connecting";
}

/**
 * The shape says the state, not only the color: the session list's status dots
 * use the same green, yellow and red for Final Review, Needs you and Failed.
 */
const HOST_MARK: Record<
	HostState,
	{ Icon: IconType; ink: string; title: (host: string) => string }
> = {
	live: {
		Icon: BsCloud,
		ink: "text-success",
		title: (host) =>
			`Connected to ${host}, in tmux - it keeps going with this computer shut`,
	},
	connecting: {
		Icon: BsCloud,
		ink: "animate-pulse text-attention",
		title: (host) => `Connecting to ${host}...`,
	},
	off: {
		Icon: BsCloudSlash,
		ink: "text-danger",
		title: (host) => `Not connected to ${host} - Resume connects again`,
	},
};

/**
 * The cloud a session wears beside its title while it runs on a remote host:
 * green while connected to Claude there, yellow and pulsing while connecting,
 * red and struck through while not.
 */
function HostMark({
	paneId,
	state,
	quiet = false,
	showLocal = false,
}: {
	paneId: string;
	state: HostState;
	/** Grey while connected (the session list): only a problem has a colour. */
	quiet?: boolean;
	/** A session on this computer wears a muted laptop (the session header), not nothing. */
	showLocal?: boolean;
}) {
	const host = useTabsStore((s) => s.panes[paneId]?.odinRemote);
	if (!host && !showLocal) return null;
	const { Icon, ink, title } = host
		? HOST_MARK[state]
		: {
				Icon: LuLaptop,
				ink: "text-muted-foreground",
				title: () => "On this computer",
			};
	// Odin's tooltip, not the browser's: that one took seconds to show.
	return (
		<Tooltip delayDuration={150}>
			<TooltipTrigger asChild>
				<span className="mr-1 inline-flex align-[-2px]">
					<Icon
						aria-label={title(host ?? "")}
						className={cn("size-3.5", !(quiet && state === "live") && ink)}
					/>
				</span>
			</TooltipTrigger>
			<TooltipContent side="bottom" className="max-w-[280px]">
				{title(host ?? "")}
			</TooltipContent>
		</Tooltip>
	);
}

/**
 * One line over the board when several sessions on a host can't log in: the
 * host itself is stuck (out of memory, sshd not answering), so one Reboot
 * for all of them, not R in each pane. A minute after it, every pane on the
 * host tries again by itself, stopped ones too. Reboot hides once AWS says
 * your role may not reboot the host: that user is told to ask an administrator.
 */
function HostDownBanner({
	host,
	sessions,
}: {
	host: string;
	sessions: number;
}) {
	const reboot = electronTrpc.remoteHost.rebootHost.useMutation({
		onError: (error) => toast.error(error.message),
	});
	const allowed = electronTrpc.remoteHost.canRebootHost.useQuery({ host });
	// Only a firm no hides Reboot. While AWS has not answered (slow network,
	// the check failed) the line already says to reboot, so it keeps the button.
	const mayReboot = allowed.data !== false;
	return (
		<div className="flex items-center gap-3 border-b border-border bg-danger/10 px-4 py-2 text-[12px] text-danger">
			<span className="flex-1 select-text cursor-text">
				{reboot.isSuccess
					? `Rebooting ${host} - its sessions reconnect and resume once it is back.`
					: `${host} isn't taking logins: ${sessions} sessions there can't reconnect. ${
							mayReboot
								? "Rebooting it ends what runs there; each session then resumes its conversation."
								: "Ask an administrator to reboot it."
						}`}
			</span>
			{mayReboot && !reboot.isSuccess && (
				<button
					type="button"
					disabled={reboot.isPending}
					onClick={() => reboot.mutate({ host })}
					className={cn(
						"shrink-0 rounded-[7px] px-3 py-1.5 text-xs font-semibold",
						BUTTON.secondary,
					)}
				>
					{reboot.isPending ? "Rebooting..." : `Reboot ${host}`}
				</button>
			)}
		</div>
	);
}

/**
 * A red line over a remote session whose host is out of memory: its Claude
 * stops drawing and typing seems to do nothing, and this says why. Asks the
 * host's latest reading, which its panes send every 30s.
 */
function HostFrozenNotice({
	paneId,
	onMoveHere,
}: {
	paneId: string;
	onMoveHere?: () => void;
}) {
	const host = useTabsStore((s) => s.panes[paneId]?.odinRemote);
	const remote = !!host;
	const { data } = electronTrpc.remoteHost.launchGate.useQuery(
		{ host },
		{ enabled: remote, refetchInterval: 10_000 },
	);
	if (!remote || !data?.frozen) return null;
	return (
		<div className="flex items-center gap-3 border-b border-border bg-danger/10 px-4 py-2 text-[12px] text-danger">
			<span className="flex-1">{data.frozen}</span>
			{onMoveHere && (
				<button
					type="button"
					title="Copy this conversation from the remote host and continue it on this computer"
					onClick={onMoveHere}
					className={cn(
						"flex shrink-0 items-center gap-1.5 rounded-[7px] px-3 py-1.5 text-xs font-semibold",
						BUTTON.secondary,
					)}
				>
					<LuLaptop className="size-3.5" aria-hidden />
					Move to this computer
				</button>
			)}
		</div>
	);
}

/**
 * A yellow line over a session on this computer while claude-auto keeps
 * sessions here on the API key after the plan's limit (~/.claude/plan-limit.json):
 * every Restart comes back on the key until then, and nothing else said why.
 * Use plan does what `claude-auto --use-plan` does and restarts the session.
 */
function PlanLimitNotice({
	paneId,
	onRestart,
}: {
	paneId: string;
	/** Set while the session has a conversation to reopen. */
	onRestart?: () => void;
}) {
	const remote = useTabsStore((s) => !!s.panes[paneId]?.odinRemote);
	const utils = electronTrpc.useUtils();
	const { data: limit } = electronTrpc.remoteHost.planLimit.useQuery(
		undefined,
		{ enabled: !remote, refetchInterval: 30_000 },
	);
	const dropLimit = electronTrpc.remoteHost.usePlan.useMutation({
		onSuccess: () => {
			void utils.remoteHost.planLimit.invalidate();
			onRestart?.();
		},
		onError: (error) => toast.error(error.message),
	});
	if (remote || !limit) return null;
	const ends = planLimitEnds(limit.until);
	return (
		<div className="flex items-center gap-3 border-b border-border bg-attention/10 px-4 py-2 text-[12px] text-attention">
			<span
				className="flex-1"
				title={limit.reason || "The Claude plan hit its usage limit"}
			>
				{planLimitNotice(limit.until)}
			</span>
			<button
				type="button"
				title="Run this session on the Claude plan again, as claude-auto --use-plan does"
				disabled={dropLimit.isPending}
				onClick={() => {
					if (
						!window.confirm(
							`Switch back to the Claude plan${onRestart ? " and restart this session" : ""}?\n\nIf the plan's limit is still in effect (until ${ends}), its next turn fails again and claude-auto moves it back to the API key.`,
						)
					)
						return;
					dropLimit.mutate();
				}}
				className={cn(
					"flex shrink-0 items-center gap-1.5 rounded-[7px] px-3 py-1.5 text-xs font-semibold",
					BUTTON.secondary,
				)}
			>
				Use plan
			</button>
		</div>
	);
}

/**
 * A session's priority as a pill: red High, blue Medium, grey Low. It sits in
 * front of the title on the card and the drawer's row, so the order a column
 * is in reads at a glance.
 */
const PRIORITY_PILL: Record<SessionPriority, string> = {
	high: PILL.danger,
	medium: PILL.working,
	low: PILL.neutral,
};
/** The card's left edge in the priority's hue; Low gets none. */
const PRIORITY_EDGE: Record<SessionPriority, string | undefined> = {
	high: "shadow-[inset_3px_0_0_var(--danger),inset_0_1px_0_rgb(255_255_255/0.04)]",
	medium:
		"shadow-[inset_3px_0_0_var(--working),inset_0_1px_0_rgb(255_255_255/0.04)]",
	low: undefined,
};

function PriorityMark({
	priority,
	short = false,
}: {
	priority?: SessionPriority;
	short?: boolean;
}) {
	if (!priority) return null;
	return (
		<span
			data-priority={priority}
			title={`${PRIORITY_LABEL[priority]} priority - right-click to change`}
			className={cn(
				"mr-1.5 inline-block rounded-[5px] px-[6px] py-[1px] align-[1px] text-[10px] font-bold uppercase tracking-[.3px]",
				PRIORITY_PILL[priority],
			)}
		>
			{short ? PRIORITY_LABEL[priority][0] : PRIORITY_LABEL[priority]}
		</span>
	);
}

/**
 * A session's group as a chip in its colour, before the title on the card.
 * The parent's chip carries a tree icon; `short` is that icon alone, grey, for
 * the session list, where colour is kept for the status.
 */
function GroupMark({
	group,
	short = false,
}: {
	group?: SessionGroup;
	short?: boolean;
}) {
	if (!group) return null;
	const hex = GROUP_HEX[group.color];
	const title = `Group: ${group.name}${group.leader ? " (parent)" : ""} - right-click to change`;
	if (short)
		return group.leader ? (
			<LuNetwork
				data-group={group.name}
				title={title}
				className="mr-1.5 inline size-3 align-[-1px] text-muted-foreground"
			/>
		) : null;
	return (
		<span
			data-group={group.name}
			title={title}
			className="mr-1.5 inline-block max-w-[min(140px,100%)] truncate rounded-[5px] px-[6px] py-[1px] align-[-2px] text-[10px] font-bold tracking-[.3px]"
			style={{
				color: hex,
				background: `color-mix(in oklab, ${hex} 18%, transparent)`,
			}}
		>
			{group.leader && (
				<>
					<LuNetwork className="mr-1 inline size-2.5 align-[-1px]" />
					Parent ·{" "}
				</>
			)}
			{group.name}
		</span>
	);
}

/**
 * On a group member: the session that leads it, by title. A click opens the
 * leader. Nothing for the leader itself or a group with no leader.
 */
function LedBy({ paneId, actions }: { paneId: string; actions: CardActions }) {
	const leaderId = useTabsStore((state) =>
		memberNoteTarget(state.panes, paneId),
	);
	if (!leaderId) return null;
	const title = actions.paneTitle(leaderId);
	return (
		<button
			type="button"
			data-led-by={leaderId}
			title={`Child of "${title}" - open it`}
			onClick={(event) => {
				event.stopPropagation();
				actions.openPane(leaderId);
			}}
			className="mt-0.5 block max-w-full truncate text-left text-[11px] font-medium text-muted-foreground hover:text-foreground hover:underline"
		>
			<LuCornerDownRight className="mr-1 inline size-3 align-[-2px]" />
			Child of {title}
		</button>
	);
}

/** "Parent notes the others": what each choice does when the parent's turn ends. */
const GROUP_NOTIFY_CHOICES: {
	mode: GroupNotifyMode;
	label: string;
	title: string;
}[] = [
	{
		mode: "off",
		label: "Off",
		title: "The parent's finished turns are not passed on to the group",
	},
	{
		mode: "ask",
		label: "Ask me first",
		title:
			'Each time the parent\'s turn ends, its card and drawer get an action item, "Send this update to the group": pick the sessions it matters to and press Send. Nothing is typed until you do',
	},
	{
		mode: "always",
		label: "Always",
		title:
			"Each time the parent's turn ends, Odin types a short note into every other session in the group, pointing at the parent's transcript. A working session gets it when its turn ends",
	},
];

/**
 * The right-click menu's Group section: join an existing group or type a new
 * one, leave it, and, once in one, lead it, turn on the leader's note and
 * pick the colour.
 */
function GroupSection({
	group,
	groups,
	onGroup,
	onLeader,
	onNotify,
	onColor,
}: {
	group?: SessionGroup;
	groups: GroupSummary[];
	onGroup: (name: string | undefined) => void;
	onLeader: (leader: boolean) => void;
	onNotify: (mode: GroupNotifyMode) => void;
	onColor: (color: GroupColor) => void;
}) {
	const [isOpen, setIsOpen] = useState(false);
	const [draft, setDraft] = useState("");
	return (
		<>
			<button
				type="button"
				aria-expanded={isOpen}
				onClick={() => setIsOpen(!isOpen)}
				className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] text-muted-foreground transition-colors hover:text-foreground"
			>
				<span className="w-3">{isOpen ? "▾" : "▸"}</span>
				Group
				{group && (
					<span
						className="min-w-0 flex-1 truncate text-right"
						style={{ color: GROUP_HEX[group.color] }}
					>
						{group.name}
					</span>
				)}
			</button>
			{isOpen && (
				<div className="mb-1 flex flex-col">
					{groups.map((option) => {
						const on = group?.name === option.name;
						return (
							<button
								key={option.name}
								type="button"
								title={
									on
										? "Take it out of this group"
										: `Put it in ${option.name} (${option.count} now)`
								}
								onClick={() => onGroup(on ? undefined : option.name)}
								className={cn(
									"flex items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] transition-colors",
									on
										? "text-foreground"
										: "text-muted-foreground hover:text-foreground",
								)}
							>
								<span className="w-3">{on ? "✓" : ""}</span>
								<span
									className="size-2 shrink-0 rounded-full"
									style={{ background: GROUP_HEX[option.color] }}
								/>
								<span className="min-w-0 flex-1 truncate">{option.name}</span>
								<span className="text-faint-foreground">{option.count}</span>
							</button>
						);
					})}
					<input
						value={draft}
						onChange={(event) => setDraft(event.target.value)}
						onKeyDown={(event) => {
							if (event.key !== "Enter" || !groupName(draft)) return;
							onGroup(draft);
							setDraft("");
						}}
						placeholder="New group…"
						className="mt-1 w-full rounded-md border border-border bg-transparent px-1.5 py-1 text-[12px] text-foreground outline-none placeholder:text-faint-foreground focus:border-primary"
					/>
					{group && (
						<>
							<fieldset
								aria-label="Group colour"
								className="mt-1.5 flex items-center gap-1 border-0 px-1.5"
							>
								{GROUP_COLORS.map((color) => (
									<button
										key={color}
										type="button"
										title={`Colour the group ${color}`}
										aria-pressed={group.color === color}
										onClick={() => onColor(color)}
										className={cn(
											"size-3.5 rounded-full",
											group.color === color &&
												"ring-2 ring-foreground/70 ring-offset-1 ring-offset-card",
										)}
										style={{ background: GROUP_HEX[color] }}
									/>
								))}
							</fieldset>
							<label
								title="The group's parent: one session that the others follow, and that hears from each of them when its turn ends"
								className="mt-1.5 flex cursor-pointer items-center gap-2 px-1.5 py-0.5 text-[12px] text-muted-foreground hover:text-foreground"
							>
								<input
									type="checkbox"
									checked={!!group.leader}
									onChange={(event) => onLeader(event.target.checked)}
									className="size-3 accent-primary"
								/>
								Parent of this group
							</label>
							<fieldset
								aria-label="Parent notes the others"
								className="mt-1 flex flex-col border-0 px-1.5 text-[12px] text-muted-foreground"
							>
								<span className="py-0.5">Parent notes the others</span>
								{GROUP_NOTIFY_CHOICES.map(({ mode, label, title }) => (
									<label
										key={mode}
										title={title}
										className="flex cursor-pointer items-center gap-2 py-0.5 pl-3 hover:text-foreground"
									>
										<input
											type="radio"
											name="group-notify"
											checked={groupNotifyMode(group.notify) === mode}
											onChange={() => onNotify(mode)}
											className="size-3 accent-primary"
										/>
										{label}
									</label>
								))}
							</fieldset>
						</>
					)}
				</div>
			)}
		</>
	);
}

/**
 * The card's due date from its right-click menu - the card's own Due chip only
 * shows on hover. Same store as the chip, so it shows there and pings the same.
 */
function DueMenuItem({
	itemKey,
	title,
	onDone,
}: {
	itemKey: string;
	title: string;
	onDone: () => void;
}) {
	const due = useReminders((s) => s.reminders[itemKey]?.due);
	const setDue = useReminders((s) => s.setDue);
	const clear = useReminders((s) => s.clear);
	const input = useRef<HTMLInputElement>(null);
	return (
		<span className="relative flex w-full items-center">
			<input
				ref={input}
				type="date"
				value={due ?? ""}
				onChange={(e) => {
					if (e.target.value) setDue(itemKey, e.target.value, title);
					else clear(itemKey);
					onDone();
				}}
				tabIndex={-1}
				aria-hidden
				style={{ colorScheme: "dark" }}
				className="pointer-events-none absolute inset-0 size-full opacity-0"
			/>
			<button
				type="button"
				onClick={() => input.current?.showPicker()}
				className="flex flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] text-muted-foreground transition-colors hover:text-attention"
			>
				<LuCalendarPlus className="size-3" aria-hidden />
				{due ? `Due ${dueLabel(due, Date.now())}…` : "Due date…"}
			</button>
			{due && (
				<button
					type="button"
					title="Drop the due date"
					onClick={() => {
						clear(itemKey);
						onDone();
					}}
					className="px-1.5 text-[11px] text-muted-foreground hover:text-foreground"
				>
					✕
				</button>
			)}
		</span>
	);
}

function TagMenu({
	x,
	y,
	dueKey,
	dueTitle,
	tags,
	allTags,
	customTags,
	starred,
	onStar,
	priority,
	onPriority,
	group,
	groups,
	onGroup,
	onLeader,
	onGroupNotify,
	onGroupColor,
	onGroupProject,
	taskKey,
	session,
	onDone,
	onPark,
	onDocs,
	onRestart,
	onRunHere,
	onRunOnHost,
	onVsCodeOnHost,
	onRemind,
	ping,
	onWatchFor,
	remote,
	onRemote,
	keepAwake,
	onKeepAwake,
	slackSend,
	onSlackSend,
	onSaveDoc,
	onKeep,
	onRename,
	onToggle,
	onAdd,
	onForget,
	onClose,
}: {
	x: number;
	y: number;
	/** The card's due-date key (`session:<paneId>`), the same one its Due chip uses. */
	dueKey: string;
	dueTitle: string;
	tags: string[];
	allTags: string[];
	customTags: string[];
	starred: boolean;
	onStar: () => void;
	priority?: SessionPriority;
	/** Picking the priority it already has clears it. */
	onPriority: (priority: SessionPriority | undefined) => void;
	group?: SessionGroup;
	/** Every group on the board, to join from the menu. */
	groups: GroupSummary[];
	/** A name joins (or makes) that group; undefined leaves it. */
	onGroup: (name: string | undefined) => void;
	onLeader: (leader: boolean) => void;
	onGroupNotify: (mode: GroupNotifyMode) => void;
	onGroupColor: (color: GroupColor) => void;
	onGroupProject: () => void;
	/** The All-feed key of the task this session was started on, if any. */
	taskKey: string | undefined;
	session: Pane | undefined;
	onDone: () => void;
	/** Set unless it already sits in Idle. */
	onPark?: () => void;
	/** Set once the session has a conversation to keep under Docs. */
	onDocs?: () => void;
	/** Set while the session has a conversation to reopen. */
	onRestart?: () => void;
	/** A remote session, moved to this computer. */
	onRunHere?: () => void;
	/** A session on this computer, moved to the remote host; unset with no host. */
	onRunOnHost?: () => void;
	/** Set for a session on the host: its folder there, in VS Code over SSH. */
	onVsCodeOnHost?: () => void;
	onRemind: (day: string, at?: string) => void;
	/** Ping me on replies or approval, and Stop watching. */
	ping: PingOptions;
	/** "Ping me when...": set while an agent runs in the session to watch for it. */
	onWatchFor?: (condition: string) => void;
	/** Remote Control for this one session; unset unless Settings says "Selected sessions". */
	remote?: boolean;
	onRemote: () => void;
	keepAwake?: boolean;
	/** Set for a session on this computer: idle close skips it while on. */
	onKeepAwake?: () => void;
	slackSend?: boolean;
	/** Unset while Settings lets every session send Slack messages. */
	onSlackSend?: () => void;
	/** Set while the agent runs - it writes the doc, so a closed session can't. */
	onSaveDoc?: () => void;
	/** Set when the sweep suggests dropping this session. */
	onKeep?: () => void;
	onRename: (title: string) => void;
	onToggle: (tag: string) => void;
	onAdd: (tag: string) => void;
	onForget: (tag: string) => void;
	onClose: () => void;
}) {
	const ref = useRef<HTMLDivElement>(null);
	const [draft, setDraft] = useState("");
	// "Ping me when..." opens a field for the condition in the menu itself.
	const [isPingWhenOpen, setIsPingWhenOpen] = useState(false);
	const [nameDraft, setNameDraft] = useState<string | null>(null);
	// Tags fold to one row: the list is long and most right-clicks are for
	// Done or Remind.
	const [isTagsOpen, setIsTagsOpen] = useState(false);
	// The rarer actions fold the same way, so the open menu is the few you
	// reach for: Done, Idle, Remind and Ping.
	const [isMoreOpen, setIsMoreOpen] = useState(false);

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape") onClose();
		};
		const onDown = (event: MouseEvent) => {
			if (!ref.current?.contains(event.target as Node)) onClose();
		};
		window.addEventListener("keydown", onKey);
		// Defer: the same right-click that opened us would close us immediately.
		const timer = setTimeout(
			() => window.addEventListener("mousedown", onDown),
			0,
		);
		return () => {
			window.removeEventListener("keydown", onKey);
			window.removeEventListener("mousedown", onDown);
			clearTimeout(timer);
		};
	}, [onClose]);

	// Keep the menu on screen near the edges. Its height is measured, not
	// guessed: Tags opening adds the list and the New tag field, and the menu
	// moves up so they stay above the window's bottom. A fixed allowance left
	// them below it with nothing to scroll.
	const left = Math.min(x, window.innerWidth - 240);
	const [top, setTop] = useState(y);
	useLayoutEffect(() => {
		const el = ref.current;
		if (!el) return;
		const fit = () => setTop(menuTop(y, el.offsetHeight, window.innerHeight));
		fit();
		const observer = new ResizeObserver(fit);
		observer.observe(el);
		return () => observer.disconnect();
	}, [y]);

	return (
		<div
			ref={ref}
			data-session-menu
			style={{ left, top }}
			className="fixed z-[60] max-h-[calc(100vh-16px)] w-[220px] overflow-y-auto rounded-[10px] border border-border bg-card p-2 shadow-[0_10px_30px_rgba(0,0,0,.5)]"
		>
			<button
				type="button"
				onClick={() => {
					onStar();
					onClose();
				}}
				className="mb-1.5 flex w-full items-center gap-2 rounded-md border-b border-border px-1.5 pb-2 pt-1 text-left text-[12px] text-muted-foreground transition-colors hover:text-attention"
			>
				<span className="w-3 text-attention">★</span>
				{starred ? "Unstar" : "Star"}
			</button>
			<fieldset
				aria-label="Priority"
				className="mb-1.5 flex min-w-0 items-center gap-1 border-0 border-b border-border px-1.5 pb-2 text-[12px] text-muted-foreground"
			>
				<span className="mr-auto">Priority</span>
				{SESSION_PRIORITIES.map((level) => (
					<button
						key={level}
						type="button"
						aria-pressed={priority === level}
						title={
							priority === level
								? `Clear the ${PRIORITY_LABEL[level]} priority`
								: `${PRIORITY_LABEL[level]} priority - sorts it inside its section`
						}
						onClick={() => {
							onPriority(priority === level ? undefined : level);
							onClose();
						}}
						className={cn(
							"rounded-[5px] px-1.5 py-0.5 text-[11px] font-semibold transition-opacity",
							PRIORITY_PILL[level],
							priority === level
								? "ring-1 ring-foreground/60"
								: "opacity-55 hover:opacity-100",
						)}
					>
						{PRIORITY_LABEL[level]}
					</button>
				))}
			</fieldset>
			<button
				type="button"
				onClick={() => {
					onDone();
					onClose();
				}}
				className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] text-muted-foreground transition-colors hover:text-success"
			>
				<span className="w-3 text-success">✓</span>
				Done
			</button>
			{onPark && (
				<button
					type="button"
					title="Park it in Idle - the session stays open, a running turn is stopped"
					onClick={() => {
						onPark();
						onClose();
					}}
					className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] text-muted-foreground transition-colors hover:text-foreground"
				>
					<LuPause className="size-3" aria-hidden />
					Move to Idle
				</button>
			)}
			<div className="my-1.5 border-y border-border py-1.5">
				<RemindButton
					label="Remind me…"
					onPick={(day, at) => {
						onRemind(day, at);
						onClose();
					}}
					className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] text-muted-foreground transition-colors hover:text-attention"
				/>
				<DueMenuItem itemKey={dueKey} title={dueTitle} onDone={onClose} />
				<PingItems ping={ping} onPicked={onClose} />
				{onWatchFor &&
					(!isPingWhenOpen ? (
						<button
							type="button"
							title={PING_WHEN_TITLE}
							onClick={() => setIsPingWhenOpen(true)}
							className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] text-muted-foreground transition-colors hover:text-primary"
						>
							<LuBellPlus className="size-3" aria-hidden />
							Ping me when…
						</button>
					) : (
						<PingWhenForm
							onWatch={(condition) => {
								onWatchFor(condition);
								onClose();
							}}
							className="mt-1 rounded-md border border-border bg-background p-1.5"
						/>
					))}
			</div>
			{onKeep && (
				<button
					type="button"
					title="Overrule the sweep's Drop? - stays KEEP through later sweeps"
					onClick={() => {
						onKeep();
						onClose();
					}}
					className="mb-1.5 flex w-full items-center gap-2 rounded-md border-b border-border px-1.5 pb-2 pt-1 text-left text-[12px] text-muted-foreground transition-colors hover:text-success"
				>
					<span className="w-3 text-success">✓</span>
					Keep
				</button>
			)}
			<button
				type="button"
				aria-expanded={isMoreOpen}
				onClick={() => setIsMoreOpen(!isMoreOpen)}
				className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] text-muted-foreground transition-colors hover:text-foreground"
			>
				<span className="w-3">{isMoreOpen ? "▾" : "▸"}</span>
				More
			</button>
			{isMoreOpen && (
				<div className="mb-1 ml-3 border-l border-border pl-1">
					{session && <TalkWithTeammate paneId={session.id} onDone={onClose} />}
					{nameDraft === null ? (
						<button
							type="button"
							title="Give this session your own name - automatic renaming leaves it alone after"
							onClick={() => setNameDraft(dueTitle)}
							className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] text-muted-foreground transition-colors hover:text-foreground"
						>
							<LuPencil className="size-3" aria-hidden />
							Rename…
						</button>
					) : (
						<form
							onSubmit={(event) => {
								event.preventDefault();
								onRename(nameDraft);
								onClose();
							}}
							className="mt-1 flex items-center gap-1.5 rounded-md border border-border bg-background p-1.5"
						>
							<input
								ref={(element) => element?.focus()}
								value={nameDraft}
								aria-label="Session name"
								onChange={(event) => setNameDraft(event.target.value)}
								className="min-w-0 flex-1 rounded-[5px] border border-input bg-card px-1.5 py-1 text-[12px] text-foreground outline-none focus:border-primary"
							/>
							<button
								type="submit"
								disabled={!nameDraft.trim()}
								className="rounded-[5px] bg-primary px-2 py-1 text-[11px] font-semibold text-primary-foreground disabled:opacity-50"
							>
								Save
							</button>
						</form>
					)}
					{onDocs && (
						<button
							type="button"
							title="Move to Docs - off the board like Done, kept under Docs to read or bring back"
							onClick={() => {
								onDocs();
								onClose();
							}}
							className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] text-muted-foreground transition-colors hover:text-foreground"
						>
							<LuBookOpen className="size-3" aria-hidden />
							Move to Docs
						</button>
					)}
					{onRestart && (
						<button
							type="button"
							title="Restart the session and reopen this conversation - picks up a new login or API key"
							onClick={() => {
								onRestart();
								onClose();
							}}
							className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] text-muted-foreground transition-colors hover:text-foreground"
						>
							<LuRotateCw className="size-3" aria-hidden />
							Restart
						</button>
					)}
					{onRunHere && (
						<button
							type="button"
							title="Copy this conversation from the remote host and continue it on this computer"
							onClick={() => {
								onRunHere();
								onClose();
							}}
							className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] text-muted-foreground transition-colors hover:text-foreground"
						>
							<LuLaptop className="size-3" aria-hidden />
							Run on this computer
						</button>
					)}
					{onVsCodeOnHost && (
						<button
							type="button"
							title="Open this session's folder on the remote host in VS Code, over SSH"
							onClick={() => {
								onVsCodeOnHost();
								onClose();
							}}
							className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] text-muted-foreground transition-colors hover:text-foreground"
						>
							<LuCode className="size-3" aria-hidden />
							Open in VS Code on the host
						</button>
					)}
					{onRunOnHost && (
						<button
							type="button"
							title="Push this session's branch and continue the conversation on the remote host"
							onClick={() => {
								onRunOnHost();
								onClose();
							}}
							className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] text-muted-foreground transition-colors hover:text-foreground"
						>
							<BsCloud className="size-3" aria-hidden />
							Run on remote host
						</button>
					)}
					{remote !== undefined && (
						<button
							type="button"
							title="Follow and answer this session from claude.ai/code or the Claude app"
							onClick={() => {
								onRemote();
								onClose();
							}}
							className={cn(
								"flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] transition-colors hover:text-primary",
								remote ? "text-primary" : "text-muted-foreground",
							)}
						>
							<LuRadioTower className="size-3" aria-hidden />
							{remote ? "Turn off Remote Control" : "Turn on Remote Control"}
						</button>
					)}
					{onKeepAwake && (
						<button
							type="button"
							title="Never close this session for sitting idle (Settings - Sessions, Close idle sessions after)"
							onClick={() => {
								onKeepAwake();
								onClose();
							}}
							className={cn(
								"flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] transition-colors hover:text-primary",
								keepAwake ? "text-primary" : "text-muted-foreground",
							)}
						>
							<LuCoffee className="size-3" aria-hidden />
							{keepAwake ? "Let it close when idle" : "Keep awake"}
						</button>
					)}
					{onSlackSend && (
						<button
							type="button"
							role="menuitemcheckbox"
							aria-checked={!!slackSend}
							title="This session may send and schedule Slack messages as you. Every other session only writes drafts (Settings - Personalization, Let sessions send Slack messages)"
							onClick={() => {
								onSlackSend();
								onClose();
							}}
							className={cn(
								"flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] transition-colors hover:text-primary",
								slackSend ? "text-primary" : "text-muted-foreground",
							)}
						>
							{slackSend ? (
								<LuCheck className="size-3 shrink-0" aria-hidden />
							) : (
								<SiSlack className="size-3 shrink-0" aria-hidden />
							)}
							Let this session send Slack messages
						</button>
					)}
					{onSaveDoc && (
						<button
							type="button"
							title="Ask the agent to save this session as a doc in ~/.odin/docs - pick it from Doc when you write a new task"
							onClick={() => {
								onSaveDoc();
								onClose();
							}}
							className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] text-muted-foreground transition-colors hover:text-primary"
						>
							<LuFileText className="size-3" aria-hidden />
							Save as doc
						</button>
					)}
				</div>
			)}
			<GroupSection
				group={group}
				groups={groups}
				onGroup={onGroup}
				onLeader={onLeader}
				onNotify={onGroupNotify}
				onColor={onGroupColor}
			/>
			<BoardProjectSection
				taskKey={taskKey}
				session={session}
				groupName={group?.name}
				onGroupProject={onGroupProject}
				onClose={onClose}
			/>
			<button
				type="button"
				aria-expanded={isTagsOpen}
				onClick={() => setIsTagsOpen(!isTagsOpen)}
				className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] text-muted-foreground transition-colors hover:text-foreground"
			>
				<span className="w-3">{isTagsOpen ? "▾" : "▸"}</span>
				Tags
				{tags.length > 0 && (
					<span className="min-w-0 flex-1 truncate text-right text-primary">
						{tags.map((tag) => `#${tag}`).join(" ")}
					</span>
				)}
			</button>
			{isTagsOpen && (
				<>
					<div className="flex max-h-[180px] flex-col overflow-y-auto">
						{[...allTags, ...customTags].map((tag) => {
							const on = tags.includes(tag);
							return (
								<div key={tag} className="group flex items-center">
									<button
										type="button"
										onClick={() => onToggle(tag)}
										className={cn(
											"flex flex-1 items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] transition-colors",
											on
												? "text-primary"
												: "text-muted-foreground hover:text-foreground",
										)}
									>
										<span className="w-3">{on ? "✓" : ""}</span>#{tag}
									</button>
									{customTags.includes(tag) && (
										<button
											type="button"
											title="Remove this tag from the list"
											onClick={() => onForget(tag)}
											className="px-1.5 text-[12px] text-faint-foreground opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100"
										>
											×
										</button>
									)}
								</div>
							);
						})}
					</div>
					<input
						value={draft}
						onChange={(event) => setDraft(event.target.value)}
						onKeyDown={(event) => {
							if (event.key !== "Enter") return;
							onAdd(draft);
							setDraft("");
						}}
						placeholder="New tag…"
						className="mt-1.5 w-full rounded-md border border-border bg-transparent px-1.5 py-1 text-[12px] text-foreground outline-none placeholder:text-faint-foreground focus:border-primary"
					/>
				</>
			)}
		</div>
	);
}

/** `next`, or `prev` when it says the same - so a poll that changed nothing doesn't re-render. */
const sameJson = <T,>(prev: T, next: T): T =>
	JSON.stringify(prev) === JSON.stringify(next) ? prev : next;

/**
 * Stamp each card with the tags its brief came back with. The model picks
 * them while writing the brief that every card already gets, so this costs
 * no extra model call - it only carries the answer over to the pane.
 *
 * Once per card: your tags win afterwards, including the ones you removed.
 */
const applyAutoTags = (tagsBySession: Record<string, string[]>) => {
	const { sessionIdByPane } = usePaneMeta.getState();
	useTabsStore.setState((state) => {
		let changed = false;
		const panes = { ...state.panes };
		for (const [paneId, pane] of Object.entries(panes)) {
			if (pane.odinAutoTagged) continue;
			const sessionId = pane.claudeSessionId ?? sessionIdByPane[paneId];
			const auto = sessionId ? tagsBySession[sessionId] : undefined;
			if (!auto?.length) continue;
			panes[paneId] = {
				...pane,
				odinTags: [...new Set([...(pane.odinTags ?? []), ...auto])],
				odinAutoTagged: true,
			};
			changed = true;
		}
		return changed ? { panes } : state;
	});
};

/**
 * Rename cards from the brief the model wrote for them - on, that is, when the
 * setting is. One rename per session: the brief is rewritten as the session
 * works, and a card whose name shifts every five minutes is worse than one
 * named after the line you typed.
 */
const applyAutoTitles = (titlesBySession: Record<string, string>) => {
	const { sessionIdByPane } = usePaneMeta.getState();
	useTabsStore.setState((state) => {
		let changed = false;
		const panes = { ...state.panes };
		for (const [paneId, pane] of Object.entries(panes)) {
			if (pane.odinAutoTitled) continue;
			const sessionId = pane.claudeSessionId ?? sessionIdByPane[paneId];
			const title = sessionId ? titlesBySession[sessionId] : undefined;
			if (!title || title === pane.odinTaskTitle) continue;
			panes[paneId] = { ...pane, odinTaskTitle: title, odinAutoTitled: true };
			changed = true;
		}
		return changed ? { panes } : state;
	});
};

interface CardActions {
	openDrawer: (card: BoardCard) => void;
	setDragOverIdle: (over: boolean) => void;
	setTagMenu: (at: { paneId: string; x: number; y: number }) => void;
	toggleStar: (paneId: string) => void;
	markDone: (card: BoardCard) => void;
	/** Done from the session list: the drawer stays open. */
	doneInList: (card: BoardCard) => void;
	/** Off the board with no toast of its own; returns the undo. */
	endCard: (card: BoardCard) => (() => void) | undefined;
	/** One new session carries these on as one task; they go to Done. */
	mergeCards: (cards: BoardCard[]) => void;
	remindMe: (card: BoardCard, day: string, at?: string) => void;
	resumeCard: (card: BoardCard) => Promise<void>;
	cardTitle: (card: BoardCard) => string;
	tickRow: (paneId: string, shift: boolean) => void;
	/** Opens a session's drawer by its pane, as clicking its card does. */
	openPane: (paneId: string) => void;
	/** A session's card title by its pane. */
	paneTitle: (paneId: string) => string;
}

interface BoardCardTileProps {
	card: BoardCard;
	actions: CardActions;
	title: string;
	hoverText: string | null;
	contact: string | null;
	dropped: boolean;
	merged: boolean;
	ciChecks: string | undefined;
	/** CI stayed red through every fix Odin asked for. */
	ciGaveUp: boolean;
	conflicts: string | undefined;
	/** The PR still conflicts after every merge Odin asked for. */
	conflictsGaveUp: boolean;
	duplicate: BoardCard | undefined;
	since: number | undefined;
	focusedAt: number;
	customTags: string[];
	launchEmoji: React.ReactNode;
	isAgent: boolean;
	hostState: HostState;
	resuming: boolean;
	/** Its launch is still doing the slow part - the spinner says starting, not resuming. */
	starting: boolean;
	shellPane: Pane | undefined;
	shellAlive: boolean;
	hasDaemon: boolean;
}

/**
 * One board card. Memoized: the board re-renders on every poll, and redrawing
 * every card's pills and hover card each time kept the renderer busy while idle.
 * `card` is rebuilt whenever any pane changes, so it compares field by field.
 */
const sameCard = (a: BoardCard, b: BoardCard) =>
	a.pane === b.pane &&
	a.status === b.status &&
	a.place === b.place &&
	a.tabId === b.tabId &&
	a.tabName === b.tabName &&
	a.workspaceId === b.workspaceId &&
	a.repoPath === b.repoPath;

/** A section of the session list: its colour, and what it means under its name. */
const SWITCH_SECTION: Record<PaneStatus, { tone: Tone; hint: string }> = {
	permission: { tone: "attention", hint: "Odin waits for your answer" },
	review: { tone: "success", hint: "check these and mark them as done" },
	working: { tone: "working", hint: "these come back to you by themselves" },
	idle: { tone: "neutral", hint: "put down for now" },
	failed: { tone: "attention", hint: "" },
};

/** What happens next on a session, under its title. */
function nextOf(card: BoardCard): string {
	if (card.pane.odinQueued) return "Waiting for room to start";
	if (card.pane.status === "failed") return "Failed. Open it to see why";
	return {
		permission: "Odin needs your answer",
		review: "Finished. Check it and close it",
		working: "Odin is working on it",
		idle: "Paused. Write to Odin to go on",
		failed: "Failed. Open it to see why",
	}[card.status];
}

/**
 * One row of the drawer's session list, drawn as Simple mode's task rows.
 * Memoized like BoardCardTile: the list re-rendered every row on each board
 * render while you read a session.
 * A div with button semantics: a real <button> can't nest the tick box.
 * No hover card here: it opened over the session you're reading.
 */
const SwitchRow = memo(function SwitchRow({
	card,
	actions,
	title,
	contact,
	age,
	isChild,
	hostState,
	picked,
	showTicks,
	canExtend,
	min,
	leaving,
	open,
}: {
	card: BoardCard;
	actions: CardActions;
	title: string;
	contact: string | null;
	/** How long it has been in its state. */
	age: string | null;
	/** One line under its parent's row. */
	isChild: boolean;
	hostState: HostState;
	picked: boolean;
	showTicks: boolean;
	canExtend: boolean;
	min: boolean;
	leaving: boolean;
	open: boolean;
}) {
	// The open session's row follows it: a state change (a question, a turn
	// ending) moves it to another group, often out of the list's view, so it
	// scrolls back in. "nearest" leaves a row already in view where it is.
	const rowRef = useRef<HTMLDivElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: card.status is the trigger - the row moved
	useEffect(() => {
		if (open) rowRef.current?.scrollIntoView({ block: "nearest" });
	}, [open, card.status]);
	const person = useCardPerson(card, title, contact);
	const { odinSource, odinRemote, odinStarred, odinGroup } = card.pane;
	const SourceIcon = odinSource ? SECTION_ICON[odinSource] : null;
	const marks = (
		<>
			<PriorityMark priority={card.pane.odinPriority} short={isChild} />
			<WatchMark paneId={card.pane.id} />
			<RemoteMark paneId={card.pane.id} />
			<AgentTalkMark paneId={card.pane.id} />
		</>
	);
	const remote = odinRemote && (
		<span
			className={cn(
				CHIP,
				PILL.neutral,
				"inline-flex items-center text-[12px] text-muted-foreground",
			)}
		>
			<HostMark paneId={card.pane.id} state={hostState} quiet />
			Remote
		</span>
	);
	return (
		// biome-ignore lint/a11y/useSemanticElements: a real <button> can't nest the tick box <input>
		<div
			ref={rowRef}
			role="button"
			tabIndex={0}
			aria-current={open || undefined}
			title={min ? title : undefined}
			onClick={(event) => {
				// In select mode, or on ⌘-click (Ctrl on Windows), a click ticks
				// the row instead of opening it; shift-click extends a selection.
				if (
					showTicks ||
					event.metaKey ||
					event.ctrlKey ||
					(event.shiftKey && canExtend)
				)
					return actions.tickRow(card.pane.id, event.shiftKey);
				actions.openDrawer(card);
			}}
			onKeyDown={(event) => {
				// The row's own buttons and tick box take their keys themselves.
				if (event.target !== event.currentTarget) return;
				if (event.key === "Enter" || event.key === " ") {
					event.preventDefault();
					actions.openDrawer(card);
				}
			}}
			onContextMenu={(event) => {
				// Right-click → done, remind, star or tag.
				event.preventDefault();
				actions.setTagMenu({
					paneId: card.pane.id,
					x: event.clientX,
					y: event.clientY,
				});
			}}
			className={cn(
				"group relative flex cursor-pointer text-left outline-none transition-[translate,opacity] duration-[450ms] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
				min
					? "items-center justify-center py-1.5"
					: "items-start gap-2 pr-3 pl-2",
				leaving
					? "pointer-events-none -translate-x-6 bg-success/20 text-success-ink opacity-0"
					: open
						? "bg-accent"
						: picked
							? "bg-primary/10"
							: "hover:bg-accent/50",
			)}
		>
			{odinGroup && (
				// A line down the row's left edge, unbroken from one member to the
				// next, says where the group ends. Grey, so the status colour beside
				// it stands out; minimized, the group's colour is all that names it.
				<span
					aria-hidden
					data-group-edge={odinGroup.name}
					className="pointer-events-none absolute inset-y-0 left-0 w-[3px] bg-muted-foreground/40"
					style={min ? { background: GROUP_HEX[odinGroup.color] } : undefined}
				/>
			)}
			{min ? (
				<span
					className="size-2 shrink-0 rounded-full"
					style={{
						background: PANE_STATUS[card.status].dot,
					}}
				/>
			) : (
				<>
					{/* The tick box keeps its own column, so nothing moves when it shows. */}
					<span
						className={cn(
							"flex shrink-0 items-center gap-1.5",
							isChild ? "mt-2 h-4" : "mt-2.5 h-7",
						)}
					>
						<input
							type="checkbox"
							aria-label={`Select ${title}`}
							title="Select - shift-click selects a range"
							checked={picked}
							onChange={() => {}}
							onClick={(event) => {
								event.stopPropagation();
								actions.tickRow(card.pane.id, event.shiftKey);
							}}
							className={cn(
								"size-3.5 shrink-0 cursor-pointer accent-primary",
								!showTicks &&
									"opacity-0 focus-visible:opacity-100 group-hover:opacity-100",
							)}
						/>
						{isChild ? (
							<span
								aria-hidden
								className="mr-1 ml-4 block size-2 rounded-full"
								style={{ background: PANE_STATUS[card.status].dot }}
							/>
						) : (
							// A narrow list keeps its room for the title.
							<span className="hidden @[240px]/sessions:flex">
								<TaskPicture
									name={person?.name ?? null}
									photo={person?.photo}
									Icon={SourceIcon ?? LuClipboardCheck}
								/>
							</span>
						)}
					</span>
					<span
						className={cn(
							"flex min-w-0 flex-1 flex-col",
							isChild ? "py-1.5" : "py-2.5",
						)}
					>
						<span className="flex min-w-0 items-baseline gap-2">
							<span
								dir="auto"
								className={cn(
									"min-w-0 flex-1 break-words leading-snug text-foreground",
									isChild
										? "truncate text-[13px]"
										: "line-clamp-2 text-[14px] font-semibold",
								)}
							>
								{isChild && marks}
								{odinGroup?.leader && <GroupMark group={odinGroup} short />}
								<SlackText text={title} />
							</span>
							{odinStarred && (
								<LuStar
									title="Starred - right-click to unstar"
									className="size-3 shrink-0 self-center fill-current text-attention"
								/>
							)}
							{isChild && remote}
							{age && (
								<span
									title={`${PANE_STATUS[card.status].label} for ${age}`}
									className="shrink-0 text-[12px] text-muted-foreground tabular-nums group-hover:invisible"
								>
									{age}
								</span>
							)}
						</span>
						{!isChild && (
							<span className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[12px] text-muted-foreground">
								{remote}
								<span className="inline-flex shrink-0 items-center empty:hidden [&>*]:mr-0 [&>*+*]:ml-1.5">
									{marks}
								</span>
								{person && SourceIcon && (
									<SourceIcon aria-hidden className="size-3 shrink-0" />
								)}
								<span className="truncate">{nextOf(card)}</span>
							</span>
						)}
						{!isChild && <LedBy paneId={card.pane.id} actions={actions} />}
						<WatchRowLine paneId={card.pane.id} />
					</span>
					<span
						className={cn(
							"absolute right-2 hidden gap-0.5 rounded-[6px] bg-accent group-focus-within:flex group-hover:flex has-data-[state=open]:flex",
							isChild ? "top-0.5" : "top-2",
						)}
					>
						<button
							type="button"
							aria-label={odinStarred ? "Unstar" : "Star"}
							title={odinStarred ? "Unstar" : "Star - pin to the top"}
							onClick={(event) => {
								event.stopPropagation();
								actions.toggleStar(card.pane.id);
							}}
							className={ROW_ICON_BUTTON}
						>
							<LuStar
								aria-hidden
								className={cn(
									"size-3.5",
									odinStarred && "fill-current text-attention",
								)}
							/>
						</button>
						<button
							type="button"
							aria-label="Mark as done"
							title="Done - end the session and remove it from the board"
							onClick={(event) => {
								event.stopPropagation();
								actions.doneInList(card);
							}}
							className={ROW_ICON_BUTTON}
						>
							<LuCheck aria-hidden className="size-3.5" />
						</button>
						<RemindButton
							onPick={(day, at) => actions.remindMe(card, day, at)}
							className={ROW_ICON_BUTTON}
						/>
					</span>
				</>
			)}
		</div>
	);
});

/** The teammate whose face CardPerson shows. */
function useCardTeammate(
	card: BoardCard,
	title: string,
	contact: string | null,
) {
	const { odinSource, odinBrief } = card.pane;
	return useTeammate(
		contact,
		contact || odinSource ? [] : [title, odinBrief ?? ""],
	);
}

/**
 * Who the card's work is with: who it came from, else, on a task I wrote
 * myself, the teammate it names or links - as its Tasks row shows.
 */
function useCardPerson(card: BoardCard, title: string, contact: string | null) {
	const about = useCardTeammate(card, title, contact);
	const name = contact ?? about?.name;
	if (!name) return null;
	// A pull request's contact is its author's GitHub login.
	const photo =
		about?.photo ??
		(card.pane.odinSource === "pr"
			? `https://github.com/${encodeURIComponent(name)}.png?size=48`
			: undefined);
	return { name, photo };
}

function CardPerson({
	card,
	title,
	contact,
}: {
	card: BoardCard;
	title: string;
	contact: string | null;
}) {
	const person = useCardPerson(card, title, contact);
	if (!person) return null;
	return (
		<span className="inline-flex min-w-0 items-center gap-1 font-medium text-soft-foreground">
			<PersonMark name={person.name} photo={person.photo} />
			<span className="truncate">{person.name}</span>
		</span>
	);
}

const BoardCardTile = memo(
	function BoardCardTile({
		card,
		actions,
		title,
		hoverText,
		contact,
		dropped,
		merged,
		ciChecks,
		ciGaveUp,
		conflicts,
		conflictsGaveUp,
		duplicate,
		since,
		focusedAt,
		customTags,
		launchEmoji,
		isAgent,
		hostState,
		resuming,
		starting,
		shellPane,
		shellAlive,
		hasDaemon,
	}: BoardCardTileProps) {
		return (
			<HoverCard openDelay={1350}>
				<HoverCardTrigger asChild>
					{/* biome-ignore lint/a11y/useSemanticElements: a real <button> can't nest the reply <input>, so the card is a div with button semantics */}
					<div
						role="button"
						tabIndex={0}
						draggable
						onDragStart={(event) => {
							event.dataTransfer.setData("text/plain", card.pane.id);
							event.dataTransfer.effectAllowed = "move";
						}}
						onDragEnd={() => actions.setDragOverIdle(false)}
						onKeyDown={(event) => {
							if (event.key === "Enter" || event.key === " ") {
								actions.openDrawer(card);
							}
						}}
						onClick={() => actions.openDrawer(card)}
						onContextMenu={(event) => {
							// Right-click → done, remind, star or tag this session.
							event.preventDefault();
							actions.setTagMenu({
								paneId: card.pane.id,
								x: event.clientX,
								y: event.clientY,
							});
						}}
						className={cn(
							// A lit top edge, and a violet halo under the pointer. The
							// whole hover look (fill, violet edge, halo) is an ::after
							// that switches on at once, as do the card's Star, Done and
							// Remind buttons: a lift or a fade put each card on its own
							// layer and back as the pointer crossed it, and that churn
							// (layerize, repaint, raster) made the hover trail behind
							// the cursor between cards.
							"group relative isolate cursor-pointer rounded-[10px] border bg-card px-3 py-2.5 text-left shadow-[inset_0_1px_0_rgb(255_255_255/0.04)]",
							"after:pointer-events-none after:absolute after:-inset-px after:-z-10 after:rounded-[inherit] after:border after:border-primary/40 after:bg-secondary after:opacity-0 after:shadow-[inset_0_1px_0_rgb(255_255_255/0.05),0_10px_24px_-12px_color-mix(in_oklab,var(--primary)_55%,transparent)] hover:after:opacity-100",
							// Cards are neutral - the column header already says the
							// status. Only a failure earns its red edge.
							card.pane.status === "failed"
								? "border-danger/40"
								: card.pane.odinStarred
									? "border-attention/40"
									: "border-border",
							// A starred card carries the list row's amber edge and tint,
							// so it reads at a glance in a busy column.
							card.pane.odinStarred &&
								"bg-[color:color-mix(in_oklab,var(--attention)_10%,var(--card))] shadow-[inset_3px_0_0_var(--attention),inset_0_1px_0_rgb(255_255_255/0.04)]",
							// A priority paints the left edge in its hue (the star's
							// amber edge wins on a starred card; the pill still shows).
							!card.pane.odinStarred &&
								card.pane.odinPriority &&
								PRIORITY_EDGE[card.pane.odinPriority],
						)}
					>
						{card.pane.odinGroup && (
							// The group's colour runs down the card's right edge, so a
							// group's cards read as a set across the columns.
							<span
								aria-hidden
								className="pointer-events-none absolute inset-y-2 right-0 w-[3px] rounded-l-full"
								style={{ background: GROUP_HEX[card.pane.odinGroup.color] }}
							/>
						)}
						<div className="break-words text-[13px] font-semibold">
							<GroupMark group={card.pane.odinGroup} />
							<PriorityMark priority={card.pane.odinPriority} />
							<OverdueMark itemKey={`session:${card.pane.id}`} />
							<WatchMark paneId={card.pane.id} />
							<RemoteMark paneId={card.pane.id} />
							<HostMark paneId={card.pane.id} state={hostState} />
							<SlackText text={title} />
							{card.place && card.place !== card.status && (
								// Shown with its group, under another status: say its own.
								<span
									data-own-status={card.status}
									className="ml-1.5 inline-flex items-center gap-1 align-[1px] text-[10px] font-medium text-muted-foreground"
								>
									<span
										className="size-1.5 rounded-full"
										style={{ background: PANE_STATUS[card.status].dot }}
									/>
									{PANE_STATUS[card.status].label}
								</span>
							)}
							<LedBy paneId={card.pane.id} actions={actions} />
						</div>
						<WatchReply paneId={card.pane.id} />
						{/* Facts are one grey text line; chips are left only for flags that ask
    something of you. A pill that renders nothing drops out, so the dots
    between the rest stay right. */}
						<div className="mt-1 flex min-w-0 flex-wrap items-center gap-x-1.5 text-[12px] text-muted-foreground [&>*+*]:before:inline-block [&>*+*]:before:mr-1.5 [&>*+*]:before:text-faint-foreground [&>*+*]:before:content-['·']">
							<GsdPill paneId={card.pane.id} />
							{(dropped || merged) && (
								<span className="font-medium text-danger">
									{merged ? "Dropped: PR merged" : "Dropped: PR closed"}
								</span>
							)}
							<CardPerson card={card} title={title} contact={contact} />
							<RepoPill card={card} />
							<PrPill card={card} live={card.status === "working"} />
							<AgentsPill card={card} />
							<AgentTalkPill card={card} title={title} contact={contact} />
							{!!ciChecks && (
								<span
									title={`CI running: ${ciChecks}`}
									className="inline-flex items-center gap-1 font-medium text-working"
								>
									<span className="size-1.5 shrink-0 animate-pulse rounded-full bg-working" />
									CI running
								</span>
							)}
							{ciGaveUp && (
								<span
									title="CI stayed red after the session's fixes - your turn"
									className="font-medium text-danger"
								>
									CI still red
								</span>
							)}
							{!!conflicts && (
								<span
									title={
										conflictsGaveUp
											? `${conflicts}\nStill there after Odin asked the session to merge - your turn`
											: conflicts
									}
									className={
										conflictsGaveUp
											? "font-medium text-danger"
											: "font-medium text-attention"
									}
								>
									{conflictsGaveUp ? "Conflicts still open" : "Merge conflicts"}
								</span>
							)}
							<NotionPill card={card} live={card.status === "working"} />
							<AgePill
								card={card}
								live={card.status === "working"}
								fallback={since}
							/>
						</div>
						<DropPill card={card} actions={actions} />
						<DuplicateHint card={card} other={duplicate} actions={actions} />
						<div className="mt-1 flex flex-wrap items-center gap-1.5">
							<ReviewPill card={card} />
							<MergeOnlyPill card={card} />
							{(card.status === "review" || card.status === "permission") && (
								<JustDonePill focusedAt={focusedAt} since={since} />
							)}
							{boardTags(card.pane.odinTags, customTags).some(
								(tag) => !PILL_TAGS.includes(tag),
							) && (
								<span className="font-mono text-[11px] text-faint-foreground">
									{boardTags(card.pane.odinTags, customTags)
										.filter((tag) => !PILL_TAGS.includes(tag))
										.map((tag) => `#${tag}`)
										.join(" ")}
								</span>
							)}
							{boardTags(card.pane.odinTags, customTags).includes(
								"automation",
							) && (
								// Violet and a clock, the pair the Tasks list gives a scheduled row:
								// the one tag that answers "who started this?" on a board you
								// otherwise started yourself.
								<span
									title="Started by a schedule, not by you"
									className={cn(
										"inline-flex items-center gap-1 rounded-[5px] px-[7px] text-[11px] font-medium",
										PILL.brand,
									)}
								>
									<LuClock className="size-3" />
									Automation
								</span>
							)}
							{card.pane.odinTags?.includes("off-hours") && (
								// Violet and a moon: the overnight run's work,
								// picked out from a board you otherwise started yourself.
								<span
									title="Started overnight by Night Agent, while you were away"
									className={cn(
										"inline-flex items-center gap-1 rounded-[5px] px-[7px] text-[11px] font-medium",
										PILL.brand,
									)}
								>
									<LuMoon className="size-3" />
									Night Agent
								</span>
							)}
							{card.pane.odinTags?.includes("auto-started") && (
								// Quiet, like the #tags beside it: most of the board is
								// auto-started, so a glowing pill on each card is noise.
								<span
									title="Started by your Slack reaction, not a click"
									className="inline-flex items-center gap-1 text-[11px] text-faint-foreground"
								>
									{launchEmoji} Auto-started
								</span>
							)}
							{isAgent && <LoopPill card={card} />}
							<LoadPill card={card} />
							{shellPane && hasDaemon && (
								<ShellChip
									shellPaneId={shellPane?.id ?? ""}
									alive={shellAlive}
								/>
							)}
							{/* Last, and blank until you set one: a deadline is yours, not
	    something the session reports about itself. */}
							<DueChip itemKey={`session:${card.pane.id}`} title={title} />
							{/* Down here, not beside the title: the room they keep while hidden
							    left it one word per line on a narrow card. Those always shown
							    go last, at the edge. */}
							<div className="ml-auto flex flex-wrap items-center justify-end gap-x-2">
								<button
									type="button"
									title={
										card.pane.odinStarred ? "Unstar" : "Star - pin to the top"
									}
									aria-pressed={!!card.pane.odinStarred}
									onClick={(event) => {
										event.stopPropagation();
										actions.toggleStar(card.pane.id);
									}}
									className={cn(
										"shrink-0 rounded-[5px] px-1 text-[12px] text-attention hover:bg-attention/15",
										card.pane.odinStarred
											? "order-last"
											: "opacity-0 group-hover:opacity-100",
									)}
								>
									{card.pane.odinStarred ? "★" : "☆"}
								</button>
								<button
									type="button"
									title="Done - remove from the board"
									onClick={(event) => {
										event.stopPropagation();
										actions.markDone(card);
									}}
									className={cn(
										"shrink-0 whitespace-nowrap",
										// Final review is where a card waits for you to close it,
										// so Done is the always-visible green pill there.
										card.status === "review"
											? `order-last rounded-[7px] px-2.5 py-1 text-xs font-semibold transition-colors ${BUTTON.done}`
											: "rounded-[5px] px-1.5 text-[11px] text-muted-foreground opacity-0 hover:bg-success/15 hover:text-success group-hover:opacity-100",
									)}
								>
									✓ Done
								</button>
								<RemindButton
									onPick={(day, at) => actions.remindMe(card, day, at)}
									className="rounded-[5px] px-1.5 text-[11px] text-muted-foreground opacity-0 hover:bg-attention/15 hover:text-attention group-hover:opacity-100"
								/>
							</div>
						</div>
						{card.status === "working" && (
							<div className="mt-1.5 flex items-center gap-1.5 text-[12px] text-muted-foreground">
								<span
									className="size-[9px] animate-spin rounded-full border"
									style={{
										borderColor: PANE_STATUS.working.dot,
										borderTopColor: "transparent",
									}}
								/>
								agent running
							</div>
						)}
						{card.status === "permission" && card.pane.status === "failed" && (
							<div className="mt-1.5 text-xs text-danger">
								✗ failed - click to see what broke
							</div>
						)}
						{card.status === "idle" && !isAgent && resuming && (
							<div className="mt-1.5 flex items-center gap-1.5 text-[12px] text-working">
								<span className="size-[9px] animate-spin rounded-full border border-working border-t-transparent" />
								{card.pane.odinQueued || starting ? "starting…" : "resuming…"}
							</div>
						)}
						<GroupUpdateItem paneId={card.pane.id} className="mt-1.5" />
						{/* Never started - it's waiting on the machine, not
					    on you. Says what for, and lets you overrule it. */}
						{card.pane.odinQueued && !resuming && (
							<div className="mt-1.5 flex items-center gap-2">
								<span className="text-[12px] text-attention">
									⏳ {card.pane.odinQueued.reason}
								</span>
								{/* The host's gate is never overruled - too many sessions there
								    take every one down - but a new task can go to this computer. */}
								{(!card.pane.odinQueued.remote ||
									card.pane.odinQueued.remote.prompt) && (
									<button
										type="button"
										title={
											card.pane.odinQueued.remote
												? "Start this session on this computer instead of the remote host"
												: "Start this session now, gate or no gate"
										}
										onClick={(event) => {
											event.stopPropagation();
											void actions.resumeCard(card);
										}}
										className={cn(
											"ml-auto shrink-0 whitespace-nowrap rounded-[7px] px-2.5 py-1 text-xs font-semibold",
											BUTTON.secondary,
										)}
									>
										{card.pane.odinQueued.remote
											? "Start on this computer"
											: "Start now"}
									</button>
								)}
							</div>
						)}
						{card.status === "idle" &&
							!card.pane.odinQueued &&
							!isAgent &&
							!resuming && (
								<div className="mt-1.5 flex items-center gap-2">
									{card.pane.status === "failed" && (
										<span className="text-[12px] text-danger">✗ failed</span>
									)}
									{/* Resume does more here than on the other
							    cards - it puts the agent back to work
							    instead of handing you a prompt. */}
									{card.pane.status === "working" && (
										<span className="text-[12px] text-attention">
											⏸ died mid-turn
										</span>
									)}
									{card.pane.status !== "working" &&
										card.pane.odinExitCause && (
											<span className="select-text cursor-text truncate text-[12px] text-danger">
												✗ {card.pane.odinExitCause}
											</span>
										)}
									<button
										type="button"
										onClick={(event) => {
											event.stopPropagation();
											void actions.resumeCard(card);
										}}
										className={cn(
											"rounded-[7px] px-2.5 py-1 text-xs font-semibold",
											BUTTON.secondary,
										)}
									>
										Resume
									</button>
								</div>
							)}
					</div>
				</HoverCardTrigger>
				<HoverCardContent
					side="right"
					align="start"
					className="max-h-[70vh] w-[400px] overflow-y-auto border-input bg-secondary p-3 shadow-[0_12px_40px_rgba(0,0,0,0.75)]"
				>
					<CardHoverContent card={card} text={hoverText} />
				</HoverCardContent>
			</HoverCard>
		);
	},
	(prev, next) =>
		(Object.keys(next) as (keyof BoardCardTileProps)[]).every((key) =>
			key === "card"
				? shallowEqual(prev.card, next.card)
				: prev[key] === next[key],
		),
);

function shallowEqual<T extends object>(a: T, b: T): boolean {
	return (Object.keys(b) as (keyof T)[]).every((key) => a[key] === b[key]);
}

/**
 * Re-render on an answer, not on every poll starting and stopping. The settle
 * check reads `fetchStatus`, which subscribes the board to it: with ~30 of these
 * queries on 60s timers, that alone re-rendered the whole board about once a
 * second.
 */
const QUIET_POLL: ("data" | "error")[] = ["data", "error"];

/** The "DROPPED:" replies already acted on, as `<sessionId>:<reply time>`. */
const selfDroppedReplies = new Set<string>();
/** Automation runs already marked Done by themselves, by pane id. */
const autoDoneRuns = new Set<string>();

function DevBoardPage() {
	// The Auto-started pill wears the reaction that started the session: your
	// launch reaction, or your Queue reaction when Remote auto-start did it.
	const reactions = useOdinFeeds().reactions.data;
	const launchEmoji = (
		<SlackEmoji name={reactions?.launchReaction ?? "robot_face"} />
	);
	const queueEmoji = <SlackEmoji name={reactions?.reaction ?? "eyes"} />;
	const tabs = useTabsStore((state) => state.tabs);
	const panes = useTabsStore((state) => state.panes);
	// No workspace picker - one workspace in practice, and it listed confusing
	// duplicate "default" entries. `workspaces` labels cards with their
	// workspace name.
	const { workspaces } = useOdinWorkspace();
	// Sessions belong to the profile they were started under; the others stay
	// alive in their panes, they just aren't this board's business.
	const { activeId: activeProfileId, isLoading: isProfileLoading } =
		useOdinProfile();
	const { launch, isLaunching } = useLaunchTaskSession();
	const utils = electronTrpc.useUtils();
	const { data: workConfig } = electronTrpc.work.getConfig.useQuery();
	const { data: hostConfig } = electronTrpc.remoteHost.get.useQuery();
	// An <a> would navigate the app window; the ticket opens in a browser.
	const contactByPane = usePaneMeta((s) => s.contactByPane);
	const titleByPane = usePaneMeta((s) => s.titleByPane);
	const briefByPane = usePaneMeta((s) => s.briefByPane);
	// Same query (and cache) as the Slack view, so this reads, not re-polls.
	const { data: slackSendForAll } = electronTrpc.slack.sendAllowed.useQuery();
	const { data: slackFeed } = electronTrpc.slack.reactions.useQuery(undefined, {
		staleTime: 120_000,
		refetchOnMount: false,
	});
	const slackTextById = useMemo(
		() => new Map((slackFeed?.rows ?? []).map((row) => [row.id, row.text])),
		[slackFeed],
	);
	// Prefer the task title captured at launch - Claude Code's OSC title rewrites
	// the pane name to "Claude Code" once it starts.
	// `panes` first: the drawer holds a snapshot card, so a rename has to be read
	// from the live pane or the drawer keeps showing the old name.
	// A Slack card launched with only the cut title as its brief still has its
	// whole message in the feed.
	const cardSource = (card: BoardCard) =>
		(card.pane.odinPageId && slackTextById.get(card.pane.odinPageId)) ||
		(card.pane.odinBrief ?? briefByPane[card.pane.id] ?? null);
	const slackReadable = useSlackReadable();
	const cardTitle = (card: BoardCard) =>
		emojify(
			slackReadable(
				untruncatedTitle(
					panes[card.pane.id]?.odinTaskTitle ??
						card.pane.odinTaskTitle ??
						titleByPane[card.pane.id] ??
						card.pane.userTitle ??
						card.pane.name ??
						card.tabName,
					cardSource(card),
				),
			),
		);
	// The full message behind an auto-renamed (or first-line) title - hover only.
	const cardText = (card: BoardCard) => {
		const body = cardBody(cardTitle(card), cardSource(card));
		return body && emojify(body);
	};
	// Point of contact: the pane's own record (shared app-state) first, then the
	// legacy localStorage mirror for panes launched before that existed.
	const cardContact = (card: BoardCard) =>
		card.pane.odinContact ?? contactByPane[card.pane.id] ?? null;

	const [isComposerOpen, setIsComposerOpen] = useState(false);
	const [composerRepo, setComposerRepo] = useState("");
	const [drawerCard, setDrawerCard] = useState<BoardCard | null>(null);
	// Switching profile closes an open session that belongs to the old one, so
	// the new profile's board shows instead of the other profile's session.
	// Huginn's chat stays: he switches profiles from it.
	const drawerPane = drawerCard
		? (panes[drawerCard.pane.id] ?? drawerCard.pane)
		: null;
	const drawerProfile =
		drawerPane && !drawerPane.odinTags?.includes(CROW_TAG)
			? profileOf(drawerPane.odinProfile)
			: null;
	useEffect(() => {
		if (!isProfileLoading && drawerProfile && drawerProfile !== activeProfileId)
			setDrawerCard(null);
	}, [isProfileLoading, drawerProfile, activeProfileId]);
	// Ticked rows in the drawer's session list, for acting on many at once -
	// resuming a dozen Idle sessions was a dozen Resume clicks. Only rows still
	// on screen count: folding Idle, or a session ending, takes its tick out
	// of the next action. The count is a ref for the Esc listener below.
	const [pickedIds, setPickedIds] = useState<Set<string>>(() => new Set());
	const [pickAnchor, setPickAnchor] = useState<string | null>(null);
	const pickedCountRef = useRef(0);
	// Select mode: the list's Select button puts a tick box on every row and
	// a row click ticks it. Off, the rows show their status dots only.
	const [selecting, setSelecting] = useState(false);
	const selectingRef = useRef(false);
	selectingRef.current = selecting;
	useEffect(() => {
		if (!drawerCard) {
			setPickedIds(new Set());
			setSelecting(false);
		}
	}, [drawerCard]);
	// Rename a session. Same home as tags (the pane, in app-state.json) and the
	// first thing cardTitle reads, so the new name shows everywhere and sticks.
	// Non-null = the drawer's title is being edited.
	const [renameDraft, setRenameDraft] = useState<string | null>(null);
	// The ticket (or PR) this session was launched from - the drawer's title says
	// "CRR-862: …" and until now there was no way to open CRR-862.
	const drawerLink = drawerCard ? sourceLink(drawerCard.pane.odinBrief) : null;
	// The app a remote session runs on its host (its latest `!view` block), and
	// whether the drawer shows it in the terminal's place, like the diff.
	const hostLink = useHostView((state) =>
		drawerCard ? state.link[drawerCard.pane.id] : undefined,
	);
	const hostScreen = useHostView((state) =>
		drawerCard?.pane.odinRemote ? state.byPane[drawerCard.pane.id] : undefined,
	);
	const isViewOpen =
		useHostView((state) => state.open) === drawerCard?.pane.id && !!hostScreen;
	const hostInWindow = useHostView((state) =>
		drawerCard ? !!state.inWindow[drawerCard.pane.id] : false,
	);
	// drawerCard is a snapshot taken when the drawer opened, so the star reads
	// the live pane - otherwise a click saves but the button never changes.
	const drawerStarred = !!(
		drawerCard && panes[drawerCard.pane.id]?.odinStarred
	);
	// Open wide by default - a session needs room to read the terminal. Held as
	// a fraction of the width beside the icon rail, not px: a px width measured
	// once went stale when the window was minimized/resized, and the drawer
	// stopped short of the rail or overran it. One width over the list, another
	// beside Today, each saved: a preview beside Today must not
	// leave the list's drawer at half width.
	const [drawerFractions, setDrawerFractions] = useState(() =>
		loadDrawerFractions(localStorage),
	);
	// Set below, once todayOpen is known; read by the resize handlers.
	const drawerViewRef = useRef<DrawerView>("list");
	const setDrawerFraction = (update: (fraction: number) => number) =>
		setDrawerFractions((fractions) => {
			const view = drawerViewRef.current;
			const next = { ...fractions, [view]: update(fractions[view]) };
			saveDrawerFractions(localStorage, next);
			return next;
		});
	// The brief panel: open by default, because "what did I walk into?" is the
	// question you have every single time you open a session.
	const [isBriefOpen, setIsBriefOpen] = useState(true);
	// The diff takes the terminal's place rather than a side panel - a diff needs
	// the width, and you read one instead of watching the session, not alongside.
	const [isDiffOpen, setIsDiffOpen] = useState(false);
	// A plain shell in the session's checkout. Takes the terminal's place for the
	// same reason the diff does - you go to the shell instead of the session.
	const [isShellOpen, setIsShellOpen] = useState(false);
	// The session's subagents, in the terminal's place too: a list you read,
	// not something you watch beside the session.
	const [isAgentsOpen, setIsAgentsOpen] = useState(false);
	/** Which of the session's Shells the drawer shows: a name, or null for the main one. */
	const [shellName, setShellName] = useState<string | null>(null);
	// What the drawer shows now, for a `!local` run that ends after the chat
	// view that started it has gone (the open Shell takes its place).
	const shownShellRef = useRef({ paneId: null as string | null, shellName });
	shownShellRef.current = { paneId: drawerCard?.pane.id ?? null, shellName };
	const chatView = useSessionView((s) => s.chat);
	const setChatView = useSessionView((s) => s.setChat);
	// The chat can't answer a TUI menu; this pane's drawer shows the terminal
	// until you go back to the chat.
	const [terminalPaneId, setTerminalPaneId] = useState<string | null>(null);
	// Panes whose Resume is in flight. Resuming takes a second (session lookup,
	// kill, respawn) and the card can't flip out of Idle until the 5s daemon
	// poll sees the new PTY - without this the click looks like it did nothing.
	const [resumingPaneIds, setResumingPaneIds] = useState<string[]>([]);
	// Cards whose launch is still doing the slow part (worktree, prompt file,
	// PTY): no PTY yet and an idle status, which is what an ended session looks
	// like. Treated like a Resume in flight everywhere a card could offer
	// Resume, be auto-resumed, or read as disconnected.
	const startingPaneIds = useStartingPanes((s) => s.ids);

	const startDrawerResize = (event: React.PointerEvent<HTMLDivElement>) => {
		event.preventDefault();
		const onMove = (move: PointerEvent) => {
			const available = window.innerWidth - RAIL_W;
			const width = window.innerWidth - move.clientX;
			setDrawerFraction(() => Math.min(Math.max(width / available, 0), 1));
		};
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};

	// The cached xterm can mount into the drawer with stale dimensions (its
	// gated refit can miss), clipping the bottom of the screen - where Claude
	// renders its pickers. Nudge it: refit, sync the PTY size (SIGWINCH makes
	// Claude repaint at the new size), and pin the view to the bottom.
	// Switching from chat view to the terminal is the worst case: a remote
	// session is driven over chat, so its PTY sat at the 80x24 spawn default
	// the whole time, and the terminal first mounts (stale) only on this
	// switch - so terminalPaneId and chatView are triggers too, without them
	// the terminal opens at 80 columns and Claude's TUI wraps.
	// biome-ignore lint/correctness/useExhaustiveDependencies: isBriefOpen, terminalPaneId and chatView are triggers - each changes the terminal's size
	useEffect(() => {
		if (!drawerCard || drawerCard.pane.type !== "terminal") return;
		const paneId = drawerCard.pane.id;
		const nudge = () => {
			const entry = terminalCache.get(paneId);
			if (!entry) return;
			try {
				entry.fitAddon.fit();
				utils.client.terminal.resize.mutate({
					paneId,
					cols: entry.xterm.cols,
					rows: entry.xterm.rows,
				});
				entry.xterm.scrollToBottom();
			} catch {
				// cosmetic nudge only
			}
		};
		// The short one is for the brief toggling: it takes 340px off the terminal
		// (or gives them back), and without a refit Claude keeps painting its TUI
		// at the old width.
		const timers = [
			setTimeout(nudge, 120),
			setTimeout(nudge, 1200),
			setTimeout(nudge, 3500),
		];
		return () => {
			for (const timer of timers) clearTimeout(timer);
		};
	}, [drawerCard, utils, isBriefOpen, terminalPaneId, chatView]);

	// Read by the Esc handler below, set once the helpers it needs exist.
	const drawerEscRef = useRef<{
		working: (paneId: string) => boolean;
		interrupt: (paneId: string) => void;
		interrupting: Set<string>;
	}>({ working: () => false, interrupt: () => {}, interrupting: new Set() });
	// Esc stops a running turn, and otherwise closes the drawer. Captured at the window so it doesn't reach the
	// terminal by default - an Esc in the PTY cancels Claude's pending menu and
	// trips upstream's "user interrupted → idle" status heuristic. The
	// exceptions below are the states where Esc already means something to
	// whatever is on screen, and there it's handed back.
	useEffect(() => {
		if (!drawerCard) return;
		const onKeyDown = (event: KeyboardEvent) => {
			// "Stop the turn" (Settings -> Keyboard) is Esc by default. Bound to
			// another key, that key stops a running turn and Esc only closes.
			const stopKey = isHotkey("STOP_TURN", event);
			if (event.key !== "Escape") {
				const paneId = drawerCard.pane.id;
				if (
					!stopKey ||
					!drawerEscRef.current.working(paneId) ||
					drawerEscRef.current.interrupting.has(paneId)
				)
					return;
				event.preventDefault();
				event.stopImmediatePropagation();
				drawerEscRef.current.interrupt(paneId);
				return;
			}
			// A link open over the drawer takes this Esc and closes alone.
			if (useInAppBrowser.getState().url) return;
			// Huginn open over the drawer closes first, on its own listener.
			if (document.querySelector("[data-crow-panel]")) return;
			// A box opened over the pane cancels itself on Esc. Captured this
			// early we'd swallow that keypress and close the drawer out from
			// under it instead, so hand the key back and leave the drawer alone.
			// The reply box's @ and / lists close on Esc the same way.
			if (escStaysWithTarget(event.target)) return;
			// Same rule for Claude's own menus: standing in a picker that says
			// "Esc to go back", Esc belongs to the picker, not to the drawer.
			// Read the mounted xterm rather than the scan's cached status - the
			// scan runs on a 3s timer and a menu opens and closes inside that.
			if (
				event.target instanceof HTMLElement &&
				event.target.closest(".xterm") &&
				escIsHandledOnScreen(visibleScreen(drawerCard.pane.id))
			)
				return;
			event.preventDefault();
			event.stopImmediatePropagation();
			const paneId = drawerCard.pane.id;
			const action = drawerEscAction({
				selecting: !!pickedCountRef.current || selectingRef.current,
				renaming: renameDraft !== null,
				working: stopKey && drawerEscRef.current.working(paneId),
				interrupting: stopKey && drawerEscRef.current.interrupting.has(paneId),
			});
			if (action === "leave-select") {
				setPickedIds(new Set());
				setSelecting(false);
			} else if (action === "cancel-rename") setRenameDraft(null);
			else if (action === "interrupt") drawerEscRef.current.interrupt(paneId);
			else if (action === "close") setDrawerCard(null);
		};
		window.addEventListener("keydown", onKeyDown, { capture: true });
		return () =>
			window.removeEventListener("keydown", onKeyDown, { capture: true });
	}, [drawerCard, renameDraft]);

	const focusedAt = useFocusedAt();
	const statusSinceRef = useRef(
		new Map<string, { status: PaneStatus; at: number }>(),
	);
	// Statuses already on the panes when the board mounted came off disk: the
	// hooks that wrote them belong to a previous run of the renderer, so they've
	// been held for an unknown time, not for zero seconds. Stamp those "settled"
	// (at: 0) so the screen scan may correct a restored status on its first pass
	// rather than waiting out SETTLED_MS for a hook race that can't happen yet.
	// Panes that appear later are freshly launched and do get the full grace.
	const restoredRef = useRef(true);
	useEffect(() => {
		const map = statusSinceRef.current;
		const restored = restoredRef.current;
		restoredRef.current = false;
		for (const pane of Object.values(panes)) {
			const status = pane.status ?? "idle";
			const entry = map.get(pane.id);
			if (!entry || entry.status !== status) {
				map.set(pane.id, { status, at: restored ? 0 : Date.now() });
			}
		}
	}, [panes]);

	// A parked session that started moving again isn't parked any more - drop the
	// flag so its next finished turn lands in Needs you, not back in Idle.
	useEffect(() => {
		const revived = Object.values(panes).filter(
			(pane) => pane.odinParked && (pane.status ?? "idle") !== "idle",
		);
		if (revived.length === 0) return;
		useTabsStore.setState((state) => {
			const next = { ...state.panes };
			for (const pane of revived)
				next[pane.id] = { ...next[pane.id], odinParked: false };
			return { panes: next };
		});
	}, [panes]);

	const workspaceById = useMemo(() => {
		const map = new Map<string, SelectWorkspace>();
		for (const workspace of workspaces) map.set(workspace.id, workspace);
		return map;
	}, [workspaces]);

	// Workspaces only carry their own name ("default" for the one Odin
	// provisions), so the repo chip needs the project behind them for its path.
	const { data: projects = [] } = electronTrpc.projects.getRecents.useQuery();
	const projectById = useMemo(() => {
		const map = new Map<string, SelectProject>();
		for (const project of projects) map.set(project.id, project);
		return map;
	}, [projects]);

	// Live PTYs in the daemon - lets the board show sessions that survived an
	// app reload even though their pane status was reset to idle.
	const { data: daemonSessions } =
		electronTrpc.terminal.listDaemonSessions.useQuery(undefined, {
			refetchInterval: 5_000,
		});
	const alivePaneIds = useMemo(
		() =>
			new Set(
				(daemonSessions?.sessions ?? [])
					.filter((session) => session.isAlive)
					.map((session) => session.sessionId),
			),
		[daemonSessions],
	);
	// A just-launched session turns "working" before the next 5s poll lists its
	// PTY, and "working" with no PTY is exactly what "⏸ died mid-turn" means.
	// Ask the daemon again the moment one shows up instead of waiting it out.
	const unlistedWorking = Object.values(panes)
		.filter((pane) => pane.status === "working" && !alivePaneIds.has(pane.id))
		.map((pane) => pane.id)
		.sort()
		.join(",");
	// biome-ignore lint/correctness/useExhaustiveDependencies: the id list is the trigger
	useEffect(() => {
		if (unlistedWorking && daemonSessions)
			void utils.terminal.listDaemonSessions.invalidate();
	}, [unlistedWorking]);
	// Panes whose PTY is alive but has no agent in it - Ctrl+C out of Claude and
	// the shell outlives the conversation. Filled in by the screen scan below.
	const [agentGonePaneIds, setAgentGonePaneIds] = useState<string[]>([]);
	/**
	 * PTY alive AND Claude still running in it. This - not the raw daemon poll -
	 * is what "the session is open" means to a card: everything a live pane is
	 * offered (Continue, its column, no Resume button) assumes there's a
	 * conversation on the other end, and a bare shell prompt is not one.
	 */
	const agentPaneIds = useMemo(
		() =>
			new Set([...alivePaneIds].filter((id) => !agentGonePaneIds.includes(id))),
		[alivePaneIds, agentGonePaneIds],
	);
	// Remote panes still reaching their host, or whose connect failed, read off
	// their screens. Not left to the status scan below: it waits SETTLED_MS
	// after a change, and a connect is over in 10-30s.
	const [connectStates, setConnectStates] = useState<Record<string, HostState>>(
		{},
	);
	// Remote panes whose login fails right now, for the one-per-host banner.
	const [failingLoginPanes, setFailingLoginPanes] = useState("");
	const hostsDown = hostsNotTakingLogins(
		failingLoginPanes
			.split(",")
			.flatMap((paneId) => panes[paneId]?.odinRemote ?? []),
	);
	const remotePaneIds = Object.values(panes)
		.filter((pane) => pane.odinRemote && alivePaneIds.has(pane.id))
		.map((pane) => pane.id)
		.sort()
		.join(",");
	useEffect(() => {
		if (!remotePaneIds) {
			setFailingLoginPanes("");
			return setConnectStates({});
		}
		let stopped = false;
		const check = async () => {
			const failing: string[] = [];
			const states = await Promise.all(
				remotePaneIds.split(",").map(async (paneId) => {
					const screen =
						visibleScreen(paneId) ||
						((await electronTrpcClient.terminal.readScreen
							.query({ paneId })
							.then((result) => result.text)
							.catch(() => null)) ??
							"");
					if (loginFailing(screen)) failing.push(paneId);
					return [paneId, connectStateOf(screen)] as const;
				}),
			);
			if (stopped) return;
			const failingKey = failing.sort().join(",");
			setFailingLoginPanes((prev) => (prev === failingKey ? prev : failingKey));
			const next = Object.fromEntries(states) as Record<string, HostState>;
			setConnectStates((prev) =>
				JSON.stringify(prev) === JSON.stringify(next) ? prev : next,
			);
		};
		void check();
		const id = setInterval(() => void check(), 2_000);
		return () => {
			stopped = true;
			clearInterval(id);
		};
	}, [remotePaneIds]);
	// Yellow until a screen read says otherwise: green before the first read
	// flashed on every Restart. Red only once the daemon says the pane is gone.
	const hostStateOf = (paneId: string): HostState =>
		connectStates[paneId] ??
		(alivePaneIds.has(paneId) ||
		!daemonSessions ||
		startingPaneIds.includes(paneId)
			? "connecting"
			: "off");
	// Sessions under `/loop`, read from the same transcript query the loop pill
	// uses, so it's one fetch per session. Between ticks they belong in Idle -
	// every turn ends clean, but they aren't done.
	const sessionIdByPane = usePaneMeta((s) => s.sessionIdByPane);
	const loopCandidates = [...agentPaneIds].flatMap((paneId) => {
		const sessionId = panes[paneId]?.claudeSessionId ?? sessionIdByPane[paneId];
		return sessionId ? [{ paneId, sessionId }] : [];
	});
	const loopQueries = electronTrpc.useQueries((t) =>
		loopCandidates.map(({ sessionId }) =>
			t.terminal.readClaudeTranscript(
				{ sessionId },
				{
					retry: false,
					staleTime: 60_000,
					refetchInterval: 60_000,
					notifyOnChangeProps: QUIET_POLL,
				},
			),
		),
	);
	const loopingKey = loopCandidates
		.filter((_, i) => loopQueries[i]?.data?.loop)
		.map(({ paneId }) => paneId)
		.join(",");
	const loopingPaneIds = useMemo(
		() => new Set(loopingKey ? loopingKey.split(",") : []),
		[loopingKey],
	);
	// Sessions whose Claude ended with a `/loop` still armed. The loop lived in
	// that process (gone with a daemon or app restart, or a crash); `--resume`
	// books it again, so reopening the session keeps the schedule running.
	const deadLoopCandidates = Object.values(panes).flatMap((pane) => {
		if (
			agentPaneIds.has(pane.id) ||
			pane.completed ||
			pane.odinQueued ||
			!pane.odinTaskTitle
		)
			return [];
		const sessionId = pane.claudeSessionId ?? sessionIdByPane[pane.id];
		return sessionId ? [{ paneId: pane.id, sessionId }] : [];
	});
	const deadLoopQueries = electronTrpc.useQueries((t) =>
		deadLoopCandidates.map(({ sessionId }) =>
			t.terminal.claudeLoop(
				{ sessionId },
				{
					retry: false,
					staleTime: 5 * 60_000,
					refetchInterval: 5 * 60_000,
					notifyOnChangeProps: QUIET_POLL,
				},
			),
		),
	);
	const deadLoopKey = deadLoopCandidates
		.filter((_, i) => deadLoopQueries[i]?.data?.kind === "cron")
		.map(({ paneId }) => paneId)
		.join(",");
	const deadLoopPaneIds = useMemo(
		() => new Set(deadLoopKey ? deadLoopKey.split(",") : []),
		[deadLoopKey],
	);
	// Needs-you and Done sessions, open or closed, and the state of every PR
	// they linked. Once each is approved a Needs you card is Done: what's left is
	// a click, not a decision. While CI still runs on one, either card is
	// Working. Closed ones count - the approval usually lands after the session
	// went quiet, and a card closed for idling keeps its column. The
	// transcripts are the ones the cards' own pills already fetch.
	// Each brief's URGENCY and the reply it judged, by session id - comes back
	// with every brief warm (below), so no call of its own.
	const [briefUrgency, setBriefUrgency] = useState<
		Record<string, { urgency: BriefUrgency; replyAt: string }>
	>({});
	// Every card the CI and conflict wakes watch: these plus Working and Idle
	// ones (wakesColumn). The board's own checks below take only Needs you and
	// Done, as mergeCandidates.
	const wakeCandidates = Object.values(panes).flatMap((pane) => {
		const sessionId = pane.claudeSessionId ?? sessionIdByPane[pane.id];
		if (
			!sessionId ||
			(!pane.odinTaskTitle && !titleByPane[pane.id]) ||
			profileOf(pane.odinProfile) !== activeProfileId
		)
			return [];
		const alive =
			daemonSessions === undefined ? undefined : agentPaneIds.has(pane.id);
		const column = boardColumn(
			pane.status ?? "idle",
			alive,
			pane.odinParked ?? false,
			loopingPaneIds.has(pane.id),
			pane.odinClosedIn,
		);
		return wakesColumn(column, pane.odinParked ?? false)
			? [
					{
						paneId: pane.id,
						sessionId,
						live: !!alive,
						brief: pane.odinBrief,
						column,
					},
				]
			: [];
	});
	const wakeTranscripts = electronTrpc.useQueries((t) =>
		wakeCandidates.map(({ sessionId, live }) =>
			t.terminal.readClaudeTranscript(
				{ sessionId },
				{
					retry: false,
					staleTime: 60_000,
					refetchInterval: live ? 60_000 : false,
					notifyOnChangeProps: QUIET_POLL,
				},
			),
		),
	);
	const wakeStateQueries = electronTrpc.useQueries((t) =>
		wakeCandidates.map(({ brief, column }, i) => {
			const messages = wakeTranscripts[i]?.data?.messages ?? [];
			const reviewed = reviewedPullRequest(brief, messages);
			const urls = mergeCheckUrls(messages);
			if (reviewed && !urls.includes(reviewed.url)) urls.push(reviewed.url);
			return t.terminal.pullRequestStates(
				{ urls },
				{
					enabled: urls.length > 0,
					retry: false,
					staleTime: 30_000,
					// Working and Idle cards only feed the wakes: every 5 minutes is enough.
					refetchInterval: isMergeColumn(column) ? 60_000 : 300_000,
					notifyOnChangeProps: QUIET_POLL,
				},
			);
		}),
	);
	const isMerge = (i: number) => isMergeColumn(wakeCandidates[i]?.column);
	const mergeCandidates = wakeCandidates.filter((_, i) => isMerge(i));
	const mergeTranscripts = wakeTranscripts.filter((_, i) => isMerge(i));
	const mergeStateQueries = wakeStateQueries.filter((_, i) => isMerge(i));
	// Sessions whose newest reply opens "DROPPED: <why>" - see the effect by
	// endCard, which drops their feed rows.
	const selfDrops = mergeCandidates.flatMap(({ paneId, sessionId }, i) => {
		const messages = mergeTranscripts[i]?.data?.messages;
		const why = messages && droppedReason(messages);
		return why
			? [{ paneId, why, reply: `${sessionId}:${latestReply(messages)?.at}` }]
			: [];
	});
	const selfDropKey = selfDrops.map((drop) => drop.reply).join(",");
	// Needs you cards only, unless `anyColumn`: Done ones are here for CI.
	const candidateKey = (
		test: (
			messages: BriefMessage[],
			states: Parameters<typeof mergeReady>[1] | undefined,
			brief: string | null | undefined,
			candidate: (typeof mergeCandidates)[number],
		) => boolean,
		anyColumn = false,
	) =>
		mergeCandidates
			.filter((candidate, i) => {
				if (!anyColumn && candidate.column !== "permission") return false;
				const messages = mergeTranscripts[i]?.data?.messages;
				return (
					!!messages &&
					test(
						messages,
						claimOpened(messages, mergeStateQueries[i]?.data),
						candidate.brief,
						candidate,
					)
				);
			})
			.map(({ paneId }) => paneId)
			.join(",");
	/**
	 * Nothing left, or all that's left is a click on what shipped: Done,
	 * whatever the column says.
	 */
	const finishedBarAClick = (
		messages: BriefMessage[],
		states: Parameters<typeof mergeReady>[1] | undefined,
		brief: string | null | undefined,
	) =>
		nothingLeft(messages) ||
		onlyLookLeft(messages) ||
		(!!states &&
			(mergeReady(messages, states) ||
				prsDropped(messages, states) ||
				!!reviewEnded(reviewedPullRequest(brief, messages), states)));
	const mergeReadyKey = candidateKey(finishedBarAClick);
	// Runs of a schedule that ended with "ACTION ITEMS: none": the effect by
	// toDone marks them Done, unless the schedule keeps its runs on the board.
	const automationTasks = useOdinTasks((state) => state.tasks);
	const autoDoneKey = candidateKey(
		(messages, _states, _brief, { paneId }) =>
			nothingLeft(messages) && autoDoneRun(paneId, automationTasks),
		true,
	);
	// The brief's URGENCY per pane, while it judged the reply that's still the
	// latest - a stale one says nothing about what the session wants now.
	const urgencyKey = mergeCandidates
		.map(({ paneId, sessionId }, i) => {
			const judged = briefUrgency[sessionId];
			const messages = mergeTranscripts[i]?.data?.messages;
			return judged &&
				messages &&
				sameReply(latestReply(messages)?.at, judged.replyAt)
				? `${paneId}:${judged.urgency}`
				: "";
		})
		.filter(Boolean)
		.join(",");
	const urgencyByPane = useMemo(
		() =>
			new Map(
				urgencyKey
					? urgencyKey.split(",").map((entry) => {
							const [paneId = "", urgency] = entry.split(":");
							return [paneId, urgency as BriefUrgency];
						})
					: [],
			),
		[urgencyKey],
	);
	// Done cards whose latest reply asks you something: the Stop hook calls
	// every unwatched turn end Done, so a question at the end of one landed
	// there. Not when all that's left is a click - that stays Done.
	const briefAsksKey = candidateKey(
		(messages, states, brief, { paneId, column }) =>
			column === "review" &&
			urgencyByPane.get(paneId) === "needs-you" &&
			!finishedBarAClick(messages, states, brief),
		true,
	);
	const briefAsksPaneIds = useMemo(
		() => new Set(briefAsksKey ? briefAsksKey.split(",") : []),
		[briefAsksKey],
	);
	const droppedKey = candidateKey(
		(messages, states, brief) =>
			!!states &&
			(prsDropped(messages, states) ||
				reviewEnded(reviewedPullRequest(brief, messages), states) === "CLOSED"),
	);
	const reviewMergedKey = candidateKey(
		(messages, states, brief) =>
			!!states &&
			reviewEnded(reviewedPullRequest(brief, messages), states) === "MERGED",
	);
	const reviewMergedPaneIds = useMemo(
		() => new Set(reviewMergedKey ? reviewMergedKey.split(",") : []),
		[reviewMergedKey],
	);
	const mergeReadyPaneIds = useMemo(
		() => new Set(mergeReadyKey ? mergeReadyKey.split(",") : []),
		[mergeReadyKey],
	);
	// pane id -> the checks still running on its PRs. Keyed by a string so the
	// map only changes when a check starts or ends.
	const ciKey = mergeCandidates
		.map(({ paneId }, i) => {
			const states = claimOpened(
				mergeTranscripts[i]?.data?.messages ?? [],
				mergeStateQueries[i]?.data,
			);
			const checks = states ? ciRunning(states) : [];
			return checks.length ? `${paneId}\t${checks.join("\t")}` : "";
		})
		.filter(Boolean)
		.join("\n");
	const ciChecksByPane = useMemo(
		() =>
			new Map(
				ciKey
					? ciKey.split("\n").map((line) => {
							const [paneId = "", ...checks] = line.split("\t");
							return [paneId, checks];
						})
					: [],
			),
		[ciKey],
	);
	// pane id -> "PR #N has merge conflicts with main" lines, one string per
	// pane so a card only re-renders when its PRs' conflicts change.
	const conflictsByPane = new Map(
		mergeCandidates.flatMap(({ paneId }, i) => {
			const states = claimOpened(
				mergeTranscripts[i]?.data?.messages ?? [],
				mergeStateQueries[i]?.data,
			);
			const lines = states ? mergeConflicts(states) : [];
			return lines.length ? [[paneId, lines.join("\n")] as const] : [];
		}),
	);
	// pane id -> its PRs that can't merge (failed checks, conflicts), for
	// Today's action items. Every watched column: a Working card counts too.
	const blockersKey = JSON.stringify(
		wakeCandidates.flatMap(({ paneId }, i) => {
			const states = claimOpened(
				wakeTranscripts[i]?.data?.messages ?? [],
				wakeStateQueries[i]?.data,
			);
			const blockers = states ? prBlockers(states) : [];
			return blockers.length ? [[paneId, blockers] as const] : [];
		}),
	);
	const blockersByPane = useMemo(
		() => new Map(JSON.parse(blockersKey) as [string, PrBlocker[]][]),
		[blockersKey],
	);
	const droppedPaneIds = useMemo(
		() => new Set(droppedKey ? droppedKey.split(",") : []),
		[droppedKey],
	);
	// The phone's board shows the same "Dropped: PR ..." line.
	useEffect(() => {
		useCardFlags.setState({
			dropped: droppedFlags(droppedPaneIds, reviewMergedPaneIds),
		});
	}, [droppedPaneIds, reviewMergedPaneIds]);
	/**
	 * Needs you or Done, but Working while CI runs on one of its PRs: the
	 * session is waiting on CI, not on you. Otherwise Needs you, unless all it
	 * needs is merging approved PRs or a look at what shipped, or its PRs were
	 * closed - then Done.
	 */
	// "Ping me" sessions, as "<paneId>\t<1 if a reply is unread>" lines - a
	// string, so the cards below only regroup when one actually changes.
	const watchKey = useReplyWatch((s) =>
		[
			...new Set(
				Object.values(s.watches).flatMap((w) =>
					w.paneId ? [`${w.paneId}\t${w.reply ? 1 : 0}`] : [],
				),
			),
		]
			.sort()
			.join("\n"),
	);
	const watchByPane = useMemo(() => {
		const byPane = new Map<string, "waiting" | "replied">();
		for (const line of watchKey ? watchKey.split("\n") : []) {
			const [paneId = "", unread] = line.split("\t");
			if (unread === "1" || !byPane.has(paneId))
				byPane.set(paneId, unread === "1" ? "replied" : "waiting");
		}
		return byPane;
	}, [watchKey]);
	// A question or plan on screen, per pane, from the transcripts above - as
	// "<paneId>:<0|1>" so the cards only regroup when one actually changes.
	const promptingKey = mergeCandidates
		.flatMap(({ paneId }, i) => {
			const data = mergeTranscripts[i]?.data;
			return data ? [`${paneId}:${data.openPrompt ? 1 : 0}`] : [];
		})
		.join(",");
	const promptingByPane = useMemo(
		() =>
			new Map(
				promptingKey
					? promptingKey.split(",").map((entry) => {
							const [paneId = "", open] = entry.split(":");
							return [paneId, open === "1"] as const;
						})
					: [],
			),
		[promptingKey],
	);
	// CI stayed red through the fixes Odin asked for: it's yours now.
	const ciGaveUpKey = useCiWake((s) => gaveUpPanes(s.byPane).sort().join(","));
	// The same for conflicts that stayed through Odin's merge prompts.
	const conflictsGaveUpKey = useCiWake((s) =>
		s.fixConflicts !== false
			? gaveUpPanes(s.conflictsByPane).sort().join(",")
			: "",
	);
	const conflictsGaveUpPaneIds = useMemo(
		() => new Set(conflictsGaveUpKey ? conflictsGaveUpKey.split(",") : []),
		[conflictsGaveUpKey],
	);
	const ciGaveUpPaneIds = useMemo(
		() => new Set(ciGaveUpKey ? ciGaveUpKey.split(",") : []),
		[ciGaveUpKey],
	);
	const withMergeReady = useCallback(
		(column: PaneStatus, paneId: string): PaneStatus =>
			(column === "permission" || column === "review") &&
			ciChecksByPane.has(paneId)
				? "working"
				: column === "review" &&
						(ciGaveUpPaneIds.has(paneId) || conflictsGaveUpPaneIds.has(paneId))
					? "permission"
					: column === "permission" && mergeReadyPaneIds.has(paneId)
						? "review"
						: column === "review" && briefAsksPaneIds.has(paneId)
							? "permission"
							: column,
		[
			mergeReadyPaneIds,
			ciChecksByPane,
			briefAsksPaneIds,
			ciGaveUpPaneIds,
			conflictsGaveUpPaneIds,
		],
	);
	// A reload paints cards before the daemon poll, transcripts and PR states
	// answer, so they hop columns for a second. Hold a spinner until those
	// first answers land, then never again. A disabled query (no PR urls)
	// counts as answered.
	const isAnswered = (query: { isFetched: boolean; fetchStatus: string }) =>
		query.isFetched || query.fetchStatus === "idle";
	const firstAnswersIn =
		!isProfileLoading &&
		daemonSessions !== undefined &&
		[...loopQueries, ...mergeTranscripts, ...mergeStateQueries].every(
			isAnswered,
		);
	const [isBoardSettled, setIsBoardSettled] = useState(false);
	useEffect(() => {
		if (isBoardSettled) return;
		if (firstAnswersIn) return setIsBoardSettled(true);
		const timer = setTimeout(() => setIsBoardSettled(true), 4_000);
		return () => clearTimeout(timer);
	}, [firstAnswersIn, isBoardSettled]);
	/**
	 * Live Claude that's been up a while. Continue is for nudging a session
	 * that just came back (Resume, app/daemon restart) and is sitting idle;
	 * on one that's been open all along it's a stray prompt. The PTY's
	 * createdAt is the restart - Resume respawns it. Re-evaluated on the 5s poll.
	 */
	const isSettledAgent = (paneId: string) => {
		if (!agentPaneIds.has(paneId)) return false;
		const createdAt = daemonSessions?.sessions.find(
			(session) => session.sessionId === paneId,
		)?.createdAt;
		return (
			!!createdAt && Date.now() - Date.parse(createdAt) > RECENT_RESTART_MS
		);
	};
	// Close local sessions that have sat idle past Settings → Running tasks' idle timeout: an open Claude holds
	// memory and a checkout for a conversation Resume can reopen any time. The
	// card stays in its column (odinClosedIn) - closing it answered nothing.
	// A session whose shell is still running something (a dev server) is in use.
	const firstSeenRef = useRef(new Map<string, number>());
	// Re-assigned every render so the one-minute timer below reads current
	// state - an effect keyed on `panes` restarts on every status write and
	// would never get to fire.
	const sweepIdleRef = useRef<() => Promise<void>>(async () => {});
	sweepIdleRef.current = async () => {
		const closeAfterMs = useIdleClose.getState().hours * 60 * 60_000;
		if (closeAfterMs <= 0) return;
		const now = Date.now();
		const stale = Object.values(panes).filter((pane) => {
			if (!pane.odinTaskTitle && !titleByPane[pane.id]) return false;
			// Local only: a remote session holds nothing on this computer, and
			// closing its pane only drops the connection to Claude on the host.
			if (pane.odinRemote) return false;
			if (pane.odinKeepAwake) return false;
			// A "Ping me when..." watch is checked by this session's Claude:
			// closed, nothing checks it until someone resumes the session.
			if (watchingFor(useReplyWatch.getState().watches, pane.id)) return false;
			if (!agentPaneIds.has(pane.id) || loopingPaneIds.has(pane.id))
				return false;
			if (pane.status === "working" || pane.odinQueued) return false;
			// Waiting on CI: closing it now would file the card under Working
			// for good.
			if (ciChecksByPane.has(pane.id)) return false;
			if (!firstSeenRef.current.has(pane.id))
				firstSeenRef.current.set(pane.id, now);
			// Idle since the later of its last status and its PTY's start: a
			// Resume respawns the PTY without a status, so a session last active
			// hours ago was closed within a minute of being resumed.
			const createdAt = daemonSessions?.sessions.find(
				(session) => session.sessionId === pane.id,
			)?.createdAt;
			const since = Math.max(
				pane.odinStatusAt ?? firstSeenRef.current.get(pane.id) ?? now,
				createdAt ? Date.parse(createdAt) : 0,
			);
			return now - since > closeAfterMs;
		});
		if (stale.length === 0) return;
		const snapshot = await utils.client.resourceMetrics.getSnapshot
			.query()
			.catch(() => undefined);
		if (!snapshot) return;
		const busyShells = new Set(
			snapshot.workspaces
				.flatMap((workspace) => workspace.sessions)
				.filter((session) => session.busy !== false)
				.map((session) => session.paneId),
		);
		for (const pane of stale) {
			const shells = [
				pane.odinShellPaneId,
				...Object.values(pane.odinNamedShells ?? {}),
			];
			if (
				shells.some(
					(shell) => shell && alivePaneIds.has(shell) && busyShells.has(shell),
				)
			)
				continue;
			const { text } = await utils.client.terminal.readScreen
				.query({ paneId: pane.id })
				.catch(() => ({ text: null }));
			if (text && limitWaitOnScreen(text)) continue;
			const column = withMergeReady(
				boardColumn(pane.status ?? "idle", true, pane.odinParked ?? false),
				pane.id,
			);
			useTabsStore.setState((state) => ({
				panes: {
					...state.panes,
					[pane.id]: { ...state.panes[pane.id], odinClosedIn: column },
				},
			}));
			console.warn(`[board] closing idle session ${pane.id} (${column})`);
			await utils.client.terminal.kill
				.mutate({ paneId: pane.id, source: "board:closeIdle" })
				.catch(() => {});
		}
	};
	useEffect(() => {
		const id = setInterval(() => void sweepIdleRef.current(), 60_000);
		return () => clearInterval(id);
	}, []);
	/** Alive PTY currently mid-turn - the one state Resume must not touch. */
	const isWorkingNow = (paneId: string) =>
		agentPaneIds.has(paneId) && panes[paneId]?.status === "working";
	// Drop the "resuming…" flag once the poll actually sees the new PTY - that's
	// the moment the card moves to Working on its own.
	useEffect(() => {
		setResumingPaneIds((ids) => {
			const next = ids.filter((id) => !alivePaneIds.has(id));
			return next.length === ids.length ? ids : next;
		});
	}, [alivePaneIds]);

	// The open drawer can't wait for the scan below: it only reads a screen once
	// the hooks have been quiet for SETTLED_MS, so for two minutes after you
	// Ctrl+C out of Claude the button kept saying Continue. The drawer's xterm
	// already holds the screen - read it directly, with the same two-reads rule.
	// While a session's pane is open, tell Insights you're looking at it. The
	// main process decides whether it counts (focused window, not idle).
	const drawerSessionId = drawerCard?.pane.claudeSessionId;
	useEffect(() => {
		if (!drawerSessionId) return;
		const beat = () => {
			if (document.visibilityState === "visible")
				// The plain client: a useMutation re-rendered the board twice a beat.
				void electronTrpcClient.insights.attend
					.mutate({ sessionId: drawerSessionId })
					.catch(() => {});
		};
		const timer = setInterval(beat, 30_000);
		return () => clearInterval(timer);
	}, [drawerSessionId]);

	const drawerPaneId = drawerCard?.pane.id;
	/** Panes whose last drawer read showed Claude's spinner - see missedStart. */
	const sawSpinnerRef = useRef(new Set<string>());
	useEffect(() => {
		if (!drawerPaneId || !alivePaneIds.has(drawerPaneId)) return;
		let stopped = false;
		const check = async () => {
			// The chat view mounts no xterm, so ask the daemon for the screen.
			// Without it a parked session whose Claude had quit (the board scan
			// skips parked cards) kept the chat view's "Reply to Claude", and
			// what you sent went to the shell instead of resuming it.
			const screen =
				visibleScreen(drawerPaneId) ||
				((await electronTrpcClient.terminal.readScreen
					.query({ paneId: drawerPaneId })
					.then((result) => result.text)
					.catch(() => null)) ??
					"");
			if (stopped || !screen.trim()) return; // nothing to judge yet
			// A turn whose Start hook never got here (the phone started it on
			// the host with this computer asleep): the chat view drew it idle.
			const read = odinScreenStatus(screen);
			if (
				missedStart(
					read,
					useTabsStore.getState().panes[drawerPaneId]?.status,
					sawSpinnerRef.current.has(drawerPaneId),
					Date.now() - (lastAgentHookAt.get(drawerPaneId) ?? 0),
				)
			)
				useTabsStore.getState().setPaneStatus(drawerPaneId, "working");
			if (read === "working") sawSpinnerRef.current.add(drawerPaneId);
			else sawSpinnerRef.current.delete(drawerPaneId);
			const gone = !agentOnScreen(screen);
			const goneTwice = gone && sawNoAgentRef.current.has(drawerPaneId);
			if (gone) sawNoAgentRef.current.add(drawerPaneId);
			else sawNoAgentRef.current.delete(drawerPaneId);
			setAgentGonePaneIds((ids) => {
				const next = goneTwice
					? [...new Set([...ids, drawerPaneId])]
					: gone
						? ids
						: ids.filter((id) => id !== drawerPaneId);
				return next.length === ids.length ? ids : next;
			});
		};
		void check();
		const id = setInterval(() => void check(), 1_500);
		return () => {
			stopped = true;
			clearInterval(id);
		};
	}, [drawerPaneId, alivePaneIds]);

	// Compact a conversation the moment its card moves into Idle, while
	// Claude's cache of it is still warm: the next reply, whenever it comes,
	// starts from the summary instead of re-reading the whole conversation
	// cold. The trigger is the arrival effect under cardsByStatus (its rule is
	// onIdleArrival); this is the compaction itself. The screen is read first,
	// twice, for Claude at its prompt with nothing typed, or the command would
	// land under a half-written message. The PreCompact hook moves the card to
	// Working ("Compacting" in the chat view) and the card comes back where it
	// was once the prompt is drawn again.
	const compactingRef = useRef(new Set<string>());
	const compactIdleSession = async (paneId: string) => {
		const readScreen = () =>
			utils.client.terminal.readScreen
				.query({ paneId })
				.catch(() => ({ text: null as string | null }));
		const atFreePrompt = async () => {
			const { text } = await readScreen();
			return (
				!!text &&
				odinScreenStatus(text) === "review" &&
				inputBoxEmpty(text) &&
				!limitWaitOnScreen(text)
			);
		};
		if (!(await atFreePrompt())) return;
		await new Promise((resolve) => setTimeout(resolve, 300));
		if (!(await atFreePrompt())) return;
		const pane = useTabsStore.getState().panes[paneId];
		if (!pane) return;
		const before = {
			status: pane.status,
			odinParked: pane.odinParked,
			odinStatusAt: pane.odinStatusAt,
		};
		// Claimed now, ahead of the PreCompact hook: the next sweep must not
		// type it again, and a compaction Claude declines stays declined until
		// a real turn runs.
		useTabsStore.setState((state) =>
			state.panes[paneId]
				? {
						panes: {
							...state.panes,
							[paneId]: {
								...state.panes[paneId],
								odinCompactedAt: Date.now(),
							},
						},
					}
				: state,
		);
		console.warn(`[board] compacting idle session ${paneId}`);
		await typeIntoClaude(
			utils.client.terminal.write.mutate,
			paneId,
			"/compact",
		);
		// Back where it was once Claude sits at its prompt again - two reads
		// must agree, as the repair scan wants - unless a real turn ran in the
		// meantime (its Start dropped the mark) or a dialog came up.
		const started = Date.now();
		let seenPrompt = 0;
		while (Date.now() - started < COMPACT_WATCH_MS) {
			await new Promise((resolve) => setTimeout(resolve, COMPACT_POLL_MS));
			const current = useTabsStore.getState().panes[paneId];
			if (!current || current.odinCompactedAt === undefined) return;
			const { text } = await readScreen();
			const read = text ? odinScreenStatus(text) : undefined;
			if (read === "permission") return;
			seenPrompt = read === "review" ? seenPrompt + 1 : 0;
			if (seenPrompt < 2) continue;
			const restored = restoreAfterCompact(before, current);
			if (restored)
				useTabsStore.setState((state) =>
					state.panes[paneId]
						? {
								panes: {
									...state.panes,
									[paneId]: { ...state.panes[paneId], ...restored },
								},
							}
						: state,
				);
			return;
		}
	};
	// Screen-reading keeps the columns honest. Agent hooks are the fast path,
	// but they go missing - Stop doesn't fire on Ctrl+C, a notification can miss
	// a pane that wasn't in the store yet, and statuses reset to idle on reload
	// while the PTYs live on. Any of those strands a card mid-flight ("Working"
	// forever on a session that's been sitting at its prompt for an hour), so
	// re-read every live board session on a timer instead of once.
	const setPaneStatusFromStore = useTabsStore((state) => state.setPaneStatus);
	const readingRef = useRef(new Set<string>());
	/** Panes whose last scan read the idle prompt - see the write below. */
	const sawIdlePromptRef = useRef(new Set<string>());
	/** Panes whose last scan found no Claude on screen - same doubt, same fix. */
	const sawNoAgentRef = useRef(new Set<string>());
	/** Panes attached once this run - see scanScreen. */
	const attachedRef = useRef(new Set<string>());
	const lastScanRef = useRef(0);
	useEffect(() => {
		const scan = () => {
			// `panes` changes on every status write, which re-runs this effect and
			// would otherwise re-read every screen again straight away.
			if (Date.now() - lastScanRef.current < 3_000) return;
			lastScanRef.current = Date.now();
			for (const pane of Object.values(panes)) {
				// You parked it - don't let screen-reading drag it back out of Idle.
				if (pane.odinParked) continue;
				// Nothing to read: a queued task has no process yet.
				if (pane.odinQueued) continue;
				// The hooks and this scan are two writers to one status, and while a
				// turn is running the hooks rewrite it every few seconds. Reading the
				// screen in between only has to be wrong once for the card to flip
				// Working → Needs you → Working. So don't arbitrate: the hooks win
				// while they're live, and this steps in once a status has gone quiet
				// - which is the only case it exists for, because a hook that never
				// arrives leaves the card stuck for hours, not for seconds.
				// Quiet means the *hooks* have stopped talking, not that the status
				// stopped changing. They aren't the same thing: setPaneStatus no-ops
				// on an unchanged value, so a turn's worth of "working" hooks never
				// moves `statusSince` - which left this scan re-reading the screen of
				// every live session every 5 seconds, all turn, and a single bad read
				// bounced the card to Needs you until the next hook bounced it back.
				const since = Math.max(
					statusSinceRef.current.get(pane.id)?.at ?? 0,
					lastAgentHookAt.get(pane.id) ?? 0,
				);
				if (Date.now() - since < SETTLED_MS) continue;
				// Board sessions only - never attach to a terminal the board doesn't own.
				if (!pane.odinTaskTitle && !titleByPane[pane.id]) continue;
				if (!alivePaneIds.has(pane.id)) continue;
				// A read is already in flight for this pane - don't stack them.
				if (readingRef.current.has(pane.id)) continue;
				const tab = tabs.find((item) => item.id === pane.tabId);
				if (!tab) continue;
				readingRef.current.add(pane.id);
				// Reading a screen must not resize the session. createOrAttach hands
				// the host a viewport, and a host old enough to fill in a missing one
				// resizes the live PTY to 80x24 - Claude repaints its TUI at 80
				// columns inside whatever the drawer is actually showing. Send the
				// size the mounted xterm already has, so the resize is a no-op.
				const mounted = terminalCache.get(pane.id)?.xterm;
				(async () => {
					try {
						// The first read attaches (see scanScreen); the rest read the
						// visible screen, which is all the classifiers below look at.
						const screen = await scanScreen(pane.id, attachedRef.current, {
							visible: visibleScreen(pane.id),
							screen: () =>
								utils.client.terminal.readScreen
									.query({ paneId: pane.id })
									.then((result) => result.text),
							attach: async () => {
								const result =
									(await utils.client.terminal.createOrAttach.mutate({
										paneId: pane.id,
										tabId: pane.tabId,
										workspaceId: tab.workspaceId,
										skipColdRestore: true,
										// A read joins an attach already in flight instead of
										// superseding it. Main keeps one pending attach per pane
										// and aborts the older one; when that was the drawer's,
										// its Terminal drops the cancel silently and never starts
										// its stream - a blank drawer until you close and reopen it.
										joinPending: true,
										...(mounted && { cols: mounted.cols, rows: mounted.rows }),
									})) as {
										snapshot?: { snapshotAnsi?: string };
										scrollback?: string;
									};
								return spacesForCursorForward(
									result?.snapshot?.snapshotAnsi ?? result?.scrollback ?? "",
								)
									.replace(ANSI_RE, "")
									.slice(-2500);
							},
						});
						// The PTY outliving the agent is its own state: Ctrl+C out of
						// Claude and the shell is still there, alive to the daemon
						// with no conversation in it. Two reads have to agree -
						// a snapshot caught mid-repaint can come back with none of
						// Claude's chrome on it.
						const gone = !agentOnScreen(screen);
						const goneTwice = gone && sawNoAgentRef.current.has(pane.id);
						if (gone) sawNoAgentRef.current.add(pane.id);
						else sawNoAgentRef.current.delete(pane.id);
						setAgentGonePaneIds((ids) => {
							const next = goneTwice
								? [...new Set([...ids, pane.id])]
								: ids.filter((id) => id !== pane.id);
							return next.length === ids.length ? ids : next;
						});
						// `pane` was captured before the await - read the status the
						// hooks hold now, not the one they held when the scan started.
						const read = odinScreenStatus(screen);
						const current = useTabsStore.getState().panes[pane.id]?.status;
						// The one read worth doubting. A dialog and a spinner are
						// things Claude drew; "sitting at the prompt" is the absence
						// of both, which is also what a snapshot caught mid-repaint
						// looks like - and taking it at face value is what yanked a
						// working card into Needs you until the next hook yanked it
						// back. A tool call outlasting SETTLED_MS still gets here, so
						// make this one wait for a second scan to agree.
						if (read === "review" && current === "working") {
							if (!sawIdlePromptRef.current.has(pane.id)) {
								sawIdlePromptRef.current.add(pane.id);
								return;
							}
						} else {
							sawIdlePromptRef.current.delete(pane.id);
						}
						const status = odinScreenWrite(
							read,
							current,
							backgroundAgentsOnScreen(screen) ||
								backgroundShellsOnScreen(screen),
						);
						// An unreadable screen, or one that can't improve on what the
						// hooks already said, leaves the status alone.
						if (status) setPaneStatusFromStore(pane.id, status);
					} catch {
						// leave it be - the next scan or agent event will correct it
					} finally {
						readingRef.current.delete(pane.id);
					}
					// NOTE: do NOT detach here. The whole app shares one socket to the
					// daemon, so detach({paneId}) tears down the stream for the drawer's
					// live terminal too - which was making it render blank.
				})();
			}
		};
		scan();
		const id = setInterval(scan, 5_000);
		return () => clearInterval(id);
	}, [panes, tabs, alivePaneIds, utils, setPaneStatusFromStore, titleByPane]);

	// ── Session tags ───────────────────────────────────────────────────────────
	// Right-click a card to tag it; the pill bar filters the board by tag. Tags
	// live on the pane (app-state.json), so they survive restarts and builds.
	const [tagMenu, setTagMenu] = useState<{
		paneId: string;
		x: number;
		y: number;
	} | null>(null);
	const tagMenuDrop = useDropFor(tagMenu ? panes[tagMenu.paneId] : undefined);
	const watches = useReplyWatch((s) => s.watches);
	const remoteMode = useClaudeCommand((s) => s.remoteControl);
	const remotePanes = useClaudeCommand((s) => s.remotePanes);
	const toggleWatch = useReplyWatch((s) => s.toggle);
	// One filter at a time, from the header dropdown: "tag:<tag>",
	// "repo:<name>", "person:<name>", or "" for everything.
	const [boardFilter, setBoardFilter] = useState("");
	// Every session you open in the drawer, for the Recently viewed filter and
	// sort - the one you keep coming back to, without hunting the columns.
	const viewedAt = useRecentlyViewed((state) => state.viewedAt);
	useEffect(() => {
		if (drawerPaneId) useRecentlyViewed.getState().view(drawerPaneId);
	}, [drawerPaneId]);
	// Free-text search over title, brief, tags, person, repo and PRs. Stacks with
	// the dropdown filter above.
	const [search, setSearch] = useState("");
	const { ref: searchRef, hint: searchHint } = useSearchHotkey();
	// Highlight the Idle column while a card is dragged over it.
	const [dragOverIdle, setDragOverIdle] = useState(false);
	// The "Next in line" panel - open until you fold it; remembered per machine.
	const [isNextOpen, setIsNextOpen] = useState(() => {
		try {
			return localStorage.getItem("odin:board-next-open") !== "0";
		} catch {
			return true;
		}
	});
	const toggleNext = () => {
		const next = !isNextOpen;
		setIsNextOpen(next);
		try {
			localStorage.setItem("odin:board-next-open", next ? "1" : "0");
		} catch {}
	};

	// Tags you typed into the tag menu. Per machine, like the column above -
	// Odin is local-only, so there's no other machine to sync them to.
	const [customTags, setCustomTags] = useState<string[]>(readCustomTags);
	// The phone can't read this window's storage: Odin's config keeps a copy,
	// so its cards show the same tags. On every change, and once at start for
	// tags added before the phone read them.
	const syncCustomTags = electronTrpc.phone.setCustomTags.useMutation();
	const syncTags = syncCustomTags.mutate;
	useEffect(() => {
		syncTags({ tags: customTags });
	}, [customTags, syncTags]);
	const saveCustomTags = (next: string[]) => {
		setCustomTags(next);
		try {
			localStorage.setItem(CUSTOM_TAGS_KEY, JSON.stringify(next));
		} catch {}
	};

	const setPaneTags = (paneId: string, tags: string[]) => {
		useTabsStore.setState((state) => ({
			panes: {
				...state.panes,
				[paneId]: { ...state.panes[paneId], odinTags: tags },
			},
		}));
	};
	/**
	 * The session's shell pane, if it still exists. Read off the live pane map
	 * rather than the drawer's snapshot - the drawer holds the card it was
	 * opened with, which predates the shell.
	 */
	const shellPaneOf = (card: BoardCard): Pane | undefined => {
		const id = panes[card.pane.id]?.odinShellPaneId;
		return id ? panes[id] : undefined;
	};
	/** The session's named Shells that still exist, by name. */
	const namedShellsOf = (card: BoardCard): [string, Pane][] =>
		Object.entries(panes[card.pane.id]?.odinNamedShells ?? {}).flatMap(
			([name, id]) => (panes[id] ? [[name, panes[id]] as [string, Pane]] : []),
		);
	/**
	 * Open a shell where this session is working. The pane is remembered on the
	 * session, so closing the drawer and coming back reattaches to that shell
	 * (with its history) instead of leaving a new one behind every time.
	 */
	const claudeSessionIdOf = (card: BoardCard) =>
		card.pane.claudeSessionId ??
		usePaneMeta.getState().sessionIdByPane[card.pane.id];
	/** Where the work is - the PR's worktree - not where the session launched. */
	const workDirOf = async (card: BoardCard) => {
		const sessionId = claudeSessionIdOf(card);
		const repo = sessionId
			? await utils.repos.workingRepoName
					.fetch({ claudeSessionId: sessionId }, { staleTime: 60_000 })
					.catch(() => null)
			: null;
		return repo?.worktree ?? repo?.checkout ?? sessionCwd(card.pane);
	};
	const openComposerOnCurrentRepo = () => {
		setComposerRepo("");
		setIsComposerOpen(true);
		const sessionId = drawerCard && claudeSessionIdOf(drawerCard);
		if (!sessionId) return;
		void utils.repos.workingRepoName
			.fetch({ claudeSessionId: sessionId }, { staleTime: 60_000 })
			.then((repo) => setComposerRepo(repo?.owningClone ?? ""))
			.catch(() => {});
	};
	const openShell = async (card: BoardCard) => {
		// Only named Shells so far: show the first rather than opening an empty one.
		const named = namedShellsOf(card);
		if (!shellPaneOf(card) && named.length) {
			setShellName(named[0][0]);
			setIsDiffOpen(false);
			setIsAgentsOpen(false);
			closeHostScreen();
			setIsShellOpen(true);
			return;
		}
		setShellName(null);
		if (!shellPaneOf(card)) {
			const { paneId } = useTabsStore.getState().addTab(card.workspaceId, {
				initialCwd: await workDirOf(card),
			});
			// No odinTaskTitle: a shell you opened isn't a task, so it gets no card
			// of its own on the board - same rule the session list uses.
			useTabsStore.setState((state) => ({
				panes: {
					...state.panes,
					[card.pane.id]: {
						...state.panes[card.pane.id],
						odinShellPaneId: paneId,
					},
				},
			}));
		}
		setIsDiffOpen(false);
		setIsAgentsOpen(false);
		closeHostScreen();
		setIsShellOpen(true);
	};
	const openFolderInVsCode =
		electronTrpc.external.openFolderInVsCode.useMutation();
	const sendSessionToVsCode =
		electronTrpc.external.sendSessionToVsCode.useMutation();
	const copyText = electronTrpc.external.copyText.useMutation();
	/**
	 * The session moves to VS Code: its folder, and the same conversation in
	 * VS Code's Claude Code panel, or its resume command on the clipboard
	 * without that extension. Never two Claudes on one conversation: a turn
	 * still running stays here, and an idle one is closed here once VS Code has
	 * opened the folder (never before, so a failed open loses nothing), the way
	 * idle sessions are - Resume brings it back.
	 */
	const openInVsCode = async (card: BoardCard, dir?: string) => {
		const folder = dir ?? (await workDirOf(card));
		if (!folder) return toast.error("This session has no folder to open");
		const sessionId = claudeSessionIdOf(card);
		const working = isWorkingNow(card.pane.id);
		const moving = !!sessionId && !working;
		const closeHere = async () => {
			if (!agentPaneIds.has(card.pane.id)) return;
			const column = withMergeReady(
				boardColumn(
					card.pane.status ?? "idle",
					true,
					card.pane.odinParked ?? false,
				),
				card.pane.id,
			);
			useTabsStore.setState((state) => ({
				panes: {
					...state.panes,
					[card.pane.id]: {
						...state.panes[card.pane.id],
						odinClosedIn: column,
					},
				},
			}));
			await utils.client.terminal.kill
				.mutate({ paneId: card.pane.id, source: "board:openInVsCode" })
				.catch(() => {});
		};
		const result = await moveToVsCode({
			openFolder: () => openFolderInVsCode.mutateAsync({ path: folder }),
			move:
				moving && sessionId
					? {
							closeHere,
							sendSession: () =>
								sendSessionToVsCode.mutateAsync({ path: folder, sessionId }),
						}
					: undefined,
		});
		if (!result.opened) {
			return toast.error("Couldn't open VS Code", {
				description: `${result.error instanceof Error ? result.error.message : String(result.error)}. The session is still running here.`,
			});
		}
		const { inPanel } = result;
		if (working) {
			return toast.info("Opened the folder in VS Code", {
				description:
					"The session is still working here, so the conversation stays in Odin. Open it again once the turn ends to move it.",
			});
		}
		if (!sessionId || inPanel) {
			return toast.success("Opened in VS Code", {
				description: sessionId
					? "The conversation continues in VS Code's Claude panel. Resume here brings it back."
					: undefined,
			});
		}
		const cwd = sessionCwd(card.pane);
		await copyText.mutateAsync(
			`${cwd ? `cd '${cwd.replaceAll("'", "'\\''")}' && ` : ""}${claudeLaunch(taskName(card), `--resume ${sessionId}`, card.pane.id)}`,
		);
		toast.success("Opened in VS Code", {
			description:
				"Paste in VS Code's terminal (⌃`) to continue this conversation there.",
			duration: 30_000,
		});
	};
	const openHostInVsCode = electronTrpc.remoteHost.openInVsCode.useMutation();
	/** A host session's folder there, in VS Code over SSH. The conversation stays on the host. */
	const openOnHostInVsCode = async (card: BoardCard) => {
		const id = toast.loading(`Opening VS Code on ${card.pane.odinRemote}`);
		try {
			const { cwd } = await openHostInVsCode.mutateAsync({
				host: card.pane.odinRemote,
				sessionId: claudeSessionIdOf(card) ?? null,
			});
			toast.success("Opened in VS Code", {
				id,
				description: `${cwd} on ${card.pane.odinRemote}. Keep Odin open: VS Code reaches the host through it.`,
			});
		} catch (error) {
			toast.error("Couldn't open VS Code on the host", {
				id,
				description: error instanceof Error ? error.message : String(error),
			});
		}
	};
	// Dev only: hold Vite's reloads while a session is open (see coalesceFullReloadPlugin).
	const drawerOpen = !!drawerCard;
	// The footer's Chat View / Terminal View button. The ▣ View tab covers the
	// chat's own Terminal View, so while the app shows the footer goes back to
	// the view under it.
	const hostScreenOpen = isViewOpen;
	const viewSwitch = drawerViewSwitch({
		chat: chatView,
		peeking: !!drawerCard && terminalPaneId === drawerCard.pane.id,
		hostScreenOpen,
	});
	useEffect(() => {
		import.meta.hot?.send("odin:session-pane", drawerOpen);
		return () => import.meta.hot?.send("odin:session-pane", false);
	}, [drawerOpen]);
	/** The shell the drawer is currently showing, if any. */
	const drawerNamedShells = drawerCard ? namedShellsOf(drawerCard) : [];
	const drawerShell = drawerCard
		? (shellName &&
				drawerNamedShells.find(([name]) => name === shellName)?.[1]) ||
			shellPaneOf(drawerCard) ||
			drawerNamedShells[0]?.[1]
		: undefined;
	/**
	 * This session's shell is already running. A shell that exists but whose PTY
	 * died reads as no shell here - you'd be restarting it, not walking into one
	 * you left mid-command.
	 */
	const shellRunning = !!drawerShell && alivePaneIds.has(drawerShell.id);
	const renamePane = (paneId: string, title: string) => {
		const next = title.trim();
		setRenameDraft(null);
		if (!next) return; // blank = keep the old name
		useTabsStore.setState((state) => ({
			panes: {
				...state.panes,
				[paneId]: {
					...state.panes[paneId],
					odinTaskTitle: next,
					// You named it: auto-rename doesn't get to overrule that.
					odinAutoTitled: true,
				},
			},
		}));
	};
	// Type a tag in the menu: it joins the list and lands on this card.
	const addCustomTag = (paneId: string, raw: string) => {
		const tag = normalizeTag(raw);
		if (!tag) return;
		if (!BOARD_TAGS.includes(tag) && !customTags.includes(tag))
			saveCustomTags([...customTags, tag]);
		const current = boardTags(panes[paneId]?.odinTags, [...customTags, tag]);
		if (!current.includes(tag)) setPaneTags(paneId, [...current, tag]);
	};

	const toggleTag = (paneId: string, tag: string) => {
		// Off-list tags from the older, longer vocabulary are dropped here:
		// touch a card's tags and it comes back clean.
		const current = boardTags(panes[paneId]?.odinTags, customTags);
		setPaneTags(
			paneId,
			current.includes(tag)
				? current.filter((t) => t !== tag)
				: [...current, tag],
		);
	};

	// Search also reaches the repos a session worked in and the PRs it opened
	// ("odin" finds every card with a PR in danlinenberg/odin). Same queries,
	// same options as the card's PR and repo pills, so these are cache hits;
	// transcripts are only fetched while you're searching. Repos always are -
	// the Repos filter needs them.
	const sessionCandidates = Object.values(panes).flatMap((pane) => {
		const sessionId = pane.claudeSessionId ?? sessionIdByPane[pane.id];
		return pane.type === "terminal" && sessionId
			? [{ paneId: pane.id, sessionId }]
			: [];
	});
	const searchCandidates = search.trim() ? sessionCandidates : [];
	const transcriptQueries = electronTrpc.useQueries((t) =>
		searchCandidates.map(({ sessionId }) =>
			t.terminal.readClaudeTranscript(
				{ sessionId },
				{ retry: false, staleTime: 60_000 },
			),
		),
	);
	const repoQueries = electronTrpc.useQueries((t) =>
		sessionCandidates.map(({ sessionId }) =>
			t.repos.workingRepoName(
				{ claudeSessionId: sessionId },
				{ retry: false, staleTime: 60_000 },
			),
		),
	);
	// The repo the agent actually worked in - the launch dir is `~/dev` for
	// every feed session. Same source as the card's RepoPill.
	const workingRepoByPane: Record<string, string> = {};
	sessionCandidates.forEach(({ paneId }, i) => {
		const name = repoQueries[i]?.data?.name;
		if (name) workingRepoByPane[paneId] = name;
	});
	const workingRepoKey = JSON.stringify(workingRepoByPane);
	const workTextByPane: Record<string, string> = {};
	searchCandidates.forEach(({ paneId }, i) => {
		const messages = transcriptQueries[i]?.data?.messages;
		const repo = repoQueries[i]?.data;
		workTextByPane[paneId] = [
			repo?.name,
			repo?.checkout,
			...(messages ? pullRequests(messages) : []).map(
				(pr) => `${pr.url} #${pr.number}`,
			),
		]
			.filter(Boolean)
			.join(" ");
	});
	// A string, so the memo below re-runs when the text changes, not every render.
	const workTextKey = JSON.stringify(workTextByPane);

	// Last pass's cards by pane id. Any pane's update rebuilds every card, and a
	// fresh object per card re-rendered every memoized tile and row with it.
	const lastCardsRef = useRef(new Map<string, BoardCard>());
	const {
		cardsByStatus,
		columnOf,
		ownOf,
		completedCards,
		allTags,
		allPeople,
		allRepos,
		starredCount,
		viewedCount,
	} = useMemo(() => {
		const map = new Map<PaneStatus, BoardCard[]>();
		const lastCards = lastCardsRef.current;
		lastCardsRef.current = new Map();
		let starred = 0;
		let viewed = 0;
		const completed: BoardCard[] = [];
		// Every card's column before the filters: the phone's board shows it too.
		const columnOf: Record<string, PaneStatus> = {};
		// And the column its pane alone gives, which a task's row compares with
		// to know this answer is still about the session's current state.
		const ownOf: Record<string, PaneStatus> = {};
		// Counted over the sessions the board actually shows - counting every
		// pane made the pill promise cards that were killed or aren't tasks.
		const tagCounts = new Map<string, number>();
		const personCounts = new Map<string, number>();
		const repoCounts = new Map<string, number>();
		const workingRepo: Record<string, string> = JSON.parse(workingRepoKey);
		for (const column of COLUMNS) map.set(column.status, []);
		const needle = search.trim().toLowerCase();
		const workText: Record<string, string> = JSON.parse(workTextKey);
		for (const tab of tabs) {
			const workspace = workspaceById.get(tab.workspaceId);
			for (const pane of Object.values(panes)) {
				if (pane.tabId !== tab.id) continue;
				const status = pane.status ?? "idle";
				const card: BoardCard = {
					pane,
					status,
					tabId: tab.id,
					tabName: tab.userTitle ?? tab.name,
					workspaceId: tab.workspaceId,
					repoPath:
						projectById.get(workspace?.projectId ?? "")?.mainRepoPath ?? "",
				};
				if (pane.type !== "terminal") continue; // chat panes aren't board cards
				// Another profile's work - not this board's. Until the profile is
				// known, no card is: on a reload inside another profile, guessing
				// "default" would flash the work board for a frame.
				if (
					isProfileLoading ||
					profileOf(pane.odinProfile) !== activeProfileId
				) {
					continue;
				}
				// Board = agent sessions this app launched. useLaunchTaskSession
				// stamps odinTaskTitle on the pane (older ones only made the
				// localStorage mirror); a terminal you opened yourself has neither
				// and isn't a task.
				if (!pane.odinTaskTitle && !titleByPane[pane.id]) continue;
				// Wait for the first daemon poll so live sessions don't flash dead.
				// "Alive" means the agent, not the PTY: a session you Ctrl+C'd out of
				// leaves a live shell behind, and a shell can't be working on it or
				// waiting on you any more than a dead pane can.
				const alive = agentPaneIds.has(pane.id);
				const dead = daemonSessions !== undefined && !alive;
				// Legacy: panes the removed Kill button marked completed. They stay
				// off the board (Task History is where you resume them) until the
				// persisted state ages out. Nothing sets `completed` any more.
				if (dead && pane.completed) {
					completed.push(card);
					continue;
				}
				const column = withWaiting(
					withMergeReady(
						boardColumn(
							status,
							// `undefined` = the poll hasn't answered yet, which is not "dead".
							daemonSessions === undefined ? undefined : alive,
							pane.odinParked ?? false,
							loopingPaneIds.has(pane.id),
							pane.odinClosedIn,
						),
						pane.id,
					),
					status,
					watchByPane.get(pane.id) ?? "none",
					promptingByPane.get(pane.id),
				);
				columnOf[pane.id] = column;
				ownOf[pane.id] = ownColumn(
					pane,
					daemonSessions === undefined ? undefined : alivePaneIds.has(pane.id),
				);
				for (const tag of boardTags(pane.odinTags, customTags))
					tagCounts.set(tag, (tagCounts.get(tag) ?? 0) + 1);
				if (pane.odinStarred) starred++;
				if (viewedAt[pane.id]) viewed++;
				const person = pane.odinContact ?? contactByPane[pane.id] ?? null;
				if (person)
					personCounts.set(person, (personCounts.get(person) ?? 0) + 1);
				const repo = workingRepo[pane.id] ?? repoName(card);
				repoCounts.set(repo, (repoCounts.get(repo) ?? 0) + 1);
				if (
					(boardFilter === "starred" && !pane.odinStarred) ||
					(boardFilter === "viewed" && !viewedAt[pane.id]) ||
					(boardFilter.startsWith("person:") &&
						person !== boardFilter.slice(7)) ||
					(boardFilter.startsWith("repo:") && repo !== boardFilter.slice(5)) ||
					(boardFilter.startsWith("group:") &&
						pane.odinGroup?.name !== boardFilter.slice(6)) ||
					(boardFilter.startsWith("tag:") &&
						!boardTags(pane.odinTags, customTags).includes(
							boardFilter.slice(4),
						)) ||
					(needle &&
						![
							pane.odinTaskTitle ?? titleByPane[pane.id],
							pane.userTitle,
							pane.name,
							card.tabName,
							pane.odinBrief ?? briefByPane[pane.id],
							person,
							card.repoPath,
							workText[pane.id],
							...boardTags(pane.odinTags, customTags),
						].some((text) => text?.toLowerCase().includes(needle)))
				)
					continue;
				// Every session stays on the board in its column until it's Done'd -
				// nothing is silently dropped.
				const shown = { ...card, status: column };
				const last = lastCards.get(pane.id);
				const kept = last && sameCard(last, shown) ? last : shown;
				lastCardsRef.current.set(pane.id, kept);
				map.get(column)?.push(kept);
			}
		}
		return {
			cardsByStatus: map,
			columnOf,
			ownOf,
			completedCards: completed,
			starredCount: starred,
			viewedCount: viewed,
			allTags: [...tagCounts.entries()].sort((a, b) =>
				a[0].localeCompare(b[0]),
			),
			allPeople: [...personCounts.entries()].sort((a, b) =>
				a[0].localeCompare(b[0]),
			),
			allRepos: [...repoCounts.entries()].sort((a, b) =>
				a[0].localeCompare(b[0]),
			),
		};
	}, [
		tabs,
		panes,
		workspaceById,
		projectById,
		alivePaneIds,
		agentPaneIds,
		loopingPaneIds,
		withMergeReady,
		watchByPane,
		promptingByPane,
		daemonSessions,
		boardFilter,
		viewedAt,
		search,
		workTextKey,
		workingRepoKey,
		contactByPane,
		titleByPane,
		briefByPane,
		activeProfileId,
		isProfileLoading,
		customTags,
	]);
	// What the columns show: each group kept together under its most urgent
	// member's status, leader first; its Idle members stay in Idle, as in the
	// drawer's session list. Only the view: everything that acts on a
	// column (Idle close, compaction, the sweeps) reads cardsByStatus.
	const shownByStatus = useMemo(() => {
		const all = COLUMNS.flatMap(
			(column) => cardsByStatus.get(column.status) ?? [],
		);
		if (!all.some((card) => card.pane.odinGroup)) return cardsByStatus;
		const map = new Map<PaneStatus, BoardCard[]>(
			COLUMNS.map((column) => [column.status, []]),
		);
		for (const card of keepGroupsTogether(all, groupPlace, "idle"))
			map.get(card.place)?.push(card);
		return map;
	}, [cardsByStatus]);
	// The phone's board and a task's row file each card where this board does.
	useEffect(() => {
		useCardFlags.setState({ column: columnOf, own: ownOf });
	}, [columnOf, ownOf]);
	// A card is armed for compaction by being seen in any column but Idle, and
	// fires once it turns up in Idle - so a session already parked when the
	// board loads is left alone, and one that comes back to Idle after its own
	// compaction is let go by onIdleArrival (its compaction mark is set). An
	// arrival held for an open drawer stays armed and fires when the drawer
	// closes, which is why drawerPaneId is a dependency.
	const armedForCompactRef = useRef(new Set<string>());
	const compactOnIdle = useIdleCompact((s) => s.enabled);
	const compactIdleSessionRef = useRef(compactIdleSession);
	compactIdleSessionRef.current = compactIdleSession;
	useEffect(() => {
		const armed = armedForCompactRef.current;
		for (const [column, cards] of cardsByStatus) {
			for (const card of cards) {
				const paneId = card.pane.id;
				if (column !== "idle") {
					armed.add(paneId);
					continue;
				}
				if (!armed.has(paneId) || compactingRef.current.has(paneId)) continue;
				const arrival = onIdleArrival(card.pane, {
					enabled: compactOnIdle,
					isAgent: agentPaneIds.has(paneId),
					alive: alivePaneIds.has(paneId),
					// A "Ping me when..." watch wakes itself up too, and a summary
					// can drop what it watches for.
					looping: loopingPaneIds.has(paneId) || watchingFor(watches, paneId),
					open: paneId === drawerPaneId,
				});
				if (arrival === "hold") continue;
				armed.delete(paneId);
				if (arrival !== "compact") continue;
				compactingRef.current.add(paneId);
				compactIdleSessionRef
					.current(paneId)
					.catch((error) =>
						console.warn(`[board] compacting ${paneId} failed:`, error),
					)
					.finally(() => compactingRef.current.delete(paneId));
			}
		}
	}, [
		cardsByStatus,
		compactOnIdle,
		drawerPaneId,
		agentPaneIds,
		alivePaneIds,
		loopingPaneIds,
		watches,
	]);
	// The drawer's session list: what's in flight. Idle is out - those are put
	// down, not in progress. Starred first, then the picked sort; a turn ending
	// or a question stamps odinStatusAt.
	const [switchSort, setSwitchSort] = useState<SwitchSort>(() => {
		try {
			const saved = localStorage.getItem("odin:drawer-sessions-sort");
			return saved && saved in SWITCH_SORTS ? (saved as SwitchSort) : "updated";
		} catch {
			return "updated";
		}
	});
	// Recently viewed sorts on the views as they stood when the drawer opened.
	// Opening a session stamps it, and sorting on the live stamps had the row
	// you just clicked jump to the top under your cursor. The order catches up
	// when the drawer closes, or when you pick the sort again.
	const [sortViewedAt, setSortViewedAt] = useState(viewedAt);
	useEffect(() => {
		if (!drawerPaneId) setSortViewedAt(viewedAt);
	}, [drawerPaneId, viewedAt]);
	const pickSwitchSort = (sort: SwitchSort) => {
		setSwitchSort(sort);
		setSortViewedAt(viewedAt);
		try {
			localStorage.setItem("odin:drawer-sessions-sort", sort);
		} catch {}
	};
	// Grouped by status, Needs you comes first, then Final Review, then Working.
	const [isSwitchGrouped, setIsSwitchGrouped] = useState(() => {
		try {
			return localStorage.getItem("odin:drawer-sessions-group") !== "0";
		} catch {
			return true;
		}
	});
	const toggleSwitchGrouped = () => {
		const next = !isSwitchGrouped;
		setIsSwitchGrouped(next);
		try {
			localStorage.setItem("odin:drawer-sessions-group", next ? "1" : "0");
		} catch {}
	};
	// The time sorts read when a session entered its state, not its newest
	// hook: hooks fire on every tool call, and sorting on them had the Working
	// rows trade places every few seconds. A row moves when its state changes.
	const sortedSwitchCards = (["permission", "review", "working"] as const)
		.flatMap((status) => cardsByStatus.get(status) ?? [])
		.toSorted(
			sessionOrder(
				switchSort,
				isSwitchGrouped,
				cardTitle,
				(card) => sortViewedAt[card.pane.id] ?? 0,
			),
		);
	// Ungrouped, a group in flight brings its Idle members along, so it stays
	// together. Grouped by status, Idle members stay in the folded Idle list.
	const inFlightGroups = new Set(
		isSwitchGrouped
			? []
			: sortedSwitchCards.flatMap((card) => card.pane.odinGroup?.name ?? []),
	);
	const isWithGroup = (card: BoardCard) =>
		inFlightGroups.has(card.pane.odinGroup?.name ?? "");
	// Grouped by status, each row sits under its own status (a "Final Review"
	// row under Needs you read as a contradiction), its group's rows together
	// within that status, leader first. Ungrouped, each group stays together.
	const switchCards = isSwitchGrouped
		? (["permission", "review", "working"] as const).flatMap((status) =>
				keepGroupsTogether(
					sortedSwitchCards.filter((card) => card.status === status),
					groupPlace,
				),
			)
		: keepGroupsTogether(
				[
					...sortedSwitchCards,
					...(cardsByStatus.get("idle") ?? []).filter(isWithGroup),
				],
				groupPlace,
			);
	// Idle sits under the list, folded until opened; remembered per machine.
	// Not in switchCards: the next/prev keys reach it only while it's open.
	const idleSwitchCards = (cardsByStatus.get("idle") ?? [])
		.filter((card) => !isWithGroup(card))
		.toSorted((a, b) => statusAt(b) - statusAt(a));
	const [isIdleSwitchOpen, setIsIdleSwitchOpen] = useState(() => {
		try {
			return localStorage.getItem("odin:drawer-sessions-idle") === "1";
		} catch {
			return false;
		}
	});
	const toggleIdleSwitch = () => {
		const next = !isIdleSwitchOpen;
		setIsIdleSwitchOpen(next);
		try {
			localStorage.setItem("odin:drawer-sessions-idle", next ? "1" : "0");
		} catch {}
	};
	// Minimized to a rail of status dots; remembered per machine.
	const [isSwitchListMin, setIsSwitchListMin] = useState(() => {
		try {
			return localStorage.getItem("odin:drawer-sessions-min") === "1";
		} catch {
			return false;
		}
	});
	const toggleSwitchList = () => {
		const next = !isSwitchListMin;
		setIsSwitchListMin(next);
		try {
			localStorage.setItem("odin:drawer-sessions-min", next ? "1" : "0");
		} catch {}
	};
	// A click on a group's heading folds its rows to that line; remembered per
	// machine. Only groups still on the board are kept, so the list stays small.
	const [foldedGroups, setFoldedGroups] = useState<string[]>(() => {
		try {
			const saved = JSON.parse(
				localStorage.getItem("odin:drawer-sessions-folded-groups") ?? "[]",
			);
			return Array.isArray(saved) ? saved : [];
		} catch {
			return [];
		}
	});
	const toggleGroupFold = (name: string) => {
		const live = new Set(
			Object.values(panes).flatMap((pane) => pane.odinGroup?.name ?? []),
		);
		const next = foldedGroups.includes(name)
			? foldedGroups.filter((n) => n !== name)
			: [...foldedGroups, name];
		const kept = next.filter((n) => live.has(n));
		setFoldedGroups(kept);
		try {
			localStorage.setItem(
				"odin:drawer-sessions-folded-groups",
				JSON.stringify(kept),
			);
		} catch {}
	};
	// The open session's row stays in sight inside a folded group.
	const isFoldedAway = (card: BoardCard) =>
		!isSwitchListMin &&
		card.pane.id !== drawerCard?.pane.id &&
		foldedGroups.includes(card.pane.odinGroup?.name ?? "");
	// By status, one card of rows each, as Simple mode's task list; ungrouped,
	// one card for them all.
	const switchSections = isSwitchGrouped
		? (["permission", "review", "working"] as const)
				.map((status) => ({
					status,
					cards: switchCards.filter((card) => card.status === status),
				}))
				.filter((section) => section.cards.length > 0)
		: [{ status: null, cards: switchCards }];
	// The rows as shown, top to bottom: ⌘⌥↑/↓ walk them, and a shift-click
	// ticks a run of them.
	const switchRows = (
		isIdleSwitchOpen ? [...switchCards, ...idleSwitchCards] : switchCards
	).filter((card) => !isFoldedAway(card));
	const switchRowIds = switchRows.map((card) => card.pane.id);
	const pickedRowIds = visibleSelection(pickedIds, switchRowIds);
	pickedCountRef.current = pickedRowIds.length;
	const pickedCards = switchRows.filter((card) => pickedIds.has(card.pane.id));
	const tickRow = (paneId: string, shift: boolean) => {
		setPickedIds(
			nextSelection(pickedIds, switchRowIds, paneId, shift, pickAnchor),
		);
		setPickAnchor(paneId);
	};
	const clearPicked = () => {
		setPickedIds(new Set());
		setSelecting(false);
	};
	// ⌘-click ticks a row outside select mode too, so a tick shows the boxes.
	const showTicks = selecting || pickedRowIds.length > 0;
	// Drag the list's right edge to widen it; remembered per machine. It never
	// takes more than half the panel: a saved width a narrow panel can't fit
	// shows clamped and comes back when the panel widens.
	const [savedSwitchListWidth, setSwitchListWidth] = useState(() =>
		loadSessionListWidth(localStorage),
	);
	const [switchPanelWidth, setSwitchPanelWidth] = useState(
		Number.POSITIVE_INFINITY,
	);
	const switchPanelObserver = useRef<ResizeObserver | null>(null);
	const measureSwitchPanel = useCallback((panel: HTMLDivElement | null) => {
		switchPanelObserver.current?.disconnect();
		switchPanelObserver.current = null;
		if (!panel) return;
		const observer = new ResizeObserver(([entry]) => {
			if (entry) setSwitchPanelWidth(entry.contentRect.width);
		});
		observer.observe(panel);
		switchPanelObserver.current = observer;
	}, []);
	const switchListWidth = clampSessionListWidth(
		savedSwitchListWidth,
		switchPanelWidth,
	);
	const switchControls = sessionListControls(switchListWidth);
	const startSwitchListResize = (event: React.PointerEvent<HTMLDivElement>) => {
		event.preventDefault();
		const startX = event.clientX;
		const startWidth = switchListWidth;
		const panelWidth = switchPanelWidth;
		let width = startWidth;
		const onMove = (move: PointerEvent) => {
			width = clampSessionListWidth(
				startWidth + move.clientX - startX,
				panelWidth,
			);
			setSwitchListWidth(width);
		};
		const onUp = () => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			saveSessionListWidth(localStorage, width);
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
	};
	const resetSwitchListWidth = () => {
		setSwitchListWidth(DEFAULT_SESSION_LIST_W);
		saveSessionListWidth(localStorage, DEFAULT_SESSION_LIST_W);
	};
	// Two cards on this board working the same ask: each names the other.
	const duplicateOf = useMemo(() => {
		const cards = [...cardsByStatus.values()].flat();
		const byId = new Map(cards.map((card) => [card.pane.id, card]));
		const pairs = duplicateSessions(cards.map((card) => card.pane));
		return new Map(
			[...pairs].flatMap(([id, other]) => {
				const card = byId.get(other);
				return card ? [[id, card] as const] : [];
			}),
		);
	}, [cardsByStatus]);
	// Today's almost-done call per card, from what the board already read: the
	// sweep, PR states, duplicates and the transcript's ACTION ITEMS.
	const swept = useReview((review) => review.swept);
	// The signals that say a card is a duplicate or can be dropped, before any
	// transcript is read.
	const dropSignals = (card: BoardCard) => {
		const id = card.pane.id;
		const other = duplicateOf.get(id);
		return {
			sweptDrop: dropRowFor(swept, card.pane)?.evidence,
			selfDropped: selfDrops.find((drop) => drop.paneId === id)?.why,
			prMerged: reviewMergedPaneIds.has(id),
			prsClosed: droppedPaneIds.has(id),
			duplicateOf: other && cardTitle(other),
		};
	};
	const catchUpSuggestionOf = (card: BoardCard) => {
		const id = card.pane.id;
		const at = mergeCandidates.findIndex((c) => c.paneId === id);
		return catchUpSuggestion({
			...dropSignals(card),
			messages: at < 0 ? undefined : mergeTranscripts[at]?.data?.messages,
			urgency: urgencyByPane.get(id),
		});
	};
	// The brief's banner: a duplicate or drop call, never one read off the
	// transcript - the brief shows those action items itself.
	const briefDropOf = (card: BoardCard): BriefDrop | null => {
		const call = catchUpSuggestion(dropSignals(card));
		if (call.kind === "yours") return null;
		const other = duplicateOf.get(card.pane.id);
		return {
			...call,
			open: other
				? () => usePendingFocus.getState().focus(other.pane.id)
				: undefined,
			merge:
				other && call.kind === "duplicate"
					? () => cardActions.mergeCards([card, other])
					: undefined,
		};
	};

	// Write the session briefs in the background, so opening a card shows one
	// straight away rather than starting a 15s model call while you wait. The
	// main process queues them one at a time and skips anything still cached, so
	// re-firing this is cheap.
	// Each brief's STATUS line by session id. Comes back with every warm, so
	// no call of its own.
	const [briefStatus, setBriefStatus] = useState<Record<string, string>>({});
	const { data: autoRename } =
		electronTrpc.settings.getOdinAutoRenameSessions.useQuery();
	useReadableSlackTitles();
	// Each id carries whether its card stopped working, so a session finishing
	// re-fires the warm at once and its final brief is ready before you open
	// it - not on the next tick, and not throttled as if still busy.
	const briefSessionIds = useMemo(
		() =>
			[...cardsByStatus]
				.flatMap(([status, cards]) =>
					cards.map((card) => {
						const id =
							card.pane.claudeSessionId ??
							usePaneMeta.getState().sessionIdByPane[card.pane.id];
						return id && (status === "working" ? id : `${id}:settled`);
					}),
				)
				.filter((id): id is string => !!id)
				.sort()
				.join(","),
		[cardsByStatus],
	);
	useEffect(() => {
		if (!briefSessionIds) return;
		const entries = briefSessionIds.split(",");
		const sessionIds = entries.map((entry) => entry.split(":")[0]);
		const settled = entries
			.filter((entry) => entry.endsWith(":settled"))
			.map((entry) => entry.split(":")[0]);
		// The plain client, not useMutation: its pending/success flips and the
		// fresh objects below re-rendered the whole board every minute.
		const warm = () =>
			void electronTrpcClient.terminal.warmClaudeSessionBriefs
				.mutate({ sessionIds, settled })
				.then((r) => {
					applyAutoTags(r.tags);
					// Missing until main restarts onto the procedure that returns it.
					setBriefStatus((prev) => sameJson(prev, r.statuses ?? {}));
					setBriefUrgency((prev) => sameJson(prev, r.urgencies ?? {}));
					if (autoRename) applyAutoTitles(r.titles);
				})
				.catch(() => {});
		warm();
		// Live sessions keep working; re-warm so a brief you open later is recent.
		// Every minute, not five: a new card's title only comes back on the call
		// after its brief is written, and a cache hit costs main one stat.
		const timer = setInterval(warm, 60_000);
		return () => clearInterval(timer);
	}, [briefSessionIds, autoRename]);

	/** The crow's conversation is no card, but it still opens in the drawer. */
	const crowCard = (paneId: string): BoardCard | undefined => {
		const pane = panes[paneId];
		const tab = tabs.find((t) => t.id === pane?.tabId);
		if (!pane?.odinTags?.includes(CROW_TAG) || !tab) return undefined;
		const projectId = workspaceById.get(tab.workspaceId)?.projectId ?? "";
		return {
			pane,
			status: pane.status ?? "idle",
			tabId: tab.id,
			tabName: tab.userTitle ?? tab.name,
			workspaceId: tab.workspaceId,
			repoPath: projectById.get(projectId)?.mainRepoPath ?? "",
		};
	};

	// A session just launched from the Tasks view → open its drawer here.
	const pendingPaneId = usePendingFocus((s) => s.paneId);
	const pendingAt = usePendingFocus((s) => s.at);
	const clearPendingFocus = usePendingFocus((s) => s.clear);
	// biome-ignore lint/correctness/useExhaustiveDependencies: openDrawer and crowCard are new each render; the pending pane and the cards are the trigger
	useEffect(() => {
		if (!pendingPaneId) return;
		if (Date.now() - pendingAt > PENDING_FOCUS_TTL_MS) {
			clearPendingFocus();
			return;
		}
		const card =
			[...cardsByStatus.values()]
				.flat()
				.concat(completedCards)
				.find((c) => c.pane.id === pendingPaneId) ?? crowCard(pendingPaneId);
		if (card) {
			openDrawer(card);
			clearPendingFocus();
		} else if (panes[pendingPaneId] && (boardFilter || search)) {
			// The board's filter or search hides it: asked for by name, so lift
			// them and let this run again on the unfiltered cards.
			setBoardFilter("");
			setSearch("");
		}
	}, [
		pendingPaneId,
		cardsByStatus,
		completedCards,
		clearPendingFocus,
		boardFilter,
		search,
	]);

	/**
	 * Open a session's drawer. For a LIVE pane, purge the pane's cached xterm
	 * and cold-restore marker FIRST (before the Terminal mounts): a session
	 * that was killed+resumed or cold-restored leaves stale module state
	 * (read-only "restored" mode / exited-session gate) that makes the fresh
	 * mount silently drop every keystroke. A clean mount does a clean live
	 * attach - typeable.
	 *
	 * Never purge the pane the drawer is already showing: its Terminal stays
	 * mounted (same paneId, nothing re-runs), so disposing its xterm pulls the
	 * canvas out from under it and the drawer goes blank until reopened.
	 */
	const cardOfPane = (paneId: string) =>
		[...cardsByStatus.values()].flat().find((card) => card.pane.id === paneId);
	const openDrawer = (card: BoardCard) => {
		if (
			card.pane.type === "terminal" &&
			alivePaneIds.has(card.pane.id) &&
			drawerCard?.pane.id !== card.pane.id
		) {
			coldRestoreState.delete(card.pane.id);
			terminalCache.dispose(card.pane.id);
		}
		// Keep drawerFraction: reopening after Minimize lands where you left it.
		setRenameDraft(null); // don't reopen into a half-typed rename
		setIsShellOpen(false); // the shell belongs to the session you came from
		setDrawerCard(card);
	};
	// The drawer's pane right now, for async work that opens a drawer when it
	// ends: a slow Restart opens its session only if you are still where you
	// were when it began, not after you moved on to another session.
	const shownPaneRef = useRef<string | null>(null);
	shownPaneRef.current = drawerCard?.pane.id ?? null;
	// Sessions asking Odin to change screen or profile check this first.
	useEffect(() => {
		usePendingFocus.getState().setShown(drawerCard?.pane.id ?? null);
		return () => usePendingFocus.getState().setShown(null);
	}, [drawerCard?.pane.id]);

	// A reload (⌘R, a renderer full reload) lands you back in the session you
	// had open, not on the board. sessionStorage: this window only, and gone
	// with it - nothing to bound or clean up.
	const restoredDrawerRef = useRef(false);
	useEffect(() => {
		if (!restoredDrawerRef.current) return;
		try {
			if (drawerCard)
				sessionStorage.setItem(OPEN_DRAWER_KEY, drawerCard.pane.id);
			else sessionStorage.removeItem(OPEN_DRAWER_KEY);
		} catch {
			// storage blocked - a reload just lands on the board
		}
	}, [drawerCard]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs once, when the board first has cards
	useEffect(() => {
		if (restoredDrawerRef.current) return;
		const cards = [...cardsByStatus.values()].flat();
		if (cards.length === 0) return;
		restoredDrawerRef.current = true;
		// Open on board (or a launch) sent you here for a session: that one
		// opens, not the one you had open last. Its effect above runs first in
		// the same commit and would otherwise lose to this one.
		if (pendingPaneId) return;
		let paneId: string | null = null;
		try {
			paneId = sessionStorage.getItem(OPEN_DRAWER_KEY);
		} catch {
			return;
		}
		const card = paneId
			? cards.find((candidate) => candidate.pane.id === paneId)
			: undefined;
		if (card) openDrawer(card);
	}, [cardsByStatus]);

	// Focus the terminal when a live session's drawer opens, so typing /
	// paste (ctrl+v) / menu keys go straight to Claude Code.
	useEffect(() => {
		if (!drawerCard || drawerCard.pane.type !== "terminal") return;
		if (!alivePaneIds.has(drawerCard.pane.id)) return;
		const focus = () => {
			// alivePaneIds churns on a 5s poll, so this re-runs the whole time the
			// drawer is open, not just when it opens - it can only take the
			// keyboard when nothing else has it.
			if (!canClaimKeyboard()) return;
			// Parked terminals are inert, so the first match can be one that
			// silently refuses focus.
			document
				.querySelector<HTMLTextAreaElement>(
					".xterm-helper-textarea:not(#terminal-parking *)",
				)
				?.focus();
		};
		// A Resume respawns the PTY and remounts the xterm, which can land well
		// after 300ms - one shot left Superwhisper pasting into nothing.
		const timers = [300, 1200, 3500].map((ms) => setTimeout(focus, ms));
		return () => {
			for (const timer of timers) clearTimeout(timer);
		};
	}, [drawerCard, alivePaneIds]);

	/**
	 * Type "Continue" (or `text`) at a live agent's prompt. Text and Enter go in separate
	 * writes: claude's TUI reads a chunk ending in a newline as a paste and
	 * inserts it instead of submitting.
	 */
	const sendContinue = async (paneId: string, text = "Continue") => {
		await terminalWrite.mutateAsync({ paneId, data: text });
		await new Promise((resolve) => setTimeout(resolve, 50));
		await terminalWrite.mutateAsync({ paneId, data: "\r" });
	};

	/**
	 * Remote Control for one session (Settings → Remote → Selected sessions).
	 * A live agent gets `/remote-control [Odin] <task>` typed at its prompt; a
	 * closed one picks it up on its next Resume.
	 */
	const toggleRemote = (card: BoardCard) => {
		const paneId = card.pane.id;
		const wasOn = remoteControlOn(paneId);
		useClaudeCommand.getState().toggleRemotePane(paneId);
		const live = agentPaneIds.has(paneId);
		if (wasOn)
			return toast.info("Remote Control off from its next Resume", {
				description: live
					? "To disconnect now, type /remote-control in the session."
					: undefined,
			});
		if (!live) return toast.success("Remote Control on from its next Resume");
		const name = remoteControlName(taskName(card));
		void sendContinue(paneId, `/remote-control ${name}`);
		toast.success(`Remote Control on - "${name}"`);
	};

	/**
	 * Pick a session back up. On a live PTY that's literally writing "Continue"
	 * into the open prompt - nothing to reopen.
	 *
	 * On a dead one: reopen the conversation (`claude --resume <id>`) in its worktree,
	 * with no opening prompt - the agent comes back idle, not working. Always
	 * respawns the pane running the command as its process - typing into a
	 * cold-restored shell races its startup (p10k/omz) and gets SIGINT'd, so
	 * we kill any existing session first, then createOrAttach with the command
	 * (no shell-typing race, works whether the prior claude is alive or dead).
	 */
	/**
	 * What a Resume has to wait for - the same gate a launch waits on, since a
	 * resumed agent takes a slot on the Mac like a new one. The card itself is
	 * left out: a session that died mid-turn still reads "working" and would
	 * otherwise hold its own checkout. A failed read lets it through. Huginn
	 * never waits: he's how you free the Mac, not a session that loads it.
	 * A session on the remote host waits on the host's gate instead.
	 */
	const resumeBlocker = async (pane: Pane, cwd: string | undefined) => {
		if (pane.odinTags?.includes(CROW_TAG)) return null;
		if (pane.odinRemote)
			return currentHostBlocker(utils.client, pane.odinRemote);
		try {
			return await currentLaunchBlocker(
				utils.client,
				pane.odinCwd ??
					claimedCheckout(undefined, cwd ?? "", workConfig?.odinRepoPath),
				workConfig?.odinRepoPath,
				pane.id,
			);
		} catch {
			return null;
		}
	};

	/**
	 * Park a Resume in Queued; useTaskQueue runs `command` when the gate clears.
	 * The drawer stays put: it shows the wait and its ▶ Start now.
	 */
	const queueResume = (
		pane: Pane,
		command: string,
		reason: string,
		remote?: NonNullable<Pane["odinQueued"]>["remote"],
		parked = false,
		prompt?: string,
	) => {
		useTabsStore.setState((state) => ({
			panes: {
				...state.panes,
				[pane.id]: {
					...state.panes[pane.id],
					status: "idle",
					odinParked: parked,
					interrupted: false,
					completed: false,
					odinQueued: {
						command,
						reason,
						...(prompt ? { prompt } : {}),
						...(remote ? { remote } : {}),
					},
				},
			},
		}));
	};

	/** Ctrl+C the turn. Shared by the drawer's Interrupt and the chat's stop. */
	const interruptPane = async (paneId: string) => {
		const sent = await interruptClaude(
			utils.client.terminal.write.mutate,
			utils.client.terminal.readScreen.query,
			paneId,
		);
		// Claude fires no Stop hook on an interrupt, so the card would read
		// Working until the scan - and a second click would land Ctrl+C at the
		// idle prompt and start quitting it. Same as Park. Not sent: Claude was
		// already at its prompt, so the turn had ended.
		useTabsStore.setState((state) => ({
			panes: {
				...state.panes,
				[paneId]: { ...state.panes[paneId], status: sent ? "idle" : "review" },
			},
		}));
	};

	// Esc on the session screen stops a running turn the same way. The set
	// keeps a second Esc from closing the drawer before the stop lands.
	drawerEscRef.current.working = isWorkingNow;
	drawerEscRef.current.interrupt = (paneId: string) => {
		const pending = drawerEscRef.current.interrupting;
		pending.add(paneId);
		void interruptPane(paneId).finally(() => pending.delete(paneId));
	};

	// Each host's tmux sessions, asked once the dead remote cards in `asked`
	// had died, so a list never vouches for a card that died after it. Asked
	// again when a new one dies, at most once a minute. Null: no answer.
	const liveTmuxRef = useRef(
		new Map<
			string,
			{ names: string[] | null; at: number; asked: Set<string> }
		>(),
	);
	/**
	 * `prompt` replaces the opening "Continue" (or the idle prompt): a "Do it"
	 * on an ended session reopens it already working on that item. `restart`
	 * respawns a live session too, so Claude picks up a new login or API key.
	 * `auto` is the board's own Resume (a session that died working, a remote
	 * reconnect): no drawer, and a conversation that is gone stays as it is.
	 * Any Resume someone pressed starts a gone conversation over from its
	 * brief. "bulk" is a Resume over ticked rows and "phone" a reply from the
	 * phone (the reply goes under the brief): both leave you where you are.
	 */
	/**
	 * Panes Run here just moved from the remote host: their resume runs here,
	 * whatever the transcript lookup says. A copy of the host's mirror read in
	 * its place sent the moved session back to the host, where its shell sat in
	 * the old worktree while its note said it ran on this computer.
	 */
	const movedHomeRef = useRef(new Set<string>());
	const resumeCard = async (
		card: BoardCard,
		auto: boolean | "bulk" | "phone" = false,
		prompt?: string,
		restart = false,
		shown: string | null | false = shownPaneRef.current,
	) => {
		// false: never open it - a move the board made by itself must not take
		// you away from the session you are on.
		const openIfStillShown = () => {
			if (shown !== false && shownPaneRef.current === shown) openDrawer(card);
		};
		if (
			resumingPaneIds.includes(card.pane.id) ||
			startingPaneIds.includes(card.pane.id)
		)
			return;
		// A bulk Resume leaves a queued card in line: starting it now is the
		// "Start now" that skips the gate.
		if (auto && auto !== "phone" && card.pane.odinQueued) return;
		// A Restart with something to say takes the place of a Resume in line. The
		// live pane: the drawer's card can be a copy from before it was queued.
		const waiting = useTabsStore.getState().panes[card.pane.id]?.odinQueued;
		if (restart && prompt && waiting && isQueuedResume(waiting))
			prompt = openingWithQueued(waiting, prompt);
		// Never started: there's no conversation to resume, only the launch that
		// was held back. Run it now - that's what "Start now" meant on the toast
		// this queue replaced.
		else if (card.pane.odinQueued) {
			setResumingPaneIds((ids) => [...ids, card.pane.id]);
			try {
				// Held for the host's room: starting it there anyway is what takes
				// every host session down, so the way past the wait is this Mac.
				if (card.pane.odinQueued.remote) {
					if (!(await moveQueuedToMac(utils.client, card.pane)))
						throw new Error("This one can only start on the remote host");
				} else await startQueuedPane(utils.client, card.pane);
				if (!auto) openIfStillShown();
				void utils.terminal.listDaemonSessions.invalidate();
			} catch (error) {
				toast.error(error instanceof Error ? error.message : String(error));
			} finally {
				setResumingPaneIds((ids) => ids.filter((id) => id !== card.pane.id));
			}
			return;
		}
		// Resume kills the PTY first, so on a session that's mid-turn it's an
		// interrupt wearing a Resume label - it throws away the running turn.
		// Live pane + live status (not the drawer's stale snapshot card).
		if (!restart && isWorkingNow(card.pane.id)) {
			toast.error("Session is still working - nothing to resume");
			return;
		}
		// Live PTY: the button says Continue, so it just says Continue - the
		// conversation is already open, killing it to reopen it would only cost
		// the scrollback. Unless the terminal on screen right now is a bare shell:
		// you just Ctrl+C'd out of Claude, the scan hasn't caught up, and
		// "Continue" typed at zsh is a command-not-found, not a resume.
		const screen = visibleScreen(card.pane.id);
		const shellOnScreen = screen.trim() !== "" && !agentOnScreen(screen);
		const opening = prompt
			? `'${prompt.replaceAll("'", "'\\''")}'`
			: "Continue";
		if (!restart && agentPaneIds.has(card.pane.id) && !shellOnScreen) {
			if (!auto) openIfStillShown();
			// On the host its Claude is already running: Continue costs the host
			// nothing new, and a queued local `claude --resume` would run here.
			const blocker = card.pane.odinRemote
				? null
				: await resumeBlocker(card.pane, sessionCwd(card.pane));
			if (blocker) {
				const id =
					card.pane.claudeSessionId ??
					usePaneMeta.getState().sessionIdByPane[card.pane.id];
				const cwd = sessionCwd(card.pane) ?? card.repoPath;
				if (!id || !cwd) {
					toast.error(`Not now: ${blocker}`);
					return;
				}
				queueResume(
					card.pane,
					`cd '${cwd}' && ${claudeLaunch(
						taskName(card),
						`--resume ${id} ${opening}`,
						card.pane.id,
					)}`,
					blocker,
					undefined,
					false,
					prompt,
				);
				return;
			}
			try {
				// A host pane shows its tmux bar while the run script still sets
				// up: typed now, the text lands there (a git question), not in
				// Claude. Wait for Claude's own screen (when the pane's screen can
				// be read at all: the run script keeps git off the terminal too).
				if (
					card.pane.odinRemote &&
					screen !== "" &&
					!(await waitForClaudeDrawn(() => visibleScreen(card.pane.id)))
				) {
					toast.error(
						`The session has not started on ${card.pane.odinRemote} yet - look at the session's terminal`,
					);
					return;
				}
				await sendContinue(card.pane.id, prompt);
			} catch (error) {
				toast.error(error instanceof Error ? error.message : String(error));
			}
			return;
		}
		// What it was doing when it died. A session killed mid-turn (app quit,
		// daemon restart, machine asleep) keeps "working" on its pane - nothing
		// clears it, which is what makes it readable now. Reopening that one at
		// an idle prompt asks you to retype the obvious; reopening a session
		// that had already stopped doesn't.
		const diedWorking =
			useTabsStore.getState().panes[card.pane.id]?.status === "working";
		// initialCwd included: a session whose terminal was never opened has no
		// confirmed cwd, and resuming without one lands in the wrong repo. The
		// workspace checkout is the last resort - `claude --resume` only finds a
		// conversation from the directory it ran in, so resuming from the
		// daemon's default cwd fails exactly like resuming a missing id.
		let cwd = sessionCwd(card.pane) ?? card.repoPath;
		// Resume THIS conversation, not "whatever ran last here" (what --continue
		// does - wrong as soon as two sessions share a workspace). Session id
		// comes from launch (--session-id); for older sessions, look it up in
		// Claude's transcripts by the task title.
		let sessionId =
			card.pane.claudeSessionId ??
			usePaneMeta.getState().sessionIdByPane[card.pane.id];
		// A pinned --session-id is not proof Claude ever wrote that conversation:
		// this pane ran a full turn (its hooks fired) and left no transcript, so
		// Resume ran `claude --resume <id>`, got "No conversation found with
		// session ID" and exited 1 - a dead pane whose whole history was that
		// line. Ask before touching the PTY, and when it's gone stop here: the
		// answer is a new session, which is the drawer's question to ask, not
		// something to do behind your back. Nothing is substituted either - the
		// title search below matches the newest transcript merely *mentioning*
		// the card title (on this board, an unrelated session), and --continue
		// takes whatever ran last in the repo.
		//
		// Read rather than stat: this call already answers "is this conversation
		// on disk" by id alone, and reusing it keeps the whole check in the
		// renderer. A new main-process procedure sits dormant until the app
		// restarts, which is a fix that silently isn't running.
		// Spinner from the click on: the transcript check below can take a beat.
		setResumingPaneIds((ids) => [...ids, card.pane.id]);
		if (sessionId) {
			try {
				const transcript =
					await utils.client.terminal.readClaudeTranscript.query({
						sessionId,
					});
				// A host session's card that lost its host (an older Session
				// History resume) ran `claude --resume` here, in a folder only the
				// host has, and exited 1 on every click. Put it back on the host.
				// Not one moved here (Run here): its copy is filed under this
				// card's folder, while its lines still name the host's paths -
				// read as lost, every move resumed on the host again. A mirror
				// whose card reports the host folder it started in is filed
				// there too, and is still the host's.
				const here = sessionCwd(card.pane);
				// The cluster host that keeps the conversation (hostFor); the main
				// host while this Odin's main process predates that procedure.
				// A cluster host that did not answer may keep its folder: the
				// main host would resume it in a fresh checkout without its files.
				let unanswered: string | null = null;
				const justMoved = movedHomeRef.current.delete(card.pane.id);
				const hostName =
					transcript.local === false &&
					!card.pane.odinRemote &&
					!justMoved &&
					!(here && movedHere(transcript.path, here, transcript.cwd, sessionId))
						? ((await utils.client.remoteHost.hostFor
								.query({ sessionId })
								.catch((error) => {
									if (String(error).includes("did not answer"))
										unanswered =
											error instanceof Error ? error.message : String(error);
									return null;
								})) ??
							(unanswered
								? null
								: await utils.client.remoteHost.get
										.query()
										.then(({ host }) => host && (host.name || host.instanceId))
										.catch(() => null)))
						: null;
				if (unanswered) {
					toast.error(unanswered);
					setResumingPaneIds((ids) => ids.filter((id) => id !== card.pane.id));
					return;
				}
				if (hostName) {
					const pane = {
						...card.pane,
						odinRemote: hostName,
					};
					useTabsStore.setState((state) => ({
						panes: {
							...state.panes,
							[card.pane.id]: { ...state.panes[card.pane.id], ...pane },
						},
					}));
					card = { ...card, pane };
				}
				// A session moved here (Run here) whose card still names the host
				// folder it started in: `claude --resume` there finds no folder on
				// this computer and exits 1. Resume where its copy is filed.
				// The folder it is filed under is not always the first one here:
				// one that also ran in the home folder resumed there, got "No
				// conversation found" and left a dead pane.
				const filed = transcript.filedCwd ?? transcript.cwd;
				if (
					!hostName &&
					!card.pane.odinRemote &&
					transcript.local &&
					filed &&
					!filedUnder(transcript.path, cwd, sessionId) &&
					filedUnder(transcript.path, filed, sessionId)
				) {
					cwd = filed;
					const pane = { ...card.pane, cwd, odinCwd: cwd };
					useTabsStore.setState((state) => ({
						panes: {
							...state.panes,
							[card.pane.id]: { ...state.panes[card.pane.id], ...pane },
						},
					}));
					card = { ...card, pane };
				}
			} catch (error) {
				// Only "Claude has no such conversation" is lost. An unreadable or
				// half-written transcript still belongs to this card - resume it.
				if (String(error).includes("No transcript on this machine")) {
					// A host session's transcript here is a mirror, written while its
					// pane is connected: one whose connect failed (the red server) has
					// none here and its conversation may well be on the host. Ask there
					// before calling it gone - resumed there, the mirror fills in. A
					// host that doesn't answer is not a no.
					const onHost = card.pane.odinRemote
						? await utils.client.remoteHost.hasConversation
								.query({ sessionId, host: card.pane.odinRemote })
								.catch((hostError) => {
									toast.error(
										`${card.pane.odinRemote} did not answer, so Odin can't tell whether this conversation is still there - try Resume again`,
										{
											description:
												hostError instanceof Error
													? hostError.message
													: String(hostError),
										},
									);
									return null;
								})
						: false;
					if (!onHost) {
						setResumingPaneIds((ids) =>
							ids.filter((id) => id !== card.pane.id),
						);
						if (onHost === null) return;
						// The board's own Resume asks nobody - the card keeps its Resume
						// button for when they do. A Resume someone pressed has one way
						// back from a lost conversation: a new session from its brief.
						// Start it rather than ask.
						if (auto !== true)
							await startOverFromLost(
								card,
								[lostCardPrompt(card), prompt].filter(Boolean).join("\n\n"),
								[],
								!!auto,
							);
						return;
					}
				}
			}
		}
		// Its host is gone (terminated, stopped, replaced) or out of reach: the
		// session can't come back there, so it moves here and resumes. AWS not
		// answering at all (an expired sign-in) is not a no - that tries the host.
		if (
			card.pane.odinRemote &&
			sessionId &&
			(await utils.client.remoteHost.hostUp
				.query({ host: card.pane.odinRemote })
				.catch(() => null)) === false
		) {
			setResumingPaneIds((ids) => ids.filter((id) => id !== card.pane.id));
			toast.info(
				`${card.pane.odinRemote} is not available, so this session moves to this computer`,
			);
			// The board's own Resume moves it without opening it: you stay
			// where you are.
			await runHere(card, prompt, !auto);
			return;
		}
		// The respawn puts Claude back in this PTY - don't make the next scan
		// (up to 10s away, twice over) re-prove it before the card stops
		// offering Resume.
		sawNoAgentRef.current.delete(card.pane.id);
		setAgentGonePaneIds((ids) => ids.filter((id) => id !== card.pane.id));
		if (!sessionId && cwd) {
			try {
				const found = await utils.client.terminal.findClaudeSession.query({
					cwd,
					marker: cardTitle(card),
				});
				if (found.sessionId) {
					sessionId = found.sessionId;
					usePaneMeta.getState().setSessionId(card.pane.id, sessionId);
					// Pin it to the pane too, so this lookup happens only once.
					useTabsStore.setState((state) => ({
						panes: {
							...state.panes,
							[card.pane.id]: {
								...state.panes[card.pane.id],
								claudeSessionId: sessionId,
							},
						},
					}));
				}
			} catch {
				// fall back to --continue below
			}
		}
		// The pruner removes a worktree an hour after its PR lands. Without it,
		// `cd` fails and the resume exits at once: a reply that never gets one.
		if (cwd)
			await utils.client.repos.reviveSessionWorktree.mutate({ path: cwd });
		// No opening prompt: Resume reopens the conversation at an idle prompt,
		// it doesn't put the agent back to work. Deciding what happens next is
		// the whole reason you came back to the session. Except mid-turn: that
		// agent comes back with the job half done, so "Continue" rides on the
		// command line. Typing it in once the TUI looked up raced Claude's boot
		// - the write was swallowed and the card needed another Resume click.
		const resumeCmd = claudeLaunch(
			taskName(card),
			`${sessionId ? `--resume ${sessionId}` : "--continue"}${diedWorking || prompt ? ` ${opening}` : ""}`,
			card.pane.id,
		);
		// You resumed it to work in it - bring it up. The drawer swaps its
		// read-only history for the live terminal once the PTY is back, and that
		// terminal takes the keyboard. Auto-resume never steals the screen.
		if (!auto) openIfStillShown();
		// Only a Resume that goes back to work waits on the gate. One reopening
		// at an idle prompt takes no working slot and holds no checkout - queuing
		// it parked you behind every task in line, looking at the board. A bulk
		// Resume always waits: a dozen Claudes spawning at once stall the Mac.
		// So does one on the host, where even an idle Claude takes memory.
		const blocker =
			diedWorking || prompt || auto || card.pane.odinRemote
				? await resumeBlocker(card.pane, cwd)
				: null;
		if (blocker) {
			queueResume(
				card.pane,
				cwd ? `cd '${cwd}' && ${resumeCmd}` : resumeCmd,
				blocker,
				// The queue builds the host command when it starts it.
				card.pane.odinRemote && sessionId
					? {
							pane: sessionId,
							repoPath: cwd ?? null,
							claudeArgs: `--resume ${sessionId}`,
							prompt: prompt ?? null,
							// A Restart that had to wait still restarts: without it the
							// queue reattached to the old Claude.
							...(restart ? { fresh: true } : {}),
						}
					: undefined,
				parkedAfterResume(card.pane.odinParked, auto, prompt),
				prompt,
			);
			setResumingPaneIds((ids) => ids.filter((id) => id !== card.pane.id));
			return;
		}
		try {
			// One Claude starting on the host at a time: a ticked batch of remote
			// sessions resumed together froze every one of them there. A reattach
			// to a Claude still running in tmux starts nothing there, so it skips
			// the line - every remote pane reconnecting after the Mac woke queued
			// 15s apart, a toast each.
			const host = card.pane.odinRemote;
			const reattach =
				!!host &&
				!!sessionId &&
				!restart &&
				!!liveTmuxRef.current
					.get(host)
					?.names?.includes(tmuxSession(sessionId));
			const startIn = host && !reattach ? hostStartDelay(host) : 0;
			// No toast for the wait: the card already shows it is resuming.
			if (startIn > 0)
				await new Promise((resolve) => setTimeout(resolve, startIn));
			// Out of line first: the queue would start its older command over this one.
			useTabsStore.setState((state) => ({
				panes: {
					...state.panes,
					[card.pane.id]: {
						...state.panes[card.pane.id],
						odinQueued: undefined,
					},
				},
			}));
			// Free the pane (dead or a live cold-restored shell) so the respawn
			// re-runs the command. Ignore errors - pane may already be dead.
			await terminalKill
				.mutateAsync({ paneId: card.pane.id, source: "board:resumeCard" })
				.catch(() => {});
			// Same purge as openDrawer: a Resume from the open drawer never passes
			// through it, so the respawned PTY mounted the dead one's cached xterm -
			// a blank drawer stuck on Working until closed and reopened. Not while a
			// Terminal shows it: disposing pulls the canvas out from under it.
			if (!terminalCache.get(card.pane.id)?.container) {
				coldRestoreState.delete(card.pane.id);
				terminalCache.dispose(card.pane.id);
			}
			await new Promise((resolve) => setTimeout(resolve, 300));
			// A session on the remote host resumes there: its tmux session if it
			// is still up, else `claude --resume` in its worktree on the host.
			// Restart ends that tmux session first - reattaching would keep the
			// old Claude, with its old login.
			const command =
				card.pane.odinRemote && sessionId
					? await utils.client.remoteHost.sessionCommand.mutate({
							pane: sessionId,
							odinPane: card.pane.id,
							repoPath: cwd ?? null,
							claudeArgs: `--resume ${sessionId}`,
							prompt: prompt ?? null,
							fresh: restart,
							host: card.pane.odinRemote,
						})
					: cwd
						? `cd '${cwd}' && ${resumeCmd}`
						: resumeCmd;
			await utils.client.terminal.createOrAttach.mutate({
				paneId: card.pane.id,
				tabId: card.tabId,
				workspaceId: card.workspaceId,
				cwd,
				command,
				allowKilled: true,
			});
			useTabsStore.setState((state) => ({
				panes: {
					...state.panes,
					[card.pane.id]: {
						...state.panes[card.pane.id],
						// Alive but not working yet. A mid-turn one takes "working"
						// back from its own hooks once its Continue is submitted.
						status: "idle",
						odinParked: parkedAfterResume(
							state.panes[card.pane.id]?.odinParked,
							auto,
							prompt,
						),
						interrupted: false,
						completed: false,
					},
				},
			}));
			// Stay in the drawer: it swaps the read-only history for the live
			// terminal as soon as the daemon poll (invalidated below) sees the PTY.
			// Only the ambiguous --continue fallback is worth interrupting for.
			if (!sessionId) {
				toast.info(
					"Resuming latest session in this repo (no session id found)",
				);
			}
			// claude-auto keeps a Restart here on the API key until the plan's
			// limit resets: say so, or it reads as a Restart that didn't work.
			if (restart && !card.pane.odinRemote) {
				const limit = await utils.client.remoteHost.planLimit
					.query()
					.catch(() => null);
				if (limit)
					toast.info(restartedOnKey(limit.until), {
						description: limit.reason || undefined,
					});
			}
			// Don't sit on the stale poll for up to 5s - ask now so the card leaves
			// Idle as soon as the PTY exists.
			void utils.terminal.listDaemonSessions.invalidate();
			setTimeout(
				() =>
					setResumingPaneIds((ids) => ids.filter((id) => id !== card.pane.id)),
				10_000,
			);
		} catch (error) {
			setResumingPaneIds((ids) => ids.filter((id) => id !== card.pane.id));
			toast.error(error instanceof Error ? error.message : String(error));
		}
	};

	/**
	 * A session whose PTY died mid-turn (app quit, daemon restart, sleep) comes
	 * back on its own - the same Resume the "⏸ died mid-turn" button runs, which
	 * reopens the conversation and types Continue. Only a dead PTY: a live one
	 * with a bare shell is you Ctrl+C'ing out, and that's yours to decide.
	 * A session whose Claude ended with a `/loop` still armed comes back too,
	 * at an idle prompt: the resume books the loop again. So does a session on
	 * the remote host whose pane here died while its Claude kept running in
	 * tmux there: the resume reattaches to it. One question to each host for
	 * its tmux sessions covers every dead card on it; a card whose tmux ended,
	 * or whose host didn't answer, keeps its Resume button. Once per app run
	 * each. One card at a time so each launch-gate check sees the last one's slot.
	 */
	const autoResumedRef = useRef(new Set<string>());
	/**
	 * A session on the remote host, moved here: its branch and uncommitted work
	 * land in a worktree of this computer's checkout, its conversation is
	 * copied from the host, its tmux session there ends, and it resumes told
	 * where it is now. The way out for a session stuck on the host. Null when
	 * it moved, else why it didn't (the phone's Move shows it).
	 */
	const runHere = async (
		card: BoardCard,
		prompt?: string,
		open = true,
	): Promise<string | null> => {
		const shown = open ? shownPaneRef.current : false;
		const sessionId =
			card.pane.claudeSessionId ??
			usePaneMeta.getState().sessionIdByPane[card.pane.id];
		if (!sessionId) {
			toast.error("This session has no conversation to move.");
			return "This session has no conversation to move.";
		}
		// The pane's own cwd is the host's once a remote terminal reports it.
		const wanted =
			card.pane.odinCwd || card.pane.initialCwd || card.repoPath || "";
		const loading = toast.loading("Moving the session to this computer...");
		// What you send until it lands here waits for its resume (moving-home.ts).
		startMove(card.pane.id);
		// Taken off the move before the resume: if that fails, they are lost here.
		let held: HeldMessage[] = [];
		try {
			const { cwd, note, offline } =
				await utils.client.remoteHost.bringHome.mutate({
					sessionId,
					cwd: wanted,
					host: card.pane.odinRemote,
				});
			// The checkout it holds is the one here now: the launch gate keeps a
			// second agent out of it, not out of the host path it came from.
			const pane = {
				...card.pane,
				odinRemote: undefined,
				cwd: undefined,
				initialCwd: cwd,
				odinCwd: cwd,
			};
			useTabsStore.setState((state) => ({
				panes: { ...state.panes, [card.pane.id]: pane },
			}));
			toast.dismiss(loading);
			if (offline)
				toast.warning(
					"The host did not answer, so the conversation moved without its code. The session may still run on the host.",
				);
			held = endMove(card.pane.id);
			movedHomeRef.current.add(card.pane.id);
			await resumeCard(
				{ ...card, pane },
				false,
				withHeld(prompt ? `${note}\n\n${prompt}` : note, held),
				true,
				shown,
			);
			for (const message of held) message.sent();
			if (!offline)
				toast.success("Moved to this computer", { description: cwd });
			return null;
		} catch (error) {
			for (const message of [...held, ...endMove(card.pane.id)]) message.lost();
			toast.dismiss(loading);
			const why = error instanceof Error ? error.message : String(error);
			toast.error(why);
			return why;
		}
	};

	/**
	 * A session on this computer, moved to the remote host: its branch goes
	 * to origin, and the conversation resumes there, told where its work is.
	 * The pane's connect sends the conversation, which the host lacks.
	 */
	const runOnHost = async (card: BoardCard) => {
		const shown = shownPaneRef.current;
		const host = hostConfig?.host;
		const sessionId =
			card.pane.claudeSessionId ??
			usePaneMeta.getState().sessionIdByPane[card.pane.id];
		const cwd = sessionCwd(card.pane) ?? card.repoPath;
		if (!host || !sessionId || !cwd) {
			toast.error("This session has no conversation to move.");
			return;
		}
		const name = host.name || host.instanceId;
		const loading = toast.loading(`Moving the session to ${name}...`);
		let sent = false;
		try {
			if (
				(await utils.client.remoteHost.hostUp
					.query({ host: name })
					.catch(() => null)) === false
			)
				throw new Error(`${name} is not available`);
			const { note, warning } = await utils.client.remoteHost.sendToHost.mutate(
				{ sessionId, cwd },
			);
			sent = true;
			const pane = { ...card.pane, odinRemote: name };
			useTabsStore.setState((state) => ({
				panes: { ...state.panes, [card.pane.id]: pane },
			}));
			toast.dismiss(loading);
			await resumeCard({ ...card, pane }, false, note, true, shown);
			if (warning) toast.warning(warning);
		} catch (error) {
			// The copy of a shared checkout's work stays on origin only for the host to take.
			if (sent)
				void utils.client.remoteHost.dropSent
					.mutate({ sessionId, cwd })
					.catch(() => {});
			toast.dismiss(loading);
			toast.error(error instanceof Error ? error.message : String(error));
		}
	};

	/**
	 * A remote session whose host is down, moved to the remote host `to`:
	 * its conversation (and code, if the old host still answers) comes here
	 * first, as Run here does, then goes on to `to` and resumes there.
	 */
	const moveToHost = async (card: BoardCard, to: string) => {
		const shown = shownPaneRef.current;
		const sessionId =
			card.pane.claudeSessionId ??
			usePaneMeta.getState().sessionIdByPane[card.pane.id];
		if (!sessionId) {
			toast.error("This session has no conversation to move.");
			return;
		}
		const wanted =
			card.pane.odinCwd || card.pane.initialCwd || card.repoPath || "";
		const loading = toast.loading(`Moving the session to ${to}...`);
		startMove(card.pane.id);
		let held: HeldMessage[] = [];
		let sentFrom: string | null = null;
		try {
			const { cwd, offline, stayed } =
				await utils.client.remoteHost.bringHome.mutate({
					sessionId,
					cwd: wanted,
					host: card.pane.odinRemote,
				});
			const { note, warning } = await utils.client.remoteHost.sendToHost.mutate(
				{ sessionId, cwd, stayed },
			);
			if (stayed === null) sentFrom = cwd;
			const pane = {
				...card.pane,
				odinRemote: to,
				cwd: undefined,
				initialCwd: cwd,
				odinCwd: cwd,
			};
			useTabsStore.setState((state) => ({
				panes: { ...state.panes, [card.pane.id]: pane },
			}));
			toast.dismiss(loading);
			held = endMove(card.pane.id);
			await resumeCard(
				{ ...card, pane },
				false,
				withHeld(note, held),
				true,
				shown,
			);
			for (const message of held) message.sent();
			if (offline)
				toast.warning(
					`${card.pane.odinRemote} did not answer, so the conversation moved to ${to} without its code. The session may still run on ${card.pane.odinRemote}.`,
				);
			else toast.success(`Moved to ${to}`);
			if (warning) toast.warning(warning);
		} catch (error) {
			if (sentFrom)
				void utils.client.remoteHost.dropSent
					.mutate({ sessionId, cwd: sentFrom })
					.catch(() => {});
			for (const message of [...held, ...endMove(card.pane.id)]) message.lost();
			toast.dismiss(loading);
			toast.error(error instanceof Error ? error.message : String(error));
		}
	};

	const resumeCardRef = useRef(resumeCard);
	resumeCardRef.current = resumeCard;
	const runHereRef = useRef(runHere);
	runHereRef.current = runHere;
	const agentPaneIdsRef = useRef(agentPaneIds);
	agentPaneIdsRef.current = agentPaneIds;
	const cardsRef = useRef(cardsByStatus);
	cardsRef.current = cardsByStatus;
	// CI turned red on a session's PR after it stopped: send it the failed
	// checks and their logs so it fixes them, once per red run (ci-wake.ts). A
	// live Claude gets it typed at its prompt - not while it works or shows a
	// question; a closed one is resumed with it. One session per pass.
	const ciWakeRef = useRef<() => Promise<void>>(async () => {});
	const ciWakingRef = useRef(false);
	ciWakeRef.current = async () => {
		// Before the first answers land the panes and PR states are half
		// there: a pruned record would wake a session again for an old run.
		if (ciWakingRef.current || !isBoardSettled || !firstAnswersIn) return;
		const {
			since,
			byPane,
			conflictsByPane,
			fixConflicts,
			set,
			setConflicts,
			prune,
		} = useCiWake.getState();
		prune(new Set(Object.keys(panes)));
		for (const [i, { paneId }] of wakeCandidates.entries()) {
			const messages = wakeTranscripts[i]?.data?.messages;
			const data = wakeStateQueries[i]?.data;
			if (!messages || !data) continue;
			const states = claimOpened(messages, data);
			const { next, wakes } = ciWakePlan(byPane[paneId], states, since);
			set(paneId, next);
			// Conflicts the same way, when Settings > Sessions has it on. Red CI
			// goes first: a merge would only start a new run.
			const conflicts =
				fixConflicts !== false
					? conflictWakePlan(conflictsByPane?.[paneId], states)
					: { next: {}, wakes: [] };
			setConflicts(paneId, conflicts.next);
			const ciWake = wakes[0];
			const conflictWake = ciWake ? undefined : conflicts.wakes[0];
			const card = [...cardsByStatus.values()]
				.flat()
				.find((c) => c.pane.id === paneId);
			if ((!ciWake && !conflictWake) || !card || card.pane.odinQueued) continue;
			if (resumingPaneIds.includes(paneId) || startingPaneIds.includes(paneId))
				continue;
			const live = agentPaneIds.has(paneId);
			if (live) {
				const text = await utils.client.terminal.readScreen
					.query({ paneId })
					.then((result) => result.text)
					.catch(() => null);
				if (
					!text ||
					odinScreenStatus(text) !== "review" ||
					!inputBoxEmpty(text)
				)
					continue;
			}
			ciWakingRef.current = true;
			try {
				const checks = ciWake
					? await utils.client.terminal.failedChecks
							.query({ url: ciWake.url })
							.catch(() => [])
					: [];
				// A merge gate waiting for a reviewer: no push turns it green.
				if (ciWake && checks.length && checks.every((c) => c.needsApproval)) {
					console.warn(
						`[board] CI red on ${ciWake.url} only needs an approval, not waking ${paneId}`,
					);
					const state = useCiWake.getState();
					set(paneId, skippedForApproval(state.byPane[paneId] ?? {}, ciWake));
					continue;
				}
				// The base fails them too: waking only gets "not this PR" back, and
				// the card back in Needs you. Looked at again when the base moves.
				if (
					ciWake &&
					checks.length &&
					checks.every((c) => c.onBase || c.needsApproval)
				) {
					console.warn(
						`[board] CI red on ${ciWake.url} fails on the base too, not waking ${paneId}`,
					);
					const state = useCiWake.getState();
					set(paneId, skippedOnBase(state.byPane[paneId] ?? {}, ciWake));
					continue;
				}
				const message = ciWake
					? ciWakeMessage(ciWake, checks)
					: conflictWake
						? conflictWakeMessage(conflictWake)
						: "";
				console.warn(
					`[board] ${ciWake ? "CI red" : "Merge conflicts"} on ${(ciWake ?? conflictWake)?.url}, waking ${paneId}`,
				);
				if (live)
					await typeIntoClaude(
						utils.client.terminal.write.mutate,
						paneId,
						message,
					);
				else await resumeCardRef.current(card, true, message);
				const state = useCiWake.getState();
				if (ciWake) set(paneId, woke(state.byPane[paneId] ?? {}, ciWake));
				else if (conflictWake)
					setConflicts(
						paneId,
						conflictWoke(state.conflictsByPane?.[paneId] ?? {}, conflictWake),
					);
			} finally {
				ciWakingRef.current = false;
			}
			return;
		}
	};
	useEffect(() => {
		const id = setInterval(() => void ciWakeRef.current(), 30_000);
		return () => clearInterval(id);
	}, []);
	// A group leader's turn ended: with "Parent notes the others" on Always,
	// each other member gets a short note typed at its prompt, pointing at the
	// leader's transcript (shared/session-group.ts); on "Ask me first" the
	// leader's card offers it and Send types it into the members you picked. A
	// member that is closed, asking you something, or has text in its input box
	// is skipped. A working one gets it when its own turn ends: typed now, it
	// would land in the turn it is running.
	const heldNotesRef = useRef(new Map<string, string>());
	const leaderStatusRef = useRef(new Map<string, string | undefined>());
	const noteGroupRef = useRef<(leaderId: string, targets: string[]) => void>(
		() => undefined,
	);
	noteGroupRef.current = (leaderId, targets) => {
		const leader = panes[leaderId];
		const group = leader?.odinGroup;
		if (!leader || !group) return;
		const sessionId =
			leader.claudeSessionId ??
			usePaneMeta.getState().sessionIdByPane[leaderId];
		const leaderTitle =
			leader.odinTaskTitle ??
			titleByPane[leaderId] ??
			leader.userTitle ??
			leader.name;
		void (async () => {
			for (const paneId of targets) {
				if (!agentPaneIds.has(paneId)) continue;
				const text = await utils.client.terminal.readScreen
					.query({ paneId })
					.then((result) => result.text)
					.catch(() => null);
				const delivery = text
					? noteDelivery(odinScreenStatus(text), inputBoxEmpty(text))
					: "skip";
				// One held note per member: a newer one takes its place.
				if (delivery === "queue") heldNotesRef.current.set(paneId, leaderId);
				if (delivery !== "type") continue;
				const note = leaderNote({
					group: group.name,
					leaderTitle,
					// The transcript path only helps a member on the same machine.
					sessionId:
						panes[paneId]?.odinRemote === leader.odinRemote
							? sessionId
							: undefined,
				});
				await typeIntoClaude(utils.client.terminal.write.mutate, paneId, note);
			}
		})().catch((error) => console.warn("[board] group note failed:", error));
	};
	useEffect(() => {
		setGroupUpdateSender((leaderId, members) =>
			noteGroupRef.current(leaderId, members),
		);
		return () => setGroupUpdateSender(null);
	}, []);
	useEffect(() => {
		setSessionMessageSender((memberId, leaderId, message) =>
			noteLeaderRef.current(memberId, leaderId, message),
		);
		return () => setSessionMessageSender(null);
	}, []);
	// A member's turn ended: its group's leader gets a note with what the
	// member's last reply said. A closed leader is resumed with the note as its
	// opening message; a live one gets it typed once it is at its prompt (a
	// minute at most). A member turn that only answered the leader's own note
	// is not reported, so the two never bounce notes back and forth, nor is one
	// only about connecting with a teammate's agent. Notes go
	// one at a time, so two members finishing together don't race one resume.
	// `message` is one a session sends now, the same way: a member to its parent
	// (action=tell-parent), or any session to another (action=tell), no group needed.
	const noteLeaderChainRef = useRef<Promise<void>>(Promise.resolve());
	const noteLeaderRef = useRef<
		(memberId: string, leaderId: string, message?: string) => void
	>(() => undefined);
	noteLeaderRef.current = (memberId, leaderId, message) => {
		const member = panes[memberId];
		const group = member?.odinGroup;
		if (!member || (!group && !message)) return;
		const sessionId =
			member.claudeSessionId ??
			usePaneMeta.getState().sessionIdByPane[memberId];
		const memberTitle =
			member.odinTaskTitle ??
			titleByPane[memberId] ??
			member.userTitle ??
			member.name;
		const sameMachine = panes[leaderId]?.odinRemote === member.odinRemote;
		noteLeaderChainRef.current = noteLeaderChainRef.current
			.then(async () => {
				const messages =
					sessionId && !message
						? ((
								await utils.client.terminal.readClaudeTranscript
									.query({ sessionId })
									.catch(() => null)
							)?.messages ?? [])
						: [];
				if (answeredLeaderNote(messages) || answeredConnectNote(messages))
					return;
				// Parked while this note waited its turn in the chain.
				if (useTabsStore.getState().panes[leaderId]?.odinParked) return;
				const note = message
					? sessionNote(memberId, leaderId, message)
					: memberNote({
							group: group?.name ?? "",
							memberTitle,
							reply: latestReply(messages)?.text,
							sessionId: sameMachine ? sessionId : undefined,
						});
				if (!agentPaneIdsRef.current.has(leaderId)) {
					const card = [...cardsRef.current.values()]
						.flat()
						.find((each) => each.pane.id === leaderId);
					if (card) await resumeCardRef.current(card, true, note);
					return;
				}
				await typeWhenFree(leaderId, note);
			})
			.catch((error) => console.warn("[board] leader note failed:", error));
	};
	useEffect(() => {
		const seen = leaderStatusRef.current;
		for (const [paneId, pane] of Object.entries(panes)) {
			if (!pane.odinGroup) {
				seen.delete(paneId);
				heldNotesRef.current.delete(paneId);
				continue;
			}
			const previous = seen.get(paneId);
			seen.set(paneId, pane.status);
			if (!turnEnded(previous, pane.status)) continue;
			// A card you dragged to Idle gets no note: typing one starts a turn
			// that takes it out of Idle, as the CI and conflict wakes already know.
			const targets = leaderNoteTargets(panes, paneId).filter(
				(id) => !panes[id]?.odinParked,
			);
			if (groupNotifyMode(pane.odinGroup.notify) === "ask")
				// Closed members can't take a note, so they are not offered.
				useGroupUpdates.getState().offer(
					paneId,
					targets.filter((id) => agentPaneIdsRef.current.has(id)),
				);
			else if (targets.length > 0) noteGroupRef.current(paneId, targets);
			// The note this member's running turn held back, if its sender is
			// still the group's leader.
			const heldFrom = heldNotesRef.current.get(paneId);
			heldNotesRef.current.delete(paneId);
			if (
				heldFrom &&
				!pane.odinParked &&
				panes[heldFrom]?.odinGroup?.leader &&
				panes[heldFrom].odinGroup?.name === pane.odinGroup.name
			)
				noteGroupRef.current(heldFrom, [paneId]);
			const leaderId = memberNoteTarget(panes, paneId);
			if (leaderId && !panes[leaderId]?.odinParked)
				noteLeaderRef.current(paneId, leaderId);
		}
	}, [panes]);
	// A reply from the phone to a session Claude has exited resumes it, as
	// this board's chat box does - on the remote host too.
	useEffect(() => {
		setPhoneReply((paneId, text) => {
			if (
				holdForMove(paneId, {
					text,
					sent: () => undefined,
					lost: () => undefined,
				})
			)
				return "delivered";
			if (agentPaneIdsRef.current.has(paneId)) {
				if (!useTabsStore.getState().panes[paneId]?.odinRemote) return "live";
				// Remote: as its chat box does, the reply waits while the pane
				// reconnects to the host, then goes in once Claude is drawn.
				void replyOnHost(paneId, text, () => undefined);
				return "delivered";
			}
			// Still waiting for the host's room: starting it now would move it to
			// this Mac, so the reply waits with it instead.
			if (addToQueuedHostPrompt(paneId, text)) return "delivered";
			const card = [...cardsRef.current.values()]
				.flat()
				.find((each) => each.pane.id === paneId);
			if (!card) return "live";
			void resumeCardRef.current(card, "phone", text);
			return "resumed";
		});
		return () => setPhoneReply(null);
	}, []);
	// The phone's Start now: the drawer's ▶ Start now on a held-back session.
	useEffect(() => {
		setPhoneStart(async (paneId) => {
			const pane = useTabsStore.getState().panes[paneId];
			if (!pane?.odinQueued) return null;
			if (pane.odinQueued.remote && !pane.odinQueued.remote.prompt)
				return "This one can only start on the remote host.";
			const card = [...cardsRef.current.values()]
				.flat()
				.find((each) => each.pane.id === paneId);
			if (!card) return "That session isn't on the board.";
			await resumeCardRef.current({ ...card, pane });
			return useTabsStore.getState().panes[paneId]?.odinQueued
				? "Odin couldn't start it."
				: null;
		});
		return () => setPhoneStart(null);
	}, []);
	// The phone's Move: the card menu's Move to this computer, without opening the drawer here.
	useEffect(() => {
		setPhoneMove(async (paneId) => {
			const blocked = moveBlocker(useTabsStore.getState().panes[paneId]);
			if (blocked) return blocked;
			const card = [...cardsRef.current.values()]
				.flat()
				.find((each) => each.pane.id === paneId);
			if (!card) return "That session isn't on the board.";
			return runHereRef.current(card, undefined, false);
		});
		return () => setPhoneMove(null);
	}, []);
	// Covers the transcript check before resumeCard marks the card resuming.
	const autoResumingRef = useRef(false);
	// Re-runs the pick when a resume ends without touching any other dep
	// (lost transcript, queued behind the gate).
	const [autoResumeTick, setAutoResumeTick] = useState(0);
	const askingTmuxRef = useRef(new Set<string>());
	const tmuxWaitRef = useRef(new Set<string>());
	// biome-ignore lint/correctness/useExhaustiveDependencies: autoResumeTick is the re-run trigger
	useEffect(() => {
		/**
		 * A dead remote card whose tmux is still up on the host, asking hosts as
		 * needed. Not one Odin closed itself (idle close, run here): that pane
		 * died on purpose.
		 */
		const pickRemoteReconnect = () => {
			const dead = [...cardsByStatus.values()].flat().flatMap((card) => {
				const host = card.pane.odinRemote;
				const sessionId =
					card.pane.claudeSessionId ??
					usePaneMeta.getState().sessionIdByPane[card.pane.id];
				return host &&
					sessionId &&
					!card.pane.odinQueued &&
					!card.pane.odinClosedIn &&
					!alivePaneIds.has(card.pane.id) &&
					!startingPaneIds.includes(card.pane.id) &&
					!autoResumedRef.current.has(card.pane.id)
					? [{ card, paneId: card.pane.id, host, sessionId }]
					: [];
			});
			const live: Record<string, string[] | null> = {};
			for (const host of new Set(dead.map((d) => d.host))) {
				const known = liveTmuxRef.current.get(host);
				if (known) live[host] = known.names;
				const unasked = dead.some(
					(d) => d.host === host && !known?.asked.has(d.paneId),
				);
				if (!unasked || askingTmuxRef.current.has(host)) continue;
				const wait = known ? known.at + 60_000 - Date.now() : 0;
				if (wait > 0) {
					// Look again once the minute is up, whatever else changes.
					if (!tmuxWaitRef.current.has(host)) {
						tmuxWaitRef.current.add(host);
						setTimeout(() => {
							tmuxWaitRef.current.delete(host);
							setAutoResumeTick((tick) => tick + 1);
						}, wait);
					}
					continue;
				}
				askingTmuxRef.current.add(host);
				const asked = new Set(
					dead.filter((d) => d.host === host).map((d) => d.paneId),
				);
				void utils.client.remoteHost.liveSessions
					.query({ host })
					.catch(() => null)
					.then((names) => {
						liveTmuxRef.current.set(host, { names, at: Date.now(), asked });
						askingTmuxRef.current.delete(host);
						setAutoResumeTick((tick) => tick + 1);
					});
			}
			return remoteCardsToReconnect(
				dead.filter((d) =>
					liveTmuxRef.current.get(d.host)?.asked.has(d.paneId),
				),
				live,
			)[0]?.card;
		};
		if (
			!daemonSessions ||
			resumingPaneIds.length > 0 ||
			startingPaneIds.length > 0 ||
			autoResumingRef.current
		)
			return;
		const died = (cardsByStatus.get("idle") ?? []).find(
			(c) =>
				c.pane.status === "working" &&
				!c.pane.odinQueued &&
				!alivePaneIds.has(c.pane.id) &&
				!autoResumedRef.current.has(c.pane.id),
		);
		const card =
			died ??
			[...cardsByStatus.values()].flat().find(
				(c) =>
					(deadLoopPaneIds.has(c.pane.id) ||
						// A watch whose checks left no cron to read (a wakeup, a
						// cron past its 7 days) is as dead as its Claude.
						(watchingFor(useReplyWatch.getState().watches, c.pane.id) &&
							!c.pane.completed &&
							!c.pane.odinQueued)) &&
					!agentPaneIds.has(c.pane.id) &&
					!autoResumedRef.current.has(c.pane.id),
			) ??
			pickRemoteReconnect();
		if (!card) return;
		autoResumingRef.current = true;
		const resume = async () => {
			// The list is polled: a session that started since the last poll isn't
			// on it, and resuming that one ends the Claude that just started.
			if (!alivePaneIds.has(card.pane.id)) {
				const now = await utils.client.terminal.listDaemonSessions
					.query()
					.catch(() => null);
				if (now) utils.terminal.listDaemonSessions.setData(undefined, now);
				if (
					now?.sessions.some((s) => s.sessionId === card.pane.id && s.isAlive)
				)
					return;
			}
			autoResumedRef.current.add(card.pane.id);
			await resumeCardRef.current(card, true);
		};
		void resume().finally(() => {
			autoResumingRef.current = false;
			setAutoResumeTick((tick) => tick + 1);
		});
	}, [
		daemonSessions,
		alivePaneIds,
		agentPaneIds,
		cardsByStatus,
		deadLoopPaneIds,
		resumingPaneIds,
		startingPaneIds,
		autoResumeTick,
	]);

	// A session here whose turn failed on the plan's usage or spend limit goes
	// on by itself on the API key, as one on the remote host does: claude-auto
	// keeps the key on after its hook sees the limit, and the restart below
	// runs Odin's Claude command again, which then picks the key.
	const planLimitResumedRef = useRef(new Set<string>());
	const planLimitCheckingRef = useRef(new Set<string>());
	// One session at a time: a reset lifts the limit for all of them, and two
	// asking at once could use up two.
	const limitResetRef = useRef({
		turn: Promise.resolve(false),
		usedAt: 0,
		triedAt: new Map<string, number>(),
	});
	const resetPlanLimit = (paneId: string, failedAt: number) => {
		const state = limitResetRef.current;
		const attempt = async () => {
			// Another session's reset lifted the limit this one stopped at.
			if (state.usedAt > failedAt) return true;
			const usage = await electronTrpcClient.resourceMetrics.getClaudeUsage
				.query()
				.catch(() => null);
			if (usage && resetsSoon([usage.fiveHour, usage.week], Date.now()))
				return false;
			const used = await takeLimitReset({
				read: hostDeps(paneId).readScreen,
				write: (data) =>
					electronTrpcClient.terminal.write.mutate({ paneId, data }),
				sleep: hostDeps(paneId).sleep,
			});
			if (used) state.usedAt = Date.now();
			return used;
		};
		state.turn = state.turn.then(attempt, attempt);
		return state.turn;
	};
	const resetPlanLimitRef = useRef(resetPlanLimit);
	useEffect(() => {
		const failed = [...cardsByStatus.values()]
			.flat()
			.filter(
				(c) =>
					c.pane.status === "failed" &&
					!c.pane.odinQueued &&
					agentPaneIds.has(c.pane.id) &&
					!planLimitCheckingRef.current.has(c.pane.id),
			);
		for (const card of failed) {
			const sessionId =
				card.pane.claudeSessionId ??
				usePaneMeta.getState().sessionIdByPane[card.pane.id];
			if (!sessionId) continue;
			planLimitCheckingRef.current.add(card.pane.id);
			void (async () => {
				try {
					// claude-auto's hook and Odin's run side by side on the same
					// StopFailure: give it a moment to write the limit.
					// A host session's transcript reaches this Mac through its
					// mirror: give that longer.
					const remote = !!card.pane.odinRemote;
					await new Promise((done) => setTimeout(done, remote ? 10_000 : 3000));
					const [until, transcript] = await Promise.all([
						electronTrpcClient.remoteHost.planLimitedUntil.query(),
						electronTrpcClient.terminal.readClaudeTranscript.query({
							sessionId,
						}),
					]);
					// A free reset Claude offers comes before the API key. Once per
					// pane in ten minutes: one that didn't help isn't tried in a loop.
					const paneId = card.pane.id;
					const tried = limitResetRef.current.triedAt;
					if (
						useLimitReset.getState().enabled &&
						atResettableLimit(transcript.messages.at(-1)) &&
						Date.now() - (tried.get(paneId) ?? 0) > 10 * 60_000
					) {
						tried.set(paneId, Date.now());
						const reset = await resetPlanLimitRef
							.current(paneId, card.pane.odinStatusAt ?? Date.now())
							.catch(() => false);
						if (reset) {
							toast.info("Plan limit reset with a free reset from Claude", {
								description: taskName(card),
							});
							// Claude goes on by itself when it was waiting for the reset.
							await new Promise((done) => setTimeout(done, 8000));
							const { text } =
								await electronTrpcClient.terminal.readScreen.query({ paneId });
							if (
								text &&
								odinScreenStatus(text) === "review" &&
								inputBoxEmpty(text)
							)
								await typeIntoClaude(
									(input) => electronTrpcClient.terminal.write.mutate(input),
									paneId,
									PLAN_LIMIT_OPENING,
								);
							return;
						}
					}
					// The host has its own plan-limit switch: only the stale key
					// is handled here for its sessions. The restart there runs
					// the host's launch again, with its 401 check on the key.
					const key = remote
						? null
						: planLimitResumeKey(
								card.pane.id,
								transcript.messages.at(-1),
								until,
								Date.now() / 1000,
							);
					// A stale key: restart, and the launch drops it for the plan.
					const badKey = key
						? null
						: invalidKeyResumeKey(card.pane.id, transcript.messages.at(-1));
					if (badKey && !planLimitResumedRef.current.has(badKey)) {
						planLimitResumedRef.current.add(badKey);
						toast.info("Invalid API key - continuing on your plan", {
							description: taskName(card),
						});
						await resumeCardRef.current(card, true, PLAN_LIMIT_OPENING, true);
						return;
					}
					if (remote) return;
					// Not the plan's limit but an API error that passes on its
					// own (a Cloudflare challenge, a 5xx, overloaded): wait a bit
					// and send the turn again, a few times at most.
					const retryKey = key
						? null
						: transientRetryKey(card.pane.id, transcript.messages);
					if (retryKey && !planLimitResumedRef.current.has(retryKey)) {
						planLimitResumedRef.current.add(retryKey);
						await new Promise((done) => setTimeout(done, 30_000));
						if (
							useTabsStore.getState().panes[card.pane.id]?.status !== "failed"
						)
							return;
						toast.info("API error - retrying the turn", {
							description: taskName(card),
						});
						await typeIntoClaude(
							(input) => electronTrpcClient.terminal.write.mutate(input),
							card.pane.id,
							TRANSIENT_RETRY,
						);
						return;
					}
					if (
						!key ||
						planLimitResumedRef.current.has(key) ||
						useTabsStore.getState().panes[card.pane.id]?.status !== "failed"
					)
						return;
					planLimitResumedRef.current.add(key);
					toast.info("Plan limit hit - continuing on your API key", {
						description: taskName(card),
					});
					await resumeCardRef.current(card, true, PLAN_LIMIT_OPENING, true);
				} catch {
					// No transcript yet, or the app is shutting down: leave it.
				} finally {
					planLimitCheckingRef.current.delete(card.pane.id);
				}
			})();
		}
	}, [cardsByStatus, agentPaneIds]);

	// A Claude Code connector (MCP server) that lost its sign-in mid-turn stays
	// broken until the session starts again, since a session loads connector
	// sign-ins at start. When such a turn ends, restart the session once and
	// retry: on the host, after sending it this computer's fresh sign-ins.
	const mcpRestartedRef = useRef(new Set<string>());
	const mcpSeenRef = useRef(new Set<string>());
	useEffect(() => {
		const ended = [...cardsByStatus.values()]
			.flat()
			.filter(
				(c) =>
					(c.pane.status === "review" || c.pane.status === "failed") &&
					!c.pane.odinQueued &&
					agentPaneIds.has(c.pane.id),
			);
		const endedIds = new Set(ended.map((c) => c.pane.id));
		// A session that went back to work is checked again when it next ends.
		for (const id of mcpSeenRef.current)
			if (!endedIds.has(id)) mcpSeenRef.current.delete(id);
		for (const card of ended) {
			if (mcpSeenRef.current.has(card.pane.id)) continue;
			mcpSeenRef.current.add(card.pane.id);
			const sessionId =
				card.pane.claudeSessionId ??
				usePaneMeta.getState().sessionIdByPane[card.pane.id];
			if (!sessionId) continue;
			void (async () => {
				try {
					const transcript =
						await electronTrpcClient.terminal.readClaudeTranscript.query({
							sessionId,
						});
					const key = mcpRestartKey(
						card.pane.id,
						transcript.mcpSignedOut,
						transcript.messages,
					);
					if (!key || mcpRestartedRef.current.has(key)) return;
					mcpRestartedRef.current.add(key);
					const servers =
						transcript.mcpSignedOut?.servers.join(", ") || "A connector";
					toast.info(`${servers} lost its sign-in - restarting the session`, {
						description: taskName(card),
					});
					if (card.pane.odinRemote)
						await electronTrpcClient.remoteHost.refreshTokens
							.mutate()
							.catch(() => {});
					await resumeCardRef.current(card, true, MCP_SIGNED_IN_RETRY, true);
				} catch {
					// No transcript to read: leave that session as it is.
				}
			})();
		}
	}, [cardsByStatus, agentPaneIds]);

	// A Claude sign-in is shared by every session on its side (the host, or
	// this computer), so once one succeeds, the sessions there whose last reply
	// is "Not logged in" restart and retry, without a click each.
	const cardsByStatusRef = useRef(cardsByStatus);
	cardsByStatusRef.current = cardsByStatus;
	const restartingRef = useRef<string[]>([]);
	restartingRef.current = [...resumingPaneIds, ...startingPaneIds];
	useEffect(() => {
		// A session still on its way back from another restart takes no second
		// one: resumeCard drops it, and the session stayed signed out.
		const restart = async (
			card: BoardCard,
			prompt: string | undefined,
			shown: string | false,
		) => {
			const end = Date.now() + 60_000;
			while (restartingRef.current.includes(card.pane.id) && Date.now() < end)
				await new Promise((resolve) => setTimeout(resolve, 500));
			await resumeCardRef.current(card, false, prompt, true, shown);
		};
		const onSignedIn = (event: Event) => {
			const { remote, own } = (event as CustomEvent<ClaudeSignedIn>).detail;
			const onSide = [...cardsByStatusRef.current.values()]
				.flat()
				// A launch in line starts signed in. A Resume in line doesn't retry
				// what failed, so it restarts like the rest.
				.filter(
					(c) =>
						!!c.pane.odinRemote === remote &&
						(!c.pane.odinQueued || isQueuedResume(c.pane.odinQueued)),
				);
			const cards = onSide.filter((c) => c.pane.id !== own?.pane);
			const ownCard = onSide.find((c) => c.pane.id === own?.pane);
			void (async () => {
				// Claude reads its sign-in when it starts, so one that was not
				// stuck reopens too. Never one mid-turn, or one that has ended.
				if (
					ownCard &&
					(own?.retry ||
						(!ownCard.pane.odinQueued &&
							agentPaneIdsRef.current.has(ownCard.pane.id) &&
							useTabsStore.getState().panes[ownCard.pane.id]?.status !==
								"working"))
				)
					void restart(
						ownCard,
						own?.retry ? CLAUDE_SIGNED_IN_RETRY : undefined,
						ownCard.pane.id,
					);
				for (const card of cards) {
					const sessionId =
						card.pane.claudeSessionId ??
						usePaneMeta.getState().sessionIdByPane[card.pane.id];
					if (!sessionId) continue;
					try {
						const { messages } =
							await electronTrpcClient.terminal.readClaudeTranscript.query({
								sessionId,
							});
						const last = messages.at(-1);
						if (last?.role !== "assistant" || !needsClaudeLogin(last.text))
							continue;
						// You stay on the session you are on.
						await restart(card, CLAUDE_SIGNED_IN_RETRY, false);
					} catch {
						// No transcript to read: leave that session as it is.
					}
				}
			})();
		};
		window.addEventListener(CLAUDE_SIGNED_IN_EVENT, onSignedIn);
		return () => window.removeEventListener(CLAUDE_SIGNED_IN_EVENT, onSignedIn);
	}, []);

	const { setPane: setTaskPane } = useMyTasks();

	/**
	 * What the replacement session should start from: the ask the dead card was
	 * still holding. The brief is the only part of that conversation Odin keeps
	 * for itself - Claude's transcript is what went missing - so it is exactly
	 * what makes starting over feel like carrying on.
	 */
	const lostCardPrompt = (card: BoardCard): string => {
		return restartPrompt(
			cardTitle(card),
			card.pane.odinBrief ?? briefByPane[card.pane.id] ?? null,
		);
	};

	/**
	 * Start over on a card whose conversation is gone: a new session, in the same
	 * checkout, carrying the card's identity (person, feed item, tags) so the
	 * board shows the same piece of work rather than an anonymous new one.
	 *
	 * The dead card is left alone - its scrollback is the only record of what
	 * happened, and Done'ing it for you would throw that away.
	 *
	 * `bulk`: one of many from a bulk Resume - you stay where you are.
	 */
	const startOverFromLost = async (
		card: BoardCard,
		rawPrompt: string,
		images: PromptImage[],
		bulk = false,
	) => {
		const prompt = rawPrompt.trim();
		if (!prompt && images.length === 0) return;
		const title = sessionTitle(prompt, cardTitle(card));
		const result = await launch({
			workspaceId: card.workspaceId,
			title,
			description: prompt && prompt !== title ? prompt : null,
			images,
			repoPath: sessionCwd(card.pane) ?? card.repoPath,
			contact: cardContact(card),
			pageId: card.pane.odinPageId ?? null,
			source: card.pane.odinSource,
			tags: card.pane.odinTags,
			brief: prompt,
		});
		if (!result.ok) {
			toast.error(result.error);
			return;
		}
		usePaneMeta.getState().setBrief(result.paneId, prompt || title);
		usePaneMeta.getState().setTitle(result.paneId, title);
		usePaneMeta.getState().setSessionId(result.paneId, result.sessionId);
		// It keeps the lost card's group (and parent role), star and priority.
		useTabsStore.setState((state) => ({
			panes: withPlaceOf(state.panes, card.pane.id, result.paneId),
		}));
		const { release, restore } = useReplyWatch.getState();
		restore(release(card.pane.id), result.paneId);
		// The new card replaces the lost one: left behind, every start-over
		// added a card and the board filled with copies of one task.
		useTabsStore.getState().removePane(card.pane.id);
		// A bulk Resume leaves you where you are: the drawer closes only when
		// it showed the card that just went.
		if (!bulk || drawerCard?.pane.id === card.pane.id) setDrawerCard(null);
		// You asked to carry on: land in the new session, not on the board.
		if (!bulk) usePendingFocus.getState().focus(result.paneId);
		// The title is the prompt's whole first line - often a paragraph - and a
		// toast that long covers the cards under it.
		const shown = title.length > 60 ? `${title.slice(0, 59)}…` : title;
		toast.success(
			`Started over on "${shown}" - no transcript was kept to resume`,
		);
	};

	const terminalWrite = electronTrpc.terminal.write.useMutation();
	const terminalKill = electronTrpc.terminal.kill.useMutation();
	// "Ping me when...": the checks Claude scheduled die with its process. When
	// a watching session's Claude comes back (Resume, a relaunch in its shell),
	// hand it the watch again once its prompt is up. Idle time changes nothing
	// here - only Claude leaving the pane and returning, or a new terminal, does.
	const agentsSeenRef = useRef<ReadonlyMap<string, string | undefined> | null>(
		null,
	);
	useEffect(() => {
		if (!daemonSessions) return;
		const before = agentsSeenRef.current;
		// With each terminal's start: a restart respawns it faster than the
		// poll can see it gone.
		const now = new Map(
			daemonSessions.sessions
				.filter((session) => agentPaneIds.has(session.sessionId))
				.map((session) => [session.sessionId, session.createdAt]),
		);
		agentsSeenRef.current = now;
		const restarted = restartedWatches(
			useReplyWatch.getState().watches,
			before,
			now,
		);
		for (const { paneId, condition, id } of restarted)
			void (async () => {
				for (let waited = 0; waited < 120_000; waited += 2_000) {
					await new Promise((resolve) => setTimeout(resolve, 2_000));
					const screen =
						visibleScreen(paneId) ||
						((await electronTrpcClient.terminal.readScreen
							.query({ paneId })
							.then((result) => result.text)
							.catch(() => null)) ??
							"");
					const status = odinScreenStatus(screen);
					if (status !== "review" && status !== "working") continue;
					await typeIntoClaude(
						(input) => electronTrpcClient.terminal.write.mutate(input),
						paneId,
						resumeWatchPrompt(condition, id),
					);
					return;
				}
			})();
	}, [agentPaneIds, daemonSessions]);
	/**
	 * Park a card by dragging it to Idle. Idle is the only drop target: the other
	 * columns describe what the agent is actually doing, and dragging a card
	 * can't make that true. A running turn is interrupted first (Ctrl+C) - a card
	 * sitting in Idle while its agent works would be a lie.
	 *
	 * Returns the undo and leaves the toast to the caller: a single Park says
	 * so itself, and many rows at once say it once for the lot.
	 */
	const parkCardQuietly = async (card: BoardCard) => {
		const before = {
			// An interrupted turn can't be un-interrupted: back as a stopped session.
			status: card.pane.status === "working" ? "idle" : card.pane.status,
			odinParked: card.pane.odinParked,
		};
		const undo = pushUndo(() =>
			useTabsStore.setState((state) =>
				state.panes[card.pane.id]
					? {
							panes: {
								...state.panes,
								[card.pane.id]: { ...state.panes[card.pane.id], ...before },
							},
						}
					: state,
			),
		);
		if (card.pane.status === "working") {
			await interruptClaude(
				terminalWrite.mutateAsync,
				utils.client.terminal.readScreen.query,
				card.pane.id,
			).catch(() => {});
		}
		useTabsStore.setState((state) => ({
			panes: {
				...state.panes,
				[card.pane.id]: {
					...state.panes[card.pane.id],
					status: "idle",
					odinParked: true,
				},
			},
		}));
		return undo;
	};
	const parkCard = async (card: BoardCard) => {
		const undo = await parkCardQuietly(card);
		toast.success("Parked in Idle - session still open", undoAction(undo));
	};

	const setPriority = (paneId: string, priority?: SessionPriority) =>
		useTabsStore.setState((state) => {
			const current = state.panes[paneId];
			if (!current) return state;
			// Cleared means the key is gone, not stored as undefined.
			const { odinPriority: _, ...pane } = current;
			return {
				panes: {
					...state.panes,
					[paneId]: priority ? { ...pane, odinPriority: priority } : pane,
				},
			};
		});

	// Session groups live on the panes (shared/session-group.ts), so they
	// persist with the session state like the star and priority.
	const updatePanes = (update: (current: typeof panes) => typeof panes) => {
		useTabsStore.setState((state) => {
			const next = update(state.panes);
			return next === state.panes ? state : { panes: next };
		});
	};
	const groups = useMemo(() => listGroups(panes), [panes]);

	const toggleKeepAwake = (paneId: string) =>
		useTabsStore.setState((state) => ({
			panes: {
				...state.panes,
				[paneId]: {
					...state.panes[paneId],
					odinKeepAwake: !state.panes[paneId]?.odinKeepAwake,
				},
			},
		}));

	const toggleSlackSend = (paneId: string) => {
		const pane = useTabsStore.getState().panes[paneId];
		if (!pane) return;
		const on = !pane.odinSlackSend;
		useTabsStore.setState((state) => ({
			panes: {
				...state.panes,
				[paneId]: { ...state.panes[paneId], odinSlackSend: on || undefined },
			},
		}));
		toast(
			!on
				? "This session only drafts Slack messages again"
				: pane.odinRemote
					? "This session can send Slack messages once it restarts on the host (right-click > More > Restart)"
					: "This session can send Slack messages now",
		);
	};

	const toggleStar = (paneId: string) =>
		useTabsStore.setState((state) => ({
			panes: {
				...state.panes,
				[paneId]: {
					...state.panes[paneId],
					odinStarred: !state.panes[paneId]?.odinStarred,
				},
			},
		}));

	/**
	 * Done = end it and off the board. removePane kills the PTY and drops the
	 * pane (and its tab, when it's the only one). There used to be a separate
	 * Kill button; it did the same thing minus the cleanup - the card left the
	 * board either way and the orphaned pane/tab stayed behind forever. Session
	 * History resumes finished sessions from Claude's transcripts on disk, so
	 * keeping the dead pane bought nothing. To stop an agent without ending the
	 * session, drag the card to Idle (Park) instead.
	 */
	const markDone = (card: BoardCard, put: PutAway = toDone) => {
		const undo = put.end(card);
		// Another row ending leaves the session on screen where it is.
		setDrawerCard((open) => (open?.pane.id === card.pane.id ? null : open));
		toast.success(put.message(card), undoAction(undo));
	};

	// The drawer's Done stays in the drawer: the next session opens and the
	// finished row fades out of the side list before it ends.
	const [leavingPaneId, setLeavingPaneId] = useState<string | null>(null);
	const switchRow = (card: BoardCard, isChild = false) => (
		<SwitchRow
			key={card.pane.id}
			card={card}
			actions={cardActions}
			title={cardTitle(card)}
			contact={cardContact(card)}
			age={statusAt(card) ? formatRelativeTime(statusAt(card)) : null}
			isChild={isChild}
			hostState={hostStateOf(card.pane.id)}
			picked={pickedIds.has(card.pane.id)}
			showTicks={showTicks}
			canExtend={pickedRowIds.length > 0}
			min={isSwitchListMin}
			leaving={card.pane.id === leavingPaneId}
			open={card.pane.id === drawerCard?.pane.id}
		/>
	);
	const markDoneInDrawer = (card: BoardCard, put: PutAway = toDone) => {
		const at = switchCards.findIndex((c) => c.pane.id === card.pane.id);
		const next = switchCards[at + 1] ?? switchCards[at - 1];
		if (!next) return markDone(card, put);
		setLeavingPaneId(card.pane.id);
		openDrawer(next);
		setTimeout(() => {
			const undo = put.end(card);
			setLeavingPaneId(null);
			toast.success(put.message(card), undoAction(undo));
		}, 450);
	};

	/**
	 * Done, undoable: the PTY dies with the pane, so undo resumes the same
	 * conversation (`claude --resume`) into a fresh pane, like Task History.
	 */
	// Every row, not just All's queue: a started Slack row has left the queue,
	// and missing it here left it un-Done - back as new after a Slack reconnect.
	const allTasks = useSearchableItems();
	const { set: setRowDone, isDone } = useDone();
	// A session that found its ask already settled says so on its reply's
	// first line ("DROPPED: <why>"): its feed row is dropped with that line as
	// the reason, as a Review sweep's DROP would be. Once per reply, so an Undo
	// stays undone until the session says it again.
	const dropTask = useDropTask();
	// biome-ignore lint/correctness/useExhaustiveDependencies: selfDropKey stands for selfDrops
	useEffect(() => {
		for (const { paneId, why, reply } of selfDrops) {
			if (selfDroppedReplies.has(reply)) continue;
			const pane = panes[paneId];
			const row = pane && rowOfPane(allTasks, pane);
			// Its feed hasn't loaded yet: the next render tries again.
			if (!row) continue;
			selfDroppedReplies.add(reply);
			if (!isDone(row)) void dropTask({ ...droppedByHand(row), evidence: why });
		}
	}, [selfDropKey, allTasks]);
	const endCard = (card: BoardCard) => {
		const sessionId =
			card.pane.claudeSessionId ??
			usePaneMeta.getState().sessionIdByPane[card.pane.id];
		const cwd = sessionCwd(card.pane) ?? card.repoPath;
		const title = cardTitle(card);
		const brief = usePaneMeta.getState().briefByPane[card.pane.id];
		// The feed row this session was started on is finished with it - unless
		// another session on the same task is still open.
		const found = rowOfPane(allTasks, card.pane);
		const row =
			found &&
			rowFinishedWith(
				Object.values(useTabsStore.getState().panes),
				card.pane.id,
				found,
				allTasks,
			)
				? found
				: undefined;
		if (row) setRowDone(row, true);
		endSession(card.pane.id);
		if (!sessionId) return;
		// How I rewrote its Slack drafts before sending them teaches Your voice.
		void utils.client.voice.learnFromSession
			.mutate({ sessionId })
			.catch(() => {});
		return pushUndo(async () => {
			if (row) setRowDone(row, false);
			// Not Done any more: its worktree stays, or comes back if an hour
			// passed and the pruner removed it.
			await utils.client.repos.reviveSessionWorktree
				.mutate({ path: cwd, sessionId })
				.catch(() => {});
			const result = await launch({
				workspaceId: card.workspaceId,
				title,
				description: null,
				resumeSessionId: sessionId,
				repoPath: cwd,
				brief,
			});
			if (!result.ok) return void toast.error(result.error);
			// The resumed session is the task's again, whatever its name says.
			if (found?.source === "Tasks")
				setTaskPane(found.launch.key, result.paneId);
			// Undoing Remind me: it's back now, no need to ping about it later.
			useReminders.getState().clear(REMIND_PREFIX + sessionId);
			toast.success(`Back on the board - ${title.slice(0, 50)}`);
		});
	};

	/**
	 * Move to Docs: off the board like Done - the task it was started on is
	 * finished with it - but kept under Docs, where its title reads the
	 * transcript and Back to board resumes it. Undo brings the card back and
	 * takes it off Docs.
	 */
	const endCardToDocs = (card: BoardCard) => {
		const sessionId = claudeSessionIdOf(card);
		if (!sessionId) {
			toast.error("This session has no conversation yet - nothing to keep");
			return;
		}
		const key = sessionDocKey(sessionId);
		const row = {
			title: cardTitle(card),
			source: "session",
			url: null,
			reading: true,
			cwd: sessionCwd(card.pane) ?? card.repoPath,
		};
		const undo = endCard(card);
		useDoneStore.getState().setDone(key, row);
		// Stacked over endCard's own revert, so one ⌘Z does both.
		return pushUndo(() => {
			useDoneStore.getState().setDone(key, null);
			undo?.();
		});
	};
	/** How a card leaves the board: Done, or Move to Docs. */
	type PutAway = {
		end: (card: BoardCard) => (() => void) | undefined;
		message: (card: BoardCard) => string;
	};
	const toDone: PutAway = {
		end: endCard,
		message: (card) =>
			`Done - ${cardTitle(card).slice(0, 50)} removed from board`,
	};
	const toDocs: PutAway = {
		end: endCardToDocs,
		message: (card) => `Moved to Docs - ${cardTitle(card).slice(0, 50)}`,
	};
	// A schedule's run that finished with nothing for you leaves the board by
	// itself, with Undo on the toast. Once per pane, so an Undo sticks. The
	// open session is left alone until you close it.
	// biome-ignore lint/correctness/useExhaustiveDependencies: autoDoneKey stands for the cards
	useEffect(() => {
		if (!autoDoneKey) return;
		for (const paneId of autoDoneKey.split(",")) {
			if (autoDoneRuns.has(paneId) || paneId === drawerCard?.pane.id) continue;
			const card = [...cardsByStatus.values()]
				.flat()
				.find((c) => c.pane.id === paneId);
			if (!card) continue;
			autoDoneRuns.add(paneId);
			toast.success(
				`Done - ${cardTitle(card)} finished`,
				undoAction(endCard(card)),
			);
		}
	}, [autoDoneKey, drawerCard?.pane.id]);

	const undoStack = useRef<(() => void)[]>([]);
	/** Stack `revert` for ⌘Z; returns the one-shot undo for this action's toast. */
	const pushUndo = (revert: () => unknown) => {
		const undo = () => {
			const at = undoStack.current.indexOf(undo);
			if (at === -1) return; // already undone
			undoStack.current.splice(at, 1);
			void revert();
		};
		undoStack.current.push(undo);
		return undo;
	};
	const undoLast = () => {
		const last = undoStack.current.at(-1);
		if (!last) return void toast.info("Nothing to undo");
		last();
	};
	const undoAction = (undo?: () => void) =>
		undo && { action: { label: "Undo", onClick: undo } };
	// Text boxes and terminals (xterm's input is a textarea) keep their own ⌘Z.
	useHotkey("ODIN_BOARD_UNDO", undoLast, {
		enableOnFormTags: false,
		enableOnContentEditable: false,
	});
	// ⌘⌥↑/↓ walk the drawer's session list as shown, Idle rows included once
	// the group is open; stops at either end.
	const stepSession = (step: 1 | -1) => {
		if (!drawerCard) return;
		const at = switchRows.findIndex(
			(card) => card.pane.id === drawerCard.pane.id,
		);
		const card = switchRows[at + step];
		if (card) openDrawer(card);
	};
	// Today: every open session in plain words, grouped by where it stands.
	// Opens by itself once a day, the first time the board has work on it.
	const [todayShown, setTodayShown] = useState<"today" | null>(null);
	const todayOpen = todayShown === "today";
	drawerViewRef.current = todayOpen ? "today" : "list";
	const drawerFraction = drawerFractions[drawerViewRef.current];
	const drawerWidth = `max(${MIN_DRAWER_W}px, calc((100vw - ${RAIL_W}px) * ${drawerFraction}))`;
	// The drawer's list of the other sessions, with 2 or more in flight. Not
	// beside Today: the page is the list there.
	const showSwitchList =
		!todayOpen && switchCards.length + idleSwitchCards.length > 1;
	const todayCards: TodayCard[] = [...cardsByStatus.values()]
		.flat()
		.map((card) => {
			const pane = card.pane;
			const sessionId =
				pane.claudeSessionId ?? sessionIdByPane[pane.id] ?? null;
			const asks = card.status === "permission" || card.status === "review";
			const call = asks ? catchUpSuggestionOf(card).kind : null;
			return {
				paneId: pane.id,
				title: cardTitle(card),
				sessionId,
				status: sessionId ? (briefStatus[sessionId] ?? null) : null,
				starred: !!pane.odinStarred,
				signals: {
					column: card.status,
					queued: !!pane.odinQueued,
					parked: !!pane.odinParked,
					waitingOn:
						card.status === "idle" && watchByPane.get(pane.id) === "waiting"
							? "a reply (Ping me is on)"
							: null,
					almostDone: call === "merge" || call === "done",
					urgency: urgencyByPane.get(pane.id) ?? null,
				},
				facts: todayOpen ? <TodayFacts card={card} /> : undefined,
				blockers: blockersByPane.get(pane.id),
			};
		});
	const todayEnabled = useTodayOverview((s) => s.enabled);
	const todayLastShown = useTodayOverview((s) => s.lastShown);
	const todayCount = todayCards.length;
	// Odin left open overnight: a new day must re-run the check below.
	const [today, setToday] = useState(() => dayOf(Date.now()));
	useEffect(() => {
		const id = setInterval(() => setToday(dayOf(Date.now())), 60_000);
		return () => clearInterval(id);
	}, []);
	useEffect(() => {
		if (
			!shouldShowToday({
				enabled: todayEnabled,
				lastShown: todayLastShown,
				today,
				count: todayCount,
			})
		)
			return;
		useTodayOverview.getState().markShown(today);
		setTodayShown((shown) => shown ?? "today");
	}, [today, todayEnabled, todayLastShown, todayCount]);
	const cardById = (paneId: string) =>
		[...cardsByStatus.values()].flat().find((card) => card.pane.id === paneId);
	// The top bar (layout.tsx) owns the slot; it mounts before this page.
	const [viewToggleSlot, setViewToggleSlot] = useState<HTMLElement | null>(
		null,
	);
	useEffect(() => {
		setViewToggleSlot(document.getElementById(VIEW_TOGGLE_SLOT_ID));
	}, []);
	// The drawer + session list without hunting for a card: needs-you first.
	const openSessions = () => {
		const [first] = switchCards;
		if (!first) return void toast.info("No sessions in flight");
		openDrawer(first);
	};
	const { text: openSessionsKey } = useHotkey(
		"ODIN_OPEN_SESSIONS",
		() => {
			setTodayShown(null);
			if (!drawerCard) openSessions();
		},
		{ enableOnFormTags: false, enableOnContentEditable: false },
	);
	const { text: prevSessionKey } = useHotkey("PREV_SESSION", () =>
		stepSession(-1),
	);
	const { text: nextSessionKey } = useHotkey("NEXT_SESSION", () =>
		stepSession(1),
	);
	const toggleBrief = () => setIsBriefOpen((open) => !open);
	const { text: toggleBriefKey } = useHotkey("TOGGLE_BRIEF", () => {
		if (drawerCard) toggleBrief();
	});
	const toggleAgents = () => {
		setIsShellOpen(false);
		setIsDiffOpen(false);
		closeHostScreen();
		setIsAgentsOpen((open) => !open);
	};
	const toggleDiff = () => {
		setIsShellOpen(false);
		setIsAgentsOpen(false);
		closeHostScreen();
		setIsDiffOpen((open) => !open);
	};
	const toggleShell = (card: BoardCard) =>
		isShellOpen ? setIsShellOpen(false) : openShell(card);
	const sessionInDrawer =
		drawerCard?.pane.type === "terminal" ? drawerCard : null;
	useHotkey("TOGGLE_AGENTS", () => {
		if (sessionInDrawer) toggleAgents();
	});
	useHotkey("TOGGLE_DIFF", () => {
		if (sessionInDrawer) toggleDiff();
	});
	useHotkey("TOGGLE_SHELL", () => {
		if (sessionInDrawer) toggleShell(sessionInDrawer);
	});

	// Done as you press it: a session with unticked My notes to-dos asks first.
	const guardCards = (cards: BoardCard[], proceed: () => void) =>
		guardDone(
			cards.map((card) => ({ paneId: card.pane.id, title: cardTitle(card) })),
			proceed,
		);
	// "" when the stop is unassigned in Settings -> Keyboard.
	const stopDisplay = useHotkeyDisplay("STOP_TURN").text;
	const stopKeys = useBinding("STOP_TURN") ? stopDisplay : "";

	// Done from wherever the card is: the open session moves the drawer on,
	// another row in the drawer's list leaves the drawer where it is.
	const doneAnywhere = (card: BoardCard, put: PutAway = toDone) => {
		if (card.pane.id === drawerCard?.pane.id)
			return markDoneInDrawer(card, put);
		if (!drawerCard) return markDone(card, put);
		toast.success(put.message(card), undoAction(put.end(card)));
	};
	// The ticked rows of the drawer's session list, acted on together: one
	// toast for the lot, and one Undo that puts every session back.
	const resumablePicked = resumable(pickedCards, agentPaneIds);
	const parkablePicked = parkable(pickedCards);
	const sessions = (n: number) => `${n} ${n === 1 ? "session" : "sessions"}`;
	/**
	 * A ticked row still in line - a launch held back, or a Resume that an
	 * earlier bulk Resume parked. Its gate is read now: open, it starts (on
	 * the host when it is bound there); shut, it keeps its place with the
	 * reason it waits on today. The card's own ▶ Start now skips the gate; a
	 * dozen ticked rows must not. A start that fails says why, so the row
	 * doesn't just sit there.
	 */
	const startPickedQueued = async (card: BoardCard) => {
		const pane = useTabsStore.getState().panes[card.pane.id];
		if (!pane?.odinQueued || resumingPaneIds.includes(pane.id)) return;
		setResumingPaneIds((ids) => [...ids, pane.id]);
		try {
			const blocker = await resumeBlocker(pane, sessionCwd(pane));
			if (blocker) {
				useTabsStore.setState((state) => {
					const current = state.panes[pane.id];
					if (!current?.odinQueued) return {};
					return {
						panes: {
							...state.panes,
							[pane.id]: {
								...current,
								odinQueued: { ...current.odinQueued, reason: blocker },
							},
						},
					};
				});
				return;
			}
			await startQueuedPane(utils.client, pane);
			void utils.terminal.listDaemonSessions.invalidate();
		} catch (error) {
			toast.error(error instanceof Error ? error.message : String(error));
		} finally {
			setResumingPaneIds((ids) => ids.filter((id) => id !== pane.id));
		}
	};
	const resumePicked = () => {
		// A beat apart, not all at once: each Resume spawns a Claude, and a
		// dozen spawning in the same instant stalls the Mac and the daemon.
		// Each one passes the launch gate too, so past the first few they wait
		// in Queued and the queue starts them as there's room. A row already
		// in line goes the same way rather than being skipped: resumeCard
		// leaves queued cards alone, which made a bulk Resume over them do
		// nothing while its toast said otherwise. So did a row whose
		// conversation is gone: "bulk" has resumeCard start it over from its
		// brief.
		resumablePicked.forEach((card, i) => {
			setTimeout(() => {
				void (card.pane.odinQueued
					? startPickedQueued(card)
					: resumeCard(card, "bulk"));
			}, i * 300);
		});
		const inLine = resumablePicked.filter((card) => card.pane.odinQueued);
		toast.success(
			`Resuming ${sessions(resumablePicked.length)}`,
			inLine.length
				? {
						description: `${sessions(inLine.length)} in line start as soon as the gate allows`,
					}
				: undefined,
		);
		clearPicked();
	};
	const finishPicked = () => {
		const undos = pickedCards
			.map((card) => toDone.end(card))
			.filter((undo): undo is () => void => undo !== undefined);
		// The session on screen was among them: on to the next row, or close.
		if (pickedCards.some((card) => card.pane.id === drawerCard?.pane.id)) {
			const next = switchRows.find((card) => !pickedIds.has(card.pane.id));
			if (next) openDrawer(next);
			else setDrawerCard(null);
		}
		toast.success(
			`Done - ${sessions(pickedCards.length)} removed from board`,
			undoAction(
				undos.length
					? () => {
							for (const undo of undos) undo();
						}
					: undefined,
			),
		);
		clearPicked();
	};
	const parkPicked = async () => {
		const cards = parkablePicked;
		clearPicked();
		const undos = await Promise.all(cards.map(parkCardQuietly));
		toast.success(
			`Parked ${sessions(cards.length)} in Idle - still open`,
			undoAction(() => {
				for (const undo of undos) undo();
			}),
		);
	};
	/**
	 * Merge: one new session carries every given session on as one task - the
	 * ticked rows, or a card and the one it looks like a duplicate of. Its
	 * prompt holds each one's ask, status and transcript; it starts in the
	 * first row's checkout, and the merged rows go to Done (Undo brings them
	 * back).
	 */
	const mergeCards = async (cards: BoardCard[]) => {
		const [first] = cards;
		if (!first || cards.length < 2) return;
		const parts = cards.map((card) => {
			const sessionId =
				card.pane.claudeSessionId ?? sessionIdByPane[card.pane.id];
			return {
				title: cardTitle(card),
				brief: card.pane.odinBrief ?? briefByPane[card.pane.id] ?? null,
				sessionId,
				status: sessionId ? briefStatus[sessionId] : undefined,
				cwd: sessionCwd(card.pane) ?? card.repoPath,
			};
		});
		// The merged rows go to Done now, not after the slow part of the launch:
		// left up, they could be ticked and merged again into a duplicate.
		const undos = cards
			.map((card) => toDone.end(card))
			.filter((undo): undo is () => void => undo !== undefined);
		const undoAll = () => {
			for (const undo of undos) undo();
		};
		const prompt = mergePrompt(await withTranscripts(parts));
		const title = sessionTitle(prompt, cardTitle(first));
		const result = await launch({
			key: `merge:${cards
				.map((card) => card.pane.id)
				.sort()
				.join(",")}`,
			workspaceId: first.workspaceId,
			title,
			description: prompt,
			images: [],
			repoPath: sessionCwd(first.pane) ?? first.repoPath,
			contact: cardContact(first),
			pageId: first.pane.odinPageId ?? null,
			source: first.pane.odinSource,
			tags: [...new Set(cards.flatMap((card) => card.pane.odinTags ?? []))],
			brief: prompt,
		});
		if (!result.ok) {
			undoAll();
			toast.error(result.error);
			return;
		}
		usePaneMeta.getState().setBrief(result.paneId, prompt);
		usePaneMeta.getState().setTitle(result.paneId, title);
		usePaneMeta.getState().setSessionId(result.paneId, result.sessionId);
		usePendingFocus.getState().focus(result.paneId);
		toast.success(
			`Merged ${sessions(cards.length)} into one`,
			undoAction(undos.length ? undoAll : undefined),
		);
	};
	const liveCard = (paneId: string | undefined) =>
		paneId
			? [...cardsByStatus.values()].flat().find((c) => c.pane.id === paneId)
			: undefined;
	const tagMenuCard = liveCard(tagMenu?.paneId);
	// drawerCard is the card as it was opened; its column is the board's now.

	/** Done now; on `day` it pings and waits above the columns to be resumed. */
	// What "Ping me" watches for the right-clicked session.
	const tagMenuWatchKeys = useSessionWatchKeys(tagMenuCard);
	const drawerWatchKeys = useSessionWatchKeys(drawerCard ?? undefined);

	// Cards are memoized, so they get one stable set of handlers that always
	// call this render's versions.
	const cardActionsRef = useRef<CardActions | null>(null);
	const [cardActions] = useState<CardActions>(() => ({
		openDrawer: (card) => cardActionsRef.current?.openDrawer(card),
		setDragOverIdle: (over) => cardActionsRef.current?.setDragOverIdle(over),
		setTagMenu: (at) => cardActionsRef.current?.setTagMenu(at),
		toggleStar: (paneId) => cardActionsRef.current?.toggleStar(paneId),
		markDone: (card) => cardActionsRef.current?.markDone(card),
		doneInList: (card) => cardActionsRef.current?.doneInList(card),
		endCard: (card) => cardActionsRef.current?.endCard(card),
		mergeCards: (cards) => cardActionsRef.current?.mergeCards(cards),
		remindMe: (card, day, at) =>
			cardActionsRef.current?.remindMe(card, day, at),
		resumeCard: async (card) => cardActionsRef.current?.resumeCard(card),
		cardTitle: (card) => cardActionsRef.current?.cardTitle(card) ?? "",
		tickRow: (paneId, shift) => cardActionsRef.current?.tickRow(paneId, shift),
		openPane: (paneId) => cardActionsRef.current?.openPane(paneId),
		paneTitle: (paneId) => cardActionsRef.current?.paneTitle(paneId) ?? "",
	}));
	const remindMe = (card: BoardCard, day: string, at?: string) => {
		const sessionId =
			card.pane.claudeSessionId ??
			usePaneMeta.getState().sessionIdByPane[card.pane.id];
		const cwd = sessionCwd(card.pane) ?? card.repoPath;
		if (!sessionId || !cwd) {
			toast.error(
				"This session has no conversation id - can't resume it later",
			);
			return;
		}
		const title = cardTitle(card);
		remindSession(
			{
				sessionId,
				cwd,
				title,
				brief: usePaneMeta.getState().briefByPane[card.pane.id],
			},
			day,
			at,
		);
		doneAnywhere(card);
		toast.success(
			`Reminding you ${at ? `today at ${at}` : day} - ${title.slice(0, 50)}`,
		);
	};
	const pingWhen = (card: BoardCard, condition: string) => {
		const paneId = card.pane.id;
		const id = useReplyWatch
			.getState()
			.watchFor(condition, cardTitle(card), paneId);
		void typeIntoClaude(
			terminalWrite.mutateAsync,
			paneId,
			conditionPrompt(condition, id),
		).then(() => toast.success("Odin pings you when it happens"));
	};
	/** The ping choices the session menu and the drawer's Ping me when... share. */
	const pingOptions = (
		paneId: string,
		card: BoardCard | undefined,
		keys: string[],
	): PingOptions => ({
		// Ping me's own watches: a "Ping me when..." isn't Ping me being on.
		watching: Object.entries(watches).some(
			([key, w]) => w.paneId === paneId && !key.startsWith(WHEN),
		),
		watchWhat: [
			...new Set(
				keys.map((k) => (k.startsWith("pr:") ? "approval" : "replies")),
			),
		].join(" and "),
		onWatch: () => card && toggleWatch(keys, cardTitle(card), paneId),
		watchingForWhat: watchConditions(watches, paneId),
		onStopWatchFor: hasWatchFor(watches, paneId)
			? () => {
					const conditions = watchConditions(watches, paneId);
					useReplyWatch.getState().stopWatchFor(paneId);
					// A running Claude still has checks scheduled; a stopped one
					// has none left, and its re-arm only fires for a live watch.
					// A watch that already fired has nothing left to cancel.
					if (conditions.length && agentPaneIds.has(paneId))
						void typeIntoClaude(
							terminalWrite.mutateAsync,
							paneId,
							stopWatchPrompt(conditions),
						).then(() => toast.success("Stopped watching"));
					else toast.success("Stopped watching");
				}
			: undefined,
	});
	cardActionsRef.current = {
		openDrawer,
		setDragOverIdle,
		setTagMenu,
		toggleStar,
		markDone: (card) => guardCards([card], () => markDone(card)),
		doneInList: (card) => guardCards([card], () => doneAnywhere(card)),
		endCard: (card) => {
			setDrawerCard((open) => (open?.pane.id === card.pane.id ? null : open));
			return endCard(card);
		},
		mergeCards: (cards) => void mergeCards(cards),
		remindMe,
		resumeCard: async (card) => {
			await resumeCard(card);
		},
		cardTitle,
		tickRow,
		openPane: (paneId) => {
			const card = cardOfPane(paneId);
			if (card) openDrawer(card);
		},
		paneTitle: (paneId) => {
			const card = cardOfPane(paneId);
			return card
				? cardTitle(card)
				: (panes[paneId]?.odinTaskTitle ?? panes[paneId]?.name ?? "");
		},
	};

	// The drawer's title row: name, chips, status, star and the Diff, Shell
	// and Brief toggles. It sits inside the session column, not across the
	// whole drawer, so the Sessions list runs the drawer's full height.
	// Everything is one flex row: when the column is narrow the name and
	// the folder pill truncate with an ellipsis, while the status, the star
	// and the toggles keep their full width. Chips used to sit in their own
	// overflow-hidden group, which clipped its tail (the status and the
	// star) instead. A narrow row drops the person chip and the folder pill
	// (the title's tooltip names both) rather than crushing the name to
	// "rea…" and them to a bare dot and a "d".
	const drawerHeader = drawerCard && (
		// h-10 matches SessionBrief's header beside it, so the two bottom borders meet.
		<div className="@container flex h-10 shrink-0 items-center border-b border-border px-4">
			<div className="flex min-w-0 flex-1 items-center gap-2 whitespace-nowrap">
				{renameDraft === null ? (
					<button
						type="button"
						title={[
							cardTitle(drawerCard),
							cardContact(drawerCard) && `With ${cardContact(drawerCard)}`,
							sessionCwd(drawerCard.pane) &&
								`In ${sessionCwd(drawerCard.pane)}`,
							"Click to rename this session",
						]
							.filter(Boolean)
							.join("\n")}
						onClick={() => setRenameDraft(cardTitle(drawerCard))}
						className="min-w-0 truncate text-left text-sm font-semibold hover:text-primary"
					>
						{cardTitle(drawerCard)}
					</button>
				) : (
					<input
						// Focus on mount without the autoFocus attribute the a11y
						// lint flags - same trick as TagMenu's input.
						ref={(element) => element?.focus()}
						value={renameDraft}
						onChange={(event) => setRenameDraft(event.target.value)}
						onBlur={() => renamePane(drawerCard.pane.id, renameDraft)}
						onKeyDown={(event) => {
							if (event.key === "Enter")
								renamePane(drawerCard.pane.id, renameDraft);
						}}
						className="min-w-0 flex-1 rounded-md border border-primary bg-background px-2 py-1 text-sm font-semibold text-foreground outline-none"
					/>
				)}
				{cardContact(drawerCard) && (
					<PersonChip
						name={cardContact(drawerCard) as string}
						className="max-@2xl:hidden"
					/>
				)}
				{drawerLink && (
					<button
						type="button"
						title={drawerLink.url}
						onClick={() => openUrl(drawerLink.url)}
						className={cn(
							// Shrinks with the title: a long link must not push the toggles off the row.
							"min-w-0 truncate rounded-[5px] px-[7px] text-[11px] font-medium hover:underline",
							PILL.brand,
						)}
					>
						{drawerLink.label} ↗
					</button>
				)}
				<WatchPill
					paneId={drawerCard.pane.id}
					onStop={() =>
						pingOptions(
							drawerCard.pane.id,
							drawerCard,
							drawerWatchKeys,
						).onStopWatchFor?.()
					}
				/>
				{sessionCwd(drawerCard.pane) && (
					<span
						title={sessionCwd(drawerCard.pane)}
						className="min-w-0 truncate rounded-[5px] bg-secondary px-[7px] text-[11px] text-muted-foreground max-@3xl:hidden"
					>
						{sessionCwd(drawerCard.pane)?.split("/").slice(-1)[0]}
					</span>
				)}
				<span className="shrink-0 rounded-[5px] bg-secondary px-[7px] text-[11px] text-muted-foreground">
					{PANE_STATUS[drawerCard.status].label}
				</span>
				<button
					type="button"
					title={drawerStarred ? "Unstar" : "Star - pin to the top"}
					aria-label={drawerStarred ? "Unstar" : "Star"}
					aria-pressed={drawerStarred}
					onClick={() => toggleStar(drawerCard.pane.id)}
					className="shrink-0 rounded-[5px] px-1 text-[13px] text-attention hover:bg-attention/15"
				>
					{drawerStarred ? "★" : "☆"}
				</button>
				{/* Where this session runs - this computer, or which host of the cluster: in the tooltip. */}
				<span className="mr-auto flex shrink-0 items-center">
					<HostMark
						paneId={drawerCard.pane.id}
						state={hostStateOf(drawerCard.pane.id)}
						showLocal
					/>
				</span>
				{hostScreen && (
					<button
						type="button"
						aria-label={
							hostLink ? `▣ View - ${HOST_LINK_LABEL[hostLink]}` : undefined
						}
						title={
							hostLink
								? `${HOST_LINK_LABEL[hostLink]} - the app this session runs on its host`
								: "Show the app this session runs on its host"
						}
						onClick={() => {
							if (isViewOpen) return closeHostScreen();
							setIsShellOpen(false);
							setIsDiffOpen(false);
							setIsAgentsOpen(false);
							openHostScreen(drawerCard.pane.id);
						}}
						className={cn(
							"shrink-0 rounded-md px-2 py-1 text-xs font-semibold",
							isViewOpen
								? "bg-primary/15 text-primary"
								: "bg-secondary text-muted-foreground hover:text-foreground",
						)}
					>
						▣ View
						{hostLink && (
							<span
								aria-hidden
								className={cn(
									"ml-1.5 inline-block size-1.5 rounded-full align-middle",
									HOST_LINK_DOT[hostLink],
								)}
							/>
						)}
					</button>
				)}
				{/* View and Agents come and go, so they sit left of Diff: Diff, Shell
				    and Brief keep their place. */}
				{drawerCard.pane.type === "terminal" && (
					<DrawerAgentsButton
						card={drawerCard}
						alive={agentPaneIds.has(drawerCard.pane.id)}
						open={isAgentsOpen}
						onClick={toggleAgents}
					/>
				)}
				{drawerCard.pane.type === "terminal" && (
					<button
						type="button"
						title="Show what this session changed (git diff)"
						onClick={toggleDiff}
						className={cn(
							"flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold",
							isDiffOpen
								? "bg-primary/15 text-primary"
								: "bg-secondary text-muted-foreground hover:text-foreground",
						)}
					>
						<DiffIcon className="size-3.5" />
						Diff
					</button>
				)}
				{drawerCard.pane.type === "terminal" && (
					// One control: the shell, and - once it's open - where it is.
					<div className="flex shrink-0 items-stretch">
						<button
							type="button"
							title={
								shellRunning
									? "This session already has a shell running - reattach to it"
									: drawerShell
										? "This session's shell is disconnected - open it to start a new one"
										: "Open a shell in this session's checkout"
							}
							onClick={() => toggleShell(drawerCard)}
							className={cn(
								"flex items-center gap-1.5 px-2 py-1 text-xs font-semibold",
								isShellOpen && drawerShell ? "rounded-l-md" : "rounded-md",
								isShellOpen
									? "bg-primary/15 text-primary"
									: "bg-secondary text-muted-foreground hover:text-foreground",
							)}
						>
							<LuTerminal className="size-3.5" />
							Shell
							{drawerShell && (
								<ShellDot
									card={drawerCard}
									shell={drawerShell}
									alive={shellRunning}
								/>
							)}
						</button>
						{isShellOpen && drawerShell && (
							<ShellPlaceMenu
								card={drawerCard}
								shell={drawerShell}
								shells={[
									...(shellPaneOf(drawerCard)
										? [["", shellPaneOf(drawerCard) as Pane] as const]
										: []),
									...drawerNamedShells,
								]}
								onSelectShell={(name) => setShellName(name || null)}
								onOpenInVsCode={(dir) => void openInVsCode(drawerCard, dir)}
								onOpenOnHost={() => void openOnHostInVsCode(drawerCard)}
							/>
						)}
					</div>
				)}
				<button
					type="button"
					title={`Toggle the session brief (${toggleBriefKey})`}
					onClick={toggleBrief}
					className={cn(
						"flex shrink-0 items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold",
						isBriefOpen
							? "bg-primary/15 text-primary"
							: "bg-secondary text-muted-foreground hover:text-foreground",
					)}
				>
					<LuInfo className="size-3.5" />
					Brief
				</button>
				<button
					type="button"
					title="Toggle full width"
					onClick={() =>
						setDrawerFraction((fraction) => (fraction < 1 ? 1 : 0.6))
					}
					className="shrink-0 rounded-md bg-secondary px-2 py-1 text-xs font-semibold text-muted-foreground hover:text-foreground"
				>
					⛶
				</button>
			</div>
		</div>
	);

	return (
		<div
			className={cn(
				"flex h-full flex-col pl-(--next-w)",
				isNextOpen ? "[--next-w:clamp(220px,22vw,320px)]" : "[--next-w:36px]",
			)}
		>
			{/* Beside the whole board, header included: what to start next is not a
			    session status, so it must not read as one more column. */}
			{isNextOpen ? (
				<NextInLine onFold={toggleNext} />
			) : (
				<NextInLineStrip onOpen={toggleNext} />
			)}
			{hostsDown.map(({ host, sessions }) => (
				<HostDownBanner key={host} host={host} sessions={sessions} />
			))}
			{/* One header row: title, launcher, filter dropdown. */}
			<div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-[18px] pb-2 pt-2.5">
				<h1 className="text-[15px] font-semibold">Dev Board</h1>
				{/* Every card here is a started task; Tasks holds the backlog. */}
				<span
					className="text-xs text-muted-foreground"
					title="Tasks with a session on them. The ones not started yet are on Tasks, under Backlog."
				>
					{[...cardsByStatus.values()].reduce((n, c) => n + c.length, 0)} in
					progress
				</span>
				<button
					type="button"
					title="Describe a task and start it"
					onClick={openComposerOnCurrentRepo}
					className={cn(
						"rounded-lg px-2.5 py-1 text-[12px] font-semibold transition-colors",
						BUTTON.primary,
					)}
				>
					+ New Task
				</button>
				{isLaunching && (
					<span className="text-xs text-muted-foreground">starting…</span>
				)}

				<input
					ref={searchRef}
					type="search"
					value={search}
					onChange={(e) => setSearch(e.target.value)}
					onKeyDown={(e) => {
						if (e.key !== "Escape") return;
						setSearch("");
						e.currentTarget.blur();
					}}
					placeholder={`Search tasks${searchHint}`}
					className={cn(
						"w-[220px] rounded-full border bg-card px-2.5 py-1 text-[12px] text-foreground outline-none placeholder:text-faint-foreground focus:border-primary",
						search ? "border-primary" : "border-border",
					)}
				/>

				{/* filter - right-click a card to tag it; people are the card's contact */}
				{(allTags.length > 0 ||
					groups.length > 0 ||
					allPeople.length > 0 ||
					allRepos.length > 1 ||
					starredCount > 0 ||
					viewedCount > 0) && (
					<select
						value={boardFilter}
						onChange={(e) => setBoardFilter(e.target.value)}
						title="Show only starred or recently viewed tasks, or those in this group or with this tag, repo or person"
						className={cn(
							"max-w-[220px] cursor-pointer rounded-full border px-2.5 py-1 text-[12px] font-medium outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
							boardFilter
								? "border-primary bg-primary/15 text-foreground"
								: "border-border bg-card text-muted-foreground hover:text-foreground",
						)}
					>
						<option value="">All tasks</option>
						{starredCount > 0 && (
							<option value="starred">★ Starred ({starredCount})</option>
						)}
						{viewedCount > 0 && (
							<option value="viewed">Recently viewed ({viewedCount})</option>
						)}
						{groups.length > 0 && (
							<optgroup label="Groups">
								{groups.map((group) => (
									<option key={group.name} value={`group:${group.name}`}>
										Group: {group.name} ({group.count})
									</option>
								))}
							</optgroup>
						)}
						{allTags.length > 0 && (
							<optgroup label="Tags">
								{allTags.map(([tag, count]) => (
									<option key={tag} value={`tag:${tag}`}>
										#{tag} ({count})
									</option>
								))}
							</optgroup>
						)}
						{allRepos.length > 1 && (
							<optgroup label="Repos">
								{allRepos.map(([repo, count]) => (
									<option key={repo} value={`repo:${repo}`}>
										{repo} ({count})
									</option>
								))}
							</optgroup>
						)}
						{allPeople.length > 0 && (
							<optgroup label="People">
								{allPeople.map(([person, count]) => (
									<option key={person} value={`person:${person}`}>
										{person} ({count})
									</option>
								))}
							</optgroup>
						)}
					</select>
				)}

				<span className="ml-auto" aria-hidden />
				<NightAgentLive
					onClick={() => {
						if (!isNextOpen) toggleNext();
					}}
				/>
				{/* One toggle in the top bar, in the same spot whether the drawer is
				    open or not - a copy in the toolbar and one in the drawer jumped
				    across the screen on every click. */}
				{viewToggleSlot &&
					createPortal(
						<ViewToggle
							// A session previewed beside Today is not Sessions view: Today
							// keeps its segment, and Sessions switches over to the list.
							sessionsOpen={!!drawerCard && !todayOpen}
							sessionsDisabled={switchCards.length === 0}
							sessionsKey={openSessionsKey}
							todayOpen={todayOpen}
							onSessions={() => {
								setTodayShown(null);
								if (!drawerCard) openSessions();
							}}
							onBoard={() => {
								setDrawerCard(null);
								setTodayShown(null);
							}}
							onToday={() => {
								setDrawerCard(null);
								setTodayShown("today");
							}}
						/>,
						viewToggleSlot,
					)}
			</div>

			<SessionReminders />
			<WatchKeySyncs cards={[...cardsByStatus.values()].flat()} />

			{tagMenu && (
				<TagMenu
					x={tagMenu.x}
					y={tagMenu.y}
					tags={boardTags(panes[tagMenu.paneId]?.odinTags, customTags)}
					allTags={BOARD_TAGS}
					customTags={customTags}
					onAdd={(tag) => addCustomTag(tagMenu.paneId, tag)}
					onForget={(tag) =>
						saveCustomTags(customTags.filter((t) => t !== tag))
					}
					starred={!!panes[tagMenu.paneId]?.odinStarred}
					onKeep={
						tagMenuDrop
							? () =>
									useBacklogReview
										.getState()
										.keep(activeProfileId, tagMenuDrop.key)
							: undefined
					}
					onStar={() => toggleStar(tagMenu.paneId)}
					keepAwake={!!panes[tagMenu.paneId]?.odinKeepAwake}
					onKeepAwake={
						panes[tagMenu.paneId]?.odinRemote
							? undefined
							: () => toggleKeepAwake(tagMenu.paneId)
					}
					slackSend={!!panes[tagMenu.paneId]?.odinSlackSend}
					onSlackSend={
						slackSendForAll === false
							? () => toggleSlackSend(tagMenu.paneId)
							: undefined
					}
					priority={panes[tagMenu.paneId]?.odinPriority}
					onPriority={(priority) => setPriority(tagMenu.paneId, priority)}
					group={panes[tagMenu.paneId]?.odinGroup}
					groups={groups}
					onGroup={(name) =>
						updatePanes((current) => withGroup(current, tagMenu.paneId, name))
					}
					onLeader={(leader) =>
						updatePanes((current) =>
							withLeader(current, tagMenu.paneId, leader),
						)
					}
					onGroupNotify={(mode) => {
						const name = panes[tagMenu.paneId]?.odinGroup?.name;
						if (name)
							updatePanes((current) => withGroupNotify(current, name, mode));
					}}
					onGroupColor={(color) => {
						const name = panes[tagMenu.paneId]?.odinGroup?.name;
						if (name)
							updatePanes((current) => withGroupColor(current, name, color));
					}}
					taskKey={tagMenuCard && rowOfPane(allTasks, tagMenuCard.pane)?.key}
					session={tagMenuCard?.pane}
					onGroupProject={() => {
						const name = panes[tagMenu.paneId]?.odinGroup?.name;
						if (!name) return;
						const project = projectNamed(name);
						if (!project)
							return toast.error(
								`No room for a new project (${MAX_CUSTOM_OPTIONS} at most)`,
							);
						const keys = groupTaskKeys(
							useOdinTasks.getState().tasks,
							panes,
							name,
						);
						for (const key of keys)
							useTaskMeta.getState().setProject(key, project);
						toast.success(
							`${keys.length} ${keys.length === 1 ? "task" : "tasks"} filed under project "${name}"`,
						);
					}}
					onDone={() =>
						tagMenuCard &&
						guardCards([tagMenuCard], () => doneAnywhere(tagMenuCard))
					}
					onPark={
						tagMenuCard && tagMenuCard.status !== "idle"
							? () => void parkCard(tagMenuCard)
							: undefined
					}
					onDocs={
						tagMenuCard &&
						!tagMenuCard.pane.odinQueued &&
						claudeSessionIdOf(tagMenuCard)
							? () => doneAnywhere(tagMenuCard, toDocs)
							: undefined
					}
					// A queued Resume still has a conversation (often a live one: a
					// Continue that hit the gate queues while Claude keeps running),
					// so Restart starts it now. A queued launch that never ran has
					// nothing to restart.
					onRestart={
						tagMenuCard &&
						(!tagMenuCard.pane.odinQueued ||
							isQueuedResume(tagMenuCard.pane.odinQueued))
							? () => void resumeCard(tagMenuCard, false, undefined, true)
							: undefined
					}
					onRunHere={
						tagMenuCard?.pane.odinRemote && !tagMenuCard.pane.odinQueued
							? () => void runHere(tagMenuCard)
							: undefined
					}
					onRunOnHost={
						hostConfig?.host &&
						tagMenuCard &&
						!tagMenuCard.pane.odinRemote &&
						!tagMenuCard.pane.odinQueued &&
						claudeSessionIdOf(tagMenuCard)
							? () => void runOnHost(tagMenuCard)
							: undefined
					}
					onVsCodeOnHost={
						tagMenuCard?.pane.odinRemote
							? () => void openOnHostInVsCode(tagMenuCard)
							: undefined
					}
					dueKey={`session:${tagMenu.paneId}`}
					dueTitle={tagMenuCard ? cardTitle(tagMenuCard) : "Session"}
					onRename={(title) => renamePane(tagMenu.paneId, title)}
					onRemind={(day, at) => tagMenuCard && remindMe(tagMenuCard, day, at)}
					ping={pingOptions(tagMenu.paneId, tagMenuCard, tagMenuWatchKeys)}
					onWatchFor={
						agentPaneIds.has(tagMenu.paneId) && tagMenuCard
							? (condition) => pingWhen(tagMenuCard, condition)
							: undefined
					}
					remote={
						remoteMode === "selected"
							? remotePanes.includes(tagMenu.paneId)
							: undefined
					}
					onRemote={() => tagMenuCard && toggleRemote(tagMenuCard)}
					onSaveDoc={
						agentPaneIds.has(tagMenu.paneId)
							? () =>
									void typeIntoClaude(
										terminalWrite.mutateAsync,
										tagMenu.paneId,
										SAVE_DOC_PROMPT,
									).then(() => toast.success("Asked the agent to save a doc"))
							: undefined
					}
					onToggle={(tag) => toggleTag(tagMenu.paneId, tag)}
					onClose={() => setTagMenu(null)}
				/>
			)}

			{/* Today is a page of its own: it takes the columns' place, and closing
			    a session opened from it lands back on it. */}
			{!todayOpen && <TodayWarm cards={todayCards} />}
			{todayOpen && (
				<TodayOverview
					cards={todayCards}
					openPaneId={drawerCard?.pane.id}
					onOpen={(paneId) => {
						const card = cardById(paneId);
						if (!card) return;
						// Beside the list, not over it (Today's own drawer width): Today
						// stays in view and a click on another row switches the session.
						openDrawer(card);
					}}
					onClose={() => setDrawerCard(null)}
					onDone={(paneId, then) => {
						const card = cardById(paneId);
						if (card)
							guardCards([card], () => {
								markDone(card);
								then?.();
							});
					}}
					onSnooze={(paneId, day) => {
						const card = cardById(paneId);
						if (card) remindMe(card, day);
					}}
				/>
			)}
			<FirstTaskStopped />
			<div
				className={cn(
					"flex min-h-0 flex-1 gap-3 overflow-x-auto px-[18px] pb-[18px] pt-1",
					todayOpen && "hidden",
				)}
			>
				{COLUMNS.map((column) => {
					const cards = shownByStatus.get(column.status) ?? [];
					// Groups first, each a block under its name; the rest in sections.
					const groupBlocks = [
						...Map.groupBy(
							cards.filter((card) => card.pane.odinGroup),
							(card) => card.pane.odinGroup?.name ?? "",
						),
					];
					const sections = bySection(
						cards.filter((card) => !card.pane.odinGroup),
						(card) =>
							(column.status === "review" || column.status === "permission") &&
							justDoneLeft(
								statusSinceRef.current.get(card.pane.id)?.at,
								focusedAt,
							) > 0,
						(card) =>
							column.status === "idle" &&
							watchByPane.get(card.pane.id) === "waiting",
					);
					// One section is just the column - don't label it, unless it says
					// something on its own (Starred, Parked: "you put these down").
					const labelled =
						sections.length > 1 ||
						sections[0]?.[0] === "starred" ||
						sections[0]?.[0] === "recent" ||
						sections[0]?.[0] === "parked" ||
						sections[0]?.[0] === "queued" ||
						sections[0]?.[0] === "waiting";
					const isDropTarget = column.status === "idle";
					const tile = (card: BoardCard) => (
						<BoardCardTile
							key={card.pane.id}
							card={card}
							actions={cardActions}
							title={cardTitle(card)}
							hoverText={cardText(card)}
							contact={cardContact(card)}
							dropped={droppedPaneIds.has(card.pane.id)}
							merged={reviewMergedPaneIds.has(card.pane.id)}
							ciChecks={ciChecksByPane.get(card.pane.id)?.join(", ")}
							ciGaveUp={ciGaveUpPaneIds.has(card.pane.id)}
							conflicts={conflictsByPane.get(card.pane.id)}
							conflictsGaveUp={conflictsGaveUpPaneIds.has(card.pane.id)}
							duplicate={duplicateOf.get(card.pane.id)}
							since={statusSinceRef.current.get(card.pane.id)?.at}
							focusedAt={focusedAt}
							customTags={customTags}
							launchEmoji={
								card.pane.odinTags?.includes(QUEUE_STARTED_TAG)
									? queueEmoji
									: launchEmoji
							}
							isAgent={agentPaneIds.has(card.pane.id)}
							hostState={hostStateOf(card.pane.id)}
							resuming={
								resumingPaneIds.includes(card.pane.id) ||
								startingPaneIds.includes(card.pane.id)
							}
							starting={startingPaneIds.includes(card.pane.id)}
							shellPane={shellPaneOf(card)}
							shellAlive={alivePaneIds.has(shellPaneOf(card)?.id ?? "")}
							hasDaemon={!!daemonSessions}
						/>
					);
					return (
						// biome-ignore lint/a11y/noStaticElementInteractions: drop zone - drag is the mouse-only shortcut for parking a card in Idle
						<div
							key={column.status}
							onDragOver={
								isDropTarget
									? (event) => {
											event.preventDefault();
											setDragOverIdle(true);
										}
									: undefined
							}
							onDragLeave={
								isDropTarget ? () => setDragOverIdle(false) : undefined
							}
							onDrop={
								isDropTarget
									? (event) => {
											event.preventDefault();
											setDragOverIdle(false);
											const paneId = event.dataTransfer.getData("text/plain");
											const card = [...cardsByStatus.values()]
												.flat()
												.find((item) => item.pane.id === paneId);
											if (card) void parkCard(card);
										}
									: undefined
							}
							className={cn(
								// The column wears its status: a hairline of the hue along the
								// top and a wash that fades out under the header. The cards
								// stay neutral - the colour says where they are, not what.
								// A low floor, so zooming in narrows every column instead of
								// pushing the last ones off screen.
								"relative flex min-w-[120px] flex-1 flex-col overflow-hidden rounded-xl border bg-tertiary/85 grey:bg-background bg-[linear-gradient(to_bottom,color-mix(in_oklab,var(--col)_9%,transparent),transparent_160px)]",
								isDropTarget && dragOverIdle
									? "border-primary bg-primary/15"
									: "border-border",
							)}
							style={
								{ "--col": PANE_STATUS[column.status].dot } as CSSProperties
							}
						>
							<span
								aria-hidden
								className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-(--col) via-(--col)/40 to-transparent"
							/>
							<div className="flex items-center gap-2 px-3 py-2.5 text-xs font-semibold uppercase tracking-[.4px] text-soft-foreground">
								<span className="size-2 rounded-full bg-(--col) shadow-[0_0_8px_var(--col)]" />
								{PANE_STATUS[column.status].label}
								<span
									className={cn(
										"ml-auto rounded-[10px] bg-secondary px-2 font-medium",
									)}
								>
									{isBoardSettled ? cards.length : "-"}
								</span>
							</div>
							<div className="flex flex-col gap-2 overflow-y-auto px-2 pt-0.5 pb-2.5">
								{!isBoardSettled ? (
									<div className="flex justify-center py-6">
										<output
											aria-label="Loading sessions"
											className="size-[14px] animate-spin rounded-full border-2 border-muted-foreground border-t-transparent"
										/>
									</div>
								) : cards.length === 0 ? (
									<div className="px-2 py-6 text-center text-xs text-muted-foreground">
										Nothing here
									</div>
								) : (
									<>
										{groupBlocks.map(([name, members]) => {
											const color = members[0]?.pane.odinGroup?.color;
											const hex = color ? GROUP_HEX[color] : undefined;
											// Folded in the drawer's session list folds it here too.
											const folded = foldedGroups.includes(name);
											return (
												<div
													key={`group:${name}`}
													data-group-block={name}
													className="flex flex-col gap-2 rounded-lg border-l-2 pl-1.5"
													style={{ borderColor: hex }}
												>
													<button
														type="button"
														data-group-head={name}
														onClick={() => toggleGroupFold(name)}
														aria-expanded={!folded}
														title={folded ? `Show ${name}` : `Hide ${name}`}
														className="flex items-center gap-1.5 px-1 pt-1 text-left text-[10px] font-semibold uppercase tracking-[.5px] hover:brightness-125"
														style={{ color: hex }}
													>
														{folded ? (
															<LuChevronRight
																className="size-3 shrink-0"
																aria-hidden
															/>
														) : (
															<LuChevronDown
																className="size-3 shrink-0"
																aria-hidden
															/>
														)}
														<span className="truncate">{name}</span>
														<span className="opacity-70">{members.length}</span>
														<span className="ml-1 h-px flex-1 bg-accent" />
													</button>
													{!folded && members.map(tile)}
												</div>
											);
										})}
										{sections.map(([section, group]) => {
											const Icon = SECTION_ICON[section];
											return (
												<Fragment key={section}>
													{labelled && (
														<div className="flex items-center gap-1.5 px-1 pt-1 text-[10px] font-semibold uppercase tracking-[.5px] text-muted-foreground">
															<Icon className="size-3" aria-hidden />
															{SECTION_LABEL[section]}
															<span className="opacity-70">{group.length}</span>
															<span className="ml-1 h-px flex-1 bg-accent" />
														</div>
													)}
													{group.map(tile)}
												</Fragment>
											);
										})}
									</>
								)}
							</div>
						</div>
					);
				})}
			</div>

			{/* No Completed strip and no link to one: the Task History pane in the
			    sidebar already searches and resumes finished sessions. */}

			{/* session drawer */}
			{drawerCard && (
				<>
					{/* Today stays usable beside the drawer: no backdrop over it. */}
					{!todayOpen && (
						<button
							type="button"
							aria-label="Close drawer"
							className={cn(
								"absolute inset-0 z-40 cursor-default bg-none",
								"bg-black/35",
							)}
							onClick={() => setDrawerCard(null)}
						/>
					)}
					{/* absolute, not fixed: it fills the content area, which starts below
					    the top bar. A top-0 fixed drawer put its title under the macOS
					    traffic lights, and the native buttons eat the click. */}
					<div
						className={cn(
							"@container absolute z-50 flex flex-col bg-tertiary grey:bg-background",
							"right-0 top-0 h-full max-w-full border-l border-border",
						)}
						style={{
							width: drawerWidth,
						}}
					>
						{/* drag handle - resize the drawer from its left edge */}
						<div
							onPointerDown={startDrawerResize}
							className="absolute left-0 top-0 z-10 h-full w-1.5 cursor-col-resize hover:bg-primary/40"
						/>
						{/* Minimize, on the edge the pointer is already on - the Close
						    button is a whole drawer away. The session keeps running. */}
						<button
							type="button"
							aria-label="Minimize"
							title="Minimize - back to the board (the session keeps running)"
							onClick={() => setDrawerCard(null)}
							className="absolute left-0 top-1/2 z-20 flex -translate-y-1/2 items-center rounded-r-md border border-l-0 border-border bg-secondary py-2 pr-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
						>
							<LuChevronRight className="size-3.5" />
						</button>
						{/* terminal on the left, "what's going on" brief on the right */}
						<div ref={measureSwitchPanel} className="flex min-h-0 flex-1">
							{/* The other sessions in flight, one click away - no Minimize
								    and hunt for the card on the board. Hidden on a narrow
								    drawer, where the chat needs the room. */}
							{showSwitchList && (
								<>
									<nav
										aria-label="Sessions"
										className={cn(
											"hidden shrink-0 flex-col overflow-y-auto border-r border-border pb-1.5 @3xl:flex",
											isSwitchListMin && "w-8",
										)}
										style={
											isSwitchListMin ? undefined : { width: switchListWidth }
										}
									>
										<div className="mt-1.5 mb-1 flex h-6 shrink-0 items-center">
											{!isSwitchListMin && (
												<button
													type="button"
													onClick={openComposerOnCurrentRepo}
													title="New task - describe it and start it, then open it here"
													className="ml-1.5 flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-[11px] text-muted-foreground hover:bg-accent/60 hover:text-foreground"
												>
													<LuPlus className="size-3" />
													New task
												</button>
											)}
											<button
												type="button"
												title={
													isSwitchListMin
														? "Show task list"
														: "Minimize task list"
												}
												aria-label={
													isSwitchListMin
														? "Show task list"
														: "Minimize task list"
												}
												onClick={toggleSwitchList}
												className={cn(
													"flex h-6 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent/60 hover:text-foreground",
													isSwitchListMin ? "w-full" : "mr-1.5 ml-auto w-6",
												)}
											>
												{isSwitchListMin ? (
													<LuChevronRight className="size-3.5" />
												) : (
													<LuChevronLeft className="size-3.5" />
												)}
											</button>
										</div>
										{!isSwitchListMin && (
											<div className="mb-1 flex items-center gap-1.5 px-3 text-[11px] text-muted-foreground">
												<select
													value={switchSort}
													onChange={(e) =>
														pickSwitchSort(e.target.value as SwitchSort)
													}
													aria-label="Sort tasks"
													title="Sort tasks"
													className="shrink-0 cursor-pointer rounded border border-border bg-card px-1 py-0.5 outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring hover:text-foreground"
												>
													{Object.entries(
														switchControls === "tight"
															? SWITCH_SORTS_SHORT
															: SWITCH_SORTS,
													).map(([value, label]) => (
														<option key={value} value={value}>
															{label}
														</option>
													))}
												</select>
												<button
													type="button"
													onClick={toggleSwitchGrouped}
													aria-pressed={isSwitchGrouped}
													aria-label="Group by status"
													title="Group by status"
													className={cn(
														"shrink-0 rounded border hover:text-foreground",
														switchControls === "full"
															? "px-1 py-0.5"
															: "p-[3px]",
														isSwitchGrouped
															? "border-primary/50 bg-primary/15 text-foreground"
															: "border-border bg-card",
													)}
												>
													{switchControls === "full" ? (
														"Group"
													) : (
														<LuLayers className="size-3.5" aria-hidden />
													)}
												</button>
												<button
													type="button"
													onClick={() =>
														showTicks ? clearPicked() : setSelecting(true)
													}
													aria-pressed={showTicks}
													aria-label="Select sessions"
													title="Select several sessions to resume, finish or park together (Esc to stop)"
													className={cn(
														"shrink-0 rounded border hover:text-foreground",
														switchControls === "full"
															? "px-1 py-0.5"
															: "p-[3px]",
														showTicks
															? "border-primary/50 bg-primary/15 text-foreground"
															: "border-border bg-card",
													)}
												>
													{switchControls === "full" ? (
														"Select"
													) : (
														<LuListChecks className="size-3.5" aria-hidden />
													)}
												</button>
												<span
													className="ml-auto min-w-0 truncate font-mono"
													title={`Previous session ${prevSessionKey} - next session ${nextSessionKey}`}
												>
													{prevSessionKey} {nextSessionKey}
												</span>
											</div>
										)}
										{!isSwitchListMin && pickedRowIds.length > 0 && (
											<div className="sticky top-0 z-20 mx-2 mb-1 flex shrink-0 flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-primary/40 bg-secondary px-2 py-1 text-[11px] text-muted-foreground">
												<span className="font-semibold text-foreground">
													{pickedRowIds.length} selected
												</span>
												{pickedRowIds.length < switchRows.length && (
													<button
														type="button"
														title="Select every row shown"
														onClick={() => setPickedIds(new Set(switchRowIds))}
														className="hover:text-foreground"
													>
														All {switchRows.length}
													</button>
												)}
												<button
													type="button"
													title="Clear the selection (Esc)"
													onClick={clearPicked}
													className="ml-auto hover:text-foreground"
												>
													Clear
												</button>
												<span className="basis-full" />
												<button
													type="button"
													disabled={resumablePicked.length === 0}
													title={
														resumablePicked.length
															? "Resume the closed and queued sessions selected - live ones are left alone"
															: "Nothing selected is closed or queued - live sessions are left alone"
													}
													onClick={resumePicked}
													className="flex items-center gap-1 hover:text-foreground disabled:opacity-40 disabled:hover:text-muted-foreground"
												>
													<LuPlay className="size-3" aria-hidden />
													Resume
												</button>
												<button
													type="button"
													title="Done - remove the selected sessions from the board"
													onClick={() => guardCards(pickedCards, finishPicked)}
													className="flex items-center gap-1 hover:text-success"
												>
													<span className="text-success">✓</span>
													Done
												</button>
												<button
													type="button"
													disabled={parkablePicked.length === 0}
													title={
														parkablePicked.length
															? "Park the selected sessions in Idle - they stay open, a running turn is stopped"
															: "Everything selected is already in Idle"
													}
													onClick={() => void parkPicked()}
													className="flex items-center gap-1 hover:text-foreground disabled:opacity-40 disabled:hover:text-muted-foreground"
												>
													<LuPause className="size-3" aria-hidden />
													Idle
												</button>
												<button
													type="button"
													disabled={pickedCards.length < 2 || isLaunching}
													title={
														pickedCards.length < 2
															? "Select two or more sessions to merge"
															: "Merge - one new session carries the selected ones on as one task; they go to Done"
													}
													onClick={() => {
														clearPicked();
														void mergeCards(pickedCards);
													}}
													className="flex items-center gap-1 hover:text-foreground disabled:opacity-40 disabled:hover:text-muted-foreground"
												>
													<LuGitMerge className="size-3" aria-hidden />
													Merge
												</button>
											</div>
										)}
										{switchSections.map(({ status, cards }, at) => (
											<section
												key={status ?? "all"}
												className={cn(
													"shrink-0",
													!status && "mt-2",
													!isSwitchListMin && "@container/sessions px-2",
												)}
											>
												{status &&
													(isSwitchListMin ? (
														at > 0 && (
															<div className="mx-2 my-1 border-t border-border" />
														)
													) : (
														<GroupHeading
															title={PANE_STATUS[status].label}
															hint={SWITCH_SECTION[status].hint}
															count={cards.length}
															tone={SWITCH_SECTION[status].tone}
															className="bg-tertiary grey:bg-background"
														/>
													))}
												<div
													className={cn(
														!isSwitchListMin && [
															STACK,
															EDGE[
																status ? SWITCH_SECTION[status].tone : "neutral"
															],
														],
													)}
												>
													{cards.map((card, index) => {
														const group = card.pane.odinGroup;
														const mates = group
															? cards.filter(
																	(c) => c.pane.odinGroup?.name === group.name,
																)
															: [];
														const isFolded =
															!!group && foldedGroups.includes(group.name);
														return (
															<Fragment key={card.pane.id}>
																{/* A group's run of rows opens under its name. */}
																{group &&
																	!isSwitchListMin &&
																	group.name !==
																		cards[index - 1]?.pane.odinGroup?.name && (
																		<button
																			type="button"
																			data-group-head={group.name}
																			onClick={() =>
																				toggleGroupFold(group.name)
																			}
																			aria-expanded={!isFolded}
																			title={
																				isFolded
																					? `Show ${group.name}`
																					: `Hide ${group.name}`
																			}
																			className="flex w-full items-center gap-1.5 px-3 py-1.5 text-left text-[12px] font-medium text-muted-foreground shadow-[inset_3px_0_0] shadow-muted-foreground/40 hover:text-foreground"
																		>
																			{isFolded ? (
																				<LuChevronRight
																					className="size-3 shrink-0"
																					aria-hidden
																				/>
																			) : (
																				<LuChevronDown
																					className="size-3 shrink-0"
																					aria-hidden
																				/>
																			)}
																			<span className="truncate">
																				{group.name}
																			</span>
																			<span className="opacity-70">
																				{mates.length}
																			</span>
																		</button>
																	)}
																{!isFoldedAway(card) &&
																	switchRow(
																		card,
																		// One line under its parent, when that is right here.
																		!!group &&
																			!group.leader &&
																			mates.some(
																				(c) => c.pane.odinGroup?.leader,
																			),
																	)}
															</Fragment>
														);
													})}
												</div>
											</section>
										))}
										{idleSwitchCards.length > 0 && (
											<section
												className={cn(
													"shrink-0",
													!isSwitchListMin && "@container/sessions px-2",
												)}
											>
												{isSwitchListMin ? (
													isIdleSwitchOpen && (
														<div className="mx-2 my-1 border-t border-border" />
													)
												) : (
													<GroupHeading
														title={PANE_STATUS.idle.label}
														hint={SWITCH_SECTION.idle.hint}
														count={idleSwitchCards.length}
														folded={!isIdleSwitchOpen}
														onFold={toggleIdleSwitch}
														className="bg-tertiary grey:bg-background"
													/>
												)}
												{isIdleSwitchOpen && (
													<div
														className={cn(
															!isSwitchListMin && [STACK, EDGE.neutral],
														)}
													>
														{idleSwitchCards.map((card) => switchRow(card))}
													</div>
												)}
											</section>
										)}
									</nav>
									{/* Drag the list's right edge to widen it, double-click
											    for the default width. Outside the nav: inside, it
											    would scroll away with the rows. */}
									{!isSwitchListMin && (
										<div className="relative hidden w-0 shrink-0 @3xl:block">
											{/* biome-ignore lint/a11y/noStaticElementInteractions: a mouse-only resize edge, like the drawer's own */}
											<div
												title="Drag to resize the session list, double-click to reset"
												onPointerDown={startSwitchListResize}
												onDoubleClick={resetSwitchListWidth}
												className="absolute -left-1 top-0 z-10 h-full w-1.5 cursor-col-resize hover:bg-primary/40"
											/>
										</div>
									)}
								</>
							)}
							<div className="flex min-h-0 min-w-0 flex-1 flex-col">
								{drawerHeader}
								<AgentTalkPanel paneId={drawerCard.pane.id} />
								<HostFrozenNotice
									paneId={drawerCard.pane.id}
									onMoveHere={
										drawerCard.pane.odinQueued
											? undefined
											: () => void runHere(drawerCard)
									}
								/>
								{drawerCard.pane.type === "terminal" && (
									<PlanLimitNotice
										paneId={drawerCard.pane.id}
										onRestart={
											!drawerCard.pane.odinQueued ||
											isQueuedResume(drawerCard.pane.odinQueued)
												? () =>
														void resumeCard(drawerCard, false, undefined, true)
												: undefined
										}
									/>
								)}
								{hostScreen && !hostInWindow && (
									<HostScreenView
										key={drawerCard.pane.id}
										paneId={drawerCard.pane.id}
										screen={hostScreen}
										hidden={!isViewOpen}
									/>
								)}
								{isViewOpen && hostScreen ? null : isShellOpen &&
									drawerShell ? (
									// A shell in the same checkout, mounted like any other pane -
									// it spawns on first mount with the session's cwd.
									<div className="flex min-h-0 flex-1 flex-col bg-background">
										<div className="flex items-center gap-2 border-b border-border px-4 py-1.5 text-[10px] font-semibold uppercase tracking-[.4px] text-muted-foreground">
											{drawerNamedShells.length ? (
												// One tab per Shell: the main one, then each named one an agent ran.
												[
													...(shellPaneOf(drawerCard)
														? [["", shellPaneOf(drawerCard) as Pane] as const]
														: []),
													...drawerNamedShells,
												].map(([name, pane]) => (
													<button
														key={pane.id}
														type="button"
														onClick={() => setShellName(name || null)}
														className={cn(
															"inline-flex items-center gap-1 rounded px-1.5 py-0.5 normal-case tracking-normal",
															pane.id === drawerShell.id
																? "bg-primary/15 text-primary"
																: "hover:text-foreground",
														)}
													>
														<LuTerminal className="size-3" />
														{name || "Shell"}
													</button>
												))
											) : (
												<span className="inline-flex items-center gap-1 rounded bg-primary/15 px-1.5 py-0.5 normal-case tracking-normal text-primary">
													<LuTerminal className="size-3" />
													Shell
												</span>
											)}
											Your terminal - Shell again goes back to the session
										</div>
										<div className="min-h-0 flex-1 p-2">
											<Terminal
												key={drawerShell.id}
												paneId={drawerShell.id}
												tabId={drawerShell.tabId}
												workspaceId={drawerCard.workspaceId}
											/>
										</div>
									</div>
								) : isDiffOpen && drawerCard.pane.type === "terminal" ? (
									<DiffView
										key={drawerCard.pane.id}
										paneId={drawerCard.pane.id}
										cwd={sessionCwd(drawerCard.pane) ?? null}
										claudeSessionId={drawerCard.pane.claudeSessionId ?? null}
										workspaceId={drawerCard.workspaceId}
										host={drawerCard.pane.odinRemote ?? null}
									/>
								) : isAgentsOpen && drawerCard.pane.type === "terminal" ? (
									<AgentsView
										key={drawerCard.pane.id}
										sessionId={
											drawerCard.pane.claudeSessionId ??
											usePaneMeta.getState().sessionIdByPane[
												drawerCard.pane.id
											] ??
											null
										}
										alive={agentPaneIds.has(drawerCard.pane.id)}
									/>
								) : drawerCard.pane.type !== "terminal" ? (
									<div className="flex-1 select-text cursor-text overflow-y-auto px-4 py-3 text-[13px] text-muted-foreground">
										{drawerCard.pane.cwd && (
											<div>cwd: {drawerCard.pane.cwd}</div>
										)}
										<div className="mt-2">
											Chat session - no terminal to embed.
										</div>
									</div>
								) : agentPaneIds.has(drawerCard.pane.id) &&
									chatView &&
									terminalPaneId !== drawerCard.pane.id ? (
									<ChatView
										key={drawerCard.pane.id}
										paneId={drawerCard.pane.id}
										sessionId={
											drawerCard.pane.claudeSessionId ??
											usePaneMeta.getState().sessionIdByPane[
												drawerCard.pane.id
											] ??
											null
										}
										cwd={sessionCwd(drawerCard.pane) ?? drawerCard.repoPath}
										workspaceId={drawerCard.workspaceId}
										working={isWorkingNow(drawerCard.pane.id)}
										onShowTerminal={() => setTerminalPaneId(drawerCard.pane.id)}
										onShellStarted={(name) => {
											setShellName(name);
											setIsDiffOpen(false);
											setIsAgentsOpen(false);
											closeHostScreen();
											setIsShellOpen(true);
										}}
										onShellDone={() => {
											const shown = shownShellRef.current;
											if (
												shown.paneId === drawerCard.pane.id &&
												shown.shellName === "local"
											)
												setIsShellOpen(false);
										}}
										onStop={() => void interruptPane(drawerCard.pane.id)}
										// The lost-message auto-restart fires seconds after the
										// send, often once you moved to another session: reopen
										// this one only if it is still the one on screen.
										onRestart={(prompt) =>
											void resumeCard(
												drawerCard,
												false,
												prompt,
												true,
												drawerCard.pane.id,
											)
										}
										onMoveToHost={
											drawerCard.pane.odinQueued
												? undefined
												: (to) => void moveToHost(drawerCard, to)
										}
										onMoveHere={
											drawerCard.pane.odinRemote && !drawerCard.pane.odinQueued
												? () => void runHere(drawerCard)
												: undefined
										}
									/>
								) : agentPaneIds.has(drawerCard.pane.id) ? (
									// Claude running - the real PTY, attached read/write. xterm is the
									// only thing that renders Claude Code's full-screen TUI legibly
									// (scrollback replay is a stream of overlapping frames = mush).
									<div className="flex min-h-0 flex-1 flex-col bg-background p-2">
										<Terminal
											key={drawerCard.pane.id}
											paneId={drawerCard.pane.id}
											tabId={drawerCard.tabId}
											workspaceId={drawerCard.workspaceId}
										/>
									</div>
								) : startingPaneIds.includes(drawerCard.pane.id) ? (
									// Its launch is still doing the slow part: no history
									// and no PTY yet, nothing to resume.
									<StartingView label="Starting…" />
								) : resumingPaneIds.includes(drawerCard.pane.id) &&
									!panes[drawerCard.pane.id]?.odinQueued &&
									chatView ? (
									// Same slot and type as the ended view below, so its
									// ChatView stays mounted and your message stays on screen.
									<HistoryView card={drawerCard} live={false} resuming />
								) : resumingPaneIds.includes(drawerCard.pane.id) ||
									panes[drawerCard.pane.id]?.odinQueued ? (
									// Between the click and the PTY coming up, "Session ended"
									// history reads as if Resume did nothing. A queued task has
									// no history at all yet - it's waiting for a free slot.
									<StartingView
										label={
											resumingPaneIds.includes(drawerCard.pane.id)
												? panes[drawerCard.pane.id]?.odinQueued
													? "Starting…"
													: "Resuming session…"
												: `Waiting to start - ${panes[drawerCard.pane.id]?.odinQueued?.reason}`
										}
										onStartOnMac={
											panes[drawerCard.pane.id]?.odinQueued?.remote?.prompt &&
											!resumingPaneIds.includes(drawerCard.pane.id)
												? () => {
														const pane = panes[drawerCard.pane.id];
														if (pane) void resumeCard({ ...drawerCard, pane });
													}
												: undefined
										}
									/>
								) : (
									// Claude has exited - the PTY is dead, or a bare zsh outlived
									// the conversation. Show the conversation, read-only.
									<HistoryView
										card={drawerCard}
										live={false}
										onDo={(text) => void resumeCard(drawerCard, false, text)}
									/>
								)}
							</div>
							{isBriefOpen && (
								<SessionBrief
									key={drawerCard.pane.id}
									paneId={drawerCard.pane.id}
									cwd={drawerCard.pane.cwd ?? null}
									claudeSessionId={drawerCard.pane.claudeSessionId ?? null}
									marker={cardTitle(drawerCard)}
									live={alivePaneIds.has(drawerCard.pane.id)}
									launch={drawerCard.pane.odinBrief}
									drop={briefDropOf(drawerCard)}
									onClose={toggleBrief}
									starting={
										!!panes[drawerCard.pane.id]?.odinQueued ||
										resumingPaneIds.includes(drawerCard.pane.id) ||
										startingPaneIds.includes(drawerCard.pane.id) ||
										drawerCard.pane.status === "working"
									}
								/>
							)}
						</div>
						<div className="flex gap-2 border-t border-border px-4 py-3">
							{drawerCard.pane.type === "terminal" && (
								<button
									type="button"
									disabled={
										resumingPaneIds.includes(drawerCard.pane.id) ||
										!!panes[drawerCard.pane.id]?.odinQueued?.remote ||
										startingPaneIds.includes(drawerCard.pane.id) ||
										isWorkingNow(drawerCard.pane.id) ||
										isSettledAgent(drawerCard.pane.id)
									}
									onClick={() => {
										const pane = panes[drawerCard.pane.id];
										void resumeCard(
											pane ? { ...drawerCard, pane } : drawerCard,
										);
									}}
									title={
										panes[drawerCard.pane.id]?.odinQueued?.remote
											? "Waiting for room on the remote host - starting there now could take its other sessions down"
											: isWorkingNow(drawerCard.pane.id)
												? "Already working - resuming would kill the running turn"
												: isSettledAgent(drawerCard.pane.id)
													? "Session is already open - type in the terminal"
													: agentPaneIds.has(drawerCard.pane.id)
														? 'Session is open - send it "Continue"'
														: drawerCard.pane.status === "working"
															? 'Died mid-turn - reopen it and send "Continue"'
															: "Reopen this conversation at an idle prompt (claude --resume)"
									}
									className={cn(
										"rounded-[7px] px-3 py-1.5 text-xs font-semibold",
										BUTTON.primary,
										// The gradient is a background-image, so it has to go before
										// bg-secondary can show - otherwise disabled stays violet.
										"disabled:cursor-not-allowed disabled:bg-none disabled:bg-secondary disabled:text-faint-foreground disabled:shadow-none disabled:ring-1 disabled:ring-inset disabled:ring-border disabled:hover:brightness-100",
									)}
								>
									{/* The live pane: a Resume queued from this drawer leaves
									    drawerCard's snapshot without the flag. */}
									{panes[drawerCard.pane.id]?.odinQueued
										? resumingPaneIds.includes(drawerCard.pane.id)
											? "▶ Starting…"
											: "▶ Start now"
										: startingPaneIds.includes(drawerCard.pane.id)
											? "▶ Starting…"
											: resumingPaneIds.includes(drawerCard.pane.id)
												? "↻ Resuming…"
												: isWorkingNow(drawerCard.pane.id)
													? "↻ Working…"
													: // Resume already landed and Claude is up - the button
														// writes "Continue" into the open prompt. A live PTY with
														// no Claude in it (Ctrl+C'd out) still says Resume.
														agentPaneIds.has(drawerCard.pane.id)
														? "↻ Continue"
														: "↻ Resume"}
								</button>
							)}
							{/* The drawer keeps Esc for itself (it stops a running turn
							    there too), and this is the same stop on a button: Ctrl+C,
							    which stops Claude mid-turn. Only while working - at
							    an idle prompt a second Ctrl+C quits Claude. The chat view's
							    composer has this same stop, so it shows in Terminal View only. */}
							{drawerCard.pane.type === "terminal" &&
								(!chatView || terminalPaneId === drawerCard.pane.id) && (
									<button
										type="button"
										disabled={!isWorkingNow(drawerCard.pane.id)}
										title={
											isWorkingNow(drawerCard.pane.id)
												? `Stop the agent (${stopKeys ? `${stopKeys}, or ` : ""}this button, sends Ctrl+C to the session)`
												: "Nothing to interrupt - the agent isn't working"
										}
										onClick={() => void interruptPane(drawerCard.pane.id)}
										className={cn(
											"rounded-[7px] px-3 py-1.5 text-xs font-semibold disabled:cursor-not-allowed disabled:opacity-50",
											BUTTON.secondary,
										)}
									>
										■ Interrupt
									</button>
								)}
							{/* Chat View back from the terminal (a question peek, or the
							    terminal set as the view). While the ▣ View app covers the
							    session it names the view under it, the last one used, and
							    only takes the app off screen. */}
							{drawerCard.pane.type === "terminal" && viewSwitch && (
								<button
									type="button"
									title={
										hostScreenOpen
											? `Back to the session's ${viewSwitch}`
											: "Show sessions as a chat (Settings > Appearance)"
									}
									onClick={() => {
										if (hostScreenOpen) closeHostScreen();
										else if (chatView) setTerminalPaneId(null);
										else setChatView(true);
									}}
									className={cn(
										"flex items-center gap-1.5 rounded-[7px] px-3 py-1.5 text-xs font-semibold",
										BUTTON.secondary,
									)}
								>
									{viewSwitch === "chat" ? (
										<LuMessageSquare className="size-3.5" />
									) : (
										<LuSquareTerminal className="size-3.5" />
									)}
									{viewSwitch === "chat" ? "Chat View" : "Terminal View"}
								</button>
							)}
							<TalkWithTeammateButton
								paneId={drawerCard.pane.id}
								className={cn(
									"rounded-[7px] px-3 py-1.5 text-xs font-semibold",
									BUTTON.secondary,
								)}
							/>
							{/* Done, Remind, Ping and Minimize sit right; RemindButton wraps its button
							    in a span, so the gap is a spacer rather than ml-auto. */}
							<div className="flex-1" />
							<button
								type="button"
								onClick={() =>
									guardCards([drawerCard], () => markDoneInDrawer(drawerCard))
								}
								title="Done - end the session and remove it from the board"
								className={cn(
									"rounded-[7px] px-3 py-1.5 text-xs font-semibold",
									BUTTON.done,
								)}
							>
								✓ Done
							</button>
							<RemindButton
								onPick={(day, at) => remindMe(drawerCard, day, at)}
								label="Remind me"
								className={cn(
									"rounded-[7px] px-3 py-1.5 text-xs font-semibold",
									BUTTON.remind,
								)}
							/>
							{agentPaneIds.has(drawerCard.pane.id) && (
								<PingWhenButton
									// A half-typed condition stays with its own session.
									key={drawerCard.pane.id}
									ping={pingOptions(
										drawerCard.pane.id,
										drawerCard,
										drawerWatchKeys,
									)}
									onWatch={(condition) => pingWhen(drawerCard, condition)}
									className={cn(
										"rounded-[7px] px-3 py-1.5 text-xs font-semibold",
										BUTTON.secondary,
									)}
								/>
							)}
							<button
								type="button"
								onClick={() => setDrawerCard(null)}
								className={cn(
									"rounded-[7px] px-3 py-1.5 text-xs font-semibold",
									BUTTON.secondary,
								)}
							>
								Minimize
							</button>
							<button
								type="button"
								aria-label="More session actions"
								title="Everything the board card's right-click menu has: star, restart, ping me, Remote Control, save as doc, tags"
								onClick={(event) => {
									const box = event.currentTarget.getBoundingClientRect();
									setTagMenu({
										paneId: drawerCard.pane.id,
										x: box.right - 220,
										// TagMenu keeps itself on screen, so it opens above the footer.
										y: box.top,
									});
								}}
								className={cn(
									"rounded-[7px] px-2.5 py-1.5 text-xs font-semibold",
									BUTTON.secondary,
								)}
							>
								⋯
							</button>
						</div>
					</div>
				</>
			)}

			{isComposerOpen && (
				<QuickAddTask
					defaultRepo={composerRepo}
					onClose={() => setIsComposerOpen(false)}
				/>
			)}
		</div>
	);
}
