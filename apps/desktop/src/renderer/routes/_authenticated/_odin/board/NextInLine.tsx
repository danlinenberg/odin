import {
	closestCenter,
	DndContext,
	type DragEndEvent,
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
import { cn } from "@odin/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
	LuArrowRightToLine,
	LuBan,
	LuCheck,
	LuChevronDown,
	LuExternalLink,
	LuListFilter,
	LuLoaderCircle,
	LuMoon,
	LuPanelLeftClose,
	LuPanelLeftOpen,
	LuPlay,
	LuSun,
} from "react-icons/lu";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { emojify } from "renderer/lib/emoji";
import { electronTrpcClient } from "renderer/lib/trpc-client";
import { openUrl } from "renderer/stores/in-app-browser";
import {
	MAX_NIGHT_PICKS,
	toggleNightPick,
	useNextInLinePrompt,
} from "renderer/stores/next-in-line-prompt";
import { useTabsStore } from "renderer/stores/tabs/store";
import { create } from "zustand";
import type { AllItem } from "../all/all-items";
import { allItems, plainText } from "../all/all-items";
import {
	applyManualMerges,
	mergeTicked,
	useManualMerges,
} from "../all/manual-merges";
import { useRowPreview } from "../all/row-preview";
import { nextSelection, visibleSelection } from "../all/selection";
import { cleanTitle, TaskDetails } from "../all/TaskDetails";
import { useTaskPerson } from "../all/TaskFace";
import { dayAfter, useTaskMeta } from "../all/task-meta";
import { useStartAllItem } from "../all/use-start-item";
import { DROP_LABEL, useDropByHand, useDropMany } from "../components/DropHint";
import { IconTip } from "../components/FeedChrome";
import { FEED_TABS } from "../components/feed-counts";
import { BUTTON } from "../components/pill";
import {
	dayOf,
	dueLabel,
	dueTone,
	effectiveDue,
	useReminders,
} from "../components/Reminders";
import { Face } from "../components/TeammateFaces";
import { guardTaskDone, guardTasksDone } from "../hooks/done-guard";
import { slackTaken, taskThreads } from "../hooks/night-send";
import { useBacklogReview, useReview } from "../hooks/useBacklogReview";
import { useDone } from "../hooks/useDone";
import { useOdinFeeds } from "../hooks/useOdinFeeds";
import { useOdinProfile } from "../hooks/useOdinProfile";
import { useMyTasks } from "../hooks/useOdinTasks";
import type { SweptRow } from "../review/verdicts";
import {
	duplicateOf,
	type LedgerRow,
	liveRows,
	ownTaskRows,
	waitingRepeats,
} from "./duplicates";
import { applyManualOrder, movedOrder } from "./manual-order";
import { useNightAgentIntro } from "./NightAgentIntro";
import {
	NEXT_GROUPS,
	type NextGroup,
	type NextView,
	nextGroupOf,
	splitTitle,
} from "./next-groups";

/**
 * A feed title as something to read: Slack's *bold* and ~strike~ markers
 * dropped (they arrive raw), whitespace collapsed. The full original is the
 * card's tooltip.
 */
const ICON = Object.fromEntries(FEED_TABS.map(({ to, Icon }) => [to, Icon]));

const LEDGER_FEED: Record<LedgerRow["source"], string> = {
	reactions: "Slack",
	jira: "Jira",
	pr: "PR",
	notion: "Notion",
	tasks: "Task",
};

/**
 * The recommended queue: tasks from every feed that nobody has started yet -
 * no session on the board, idle or otherwise - in All tasks order, until you
 * apply the model's (`rankNextInLine`) order and hides. Click
 * Start to launch its session, same as All's Start button. The board's left panel,
 * but not a status: nothing lands here or leaves by drag.
 */
/**
 * The last ranking you asked for, kept so a reload still shows it. One key,
 * overwritten each time: a few hundred short entries.
 */
const LAST_RANKING_KEY = "odin-next-in-line-last-ranking";
/** Whether the AI's order and hides are on, or the column is All tasks order. */
const APPLIED_KEY = "odin-next-in-line-applied";
/**
 * Your own order, set by dragging cards: task keys, top first. Bounded by the
 * tasks waiting (each drag keeps only keys still in the column); cleared by
 * Sort with AI and by reset.
 */
const MANUAL_KEY = "odin-next-in-line-manual-order";

interface Ranking {
	keys: string[];
	hidden: string[];
}

function loadSaved(): Ranking | undefined {
	try {
		const saved = JSON.parse(localStorage.getItem(LAST_RANKING_KEY) ?? "null");
		return Array.isArray(saved?.keys) && Array.isArray(saved.hidden)
			? { keys: saved.keys, hidden: saved.hidden }
			: undefined;
	} catch {
		return undefined;
	}
}

function loadManual(): string[] {
	try {
		const saved = JSON.parse(localStorage.getItem(MANUAL_KEY) ?? "null");
		return Array.isArray(saved)
			? saved.filter((key): key is string => typeof key === "string")
			: [];
	} catch {
		return [];
	}
}

/** Your dragged order, or [] to go back to Newest first / the AI's order. */
function setManual(order: string[]) {
	useAiRanking.setState({ manual: order });
	try {
		if (order.length) localStorage.setItem(MANUAL_KEY, JSON.stringify(order));
		else localStorage.removeItem(MANUAL_KEY);
	} catch {}
}

function loadApplied(): boolean {
	try {
		return localStorage.getItem(APPLIED_KEY) === "1";
	} catch {
		return false;
	}
}

/**
 * The AI's recommendation, and whether it's applied. A store, not component
 * state: a run outlives the column (a session drawer unmounts it), and the
 * answer still has to land.
 */
const useAiRanking = create<{
	ranking: Ranking | undefined;
	applied: boolean;
	/** Your dragged order - wins over both until Sort with AI or reset. */
	manual: string[];
	startedAt: number | null;
	error: string | null;
}>(() => ({
	ranking: loadSaved(),
	applied: loadApplied(),
	manual: loadManual(),
	startedAt: null,
	error: null,
}));

