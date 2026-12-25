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
	verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { cn } from "@odin/ui/utils";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import {
	type ReactNode,
	useCallback,
	useEffect,
	useMemo,
	useState,
} from "react";
import { LuChevronDown, LuChevronRight } from "react-icons/lu";
import { useHotkey } from "renderer/hotkeys";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { emojify } from "renderer/lib/emoji";
import { openUrl } from "renderer/stores/in-app-browser";
import {
	FEED_ROW,
	FeedDivider,
	FeedHeader,
	FeedSearch,
	FeedSelect,
	ROW_LINK_BUTTON,
	ROW_START_BUTTON,
	SECTION_HINT,
	SECTION_LABEL,
	SyncButton,
} from "../components/FeedChrome";
import { effectiveDue, isDue, useReminders } from "../components/Reminders";
import { useBacklogReview } from "../hooks/useBacklogReview";
import { useDone } from "../hooks/useDone";
import { useOdinFeeds } from "../hooks/useOdinFeeds";
import { PRIORITY_LABELS, useOdinTasks } from "../hooks/useOdinTasks";
import { usePendingFocus } from "../hooks/usePendingFocus";
import {
	type AllItem,
	type Band,
	bandOf,
	matchesStatus,
	NO_STATUS,
	type Urgency,
} from "./all-items";
import { useBulkTicks } from "./BulkBar";
import { ComposeTask } from "./ComposeTask";
import { ruleLabel, useDropRules } from "./drop-rules";
import { droppedWhy, putAwayWhy } from "./graveyard";
import { HANDS_OFF_AT_ONCE, mostUrgent, useJudgeHandsOff } from "./hands-off";
import { useMetaOptions } from "./MetaOptionSelect";
import { revealRow, rowPlace } from "./reveal-row";
import { TaskBoard, TaskViewSwitch } from "./TaskBoard";
import { TaskSidePanel } from "./TaskSidePanel";
import {
	HandsOffLine,
	type SortableBits,
	SortableRow,
	TABLE_LIST,
	TaskRow,
	TaskTableHeader,
	useTaskRows,
} from "./TaskTable";
import { groupTasks, type TaskSection, useTaskView } from "./task-board";
import { type TaskStatus, type TaskType, useTaskMeta } from "./task-meta";
import { useTitleOverrides } from "./title-overrides";
import { useAllItems, useSearchableItems } from "./use-all-items";
import { HAND_OVER_TIP } from "./use-start-item";

/** `open`: a row key whose details to open - how Search all lands on a row. */
type AllSearch = { open?: string };

export const Route = createFileRoute("/_authenticated/_odin/all/")({
	component: AllFeedPage,
	validateSearch: (search: Record<string, unknown>): AllSearch => ({
		open: typeof search.open === "string" ? search.open : undefined,
	}),
});

/**
 * All - every source in one list, in the order to take it. The per-source
 * tabs are for working a queue; this is for the question they can't answer
 * between them, which is "what do I do now".
 *
 * Rows sit in three bands - Now, Today, Later (all-items.ts: bandOf) - and
 * each says why it is where it is: "asked you 2h ago", "review requested
 * 1d ago". That reason stands in for the High every Slack ask and @-mention
 * used to be painted, which made High mean nothing. Up next, your own order,
 * sits above the bands.
 *
 * Only tasks are listed. A task with a session running says Working on its
 * own row, with Open on board beside it; every session you start by hand has
 * a task (the board's New Task adds one), so nothing running is left out.
 *
 * Rows are filtered from one menu - source, priority, place, status, due,
 * done - and what's applied shows as chips under the header, so the list
 * never narrows without saying so. Rows start a session here too: each
 * feed's prompt builder is shared (feed-prompts.ts, thread-prompt.ts,
 * notion/rows.ts), and the launch payload is built in all-items.ts.
 */

/** The source filter, in the order the tab strip lists them. */
const SOURCES = [
	"Tasks",
	"Slack",
	"Jira",
	"GitHub",
	"Notion",
	"Email",
	"ClickUp",
	"Calendar",
	"Airtable",
	"Determ",
	"Drive",
] as const;

/** The urgency filter's options - "none" is the rows their source never rated. */
const URGENCIES: { id: Exclude<Urgency, null> | "none"; label: string }[] = [
	{ id: "high", label: "High" },
	{ id: "medium", label: "Medium" },
	{ id: "low", label: "Low" },
	{ id: "none", label: "Unrated" },
];

/** The status filter's first choice: Waiting on you, which every row starts as. Odin's own statuses follow. */
const WAITING_FILTER = { id: "waiting", label: "Waiting on you" };

/** The bands, top to bottom, and what each one says it holds. */
const BANDS: { id: Band; label: string; hint: string }[] = [
	{ id: "now", label: "Now", hint: "due, or asked in the last 4h" },
	{ id: "today", label: "Today", hint: "reviews and asks waiting on you" },
	{ id: "later", label: "Later", hint: "" },
];

/** Kept, unlike the other cuts: hiding Backlog is a standing choice, not a
 * look around. "only:<status>" or "hide:<status>"; "" is every status. */
const STATUS_FILTER_KEY = "odin.all.statusFilter";

function readStatusFilter(): string {
	try {
		const saved = localStorage.getItem(STATUS_FILTER_KEY) ?? "";
		// Read later rows live under Docs now: a saved "reading" cut would show nothing.
		return saved.endsWith(":reading") ? "" : saved;
	} catch {
		return "";
	}
}

