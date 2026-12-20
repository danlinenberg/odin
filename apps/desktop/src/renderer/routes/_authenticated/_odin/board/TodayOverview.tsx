import { toast } from "@odin/ui/sonner";
import { cn } from "@odin/ui/utils";
import { Link } from "@tanstack/react-router";
import type { ComponentType, ReactNode } from "react";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
	LuCalendar,
	LuCircleCheck,
	LuHourglass,
	LuLoaderCircle,
	LuMessageCircleQuestion,
	LuPause,
	LuPlay,
	LuRefreshCw,
} from "react-icons/lu";
import { useHotkey } from "renderer/hotkeys";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { openUrl } from "renderer/stores/in-app-browser";
import { useTabsStore } from "renderer/stores/tabs/store";
import { useTodayOverview } from "renderer/stores/today-overview";
import {
	type AllItem,
	briefPaneOn,
	livePanesOn,
	urgencyOf,
} from "../all/all-items";
import { TaskDetails } from "../all/TaskDetails";
import { TaskSidePanel } from "../all/TaskSidePanel";
import { dayAfter, useTaskMeta } from "../all/task-meta";
import { useAllItems } from "../all/use-all-items";
import { useStartAllItem } from "../all/use-start-item";
import { ROW_LIVE_BUTTON } from "../components/FeedChrome";
import { BUTTON } from "../components/pill";
import { daysUntil, effectiveDue, useReminders } from "../components/Reminders";
import {
	ALLOW_ONCE_REPLY,
	isAllowOnceItem,
	isAnswerItem,
	isApprovalItem,
	isDoneItem,
	isYouOnly,
	itemOptions,
} from "./action-items";
import {
	actionItems,
	blockerItem,
	blockerLine,
	linkLabel,
	type PrBlocker,
} from "./brief";
import { PrepareMeeting } from "./PrepareMeeting";
import { phoneReply } from "./phone-resume";
import {
	askNext,
	dueLabel,
	itemKind,
	lowHangingFirst,
	mayAsk,
	rankToday,
	type TodayEntry,
	type TodayGroup,
	type TodaySignals,
	type TodayTaskView,
	todayCounts,
	todayGroup,
	todayGroupLabel,
	todayLanes,
	todayTasks,
	todayTitle,
} from "./today";
import {
	linkParts,
	meetingPrepAsk,
	moveSelection,
	type SideRow,
	todaySide,
} from "./today-side";

/** A board session, as the board hands it to the overview. */
export interface TodayCard {
	/** The board pane - a click opens it. */
	paneId: string;
	title: string;
	sessionId: string | null;
	/** The brief's status line, shown until the plain words are written. */
	status: string | null;
	starred: boolean;
	signals: TodaySignals;
	/** Its facts in plain words: where it runs, repo, last message, pull requests. */
	facts?: ReactNode;
	/** Its pull requests that can't merge as they are: failed checks, conflicts. */
	blockers?: PrBlocker[];
}

/** One open session as the overview reads it. */
export interface TodayItem extends TodayEntry {
	key: string;
	title: string;
	sessionId: string | null;
	status: string | null;
	waitingOn: string | null;
	/** The linked task's priority as its source names it. */
	priority: string | null;
	/** The task it was started from, when Tasks knows it. */
	from: { source: string; title: string; url: string | null } | null;
	/** That task's row in Tasks, for the summary panel. */
	row?: AllItem | null;
	facts?: ReactNode;
	blockers?: PrBlocker[];
}

/**
 * The board's sessions with what Tasks knows about each one's task: its due
 * date, priority, and who it waits on when it was parked in Waiting on others.
 */
function useTodayItems(cards: TodayCard[]): TodayItem[] {
	const rows = useAllItems();
	const panes = useTabsStore((s) => s.panes);
	const waiting = useTaskMeta((s) => s.waiting);
	const reminders = useReminders((s) => s.reminders);
	return useMemo(() => {
		const all = Object.values(panes);
		const taskOf = new Map<string, (typeof rows)[number]>();
		for (const row of rows)
			for (const pane of livePanesOn(all, row))
				if (!taskOf.has(pane.id)) taskOf.set(pane.id, row);
		return cards.map((card) => {
			const task = taskOf.get(card.paneId);
			const parked = task ? waiting[task.key] : undefined;
			const waitingOn =
				card.signals.waitingOn ?? (parked ? parked.on || "someone else" : null);
			return {
				key: card.paneId,
				title: card.title,
				sessionId: card.sessionId,
				status: card.status,
				starred: card.starred,
				waitingOn,
				group: todayGroup({ ...card.signals, waitingOn }),
				due: task ? effectiveDue(task.key, reminders, task.dueDate) : null,
				priority: task?.priority ?? null,
				urgency: task?.urgency ?? urgencyOf(task?.priority),
				from: task
					? { source: task.source, title: task.title, url: task.url }
					: null,
				row: task ?? null,
				facts: card.facts,
				blockers: card.blockers,
			};
		});
	}, [cards, rows, panes, waiting, reminders]);
}

/**
 * Claude's write-up of the board, and the last one until the next is back.
 * `open` is false behind the board (TodayWarm), where it is written ahead so
 * the page has its words the moment it opens.
 */
function useTodayWrite(items: TodayItem[], open: boolean) {
	const [refresh, setRefresh] = useState(0);
	const live = items.map((item) => ({
		key: item.key,
		sessionId: item.sessionId,
		title: item.title,
		group: todayGroupLabel(item.group),
		due: item.due ?? null,
		priority: item.priority,
		waitingOn: item.waitingOn,
		from: item.from ? `${item.from.source}: ${item.from.title}` : null,
		blocked:
			item.blockers
				?.map((blocker) => `the pull request: ${blockerLine(blocker)}`)
				.join("; ") || null,
	}));
	// What Claude is asked about stays the same until it answers. Writing a
	// full board takes a minute or two, and a session changing state in that
	// time used to start the write over, so on a busy board it never ended.
	const [asked, setAsked] = useState(live);
	// When the board was last asked about after the first time: 0 lets the
	// first change through, since the board is often still loading at mount.
	const askedAt = useRef(0);
	const { data, isFetching, error, isPlaceholderData } =
		electronTrpc.terminal.todayOverviewLines.useQuery(
			{ items: asked, refresh: refresh || undefined },
			{
				enabled: asked.length > 0,
				staleTime: 30 * 60_000,
				retry: false,
				refetchOnWindowFocus: false,
				placeholderData: (previous) => previous,
			},
		);
	const liveKey = JSON.stringify(live);
	// biome-ignore lint/correctness/useExhaustiveDependencies: liveKey stands for live, which is a new array every render
	useEffect(() => {
		if (!mayAsk(open, askedAt.current, Date.now())) return;
		const next = askNext(asked, live, isFetching);
		if (next === asked) return;
		askedAt.current = Date.now();
		setAsked(next);
	}, [liveKey, isFetching, open]);
	// The last write-up stays on the page (and over a restart) while the next
	// one is written, so Today never opens on a spinner twice.
	const last = useTodayOverview((s) => s.lines);
	useEffect(() => {
		if (data && !isPlaceholderData) useTodayOverview.getState().setLines(data);
	}, [data, isPlaceholderData]);
	// A write this page stopped waiting for (Today closed mid-write) still
	// lands in main; while the next one is out, show the last that finished.
	const { data: landed } = electronTrpc.terminal.todayLatestLines.useQuery(
		undefined,
		{
			enabled: isFetching && !data,
			refetchInterval: 5_000,
			retry: false,
			refetchOnWindowFocus: false,
		},
	);
	useEffect(() => {
		if (landed) useTodayOverview.getState().setLines(landed);
	}, [landed]);
	return {
		data: data ?? last,
		isFetching,
		error,
		refresh: () => setRefresh(Date.now()),
	};
}