function setApplied(on: boolean) {
	useAiRanking.setState({ applied: on });
	try {
		localStorage.setItem(APPLIED_KEY, on ? "1" : "0");
	} catch {}
}

type RankInput = Parameters<
	typeof electronTrpcClient.backlogReview.rankNextInLine.query
>[0];

/**
 * One fresh run on the tasks as they are now - no cache on either side - then
 * its order and hides go on. Only ever from the Apply button: nothing ranks in
 * the background.
 */
async function applyAiRanking(input: RankInput) {
	if (useAiRanking.getState().startedAt) return;
	useAiRanking.setState({ startedAt: Date.now(), error: null });
	try {
		const ranking = await electronTrpcClient.backlogReview.rankNextInLine.query(
			{ ...input, fresh: true },
		);
		useAiRanking.setState({ ranking, startedAt: null });
		setApplied(true);
		// Asking the AI again is asking for its order: yours steps aside.
		setManual([]);
		try {
			localStorage.setItem(LAST_RANKING_KEY, JSON.stringify(ranking));
		} catch {}
	} catch (error) {
		useAiRanking.setState({
			startedAt: null,
			error: error instanceof Error ? error.message : String(error),
		});
	}
}

/** The feed rows, in All tasks order, and what the model is shown of them. */
function useNextInLineRows() {
	const { reactions, jira, pulls, notion } = useOdinFeeds();
	// todos, not tasks: automations run themselves, they're never next.
	const { todos } = useMyTasks();
	const reminders = useReminders((s) => s.reminders);
	const prompt = useNextInLinePrompt((s) => s.prompt);
	// The Review sweep's verdicts go to the model too, so instructions like
	// "DROPs last" have something to go on.
	const swept = useReview((review) => review.swept);
	// Tasks you merged by hand on Tasks are one card here too.
	const merges = useManualMerges((s) => s.groups);
	const notes = useTaskMeta((s) => s.notes);
	const rows = useMemo(
		() =>
			applyManualMerges(
				allItems({
					tasks: todos,
					slack: reactions.data?.rows ?? [],
					jira: jira.data?.issues ?? [],
					pulls: pulls.data?.pulls ?? [],
					notion: notion.data?.rows ?? [],
				}),
				merges,
				notes,
			),
		[todos, reactions.data, jira.data, pulls.data, notion.data, merges, notes],
	);
	// Built on click, not per render: in All tasks order (newest activity
	// first) with real ages, so "same order as All tasks" is something the
	// model can actually see.
	const rankInput = (items: AllItem[]): RankInput => {
		const verdicts = new Map(swept.map((row) => [row.key, row.verdict]));
		const now = Date.now();
		return {
			items: items.map((item) => ({
				key: item.key,
				title: item.title,
				source: item.source,
				priority: item.priority,
				person: item.person,
				context: item.context,
				due: effectiveDue(item.key, reminders, item.dueDate),
				ageDays: item.at ? Math.floor((now - item.at) / 86_400_000) : null,
				review: verdicts.get(item.key) ?? null,
			})),
			instructions: prompt || undefined,
		};
	};
	// Feeds that have answered, even with nothing in them: Auto-start's
	// baseline for a source that had nothing waiting.
	const loaded = [
		reactions.data && "Slack",
		jira.data && "Jira",
		pulls.data && "GitHub",
		notion.data && "Notion",
	].filter((source): source is string => Boolean(source));
	return {
		rows,
		loaded,
		todos,
		reminders,
		prompt,
		rankInput,
		slackTaken: slackTaken(reactions.data?.rows ?? []),
		refetchSlack: () => void reactions.refetch(),
	};
}

/**
 * Tonight's picks still waiting, as a moon and a count on the folded
 * Next in line strip - so a folded panel still says the Night Agent has work queued.
 * Stale picks (started, done, gone) don't count, same as the column.
 */
function TonightCount() {
	const picked = useNextInLinePrompt((s) => s.offHours.picked);
	const { waiting } = useNextInLineQueue(true);
	const count = waiting.filter((item) => picked.includes(item.key)).length;
	if (!count) return null;
	return (
		<span
			title={`${count} picked for tonight - the Night Agent starts them first`}
			className="flex items-center gap-0.5 text-primary"
		>
			<LuMoon className="size-3" aria-hidden />
			{count}
		</span>
	);
}

/**
 * Next in line as the column shows it: waiting rows in the model's order (or
 * All tasks order), due ones pinned on top. Shared by the column and the
 * Night Agent runner, so the night works through exactly the list you see.
 */
