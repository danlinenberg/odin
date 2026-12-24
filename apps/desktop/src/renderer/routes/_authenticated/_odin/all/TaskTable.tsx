import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { cn } from "@odin/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useMemo } from "react";
import type { IconType } from "react-icons";
import {
	LuBan,
	LuBookmark,
	LuExternalLink,
	LuHourglass,
	LuListMinus,
	LuListPlus,
	LuPlus,
} from "react-icons/lu";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { emojify } from "renderer/lib/emoji";
import { openUrl } from "renderer/stores/in-app-browser";
import { useTabsStore } from "renderer/stores/tabs/store";
import type { PaneStatus } from "shared/tabs-types";
import { cardColumn, useCardFlags } from "../board/card-flags";
import { DoneButton } from "../components/DoneButton";
import { DROP_LABEL, SweepDrop, useDropByHand } from "../components/DropHint";
import {
	FEED_LIST,
	IconTip,
	ROW_ICON_BUTTON,
	ROW_LINK_BUTTON,
	ROW_LIVE_BUTTON,
	ROW_META,
	ROW_START_BUTTON,
} from "../components/FeedChrome";
import { FEED_TABS, type FeedPath } from "../components/feed-counts";
import { PersonChip } from "../components/PersonChip";
import { PILL } from "../components/pill";
import {
	DueChip,
	dueLabel,
	effectiveDue,
	isDue,
	OverdueMark,
	useReminders,
} from "../components/Reminders";
import { TonightButton } from "../components/TonightButton";
import { guardTaskDone } from "../hooks/done-guard";
import { useDone } from "../hooks/useDone";
import { usePendingFocus } from "../hooks/usePendingFocus";
import { PANE_STATUS } from "../pane-status";
import { type AllItem, bandOf, plainText, previewPastTitle } from "./all-items";
import type { HandsOffNote } from "./hands-off";
import { useRowPreview } from "./row-preview";
import { type BulkActions, TaskRowMenu } from "./TaskRowMenu";
import {
	statusLabel,
	typeLabel,
	typeOf,
	useTaskMeta,
	type Waiting,
} from "./task-meta";
import {
	HAND_OVER_TIP,
	START_ANOTHER_TIP,
	START_SESSION_TIP,
	useStartAllItem,
} from "./use-start-item";

/**
 * The one task table. All and every feed tab - Tasks, Slack, Jira, GitHub,
 * Notion, Email, ClickUp - draw their rows with TaskRow under TaskTableHeader,
 * so a task looks the same, sits in the same columns and has the same actions
 * wherever it shows. The feeds keep their own filters and grouping; the row is
 * not theirs to redraw. task-table.test.ts fails the build if one does.
 */

/** The tab strip's own mark for each feed - a row says "Slack" the way its tab does. */
export const SOURCE_ICON = Object.fromEntries(
	FEED_TABS.map(({ to, Icon }) => [to, Icon]),
) as Record<FeedPath, IconType>;

/**
 * The same task in another feed, folded into this row (merge-duplicates):
 * its feed's mark, and a click opens it there.
 */
function AlsoIn({ copy }: { copy: AllItem }) {
	const Icon = SOURCE_ICON[copy.to];
	const url = copy.url;
	return (
		<button
			type="button"
			title={`Also in ${copy.source}: ${copy.title}${url ? " - click to open it" : ""}`}
			disabled={!url}
			onClick={() => url && openUrl(url)}
			className="relative z-[1] flex shrink-0 items-center gap-1 rounded-[4px] border border-border px-1 py-px text-[11px] text-muted-foreground hover:bg-secondary hover:text-foreground"
		>
			{Icon && <Icon className="size-3" aria-hidden />}
			{copy.source}
		</button>
	);
}

/** The asks a person made of you: their date column says when they asked. */
const ASKS = new Set<AllItem["ask"]["kind"]>([
	"asked",
	"mentioned",
	"review",
	"unread",
]);

/**
 * The columns, fixed widths shared with the header so every row lines up like
 * a table. Narrow lists drop whole columns - place first, then status, person
 * and date - rather than squeezing the title to nothing.
 */