/** A week without opening Today stops the writing behind the board. */
const WARM_FOR_MS = 7 * 24 * 60 * 60_000;

/**
 * Writes Today's words behind the board, so opening Today shows them at
 * once. Only for someone who opened Today in the last week: each write is a
 * model call.
 */
export function TodayWarm({ cards }: { cards: TodayCard[] }) {
	const recent = useTodayOverview((s) => Date.now() - s.openedAt < WARM_FOR_MS);
	return recent ? <Warm cards={cards} /> : null;
}

function Warm({ cards }: { cards: TodayCard[] }) {
	const today = dayAfter(Date.now(), 0);
	const board = useTodayItems(cards);
	const items = useMemo(() => rankToday(board, today), [board, today]);
	useTodayWrite(items, false);
	const side = useTodaySide();
	return (
		<>
			{side.due.map((row) => {
				const meeting = side.byKey.get(row.key);
				return meeting?.source === "Calendar" ? (
					<PrepWarm key={row.key} meeting={meeting} side={side} cards={cards} />
				) : null;
			})}
		</>
	);
}

function PrepWarm(props: {
	meeting: AllItem;
	side: ReturnType<typeof useTodaySide>;
	cards: TodayCard[];
}) {
	useMeetingPrep(props.meeting, props.side, props.cards);
	return null;
}

/**
 * The meeting's prep, which Odin writes by itself (no session) from what it
 * already has, and keeps. Main writes each meeting once at a time and serves
 * the kept prep after, so asking again is free.
 */
function useMeetingPrep(
	meeting: AllItem,
	side: ReturnType<typeof useTodaySide>,
	cards: TodayCard[],
) {
	const ask = useMemo(
		() =>
			meetingPrepAsk(
				meeting,
				[...side.byKey.values()],
				cards.flatMap((card) =>
					card.sessionId
						? [{ sessionId: card.sessionId, title: card.title }]
						: [],
				),
			),
		[meeting, side.byKey, cards],
	);
	return electronTrpc.terminal.meetingPrep.useQuery(ask, {
		staleTime: 30 * 60_000,
		retry: false,
		refetchOnWindowFocus: false,
		placeholderData: (previous) =>
			previous?.id === ask.id ? previous : undefined,
	});
}

/** See prep once Odin wrote the meeting's prep, Preparing... while it writes. */
function MeetingPrepLink({
	meeting,
	side,
	cards,
	onSee,
	onAsk,
}: {
	meeting: AllItem;
	side: ReturnType<typeof useTodaySide>;
	cards: TodayCard[];
	onSee: (text: string, writtenAt: number) => void;
	onAsk: () => void;
}) {
	const { data, isFetching, error } = useMeetingPrep(meeting, side, cards);
	if (data?.text)
		return (
			<button
				type="button"
				title="Read the prep Odin wrote for this meeting"
				onClick={() => onSee(data.text, data.writtenAt)}
				className={cn(LINK, "text-[13px] text-success-ink")}
			>
				See prep
			</button>
		);
	if (isFetching)
		return (
			<span className="text-[13px] text-muted-foreground">Preparing...</span>
		);
	return (
		<button
			type="button"
			title={
				error ? `Odin could not write the prep: ${error.message}` : undefined
			}
			onClick={onAsk}
			className={cn(LINK, "text-[13px]")}
		>
			Prepare
		</button>
	);
}

/**
 * Your standing instructions for this meeting's prep, kept by its title so a
 * repeating meeting keeps them. Saving has Odin write the prep again with them.
 */
function PrepNote({ title, onSaved }: { title: string; onSaved: () => void }) {
	const utils = electronTrpc.useUtils();
	const { data: kept = "" } = electronTrpc.terminal.meetingPrepNote.useQuery({
		title,
	});
	const save = electronTrpc.terminal.setMeetingPrepNote.useMutation();
	const [text, setText] = useState<string | null>(null);
	if (text === null)
		return (
			<button
				type="button"
				onClick={() => setText(kept)}
				title={kept || undefined}
				className={cn(LINK, "mt-2 text-[12px]")}
			>
				{kept ? "Edit prep instructions" : "Add prep instructions"}
			</button>
		);
	return (
		<div className="mt-2">
			<textarea
				aria-label="Prep instructions"
				value={text}
				onChange={(event) => setText(event.target.value)}
				placeholder="What should every prep of this meeting cover? e.g. Check each open item from last time against its ticket"
				rows={3}
				maxLength={3000}
				className="w-full rounded-md border border-border bg-background px-2 py-1 text-[12px] outline-none focus-visible:border-primary"
			/>
			<div className="mt-1 flex gap-3 text-[12px]">
				<button
					type="button"
					disabled={save.isPending}
					onClick={async () => {
						try {
							await save.mutateAsync({ title, text });
						} catch (error) {
							toast.error(
								`Could not save: ${error instanceof Error ? error.message : error}`,
							);
							return;
						}
						await utils.terminal.meetingPrepNote.invalidate({ title });
						await utils.terminal.meetingPrep.invalidate();
						toast.success(
							"Saved - Odin writes this meeting's prep again with it",
						);
						onSaved();
					}}
					className={LINK}
				>
					Save
				</button>
				<button
					type="button"
					onClick={() => setText(null)}
					className="text-muted-foreground hover:text-foreground"
				>
					Cancel
				</button>
			</div>
		</div>
	);
}

const GROUP_MARK: Record<
	TodayGroup,
	{ Icon: ComponentType<{ className?: string }>; tone: string }
> = {
	"needs-you": { Icon: LuMessageCircleQuestion, tone: "text-attention-ink" },
	"almost-done": { Icon: LuCircleCheck, tone: "text-success-ink" },
	running: { Icon: LuPlay, tone: "text-working-ink" },
	waiting: { Icon: LuHourglass, tone: "text-primary-ink" },
	paused: { Icon: LuPause, tone: "text-muted-foreground" },
};

/** Moving without you folds past this many tasks. */
const MOVING_FOLD = 3;

const LINK =
	"font-medium text-primary-ink underline-offset-2 hover:underline disabled:opacity-50";

/** A summary bullet, "Task: what you do": what you do stands out in the
 * Waiting on you color. The "Odin or others have" and "On hold" bullets need
 * nothing from you, so they read muted; a bullet with no task name before a
 * colon is all action. */
function SummaryLine({ line }: { line: string }) {
	if (/^(Odin or others have|On hold):/.test(line))
		return <span className="text-muted-foreground">{line}</span>;
	const at = line.indexOf(": ");
	if (at < 0) return <span className="text-attention-ink">{line}</span>;
	return (
		<>
			{line.slice(0, at + 1)}{" "}
			<span className="text-attention-ink">{line.slice(at + 2)}</span>
		</>
	);
}

/** Overdue and due today stand out; tomorrow and later read muted, so today is
 * never confused with tomorrow at a glance. */