export function useNextInLineQueue(showHidden = false) {
	const {
		rows,
		loaded,
		todos,
		reminders,
		prompt,
		rankInput,
		slackTaken,
		refetchSlack,
	} = useNextInLineRows();
	const { ranking, applied, manual } = useAiRanking();
	const pinOverdueDays = useNextInLinePrompt((s) => s.pinOverdueDays);
	const startItem = useStartAllItem(refetchSlack);
	const { livePaneFor } = startItem;
	// Every external item a session was ever started on - the work ledger
	// keeps the row after the session ends or is Done'd, which is exactly
	// what "already picked up, not next" needs. Display-only: the ranking's
	// input doesn't change, so this never costs a re-rank.
	const { data: ledger } = electronTrpc.workLog.list.useQuery(
		{ limit: 1000 },
		{ refetchInterval: 60_000 },
	);
	// Done anywhere means not next.
	const { isDone } = useDone();
	// My own tasks never reach the ledger; theirs is the session they launched.
	// Not the board's title match: an agent retitles its pane, and then the
	// Night Agent starts yesterday's todo all over again.
	const startedKeys = useMemo(
		() =>
			new Set([
				...(ledger ?? []).map((row) => row.externalId),
				...todos.flatMap((task) => (task.paneId ? [task.id] : [])),
			]),
		[ledger, todos],
	);
	// Window it (render on scroll) if the feeds ever reach thousands.
	// The model's order, nothing else. Until it answers (or if it fails) the
	// column stays in feed order and says so - no rule of ours stands in.
	const waiting = rows.filter(
		(item) =>
			!livePaneFor(item) && !startedKeys.has(item.launch.key) && !isDone(item),
	);
	// The same ask arriving through a second feed. It stays in the column,
	// marked, for you to start or tick off - the Night Agent won't.
	// The live rows as a string, so a pane's status or output changing (every
	// few seconds per running session) neither re-renders this nor re-runs the
	// duplicate check below - only a change to what the sessions work on does.
	const liveKey = useTabsStore((s) =>
		JSON.stringify(liveRows(Object.values(s.panes), 0)),
	);
	const known = useMemo(
		() => [
			...(JSON.parse(liveKey) as LedgerRow[]),
			...(ledger ?? []),
			...ownTaskRows(
				todos.filter((task) => !isDone({ key: `task:${task.id}` })),
			),
		],
		[liveKey, ledger, todos, isDone],
	);
	// Each row checked once per change of rows or ledger, not on every render.
	// biome-ignore lint/correctness/useExhaustiveDependencies: new rows (a retitled item keeps its key) must clear the cache
	const duplicateFor = useMemo(() => {
		const found = new Map<string, LedgerRow | null>();
		return (item: AllItem) => {
			if (!found.has(item.key)) found.set(item.key, duplicateOf(item, known));
			return found.get(item.key) ?? null;
		};
	}, [known, rows]);
	// Two waiting tasks for one ask: the later one suggests merging them.
	const waitingKey = waiting.map((item) => item.key).join("\n");
	// biome-ignore lint/correctness/useExhaustiveDependencies: waiting is a new array every render, its keys and rows say when it changed
	const mergeTargetOf = useMemo(
		() => waitingRepeats(waiting),
		[waitingKey, rows],
	);
	// Rows not waiting (a session on them, now or ever, or Done) and waiting
	// rows that repeat one: the host's Night Agent must skip these too.
	const waitingKeys = new Set(waiting.map((item) => item.key));
	// A started or Done Slack message is no row here at all, so it is added.
	const taken = [
		...rows
			.filter((item) => !waitingKeys.has(item.key) || duplicateFor(item))
			.map((item) => item.key),
		...slackTaken,
		// A task on a Slack thread: the host must not pick that message itself.
		...taskThreads(rows),
	];
	// Rows your instructions say not to show, per the model. They count as
	// hidden and come back, dimmed, under the same "show hidden" as yours.
	const aiHidden = new Set(applied ? ranking?.hidden : []);
	const isAiHidden = (item: AllItem) => aiHidden.has(item.key);
	const aiHiddenCount = waiting.filter(isAiHidden).length;
	const candidates = showHidden
		? waiting
		: waiting.filter((item) => !isAiHidden(item));
	const order = new Map(applied ? ranking?.keys.map((key, i) => [key, i]) : []);
	// Stable sort: a row the model hasn't seen yet (arrived since) goes last.
	const aiNext = order.size
		? candidates.toSorted(
				(a, b) =>
					(order.get(a.key) ?? order.size) - (order.get(b.key) ?? order.size),
			)
		: candidates;
	// Your dragged order wins over both; a task it hasn't seen goes last.
	const next = applyManualOrder(aiNext, manual);
	// Anything due, or overdue by up to a month, is pinned above the order,
	// soonest first - a deadline outranks whatever the model thinks. Older
	// than that it's a stale ticket's leftover, not a deadline: it stays put.
	// A rolling window, not the calendar year, so January keeps December's.
	const cutoff = dayOf(Date.now() - pinOverdueDays * 86_400_000);
	const dueOf = (item: AllItem) => {
		const due = effectiveDue(item.key, reminders, item.dueDate);
		return due && due >= cutoff ? due : null;
	};
	const pinned = next
		.filter((item) => dueOf(item))
		.toSorted((a, b) => (dueOf(a) ?? "").localeCompare(dueOf(b) ?? ""));
	const unpinned = pinned.length ? next.filter((item) => !dueOf(item)) : next;

	return {
		...startItem,
		reminders,
		order,
		prompt,
		rankInput,
		rows,
		slackTaken,
		waiting,
		loaded,
		taken,
		isAiHidden,
		aiHiddenCount,
		duplicateFor,
		mergeTargetOf,
		next,
		pinned,
		unpinned,
	};
}

/** The panel folded: still there at the left edge, one click from open. */
export function NextInLineStrip({ onOpen }: { onOpen: () => void }) {
	return (
		<button
			type="button"
			onClick={onOpen}
			title="Open Next in line"
			className="absolute inset-y-0 left-0 flex w-(--next-w) flex-col items-center gap-3 border-r border-border bg-card/40 grey:bg-background pt-3.5 text-[12px] font-medium text-muted-foreground hover:text-foreground"
		>
			<LuPanelLeftOpen className="size-3.5" aria-hidden />
			<span className="[writing-mode:vertical-rl]">Next in line</span>
			<TonightCount />
		</button>
	);
}

