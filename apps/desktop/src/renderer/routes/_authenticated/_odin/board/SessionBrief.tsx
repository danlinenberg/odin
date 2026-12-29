import {
	closestCenter,
	DndContext,
	MouseSensor,
	useSensor,
	useSensors,
} from "@dnd-kit/core";
import {
	SortableContext,
	useSortable,
	verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuTrigger,
} from "@odin/ui/context-menu";
import { toast } from "@odin/ui/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@odin/ui/tooltip";
import { cn } from "@odin/ui/utils";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { IconType } from "react-icons";
import { LuGitPullRequest, LuInfo, LuLink } from "react-icons/lu";
import { SiClaude, SiGmail, SiJira, SiNotion, SiSlack } from "react-icons/si";
import { isHotkey, useHotkeyDisplay } from "renderer/hotkeys";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { emojify } from "renderer/lib/emoji";
import { openUrl } from "renderer/stores/in-app-browser";
import { copyReplyLink, useReplyJump } from "renderer/stores/reply-jump";
import {
	fileToken,
	insertMention,
	matchLibrary,
} from "../components/file-picker";
import { PILL } from "../components/pill";
import {
	type BriefLink,
	type BriefTodo,
	usePaneMeta,
} from "../hooks/usePaneMeta";
import {
	LIBRARY_BADGE,
	type LibraryItem,
	siteOf,
	useLibraryItems,
} from "../projects/library";
import { AgentTalkIcon } from "./AgentTalkPanel";
import { AnswerItem, Inline, useSendToSession } from "./AnswerItem";
import {
	actionItemPullRequests,
	actionItems,
	artifactLinks,
	askedPullRequests,
	type BriefMessage,
	briefPullRequests,
	byRepo,
	claimOpened,
	credentialFacts,
	emailLink,
	fileUrl,
	fixConflictsMessage,
	jiraIssue,
	jiraKey,
	type LinkKind,
	launchPullRequest,
	launchSlackLink,
	linkContext,
	linkKind,
	linkLabel,
	listedPullRequests,
	mergeConflicts,
	notionPage,
	type PullRequestLink,
	parseLinks,
	postedMessage,
	prLabel,
	prRepo,
	pullRequests,
	sessionBrief,
	slackThread,
	sourceLink,
} from "./brief";
import type { CatchUpSuggestion } from "./catch-up";

/**
 * Session brief - the drawer's side panel. Answers "what did I walk into?".
 *
 * A model writes it, because excerpts don't work: the opening request is a wall
 * of prose in whatever language it was typed in, and the agent's last turn is
 * 300 words of markdown. Both need reading, which is the job the panel is
 * supposed to be doing for you.
 */

/**
 * Notes you submitted, as a list to tick off once the agent is free - the
 * question you didn't want to interrupt the current change with.
 */
export function MyTodos({
	paneId,
	onGoToReply,
}: {
	paneId: string;
	/** Off the board (the Tasks panel), Go to reply also has to open it. */
	onGoToReply?: () => void;
}) {
	const todos = usePaneMeta((s) => s.todosByPane[paneId]) ?? [];
	const moveTodo = usePaneMeta((s) => s.moveTodo);
	// The row you're editing, by id: a drag moves it, and the edit box goes
	// with it rather than staying on whatever row lands at its old place.
	const [editing, setEditing] = useState<string | null>(null);
	const sensors = useSensors(
		useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
	);
	if (!todos.length) return null;
	const ids = todos.map(todoId);
	return (
		<DndContext
			sensors={sensors}
			collisionDetection={closestCenter}
			onDragEnd={({ active, over }) => {
				if (!over) return;
				moveTodo(
					paneId,
					ids.indexOf(String(active.id)),
					ids.indexOf(String(over.id)),
				);
			}}
		>
			<SortableContext items={ids} strategy={verticalListSortingStrategy}>
				<ul className="flex flex-col gap-1">
					{todos.map((todo, i) => (
						<MyTodo
							key={ids[i]}
							id={ids[i]}
							paneId={paneId}
							index={i}
							todo={todo}
							editing={editing === ids[i]}
							setEditing={(on) => setEditing(on ? ids[i] : null)}
							onGoToReply={onGoToReply}
						/>
					))}
				</ul>
			</SortableContext>
		</DndContext>
	);
}

// A to-do has no id of its own, and its index changes when you drag it. Every
// store action keeps the objects it doesn't change, so the object is the id.
const todoIds = new WeakMap<BriefTodo, string>();
let nextTodoId = 0;
function todoId(todo: BriefTodo): string {
	let id = todoIds.get(todo);
	if (!id) {
		id = `todo-${nextTodoId++}`;
		todoIds.set(todo, id);
	}
	return id;
}

function MyTodo({
	id,
	paneId,
	index,
	todo,
	editing,
	setEditing,
	onGoToReply,
}: {
	id: string;
	paneId: string;
	index: number;
	todo: BriefTodo;
	editing: boolean;
	setEditing: (on: boolean) => void;
	onGoToReply?: () => void;
}) {
	const updateTodo = usePaneMeta((s) => s.updateTodo);
	const editTodo = usePaneMeta((s) => s.editTodo);
	const {
		attributes,
		listeners,
		setNodeRef,
		setActivatorNodeRef,
		transform,
		transition,
		isDragging,
	} = useSortable({ id });
	return (
		<li
			ref={setNodeRef}
			style={{ transform: CSS.Transform.toString(transform), transition }}
			className={cn(
				"group relative flex items-start gap-2 rounded-[7px] bg-accent px-2 py-1.5 text-[14px] leading-relaxed",
				isDragging && "z-10 shadow-md",
			)}
		>
			<span
				ref={setActivatorNodeRef}
				{...attributes}
				{...listeners}
				title="Drag to reorder"
				className={cn(
					"-mr-1 mt-[1px] shrink-0 cursor-grab select-none text-[12px] text-faint-foreground hover:text-muted-foreground active:cursor-grabbing",
					isDragging ? "opacity-100" : "opacity-0 group-hover:opacity-100",
				)}
			>
				⠿
			</span>
			<input
				type="checkbox"
				checked={!!todo.done}
				onChange={(event) => updateTodo(paneId, index, event.target.checked)}
				aria-label="Done"
				className="mt-1 shrink-0 accent-primary"
			/>
			{/* The reply's links sit under the text: beside it they left it a few words a line. */}
			<div className="flex min-w-0 flex-1 flex-col">
				{editing ? (
					<textarea
						dir="auto"
						// biome-ignore lint/a11y/noAutofocus: opened by clicking the item
						autoFocus
						defaultValue={todo.text}
						aria-label="Edit to-do"
						onFocus={(event) => event.currentTarget.select()}
						onBlur={(event) => {
							editTodo(paneId, index, event.currentTarget.value);
							setEditing(false);
						}}
						onKeyDown={(event) => {
							if (event.key === "Enter" && !event.shiftKey) {
								event.preventDefault();
								editTodo(paneId, index, event.currentTarget.value);
								setEditing(false);
							}
						}}
						className="min-w-0 flex-1 resize-none rounded border border-border bg-transparent px-1 text-foreground outline-none [field-sizing:content]"
					/>
				) : (
					<button
						type="button"
						dir="auto"
						title="Click to edit"
						onClick={() => setEditing(true)}
						className={cn(
							"min-w-0 flex-1 cursor-text whitespace-pre-wrap break-words text-left",
							todo.done
								? "text-faint-foreground line-through"
								: "font-medium text-foreground",
						)}
					>
						{todo.text}
					</button>
				)}
				{todo.reply && !editing && (
					<div className="flex gap-3">
						<button
							type="button"
							title="Go to the reply this was saved from"
							onClick={() => {
								useReplyJump.getState().jump(paneId, todo.reply ?? "");
								onGoToReply?.();
							}}
							className="text-[11px] text-link hover:underline"
						>
							Go to reply
						</button>
						<button
							type="button"
							title="Copy a link to this reply, to paste in a prompt here or in another session"
							onClick={() => copyReplyLink(paneId, todo.reply ?? "")}
							className="text-[11px] text-link hover:underline"
						>
							Copy link to reply
						</button>
					</div>
				)}
			</div>
			<button
				type="button"
				title="Remove to-do"
				onClick={() => updateTodo(paneId, index)}
				className="text-[12px] text-faint-foreground opacity-0 hover:text-danger group-hover:opacity-100"
			>
				×
			</button>
		</li>
	);
}