const dueTone = (left: number) =>
	left < 0
		? "border-danger/35 text-danger-ink"
		: left === 0
			? "border-attention/35 bg-attention/15 text-attention-ink"
			: "text-muted-foreground";

/**
 * Today: your open work as one page of plain text. A paragraph over all of
 * it, then two lanes of the board's sessions, grouped by Claude into the
 * work they serve. Waiting on you: numbered, each titled by what you do
 * next, with an Explanation of the task and Where it stands. Moving without
 * you: what Claude or someone else has, or is on hold. Then your tasks no
 * session works on yet. On a wide window the page fills it: Waiting on you
 * on the left, the rest on the right. No board columns: Board view has those.
 */
export function TodayOverview({
	cards,
	openPaneId,
	onOpen,
	onClose,
	onDone,
	onSnooze,
}: {
	cards: TodayCard[];
	/** The session open beside the page: its task is marked. */
	openPaneId?: string;
} & TodayActions) {
	const now = Date.now();
	const today = dayAfter(now, 0);
	// In the order to do them, so the summary Claude writes starts where the
	// page does.
	const board = useTodayItems(cards);
	const items = useMemo(() => rankToday(board, today), [board, today]);
	const { data, isFetching, error, refresh } = useTodayWrite(items, true);
	useEffect(() => useTodayOverview.getState().markOpened(Date.now()), []);
	// Each session's goal from its brief: what a task is about at once, and
	// wherever the written overview is missing or failed.
	const sessionIds = items.flatMap((item) =>
		item.sessionId ? [item.sessionId] : [],
	);
	const { data: goals } = electronTrpc.terminal.todaySessionGoals.useQuery(
		{ sessionIds },
		{
			enabled: sessionIds.length > 0,
			staleTime: 5 * 60_000,
			retry: false,
			refetchOnWindowFocus: false,
			placeholderData: (previous) => previous,
		},
	);
	const ranked = useMemo(
		() =>
			todayLanes(
				todayTasks(
					data?.tasks ?? [],
					items.map((item) => ({
						...item,
						goal: item.sessionId ? (goals?.[item.sessionId] ?? null) : null,
					})),
					today,
				),
			),
		[data, items, goals, today],
	);
	// Waiting on you, low-hanging fruit first: each task's action items say
	// how much it asks of you. Its sessions' transcripts are the ones the
	// task's own rows read, so one answer serves both.
	const yourSessions = ranked.yours.map((task) =>
		task.items.flatMap((item) => (item.sessionId ? [item.sessionId] : [])),
	);
	const reads = electronTrpc.useQueries((t) =>
		yourSessions
			.flat()
			.map((sessionId) =>
				t.terminal.readClaudeTranscript(
					{ sessionId },
					{ retry: false, staleTime: 60_000 },
				),
			),
	);
	const readsKey = reads.map((read) => read.dataUpdatedAt).join(" ");
	// biome-ignore lint/correctness/useExhaustiveDependencies: readsKey stands for the transcripts
	const lanes = useMemo(() => {
		const todo = new Map<string, string[] | undefined>();
		let at = 0;
		ranked.yours.forEach((task, i) => {
			const mine = reads.slice(at, at + yourSessions[i].length);
			at += yourSessions[i].length;
			const read = mine.every((r) => r.data);
			todo.set(
				task.id,
				read
					? mine.flatMap((r) => actionItems(r.data?.messages ?? []))
					: undefined,
			);
		});
		return {
			yours: lowHangingFirst(ranked.yours, (id) => todo.get(id), today),
			moving: ranked.moving,
		};
	}, [ranked, readsKey, today]);
	// Arrow keys walk the page top to bottom: your lane, then the other.
	const tasks = useMemo(() => [...lanes.yours, ...lanes.moving], [lanes]);
	const side = useTodaySide();
	const enabled = useTodayOverview((s) => s.enabled);
	const setEnabled = useTodayOverview((s) => s.setEnabled);
	const [allMoving, setAllMoving] = useState(false);
	const dateLine = new Date(now).toLocaleDateString(undefined, {
		weekday: "long",
		month: "long",
		day: "numeric",
	});

	// Today: Next / Previous Task move between tasks, Open Task opens the
	// picked one's first session (down, up and Enter unless rebound).
	const [selected, setSelected] = useState(-1);
	// The task whose summary is open beside the page, like Tasks' side panel.
	const [shown, setShown] = useState<string | null>(null);
	// Where Coming up's See prep panel goes: beside the list, like a task's panel.
	const [panelSlot, setPanelSlot] = useState<HTMLDivElement | null>(null);
	const shownTask = tasks.find((task) => task.id === shown) ?? null;
	// The task its session was started from opens in Tasks' own side panel,
	// with a link to the session; a session started from nothing keeps
	// Today's summary.
	const shownRow = shownTask?.items.find((item) => item.row)?.row ?? null;
	// A session opens in the board's drawer: the summary makes room for it,
	// and comes back when the drawer closes.
	const [backTo, setBackTo] = useState<string | null>(null);
	const openSession = (paneId: string) => {
		if (shown) setBackTo(shown);
		setShown(null);
		onOpen(paneId);
	};
	useEffect(() => {
		if (openPaneId || !backTo) return;
		setShown(backTo);
		setBackTo(null);
	}, [openPaneId, backTo]);
	// After you answered, finished or snoozed a task: the next one waiting on
	// you comes up in the panel (the list itself catches up on its own).
	const nextAfter = (id: string) => {
		const at = lanes.yours.findIndex((task) => task.id === id);
		return lanes.yours[at + 1] ?? lanes.yours.find((task) => task.id !== id);
	};
	const advance = (id: string) => setShown(nextAfter(id)?.id ?? null);
	const actions: TodayActions = {
		onOpen: openSession,
		onClose,
		onDone,
		onSnooze,
	};
	const step = (by: 1 | -1) => {
		const next = moveSelection(by, selected, tasks.length);
		if (next === null) return;
		setSelected(next);
		document
			.querySelector(`[data-today-task="${tasks[next].id}"]`)
			?.scrollIntoView({ block: "nearest" });
	};
	const keys = {
		enableOnFormTags: false,
		enableOnContentEditable: false,
	};
	useHotkey("TODAY_NEXT", () => step(1), keys);
	useHotkey("TODAY_PREV", () => step(-1), keys);
	useHotkey(
		"TODAY_OPEN",
		() => {
			const task = tasks[selected];
			if (task) setShown(task.id);
		},
		{ ...keys, enabled: selected >= 0 },
	);

	return (
		<section
			aria-label="Today"
			data-testid="today-overview"
			className="flex min-h-0 flex-1"
		>
			<div className="@container min-w-0 flex-1 overflow-y-auto">
				<div className="mx-auto flex w-full max-w-[1600px] flex-col gap-7 px-6 pb-10 pt-5 @5xl:px-10">
					<header className="flex flex-col gap-2">
						<div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
							<h1 className="text-[22px] font-semibold tracking-[-.3px]">
								Today
							</h1>
							<span className="text-[13px] text-muted-foreground">
								{dateLine}
							</span>
							<button
								type="button"
								title="Write it again from the sessions' newest briefs"
								disabled={!items.length || isFetching}
								onClick={refresh}
								className={cn(
									"ml-auto inline-flex items-center gap-1.5 rounded-[7px] px-2.5 py-1 text-[12px] font-semibold disabled:opacity-50",
									BUTTON.secondary,
								)}
							>
								<LuRefreshCw
									className={cn("size-3", isFetching && "animate-spin")}
									aria-hidden
								/>
								Refresh
							</button>
						</div>
						{data?.summary?.includes("\n") ? (
							<ul className="max-w-[95ch] list-disc space-y-1.5 pl-5 select-text cursor-text text-[16px] leading-relaxed">
								{data.summary.split("\n").map((line) => (
									<li key={line}>
										<SummaryLine line={line} />
									</li>
								))}
							</ul>
						) : (
							<p className="max-w-[95ch] select-text cursor-text text-[16px] leading-relaxed">
								{data?.summary ?? `${todayCounts(items)}.`}
							</p>
						)}
						{isFetching && !data && items.length > 0 && (
							<p className="inline-flex items-center gap-1.5 text-[12px] text-muted-foreground">
								<LuLoaderCircle className="size-3 animate-spin" />
								Writing it in plain words...
							</p>
						)}
						{error && !isFetching && (
							<p className="select-text cursor-text text-[12px] text-danger-ink">
								Couldn't write the overview: {error.message}{" "}
								<button type="button" onClick={refresh} className={LINK}>
									Try again
								</button>
							</p>
						)}
					</header>

					{tasks.length === 0 && (
						<p className="text-[14px] text-muted-foreground">
							No open sessions. Start one from Tasks, or from the board.
						</p>
					)}

					{tasks.length > 0 && (
						<div className="grid items-start gap-x-12 gap-y-8 @5xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
							<section aria-label="Waiting on you">
								<h2 className="mb-3 flex items-baseline gap-2">
									<span className="text-[17px] font-semibold text-attention-ink">
										Waiting on you
									</span>
									<span className="text-[13px] text-muted-foreground">
										in the order to do them
									</span>
								</h2>
								{lanes.yours.length === 0 ? (
									<p className="text-[14px] text-muted-foreground">
										Nothing waits on you right now.
									</p>
								) : (
									<ol className="flex flex-col gap-2">
										{lanes.yours.map((task, i) => {
											const open =
												shown === task.id ||
												task.items.some((item) => item.key === openPaneId);
											const picked = tasks[selected]?.id === task.id;
											return i === 0 ? (
												<StartHere
													key={task.id}
													task={task}
													now={now}
													picked={picked}
													open={open}
													actions={actions}
													onShow={setShown}
													onActed={() => {
														if (shown === task.id) advance(task.id);
													}}
												/>
											) : (
												<YourRow
													key={task.id}
													task={task}
													number={i + 1}
													now={now}
													picked={picked}
													open={open}
													onShow={setShown}
												/>
											);
										})}
									</ol>
								)}
							</section>

							<div className="flex min-w-0 flex-col gap-7">
								{lanes.moving.length > 0 && (
									<section aria-label="Moving without you">
										<h2 className="mb-3 flex items-baseline gap-2">
											<span className="text-[17px] font-semibold text-working-ink">
												Moving without you
											</span>
											<span className="text-[13px] text-muted-foreground">
												nothing to do, just so you know
											</span>
										</h2>
										<ul className="flex flex-col">
											{(allMoving || lanes.moving.length <= MOVING_FOLD
												? lanes.moving
												: lanes.moving.slice(0, MOVING_FOLD)
											).map((task) => (
												<MovingRow
													key={task.id}
													task={task}
													now={now}
													picked={tasks[selected]?.id === task.id}
													open={
														shown === task.id ||
														task.items.some((item) => item.key === openPaneId)
													}
													onShow={setShown}
												/>
											))}
										</ul>
										{lanes.moving.length > MOVING_FOLD && (
											<button
												type="button"
												onClick={() => setAllMoving((all) => !all)}
												className={cn(LINK, "mt-1 px-3 text-[12px]")}
											>
												{allMoving
													? "Show fewer"
													: `Show all ${lanes.moving.length}`}
											</button>
										)}
									</section>
								)}
								<ComingUp
									side={side}
									cards={cards}
									onOpen={openSession}
									panelSlot={panelSlot}
								/>
							</div>
						</div>
					)}
					{tasks.length === 0 && (
						<ComingUp
							side={side}
							cards={cards}
							onOpen={openSession}
							panelSlot={panelSlot}
						/>
					)}

					<label className="flex items-center gap-2 border-t border-border pt-3 text-[12px] text-muted-foreground">
						<input
							type="checkbox"
							checked={enabled}
							onChange={(event) => setEnabled(event.target.checked)}
						/>
						Show this every morning when Odin opens (the Today icon opens it any
						time)
					</label>
				</div>
			</div>
			<div ref={setPanelSlot} className="contents" />
			{shownTask && shownRow && (
				<TaskSidePanel
					key={shownRow.key}
					item={shownRow}
					onGoTo={openSession}
					onClose={() => setShown(null)}
					onBoard
					top={
						<div className="mb-3">
							<TaskItems
								task={shownTask}
								onOpen={openSession}
								onSent={() => advance(shownTask.id)}
							/>
						</div>
					}
				/>
			)}
			{shownTask && !shownRow && (
				<TodayTaskPanel
					task={shownTask}
					now={now}
					actions={actions}
					onActed={() => advance(shownTask.id)}
					onNext={
						lanes.yours.length > 1 ? () => advance(shownTask.id) : undefined
					}
					onClose={() => setShown(null)}
				/>
			)}
		</section>
	);
}