export function NextInLine({ onFold }: { onFold: () => void }) {
	const { ranking, applied, manual, startedAt, error } = useAiRanking();
	const picked = useNextInLinePrompt((s) => s.offHours.picked);
	const afterPicks = useNextInLinePrompt((s) => s.offHours.afterPicks);
	const nightAgentOn = useNextInLinePrompt((s) => s.offHours.enabled);
	const nightStart = useNextInLinePrompt((s) => s.offHours.start);
	const setOffHours = useNextInLinePrompt((s) => s.setOffHours);
	const queue = useTaskMeta((s) => s.queue);
	const parked = useTaskMeta((s) => s.waiting);
	const [view, setView] = useState<NextView>("today");
	const [folded, setFolded] = useState<NextGroup[]>([]);
	const { activeId } = useOdinProfile();
	const navigate = useNavigate();
	const nightIntro = useNightAgentIntro();
	// The rows your instructions hide, per the model - revealed, dimmed, on ask.
	const [showHidden, setShowHidden] = useState(false);
	const {
		start,
		startMany,
		isLaunching,
		launchingKey,
		reminders,
		order,
		prompt,
		rankInput,
		waiting,
		isAiHidden,
		aiHiddenCount,
		duplicateFor,
		mergeTargetOf,
		pinned,
		unpinned,
	} = useNextInLineQueue(showHidden);
	// Tonight's picks in pick order - the order the Night Agent starts them -
	// so the column reads top-down the way the night runs. From everything
	// waiting, not just what's shown: the AI's hides don't apply to your picks.
	const byKey = new Map(waiting.map((item) => [item.key, item]));
	const {
		item: previewed,
		toggle: togglePreview,
		close: closePreview,
	} = useRowPreview();
	// Started, done or dropped, here or in the panel: nothing left to preview.
	const previewGone = !!previewed && !byKey.has(previewed.key);
	useEffect(() => {
		if (previewGone) closePreview();
	}, [previewGone, closePreview]);
	// Folding the panel closes its preview too.
	useEffect(() => closePreview, [closePreview]);
	const tonight = picked.flatMap((key) => byKey.get(key) ?? []);
	const now = Date.now();
	// Only a date the queue pins counts: a long-stale one is no deadline.
	const dated = new Set(pinned.map((item) => item.key));
	const dueOf = (item: AllItem) =>
		dated.has(item.key)
			? effectiveDue(item.key, reminders, item.dueDate)
			: null;
	const groupOf = (item: AllItem, queued = queue.includes(item.key)) =>
		nextGroupOf(item, {
			due: dueOf(item),
			queued,
			parked: item.key in parked,
			now,
		});
	const groups = NEXT_GROUPS.map((group) => ({
		...group,
		items: [...pinned, ...unpinned].filter(
			(item) => !picked.includes(item.key) && groupOf(item) === group.id,
		),
	}));
	const viewGroups = groups.filter(
		(group) => group.view === view && group.items.length > 0,
	);
	const countOf = (of: NextView) =>
		of === "tonight"
			? tonight.length
			: groups.reduce((n, g) => n + (g.view === of ? g.items.length : 0), 0);
	// Drag an undated card inside its group to put it where you want it. The order
	// sticks across reloads, and the Night Agent works through it too.
	const sensors = useSensors(
		useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
	);
	const restKeys = unpinned
		.filter((item) => !picked.includes(item.key))
		.map((item) => item.key);
	const onDragEnd = ({ active, over }: DragEndEvent) => {
		if (!over || active.id === over.id) return;
		const group = viewGroups.find((g) =>
			g.items.some((item) => item.key === active.id),
		);
		if (!group?.items.some((item) => item.key === over.id)) return;
		setManual(
			movedOrder(
				restKeys,
				manual,
				String(active.id),
				String(over.id),
				new Set(waiting.map((item) => item.key)),
			),
		);
	};
	// Open hands the link to the OS: a Slack permalink goes through Slack's
	// own hand-off into the desktop app, everything else to the browser.
	// Same Done as every feed, so a row done here is done there and back.
	const { markDone, set: setDone } = useDone();
	const doneWithUndo = (item: AllItem) =>
		guardTaskDone(item, () =>
			markDone({ ...item, title: cleanTitle(item.title) }),
		);
	// Drop by hand, same as every row's: the sweep's verdict isn't needed.
	const dropByHand = useDropByHand();
	const mergeWithUndo = (target: AllItem, item: AllItem) => {
		const undo = mergeTicked([target, item]);
		if (undo)
			toast.success("Merged 2 tasks into one", {
				action: { label: "Undo", onClick: undo },
			});
	};
	const dropWithUndo = (item: AllItem) =>
		void dropByHand({ ...item, title: cleanTitle(item.title) });
	// Ticked cards, for acting on many at once: Start, Done or Drop the lot.
	// Only cards still in the column count - one started or done elsewhere
	// drops out of the next action. Shift-click ticks every card between.
	const [ticked, setTicked] = useState<Set<string>>(() => new Set());
	const [tickAnchor, setTickAnchor] = useState<string | null>(null);
	const shown =
		view === "tonight" ? tonight : viewGroups.flatMap((g) => g.items);
	const shownKeys = shown.map((item) => item.key);
	const picks = visibleSelection(ticked, shownKeys);
	const pickedItems = shown.filter((item) => ticked.has(item.key));
	const tick = (key: string, shift: boolean) => {
		setTicked(nextSelection(ticked, shownKeys, key, shift, tickAnchor));
		setTickAnchor(key);
	};
	const clearTicks = () => setTicked(new Set());
	// Unticked to-dos in a session on any ticked card ask first, once for all.
	const doneTicked = () => {
		const went = pickedItems;
		guardTasksDone(went, () => finishTicked(went));
	};
	const finishTicked = (went: AllItem[]) => {
		for (const item of went) setDone(item, true);
		toast.success(
			`Done - ${went.length} ${went.length === 1 ? "task" : "tasks"}`,
			{
				action: {
					label: "Undo",
					onClick: () => {
						for (const item of went) setDone(item, false);
					},
				},
			},
		);
		clearTicks();
	};
	const dropMany = useDropMany();
	const dropTicked = () => {
		void dropMany(
			pickedItems.map((item) => ({ ...item, title: cleanTitle(item.title) })),
		);
		clearTicks();
	};
	const startTicked = () => {
		void startMany(pickedItems).then((went) => went && clearTicks());
	};
	const swept = useReview((review) => review.swept);
	// Every verdict, not just DROPs: the hover says what the sweep found either way.
	const sweptFor = useMemo(() => {
		const byKey = new Map(swept.map((row) => [row.key, row]));
		const byUrl = new Map(
			swept.flatMap((row) => (row.url ? [[row.url, row] as const] : [])),
		);
		return (item: AllItem) =>
			byKey.get(item.key) ?? (item.url ? byUrl.get(item.url) : undefined);
	}, [swept]);
	const dropFor = (item: AllItem) => {
		const row = sweptFor(item);
		return row?.verdict === "DROP" ? row : undefined;
	};
	const suggested = shown.filter(dropFor);
	/** Off today: back where it was before you lined it up, else due tomorrow. */
	const putOff = (item: AllItem) => {
		const meta = useTaskMeta.getState();
		const place = meta.queue.indexOf(item.key);
		const before = reminders[item.key];
		meta.dequeue(item.key);
		const back = groupOf(item, false);
		const tomorrow = back === "now" || back === "today";
		const store = useReminders.getState();
		if (tomorrow)
			store.setDue(item.key, dayAfter(Date.now(), 1), cleanTitle(item.title));
		toast.success(tomorrow ? "Moved to tomorrow" : "Moved to Later", {
			action: {
				label: "Undo",
				onClick: () => {
					if (place >= 0) meta.enqueueAt(item.key, place + 1);
					if (!tomorrow) return;
					if (before) store.setReminder(item.key, before);
					else store.clear(item.key);
				},
			},
		});
	};
	return (
		// Part of the window's frame, like the rail it sits against: a flat panel
		// with one edge, not a card like the board's columns.
		<aside
			aria-label="Next in line"
			className="absolute inset-y-0 left-0 flex w-(--next-w) flex-col overflow-hidden border-r border-border bg-card/40 grey:bg-background"
		>
			<div className="flex items-center gap-2 px-3 pb-2.5 pt-3">
				<h2 className="truncate text-[15px] font-semibold">Next in line</h2>
				<span className="ml-auto flex items-center gap-2">
					<SortMenu
						ranked={!!ranking?.keys.length}
						applied={applied}
						manual={manual.length > 0}
						ranking={!!startedAt}
						hidden={aiHiddenCount}
						showHidden={showHidden}
						onToggleHidden={() => setShowHidden(!showHidden)}
						onReset={() => setManual([])}
						// Everything waiting, hidden rows too: what's hidden is the model's
						// call as much as the order is.
						onApply={() => void applyAiRanking(rankInput(waiting))}
						onUndo={() => setApplied(false)}
						onSettings={() => navigate({ to: "/settings/backlog" })}
						hasPrompt={!!prompt}
					/>
					<button
						type="button"
						onClick={onFold}
						aria-label="Fold Next in line"
						title="Fold Next in line"
						className="rounded p-0.5 text-muted-foreground hover:text-foreground"
					>
						<LuPanelLeftClose className="size-3.5" aria-hidden />
					</button>
				</span>
			</div>
			<RankStatus startedAt={startedAt} error={error} count={waiting.length} />
			<div className="mx-2 mb-2 flex shrink-0 rounded-lg bg-background/70 grey:bg-tertiary p-0.5">
				{(["today", "tonight", "later"] as const).map((id) => (
					<button
						key={id}
						type="button"
						aria-pressed={view === id}
						onClick={() => {
							setView(id);
							clearTicks();
						}}
						className={cn(
							"min-w-0 flex-1 truncate rounded-md px-1 py-1 text-[12px] font-medium capitalize",
							view === id
								? "bg-secondary text-foreground"
								: "text-muted-foreground hover:text-foreground",
						)}
					>
						{id}{" "}
						{countOf(id) > 0 && (
							<span className="font-normal text-muted-foreground">
								{countOf(id)}
							</span>
						)}
					</button>
				))}
			</div>
			<div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-2 pb-2.5">
				{view === "tonight" && (
					<div className="flex flex-col gap-1.5 px-1 text-[12px] text-muted-foreground">
						{tonight.length === 0 ? (
							<p>
								Nothing yet. Click the moon on a task, and Odin works on it
								while you sleep.
							</p>
						) : (
							<p>
								Odin starts these at {nightStart}, in this order, then{" "}
								<button
									type="button"
									onClick={() =>
										setOffHours({
											afterPicks: afterPicks === "stop" ? "ranked" : "stop",
										})
									}
									title="What the Night Agent does after these. Click to switch."
									className="text-soft-foreground underline decoration-muted-foreground underline-offset-2 hover:text-foreground"
								>
									{afterPicks === "stop" ? "stops" : "goes on with the rest"}
								</button>
								.
							</p>
						)}
						{tonight.length > 0 && !nightAgentOn && (
							<button
								type="button"
								onClick={() =>
									nightIntro.gate(() => setOffHours({ enabled: true }))
								}
								title="Picks only start while the Night Agent is on"
								className="rounded-md border border-attention/40 bg-attention/10 px-2 py-1 text-left text-attention hover:bg-attention/20"
							>
								Night Agent is off, these won't start. Turn on
							</button>
						)}
					</div>
				)}
				{view !== "tonight" && shown.length === 0 && (
					<div className="px-2 py-6 text-center text-xs text-muted-foreground">
						{waiting.length === 0
							? "Nothing waiting to start"
							: view === "today"
								? "Nothing left for today"
								: "Nothing for later"}
					</div>
				)}
				{suggested.length > 0 && picks.length === 0 && (
					<p className="px-1 text-[12px] text-muted-foreground">
						Odin thinks you can drop {suggested.length} of these.{" "}
						<button
							type="button"
							onClick={() =>
								setTicked(new Set(suggested.map((item) => item.key)))
							}
							className="text-soft-foreground underline decoration-muted-foreground underline-offset-2 hover:text-foreground"
						>
							Select {suggested.length === 1 ? "it" : "them"}
						</button>
					</p>
				)}
				{view === "tonight" && tonight.length > 0 && (
					<div className={ROWS}>{tonight.map((item) => card(item))}</div>
				)}
				<DndContext
					sensors={sensors}
					collisionDetection={closestCenter}
					onDragEnd={onDragEnd}
				>
					{viewGroups.map((group) => {
						const isFolded = folded.includes(group.id);
						return (
							<section key={group.id} aria-label={group.label}>
								<button
									type="button"
									aria-expanded={!isFolded}
									onClick={() =>
										setFolded(
											isFolded
												? folded.filter((id) => id !== group.id)
												: [...folded, group.id],
										)
									}
									className="flex w-full items-baseline gap-1.5 px-1 pb-1.5 text-left text-[12px] text-muted-foreground hover:text-foreground"
								>
									<span className="shrink-0 font-semibold text-foreground">
										{group.label}
									</span>
									<span className="shrink-0">{group.items.length}</span>
									<span className="min-w-0 flex-1 truncate text-right text-[11px]">
										{group.hint}
									</span>
									<LuChevronDown
										className={cn(
											"size-3 shrink-0 self-center transition-transform",
											isFolded && "-rotate-90",
										)}
										aria-hidden
									/>
								</button>
								{!isFolded && (
									<div className={ROWS}>
										<SortableContext
											items={group.items.map((item) => item.key)}
											strategy={verticalListSortingStrategy}
										>
											{group.items.map((item) =>
												dated.has(item.key) ? (
													card(item)
												) : (
													<SortableCard key={item.key} id={item.key}>
														{(drag) => card(item, drag)}
													</SortableCard>
												),
											)}
										</SortableContext>
									</div>
								)}
							</section>
						);
					})}
				</DndContext>
			</div>
			{picks.length > 0 && (
				<div className="m-2 flex shrink-0 flex-wrap items-center gap-1.5 rounded-md border border-primary/40 bg-secondary px-2 py-1.5 text-[12px]">
					<span className="font-semibold text-foreground">
						{picks.length} selected
					</span>
					{picks.length < shownKeys.length && (
						<button
							type="button"
							onClick={() => setTicked(new Set(shownKeys))}
							className="text-muted-foreground hover:text-foreground"
						>
							all {shownKeys.length}
						</button>
					)}
					<span className="flex-1" />
					<button
						type="button"
						onClick={doneTicked}
						title="Mark them all done - off Next in line"
						className="whitespace-nowrap rounded-md px-1.5 py-0.5 text-muted-foreground hover:bg-success/15 hover:text-success"
					>
						✓ Done
					</button>
					<button
						type="button"
						onClick={dropTicked}
						title={DROP_LABEL}
						className="whitespace-nowrap rounded-md px-1.5 py-0.5 text-muted-foreground hover:bg-danger/15 hover:text-danger"
					>
						Drop
					</button>
					<button
						type="button"
						disabled={isLaunching}
						onClick={startTicked}
						title="Start a session on each selected task - pick here or remote once for all"
						className={`rounded-md px-2 py-0.5 font-semibold disabled:opacity-60 ${BUTTON.primary}`}
					>
						▶ Start {picks.length}
					</button>
					<button
						type="button"
						onClick={clearTicks}
						className="text-muted-foreground hover:text-foreground"
					>
						Clear
					</button>
				</div>
			)}
			{nightIntro.dialog}
		</aside>
	);

	function card(item: AllItem, drag?: CardDrag) {
		const duplicate = duplicateFor(item);
		const pickIndex = picked.indexOf(item.key);
		const pickFull = pickIndex < 0 && picked.length >= MAX_NIGHT_PICKS;
		const isTicked = ticked.has(item.key);
		const previewing = previewed?.key === item.key;
		const due = effectiveDue(item.key, reminders, item.dueDate);
		const tone = due && dueTone(due, now);
		const { id, title } = splitTitle(item);
		const wait = parked[item.key];
		const drop = dropFor(item);
		// A repeat of work a session already ran is not two tasks to merge.
		const mergeInto =
			!drop && (!duplicate || duplicate.added)
				? mergeTargetOf.get(item.key)
				: undefined;
		const line = wait
			? wait.on
				? `Waiting on ${wait.on}`
				: "Waiting"
			: drop
				? `Drop? ${drop.evidence}`
				: mergeInto
					? `Merge? Same as: ${cleanTitle(mergeInto.title)}`
					: duplicate
						? `Same as: ${cleanTitle(duplicate.title)}`
						: [id ?? item.context, item.person].filter(Boolean).join(" · ") ||
							plainText(item.body ?? "") ||
							"Your own task";
		const Icon = ICON[item.to];
		const launching = launchingKey === item.launch.key;
		const inToday = view === "today";
		return (
			<div
				key={item.key}
				ref={drag?.setNodeRef}
				style={drag?.style}
				{...drag?.attributes}
				{...drag?.listeners}
				className={cn(
					"group relative flex gap-2 bg-card bg-none px-2.5 py-2 hover:bg-secondary",
					drag && "cursor-grab active:cursor-grabbing",
					drag?.dragging && "z-10 shadow-lg",
					isTicked && "bg-[color-mix(in_oklab,var(--primary)_12%,var(--card))]",
					previewing && "shadow-[inset_3px_0_0_var(--primary)]",
				)}
				title={
					duplicate
						? `Suspected duplicate of: ${cleanTitle(duplicate.title)} · ${LEDGER_FEED[duplicate.source]} · ${duplicate.added ? "added" : "started"} ${new Date(duplicate.startedAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}. The Night Agent skips it.`
						: isAiHidden(item)
							? "Hidden by your Next in line instructions"
							: undefined
				}
			>
				{/* The checkbox shows under the picture, level with the actions, so who
				    the task is from stays in view. A click on either ticks the card. */}
				<label className="relative z-[1] mt-0.5 w-6 shrink-0 cursor-pointer">
					<RowFace item={item} />
					<input
						type="checkbox"
						aria-label={`Select ${cleanTitle(item.title)}`}
						title="Select - then Start, Done or Drop them all at once. Shift-click selects a range"
						checked={isTicked}
						onChange={() => {}}
						onClick={(event) => tick(item.key, event.shiftKey)}
						className={cn(
							"absolute bottom-0 left-1 size-4 cursor-pointer opacity-0 accent-primary group-has-[:focus-visible]:opacity-100 group-hover:opacity-100",
							picks.length > 0 && "opacity-100",
						)}
					/>
				</label>
				<HoverCard openDelay={400} closeDelay={80}>
					<HoverCardTrigger asChild>
						<div
							className={cn(
								"min-w-0 flex-1",
								(isAiHidden(item) || duplicate || drop) && "opacity-60",
							)}
						>
							{/* dir=auto keeps a Hebrew line's characters in order; text-left
							    keeps every card's text on the same edge. */}
							<button
								type="button"
								aria-pressed={previewing}
								onClick={() => togglePreview(item)}
								// Its click area is the whole card.
								className="block w-full cursor-pointer bg-none text-left after:absolute after:inset-0"
							>
								<span
									dir="auto"
									className="line-clamp-2 break-words text-left text-[13px] font-medium leading-[1.4] text-foreground"
								>
									{emojify(cleanTitle(title))}
								</span>
							</button>
							<div
								className={cn(
									"mt-0.5 flex h-6 items-center gap-1.5 text-[12px] text-muted-foreground group-has-[:focus-visible]:invisible group-hover:invisible",
									launching && "invisible",
								)}
							>
								{Icon && item.source !== "Tasks" && (
									<Icon className="size-3 shrink-0" aria-hidden />
								)}
								<span
									className={cn(
										"min-w-0 flex-1 truncate",
										mergeInto && "text-attention",
									)}
								>
									{line}
								</span>
								{due && (
									<span
										className={cn(
											"shrink-0",
											tone === "overdue" && "text-danger",
											tone === "today" && "text-attention",
										)}
									>
										{tone === "overdue" && "Late, "}
										{dueLabel(due, now)}
									</span>
								)}
							</div>
						</div>
					</HoverCardTrigger>
					{!previewing && (
						<HoverCardContent
							side="left"
							align="start"
							className="w-[440px] border-border bg-popover p-3"
						>
							<TaskHover
								item={item}
								swept={sweptFor(item)}
								rank={applied ? order.get(item.key) : undefined}
								due={due}
							/>
						</HoverCardContent>
					)}
				</HoverCard>
				{/* In the grey line's place, so showing them never moves a card.
				    A narrow column wraps them up over the title. */}
				<div
					className={cn(
						"absolute right-2.5 bottom-2 left-[42px] flex min-h-6 flex-wrap items-center bg-inherit justify-end gap-0.5 opacity-0 group-has-[:focus-visible]:opacity-100 group-hover:opacity-100",
						"pointer-events-none group-has-[:focus-visible]:pointer-events-auto group-hover:pointer-events-auto",
						launching && "opacity-100",
					)}
				>
					{drop ? (
						<>
							<button
								type="button"
								onClick={() => dropWithUndo(item)}
								title={DROP_LABEL}
								className={`mr-auto shrink-0 rounded-md px-2 py-0.5 text-[12px] font-semibold ${BUTTON.primary}`}
							>
								Drop
							</button>
							<button
								type="button"
								onClick={() =>
									useBacklogReview.getState().keep(activeId, drop.key)
								}
								title="Keep it - the sweep stops suggesting a drop, here and on Review"
								className="shrink-0 rounded-md px-1.5 py-0.5 text-[12px] font-medium text-soft-foreground hover:bg-accent hover:text-foreground"
							>
								Keep
							</button>
							<RowAction
								Icon={LuPlay}
								label="Start an agent session on this task"
								disabled={isLaunching}
								onClick={() => void start(item)}
							/>
						</>
					) : (
						<button
							type="button"
							disabled={isLaunching}
							onClick={() => void start(item)}
							title="Start an agent session on this task"
							className={`mr-auto shrink-0 rounded-md px-2 py-0.5 text-[12px] font-semibold disabled:opacity-60 ${BUTTON.primary}`}
						>
							{launching ? "starting…" : "▶ Start"}
						</button>
					)}
					{mergeInto && (
						<button
							type="button"
							onClick={() => mergeWithUndo(mergeInto, item)}
							title={`Merge with “${cleanTitle(mergeInto.title)}” into one task that keeps both links`}
							className="shrink-0 rounded-md px-1.5 py-0.5 text-[12px] font-medium text-soft-foreground hover:bg-accent hover:text-foreground"
						>
							Merge
						</button>
					)}
					<RowAction
						Icon={LuCheck}
						label="Mark done - take it off Next in line"
						onClick={() => doneWithUndo(item)}
					/>
					{view !== "tonight" && !drop && (
						<RowAction
							Icon={inToday ? LuArrowRightToLine : LuSun}
							label={
								inToday
									? "Not today - move it to Later"
									: "Do it today - line it up on Up next"
							}
							onClick={() =>
								inToday
									? putOff(item)
									: useTaskMeta.getState().enqueue(item.key)
							}
						/>
					)}
					<RowAction
						Icon={LuMoon}
						label={
							pickIndex >= 0
								? "Take off tonight's picks"
								: pickFull
									? `Tonight's picks are full (${MAX_NIGHT_PICKS})`
									: "Pick for tonight - the Night Agent starts picks first"
						}
						disabled={pickFull}
						pressed={pickIndex >= 0}
						onClick={() =>
							pickIndex >= 0
								? toggleNightPick(item.key)
								: nightIntro.gate(() => toggleNightPick(item.key))
						}
					/>
					{!drop && (
						<RowAction
							Icon={LuBan}
							label={DROP_LABEL}
							onClick={() => dropWithUndo(item)}
						/>
					)}
					{item.url && /^https?:\/\//.test(item.url) && (
						<RowAction
							Icon={LuExternalLink}
							label={
								item.source === "Slack"
									? "Open the thread in Slack"
									: "Open in your browser"
							}
							onClick={() => item.url && openUrl(item.url)}
						/>
					)}
				</div>
			</div>
		);
	}
}