/**
 * The agent's action items are replaced by its next message - this copies
 * them into My notes, where they stay until you tick or remove them.
 */
function AddToMyTodos({ paneId, items }: { paneId: string; items: string[] }) {
	const todos = usePaneMeta((s) => s.todosByPane[paneId]) ?? [];
	const addTodos = usePaneMeta((s) => s.addTodos);
	const have = new Set(todos.map((t) => t.from ?? t.text));
	const added = items.every((item) => have.has(item.trim()));
	return (
		<button
			type="button"
			disabled={added}
			onClick={() => addTodos(paneId, items)}
			className="mt-1 text-[11px] text-link hover:underline disabled:text-faint-foreground disabled:no-underline"
		>
			{added ? "In my to-dos ✓" : "+ Add to my to-dos"}
		</button>
	);
}

function Section({
	label,
	divided,
	icon: Icon,
	tone,
	collapsible,
	children,
}: {
	label: string;
	/** Its heading folds it. Starts folded, so the heading is highlighted. */
	collapsible?: boolean;
	/** A text color for the whole section, in place of the muted ones. */
	tone?: string;
	/** Link sections get a rule above, so types don't run together. */
	divided?: boolean;
	/** A link section's source mark, the same one its feed tab shows. Muted like
	 *  the label: a brand-coloured dot here only added noise. */
	icon?: IconType;
	children: React.ReactNode;
}) {
	const Wrapper = collapsible ? "details" : "div";
	const Heading = collapsible ? "summary" : "div";
	return (
		<Wrapper
			className={`group/section flex flex-col gap-1 ${divided ? "border-t border-border pt-3" : ""}`}
		>
			<Heading
				className={cn(
					"flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[.4px] text-muted-foreground",
					collapsible &&
						"cursor-pointer list-none select-none rounded bg-attention/15 px-1.5 py-1 text-attention-ink hover:bg-attention/25",
					tone,
				)}
			>
				{Icon && <Icon className="size-3 shrink-0" aria-hidden />}
				{label}
				{collapsible && (
					<span
						aria-hidden
						className="inline-block transition-transform group-open/section:rotate-90"
					>
						›
					</span>
				)}
			</Heading>
			<div
				className={cn(
					"whitespace-pre-wrap break-words text-[13px] leading-relaxed text-soft-foreground",
					tone,
				)}
			>
				{children}
			</div>
		</Wrapper>
	);
}

/** What this session's talks with teammates' agents came to, each a click from its turns. */
function AgentTalkSection({ paneId }: { paneId: string }) {
	const on = electronTrpc.agentTalk.settings.useQuery().data?.on === true;
	const { data } = electronTrpc.agentTalk.conversations.useQuery(
		{ paneId },
		{ enabled: on, refetchInterval: 5_000 },
	);
	const summed = on ? data?.filter((c) => c.digest) : undefined;
	if (!summed?.length) return null;
	return (
		<Section label="Agent to agent" icon={AgentTalkIcon} tone="text-link">
			{summed.map((c) => (
				<Link
					key={c.id}
					to="/agent-talk"
					search={{ open: c.id }}
					title="Open the conversation"
					className="line-clamp-3 hover:underline"
				>
					<span className="font-semibold">{c.name}:</span> {c.digest?.gist}
				</Link>
			))}
		</Section>
	);
}

/** GitHub's own colours, so merged/open/closed read without a legend. */
const STATE_CHIP: Record<string, { label: string; className: string }> = {
	MERGED: { label: "merged", className: PILL.brand },
	OPEN: { label: "open", className: PILL.success },
	DRAFT: { label: "draft", className: "bg-secondary text-muted-foreground" },
	CLOSED: { label: "closed", className: PILL.danger },
};

function Chip({
	label,
	className,
	title,
}: {
	label: string;
	className: string;
	title?: string;
}) {
	return (
		<span
			title={title}
			className={`inline-block max-w-[130px] shrink-0 truncate rounded-[4px] px-[5px] align-bottom text-[10px] font-medium ${className}`}
		>
			{label}
		</span>
	);
}

function StateChip({
	status,
}: {
	status:
		| {
				state: string | null;
				isDraft?: boolean;
				conflicting?: boolean;
				base?: string | null;
		  }
		| null
		| undefined;
}) {
	// An open PR that can't merge says so on its own row: right-click fixes it.
	if (status?.state === "OPEN" && status.conflicting)
		return (
			<Chip
				title={`Conflicts with ${status.base ?? "its base"} - right-click to have the session fix them`}
				label="conflicts"
				className={PILL.danger}
			/>
		);
	// No chip while the lookup is in flight, or when gh couldn't answer.
	// isDraft is optional: a main process older than the renderer won't send it.
	const state =
		status?.isDraft && status.state === "OPEN" ? "DRAFT" : status?.state;
	const chip = state ? STATE_CHIP[state] : undefined;
	if (!chip) return null;
	return <Chip label={chip.label} className={chip.className} />;
}

/**
 * A pull request as the brief shows it: "#12 Its title", then its state and
 * its checks as chips. Today's session lines show the same line. The rest of
 * the props go on the button: a tooltip around it hears the pointer, and finds
 * where to open, through them.
 */
export function PrLine({
	pr,
	status,
	...button
}: Omit<React.ComponentProps<"button">, "onClick"> & {
	pr: PullRequestLink;
	status:
		| (NonNullable<Parameters<typeof StateChip>[0]["status"]> &
				NonNullable<Parameters<typeof ChecksChip>[0]["status"]> & {
					title?: string | null;
				})
		| null
		| undefined;
}) {
	return (
		<button
			{...button}
			type="button"
			onClick={() => openUrl(pr.url)}
			className="flex min-w-0 items-center gap-1.5 text-left text-[12px] text-link hover:underline"
		>
			<span className="truncate">{prLabel(pr, status?.title)}</span>
			<StateChip status={status} />
			<ChecksChip status={status ?? null} />
		</button>
	);
}