function AllFeedPage() {
	const { reactions, syncAll, syncingFeeds } = useOdinFeeds();
	const navigate = useNavigate();
	const taskStatuses = useMetaOptions("status");
	const statusFilters = [WAITING_FILTER, ...taskStatuses];
	// The ways to cut the list. Local state: All is the "what now" view, and it
	// should open saying everything, every time.
	const [source, setSource] = useState<AllItem["source"] | "">("");
	const [urgency, setUrgency] = useState("");
	const [context, setContext] = useState("");
	const [statusFilter, setStatusFilterState] = useState(readStatusFilter);
	const setStatusFilter = (value: string) => {
		setStatusFilterState(value);
		try {
			localStorage.setItem(STATUS_FILTER_KEY, value);
		} catch {}
	};
	const [dueOnly, setDueOnly] = useState(false);
	// Free text, matched against everything a row shows - title, who, where,
	// status - so "terraform" or a colleague's name finds it without a picker.
	const [search, setSearch] = useState("");
	// Order inside a band. "updated" is the feeds' own order (allItems);
	// "created" is when each row landed on your list - for Slack, the :eyes:.
	const [sortBy, setSortBy] = useState<"updated" | "created">("updated");
	const needle = search.trim().toLowerCase();
	const reminders = useReminders((s) => s.reminders);
	const rows = useTaskRows(() => void reactions.refetch());
	const myNotes = useTaskMeta((s) => s.notes);
	const { livePaneFor } = rows;
	const goToPane = (paneId: string) => {
		usePendingFocus.getState().focus(paneId);
		navigate({ to: "/board" });
	};

	// Done rows - from any feed, Next in line, or a Review drop - aren't
	// waiting on you. They're one click away under Done, with Undo.
	// Reading material is the same put-away, for rows with nothing left to do
	// but worth keeping: off every queue and the Night Agent, listed in Later.
	const { undo, recent, reading } = useDone();
	const [shelf, setShelf] = useState(false);
	// Work closed in Jira, GitHub or ClickUp itself never reached a feed, so
	// the Done list asks those sources too - only while it's on.
	const { data: workConfig } = electronTrpc.work.getConfig.useQuery();
	const hasClosedSource =
		workConfig?.hasJira === true ||
		workConfig?.hasGithub === true ||
		workConfig?.hasClickup === true;
	const closedQuery = electronTrpc.work.recentlyClosed.useQuery(undefined, {
		enabled: shelf && hasClosedSource,
		staleTime: 120_000,
	});
	// One already put away in Odin is listed there, with its Undo.
	const closedUpstream = useMemo(() => {
		const putAway = new Set(recent.map((row) => row.url));
		return (closedQuery.data?.rows ?? []).filter(
			(row) => !putAway.has(row.url),
		);
	}, [closedQuery.data, recent]);
	// Undo on the last row hides its chip too: back to the queue, not a blank.
	const showDone = shelf && (recent.length > 0 || hasClosedSource);
	// The shelf is the graveyard: a row dropped by Review's sweep or a drop
	// rule is Done in the store like any other, so it has to say so itself.
	const profiles = useBacklogReview((s) => s.profiles);
	const droppedBy = useMemo(() => droppedWhy(profiles), [profiles]);
	const droppedCount = useMemo(
		() => recent.filter((row) => putAwayWhy(row, droppedBy)).length,
		[recent, droppedBy],
	);
	const readingKeys = useMemo(
		() => new Set(reading.map((row) => row.key)),
		[reading],
	);
	const {
		statuses,
		types,
		queue,
		setStatus: setRowStatus,
		setType: setRowType,
		move,
		waiting: parkedBy,
	} = useTaskMeta();
	// A task a session is working on is In progress, whatever it said before
	// it started, unless you set a later status by hand (In review, On hold).
	const statusOf = useCallback(
		(item: AllItem): string => {
			if (readingKeys.has(item.key)) return "reading";
			const own = statuses[item.key];
			const early = !own || own === "backlog" || own === "prioritised";
			return early && livePaneFor(item) ? "in-progress" : (own ?? "waiting");
		},
		[readingKeys, statuses, livePaneFor],
	);
	const tasks = useOdinTasks((s) => s.tasks);
	const { setPriority } = useOdinTasks.getState();
	// Slack, Jira and the rest: your level over the source's, kept in Odin.
	const setRowPriority = useTitleOverrides((s) => s.setPriority);
	const sensors = useSensors(
		useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
	);
	// The row whose details sit in the side panel. A title click opens it here
	// rather than jumping to the row's own feed tab, which dropped you out of
	// this list and left you hunting for the row again.
	const [openKey, setOpenKey] = useState<string | null>(null);
	// A row to scroll to and flash once it's on screen: Search all's pick, and
	// the panel's "Show it" after the filters that hid the row are cleared.
	const [reveal, setReveal] = useState<string | null>(null);
	// Taken off the URL once read, so picking the same row again reopens it.
	const { open } = Route.useSearch();
	useEffect(() => {
		if (!open) return;
		setOpenKey(open);
		setReveal(open);
		void navigate({ to: "/all", search: {}, replace: true });
	}, [open, navigate]);
	const allRows = useAllItems();
	const everyRow = useSearchableItems();

	const sourceCounts = useMemo(() => {
		const counts = new Map<AllItem["source"], number>();
		for (const item of allRows)
			counts.set(item.source, (counts.get(item.source) ?? 0) + 1);
		return counts;
	}, [allRows]);

	const bySource = useMemo(
		() => (source ? allRows.filter((item) => item.source === source) : allRows),
		[allRows, source],
	);

	// Both pickers count what picking them would leave, against the filters
	// above them - urgency within the chosen source, place within both.
	const urgencyCounts = useMemo(() => {
		const counts = new Map<string, number>();
		for (const item of bySource) {
			const id = item.urgency ?? "none";
			counts.set(id, (counts.get(id) ?? 0) + 1);
		}
		return counts;
	}, [bySource]);

	const byUrgency = useMemo(
		() =>
			urgency
				? bySource.filter((item) => (item.urgency ?? "none") === urgency)
				: bySource,
		[bySource, urgency],
	);

	/** Channels, repos, projects - whatever the remaining rows call home. */
	const places = useMemo(() => {
		const counts = new Map<string, number>();
		for (const item of byUrgency)
			if (item.context)
				counts.set(item.context, (counts.get(item.context) ?? 0) + 1);
		return [...counts.entries()].sort(
			(a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
		);
	}, [byUrgency]);

	const byContext = useMemo(
		() =>
			context
				? byUrgency.filter((item) => item.context === context)
				: byUrgency,
		[byUrgency, context],
	);

	/** Every status the remaining rows carry, Jira's and Notion's own words. */
	const upstreamStatuses = useMemo(() => {
		const counts = new Map<string, number>();
		for (const item of byContext) {
			const status = item.status ?? NO_STATUS;
			counts.set(status, (counts.get(status) ?? 0) + 1);
		}
		return [...counts.entries()].sort(
			(a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
		);
	}, [byContext]);

	// One picker for both: "odin:<id>" is Odin's own status, "only:"/"hide:"
	// the source's.
	const byStatus = useMemo(
		() =>
			byContext.filter((item) =>
				statusFilter.startsWith("odin:")
					? statusOf(item) === statusFilter.slice(5)
					: matchesStatus(item, statusFilter),
			),
		[byContext, statusFilter, statusOf],
	);

	// Counted over everything on screen rather than the current cut: a ticket
	// that went overdue under a filter you aren't looking through still has to
	// be findable from here.
	const dueRows = useMemo(
		() =>
			allRows.filter((item) =>
				isDue(effectiveDue(item.key, reminders, item.dueDate), Date.now()),
			),
		[allRows, reminders],
	);
	const statusCounts = new Map<string, number>();
	for (const item of byContext)
		statusCounts.set(
			statusOf(item),
			(statusCounts.get(statusOf(item)) ?? 0) + 1,
		);
	// Up next sits above the bands in your order, so it isn't listed twice.
	const queued = useMemo(
		() =>
			queue.flatMap((key) => {
				const item = allRows.find((row) => row.key === key);
				return item ? [item] : [];
			}),
		[queue, allRows],
	);
	// Waiting on someone else: off Up next and out of the bands until its day,
	// soonest back first.
	const parked = useMemo(
		() =>
			allRows
				.filter((row) => parkedBy[row.key])
				.sort((a, b) =>
					(parkedBy[a.key]?.until ?? "").localeCompare(
						parkedBy[b.key]?.until ?? "",
					),
				),
		[allRows, parkedBy],
	);
	// A finished row leaves Up next too, so an Undo doesn't bring it back there.
	// List or Board, kept. The board lays out the same rows the list shows.
	const { view, groupBy, folded, setView, setGroupBy } = useTaskView();
	const onDragEnd = ({ active, over }: DragEndEvent) => {
		if (over) move(String(active.id), String(over.id));
	};
	const items = useMemo(() => {
		const listed = byStatus.filter(
			(item) => !queue.includes(item.key) && !parkedBy[item.key],
		);
		const due = dueOnly
			? listed.filter((item) =>
					isDue(effectiveDue(item.key, reminders, item.dueDate), Date.now()),
				)
			: listed;
		const sorted =
			sortBy === "created"
				? [...due].sort((a, b) => b.createdAt - a.createdAt)
				: due;
		if (!needle) return sorted;
		return sorted.filter((item) =>
			[
				item.title,
				item.person,
				item.context,
				item.status,
				item.source,
				item.mention?.text,
			]
				.join(" ")
				.toLowerCase()
				.includes(needle),
		);
	}, [byStatus, dueOnly, reminders, needle, sortBy, queue, parkedBy]);

	// The bands. One clock per render: a row's reason and its band must agree.
	const now = Date.now();
	// In progress sits on top, out of Up next, Waiting on others and the bands:
	// those are the backlog, what no session works on yet.
	const inProgress = useMemo(
		() =>
			[...queued, ...parked, ...items].filter(
				(item) => statusOf(item) === "in-progress",
			),
		[queued, parked, items, statusOf],
	);
	const inProgressKeys = useMemo(
		() => new Set(inProgress.map((item) => item.key)),
		[inProgress],
	);
	const backlogQueued = queued.filter((item) => !inProgressKeys.has(item.key));
	const backlogParked = parked.filter((item) => !inProgressKeys.has(item.key));
	// A click on a group's heading folds it to that line. Backlog's heading only
	// shows under In progress, so its fold only counts while that one is there.
	const isFolded = (id: TaskSection) => folded.includes(id);
	const backlogFolded = inProgress.length > 0 && isFolded("backlog");
	// What no session works on yet, read by Claude: can Odin finish it alone?
	const handsOff = useJudgeHandsOff(
		allRows.filter((item) => !readingKeys.has(item.key) && !livePaneFor(item)),
		myNotes,
	);
	const bandFor = (item: AllItem) =>
		bandOf(
			item,
			isDue(effectiveDue(item.key, reminders, item.dueDate), now),
			now,
			readingKeys.has(item.key),
		);
	const alone = mostUrgent(
		items.filter(
			(item) =>
				handsOff.notes[item.key]?.alone &&
				!inProgressKeys.has(item.key) &&
				!readingKeys.has(item.key),
		),
		bandFor,
	);
	// A few at a time, so a long group doesn't push Now off the screen. A row
	// that is open in the panel is never the hidden one.
	const [allAlone, setAllAlone] = useState(false);
	const aloneFirst = alone.slice(0, HANDS_OFF_AT_ONCE);
	const aloneShown =
		allAlone ||
		alone.slice(HANDS_OFF_AT_ONCE).some((item) => item.key === openKey)
			? alone
			: aloneFirst;
	const aloneHidden = new Set(
		alone.slice(aloneShown.length).map((item) => item.key),
	);
	const aloneKeys = alone.map((item) => item.key).join("\n");
	const bands = useMemo(() => {
		const out: Record<Band, AllItem[]> = { now: [], today: [], later: [] };
		const taken = new Set(aloneKeys.split("\n"));
		for (const item of items) {
			if (inProgressKeys.has(item.key) || taken.has(item.key)) continue;
			out[
				bandOf(
					item,
					isDue(effectiveDue(item.key, reminders, item.dueDate), now),
					now,
					readingKeys.has(item.key),
				)
			].push(item);
		}
		return out;
	}, [items, reminders, readingKeys, now, inProgressKeys, aloneKeys]);

	// Odin's own status, so a Read later row keeps the column its status says.
	const boardColumns = useMemo(
		() =>
			groupTasks([...queued, ...parked, ...items], groupBy, {
				types,
				statusOf,
			}),
		[queued, parked, items, groupBy, types, statusOf],
	);
	// A card dragged to another column takes that column's value.
	const moveCard = (item: AllItem, to: string) => {
		if (groupBy === "type") setRowType(item.key, (to as TaskType) || null);
		else if (groupBy === "status")
			setRowStatus(item.key, to === "waiting" ? null : (to as TaskStatus));
		else {
			const own = tasks.find((task) => `task:${task.id}` === item.key);
			const label = to ? to[0].toUpperCase() + to.slice(1) : "";
			if (!own) setRowPriority(item.key, label);
			else if (label)
				setPriority(
					own.id,
					PRIORITY_LABELS.indexOf(label as (typeof PRIORITY_LABELS)[number]),
				);
		}
	};
	const board = view === "board" && !showDone;

	// The rows as the list shows them, top to bottom, folded groups left out:
	// what the arrow keys step through while a task is open beside the list.
	const steps = showDone
		? []
		: [
				...(isFolded("in-progress") ? [] : inProgress),
				...(backlogFolded
					? []
					: [
							...(isFolded("up-next") ? [] : backlogQueued),
							...(isFolded("hands-off") ? [] : aloneShown),
							...(isFolded("parked") ? [] : backlogParked),
							...BANDS.flatMap(({ id }) => (isFolded(id) ? [] : bands[id])),
						]),
			].map((item) => item.key);
	const stepFrom = (key: string, by: 1 | -1) => {
		const at = steps.indexOf(key);
		return at === -1 ? undefined : steps[at + by];
	};
	const goTo = (key: string) => {
		setOpenKey(key);
		document
			.querySelector(`[data-task-row="${CSS.escape(key)}"]`)
			?.scrollIntoView({ block: "nearest" });
	};
	const stepKeys = {
		enabled: !!openKey && !board,
		enableOnFormTags: false,
		enableOnContentEditable: false,
		// An open menu or dialog has its own arrows.
		ignoreEventWhen: (event: KeyboardEvent) =>
			!!document.querySelector("[role=menu], [role=dialog]") ||
			event.defaultPrevented,
	};
	const step = (by: 1 | -1) => {
		const next = openKey && stepFrom(openKey, by);
		if (next) goTo(next);
	};
	useHotkey("TODAY_NEXT", () => step(1), stepKeys);
	useHotkey("TODAY_PREV", () => step(-1), stepKeys);

	// Ticked rows, for acting on many at once - the bar over the list and a
	// ticked row's right-click.
	const ticks = useBulkTicks(
		items.filter((item) => !aloneHidden.has(item.key)),
		rows,
		{ merge: true },
	);

	// From every row, not the filtered ones: narrowing the list shouldn't shut
	// the panel you're reading. Marking it done does. Search all can open a row
	// All leaves out (Done'd, started, your own PR), hence the wider fallback.
	const openItem =
		allRows.find((item) => item.key === openKey) ??
		everyRow.find((item) => item.key === openKey);
	// The open task's line in full: the list beside the panel cuts it short.
	const openNote =
		openItem && !livePaneFor(openItem)
			? handsOff.notes[openItem.key]
			: undefined;
	// Where the open row is, so the panel can say when it isn't beside it.
	const listedKeys = useMemo(
		() => new Set([...items, ...queued, ...parked].map((item) => item.key)),
		[items, queued, parked],
	);
	const allKeys = useMemo(
		() => new Set(allRows.map((item) => item.key)),
		[allRows],
	);
	const openPlace = openItem
		? rowPlace(openItem.key, {
				listed: showDone ? new Set() : listedKeys,
				all: allKeys,
				done: everyRow.find((item) => item.key === openKey)?.done ?? false,
			})
		: "listed";
	// After the row's data is in, so the list has drawn it if it's going to.
	useEffect(() => {
		if (!reveal) return;
		if (reveal !== openKey) {
			setReveal(null);
			return;
		}
		if (!openItem) return;
		revealRow(reveal);
		setReveal(null);
	}, [reveal, openKey, openItem]);

	const statusFilterLabel = statusFilter.startsWith("odin:")
		? statusFilters.find(({ id }) => id === statusFilter.slice(5))?.label
		: statusFilter.startsWith("hide:")
			? `Hide ${statusFilter.slice(5)}`
			: statusFilter.slice(5);
	/** What's applied, as the chips under the header say it. */
	const applied: { label: string; clear: () => void }[] = [
		...(source ? [{ label: source, clear: () => setSource("") }] : []),
		...(urgency
			? [
					{
						label: URGENCIES.find(({ id }) => id === urgency)?.label ?? urgency,
						clear: () => setUrgency(""),
					},
				]
			: []),
		...(context ? [{ label: context, clear: () => setContext("") }] : []),
		...(statusFilter
			? [
					{
						label: statusFilterLabel ?? statusFilter,
						clear: () => setStatusFilter(""),
					},
				]
			: []),
		...(dueOnly ? [{ label: "Due", clear: () => setDueOnly(false) }] : []),
		...(showDone ? [{ label: "Done", clear: () => setShelf(false) }] : []),
	];
	const isFiltered = applied.length > 0 || !!needle;
	const clearFilters = () => {
		setSource("");
		setUrgency("");
		setContext("");
		setStatusFilter("");
		setDueOnly(false);
		setShelf(false);
		setSearch("");
	};

	// Backlog, Read later and the rest are on the list but not waiting on you.
	const shown = items.length + queued.length + parked.length;
	// Tasks with a session running on them - tasks, not sessions. A task being
	// worked isn't also waiting on you.
	const working = allRows.filter(
		(item) => statusOf(item) === "in-progress",
	).length;
	const waiting = statusCounts.get("waiting") ?? 0;

	/** One row of the list. */
	const renderRow = (
		item: AllItem,
		drag?: SortableBits & { place: number },
	) => (
		<TaskRow
			key={item.key}
			item={item}
			rows={rows}
			now={now}
			created={sortBy === "created"}
			handsOff={handsOff.notes[item.key]}
			drag={drag}
			{...ticks.rowProps(item)}
			open={item.key === openKey}
			onOpen={() => setOpenKey(item.key === openKey ? null : item.key)}
		/>
	);

	return (
		<div className="flex h-full flex-col">
			<FeedHeader>
				<FeedDivider />
				<span className="shrink-0 text-[12px] text-muted-foreground">
					{shown !== allRows.length ? `${shown} of ${allRows.length} · ` : ""}
					{waiting} waiting on you
					{working > 0 && ` · ${working} in progress`}
					{(bands.now.length > 0 || bands.today.length > 0) &&
						` · ${bands.now.length} now · ${bands.today.length} today`}
				</span>
				<div className="ml-auto flex items-center gap-2.5">
					<FeedSearch value={search} onChange={setSearch} />
					<FilterMenu active={applied.length}>
						<Facet label="Source">
							<FeedSelect
								value={source}
								onChange={(value) => {
									setSource(value as AllItem["source"] | "");
									setContext("");
								}}
								title="Filter by source"
							>
								<option value="">Any source</option>
								{SOURCES.filter(
									// A source with nothing in it (Notion not connected, no
									// PRs) is an option that can only empty the list.
									(name) =>
										(sourceCounts.get(name) ?? 0) > 0 || source === name,
								).map((name) => (
									<option key={name} value={name}>
										{name} ({sourceCounts.get(name) ?? 0})
									</option>
								))}
							</FeedSelect>
						</Facet>
						<Facet label="Priority">
							<FeedSelect
								value={urgency}
								onChange={setUrgency}
								title="Filter by priority - every source's own words, in three levels"
							>
								<option value="">Any priority</option>
								{URGENCIES.map(({ id, label }) => (
									<option key={id} value={id}>
										{label} ({urgencyCounts.get(id) ?? 0})
									</option>
								))}
							</FeedSelect>
						</Facet>
						<Facet label="Place">
							<FeedSelect
								value={context}
								onChange={setContext}
								title="Filter by channel, repo or project"
							>
								<option value="">Everywhere</option>
								{places.map(([place, count]) => (
									<option key={place} value={place}>
										{place} ({count})
									</option>
								))}
							</FeedSelect>
						</Facet>
						<Facet label="Status">
							<FeedSelect
								value={statusFilter}
								onChange={setStatusFilter}
								title="Filter by status - Odin's own, or the source's: show only one, or hide one (kept until cleared)"
							>
								<option value="">Any status</option>
								<optgroup label="Odin">
									{statusFilters.map(({ id, label }) => (
										<option key={id} value={`odin:${id}`}>
											{label} ({statusCounts.get(id) ?? 0})
										</option>
									))}
								</optgroup>
								{/* The kept choice may name a status nothing has right now. */}
								{statusFilter &&
									!statusFilter.startsWith("odin:") &&
									!upstreamStatuses.some(
										([s]) => s === statusFilter.slice(5),
									) && (
										<option value={statusFilter}>
											{statusFilter.startsWith("hide:") ? "Hide " : ""}
											{statusFilter.slice(5)} (0)
										</option>
									)}
								{upstreamStatuses.length > 1 && (
									<>
										<optgroup label="Show only">
											{upstreamStatuses.map(([status, count]) => (
												<option key={status} value={`only:${status}`}>
													{status} ({count})
												</option>
											))}
										</optgroup>
										<optgroup label="Hide">
											{upstreamStatuses.map(([status, count]) => (
												<option key={status} value={`hide:${status}`}>
													Hide {status} ({count})
												</option>
											))}
										</optgroup>
									</>
								)}
							</FeedSelect>
						</Facet>
						{dueRows.length > 0 && (
							<Toggle
								checked={dueOnly}
								onChange={setDueOnly}
								label={`Due or overdue only (${dueRows.length})`}
							/>
						)}
						{(recent.length > 0 || hasClosedSource) && (
							<Toggle
								checked={showDone}
								onChange={setShelf}
								label={`Show what's Done${droppedCount > 0 ? " or Dropped" : ""} (${recent.length})`}
							/>
						)}
						<DropRules />
					</FilterMenu>
					<FeedSelect
						value={sortBy}
						onChange={(value) => setSortBy(value as "updated" | "created")}
						title="Order inside each band - Created is when a row landed on your list (Slack: when you reacted)"
					>
						<option value="updated">Newest activity</option>
						<option value="created">Created at</option>
					</FeedSelect>
					<TaskViewSwitch
						view={view}
						groupBy={groupBy}
						onView={setView}
						onGroupBy={setGroupBy}
					/>
					<SyncButton syncing={syncingFeeds} onClick={() => void syncAll()} />
				</div>
			</FeedHeader>
			{applied.length > 0 && (
				<div className="flex flex-wrap items-center gap-1.5 border-b border-border px-[18px] py-1.5 text-[11px]">
					{applied.map(({ label, clear }) => (
						<button
							key={label}
							type="button"
							onClick={clear}
							title="Remove this filter"
							className="rounded-full border border-primary/40 bg-primary/15 px-2 py-[1px] font-medium text-primary-ink hover:bg-primary/25"
						>
							{label} ✕
						</button>
					))}
					<button
						type="button"
						onClick={clearFilters}
						className="ml-1 text-muted-foreground transition-colors hover:text-foreground"
					>
						clear all
					</button>
				</div>
			)}

			<div className="border-b border-border px-[18px] py-2">
				<ComposeTask draftKey="all-tasks-box" fields />
			</div>

			<div className="flex min-h-0 flex-1">
				{board && (
					<TaskBoard
						columns={boardColumns}
						openKey={openKey}
						onOpen={(key) => setOpenKey(key === openKey ? null : key)}
						onMove={moveCard}
					/>
				)}
				<div className={cn(TABLE_LIST, board && "hidden")}>
					{!showDone && items.length + queued.length + parked.length > 0 && (
						<TaskTableHeader
							date={sortBy === "created" ? "Created" : "Updated"}
						/>
					)}
					{!showDone && ticks.bar}
					{!showDone && inProgress.length > 0 && (
						<>
							<SectionHeading
								id="in-progress"
								label="In progress"
								count={inProgress.length}
								hint="started - its session is on the board"
							/>
							{!isFolded("in-progress") &&
								inProgress.map((item) => renderRow(item))}
							<SectionHeading
								id="backlog"
								label="Backlog"
								count={
									backlogQueued.length +
									alone.length +
									backlogParked.length +
									bands.now.length +
									bands.today.length +
									bands.later.length
								}
								hint="not started yet"
							/>
						</>
					)}
					{!showDone && !backlogFolded && backlogQueued.length > 0 && (
						<>
							<SectionHeading
								id="up-next"
								label="Up next"
								count={backlogQueued.length}
								hint="drag to reorder, 1 goes first"
							/>
							{!isFolded("up-next") && (
								<DndContext
									sensors={sensors}
									collisionDetection={closestCenter}
									onDragEnd={onDragEnd}
								>
									<SortableContext
										items={backlogQueued.map((item) => item.key)}
										strategy={verticalListSortingStrategy}
									>
										{backlogQueued.map((item, index) => (
											<SortableRow key={item.key} id={item.key}>
												{(bits) =>
													renderRow(item, { ...bits, place: index + 1 })
												}
											</SortableRow>
										))}
									</SortableContext>
								</DndContext>
							)}
						</>
					)}
					{!showDone && handsOff.error && (
						<div className="flex items-center gap-2 px-1 pt-2 text-[12px] text-muted-foreground">
							<span className="min-w-0 cursor-text select-text truncate">
								Couldn't check what Odin can do alone: {handsOff.error}
							</span>
							<button
								type="button"
								onClick={handsOff.retry}
								className="shrink-0 font-semibold text-soft-foreground hover:text-foreground"
							>
								Retry
							</button>
						</div>
					)}
					{!showDone && !backlogFolded && alone.length > 0 && (
						<>
							<div className="flex items-center justify-between gap-3">
								<SectionHeading
									id="hands-off"
									label="Odin can do these alone"
									count={alone.length}
									hint={
										handsOff.checking > 0
											? `reading ${handsOff.checking} more`
											: "you get the result to look over"
									}
								/>
								<button
									type="button"
									title={HAND_OVER_TIP}
									disabled={rows.isLaunching}
									onClick={() => void rows.startMany(aloneFirst, true)}
									className={cn(ROW_START_BUTTON, "mt-2 mr-3.5")}
								>
									{alone.length === 1
										? "Let Odin do it"
										: alone.length > aloneFirst.length
											? `Let Odin do the first ${aloneFirst.length}`
											: `Let Odin do all ${alone.length}`}
								</button>
							</div>
							{!isFolded("hands-off") && (
								<>
									{aloneShown.map((item) => renderRow(item))}
									{alone.length > aloneFirst.length && (
										<button
											type="button"
											aria-expanded={aloneHidden.size === 0}
											onClick={() => setAllAlone(aloneHidden.size > 0)}
											className={cn(
												ROW_LINK_BUTTON,
												"mt-1 ml-[74px] self-start justify-self-start",
											)}
										>
											{aloneHidden.size > 0
												? `${aloneHidden.size} more`
												: "Show fewer"}
										</button>
									)}
								</>
							)}
						</>
					)}
					{!showDone && !backlogFolded && backlogParked.length > 0 && (
						<>
							<SectionHeading
								id="parked"
								label="Waiting on others"
								count={backlogParked.length}
								hint="back on Up next on their day"
							/>
							{!isFolded("parked") &&
								backlogParked.map((item) => renderRow(item))}
						</>
					)}
					{showDone && (
						<DoneList
							rows={recent}
							verb="done"
							dropped={droppedBy}
							onOpen={(url) => openUrl(url)}
							onUndo={undo}
						/>
					)}
					{showDone && hasClosedSource && (
						<ClosedUpstreamList
							rows={closedUpstream}
							loading={closedQuery.isLoading}
							onOpen={(url) => openUrl(url)}
						/>
					)}
					{!showDone && !backlogFolded && items.length === 0 && (
						<div className="px-2 py-8 text-center text-xs text-muted-foreground">
							{isFiltered ? (
								<button
									type="button"
									onClick={clearFilters}
									className="underline-offset-2 hover:underline"
								>
									Nothing matches these filters - clear them
								</button>
							) : (
								"Nothing waiting on you 🎉"
							)}
						</div>
					)}
					{!showDone &&
						!backlogFolded &&
						BANDS.map(({ id, label, hint }) =>
							bands[id].length === 0 ? null : (
								<div key={id} className="contents">
									<SectionHeading
										id={id}
										label={label}
										count={bands[id].length}
										hint={hint}
									/>
									{!isFolded(id) && bands[id].map((item) => renderRow(item))}
								</div>
							),
						)}
				</div>
				{openItem && (
					<TaskSidePanel
						item={openItem}
						onGoTo={goToPane}
						onClose={() => setOpenKey(null)}
						onFinished={() => {
							const next = stepFrom(openItem.key, 1);
							if (next && !board) goTo(next);
							else setOpenKey(null);
						}}
						onOpenFeed={() => navigate({ to: openItem.to })}
						onSlackStarted={() => void reactions.refetch()}
						top={
							openNote?.line && (
								<div className="flex items-start gap-3 pb-3 text-[13px] text-soft-foreground">
									<p dir="auto" className="min-w-0 flex-1">
										<HandsOffLine note={openNote} />
									</p>
									{openNote.alone && (
										<button
											type="button"
											title={HAND_OVER_TIP}
											disabled={rows.isLaunching}
											onClick={() => void rows.startMany([openItem], true)}
											className={ROW_START_BUTTON}
										>
											{rows.launchingKey === openItem.launch.key
												? "Starting…"
												: "Let Odin do it"}
										</button>
									)}
								</div>
							)
						}
						notice={
							openPlace === "filtered" ? (
								<>
									Not in the list - the filters hide it.{" "}
									<button
										type="button"
										onClick={() => {
											clearFilters();
											setReveal(openItem.key);
										}}
										className="font-semibold text-soft-foreground hover:text-foreground"
									>
										Show it
									</button>
								</>
							) : openPlace === "done" ? (
								"Not in the list - it's Done."
							) : openPlace === "elsewhere" ? (
								`Not in the list - it lives on the ${openItem.source} tab.`
							) : null
						}
					/>
				)}
			</div>
		</div>
	);
}

/**
 * A group's heading in the list. A click folds the group to this line, its
 * count still showing, and a click again brings the rows back; kept with the
 * view (task-board.ts), the chevron the session list's Idle heading has.
 */
function SectionHeading({
	id,
	label,
	count,
	hint,
}: {
	id: TaskSection;
	label: string;
	count: number;
	hint?: string;
}) {
	const folded = useTaskView((state) => state.folded.includes(id));
	const toggleFold = useTaskView((state) => state.toggleFold);
	const Chevron = folded ? LuChevronRight : LuChevronDown;
	return (
		<button
			type="button"
			aria-expanded={!folded}
			title={folded ? `Show ${label}` : `Hide ${label}`}
			onClick={() => toggleFold(id)}
			className={cn(
				SECTION_LABEL,
				"cursor-pointer gap-1.5 text-left hover:text-foreground",
			)}
		>
			<Chevron className="size-3 shrink-0" />
			{label}
			<Count n={count} />
			{hint && <span className={SECTION_HINT}>{hint}</span>}
		</button>
	);
}

/** A count beside a section label. */
function Count({ n }: { n: number }) {
	return (
		<span className="rounded-[10px] bg-secondary px-1.5 font-medium text-muted-foreground tabular-nums">
			{n}
		</span>
	);
}

/**
 * The one Filter button, and the menu under it. Five pickers on the header
 * row all read "Any …" whether or not one was set; one button that says
 * "Filter · 2" and a row of chips under the header can't hide what's on.
 */
function FilterMenu({
	active,
	children,
}: {
	active: number;
	children: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	return (
		<div className="relative shrink-0">
			<button
				type="button"
				aria-expanded={open}
				onClick={() => setOpen(!open)}
				className={cn(
					"cursor-pointer rounded-full border px-2.5 py-1 text-[12px] font-medium outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
					active
						? "border-primary bg-primary/15 text-foreground"
						: "border-border bg-card text-muted-foreground hover:text-foreground",
				)}
			>
				{active ? `Filter · ${active}` : "Filter"} ▾
			</button>
			{open && (
				<>
					<button
						type="button"
						aria-label="Close filters"
						onClick={() => setOpen(false)}
						className="fixed inset-0 z-10 cursor-default bg-transparent"
					/>
					<div className="absolute top-full right-0 z-20 mt-1.5 grid w-[520px] grid-cols-2 gap-x-4 gap-y-2.5 rounded-[10px] border border-border bg-popover p-3.5 shadow-[0_12px_40px_rgba(0,0,0,0.5)]">
						{children}
					</div>
				</>
			)}
		</div>
	);
}

/**
 * The "drop tasks like this" rules made by right-clicking a row. Removing one
 * brings back the rows it dropped.
 */
function DropRules() {
	const rules = useDropRules((s) => s.rules);
	const remove = useDropRules((s) => s.remove);
	if (rules.length === 0) return null;
	return (
		<div className="col-span-2 grid gap-1 text-[11px] font-medium text-muted-foreground">
			<span>Dropped automatically</span>
			<div className="flex max-h-[140px] flex-col overflow-y-auto">
				{rules.map((rule) => (
					<div
						key={`${rule.source}|${rule.field}|${rule.value}`}
						className="group flex items-center gap-2 text-[12px] text-soft-foreground"
					>
						<span className="min-w-0 flex-1 truncate">
							{rule.source} · {ruleLabel(rule)}
						</span>
						<button
							type="button"
							title="Stop dropping these, and bring back the ones it dropped"
							onClick={() => remove(rule)}
							className="px-1.5 text-faint-foreground hover:text-foreground"
						>
							×
						</button>
					</div>
				))}
			</div>
		</div>
	);
}

/** One labelled picker in the Filter menu. */
function Facet({ label, children }: { label: string; children: ReactNode }) {
	return (
		<div className="grid gap-1 text-[11px] font-medium text-muted-foreground [&>select]:max-w-none">
			<span>{label}</span>
			{children}
		</div>
	);
}

/** One on/off cut in the Filter menu. */
function Toggle({
	checked,
	onChange,
	label,
}: {
	checked: boolean;
	onChange: (checked: boolean) => void;
	label: string;
}) {
	return (
		<label className="flex cursor-pointer items-center gap-2 text-[12px] text-soft-foreground">
			<input
				type="checkbox"
				checked={checked}
				onChange={(event) => onChange(event.target.checked)}
				className="accent-primary"
			/>
			{label}
		</label>
	);
}

/**
 * What was put away lately, newest first, as it looked then - with the way
 * back. A dropped row reads "dropped", why on hover, so done and dropped
 * sit in one list and still tell apart.
 */
function DoneList({
	rows,
	verb,
	dropped,
	onOpen,
	onUndo,
}: {
	rows: ReturnType<typeof useDone>["recent"];
	verb: string;
	/** Why each dropped row went, by key or link - see droppedWhy. */
	dropped: ReadonlyMap<string, string>;
	onOpen: (url: string) => void;
	onUndo: (row: ReturnType<typeof useDone>["recent"][number]) => void;
}) {
	return (
		<>
			{rows.map((row) => {
				const why = putAwayWhy(row, dropped);
				return (
					<div key={row.key} className={FEED_ROW}>
						<div className="flex items-center gap-3">
							<span className="w-[68px] shrink-0 truncate text-[11px] font-semibold text-muted-foreground">
								{row.source}
							</span>
							<span
								dir="auto"
								className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground"
							>
								{emojify(row.title)}
							</span>
							<span
								title={why ?? undefined}
								className={cn(
									"shrink-0 text-[11px]",
									why ? "text-danger" : "text-muted-foreground",
								)}
							>
								{why ? "dropped" : verb}{" "}
								{new Date(row.at).toLocaleDateString(undefined, {
									month: "short",
									day: "numeric",
								})}
							</span>
							{row.url && /^https?:\/\//.test(row.url) && (
								<button
									type="button"
									onClick={() => row.url && onOpen(row.url)}
									className="shrink-0 text-[12px] font-semibold text-muted-foreground hover:text-foreground"
								>
									Open ↗
								</button>
							)}
							<button
								type="button"
								onClick={() => onUndo(row)}
								title="Put it back in the queue"
								className="shrink-0 rounded-[7px] px-2 py-1 text-[12px] font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground"
							>
								Undo
							</button>
						</div>
					</div>
				);
			})}
		</>
	);
}

/**
 * Closed in its own tool in the last two weeks - a Jira ticket moved to
 * Done, a merged PR, a closed ClickUp task - without passing through Odin.
 * Read-only: there is nothing to undo here, only Open.
 */
function ClosedUpstreamList({
	rows,
	loading,
	onOpen,
}: {
	rows: {
		key: string;
		source: string;
		title: string;
		url: string;
		state: string;
		closedAt: string;
	}[];
	loading: boolean;
	onOpen: (url: string) => void;
}) {
	return (
		<>
			<div className="px-2 pt-4 pb-1 text-[11px] font-semibold text-muted-foreground">
				Closed in Jira, GitHub or ClickUp - last 14 days
				{loading ? " (loading...)" : rows.length === 0 ? " (none)" : ""}
			</div>
			{rows.map((row) => (
				<div key={row.key} className={FEED_ROW}>
					<div className="flex items-center gap-3">
						<span className="w-[68px] shrink-0 truncate text-[11px] font-semibold text-muted-foreground">
							{row.source}
						</span>
						<span
							dir="auto"
							className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground"
						>
							{emojify(row.title)}
						</span>
						<span className="shrink-0 text-[11px] text-muted-foreground">
							{row.state}{" "}
							{new Date(row.closedAt).toLocaleDateString(undefined, {
								month: "short",
								day: "numeric",
							})}
						</span>
						<button
							type="button"
							onClick={() => onOpen(row.url)}
							className="shrink-0 text-[12px] font-semibold text-muted-foreground hover:text-foreground"
						>
							Open ↗
						</button>
					</div>
				</div>
			))}
		</>
	);
}