/** One joined list: a line between the cards, not a box around each. */
const ROWS =
	"flex flex-col divide-y divide-border overflow-hidden rounded-[10px] border border-border";

/** An icon in a card's hover row. */
function RowAction({
	Icon,
	label,
	onClick,
	disabled,
	pressed,
}: {
	Icon: typeof LuMoon;
	label: string;
	onClick: () => void;
	disabled?: boolean;
	pressed?: boolean;
}) {
	return (
		<IconTip label={label}>
			<button
				type="button"
				onClick={onClick}
				disabled={disabled}
				aria-pressed={pressed}
				aria-label={label}
				// Empty, so the card's own title doesn't open under the tooltip.
				title=""
				className={cn(
					"shrink-0 rounded-md p-1 hover:bg-accent hover:text-foreground disabled:opacity-40",
					pressed ? "text-primary" : "text-muted-foreground",
				)}
			>
				<Icon className="size-3.5" aria-hidden />
			</button>
		</IconTip>
	);
}

/** Who the task is from, else where it came from. */
function RowFace({ item }: { item: AllItem }) {
	const person = useTaskPerson(item);
	const Icon = ICON[item.to];
	if (person)
		return (
			<span title={person.name}>
				<Face name={person.name} photo={person.photo} className="size-6" />
			</span>
		);
	return (
		<span className="flex size-6 items-center justify-center rounded-full bg-secondary text-muted-foreground">
			{Icon && <Icon className="size-3.5" aria-hidden />}
		</span>
	);
}