export const ROW_GRID = "flex items-center gap-2.5";
export const COL = {
	lead: "flex w-[60px] shrink-0 items-center justify-end gap-1.5",
	task: "flex min-h-[30px] min-w-0 flex-1 flex-col justify-center",
	drop: "flex w-[92px] shrink-0 items-center @max-[820px]:hidden",
	priority:
		"flex w-[72px] shrink-0 items-center overflow-hidden @max-[720px]:hidden",
	status:
		"flex w-[96px] shrink-0 items-center overflow-hidden @max-[1200px]:hidden",
	person:
		"flex w-[132px] shrink-0 items-center overflow-hidden @max-[1050px]:hidden",
	place: "block w-[112px] shrink-0 truncate @max-[1380px]:hidden",
	date: "flex w-[96px] shrink-0 items-center overflow-hidden tabular-nums text-muted-foreground @max-[860px]:hidden",
	acts: "flex w-[154px] shrink-0 items-center justify-end gap-0.5",
	start: "flex w-[104px] shrink-0 justify-end",
	done: "flex w-[72px] shrink-0",
};

/** The chip's text colour per board column: the column's own, as an ink. */
const COLUMN_INK: Record<PaneStatus, string> = {
	working: "text-working-ink",
	permission: "text-attention-ink",
	review: "text-success-ink",
	idle: "text-muted-foreground",
	failed: "text-danger-ink",
};

/**
 * A task with a session on it says where that session stands, in the Dev
 * Board's words and colours: Working, Needs you, Final Review or Idle - the
 * column its card sits in (`cardColumn`), never a flat "Working".
 * `count` is how many sessions are open on it; the chip names the newest.
 */
function SessionChip({
	paneId,
	count,
	alive,
}: {
	paneId: string;
	count: number;
	alive: boolean | undefined;
}) {
	const pane = useTabsStore((s) => s.panes[paneId]);
	const flags = useCardFlags();
	const column = pane ? cardColumn(pane, alive, flags) : "idle";
	const { dot, label } = PANE_STATUS[column];
	return (
		<span
			data-session-chip={column}
			title={`A session is open on this task - ${label} on the Dev Board`}
			className={cn(
				"relative z-[1] flex shrink-0 items-center gap-1 text-[11px] font-semibold",
				COLUMN_INK[column],
			)}
		>
			<span
				className={cn(
					"size-1.5 rounded-full",
					column === "working" && "animate-pulse",
				)}
				style={{ backgroundColor: dot }}
			/>
			{label}
			{count > 1 && ` · ${count} sessions`}
		</span>
	);
}

/** A row: a line with a divider, not a card - cards spent a third of the height on chrome. */
const TABLE_ROW =
	"group scroll-mt-12 border-b border-border/70 px-3.5 py-1 transition-colors hover:bg-secondary/60";

/**
 * The scroller a table sits in: rows touch, and the columns answer to its width.
 * No top padding: a sticky header pins to the padding edge, so rows would show
 * through the gap above it.
 */
export const TABLE_LIST = cn(FEED_LIST, "@container gap-0 pt-0");

/** The column names, over the rows. */
export function TaskTableHeader({
	date = "Updated",
	brief = false,
}: {
	date?: string;
	/** All's shorter row: see TaskRow. */
	brief?: boolean;
}) {
	return (
		<div
			className={cn(
				ROW_GRID,
				"sticky top-0 z-[5] border-b border-border bg-background px-3.5 py-1.5 text-[11px] font-semibold uppercase tracking-[.06em] text-faint-foreground",
			)}
		>
			<span className={COL.lead} />
			<span className={COL.task}>Task</span>
			{!brief && <span className={COL.drop}>Sweep</span>}
			<span className="flex shrink-0 items-center gap-3">
				{!brief && (
					<>
						<span className={COL.priority}>Priority</span>
						<span className={COL.status}>Status</span>
					</>
				)}
				<span className={COL.person}>From</span>
				{!brief && <span className={COL.place}>Where</span>}
				<span className={COL.date}>{date}</span>
			</span>
			<span className={COL.acts} />
			<span className={COL.start} />
			<span className={COL.done} />
		</div>
	);
}