/** "the fix is written" -> "The fix is written." */
const sentence = (text: string | null) => {
	const said = text?.trim();
	if (!said) return null;
	const cap = said[0].toUpperCase() + said.slice(1);
	return /[.!?]$/.test(cap) ? cap : `${cap}.`;
};

/** Where it stands and what is left, as one line. */
const standing = (task: TodayTaskView<TodayItem>) =>
	[task.line, task.left].map(sentence).filter(Boolean).join(" ") || null;

/** Its due date, a high priority and its star, as chips in front of the title. */
function TaskMarks({
	task,
	now,
}: {
	task: TodayTaskView<TodayItem>;
	now: number;
}) {
	const due = task.items
		.map((item) => item.due)
		.filter((day): day is string => !!day)
		.sort()[0];
	const left = due ? daysUntil(due, now) : null;
	const high = task.items.find((item) => item.urgency === "high");
	const starred = task.items.some((item) => item.starred);
	if (!due && !high && !starred) return null;
	return (
		<span className="inline-flex flex-wrap items-baseline gap-1.5 text-[12px] font-semibold">
			{due && left !== null && (
				<span className={cn(CHIP, dueTone(left))}>{dueLabel(due, left)}</span>
			)}
			{high && (
				<span className={cn(CHIP, "text-danger-ink")}>
					{high.priority ?? "High"} priority
				</span>
			)}
			{starred && <span className={cn(CHIP, "text-attention-ink")}>★</span>}
		</span>
	);
}

const CHIP = "rounded-md border border-border px-1.5 py-px";

/**
 * What a session needs from you: a line per pull request of its that can't
 * merge (which check failed and why, from its log; conflicts), then its
 * latest ACTION ITEMS, read from its transcript. [] when there is neither.
 */