/**
 * What a card's hover says: the task in full (TaskDetails), plus what only
 * Next in line knows - the due date you set, where the AI ranked it, and what
 * the Review sweep found.
 */
function TaskHover({
	item,
	swept,
	rank,
	due,
}: {
	item: AllItem;
	swept: SweptRow | undefined;
	rank: number | undefined;
	due: string | null;
}) {
	const extraRows: [string, string][] = [];
	if (due) extraRows.push(["Due", due]);
	if (rank !== undefined) extraRows.push(["AI rank", `#${rank + 1}`]);
	return (
		<TaskDetails item={item} extraRows={extraRows}>
			{swept && (
				<div
					className={cn(
						"rounded-md px-2 py-1.5 text-[12px]",
						swept.verdict === "DROP"
							? "bg-danger/15 text-danger"
							: "bg-secondary text-soft-foreground",
					)}
				>
					<span className="font-semibold">Review sweep: {swept.verdict}</span>
					{swept.evidence && ` - ${swept.evidence}`}
				</div>
			)}
		</TaskDetails>
	);
}

/** The AI at work on the order, or why it failed. Nothing otherwise. */
function RankStatus({
	startedAt,
	error,
	count,
}: {
	startedAt: number | null;
	error: string | null;
	count: number;
}) {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		if (!startedAt) return;
		const tick = setInterval(() => setNow(Date.now()), 1000);
		return () => clearInterval(tick);
	}, [startedAt]);

	if (startedAt)
		return (
			<div className="mx-2 mb-2 flex items-start gap-2 rounded-lg border border-primary/20 bg-primary/8 px-2.5 py-2 text-[12px] text-primary">
				<LuLoaderCircle
					className="mt-px size-3.5 shrink-0 animate-spin text-primary"
					aria-hidden
				/>
				<span>
					AI is ranking {count} tasks…{" "}
					{Math.max(0, Math.round((now - startedAt) / 1000))}s
					<span className="block text-muted-foreground">
						Usually about 20 seconds. Applies when it's done.
					</span>
				</span>
			</div>
		);
	if (!error) return null;
	return (
		<div
			className="mx-3 mb-2 cursor-text select-text truncate text-[11px] text-danger"
			title={error}
		>
			AI ranking failed: {error}
		</div>
	);
}