/** Odin's status when there is one, the source's own otherwise. */
function RowStatus({
	odin,
	upstream,
}: {
	odin: string | null;
	upstream: string | null;
}) {
	if (odin)
		return (
			<span
				title={upstream ? `${upstream} upstream` : undefined}
				className={cn(
					"max-w-full truncate rounded-[5px] px-[7px] py-[1px] font-semibold",
					PILL.neutral,
				)}
			>
				{odin}
			</span>
		);
	return upstream ? (
		<span className={cn(ROW_META, "max-w-full truncate")}>{upstream}</span>
	) : null;
}

/**
 * What every row on a page shares - the launcher, Done, Read later, Up next,
 * Odin's statuses - read once per page rather than once per row.
 */
export function useTaskRows(onSlackStarted?: () => void, onBoard = false) {
	const navigate = useNavigate();
	// Start on a task list keeps you on it, to start the next row.
	const start = useStartAllItem(onSlackStarted, !onBoard);
	const { markDone, markReading, undo, reading } = useDone();
	const dropByHand = useDropByHand();
	const { statuses, types, queue, enqueue, dequeue, waiting, unwait } =
		useTaskMeta();
	const reminders = useReminders((s) => s.reminders);
	const readingKeys = useMemo(
		() => new Set(reading.map((row) => row.key)),
		[reading],
	);
	// The board's own poll (one shared query): an ended session is not Working.
	const { data: daemonSessions } =
		electronTrpc.terminal.listDaemonSessions.useQuery(undefined, {
			refetchInterval: 5_000,
		});
	const alivePaneIds = useMemo(
		() =>
			daemonSessions &&
			new Set(
				daemonSessions.sessions
					.filter((session) => session.isAlive)
					.map((session) => session.sessionId),
			),
		[daemonSessions],
	);
	return {
		...start,
		/** Is this session's terminal still up; undefined until the poll answers. */
		sessionAlive: (paneId: string) => alivePaneIds?.has(paneId),
		statuses,
		types,
		reminders,
		readingKeys,
		/** On Up next - a feed tab's row has no drag handle to say so. */
		queued: (key: string) => queue.includes(key),
		enqueue,
		dequeue,
		waiting,
		unwait,
		markReading,
		undo,
		/** Done, and off Up next too, so an Undo doesn't bring it back there. */
		finish: (item: AllItem) =>
			guardTaskDone(item, () => {
				markDone(item);
				dequeue(item.key);
			}),
		/** Drop by hand: Done everywhere and under Review's Dropped. Off Up next too, like Done. */
		drop: (item: AllItem) => {
			void dropByHand(item);
			dequeue(item.key);
		},
		goToPane: (paneId: string) => {
			usePendingFocus.getState().focus(paneId);
			navigate({ to: "/board" });
		},
	};
}

export type TaskRows = ReturnType<typeof useTaskRows>;

export type SortableBits = {
	setNodeRef: (node: HTMLElement | null) => void;
	style: React.CSSProperties;
	attributes: ReturnType<typeof useSortable>["attributes"];
	listeners: ReturnType<typeof useSortable>["listeners"];
};

/** Up next's drag, around the same row everything else draws. */
export function SortableRow({
	id,
	children,
}: {
	id: string;
	children: (bits: SortableBits) => ReactNode;
}) {
	const { attributes, listeners, setNodeRef, transform, transition } =
		useSortable({ id });
	return children({
		setNodeRef,
		style: { transform: CSS.Transform.toString(transform), transition },
		attributes,
		listeners,
	});
}

/** A waiting row's second line: who it waits on, and when it comes back. */
export function waitLine(wait: Waiting, now: number): string {
	const back = dueLabel(wait.until, now);
	// "Today", "Tomorrow" read as words in a sentence; a date takes "on".
	const when = /^\w+day$|^Tomorrow$/.test(back)
		? back.toLowerCase()
		: `on ${back}`;
	return `Waiting${wait.on ? ` on ${wait.on}` : ""} - back on Up next ${when}`;
}