function useActionItems({
	sessionId,
	blockers = NO_BLOCKERS,
}: Pick<TodayItem, "sessionId" | "blockers">): string[] {
	const { data: transcript } =
		electronTrpc.terminal.readClaudeTranscript.useQuery(
			{ sessionId: sessionId ?? "" },
			{ enabled: !!sessionId, retry: false, staleTime: 60_000 },
		);
	// One answer per PR head: the log of a red run doesn't change.
	const reasons = electronTrpc.useQueries((t) =>
		blockers.map((blocker) =>
			t.terminal.ciFailureReason(
				{ url: blocker.url, sha: blocker.headSha },
				{
					enabled: blocker.failed.length > 0,
					retry: false,
					staleTime: Number.POSITIVE_INFINITY,
				},
			),
		),
	);
	const whys = reasons.map((reason) => reason.data ?? "").join("\n");
	return useMemo(() => {
		const why = whys.split("\n");
		return [
			...blockers.map((blocker, i) => blockerItem(blocker, why[i])),
			...(transcript ? actionItems(transcript.messages) : []),
		];
	}, [transcript, blockers, whys]);
}

const NO_BLOCKERS: PrBlocker[] = [];

type TaskProps = {
	task: TodayTaskView<TodayItem>;
	now: number;
	/** Picked with the arrow keys. */
	picked: boolean;
	/** Its summary, or one of its sessions, is open beside the page. */
	open: boolean;
	/** Opens its summary beside the page. */
	onShow: (taskId: string) => void;
};

/** A small label over a block of a task's text. */
const LABEL =
	"mb-0.5 text-[11px] font-semibold uppercase tracking-[.06em] text-muted-foreground";

/** What Today can do to a task's session without leaving the page. */
export interface TodayActions {
	/** Opens the session in the drawer beside the page. */
	onOpen: (paneId: string) => void;
	/** Closes the session open beside the page. */
	onClose?: () => void;
	/**
	 * Ends the session and takes it off the board, like the board's Done.
	 * `then` runs once it really is done: a Done you cancel in its confirm
	 * leaves the task where it was.
	 */
	onDone?: (paneId: string, then?: () => void) => void;
	/** Done for now; it comes back on `day` (YYYY-MM-DD), like Remind me. */
	onSnooze?: (paneId: string, day: string) => void;
}

/**
 * The first task to do, set apart: "Start here", what you do, what the task
 * is and why it matters, where it stands, its action items to answer right
 * here, its sessions, and Open, Done and Snooze.
 */
function StartHere({
	task,
	now,
	open,
	picked,
	actions,
	onShow,
	onActed,
}: Omit<TaskProps, "onShow"> & {
	actions: TodayActions;
	onShow: (taskId: string) => void;
	/** After you answered, finished or snoozed it: the next task comes up. */
	onActed: () => void;
}) {
	const first = task.items[0];
	const todo = useActionItems(first);
	const stands = standing(task);
	return (
		<li
			data-today-task={task.id}
			className={cn(
				"@container flex flex-col gap-3 rounded-xl border-2 border-attention/45 bg-attention/[0.05] px-5 py-4",
				open && "border-primary/60 bg-primary/10",
				picked && "ring-2 ring-primary/60",
			)}
		>
			<div className="flex flex-wrap items-center gap-2">
				<span className="rounded-full bg-attention px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-[.08em] text-background">
					Start here
				</span>
				{todo[0] && (
					<span className={cn(CHIP, "text-[12px] font-semibold")}>
						{itemKind(todo[0])}
					</span>
				)}
				<TaskMarks task={task} now={now} />
			</div>
			<button
				type="button"
				title="Show its summary beside the page"
				onClick={() => onShow(task.id)}
				className="text-left text-[19px] font-semibold leading-snug underline-offset-2 hover:underline"
			>
				{todayTitle(task, todo[0])}
			</button>
			<p className="select-text cursor-text text-[14px] leading-snug">
				<span className="font-semibold">{task.name}</span>
				{task.about && <>: {sentence(task.about)}</>}
			</p>
			<div
				hidden={!task.explain && !stands}
				className="grid select-text cursor-text gap-x-6 gap-y-2.5 text-[14px] leading-relaxed @2xl:grid-cols-2"
			>
				{task.explain && (
					<div>
						<p className={LABEL}>Why it matters</p>
						<p className="text-foreground/90">{sentence(task.explain)}</p>
					</div>
				)}
				{stands && (
					<div>
						<p className={LABEL}>Where it stands</p>
						<p className="text-foreground/90">{stands}</p>
					</div>
				)}
			</div>
			<TaskItems
				task={task}
				onOpen={actions.onOpen}
				onShow={() => onShow(task.id)}
				onSent={onActed}
			/>
			<TaskButtons task={task} actions={actions} onActed={onActed} />
		</li>
	);
}

/**
 * Each of the task's sessions with its action items, answerable here; the
 * session's title above them when the task has several.
 */
function TaskItems({
	task,
	onOpen,
	onShow,
	onSent,
}: {
	task: TodayTaskView<TodayItem>;
	onOpen: (paneId: string) => void;
	/** On the page: a session's title opens the task's summary, not the session. */
	onShow?: () => void;
	onSent?: () => void;
}) {
	return (
		<div className="flex flex-col gap-3">
			{task.items.map((item) => (
				<SessionItems
					key={item.key}
					item={item}
					titled={task.items.length > 1}
					onOpen={onShow ? () => onShow() : onOpen}
					preview={!!onShow}
					onSent={onSent}
				/>
			))}
		</div>
	);
}

/** One session's line (title, facts) and its action items with their buttons. */
function SessionItems({
	item,
	titled,
	onOpen,
	preview,
	onSent,
}: {
	item: TodayItem;
	titled: boolean;
	onOpen: (paneId: string) => void;
	/** The title opens the task's summary beside the page. */
	preview?: boolean;
	onSent?: () => void;
}) {
	const todo = useActionItems(item);
	return (
		<div className="flex flex-col gap-1.5">
			<p className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-[12px] text-muted-foreground">
				<button
					type="button"
					title={
						preview
							? "Show its summary beside the page"
							: `${todayGroupLabel(item.group)} - open it beside this page`
					}
					onClick={() => onOpen(item.key)}
					className={cn(LINK, "text-[13px]")}
				>
					{item.title}
				</button>
				{titled && (
					<span className={GROUP_MARK[item.group].tone}>
						{todayGroupLabel(item.group).toLowerCase()}
					</span>
				)}
				{item.facts && (
					<span className="inline-flex min-w-0 max-w-full flex-wrap items-baseline gap-x-1.5">
						<span>-</span>
						{item.facts}
					</span>
				)}
			</p>
			{todo.length > 0 && (
				<ol className="flex flex-col gap-1.5">
					{todo.map((text, i) => (
						<AnswerItem
							key={text}
							paneId={item.key}
							item={text}
							number={i + 1}
							onSent={onSent}
						/>
					))}
				</ol>
			)}
		</div>
	);
}

/**
 * Sends a line to a session from Today: an ended one resumes with it, a
 * running remote one gets it once Claude is back, a running one has it typed in.
 */
function useSendToSession() {
	const write = electronTrpc.terminal.write.useMutation();
	return async (paneId: string, text: string) => {
		if (phoneReply(paneId, text) === "live") {
			const { typeIntoClaude } = await import("./ChatView");
			await typeIntoClaude(write.mutateAsync, paneId, text);
		}
	};
}

