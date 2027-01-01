import { Checkbox } from "@odin/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@odin/ui/popover";
import { cn } from "@odin/ui/utils";
import {
	Fragment,
	type ReactNode,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import {
	LuBan,
	LuCheck,
	LuChevronDown,
	LuChevronRight,
	LuClipboardCheck,
	LuExternalLink,
	LuListFilter,
	LuPlus,
	LuStar,
} from "react-icons/lu";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { emojify } from "renderer/lib/emoji";
import { formatRelativeTime } from "renderer/lib/formatRelativeTime";
import { usePersistedDraft } from "renderer/stores/chat-drafts";
import { openUrl } from "renderer/stores/in-app-browser";
import { useNextInLinePrompt } from "renderer/stores/next-in-line-prompt";
import { useSimpleMode } from "renderer/stores/simple-mode";
import { talkTaskWith } from "shared/agent-talk-task";
import { profileOf } from "shared/odin-profile";
import { ConversationPane } from "../agent-talk/ConversationPane";
import { topicOf } from "../agent-talk/stage";
import { useAgentInbox } from "../agent-talk/use-agent-inbox";
import { DropRules } from "../all/DropRules";
import { useDropRules } from "../all/drop-rules";
import { useHandsOff } from "../all/hands-off";
import { useMetaOptions } from "../all/MetaOptionSelect";
import { SOURCE_ICON, type TaskRows } from "../all/TaskTable";
import { useTaskMeta } from "../all/task-meta";
import { AGENT_TALK, AgentTalkIcon } from "../board/AgentTalkPanel";
import {
	FeedSearch,
	FeedSelect,
	ROW_ICON_BUTTON,
	SyncButton,
} from "../components/FeedChrome";
import { useTeammate } from "../components/PersonChip";
import { PILL } from "../components/pill";
import { dueLabel, dueTone } from "../components/Reminders";
import { useAttachments, useSkillMenu } from "../components/TaskBox";
import {
	CHIP,
	EDGE,
	GroupHeading,
	STACK,
	TaskPicture,
	type Tone,
} from "../components/TaskList";
import { TeammateFaces } from "../components/TeammateFaces";
import { DROPPED_BY_HAND, useReview } from "../hooks/useBacklogReview";
import { useDone } from "../hooks/useDone";
import { useOdinFeeds } from "../hooks/useOdinFeeds";
import { useOdinProfile } from "../hooks/useOdinProfile";
import { useMyTasks, useOdinTasks } from "../hooks/useOdinTasks";
import { ConnectApps } from "./ConnectApps";
import { RemoteCloud } from "./RemoteCloud";
import { Repeats } from "./Repeats";
import { RowMenu } from "./RowMenu";
import {
	backlogOf,
	childCount,
	groupsOf,
	parentOf,
	type SimpleStatus,
	STATUS_LABEL,
	unfoldedRows,
	withFamilies,
} from "./simple-rows";
import { startTask } from "./start-task";
import { STATUS_DOT, TaskPane } from "./TaskPane";
import { verdictOf } from "./TaskTimeline";
import { Btn, Empty, Segments } from "./ui";
import { type NewWhen, useCreateTask } from "./use-create-task";
import { canRunTonight, type RowActions } from "./use-row-actions";
import type { Asked, SimpleRow } from "./use-simple-rows";
import { TASK_DRAG, WeekView } from "./WeekView";
import { WhenMenu } from "./WhenMenu";

/** What the list shows: one part of your tasks at a time. A search looks in all of them. */
type View = "today" | "tonight" | "later" | "backlog" | "done";

const viewOf = (groupId: string): View =>
	groupId === "tonight" || groupId === "later" ? groupId : "today";

const NOTHING: Record<View, string> = {
	today: "Nothing to do. Add a task to start.",
	tonight:
		"Nothing for tonight. Pick Tonight in a task's When, and Odin works on it while you are away.",
	later: "Nothing put off.",
	backlog: "Everything has been started.",
	done: "Nothing finished yet.",
};

/** The most tasks Odin offers to do at once: each one is a session. */
const MAX_OFFERED = 5;

/** The most finished tasks one list draws. Search reaches the rest. */
const MAX_CLOSED = 100;

/** A task, a conversation between agents, the next seven days (`from`: the task it was opened on, if any), or signing in to an app. */
export type OpenTask =
	| {
			key: string;
			/** Opened by name: turn the list to it. */
			reveal?: boolean;
			/** Opened by name, and not in the list as it is. */
			asked?: Asked;
	  }
	| { talk: string }
	| { week: true; from?: string }
	| { connect: true }
	| null;

const NEW_TASK_ID = "simple-new-task";

/** Opens the box for a new task, with the cursor in it. */
export const focusNewTask = () => document.getElementById(NEW_TASK_ID)?.click();

export function TasksPage({
	rows,
	found,
	rowOn,
	tasks,
	actions,
	open,
	onOpen,
}: {
	rows: SimpleRow[];
	/** The task `open` asked for, when the list has no such row. */
	found: SimpleRow | null;
	/** The row of an open session, also when the list has no such row. */
	rowOn: (paneId: string) => SimpleRow | null;
	tasks: TaskRows;
	actions: RowActions;
	open: OpenTask;
	onOpen: (open: OpenTask) => void;
}) {
	const [find, setFind] = useState("");
	const [pickedSource, setSource] = useState("");
	const [pickedProject, setProject] = useState("");
	const [view, setView] = useState<View>("today");
	// Counts the times New task was pressed, 0 while its box is closed.
	const [adding, setAdding] = useState(0);
	const [folded, setFolded] = useState<Record<string, boolean>>({});
	const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
	const projects = useMetaOptions("project");
	// A filter whose button is gone (its last task was finished, another
	// profile) would leave the list empty with no way to clear it.
	const sources = [...new Set(rows.map((row) => row.source))].sort();
	const source = sources.includes(pickedSource) ? pickedSource : "";
	const project = projects.some(({ id }) => id === pickedProject)
		? pickedProject
		: "";
	const projectOf = useTaskMeta((s) => s.projects);
	const { recent, undo } = useDone();
	// Not useReviewRows().allDropped, which counts every task done since a sweep.
	const dropped = useReview((review) => review.dropped);

	const { syncAll, syncingFeeds, loadingFeeds } = useOdinFeeds();
	const [closable, setClosable] = useState(false);
	const { automations } = useMyTasks();
	const { rows: talks } = useAgentInbox(15_000);
	const asks = useSimpleMode((s) => s.asks);
	const declined = useSimpleMode((s) => s.declined);
	const savedFolds = useSimpleMode((s) => s.foldedFamilies);
	const foldFamily = useSimpleMode((s) => s.foldFamily);
	const verdicts = useHandsOff((s) => s.notes);
	const myNotes = useTaskMeta((s) => s.notes);

	const { activeId } = useOdinProfile();
	const allTasks = useOdinTasks((s) => s.tasks);
	const closed = useMemo(() => {
		// For your own tasks finished before Done kept the profile.
		const owners = new Map(
			allTasks.map((task) => [`task:${task.id}`, task.profileId]),
		);
		const notNeeded = new Set(dropped.map((row) => row.key));
		return [
			...recent
				.filter(
					(row) =>
						!notNeeded.has(row.key) &&
						profileOf(row.profileId ?? owners.get(row.key)) === activeId,
				)
				.map((row) => ({ ...row, note: "" })),
			...dropped.map((row) => ({
				...row,
				at: row.droppedAt,
				note:
					row.evidence === DROPPED_BY_HAND
						? "Not needed"
						: `Not needed. ${row.evidence}`,
			})),
		].sort((a, b) => b.at - a.at);
	}, [recent, dropped, allTasks, activeId]);

	const words = find.trim().toLowerCase();
	const matches = (row: { key: string; title: string; source: string }) =>
		(!words || row.title.toLowerCase().includes(words)) &&
		(!source || row.source === source) &&
		(!project || projectOf[row.key] === project);
	const looksDone = rows.filter((row) => row.doneHint);
	const onlyClosable = closable && looksDone.length > 0;
	const shown = (onlyClosable ? looksDone : rows).filter(
		(row) =>
			matches(row) ||
			// A person's name finds their tasks too.
			(!!words &&
				!!row.person?.toLowerCase().includes(words) &&
				matches({ ...row, title: words })),
	);
	const everywhere = !!words || onlyClosable;
	const isOn = (id: View) => everywhere || view === id;
	const allGroups = withFamilies(groupsOf(shown));
	const backlog = withFamilies(backlogOf(allGroups));
	const groups =
		!everywhere && view === "backlog"
			? backlog
			: allGroups.filter((group) => isOn(viewOf(group.id)));
	const countOf = (id: View) =>
		allGroups
			.filter((group) => viewOf(group.id) === id)
			.reduce((sum, group) => sum + group.rows.length, 0);
	// What Odin can do alone, offered until you start it or say Not now.
	const offered = everywhere
		? []
		: (allGroups.find((group) => group.id === "todo")?.rows ?? [])
				.filter(
					(row) =>
						!row.pane &&
						!row.doneHint &&
						!declined.includes(row.key) &&
						verdictOf(row, verdicts[row.key], myNotes[row.key])?.alone,
				)
				.slice(0, MAX_OFFERED);
	const forTonight = offered.filter(canRunTonight);
	const startOffered = async () => {
		for (const row of offered)
			await startTask(row, tasks, { autopilot: true, onHost: undefined });
	};
	// A search opens every group, so nothing it finds stays hidden.
	const isFolded = (id: string) => !words && !!folded[id];
	const foldedFamilies = everywhere ? [] : savedFolds;
	const fold = (id: string) => setFolded({ ...folded, [id]: !folded[id] });
	const finished = !onlyClosable && isOn("done") ? closed.filter(matches) : [];
	const selected =
		found ??
		(open && "key" in open ? rows.find((row) => row.key === open.key) : null);
	// The first task is open from the start, and the next one after you close it.
	const first = groups.find((group) => !isFolded(group.id))?.rows[0]?.key;
	const openKey = open && "key" in open ? open.key : null;
	const wasOpen = useRef<string | null>(null);
	useEffect(() => {
		if (selected) {
			wasOpen.current = selected.key;
			return;
		}
		// One just added is not in the list yet: leave it open.
		const closed = openKey !== null && openKey === wasOpen.current;
		if ((!open || closed) && first && isWide()) onOpen({ key: first });
	}, [selected, open, openKey, first, onOpen]);
	// Opened from Search all or a notice: the list goes to it too.
	const list = useRef<HTMLDivElement>(null);
	const revealed = open && "key" in open && open.reveal ? open : null;
	const revealedGroup =
		revealed &&
		withFamilies(groupsOf(rows)).find((group) =>
			group.rows.some((row) => row.key === revealed.key),
		)?.id;
	useEffect(() => {
		if (!revealed || !revealedGroup) return;
		setFind("");
		setSource("");
		setProject("");
		setClosable(false);
		setView(viewOf(revealedGroup));
		setFolded((all) => ({ ...all, [revealedGroup]: false }));
		// Once: the row can change groups later without taking the list along.
		onOpen({ key: revealed.key });
		setTimeout(() =>
			list.current
				?.querySelector("li [aria-current]")
				?.scrollIntoView({ block: "nearest" }),
		);
	}, [revealed, revealedGroup, onOpen]);
	const openTalk =
		open && "talk" in open ? talks.find((c) => c.id === open.talk) : null;
	const isWeek = !!open && "week" in open;
	// One about a task you can open is on that task's timeline.
	const onTasks = new Set(
		rows.flatMap((row) => (row.pane ? [row.key, row.pane.id] : [row.key])),
	);
	const looseTalks =
		!onlyClosable && isOn("today")
			? talks.filter(
					(c) =>
						c.stage.group === "needs" &&
						!source &&
						!project &&
						(!words ||
							`${topicOf(c)} ${c.name}`.toLowerCase().includes(words)) &&
						!onTasks.has(c.paneId ?? "") &&
						!onTasks.has(asks[c.id] ?? ""),
				)
			: [];
	// The task each is about: its session is open, but the list leaves it out.
	// Two conversations of one session show it once, under the first.
	const talkTasks = new Map<string, SimpleRow>();
	for (const c of looseTalks) {
		const row = c.paneId && !c.sessionGone ? rowOn(c.paneId) : null;
		if (row && ![...talkTasks.values()].some(({ key }) => key === row.key))
			talkTasks.set(c.id, row);
	}
	const tickedRows = [...rows, ...talkTasks.values()].filter((row) =>
		ticked.has(row.key),
	);
	const onTicked = (act: (rows: SimpleRow[]) => void) => () => {
		act(tickedRows);
		setTicked(new Set());
	};
	const hasRules = useDropRules((s) => s.rules.length > 0);
	const sync = (
		<SyncButton syncing={syncingFeeds} onClick={() => void syncAll()} />
	);

	// A search shows every child, so there is nothing to fold.
	const familyOf = (count: number, row: SimpleRow): Family | undefined => {
		const name = row.pane?.odinGroup?.name;
		if (!count || !name || everywhere) return undefined;
		const isFolded = foldedFamilies.includes(name);
		return { count, isFolded, onFold: () => foldFamily(name, !isFolded) };
	};

	const taskRow = (
		row: SimpleRow,
		isChild: boolean,
		onOpenRow?: () => void,
		family?: Family,
	) => (
		<TaskRow
			key={row.key}
			row={row}
			isChild={isChild}
			family={family}
			selected={row.key === selected?.key}
			offered={offered.includes(row)}
			draggable={isWeek && row.status !== "progress"}
			ticked={ticked.has(row.key)}
			tasks={tasks}
			tickedRows={tickedRows}
			onTicked={onTicked}
			onTick={() => {
				const next = new Set(ticked);
				if (!next.delete(row.key)) next.add(row.key);
				setTicked(next);
			}}
			onOpen={onOpenRow ?? (() => onOpen({ key: row.key }))}
			actions={actions}
		/>
	);

	return (
		<div className="flex h-full flex-col">
			<div className="flex min-h-0 flex-1">
				<div
					className={cn(
						"flex h-full w-full shrink-0 flex-col border-r border-border md:w-[37%] md:min-w-[340px] md:max-w-[620px]",
						(selected || openTalk || isWeek) && "max-md:hidden",
					)}
				>
					<div className="flex shrink-0 items-center justify-between px-4 pt-4 pb-2">
						<h1 className="text-[20px] font-semibold">Tasks</h1>
						<Btn
							id={NEW_TASK_ID}
							look="primary"
							className="px-3 py-1.5"
							onClick={() => setAdding(adding + 1)}
						>
							<LuPlus className="size-3.5" aria-hidden />
							New task
						</Btn>
					</div>
					{adding > 0 && (
						<NewTask
							asked={adding}
							tasks={tasks}
							actions={actions}
							onClose={() => setAdding(0)}
							onAdded={(key, when) => {
								// A search or a filter would leave the new task out of the list.
								setFind("");
								setSource("");
								setProject("");
								setClosable(false);
								setView(when === "now" ? "today" : when);
								setAdding(0);
								onOpen({ key });
							}}
						/>
					)}
					<div className="flex shrink-0 items-center gap-2 px-4 py-1 [&>input]:w-0 [&>input]:min-w-0 [&>input]:flex-1">
						<FeedSearch value={find} onChange={setFind} label="Search tasks" />
						{projects.length > 0 || hasRules ? (
							<Popover>
								<PopoverTrigger asChild>
									<Btn look={project ? "selected" : "secondary"}>
										<LuListFilter className="size-3" aria-hidden />
										Filter
									</Btn>
								</PopoverTrigger>
								<PopoverContent
									align="end"
									className="flex w-64 flex-col items-start gap-3 p-3"
								>
									{projects.length > 0 && (
										<FeedSelect
											value={project}
											onChange={setProject}
											title="Project"
										>
											<option value="">All projects</option>
											{projects.map(({ id, label }) => (
												<option key={id} value={id}>
													{label}
												</option>
											))}
										</FeedSelect>
									)}
									<DropRules />
									{sync}
								</PopoverContent>
							</Popover>
						) : (
							sync
						)}
					</div>
					<div className="shrink-0 px-4 py-1.5 [&_button]:flex-1 [&_button]:justify-center">
						<Segments
							label="Which tasks"
							value={everywhere ? null : view}
							onChange={(next) => {
								setFind("");
								setClosable(false);
								setView(next);
							}}
							options={[
								{ id: "today", label: "Today", count: countOf("today") },
								{ id: "tonight", label: "Tonight", count: countOf("tonight") },
								{ id: "later", label: "Later", count: countOf("later") },
								{
									id: "backlog",
									label: "Backlog",
									count: backlog[0]?.rows.length,
								},
								{ id: "done", label: "Done" },
							]}
						/>
					</div>
					{sources.length > 1 && (
						<fieldset
							aria-label="Where tasks come from"
							className="flex shrink-0 flex-wrap gap-1 px-4 pb-1"
						>
							{["", ...sources].map((id) => (
								<button
									key={id}
									type="button"
									aria-pressed={source === id}
									onClick={() => setSource(id)}
									className={cn(
										"rounded-full px-2 py-0.5 text-[11px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
										source === id
											? "bg-accent text-foreground"
											: "text-muted-foreground hover:text-foreground",
									)}
								>
									{id ? `${sourceLabel(id)} ` : "All"}
									{id && (
										<span className="ml-1 tabular-nums opacity-70">
											{rows.filter((row) => row.source === id).length}
										</span>
									)}
								</button>
							))}
						</fieldset>
					)}
					{/* relative: keeps the rows' hidden checkboxes from stretching the page. */}
					<div
						ref={list}
						className={cn(
							"relative min-h-0 flex-1 overflow-y-auto px-4 pb-4",
							// The apps are on screen: each task slides in as it arrives.
							open &&
								"connect" in open &&
								"[&_li]:animate-in [&_li]:fade-in [&_li]:slide-in-from-right-4 [&_li]:duration-500",
						)}
					>
						{looksDone.length > 0 && isOn("today") && (
							<div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 grey:border-working/50 grey:bg-working/10 px-2.5 py-2 text-[12px]">
								<span className="min-w-32 flex-1">
									{looksDone.length === 1
										? "Odin thinks 1 task is already done"
										: `Odin thinks ${looksDone.length} tasks are already done`}
								</span>
								{onlyClosable && (
									<Btn onClick={() => actions.done(looksDone)}>
										Mark all as done
									</Btn>
								)}
								<Btn onClick={() => setClosable(!onlyClosable)}>
									{onlyClosable ? "Show all tasks" : "Show"}
								</Btn>
							</div>
						)}
						{offered.length > 0 && isOn("today") && (
							<div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 grey:border-working/50 grey:bg-working/10 px-2.5 py-2 text-[12px]">
								<span className="min-w-32 flex-1">
									{offered.length === 1
										? "Odin can do this task alone"
										: `Odin can do these ${offered.length} tasks alone`}
								</span>
								<Btn
									look="primary"
									disabled={tasks.isLaunching}
									title="Starts them on Autopilot. Odin stops only for something that needs you"
									onClick={() => void startOffered()}
								>
									Start now
								</Btn>
								{forTonight.length > 0 && (
									<Btn
										title="Odin starts them tonight, while you are away"
										onClick={() => actions.setTonight(forTonight, true)}
									>
										Tonight
									</Btn>
								)}
								<Btn
									onClick={() =>
										useSimpleMode
											.getState()
											.decline(offered.map((row) => row.key))
									}
								>
									Not now
								</Btn>
								<ul className="w-full">
									{offered.map((row) => (
										<li key={row.key}>
											<button
												type="button"
												title={verdicts[row.key]?.line || undefined}
												onClick={() => onOpen({ key: row.key })}
												className="flex w-full gap-1.5 rounded py-0.5 text-left text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
											>
												<span aria-hidden>•</span>
												<span dir="auto" className="min-w-0 truncate">
													{emojify(row.title)}
												</span>
											</button>
										</li>
									))}
								</ul>
							</div>
						)}
						{looseTalks.length > 0 && (
							<section>
								<GroupHeading
									title="Teammates' agents need you"
									count={looseTalks.length}
									tone="attention"
								/>
								<ul className={cn(STACK, EDGE.attention)}>
									{looseTalks.map((c) => {
										const about = talkTasks.get(c.id);
										return (
											<Fragment key={c.id}>
												<li>
													<button
														type="button"
														aria-current={c === openTalk || undefined}
														onClick={() => onOpen({ talk: c.id })}
														className={cn(
															"block w-full px-3 py-2.5 text-left transition-colors",
															c === openTalk
																? "bg-accent"
																: "hover:bg-accent/50",
														)}
													>
														<span
															dir="auto"
															className="block truncate text-[13px] font-semibold"
														>
															{topicOf(c)}
														</span>
														<span className="mt-1.5 flex items-center gap-2 text-[11px]">
															<span className={cn(CHIP, PILL.attention)}>
																{c.stage.label}
															</span>
															<TeammateFaces name={c.name} />
															<span
																className={cn(
																	"-ml-0.5 truncate",
																	AGENT_TALK.text,
																)}
															>
																{c.name}
															</span>
														</span>
													</button>
												</li>
												{about &&
													taskRow(about, true, () =>
														onOpen({
															key: about.key,
															asked: { paneId: c.paneId },
														}),
													)}
											</Fragment>
										);
									})}
								</ul>
							</section>
						)}
						{groups.map((group) => (
							<section key={group.id}>
								<GroupHeading
									title={group.label}
									hint={group.hint}
									count={group.count}
									tone={TONE[group.id]}
									folded={isFolded(group.id)}
									onFold={() => fold(group.id)}
								/>
								{!isFolded(group.id) && (
									<ul className={cn(STACK, EDGE[TONE[group.id] ?? "neutral"])}>
										{unfoldedRows(
											group,
											foldedFamilies,
											// The open task and the ticked ones stay in sight.
											(row) => row.key === selected?.key || ticked.has(row.key),
										).map((row) =>
											taskRow(
												row,
												group.children.has(row.key),
												undefined,
												familyOf(childCount(group, row), row),
											),
										)}
									</ul>
								)}
							</section>
						))}
						{!looseTalks.length &&
							!groups.length &&
							!finished.length &&
							(words || source || project ? (
								<Empty>No task matches here.</Empty>
							) : view === "today" && loadingFeeds.length > 0 ? (
								<ArrivingRows />
							) : (
								<Empty>{NOTHING[view]}</Empty>
							))}
						{!everywhere && view === "later" && (
							<section>
								<GroupHeading
									title="Repeating"
									hint="Odin starts these by itself, on their days"
									count={automations.filter((task) => !task.paused).length}
									folded={isFolded("repeating")}
									onFold={() => fold("repeating")}
								/>
								{!isFolded("repeating") && <Repeats />}
							</section>
						)}
						{finished.length > 0 && (
							<section>
								<GroupHeading
									title="Done"
									count={finished.length}
									tone="success"
								/>
								<div className={cn(STACK, EDGE.success)}>
									{finished.slice(0, MAX_CLOSED).map((row) => (
										<div
											key={row.key}
											className="flex items-center gap-2 px-3 py-2.5 hover:bg-accent/50"
										>
											<div className="min-w-0 flex-1">
												<p
													dir="auto"
													className="truncate text-[14px] font-medium"
												>
													{emojify(row.title)}
												</p>
												<p className="mt-0.5 truncate text-[12px] text-muted-foreground">
													{[formatRelativeTime(row.at), row.note]
														.filter(Boolean)
														.join(" - ")}
												</p>
											</div>
											{row.url && (
												<Btn
													aria-label={`Open in ${row.source}`}
													title={`Open in ${row.source}`}
													onClick={() => row.url && openUrl(row.url)}
												>
													<LuExternalLink className="size-3.5" aria-hidden />
												</Btn>
											)}
											<Btn onClick={() => undo(row)}>Put back</Btn>
										</div>
									))}
								</div>
							</section>
						)}
					</div>

					{tickedRows.length > 0 && (
						<div className="flex shrink-0 flex-wrap items-center gap-1.5 border-t border-border px-2 py-2.5">
							<Btn
								className="mr-auto"
								aria-label="Untick all"
								title="Untick all"
								onClick={() => setTicked(new Set())}
							>
								{tickedRows.length} ×
							</Btn>
							<Btn look="done" onClick={onTicked(actions.done)}>
								Done
							</Btn>
							<Btn onClick={onTicked((list) => actions.setWhen(list, "later"))}>
								Later
							</Btn>
							{tickedRows.length > 1 && (
								<Btn
									title="Make these one task. Odin carries their work on in one session"
									onClick={onTicked(actions.merge)}
								>
									Merge
								</Btn>
							)}
							<Btn onClick={onTicked(actions.notNeeded)}>Not needed</Btn>
						</div>
					)}
				</div>

				<main
					className={cn(
						"h-full min-w-0 flex-1",
						!selected && !openTalk && !isWeek && "max-md:hidden",
					)}
				>
					{selected ? (
						<TaskPane
							// Each session on a task has a page of its own.
							key={`${selected.key} ${found?.pane?.id ?? ""}`}
							row={selected}
							parent={parentOf(rows, selected)}
							onParent={(key) => onOpen({ key, reveal: true })}
							tasks={tasks}
							actions={actions}
							onBack={() => onOpen(null)}
						/>
					) : open && "week" in open ? (
						<WeekView
							rows={rows.filter(matches)}
							repeating={words ? [] : automations}
							onOpen={(key) => onOpen({ key })}
							onMove={(key, day) => {
								const row = rows.find((r) => r.key === key);
								if (row) actions.remind(row, day);
							}}
							onBack={() => onOpen(open.from ? { key: open.from } : null)}
						/>
					) : openTalk ? (
						<div className="flex h-full flex-col">
							<Btn
								className="m-3 self-start md:hidden"
								onClick={() => onOpen(null)}
							>
								Back
							</Btn>
							<ConversationPane key={openTalk.id} c={openTalk} />
						</div>
					) : rows.length > 0 && !(open && "connect" in open) ? (
						<Empty>Pick a task to see it here.</Empty>
					) : (
						<ConnectApps
							rows={rows}
							loading={loadingFeeds}
							onPick={() => onOpen({ connect: true })}
							onDone={rows.length > 0 ? () => onOpen(null) : undefined}
						/>
					)}
				</main>
			</div>
		</div>
	);
}

/** Room for the list and a task side by side (the md breakpoint). */
export const isWide = () => window.matchMedia("(min-width: 768px)").matches;

/** Your own tasks have no app behind them. */
const sourceLabel = (source: string) => (source === "Tasks" ? "Mine" : source);
const sourceName = (source: string) =>
	source === "Tasks" ? "Added in Odin" : source;

/** Whose turn a group is, as Odin's own colours say it everywhere. */
const TONE: Record<string, Tone> = {
	needs: "attention",
	finished: "success",
	progress: "working",
	tonight: "brand",
};

/** Where the first tasks will be, while the apps are still sending them. */
function ArrivingRows() {
	return (
		<div aria-hidden className={cn(STACK, EDGE.working, "mt-4")}>
			{["w-3/5", "w-4/5", "w-1/2", "w-2/3"].map((width, i) => (
				<div
					key={width}
					className="flex animate-pulse items-center gap-3 px-3 py-3"
					style={{ animationDelay: `${i * 150}ms` }}
				>
					<div className="size-7 shrink-0 rounded-full bg-muted" />
					<div className="min-w-0 flex-1 space-y-2">
						<div className={cn("h-3 rounded bg-muted", width)} />
						<div className="h-2.5 w-1/3 rounded bg-muted" />
					</div>
				</div>
			))}
		</div>
	);
}

/** What happens next, for a row with nothing more exact to say. */
const NEXT: Record<SimpleStatus, string> = {
	needs: "Odin needs your answer",
	review: "Finished. Check it and close it",
	progress: "Odin is working on it",
	todo: "",
};

/** The children under a parent's row. */
interface Family {
	count: number;
	isFolded: boolean;
	onFold: () => void;
}

function TaskRow({
	row,
	isChild,
	family,
	selected,
	offered,
	draggable,
	ticked,
	tasks,
	tickedRows,
	onTicked,
	onTick,
	onOpen,
	actions,
}: {
	row: SimpleRow;
	/** One line under the session that started it. */
	isChild: boolean;
	/** Left out: nothing under it to fold. */
	family?: Family;
	selected: boolean;
	/** Odin offers to do this one alone. */
	offered: boolean;
	/** Onto a day, while the week is open. */
	draggable: boolean;
	ticked: boolean;
	tasks: TaskRows;
	tickedRows: SimpleRow[];
	onTicked: (act: (rows: SimpleRow[]) => void) => () => void;
	onTick: () => void;
	onOpen: () => void;
	actions: RowActions;
}) {
	const pickId = useId();
	const [whenOpen, setWhenOpen] = useState(false);
	const anyTicked = tickedRows.length > 0;
	const title = emojify(row.title);
	const tone = row.due && dueTone(row.due, Date.now());
	const subline =
		row.doneHint ?? (row.line || NEXT[row.status] || sourceName(row.source));
	const photo = useTeammate(row.person)?.photo;
	const talkWith = talkTaskWith(row.item?.body);
	const FoldIcon = family?.isFolded ? LuChevronRight : LuChevronDown;
	const Icon = (row.item && SOURCE_ICON[row.item.to]) || LuClipboardCheck;
	return (
		<RowMenu
			row={row}
			tasks={tasks}
			actions={actions}
			picked={ticked && tickedRows.length > 1 ? tickedRows : null}
			onOpen={onOpen}
			onWhen={() => setWhenOpen(true)}
			onPicked={onTicked}
		>
			<li
				draggable={draggable}
				onDragStart={(e) => e.dataTransfer.setData(TASK_DRAG, row.key)}
				className={cn(
					"group relative flex items-start gap-3 pr-3 pl-2 transition-colors [content-visibility:auto]",
					isChild
						? "[contain-intrinsic-size:auto_34px]"
						: "[contain-intrinsic-size:auto_60px]",
					selected ? "bg-accent" : "hover:bg-accent/50",
				)}
			>
				{/* The checkbox keeps its own column at the left edge, so nothing moves
				    when it shows. A click on it or on the picture ticks the row. */}
				<label
					htmlFor={pickId}
					className={cn(
						"flex shrink-0 cursor-pointer items-center gap-1.5",
						isChild ? "mt-2 h-4" : "mt-2.5 h-7",
					)}
				>
					<Checkbox
						id={pickId}
						aria-label={`Pick ${title}`}
						checked={ticked}
						onCheckedChange={onTick}
						className={cn(
							"opacity-0 group-focus-within:opacity-100 group-hover:opacity-100",
							anyTicked && "opacity-100",
						)}
					/>
					{isChild ? (
						<span
							aria-hidden
							className={cn(
								"mr-1 ml-8 block size-2 rounded-full",
								STATUS_DOT[row.status],
							)}
						/>
					) : (
						<TaskPicture name={row.person} photo={photo} Icon={Icon} />
					)}
				</label>
				<button
					type="button"
					aria-current={selected || undefined}
					onClick={onOpen}
					className={cn(
						"min-w-0 flex-1 text-left outline-none focus-visible:underline hover:bg-none!",
						isChild ? "py-1.5" : "py-2.5",
					)}
				>
					<span className="flex items-baseline gap-2">
						<span
							dir="auto"
							className={cn(
								"min-w-0 flex-1 leading-snug text-foreground",
								isChild
									? "truncate text-[13px]"
									: "line-clamp-2 text-[14px] font-semibold",
							)}
						>
							{title}
						</span>
						{row.starred && (
							<LuStar
								role="img"
								aria-label="Starred"
								className="size-3 shrink-0 self-center fill-current text-attention"
							/>
						)}
						{isChild && row.pane?.odinRemote && (
							<RemoteMark host={row.pane.odinRemote} />
						)}
						<span
							className={cn(
								"shrink-0 text-[12px] text-muted-foreground tabular-nums group-hover:invisible",
								tone === "overdue" && "font-semibold text-danger-ink",
								tone === "today" && "font-semibold text-attention-ink",
							)}
						>
							{row.due
								? dueLabel(row.due, Date.now())
								: isChild
									? row.doneHint
										? "Done?"
										: STATUS_LABEL[row.status]
									: row.at > 0 && formatRelativeTime(row.at)}
						</span>
					</span>
					{!isChild && (
						<span
							className={cn(
								"mt-0.5 flex items-center gap-1.5 text-[12px] text-muted-foreground",
								family && "pr-11",
							)}
						>
							{row.pane?.odinRemote && (
								<RemoteMark host={row.pane.odinRemote} />
							)}
							{talkWith && (
								<span
									title={`Agent to agent: a conversation with ${talkWith}'s agent`}
									className={cn(
										CHIP,
										AGENT_TALK.badge,
										"flex items-center gap-1",
									)}
								>
									<AgentTalkIcon aria-hidden className="size-3" />
									A2A
								</span>
							)}
							{row.high && <span className={cn(CHIP, PILL.danger)}>High</span>}
							{offered && (
								<span className={cn(CHIP, PILL.brand)}>Odin can do it</span>
							)}
							{row.doneHint ? (
								<span className={cn(CHIP, PILL.brand)}>Done?</span>
							) : (
								row.person &&
								row.item &&
								!talkWith && <Icon aria-hidden className="size-3 shrink-0" />
							)}
							<span dir="auto" className="truncate">
								{subline}
							</span>
						</span>
					)}
				</button>
				{family && (
					<button
						type="button"
						aria-expanded={!family.isFolded}
						aria-label={`Tasks under ${title}, ${family.count}`}
						title={`${family.isFolded ? "Show" : "Hide"} the ${family.count === 1 ? "task" : `${family.count} tasks`} under this one`}
						onClick={family.onFold}
						className="absolute right-2 bottom-2 flex items-center gap-1 rounded-[5px] px-1 py-0.5 text-[12px] text-muted-foreground tabular-nums outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
					>
						{family.count}
						<FoldIcon className="size-3.5" aria-hidden />
					</button>
				)}
				<div
					className={cn(
						"absolute right-2 hidden gap-0.5 rounded-[6px] bg-accent group-focus-within:flex group-hover:flex has-data-[state=open]:flex",
						isChild ? "top-0.5" : "top-2",
					)}
				>
					<QuickAction
						label={row.starred ? "Unstar" : "Star"}
						onClick={() => actions.star([row], !row.starred)}
						icon={
							<LuStar
								className={cn(
									"size-3.5",
									row.starred && "fill-current text-attention",
								)}
								aria-hidden
							/>
						}
					/>
					<QuickAction
						label="Mark as done"
						onClick={() => actions.done([row])}
						icon={<LuCheck className="size-3.5" aria-hidden />}
					/>
					<WhenMenu
						row={row}
						actions={actions}
						compact
						open={whenOpen}
						onOpenChange={setWhenOpen}
					/>
					<QuickAction
						label="Not needed"
						onClick={() => actions.notNeeded([row])}
						icon={<LuBan className="size-3.5" aria-hidden />}
					/>
				</div>
			</li>
		</RowMenu>
	);
}

/** Its session runs on the remote host, not on this computer. */
const RemoteMark = ({ host }: { host: string }) => (
	<span
		title={`Runs on ${host}. It goes on when your computer sleeps`}
		className={cn(
			CHIP,
			PILL.neutral,
			"flex items-center gap-1 text-[12px] text-muted-foreground",
		)}
	>
		<RemoteCloud className="size-3" />
		Remote
	</span>
);

function QuickAction({
	label,
	icon,
	onClick,
}: {
	label: string;
	icon: ReactNode;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			aria-label={label}
			title={label}
			onClick={onClick}
			className={ROW_ICON_BUTTON}
		>
			{icon}
		</button>
	);
}

const NEW_WHEN: Record<NewWhen, { label: string; button: string }> = {
	now: { label: "Now", button: "Start" },
	tonight: { label: "Tonight", button: "Add" },
	later: { label: "Later", button: "Add" },
};

function NewTask({
	asked,
	tasks,
	actions,
	onAdded,
	onClose,
}: {
	/** Changes with every press of New task, which puts the cursor here. */
	asked: number;
	tasks: TaskRows;
	actions: RowActions;
	onAdded: (key: string, when: NewWhen) => void;
	onClose: () => void;
}) {
	const box = useRef<HTMLTextAreaElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: each press focuses it
	useEffect(() => box.current?.focus(), [asked]);
	const createTask = useCreateTask(tasks, actions);
	const nightStart = useNextInLinePrompt((s) => s.offHours.start);
	const [value, setValue, markSent] = usePersistedDraft("simple-new-task");
	const [when, setWhen] = useState<NewWhen>("now");
	const create = () => {
		const key = createTask(value, when);
		if (!key) return;
		markSent();
		onAdded(key, when);
	};
	const { text, change, submit, attach, saving, chips } = useAttachments({
		value,
		onChange: setValue,
		onSubmit: create,
	});
	const { data: skills } = electronTrpc.skills.list.useQuery();
	const skillMenu = useSkillMenu({
		textbox: box,
		text,
		skills,
		onChange: change,
	});
	const isEmpty = !value.trim() && !saving;
	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				submit();
			}}
			onDragOver={(e) => {
				if (e.dataTransfer.types.includes("Files")) e.preventDefault();
			}}
			onDrop={(e) => attach(e.dataTransfer.files, e)}
			onPaste={(e) => attach(e.clipboardData.files, e)}
			className="mx-4 mb-2 flex shrink-0 flex-col gap-2 rounded-lg border border-border bg-card grey:not-focus-within:border-input p-2.5 focus-within:border-primary/60"
		>
			<textarea
				ref={box}
				dir="auto"
				rows={2}
				aria-label="New task"
				placeholder="What should Odin do?"
				value={text}
				onChange={(e) => {
					change(e.target.value);
					skillMenu.onType();
				}}
				onBlur={skillMenu.onBlur}
				onKeyDown={(e) => {
					skillMenu.onKeyDown(e);
					if (e.defaultPrevented) return;
					if (e.key === "Escape") onClose();
					if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing)
						return;
					e.preventDefault();
					submit();
				}}
				className="max-h-[30vh] w-full resize-none bg-transparent text-[13px] leading-relaxed outline-none [field-sizing:content] placeholder:text-muted-foreground"
			/>
			{skillMenu.menu}
			{chips}
			<div className="flex flex-wrap items-center gap-2">
				<Segments
					label="When"
					value={when}
					onChange={setWhen}
					options={(Object.keys(NEW_WHEN) as NewWhen[]).map((id) => ({
						id,
						label: NEW_WHEN[id].label,
					}))}
				/>
				<Btn className="ml-auto" onClick={onClose}>
					Cancel
				</Btn>
				<Btn look="primary" type="submit" disabled={isEmpty}>
					{NEW_WHEN[when].button}
				</Btn>
			</div>
			<p className="text-[11px] text-muted-foreground">
				{when === "now"
					? "Odin starts now, and asks you when it needs something."
					: when === "tonight"
						? `Odin works on it from ${nightStart}. The result is here in the morning.`
						: "It waits under Later until you start it."}
			</p>
		</form>
	);
}