/** One task, in the table's columns. */
export function TaskRow({
	item,
	rows,
	now,
	created = false,
	drag,
	select,
	open = false,
	onOpen,
	done = false,
	bulk,
	brief = false,
	handsOff,
}: {
	item: AllItem;
	rows: TaskRows;
	now: number;
	/** Show when it landed on your list, not when it last moved. */
	created?: boolean;
	/** Up next's handle and place. */
	drag?: SortableBits & { place: number };
	/** All's bulk-select tick box. */
	select?: { checked: boolean; onTick: (shift: boolean) => void };
	/** Its details are open beside the list. */
	open?: boolean;
	/** Default: open it in the side panel beside the page (RowPreview). */
	onOpen?: () => void;
	/** Already done (Slack's Done view): Done reads as Undo. */
	done?: boolean;
	/** Ticked with others: its right-click acts on every ticked row. */
	bulk?: BulkActions;
	/**
	 * All's shorter row: the title and what happens next get the width. High
	 * and a sweep's Drop show beside the title, the rest is in the side panel,
	 * and the quiet icons show on the row you point at.
	 */
	brief?: boolean;
	/** Can Odin finish it alone, and the line that says why. */
	handsOff?: HandsOffNote;
}) {
	const togglePreview = useRowPreview((s) => s.toggle);
	const previewing = useRowPreview((s) => s.item?.key === item.key);
	const isOpen = open || (!onOpen && previewing);
	const url = item.url;
	const SourceIcon = SOURCE_ICON[item.to];
	const livePanes = rows.livePanesFor(item);
	const activePaneId = livePanes[0] ?? null;
	const isReading = rows.readingKeys.has(item.key);
	const due = effectiveDue(item.key, rows.reminders, item.dueDate);
	const band = bandOf(item, isDue(due, now), now, isReading);
	// The second line: the comment that put it here, else the body - always
	// one line, so every row is the same height and the columns line up.
	const wait = rows.waiting[item.key];
	const preview = wait
		? waitLine(wait, now)
		: item.mention
			? `${item.mention.author ?? "Someone"}: ${plainText(item.mention.text)}`
			: item.body
				? previewPastTitle(item.title, plainText(item.body))
				: "";
	const at = created
		? item.createdAt
		: ASKS.has(item.ask.kind) && item.ask.at
			? item.ask.at
			: item.at;
	const type = typeOf(item, rows.types);
	const readLabel = isReading
		? "Back to Waiting on you"
		: "Mark it Read later - it moves to Docs";
	return (
		<TaskRowMenu item={item} rows={rows} done={done} bulk={bulk}>
			<div
				ref={drag?.setNodeRef}
				style={drag?.style}
				data-task-row={item.key}
				data-open={isOpen || undefined}
				className={cn(
					TABLE_ROW,
					// Open beside the list: a bar and a tint say which row the panel
					// is. The bar takes the attention bar's place while it's open.
					isOpen
						? "bg-primary/12 shadow-[inset_3px_0_0_var(--primary)] hover:bg-primary/15"
						: band === "now" && "shadow-[inset_2px_0_0_var(--attention)]",
					// Dim every cell but the last, Undo: it is the one thing a done row is for.
					done && "[&>div>*:not(:last-child)]:opacity-60",
				)}
			>
				<div className={ROW_GRID}>
					<span className={COL.lead}>
						{drag && (
							<span
								{...drag.attributes}
								{...drag.listeners}
								title="Drag to reorder"
								className="flex cursor-grab items-center gap-1 text-[12px] font-semibold text-muted-foreground active:cursor-grabbing"
							>
								<span aria-hidden>⠿</span>
								{drag.place}
							</span>
						)}
						{select && (
							<input
								type="checkbox"
								aria-label={`Select ${item.title}`}
								title="Select - shift-click selects a range"
								checked={select.checked}
								onChange={() => {}}
								onClick={(event) => select.onTick(event.shiftKey)}
								className="size-3.5 cursor-pointer accent-primary"
							/>
						)}
						<SourceIcon
							className="size-3.5 shrink-0 text-muted-foreground"
							title={item.source}
							aria-label={item.source}
						/>
					</span>
					{/* Two lines tall even with no preview, so rows keep one height. */}
					<div className={cn(COL.task, "relative min-h-[37px] cursor-pointer")}>
						<div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
							<button
								type="button"
								title="Show details"
								dir="auto"
								onClick={onOpen ?? (() => togglePreview(item))}
								className="block min-w-[4.5rem] truncate bg-none text-left text-[13px] font-semibold text-foreground after:absolute after:inset-0"
							>
								<OverdueMark itemKey={item.key} upstream={item.dueDate} />
								{item.image ? (
									<img
										src={item.image}
										alt={item.title}
										className="inline-block h-8 max-w-[160px] rounded-[4px] object-cover align-middle"
									/>
								) : (
									emojify(item.title)
								)}
								{type && (
									<span className="ml-2 text-[11px] font-normal text-muted-foreground">
										{typeLabel(type)}
									</span>
								)}
							</button>
							{brief && item.priority && /^high/i.test(item.priority) && (
								<span className="shrink-0 text-[11px] font-semibold text-danger">
									{item.priority}
								</span>
							)}
							{brief && (
								<span className="relative z-[1] shrink-0">
									<SweepDrop itemKey={item.key} url={item.url} />
								</span>
							)}
							{activePaneId && (
								<>
									<SessionChip
										paneId={activePaneId}
										count={livePanes.length}
										alive={rows.sessionAlive(activePaneId)}
									/>
									<IconTip label={START_ANOTHER_TIP}>
										<button
											type="button"
											aria-label="Start another session"
											disabled={rows.isLaunching}
											onClick={() => void rows.start(item)}
											className={cn(ROW_ICON_BUTTON, "relative z-[1] size-5")}
										>
											<LuPlus className="size-3" aria-hidden />
										</button>
									</IconTip>
								</>
							)}
							{item.also?.map((copy) => (
								<AlsoIn key={copy.key} copy={copy} />
							))}
						</div>
						{handsOff?.line && !wait && !activePaneId ? (
							<div
								dir="auto"
								title={preview || undefined}
								className="truncate text-[12px] text-muted-foreground"
							>
								<span
									className={
										handsOff.alone ? "text-primary-ink" : "text-attention-ink"
									}
								>
									{handsOff.alone ? "Odin" : "You"}
								</span>{" "}
								· {emojify(handsOff.line)}
							</div>
						) : preview && preview !== item.title.trim() ? (
							<div
								dir="auto"
								title={preview}
								className="truncate text-[12px] text-muted-foreground"
							>
								{emojify(preview.slice(0, 300))}
							</div>
						) : null}
					</div>
					{!brief && (
						<span className={COL.drop}>
							<SweepDrop itemKey={item.key} url={item.url} />
						</span>
					)}
					<div className="flex shrink-0 items-center gap-3 text-[11px]">
						<span className={brief ? "hidden" : COL.priority}>
							{item.priority && (
								<span
									className={cn(
										"truncate text-muted-foreground",
										/^high/i.test(item.priority) && "font-semibold text-danger",
									)}
								>
									{item.priority}
								</span>
							)}
						</span>
						<span className={brief ? "hidden" : COL.status}>
							<RowStatus
								odin={
									isReading
										? "Read later"
										: statusLabel(rows.statuses[item.key])
								}
								upstream={item.status}
							/>
						</span>
						<span className={COL.person}>
							{item.person && (
								<PersonChip
									name={item.person}
									className="max-w-full truncate"
								/>
							)}
						</span>
						<span
							className={
								brief ? "hidden" : cn(COL.place, "text-muted-foreground")
							}
							title={item.context ?? undefined}
						>
							{item.context}
						</span>
						<span
							className={COL.date}
							title={at > 0 ? new Date(at).toLocaleString() : undefined}
						>
							{/* A due date wins the column; then when they asked; else when it last moved. */}
							{due ? (
								<DueChip
									itemKey={item.key}
									title={item.title}
									upstream={item.dueDate}
								/>
							) : (
								at > 0 &&
								new Date(at).toLocaleDateString(undefined, {
									month: "short",
									day: "numeric",
								})
							)}
						</span>
					</div>
					{/* The quiet actions, always there as icons with an instant name:
				    hiding them until hover made the row's own data vanish. A brief row
				    has nothing in their place to lose. */}
					<span
						className={cn(
							COL.acts,
							brief &&
								!isOpen &&
								"opacity-0 focus-within:opacity-100 group-hover:opacity-100",
						)}
					>
						{url ? (
							<IconTip label={`Open in ${item.source}`}>
								<button
									type="button"
									aria-label={`Open in ${item.source}`}
									onClick={() => openUrl(url)}
									className={ROW_ICON_BUTTON}
								>
									<LuExternalLink className="size-3.5" aria-hidden />
								</button>
							</IconTip>
						) : (
							<span className="size-6 shrink-0" />
						)}
						<DueChip
							iconOnly
							itemKey={item.key}
							title={item.title}
							upstream={item.dueDate}
						/>
						{wait ? (
							<IconTip label="Stop waiting - back on top of Up next">
								<button
									type="button"
									onClick={() => rows.unwait(item.key, true)}
									aria-label="Stop waiting - back on top of Up next"
									className={cn(ROW_ICON_BUTTON, "text-primary")}
								>
									<LuHourglass className="size-3.5" aria-hidden />
								</button>
							</IconTip>
						) : drag || rows.queued(item.key) ? (
							<IconTip label="Take it off Up next">
								<button
									type="button"
									onClick={() => rows.dequeue(item.key)}
									aria-label="Take it off Up next"
									className={cn(ROW_ICON_BUTTON, "text-primary")}
								>
									<LuListMinus className="size-3.5" aria-hidden />
								</button>
							</IconTip>
						) : (
							<IconTip label="Line it up - Up next">
								<button
									type="button"
									onClick={() => rows.enqueue(item.key)}
									aria-label="Line it up - Up next"
									className={ROW_ICON_BUTTON}
								>
									<LuListPlus className="size-3.5" aria-hidden />
								</button>
							</IconTip>
						)}
						<TonightButton item={item} iconOnly />
						<IconTip label={readLabel}>
							<button
								type="button"
								onClick={() =>
									isReading ? rows.undo(item) : rows.markReading(item)
								}
								aria-label={readLabel}
								aria-pressed={isReading}
								className={cn(ROW_ICON_BUTTON, isReading && "text-primary")}
							>
								<LuBookmark className="size-3.5" aria-hidden />
							</button>
						</IconTip>
						{/* Drop on every row, not only the ones the sweep flagged. */}
						<IconTip label={DROP_LABEL}>
							<button
								type="button"
								onClick={() => rows.drop(item)}
								aria-label={DROP_LABEL}
								className={cn(ROW_ICON_BUTTON, "hover:text-danger")}
							>
								<LuBan className="size-3.5" aria-hidden />
							</button>
						</IconTip>
					</span>
					<span className={COL.start}>
						{activePaneId ? (
							<button
								type="button"
								aria-label="Open on board"
								onClick={() => {
									rows.logLivePanes(item);
									rows.goToPane(activePaneId);
								}}
								className={cn(ROW_LIVE_BUTTON, "px-2.5")}
							>
								Open on board
							</button>
						) : handsOff?.alone ? (
							<button
								type="button"
								aria-label="Let Odin do it"
								title={HAND_OVER_TIP}
								disabled={rows.isLaunching}
								onClick={() => void rows.startMany([item], true)}
								className={cn(ROW_START_BUTTON, "whitespace-nowrap px-2")}
							>
								{rows.launchingKey === item.launch.key
									? "Starting…"
									: "Let Odin do it"}
							</button>
						) : (
							<button
								type="button"
								aria-label="Start task"
								title={START_SESSION_TIP}
								disabled={rows.isLaunching}
								onClick={() => void rows.start(item)}
								className={
									// It needs you first, so it isn't the button to go for.
									handsOff?.line
										? ROW_LINK_BUTTON
										: cn(ROW_START_BUTTON, "px-2.5")
								}
							>
								{rows.launchingKey === item.launch.key ? "Starting…" : "Start"}
							</button>
						)}
					</span>
					<span className={COL.done}>
						<DoneButton
							done={done}
							onClick={() => (done ? rows.undo(item) : rows.finish(item))}
						/>
					</span>
				</div>
			</div>
		</TaskRowMenu>
	);
}