/**
 * One action item with what answers it, as in the session's Action items
 * card: Approve, Done for a "tell me when", a button per choice for a
 * question, Do it for the rest, no button for "(you only)". Every item also
 * has a reply box, to answer it in your own words.
 */
function AnswerItem({
	paneId,
	item,
	number,
	onSent,
}: {
	paneId: string;
	item: string;
	number: number;
	onSent?: () => void;
}) {
	const send = useSendToSession();
	const [sent, setSent] = useState(false);
	const [answer, setAnswer] = useState("");
	const { text, options } = itemOptions(item);
	const asks = isAnswerItem(item) || options.length > 0;
	// No button beside the reply box: a plain question, or a "(you only)" item.
	const bare =
		!isApprovalItem(item) &&
		!isDoneItem(item) &&
		!options.length &&
		(asks || (isYouOnly(item) && !isAllowOnceItem(item)));
	const reply = (message: string) => {
		setSent(true);
		send(paneId, message)
			.then(() => {
				toast.success("Sent to the session");
				onSent?.();
			})
			.catch((error) => {
				setSent(false);
				toast.error("Couldn't send it", {
					description: error instanceof Error ? error.message : String(error),
				});
			});
	};
	const button = ITEM_BUTTON;
	const answerWith = (said: string) =>
		reply(`Action item ${number} (${item}): ${said}`);
	return (
		<li className="flex flex-col gap-1.5 rounded-lg border border-attention/35 bg-attention/[0.07] px-3 py-2">
			<p className="flex items-baseline gap-2 select-text cursor-text text-[14px] leading-snug">
				<span className="font-semibold text-attention-ink">{number}.</span>
				<span className="min-w-0 break-words">
					{linkParts(text).map((part, i) =>
						i % 2 ? (
							<button
								// biome-ignore lint/suspicious/noArrayIndexKey: parts of one fixed sentence
								key={i}
								type="button"
								title={part}
								onClick={() => openUrl(part)}
								className="text-link hover:underline"
							>
								{linkLabel(part)}
							</button>
						) : (
							part
						),
					)}
				</span>
			</p>
			{sent ? (
				<p className="pl-5 text-[12px] text-muted-foreground">Sent.</p>
			) : (
				<div className="flex flex-wrap items-center gap-1.5 pl-5">
					{isApprovalItem(item) ? (
						<button
							type="button"
							className={button}
							onClick={() =>
								reply(`Approved - go ahead with action item ${number}: ${item}`)
							}
						>
							Approve
						</button>
					) : isDoneItem(item) ? (
						<button
							type="button"
							className={button}
							onClick={() => answerWith("Done")}
						>
							Done
						</button>
					) : asks ? (
						options.map((option) => (
							<button
								key={option}
								type="button"
								className={button}
								onClick={() => answerWith(option)}
							>
								{option}
							</button>
						))
					) : isAllowOnceItem(item) ? (
						<button
							type="button"
							className={button}
							onClick={() => answerWith(ALLOW_ONCE_REPLY)}
						>
							Allow once
						</button>
					) : isYouOnly(item) ? null : (
						<button
							type="button"
							className={button}
							onClick={() => reply(`Do action item ${number} for me: ${item}`)}
						>
							Do it
						</button>
					)}
					<form
						className="flex min-w-[200px] flex-1 items-center gap-1.5"
						onSubmit={(event) => {
							event.preventDefault();
							if (answer.trim()) answerWith(answer.trim());
						}}
					>
						<input
							value={answer}
							onChange={(event) => setAnswer(event.target.value)}
							placeholder={bare ? "Your answer" : "Or type your own"}
							className="min-w-0 flex-1 rounded-md border border-border bg-background px-2 py-0.5 text-[13px]"
						/>
						<button type="submit" disabled={!answer.trim()} className={button}>
							Send
						</button>
					</form>
				</div>
			)}
		</li>
	);
}

const ITEM_BUTTON =
	"shrink-0 rounded-md border border-attention/40 px-2 py-0.5 text-[12px] font-medium text-attention-ink hover:bg-attention/15 disabled:opacity-50";

/** Open on board, Done and Snooze until tomorrow, for the task's first session. */
function TaskButtons({
	task,
	actions,
	onActed,
	onNext,
}: {
	task: TodayTaskView<TodayItem>;
	actions: TodayActions;
	onActed: () => void;
	/** Shown in the summary panel: moves to the next task waiting on you. */
	onNext?: () => void;
}) {
	const paneId = task.items[0].key;
	const ghost =
		"rounded-[7px] px-2.5 py-1 text-[12px] font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground";
	return (
		<div className="flex flex-wrap items-center gap-2">
			<button
				type="button"
				onClick={() => actions.onOpen(paneId)}
				className={ROW_LIVE_BUTTON}
			>
				Open on board →
			</button>
			{actions.onDone && (
				<button
					type="button"
					title="End the session and take it off the board"
					onClick={() => actions.onDone?.(paneId, onActed)}
					className={ghost}
				>
					✓ Done
				</button>
			)}
			{actions.onSnooze && (
				<button
					type="button"
					title="Put it away; it comes back tomorrow"
					onClick={() => {
						actions.onSnooze?.(paneId, dayAfter(Date.now(), 1));
						onActed();
					}}
					className={ghost}
				>
					Snooze till tomorrow
				</button>
			)}
			{onNext && (
				<button type="button" onClick={onNext} className={cn(ghost, "ml-auto")}>
					Next →
				</button>
			)}
		</div>
	);
}

/**
 * A task waiting on you after the first: one line with its number, what you
 * do, what kind of item it is, how many items, and its due date and priority.
 * The rest is in its summary beside the page.
 */
function YourRow({
	task,
	number,
	now,
	picked,
	open,
	onShow,
}: TaskProps & { number: number }) {
	const todo = useActionItems(task.items[0]);
	return (
		<li data-today-task={task.id}>
			<button
				type="button"
				title="Show its summary beside the page"
				onClick={() => onShow(task.id)}
				className={cn(
					"flex w-full flex-wrap items-baseline gap-x-2 gap-y-1 rounded-lg px-3 py-2 text-left hover:bg-secondary/60",
					open && "bg-primary/10",
					picked && "ring-2 ring-primary/60",
				)}
			>
				<span className="w-5 shrink-0 text-[14px] font-semibold text-attention">
					{number}
				</span>
				<span className="min-w-0 flex-1 text-[15px] font-medium leading-snug">
					{todayTitle(task, todo[0])}
					<span className="ml-2 text-[13px] font-normal text-muted-foreground">
						{task.name}
					</span>
				</span>
				{todo[0] && (
					<span className={cn(CHIP, "text-[11px] font-semibold")}>
						{itemKind(todo[0])}
						{todo.length > 1 && ` +${todo.length - 1}`}
					</span>
				)}
				<TaskMarks task={task} now={now} />
			</button>
		</li>
	);
}