// A Jira status category's colour: done like a merged PR, in progress like a
// running agent, anything else (To Do, Backlog) a plain fact. A ticket closed
// without the work (Rejected, Won't Do) is in the Done category too, so it's
// matched by name and shown red.
const JIRA_CHIP: Record<string, string> = {
	Done: PILL.brand,
	"In Progress": PILL.working,
};
const JIRA_DROPPED = /^(rejected|won'?t (do|fix)|declined|cancell?ed)$/i;

/** A Jira ticket's status in its own words - "closed", "in review". */
function JiraChip({
	status,
}: {
	status: { status: string; statusCategory: string } | undefined;
}) {
	if (!status) return null;
	return (
		<Chip
			label={status.status.toLowerCase()}
			className={
				JIRA_DROPPED.test(status.status)
					? PILL.danger
					: (JIRA_CHIP[status.statusCategory] ?? PILL.neutral)
			}
		/>
	);
}

/**
 * CI in one word, so "did Bugbot finish?" stops being a trip to the browser.
 * While something is running it names the check rather than counting them -
 * one pending check is the whole answer, and it's usually the bot.
 */
function ChecksChip({
	status,
}: {
	status: {
		state: string | null;
		pending: string[];
		awaiting?: string[];
		failed: string[];
		passed: number;
	} | null;
}) {
	// CI only matters while the PR can still change - merged/closed is final.
	if (!status || status.state !== "OPEN") return null;
	const { pending, awaiting = [], failed, passed } = status;
	if (pending.length > 0) {
		return (
			<Chip
				title={pending.join("\n")}
				label={
					pending.length === 1 ? `${pending[0]}…` : `${pending.length} running…`
				}
				className={PILL.attention}
			/>
		);
	}
	if (failed.length > 0) {
		return (
			<Chip
				title={failed.join("\n")}
				label={failed.length === 1 ? `✗ ${failed[0]}` : `✗ ${failed.length}`}
				className={PILL.danger}
			/>
		);
	}
	if (awaiting.length > 0) {
		return (
			<Chip
				title={awaiting.join("\n")}
				label="awaiting apply"
				className={PILL.attention}
			/>
		);
	}
	// Nothing ran (no CI on this repo) is not the same as everything passed.
	if (passed === 0) return null;
	return <Chip label={`✓ ${passed}`} className={PILL.success} />;
}

/**
 * A link's tooltip: what it is - a title, then a line about it - then where it
 * lives, each set apart so it reads at a glance. With nothing known about the
 * link it's the url alone.
 */
function LinkHover({
	url,
	title,
	summary,
}: {
	url: string;
	title?: string | null;
	summary?: string | null;
}) {
	return (
		<div className="flex flex-col gap-1.5 px-0.5 py-1 font-normal text-pretty">
			{title && (
				<div className="text-[13px] font-semibold leading-snug text-foreground">
					{title}
				</div>
			)}
			{summary && (
				<div className="text-[12px] leading-relaxed text-soft-foreground">
					{summary}
				</div>
			)}
			<div className="break-all text-[11px] text-faint-foreground">
				{url.replace(/^https:\/\//, "")}
			</div>
		</div>
	);
}

/**
 * A link's hover: the full message or url, up after 150ms. The native `title`
 * tooltip waits the OS's ~1s and can't be told otherwise.
 * Selectable, so the PR title or url can be copied (the app is select-none).
 */
function Hover({
	text,
	children,
}: {
	text: React.ReactNode;
	children: React.ReactNode;
}) {
	return (
		<Tooltip delayDuration={150}>
			<TooltipTrigger asChild>{children}</TooltipTrigger>
			<TooltipContent
				side="left"
				dir="auto"
				className="max-w-[360px] cursor-text select-text whitespace-pre-wrap break-words text-left"
			>
				{text}
			</TooltipContent>
		</Tooltip>
	);
}

/** A duplicate or drop call on the session, with where it came from. */
export interface BriefDrop extends CatchUpSuggestion {
	/** Opens the other card, on a duplicate. */
	open?: () => void;
	/** Merges the two cards into one session, on a duplicate. */
	merge?: () => void;
}

/**
 * Says up top that the board thinks this task is a duplicate or can be
 * dropped, so you Done it instead of reading the rest. On a duplicate the
 * click opens the other card and Merge makes the two one session.
 */
function DropBanner({ drop }: { drop: BriefDrop }) {
	const label = drop.kind === "duplicate" ? "Duplicate?" : "Can be dropped?";
	return (
		<div
			className={cn(
				"flex items-start gap-2 rounded-[5px] px-2 py-1.5 text-[12px] font-medium",
				PILL.attention,
			)}
		>
			<button
				type="button"
				disabled={!drop.open}
				title={drop.open ? "Open the other session" : undefined}
				onClick={drop.open}
				className="min-w-0 flex-1 text-left enabled:hover:brightness-125"
			>
				{label} {drop.why}
				<span className="font-normal opacity-70"> - {drop.from}</span>
			</button>
			{drop.merge && (
				<button
					type="button"
					title="Merge - one new session carries both on as one task; these two go to Done"
					onClick={drop.merge}
					className="shrink-0 underline underline-offset-2 hover:brightness-125"
				>
					Merge
				</button>
			)}
		</div>
	);
}

/** Hover-revealed control that moves a found resource under "Hidden". */
function HideButton({ onClick }: { onClick: () => void }) {
	return (
		<button
			type="button"
			title="Hide from the brief"
			onClick={onClick}
			className="ml-auto shrink-0 text-[11px] text-faint-foreground opacity-0 hover:text-soft-foreground group-hover:opacity-100"
		>
			hide
		</button>
	);
}

/** "odin #278" from a PR url, for a toast - the title runs long. */
const shortPr = (url: string) =>
	url.replace(
		/^https:\/\/github\.com\/[\w.-]+\/([\w.-]+)\/pull\/(\d+).*$/,
		"$1 #$2",
	);

/**
 * Right-click on a PR: close it. A PR a session opened that you've decided
 * against - a duplicate, a second take on the same change - is otherwise a
 * trip to the browser. A merged or closed one can't be, so the item says that
 * instead of vanishing and leaving the right-click dead. An open one that
 * conflicts with its base also gets Fix merge conflicts, which asks the
 * session to resolve them - resumed first when Claude has exited.
 */
function PrMenu({
	url,
	paneId,
	status,
	children,
}: {
	url: string;
	paneId: string;
	/** GitHub's answer once it came: OPEN / MERGED / CLOSED, and whether it conflicts. */
	status?: {
		state: string | null;
		conflicting?: boolean;
		base?: string | null;
	} | null;
	children: React.ReactNode;
}) {
	const utils = electronTrpc.useUtils();
	const send = useSendToSession();
	const name = shortPr(url);
	const state = status?.state;
	const conflicting = state === "OPEN" && !!status?.conflicting;
	const fixConflicts = async () => {
		const text = fixConflictsMessage(url, status?.base ?? null);
		try {
			await send(paneId, text);
			toast.success(`Asked the session to fix ${name}'s conflicts`);
		} catch (error) {
			toast.error(`Couldn't ask the session about ${name}`, {
				description: error instanceof Error ? error.message : String(error),
			});
		}
	};
	const close = electronTrpc.terminal.closePullRequest.useMutation({
		onSuccess: (result) => {
			if (!result.closed) {
				toast.error(`Couldn't close ${name}`, { description: result.error });
				return;
			}
			toast.success(`Closed ${name}`);
			// Every brief's states, not this panel's alone: the chip reads
			// "closed" and the once-a-minute poll on it stops.
			void utils.terminal.pullRequestStates.invalidate();
		},
		onError: (error) =>
			toast.error(`Couldn't close ${name}`, { description: error.message }),
	});
	const final = state === "MERGED" || state === "CLOSED";
	const label =
		state === "MERGED"
			? "Already merged"
			: state === "CLOSED"
				? "Already closed"
				: close.isPending
					? "Closing…"
					: "Close pull request";
	return (
		<ContextMenu>
			{/* Stop here: a card around the brief has a right-click menu of its own. */}
			<ContextMenuTrigger
				asChild
				onContextMenu={(event) => event.stopPropagation()}
			>
				{children}
			</ContextMenuTrigger>
			<ContextMenuContent className="w-[190px]">
				{conflicting && (
					<ContextMenuItem
						onSelect={() => void fixConflicts()}
						className="text-[12px]"
					>
						Fix merge conflicts
					</ContextMenuItem>
				)}
				<ContextMenuItem
					variant={final ? "default" : "destructive"}
					disabled={final || close.isPending}
					onSelect={() => close.mutate({ url })}
					className="text-[12px]"
				>
					{label}
				</ContextMenuItem>
			</ContextMenuContent>
		</ContextMenu>
	);
}

/** "Slack thread" or "Slack threads", counting the found one and yours. */
function plural(label: string, found: unknown, mine: unknown[]): string {
	const count = Array.isArray(found) ? found.length : found ? 1 : 0;
	return count + mine.length > 1 ? `${label}s` : label;
}

/**
 * A link's name: the label the session gave it, else the start of the
 * sentence it sat in. "Open artifact" says nothing, so it is only the last resort.
 */
function linkName(said: BriefMessage[], url: string, fallback: string): string {
	const context = linkContext(said, url);
	return context?.title ?? context?.summary ?? fallback;
}

/**
 * The hover's half of the brief: the goal, and what the session is waiting on
 * you for. Both are cache hits - the board warms the written brief, and the
 * transcript is the one the card's pills already read.
 */
export function HoverBrief({ sessionId }: { sessionId?: string | null }) {
	const { data: transcript } =
		electronTrpc.terminal.readClaudeTranscript.useQuery(
			{ sessionId: sessionId ?? "" },
			{ enabled: !!sessionId, retry: false, staleTime: 60_000 },
		);
	const { data: written } =
		electronTrpc.terminal.summarizeClaudeSession.useQuery(
			{ sessionId: sessionId ?? "" },
			{ enabled: !!sessionId, retry: false, staleTime: 30_000 },
		);
	const todo = transcript ? actionItems(transcript.messages) : [];
	return (
		<>
			{written?.goal && (
				<div className="border-t border-border pt-2">
					<div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
						Goal
					</div>
					<div className="break-words text-[13px] leading-relaxed text-soft-foreground">
						{written.goal}
					</div>
				</div>
			)}
			{todo.length > 0 && (
				<div className="border-t border-border pt-2">
					<div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-attention">
						Action items
					</div>
					<ol className="list-decimal space-y-0.5 pl-4 text-[13px] leading-relaxed text-soft-foreground">
						{todo.map((item) => (
							<li key={item} className="break-words">
								{item}
							</li>
						))}
					</ol>
				</div>
			)}
		</>
	);
}

export function SessionBrief({
	paneId,
	cwd,
	claudeSessionId,
	marker,
	live,
	launch = null,
	starting = false,
	drop = null,
	actions,
	onClose,
}: {
	paneId: string;
	cwd: string | null;
	claudeSessionId: string | null;
	/** Card title - identifies the transcript for sessions launched without an id. */
	marker: string;
	live: boolean;
	/** The pane's launch brief - the row it was started from. */
	launch?: string | null;
	/** Queued or launching: no transcript yet is expected, not an error. */
	starting?: boolean;
	/** The board's call that this is a duplicate or can be dropped. */
	drop?: BriefDrop | null;
	/** Buttons at the right end of the header. */
	actions?: React.ReactNode;
	/** Closes the panel, from the ⓘ Brief chip in its header. */
	onClose?: () => void;
}) {
	const sendKeys = useHotkeyDisplay("SUBMIT").text;
	// Same lookup Resume uses: the pane's own conversation id, then the legacy
	// localStorage mirror for panes launched before that was recorded, then -
	// for the oldest ones, which have neither - the newest transcript in the
	// session's directory that mentions the task.
	// Your own notes. Written straight to the persisted store on each keystroke:
	// it's a handful of characters into localStorage, and anything cleverer
	// (debounce, save button) can lose the last words you typed.
	const notes = usePaneMeta((s) => s.notesByPane[paneId] ?? "");
	const setNotes = usePaneMeta((s) => s.setNotes);
	const addTodo = usePaneMeta((s) => s.addTodo);
	const submitNote = () => {
		addTodo(paneId, notes);
		setNotes(paneId, "");
	};
	// Links you attach yourself - the brief only finds what the transcript quotes.
	const links = usePaneMeta((s) => s.linksByPane[paneId]) ?? [];
	const addLink = usePaneMeta((s) => s.addLink);
	const removeLink = usePaneMeta((s) => s.removeLink);
	const [draftLink, setDraftLink] = useState("");
	// Type `@` in the box and Library's artifacts, links, Notion pages, Slack
	// bookmarks and docs are searchable; picking one adds it, named by its title.
	const { items: library } = useLibraryItems();
	const [libraryPick, setLibraryPick] = useState(0);
	const [libraryClosed, setLibraryClosed] = useState(false);
	const atToken = libraryClosed ? undefined : fileToken(draftLink);
	const libraryMatches =
		atToken === undefined
			? []
			: matchLibrary(library, atToken, true, 8).map(({ item }) => item);
	const activePick = Math.min(
		libraryPick,
		Math.max(libraryMatches.length - 1, 0),
	);
	const pickLibrary = (item: LibraryItem) => {
		// A saved doc has no url: it goes in as the file, like a dropped one.
		addLink(paneId, item.url ?? fileUrl(item.key), item.title);
		setDraftLink(insertMention(draftLink, "").trim());
		setLibraryPick(0);
	};
	const hiddenUrls = usePaneMeta((s) => s.hiddenByPane[paneId]) ?? [];
	const setHidden = usePaneMeta((s) => s.setHidden);
	const hide = (url: string) => setHidden(paneId, url, true);
	// Your own names for artifacts: the one guessed from the transcript is often stale.
	const names = usePaneMeta((s) => s.namesByPane[paneId]);
	const setName = usePaneMeta((s) => s.setName);
	const [renaming, setRenaming] = useState<string | null>(null);

	const mirrored = usePaneMeta((s) => s.sessionIdByPane[paneId]);
	const known = claudeSessionId ?? mirrored ?? null;
	const { data: found, isFetching: isSearching } =
		electronTrpc.terminal.findClaudeSession.useQuery(
			{ cwd: cwd ?? "", marker },
			{ enabled: !known && !!cwd, retry: false },
		);
	const sessionId = known ?? found?.sessionId ?? null;

	// The written brief. Slow the first time (a `claude -p` spawn, ~7s), then
	// cached in the main process until the session says something new.
	const {
		data: written,
		isFetching: isWriting,
		error,
	} = electronTrpc.terminal.summarizeClaudeSession.useQuery(
		{ sessionId: sessionId ?? "" },
		{
			enabled: !!sessionId,
			retry: false,
			staleTime: 30_000,
			// A live agent keeps working; an unchanged transcript costs one stat.
			refetchInterval: live ? 60_000 : false,
		},
	);

	// Facts, straight from the transcript - they cost nothing and they're the
	// part of the panel that stays true while the brief is still being written.
	const { data: transcript } =
		electronTrpc.terminal.readClaudeTranscript.useQuery(
			{ sessionId: sessionId ?? "" },
			{
				enabled: !!sessionId,
				retry: false,
				refetchInterval: live ? 15_000 : false,
			},
		);
	const facts = transcript ? sessionBrief(transcript.messages) : null;
	// `credential` is missing until main restarts onto it.
	const credential = transcript?.credential
		? credentialFacts(transcript.credential)
		: null;
	// The agent's own ACTION ITEMS list, verbatim - the model paraphrasing it
	// came out as "execute the six action items", which tells you nothing.
	const todo = transcript ? actionItems(transcript.messages) : [];
	const askedAt = transcript?.messages.findLast(
		(m) => m.role === "assistant",
	)?.at;
	// `links` is missing until main restarts onto it; the tail still has most.
	const linkSource = transcript
		? (transcript.links ?? transcript.messages)
		: null;
	// The PR the session was launched on is its subject even when a teammate
	// opened it and the replies only call it "#12": a review lists what it
	// reviewed.
	const launchPr = launchPullRequest(launch);
	const launchThread = launchSlackLink(launch);
	const linkedPrs = linkSource ? pullRequests(linkSource) : [];
	const allPrs =
		launchPr && !linkedPrs.some((pr) => pr.url === launchPr.url)
			? [...linkedPrs, launchPr]
			: linkedPrs;
	const foundThread = linkSource ? slackThread(linkSource) : null;
	const foundPage = linkSource ? notionPage(linkSource) : null;
	const foundIssue = linkSource ? jiraIssue(linkSource) : null;
	const foundArtifacts = linkSource ? artifactLinks(linkSource) : [];
	const foundEmail = emailLink(launch, linkSource ?? []);
	// Only rules that actually fired, and on which PR - not every rule the
	// launch prompt listed. `rules` is missing until main restarts onto it.
	const rules = transcript?.rules ?? [];
	// What you hid drops out of its section; the "Hidden" fold below lists it.
	const isHidden = (url: string) => hiddenUrls.includes(url);
	const prs = allPrs.filter((pr) => !isHidden(pr.url));
	const thread = foundThread && !isHidden(foundThread) ? foundThread : null;
	const page = foundPage && !isHidden(foundPage.url) ? foundPage : null;
	const issue = foundIssue && !isHidden(foundIssue.url) ? foundIssue : null;
	const artifacts = foundArtifacts.filter((url) => !isHidden(url));
	const email = foundEmail && !isHidden(foundEmail) ? foundEmail : null;
	// An <a> in the renderer would navigate the app window; PRs open in a browser.

	// The links on the ticket the session is about - its PRs, thread, pages -
	// listed beside yours, whoever wrote them. The launch row's ticket first.
	const ticketKey =
		jiraKey(sourceLink(launch)?.url ?? "") ?? foundIssue?.key ?? null;
	const { data: ticketLinks = [] } = electronTrpc.work.jiraIssueLinks.useQuery(
		{ key: ticketKey ?? "" },
		{ enabled: !!ticketKey, retry: false, staleTime: 60_000 },
	);
	const yours = links.map((link) =>
		typeof link === "string" ? { url: link } : (link as BriefLink),
	);
	const withTicket = [
		...yours,
		...ticketLinks
			.filter((url) => !yours.some((link) => link.url === url))
			.map((url) => ({ url }) as BriefLink),
	];

	// Links you added, filed under the section they belong to. One the
	// transcript already surfaced isn't listed twice.
	const surfaced = new Set(
		[
			foundIssue?.url,
			foundThread,
			foundPage?.url,
			...foundArtifacts,
			foundEmail,
			...allPrs.map((pr) => pr.url),
		].filter(Boolean),
	);
	const allAdded = withTicket.filter((link) => !surfaced.has(link.url));
	const added = allAdded.filter((link) => !isHidden(link.url));
	const mine = (kind: LinkKind) =>
		added.filter((link) => linkKind(link.url) === kind);

	// Channel, author and opening line for every Slack link on the panel, so
	// two "Slack thread"s say which conversation each one is. Cached in main.
	const slackUrls = [
		foundThread,
		launchThread,
		...allAdded.map((link) => link.url),
	].filter(
		(url): url is string => !!url && /\.slack\.com\/archives\//.test(url),
	);
	const { data: previews } = electronTrpc.slack.previews.useQuery(
		{ urls: slackUrls },
		{
			enabled: slackUrls.length > 0,
			retry: false,
			staleTime: Infinity,
			// Slack sends `:slightly_smiling_face:`; the link and its hover show 🙂.
			select: (data) =>
				Object.fromEntries(
					Object.entries(data).map(([url, preview]) => [
						url,
						preview && {
							...preview,
							text: emojify(preview.text),
							full: preview.full && emojify(preview.full),
						},
					]),
				),
		},
	);
	const threadPreview = thread ? previews?.[thread] : null;
	// The message's first line when Slack sent none: the opening prompt quotes it.
	const threadPosted =
		thread && !threadPreview
			? postedMessage(transcript?.messages ?? [], thread)?.split("\n")[0]
			: null;

	// Which of them shipped, and what CI is still chewing on. One `gh pr view`
	// per link, so poll only while a PR is still open - a merged one never
	// changes again, and the panel is otherwise spawning subprocesses forever.
	// Once a minute: every open panel polls every open PR, and the calls share
	// one hourly GitHub quota per account with every other tool on it.
	// Asked for every PR, hidden ones too: hiding one must not change the query
	// key, or the states blank out and the list re-sorts under your cursor
	// while you hide the next one.
	const stateUrls = [
		...allPrs.map((pr) => pr.url),
		...allAdded
			.filter((link) => linkKind(link.url) === "pr")
			.map((link) => link.url),
	];
	const { data: prStates } = electronTrpc.terminal.pullRequestStates.useQuery(
		{ urls: stateUrls },
		{
			enabled: stateUrls.length > 0,
			retry: false,
			// A PR the session just linked keeps the others' chips while it loads.
			placeholderData: (previous) => previous,
			staleTime: 30_000,
			// The poll pauses while Odin is in the background - where you merge
			// the PR - so look again the moment you're back. The board turns this
			// off for its many cards; the brief is one panel.
			refetchOnWindowFocus: "always",
			refetchInterval: (query) =>
				Object.values(
					claimOpened(linkSource ?? [], query.state.data ?? {}),
				).some((status) => status?.state === "OPEN" && status.mine !== false) &&
				60_000,
			select: (states) => claimOpened(linkSource ?? [], states),
		},
	);
	// Only what's still on the panel - a URL the transcript stopped quoting, or
	// a link you removed, doesn't linger in the fold.
	const hiddenList = [
		foundIssue && { url: foundIssue.url, label: foundIssue.key },
		foundThread && {
			url: foundThread,
			label: previews?.[foundThread]?.text ?? "Slack thread",
		},
		...allPrs.map((pr) => ({
			url: pr.url,
			label: prLabel(pr, prStates?.[pr.url]?.title),
		})),
		foundPage && {
			url: foundPage.url,
			label: foundPage.title ?? "Notion page",
		},
		...foundArtifacts.map((url) => ({ url, label: "Artifact" })),
		foundEmail && { url: foundEmail, label: "Email" },
		...allAdded.map((link) => ({
			url: link.url,
			label: link.name ?? previews?.[link.url]?.text ?? linkLabel(link.url),
		})),
	].filter(
		(item): item is { url: string; label: string } =>
			!!item && isHidden(item.url),
	);

	// Every linked ticket's status in one search. A ticket moves slowly, so a
	// minute between looks is plenty.
	const jiraKeys = [
		foundIssue?.key,
		...allAdded
			.filter((link) => linkKind(link.url) === "jira")
			.map((link) => jiraKey(link.url)),
	].filter((key): key is string => !!key);
	const { data: jiraStates } = electronTrpc.work.jiraIssueStates.useQuery(
		{ keys: jiraKeys },
		{
			enabled: jiraKeys.length > 0,
			retry: false,
			staleTime: 30_000,
			refetchInterval: 60_000,
		},
	);
	// Someone else's PR the session only linked isn't one of its PRs. Listed
	// until its author is known, so the section doesn't flash empty. One you
	// added yourself stays: `added` skips it as already surfaced.
	const addedUrls = new Set(withTicket.map((link) => link.url));
	// The PRs the Slack message it was launched on lists are its subject too:
	// a review of a builder's "In review" post lists what it reviewed.
	const launchListed = listedPullRequests(
		launchThread &&
			(previews?.[launchThread]?.full ??
				postedMessage(transcript?.messages ?? [], launchThread)),
	);
	const asked = askedPullRequests(linkSource ?? []);
	const ownPrs = briefPullRequests(
		prs,
		prStates ?? undefined,
		new Set([
			...(launchPr ? [launchPr.url] : []),
			...launchListed,
			...asked,
			...actionItemPullRequests(transcript?.messages ?? []),
			...addedUrls,
		]),
	);

	// A PR that conflicts with its base can't merge until the session resolves
	// it, so it leads the panel rather than hiding in a chip down the list.
	const conflicts = mergeConflicts(
		Object.fromEntries(
			Object.entries(prStates ?? {}).filter(([url]) => !isHidden(url)),
		),
	);
	const conflictNote = conflicts.length > 0 && (
		<div className="flex flex-col gap-0.5 rounded-[5px] bg-attention/10 px-2 py-1.5 text-[12px] font-medium text-attention">
			{conflicts.map((line) => (
				<div key={line}>{line}</div>
			))}
		</div>
	);

	// Every link's hover. A PR's comes from GitHub, a Slack link's from Slack
	// (the whole message - the link shows two lines of it); the rest say what
	// the session said the link is. `full`, `title` and `summary` are missing
	// until main restarts onto the procedures that return them.
	const said = transcript
		? [...(transcript.links ?? []), ...transcript.messages]
		: [];
	const hoverFor = (url: string, name?: string | null) => {
		if (linkKind(url) === "pr") {
			const pr = prStates?.[url];
			return <LinkHover url={url} title={pr?.title} summary={pr?.summary} />;
		}
		const preview = previews?.[url];
		if (preview)
			return (
				<LinkHover
					url={url}
					title={[preview.channel, preview.author].filter(Boolean).join(" · ")}
					summary={preview.full ?? preview.text}
				/>
			);
		const posted = postedMessage(said, url);
		if (posted)
			return (
				<LinkHover url={url} title="Slack thread" summary={emojify(posted)} />
			);
		const context = linkContext(said, url);
		return (
			<LinkHover
				url={url}
				title={name ?? context?.title ?? linkLabel(url)}
				summary={context?.summary}
			/>
		);
	};

	// A link you added: your name for it, else what Slack says the message is,
	// else its kind; the line under it says where it lives. Removable, since
	// it's yours.
	const myLink = ({ url, name }: BriefLink) => {
		const preview = previews?.[url];
		const kind = linkLabel(url);
		const title = name ?? preview?.text ?? kind;
		const where = [
			title === kind ? null : kind,
			preview?.channel,
			preview?.author,
		]
			.filter(Boolean)
			.join(" · ");
		const row = (
			<div key={url} className="group flex items-start gap-1.5">
				<Hover text={hoverFor(url, name)}>
					<button
						type="button"
						onClick={() => openUrl(url)}
						className="min-w-0 flex-1 text-left hover:underline"
					>
						{/* dir="auto": a Hebrew message reads right-to-left and clamps at
						    its own end, not mid-sentence. Still left-aligned, so the
						    panel keeps one edge. */}
						<div
							dir="auto"
							className="line-clamp-2 text-left text-[12px] text-link"
						>
							{title} ↗
						</div>
						{where && (
							<div className="truncate text-[11px] text-muted-foreground">
								{where}
							</div>
						)}
					</button>
				</Hover>
				{linkKind(url) === "jira" && (
					<JiraChip status={jiraStates?.[jiraKey(url) ?? ""]} />
				)}
				{linkKind(url) === "pr" && (
					<>
						<StateChip status={prStates?.[url]} />
						<ChecksChip status={prStates?.[url] ?? null} />
					</>
				)}
				<HideButton onClick={() => hide(url)} />
				{yours.some((link) => link.url === url) && (
					<button
						type="button"
						title="Remove link"
						onClick={() => removeLink(paneId, url)}
						className="text-[12px] text-faint-foreground opacity-0 hover:text-danger group-hover:opacity-100"
					>
						×
					</button>
				)}
			</div>
		);
		return linkKind(url) === "pr" ? (
			<PrMenu key={url} url={url} paneId={paneId} status={prStates?.[url]}>
				{row}
			</PrMenu>
		) : (
			row
		);
	};

	// The resources - Jira, Slack, PRs, Notion, artifacts, links you added.
	// Outside the transcript branch: the ones you added are yours, and a
	// session with no readable conversation still has them.
	const resources = (
		<>
			{(issue || mine("jira").length > 0) && (
				<Section
					label={plural("Jira ticket", issue, mine("jira"))}
					divided
					icon={SiJira}
				>
					<div className="flex flex-col gap-1">
						{issue && (
							<div className="group flex items-center gap-1.5">
								<Hover text={hoverFor(issue.url, issue.key)}>
									<button
										type="button"
										onClick={() => openUrl(issue.url)}
										className="truncate text-left text-[12px] text-link hover:underline"
									>
										{issue.key} ↗
									</button>
								</Hover>
								<JiraChip status={jiraStates?.[issue.key]} />
								<HideButton onClick={() => hide(issue.url)} />
							</div>
						)}
						{mine("jira").map(myLink)}
					</div>
				</Section>
			)}
			{(thread || mine("slack").length > 0) && (
				<Section
					label={plural("Slack thread", thread, mine("slack"))}
					divided
					icon={SiSlack}
				>
					<div className="flex flex-col gap-1.5">
						{thread && (
							<div className="group flex items-start gap-1.5">
								<div className="min-w-0 flex-1">
									<Hover text={hoverFor(thread)}>
										<button
											type="button"
											onClick={() => openUrl(thread)}
											dir="auto"
											className="line-clamp-2 w-full text-left text-[12px] text-link hover:underline"
										>
											{threadPreview?.text ??
												(threadPosted && emojify(threadPosted)) ??
												"Open thread"}{" "}
											↗
										</button>
									</Hover>
									{threadPreview && (
										<div className="truncate text-[11px] text-muted-foreground">
											{[threadPreview.channel, threadPreview.author]
												.filter(Boolean)
												.join(" · ")}
										</div>
									)}
								</div>
								<HideButton onClick={() => hide(thread)} />
							</div>
						)}
						{mine("slack").map(myLink)}
					</div>
				</Section>
			)}
			{(ownPrs.length > 0 || mine("pr").length > 0) && (
				<Section
					divided
					icon={LuGitPullRequest}
					label={
						ownPrs.length + mine("pr").length === 1
							? "Pull request"
							: "Pull requests"
					}
				>
					<div className="flex flex-col gap-1">
						{/* PRs you added go under their own repo too: listed after the
						    groups, one read as a PR of the last repo named. */}
						{byRepo<{ repo: string; pr?: PullRequestLink; link?: BriefLink }>([
							...ownPrs.map((pr) => ({ repo: pr.repo, pr })),
							...mine("pr").map((link) => ({ repo: prRepo(link.url), link })),
						]).map(([repo, rows]) => (
							<div key={repo} className="flex flex-col gap-1">
								<div className="mt-1 text-[11px] font-medium text-muted-foreground">
									{repo.split("/").pop()}
								</div>
								{rows.map(({ pr, link }) =>
									pr ? (
										<PrMenu
											key={pr.url}
											url={pr.url}
											paneId={paneId}
											status={prStates?.[pr.url]}
										>
											<div className="group flex items-center gap-1.5">
												<Hover text={hoverFor(pr.url)}>
													<PrLine pr={pr} status={prStates?.[pr.url]} />
												</Hover>
												<HideButton onClick={() => hide(pr.url)} />
											</div>
										</PrMenu>
									) : (
										link && myLink(link)
									),
								)}
							</div>
						))}
					</div>
				</Section>
			)}
			{(page || mine("notion").length > 0) && (
				<Section
					label={plural("Notion page", page, mine("notion"))}
					divided
					icon={SiNotion}
				>
					<div className="flex flex-col gap-1">
						{page && (
							<div className="group flex items-center gap-1.5">
								<Hover text={hoverFor(page.url, page.title)}>
									<button
										type="button"
										onClick={() => openUrl(page.url)}
										className="block min-w-0 flex-1 truncate text-left text-[12px] text-link hover:underline"
									>
										{page.title ?? "Notion page"} ↗
									</button>
								</Hover>
								<HideButton onClick={() => hide(page.url)} />
							</div>
						)}
						{mine("notion").map(myLink)}
					</div>
				</Section>
			)}
			{(artifacts.length > 0 || mine("artifact").length > 0) && (
				<Section
					label={plural("Artifact", artifacts, mine("artifact"))}
					divided
					icon={SiClaude}
				>
					<div className="flex flex-col gap-1">
						{artifacts.map((url) => (
							<div key={url} className="group flex items-center gap-1.5">
								{renaming === url ? (
									<input
										// biome-ignore lint/a11y/noAutofocus: opened by the rename click
										autoFocus
										defaultValue={names?.[url] ?? ""}
										placeholder={linkName(said, url, "Open artifact")}
										onFocus={(e) => e.currentTarget.select()}
										onBlur={(e) => {
											setName(paneId, url, e.currentTarget.value);
											setRenaming(null);
										}}
										onKeyDown={(e) => {
											if (e.key === "Enter") e.currentTarget.blur();
											if (e.key === "Escape") {
												e.currentTarget.value = names?.[url] ?? "";
												e.currentTarget.blur();
											}
										}}
										className="min-w-0 flex-1 rounded border border-border bg-transparent px-1 text-[12px] outline-none"
									/>
								) : (
									<Hover text={hoverFor(url)}>
										<button
											type="button"
											onClick={() => openUrl(url)}
											className="block min-w-0 flex-1 truncate text-left text-[12px] text-link hover:underline"
										>
											{names?.[url] ?? linkName(said, url, "Open artifact")} ↗
										</button>
									</Hover>
								)}
								<button
									type="button"
									title="Rename this link (empty brings back the found name)"
									onClick={() => setRenaming(url)}
									className="ml-auto shrink-0 text-[11px] text-faint-foreground opacity-0 hover:text-soft-foreground group-hover:opacity-100"
								>
									rename
								</button>
								<HideButton onClick={() => hide(url)} />
							</div>
						))}
						{mine("artifact").map(myLink)}
					</div>
				</Section>
			)}
			{(email || mine("email").length > 0) && (
				<Section
					label={plural("Email", email, mine("email"))}
					divided
					icon={SiGmail}
				>
					<div className="flex flex-col gap-1">
						{email && (
							<div className="group flex items-center gap-1.5">
								<Hover text={hoverFor(email)}>
									<button
										type="button"
										onClick={() => openUrl(email)}
										className="block min-w-0 flex-1 truncate text-left text-[12px] text-link hover:underline"
									>
										{linkName(said, email, "Open email")} ↗
									</button>
								</Hover>
								<HideButton onClick={() => hide(email)} />
							</div>
						)}
						{mine("email").map(myLink)}
					</div>
				</Section>
			)}
			{mine("other").length > 0 && (
				<Section label="Links" divided icon={LuLink}>
					<div className="flex flex-col gap-1">{mine("other").map(myLink)}</div>
				</Section>
			)}
		</>
	);

	return (
		// biome-ignore lint/a11y/noStaticElementInteractions: drop zone - a file dropped anywhere on the brief becomes one of your links
		<div
			onDragOver={(event) => {
				if (event.dataTransfer.types.includes("Files")) event.preventDefault();
			}}
			onDrop={(event) => {
				const files = [...event.dataTransfer.files];
				if (!files.length) return;
				event.preventDefault();
				for (const file of files) {
					const path = window.webUtils.getPathForFile(file);
					if (path) addLink(paneId, fileUrl(path), file.name);
				}
			}}
			className="flex w-[340px] shrink-0 flex-col border-l border-border bg-tertiary"
		>
			<div className="flex h-10 shrink-0 items-center gap-2 border-b border-border px-4 text-[10px] font-semibold uppercase tracking-[.4px] text-muted-foreground">
				{/* Closes the brief from the brief itself: the drawer header's own
				    ⓘ Brief toggle can be pushed out of a narrow session column. */}
				<button
					type="button"
					title="Close the brief"
					disabled={!onClose}
					onClick={onClose}
					className="inline-flex items-center gap-1 rounded bg-primary/15 px-1.5 py-0.5 normal-case tracking-normal text-primary enabled:hover:bg-primary/25"
				>
					<LuInfo className="size-3" />
					Brief
				</button>
				What's going on
				<span className="ml-auto flex items-center gap-2 normal-case tracking-normal">
					{isWriting && !written && (
						<span className="text-primary">writing…</span>
					)}
					{actions}
				</span>
			</div>
			<div className="flex min-h-0 flex-1 select-text cursor-text flex-col gap-3.5 overflow-y-auto px-4 py-3">
				{!sessionId ? (
					<div className="text-[12px] text-muted-foreground">
						{isSearching
							? "looking for the transcript…"
							: "This session has no conversation id - nothing to read."}
					</div>
				) : (
					<>
						{transcript?.title && (
							<div className="text-[13px] font-semibold text-foreground">
								{transcript.title}
							</div>
						)}
						{drop && <DropBanner drop={drop} />}
						{conflictNote}
						{/* `starting` is also true for any working session, so a
						    transcript on disk means it did start - show the real error. */}
						{error && starting && !transcript ? (
							<div className="text-[12px] text-muted-foreground">
								Nothing yet - the session hasn't started.
							</div>
						) : error ? (
							<div className="text-[12px] text-danger">{error.message}</div>
						) : written ? (
							<>
								{/* What it's for, then yours to do, then where it stands. A
								    four-word title can't carry the goal on its own. */}
								{written.goal && (
									<Section label="Goal">
										<Inline text={written.goal} />
									</Section>
								)}
								{todo.length > 0 ? (
									<Section
										label={`Your action items (${todo.length})`}
										collapsible
									>
										<ol className="flex flex-col gap-1.5 whitespace-normal">
											{todo.map((item, i) => (
												<AnswerItem
													// A newer reply that lists the item again asks again.
													key={`${askedAt}:${item}`}
													paneId={paneId}
													item={item}
													number={i + 1}
												/>
											))}
										</ol>
										<AddToMyTodos paneId={paneId} items={todo} />
									</Section>
								) : (
									written.next && (
										<Section label="Your move">
											<Inline text={written.next} />
										</Section>
									)
								)}
								{written.status && (
									<Section label="Where it stands">
										<Inline text={written.status} />
									</Section>
								)}
								<AgentTalkSection paneId={paneId} />
								{/* The model ignored the shape we asked for - show what it said
								    rather than an empty panel. */}
								{written.raw && (
									<Section label="Summary">
										<Inline text={written.raw} />
									</Section>
								)}
							</>
						) : (
							<div className="text-[12px] text-muted-foreground">
								reading the conversation…
							</div>
						)}
					</>
				)}
				{resources}
				{rules.length > 0 && (
					<details className="group/rules flex flex-col gap-1 border-t border-border pt-3">
						<summary className="flex cursor-pointer list-none items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[.4px] text-muted-foreground hover:text-soft-foreground">
							<span className="size-1.5 shrink-0 rounded-full bg-primary" />
							Rules applied ({rules.length})
							<span className="inline-block transition-transform group-open/rules:rotate-90">
								›
							</span>
						</summary>
						<div className="mt-1 flex flex-col gap-1.5 text-[12px] leading-relaxed text-soft-foreground">
							{rules.map(({ rule, on }) => (
								<div key={rule}>
									<div>{rule}</div>
									<div className="flex flex-wrap gap-x-2 text-[11px] text-muted-foreground">
										on
										{on.map((url) => (
											<Hover key={url} text={hoverFor(url)}>
												<button
													type="button"
													onClick={() => openUrl(url)}
													className="text-link hover:underline"
												>
													{url.split("/").slice(-3, -2)[0]} #
													{url.split("/").pop()} ↗
												</button>
											</Hover>
										))}
									</div>
								</div>
							))}
						</div>
					</details>
				)}
				{hiddenList.length > 0 && (
					<details className="group/hidden">
						<summary className="cursor-pointer list-none text-[10px] font-semibold uppercase tracking-[.4px] text-muted-foreground hover:text-soft-foreground">
							<span className="inline-block transition-transform group-open/hidden:rotate-90">
								›
							</span>{" "}
							Hidden ({hiddenList.length})
						</summary>
						<div className="mt-1 flex flex-col gap-1">
							{hiddenList.map(({ url, label }) => (
								<div key={url} className="group flex items-center gap-1.5">
									<Hover text={hoverFor(url)}>
										<button
											type="button"
											onClick={() => openUrl(url)}
											dir="auto"
											className="min-w-0 flex-1 truncate text-left text-[12px] text-muted-foreground hover:underline"
										>
											{label} ↗
										</button>
									</Hover>
									<button
										type="button"
										title="Show on the brief again"
										onClick={() => setHidden(paneId, url, false)}
										className="ml-auto shrink-0 text-[11px] text-faint-foreground opacity-0 hover:text-soft-foreground group-hover:opacity-100"
									>
										show
									</button>
								</div>
							))}
						</div>
					</details>
				)}
				{facts && (
					<div className="pt-2 text-[11px] text-muted-foreground">
						{facts.turns} turns
						{transcript?.usage && (
							<span
								title={`${transcript.usage.tokens.toLocaleString()} new tokens in and out (cache reads left out: each call re-reads the whole context). Context: what the last reply read.${transcript.usage.usd === null ? "" : " Cost at Anthropic API list prices - a Claude plan or Bedrock bills differently."}`}
							>
								{` · ${compact(transcript.usage.tokens)} tokens · context ${compact(transcript.usage.context)}/${compact(transcript.usage.window)}`}
								{transcript.usage.usd !== null &&
									` · ~$${transcript.usage.usd.toFixed(2)}`}
							</span>
						)}
						{credential && (
							<span title={credential.title}>{` · ${credential.label}`}</span>
						)}
						{facts.at &&
							` · last activity ${new Date(facts.at).toLocaleString()}`}
						{written?.writtenAt &&
							` · brief written ${new Date(written.writtenAt).toLocaleTimeString()}`}
					</div>
				)}
				<div className="mt-auto flex flex-col gap-1 pt-2">
					{atToken !== undefined && (
						<div className="flex flex-col overflow-hidden rounded-[7px] border border-border bg-background py-0.5">
							{libraryMatches.length ? (
								libraryMatches.map((item, index) => (
									<button
										key={item.key}
										type="button"
										title={item.url ?? item.key}
										// Keeps focus in the box, so arrows and Enter go on working.
										onMouseDown={(event) => event.preventDefault()}
										onClick={() => pickLibrary(item)}
										onMouseEnter={() => setLibraryPick(index)}
										className={cn(
											"flex min-w-0 flex-col px-2 py-0.5 text-left",
											index === activePick && "bg-primary/15",
										)}
									>
										<span className="truncate text-[12px] text-foreground">
											{item.title}
										</span>
										<span className="truncate text-[11px] text-muted-foreground">
											{LIBRARY_BADGE[item.source]} ·{" "}
											{(item.url && siteOf(item.url)) || item.from}
										</span>
									</button>
								))
							) : (
								<div className="px-2 py-0.5 text-[11px] text-muted-foreground">
									{library.length
										? `Nothing in Library matches @${atToken}`
										: "Library is empty"}
								</div>
							)}
						</div>
					)}
					<input
						value={draftLink}
						onChange={(event) => {
							setDraftLink(event.target.value);
							setLibraryPick(0);
							setLibraryClosed(false);
						}}
						onKeyDown={(event) => {
							if (atToken !== undefined) {
								const count = libraryMatches.length;
								if (event.key === "Escape") {
									event.preventDefault();
									setLibraryClosed(true);
									return;
								}
								if (count && event.key === "ArrowDown") {
									event.preventDefault();
									setLibraryPick((activePick + 1) % count);
									return;
								}
								if (count && event.key === "ArrowUp") {
									event.preventDefault();
									setLibraryPick((activePick - 1 + count) % count);
									return;
								}
								if (count && (event.key === "Enter" || event.key === "Tab")) {
									event.preventDefault();
									pickLibrary(libraryMatches[activePick]);
									return;
								}
							}
							if (event.key !== "Enter") return;
							// Several pasted at once become several links; one link
							// takes the rest of the line as its name.
							const parsed = parseLinks(draftLink);
							for (const link of parsed) addLink(paneId, link.url, link.name);
							if (parsed.length) setDraftLink("");
						}}
						placeholder="Add a link (+ a name), @ for Library, or drop a file"
						className="rounded-[7px] border border-border bg-background px-2 py-1 text-[12px] text-soft-foreground placeholder:text-faint-foreground focus:border-primary focus:outline-none"
					/>
				</div>
				<div className="flex flex-col gap-1.5 pt-2">
					<div className="text-[12px] font-semibold text-foreground">
						My notes
					</div>
					<MyTodos paneId={paneId} />
					<textarea
						value={notes}
						onChange={(event) => setNotes(paneId, event.target.value)}
						onKeyDown={(event) => {
							if (!isHotkey("SUBMIT", event.nativeEvent)) return;
							event.preventDefault();
							submitNote();
						}}
						placeholder={`Notes to yourself - saved as you type. ${sendKeys} adds it to your to-dos.`}
						rows={4}
						className="resize-y rounded-[7px] border border-border bg-background px-2 py-1.5 text-[13px] leading-relaxed text-foreground placeholder:text-muted-foreground focus:border-primary focus:outline-none"
					/>
					{notes.trim() && (
						<button
							type="button"
							onClick={submitNote}
							title={`Move this note to your to-do list (${sendKeys})`}
							className="self-end text-[11px] font-semibold text-link hover:underline"
						>
							Add to to-dos
						</button>
					)}
				</div>
			</div>
		</div>
	);
}

/** 840, 64k, 1.2M. */
function compact(n: number): string {
	return Intl.NumberFormat("en", {
		notation: "compact",
		maximumFractionDigits: 1,
	}).format(n);
}