/** One button for the order and what's hidden: where it came from, and how to change it. */
function SortMenu({
	ranked,
	applied,
	manual,
	ranking,
	hidden,
	showHidden,
	onToggleHidden,
	onReset,
	onApply,
	onUndo,
	onSettings,
	hasPrompt,
}: {
	ranked: boolean;
	applied: boolean;
	/** Your dragged order is on. */
	manual: boolean;
	/** The AI is at it now. */
	ranking: boolean;
	hidden: number;
	showHidden: boolean;
	onToggleHidden: () => void;
	onReset: () => void;
	onApply: () => void;
	onUndo: () => void;
	onSettings: () => void;
	hasPrompt: boolean;
}) {
	const byAi = applied && ranked;
	const order = manual ? "Your order" : byAi ? "Sorted by AI" : "Newest first";
	return (
		<DropdownMenu>
			<DropdownMenuTrigger
				aria-label="Sort and filter"
				title={`Sort and filter - ${order}`}
				className="-my-1 rounded-md p-1 text-muted-foreground hover:bg-accent hover:text-foreground data-[state=open]:bg-accent"
			>
				<LuListFilter className="size-3.5" aria-hidden />
			</DropdownMenuTrigger>
			<DropdownMenuContent align="end">
				<DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
					{order}
				</DropdownMenuLabel>
				<DropdownMenuItem disabled={ranking} onSelect={onApply}>
					{byAi && !manual ? "Sort with AI again" : "Sort with AI"}
				</DropdownMenuItem>
				{manual ? (
					<DropdownMenuItem onSelect={onReset}>
						{byAi ? "Back to the AI's order" : "Back to newest first"}
					</DropdownMenuItem>
				) : (
					byAi && (
						<DropdownMenuItem onSelect={onUndo}>
							Back to newest first
						</DropdownMenuItem>
					)
				)}
				{(hidden > 0 || showHidden) && (
					<DropdownMenuItem onSelect={onToggleHidden}>
						{showHidden ? "Hide" : "Show"} hidden ({hidden})
					</DropdownMenuItem>
				)}
				<DropdownMenuSeparator />
				<DropdownMenuItem onSelect={onSettings}>
					{hasPrompt ? "Change how AI sorts…" : "Tell AI how to sort…"}
				</DropdownMenuItem>
			</DropdownMenuContent>
		</DropdownMenu>
	);
}

type CardDrag = {
	setNodeRef: (node: HTMLElement | null) => void;
	style: React.CSSProperties;
	attributes: ReturnType<typeof useSortable>["attributes"];
	listeners: ReturnType<typeof useSortable>["listeners"];
	dragging: boolean;
};

/** A card you can drag to reorder its group. */
function SortableCard({
	id,
	children,
}: {
	id: string;
	children: (drag: CardDrag) => React.ReactNode;
}) {
	const {
		attributes,
		listeners,
		setNodeRef,
		transform,
		transition,
		isDragging,
	} = useSortable({ id });
	return children({
		setNodeRef,
		style: { transform: CSS.Transform.toString(transform), transition },
		attributes,
		listeners,
		dragging: isDragging,
	});
}