/** A task moving without you, in one muted line: its name and who has it now. */
function MovingRow({ task, now, picked, open, onShow }: TaskProps) {
	const { Icon, tone } = GROUP_MARK[task.group];
	const waitingOn = task.group === "waiting" ? task.items[0].waitingOn : null;
	const word =
		task.group === "running"
			? "Odin is on it"
			: waitingOn
				? `waiting on ${waitingOn}`
				: todayGroupLabel(task.group).toLowerCase();
	return (
		<li data-today-task={task.id}>
			<button
				type="button"
				title={task.about ?? "Show its summary beside the page"}
				onClick={() => onShow(task.id)}
				className={cn(
					"flex w-full flex-wrap items-baseline gap-x-2 rounded-lg px-3 py-1.5 text-left text-[14px] text-muted-foreground hover:bg-secondary/60",
					open && "bg-primary/10",
					picked && "ring-2 ring-primary/60",
				)}
			>
				<span className="font-medium text-foreground/85">{task.name}</span>
				<span
					className={cn("inline-flex items-center gap-1 text-[12px]", tone)}
				>
					<Icon className="size-3" aria-hidden />
					{word}
				</span>
				<TaskMarks task={task} now={now} />
			</button>
		</li>
	);
}

/**
 * A task's summary beside the page: its action items to answer here, what
 * it is, why it matters, where it stands and who acts next, its sessions,
 * the task it was started from, and Open on board, Done, Snooze and Next.
 */
function TodayTaskPanel({
	task,
	now,
	actions,
	onActed,
	onNext,
	onClose,
}: {
	task: TodayTaskView<TodayItem>;
	now: number;
	actions: TodayActions;
	onActed: () => void;
	onNext?: () => void;
	onClose: () => void;
}) {
	const { Icon, tone } = GROUP_MARK[task.group];
	const waitingOn = task.group === "waiting" ? task.items[0].waitingOn : null;
	const linked = [
		...new Map(
			task.items.flatMap((item) =>
				item.row ? [[item.row.key, item.row]] : [],
			) as [string, AllItem][],
		).values(),
	];
	const parts = (
		[
			["What it is", task.about],
			["Why it matters", task.explain],
			["Where it stands", standing(task)],
			["Next", task.next],
		] as const
	).filter(([, text]) => !!text);
	return (
		<aside
			aria-label="Task summary"
			data-today-panel
			className="flex w-[420px] shrink-0 flex-col border-l border-border"
		>
			<div className="flex shrink-0 items-center gap-2 px-4 pt-2.5 pb-1.5">
				<span
					className={cn(
						"inline-flex items-center gap-1 text-[12px] font-semibold",
						tone,
					)}
				>
					<Icon className="size-3" aria-hidden />
					{waitingOn ? `Waiting on ${waitingOn}` : todayGroupLabel(task.group)}
				</span>
				<button
					type="button"
					onClick={onClose}
					aria-label="Close summary"
					className="ml-auto rounded-[7px] px-2 py-0.5 text-[13px] text-muted-foreground hover:bg-secondary hover:text-foreground"
				>
					✕
				</button>
			</div>
			<div className="min-h-0 flex-1 space-y-3.5 overflow-y-auto px-4 pb-5">
				<div className="space-y-1">
					<h2 className="select-text cursor-text text-[17px] font-semibold leading-snug">
						{task.name}
					</h2>
					<TaskMarks task={task} now={now} />
				</div>
				<TaskItems task={task} onOpen={actions.onOpen} onSent={onActed} />
				{parts.length === 0 && (
					<p className="text-[13px] text-muted-foreground">
						Odin hasn't written about this task yet.
					</p>
				)}
				{parts.map(([label, text]) => (
					<div key={label}>
						<p className={LABEL}>{label}</p>
						<p className="select-text cursor-text text-[14px] leading-relaxed text-foreground/90">
							{sentence(text)}
						</p>
					</div>
				))}
				{linked.map((row) => (
					<div key={row.key} className="border-t border-border pt-3">
						<p className={LABEL}>Started from</p>
						<TaskDetails item={row} />
					</div>
				))}
			</div>
			<div className="flex shrink-0 flex-col gap-2 border-t border-border px-4 py-2.5">
				<TaskButtons
					task={task}
					actions={actions}
					onActed={onActed}
					onNext={onNext}
				/>
				{task.items[0].from?.url && (
					<button
						type="button"
						onClick={() => openUrl(task.items[0].from?.url ?? "")}
						className="self-start text-[12px] font-semibold text-muted-foreground hover:text-foreground"
					>
						Open in {task.items[0].from.source} ↗
					</button>
				)}
			</div>
		</aside>
	);
}

/** Your tasks the "Not started yet" list reads, from what Tasks already keeps. */
function useTodaySide() {
	const rows = useAllItems();
	const queue = useTaskMeta((s) => s.queue);
	const waiting = useTaskMeta((s) => s.waiting);
	const reminders = useReminders((s) => s.reminders);
	const panes = useTabsStore((s) => s.panes);
	return useMemo(() => {
		const all = Object.values(panes);
		const sideRows: SideRow[] = rows.map((row) => ({
			key: row.key,
			title: row.title,
			source: row.source,
			url: row.url,
			due: effectiveDue(row.key, reminders, row.dueDate),
			started: livePanesOn(all, row).length > 0,
			important: row.source === "Email" && row.urgency === "high",
		}));
		const now = Date.now();
		const side = todaySide({
			rows: sideRows,
			queue,
			waiting,
			daysUntil: (day) => daysUntil(day, now),
		});
		const byKey = new Map(rows.map((row) => [row.key, row]));
		return { ...side, byKey };
	}, [rows, queue, waiting, reminders, panes]);
}

/**
 * Not started yet: tasks no session works on yet - due this week or late, important
 * mail, the top
 * of Up next, and what waits on someone else - one line each, with Start
 * and a link to where it came from. A meeting shows a calendar and its time,
 * and Prepare in place of Start: it stays listed once a session prepares it,
 * with See prep.
 */
function ComingUp({
	side,
	cards,
	onOpen,
	panelSlot,
}: {
	side: ReturnType<typeof useTodaySide>;
	cards: TodayCard[];
	onOpen: (paneId: string) => void;
	panelSlot: HTMLDivElement | null;
}) {
	const [preparing, setPreparing] = useState<AllItem | null>(null);
	const [seeing, setSeeing] = useState<{
		row: AllItem;
		text: string;
		writtenAt: number;
	} | null>(null);
	const { start, isLaunching } = useStartAllItem();
	const panes = useTabsStore((s) => s.panes);
	const now = Date.now();
	const hiddenToday = useTaskMeta((s) => s.hiddenToday);
	const hideToday = useTaskMeta((s) => s.hideToday);
	const unhideToday = useTaskMeta((s) => s.unhideToday);
	const hidden = new Set(hiddenToday);
	const shown = (row: { key: string }) => !hidden.has(row.key);
	const due = side.due.filter(
		(row) => (!row.started || row.source === "Calendar") && shown(row),
	);
	const mail = side.mail.filter(shown);
	const upNext = side.upNext.filter(shown);
	const waiting = side.waiting.filter(shown);
	const hiddenCount = [
		...side.due,
		...side.mail,
		...side.upNext,
		...side.waiting,
	].filter((row) => hidden.has(row.key)).length;
	if (
		!due.length &&
		!mail.length &&
		!upNext.length &&
		!waiting.length &&
		!hiddenCount
	)
		return null;
	const links = (
		key: string,
		url: string | null,
		source: string | null,
		started: boolean,
	) => {
		const row = side.byKey.get(key);
		const paneId =
			started && row ? livePanesOn(Object.values(panes), row)[0]?.id : null;
		const meeting = row?.source === "Calendar" ? row : null;
		const prepId = meeting && briefPaneOn(Object.values(panes), meeting)?.id;
		return (
			<>
				<span className="whitespace-nowrap">
					{meeting && !prepId ? (
						<MeetingPrepLink
							meeting={meeting}
							side={side}
							cards={cards}
							onSee={(text, writtenAt) =>
								setSeeing({ row: meeting, text, writtenAt })
							}
							onAsk={() => setPreparing(meeting)}
						/>
					) : meeting ? (
						<button
							type="button"
							disabled={isLaunching}
							title={
								prepId
									? "Open the session that prepared this meeting"
									: "Have a session check something before this meeting, in the background"
							}
							onClick={() => (prepId ? onOpen(prepId) : setPreparing(meeting))}
							className={cn(LINK, "text-[13px]", prepId && "text-success-ink")}
						>
							{prepId ? "See prep" : "Prepare"}
						</button>
					) : paneId ? (
						<button
							type="button"
							onClick={() => onOpen(paneId)}
							className={cn(LINK, "text-[13px]")}
						>
							Open on board
						</button>
					) : (
						row && (
							<button
								type="button"
								disabled={isLaunching}
								onClick={() => void start(row)}
								className={cn(LINK, "text-[13px]")}
							>
								Start
							</button>
						)
					)}
				</span>
				{/* Always a cell, so Hide stays in its column on a row with no link. */}
				<span className="whitespace-nowrap">
					{url && (
						<button
							type="button"
							onClick={() => openUrl(url)}
							className={cn(LINK, "text-[13px]")}
						>
							Open in {source}
						</button>
					)}
				</span>
				<button
					type="button"
					onClick={() => hideToday(key)}
					className={cn(
						LINK,
						"whitespace-nowrap text-[13px] text-muted-foreground",
					)}
				>
					Hide
				</button>
			</>
		);
	};
	const name = (key: string, title: string) => {
		const row = side.byKey.get(key);
		return (
			<>
				{row?.ask.kind === "meeting" && (
					<span
						title="A meeting on your calendar"
						className="mr-1.5 inline-flex items-center gap-1 align-baseline text-[13px] text-muted-foreground"
					>
						<LuCalendar aria-label="Meeting" className="size-3.5 self-center" />
						{new Date(row.ask.at).toLocaleTimeString(undefined, {
							hour: "2-digit",
							minute: "2-digit",
						})}
					</span>
				)}
				<span className="select-text cursor-text">{title}</span>
			</>
		);
	};
	return (
		<section
			aria-label="Not started yet"
			className="border-t border-border pt-5 first:border-t-0 first:pt-0"
		>
			<h2 className="mb-2 flex items-baseline gap-3 text-[15px] font-semibold text-muted-foreground">
				Not started yet
				{hiddenCount > 0 && (
					<button
						type="button"
						onClick={unhideToday}
						className={cn(LINK, "text-[13px] font-normal")}
					>
						Show {hiddenCount} hidden
					</button>
				)}
				{/* Today holds today's and tomorrow's meetings; the Calendar tab
				    searches and reaches further. */}
				<Link to="/calendar" className={cn(LINK, "text-[13px] font-normal")}>
					More meetings
				</Link>
			</h2>
			<ul className="grid grid-cols-[auto_minmax(0,1fr)_auto_auto_auto] items-baseline gap-x-3 gap-y-1.5 text-[14px] leading-relaxed">
				{due.map((row) => (
					<li
						key={`due-${row.key}`}
						className="col-span-full grid grid-cols-subgrid items-baseline"
					>
						<span aria-hidden className="text-muted-foreground">
							•
						</span>
						<div>
							{name(row.key, row.title)}{" "}
							<span
								className={cn(
									CHIP,
									"whitespace-nowrap text-[12px] font-semibold",
									dueTone(row.daysLeft),
								)}
							>
								{dueLabel(row.due ?? "", row.daysLeft)}
							</span>
						</div>
						{links(row.key, row.url, row.source, row.started)}
					</li>
				))}
				{mail.map((row) => (
					<li
						key={`mail-${row.key}`}
						className="col-span-full grid grid-cols-subgrid items-baseline"
					>
						<span aria-hidden className="text-muted-foreground">
							•
						</span>
						<div>
							{name(row.key, row.title)}
							<span className="text-muted-foreground">
								{" - "}
								important email
								{side.byKey.get(row.key)?.person
									? ` from ${side.byKey.get(row.key)?.person}`
									: ""}
							</span>
						</div>
						{links(row.key, row.url, row.source, row.started)}
					</li>
				))}
				{upNext.map((row) => (
					<li
						key={`next-${row.key}`}
						className="col-span-full grid grid-cols-subgrid items-baseline"
					>
						<span aria-hidden className="text-muted-foreground">
							•
						</span>
						<div>
							{name(row.key, row.title)}
							<span className="text-muted-foreground"> - next on Up next</span>
						</div>
						{links(row.key, row.url, row.source, row.started)}
					</li>
				))}
				{waiting.map((row) => {
					const back = daysUntil(row.until, now);
					return (
						<li
							key={`wait-${row.key}`}
							className="col-span-full grid grid-cols-subgrid items-baseline"
						>
							<span aria-hidden className="text-muted-foreground">
								•
							</span>
							<div>
								{name(row.key, row.title)}
								<span className="text-muted-foreground">
									{" - "}
									{row.on ? `waiting on ${row.on}` : "waiting"}, back on Up next{" "}
									{back <= 0
										? "today"
										: back === 1
											? "tomorrow"
											: `in ${back} days`}
								</span>
							</div>
							{links(row.key, row.url, row.source, row.started)}
						</li>
					);
				})}
			</ul>
			{seeing &&
				panelSlot &&
				createPortal(
					<TaskSidePanel
						key={seeing.row.key}
						item={seeing.row}
						onGoTo={onOpen}
						onClose={() => setSeeing(null)}
						onBoard
						top={
							<div className="mb-3 rounded-md border border-border bg-card p-3">
								<div className="mb-1 flex items-baseline gap-2 text-[12px] text-muted-foreground">
									<span className="font-semibold text-foreground">Prep</span>
									written{" "}
									{new Date(seeing.writtenAt).toLocaleString(undefined, {
										weekday: "short",
										hour: "2-digit",
										minute: "2-digit",
									})}
									<button
										type="button"
										onClick={() => {
											setPreparing(seeing.row);
											setSeeing(null);
										}}
										className={cn(LINK, "ml-auto text-[12px]")}
									>
										Dig deeper
									</button>
								</div>
								<p className="select-text cursor-text whitespace-pre-wrap text-[13px] leading-relaxed">
									{seeing.text}
								</p>
								<PrepNote
									title={seeing.row.title}
									onSaved={() => setSeeing(null)}
								/>
							</div>
						}
					/>,
					panelSlot,
				)}
			{preparing && (
				<PrepareMeeting
					title={preparing.title}
					sessions={cards.flatMap((card) =>
						card.sessionId
							? [{ title: card.title, sessionId: card.sessionId }]
							: [],
					)}
					onCancel={() => setPreparing(null)}
					onStart={async (guidelines, images, onHost) => {
						const result = await start(preparing, undefined, {
							guidelines,
							images,
							onHost,
						});
						// A failed start has said why; the dialog keeps what you typed.
						if (!result.ok) return;
						setPreparing(null);
						toast.success("Preparing in the background - See prep opens it");
					}}
				/>
			)}
		</section>
	);
}
