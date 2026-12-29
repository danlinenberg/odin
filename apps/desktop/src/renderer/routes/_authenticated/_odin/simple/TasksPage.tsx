import { Checkbox } from "@odin/ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "@odin/ui/popover";
import { cn } from "@odin/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
	LuBan,
	LuCheck,
	LuChevronDown,
	LuChevronRight,
	LuClipboardCheck,
	LuExternalLink,
	LuListFilter,
} from "react-icons/lu";
import { emojify } from "renderer/lib/emoji";
import { formatRelativeTime } from "renderer/lib/formatRelativeTime";
import { openUrl } from "renderer/stores/in-app-browser";
import { useNextInLinePrompt } from "renderer/stores/next-in-line-prompt";
import { useSimpleMode } from "renderer/stores/simple-mode";
import { profileOf } from "shared/odin-profile";
import { ConversationPane } from "../agent-talk/ConversationPane";
import { topicOf } from "../agent-talk/stage";
import { useAgentInbox } from "../agent-talk/use-agent-inbox";
import { DropRules } from "../all/DropRules";
import { useDropRules } from "../all/drop-rules";
import { useMetaOptions } from "../all/MetaOptionSelect";
import { SOURCE_ICON, type TaskRows } from "../all/TaskTable";
import { useTaskMeta } from "../all/task-meta";
import { AGENT_TALK } from "../board/AgentTalkPanel";
import {
	FeedSearch,
	FeedSelect,
	ROW_ICON_BUTTON,
	SECTION_LABEL,
	SyncButton,
} from "../components/FeedChrome";
import { useTeammate } from "../components/PersonChip";
import { PILL } from "../components/pill";
import { dueLabel, dueTone } from "../components/Reminders";
import { Face, TeammateFaces } from "../components/TeammateFaces";
import { DROPPED_BY_HAND, useReview } from "../hooks/useBacklogReview";
import { useDone } from "../hooks/useDone";
import { useOdinFeeds } from "../hooks/useOdinFeeds";
import { useOdinProfile } from "../hooks/useOdinProfile";
import { useMyTasks, useOdinTasks } from "../hooks/useOdinTasks";
import { Repeats } from "./Repeats";
import { RowMenu } from "./RowMenu";
import { groupsOf, STATUS_LABEL, whoOf } from "./simple-rows";
import { TaskPane } from "./TaskPane";
import { Btn, Empty, Segments, STATUS_PILL } from "./ui";
import { type NewWhen, useCreateTask } from "./use-create-task";
import { canMerge, type RowActions } from "./use-row-actions";
import type { SimpleRow } from "./use-simple-rows";
import { TASK_DRAG, WeekView } from "./WeekView";
import { WhenMenu } from "./WhenMenu";

/** Folded until you open them: nothing in them asks for you today. */
const FOLDED = { later: true, repeating: true, done: true };

/** The most finished tasks one list draws. Search reaches the rest. */
const MAX_CLOSED = 100;

/** A task, a conversation between agents, or the next seven days (`from`: the task it was opened on, if any). */
export type OpenTask =
	| { key: string }
	| { talk: string }
	| { week: true; from?: string }
	| null;

const NEW_TASK_ID = "simple-new-task";

/** Puts the cursor in the box for a new task, which is above the list. */
export const focusNewTask = () => document.getElementById(NEW_TASK_ID)?.focus();

export function TasksPage({
	rows,
	tasks,
	actions,
	open,
	onOpen,
}: {
	rows: SimpleRow[];
	tasks: TaskRows;
	actions: RowActions;
	open: OpenTask;
	onOpen: (open: OpenTask) => void;
}) {
	const [find, setFind] = useState("");
	const [source, setSource] = useState("");
	const [project, setProject] = useState("");
	const [folded, setFolded] = useState<Record<string, boolean>>(FOLDED);
	const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
	const projects = useMetaOptions("project");
	const projectOf = useTaskMeta((s) => s.projects);
	const { recent, undo } = useDone();
	// Not useReviewRows().allDropped, which counts every task done since a sweep.
	const dropped = useReview((review) => review.dropped);

	const { syncAll, syncingFeeds } = useOdinFeeds();
	const [closable, setClosable] = useState(false);
	const { automations } = useMyTasks();
	const { rows: talks } = useAgentInbox(15_000);
	const asks = useSimpleMode((s) => s.asks);

	const { activeId } = useOdinProfile();
	const navigate = useNavigate();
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
	const groups = groupsOf(shown);
	// A search opens every group, so nothing it finds stays hidden.
	const isFolded = (id: string) => !words && !!folded[id];
	const fold = (id: string) => setFolded({ ...folded, [id]: !folded[id] });
	// A search looks in Done too.
	const finished = onlyClosable ? [] : closed.filter(matches);
	const selected =
		open && "key" in open ? rows.find((row) => row.key === open.key) : null;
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
	const openTalk =
		open && "talk" in open ? talks.find((c) => c.id === open.talk) : null;
	const isWeek = !!open && "week" in open;
	// One about a task you can open is on that task's timeline.
	const onTasks = new Set(
		rows.flatMap((row) => (row.pane ? [row.key, row.pane.id] : [row.key])),
	);
	const looseTalks = !onlyClosable
		? talks.filter(
				(c) =>
					c.stage.group === "needs" &&
					!source &&
					!project &&
					(!words || `${topicOf(c)} ${c.name}`.toLowerCase().includes(words)) &&
					!onTasks.has(c.paneId ?? "") &&
					!onTasks.has(asks[c.id] ?? ""),
			)
		: [];
	const tickedRows = rows.filter((row) => ticked.has(row.key));
	const onTicked = (act: (rows: SimpleRow[]) => void) => () => {
		act(tickedRows);
		setTicked(new Set());
	};
	const sources = [...new Set(rows.map((row) => row.source))].sort();
	const hasRules = useDropRules((s) => s.rules.length > 0);
	const sync = (
		<SyncButton syncing={syncingFeeds} onClick={() => void syncAll()} />
	);

	return (
		<div className="flex h-full flex-col">
			<h1 className="sr-only">Tasks</h1>
			<div className="flex min-h-0 flex-1">
				<div
					className={cn(
						"flex h-full w-full shrink-0 flex-col border-r border-border md:w-[360px]",
						(selected || openTalk || isWeek) && "max-md:hidden",
					)}
				>
					<NewTask
						tasks={tasks}
						actions={actions}
						onAdded={(key) => {
							// A search or a filter would leave the new task out of the list.
							setFind("");
							setSource("");
							setProject("");
							setClosable(false);
							onOpen({ key });
						}}
					/>
					<div className="flex shrink-0 items-center gap-2 px-2 py-1 [&>input]:w-0 [&>input]:min-w-0 [&>input]:flex-1">
						<FeedSearch value={find} onChange={setFind} label="Search tasks" />
						{sources.length > 1 || projects.length > 0 || hasRules ? (
							<Popover>
								<PopoverTrigger asChild>
									<Btn look={source || project ? "selected" : "secondary"}>
										<LuListFilter className="size-3" aria-hidden />
										{source ? sourceLabel(source) : "Filter"}
									</Btn>
								</PopoverTrigger>
								<PopoverContent
									align="end"
									className="flex w-64 flex-col items-start gap-3 p-3"
								>
									{sources.length > 1 && (
										<Segments
											label="Where tasks come from"
											value={source}
											onChange={setSource}
											options={[
												{ id: "", label: "All" },
												...sources.map((id) => ({
													id,
													label: sourceLabel(id),
													count: rows.filter((row) => row.source === id).length,
												})),
											]}
										/>
									)}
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
					{/* relative: keeps the rows' hidden checkboxes from stretching the page. */}
					<div className="relative min-h-0 flex-1 overflow-y-auto px-2 pb-2">
						{looksDone.length > 0 && (
							<div className="mt-2 flex flex-wrap items-center gap-1.5 rounded-lg border border-primary/40 bg-primary/10 px-2.5 py-2 text-[12px]">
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
						{looseTalks.length > 0 && (
							<section className="mb-3">
								<GroupHeading
									title="Teammates' agents need you"
									count={looseTalks.length}
									needsYou
								/>
								{looseTalks.map((c) => (
									<button
										key={c.id}
										type="button"
										aria-current={c === openTalk || undefined}
										onClick={() => onOpen({ talk: c.id })}
										className={cn(
											"block w-full rounded-lg px-2.5 py-2 text-left transition-colors",
											c === openTalk ? "bg-accent" : "hover:bg-accent/50",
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
											<span className={cn("-ml-0.5 truncate", AGENT_TALK.text)}>
												{c.name}
											</span>
										</span>
									</button>
								))}
							</section>
						)}
						{groups.map((group) => (
							<section key={group.id} className="mb-3">
								<GroupHeading
									title={group.label}
									hint={group.hint}
									count={group.rows.length}
									needsYou={group.needsYou}
									folded={isFolded(group.id)}
									onFold={() => fold(group.id)}
								/>
								{!isFolded(group.id) && (
									<ul>
										{group.rows.map((row) => (
											<TaskRow
												key={row.key}
												row={row}
												selected={row === selected}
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
												onOpen={() => onOpen({ key: row.key })}
												actions={actions}
											/>
										))}
									</ul>
								)}
							</section>
						))}
						{!looseTalks.length &&
							!groups.length &&
							!(words && finished.length) && (
								<Empty>
									{words || source || project
										? "No task matches here."
										: "Nothing to do. Add a task to start."}
								</Empty>
							)}
						{!onlyClosable && !words && (
							<section className="mb-3">
								<GroupHeading
									title="Repeating"
									hint="Odin starts these by itself, on their days"
									count={automations.filter((task) => !task.paused).length}
									needsYou={false}
									folded={isFolded("repeating")}
									onFold={() => fold("repeating")}
								/>
								{!isFolded("repeating") && <Repeats />}
							</section>
						)}
						{finished.length > 0 && (
							<GroupHeading
								title="Done"
								count={finished.length}
								needsYou={false}
								folded={isFolded("done")}
								onFold={() => fold("done")}
							/>
						)}
						{(isFolded("done") ? [] : finished.slice(0, MAX_CLOSED)).map(
							(row) => (
								<div
									key={row.key}
									className="group flex items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-accent/50"
								>
									<div className="min-w-0 flex-1">
										<p
											dir="auto"
											className="truncate text-[13px] font-semibold"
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
							),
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
							{canMerge(tickedRows) && (
								<Btn onClick={onTicked(actions.merge)}>Merge</Btn>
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
							key={selected.key}
							row={selected}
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
					) : (
						<Empty>
							{rows.length > 0 ? (
								"Pick a task to see it here."
							) : (
								<>
									Tasks from Slack, GitHub, Jira and others show here too.
									<Btn
										className="mx-auto mt-3 flex"
										onClick={() =>
											void navigate({ to: "/settings/connections" })
										}
									>
										Connect apps
									</Btn>
								</>
							)}
						</Empty>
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

const CHIP = "shrink-0 rounded-[5px] px-1.5 py-px font-medium";

/** A group's heading, like the ones on Tasks and Agent to agent. */
function GroupHeading({
	title,
	hint,
	count,
	needsYou,
	folded = false,
	onFold,
}: {
	title: string;
	hint?: string;
	count: number;
	needsYou: boolean;
	folded?: boolean;
	/** Left out: the group doesn't fold. */
	onFold?: () => void;
}) {
	const Chevron = folded ? LuChevronRight : LuChevronDown;
	return (
		<h2 className="sticky top-0 z-10 bg-background">
			<button
				type="button"
				disabled={!onFold}
				aria-expanded={!folded}
				aria-label={`${title}, ${count}`}
				title={hint}
				onClick={onFold}
				className={cn(
					SECTION_LABEL,
					"w-full gap-1.5 px-2.5 text-left enabled:hover:text-foreground",
				)}
			>
				{onFold && <Chevron className="size-3 shrink-0" aria-hidden />}
				{title}
				<span
					className={cn(
						"rounded-[10px] px-1.5 font-medium tracking-normal tabular-nums",
						needsYou ? PILL.attention : PILL.neutral,
					)}
				>
					{count}
				</span>
			</button>
		</h2>
	);
}

function TaskRow({
	row,
	selected,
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
	selected: boolean;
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
	const [whenOpen, setWhenOpen] = useState(false);
	const anyTicked = tickedRows.length > 0;
	const title = emojify(row.title);
	const tone = row.due && dueTone(row.due, Date.now());
	// A status says it all, unless there is more to say.
	const subline =
		row.doneHint ??
		(row.line || (row.status === "todo" && sourceName(row.source)));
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
					"group relative flex items-start gap-2 rounded-lg px-2.5 transition-colors [contain-intrinsic-size:auto_64px] [content-visibility:auto]",
					selected ? "bg-accent" : "hover:bg-accent/50",
				)}
			>
				<span className="relative mt-2.5 flex size-4 shrink-0 items-center justify-center text-muted-foreground">
					<Icon
						aria-hidden
						className={cn(
							"size-3.5 group-focus-within:invisible group-hover:invisible",
							anyTicked && "invisible",
						)}
					/>
					<Checkbox
						aria-label={`Pick ${title}`}
						checked={ticked}
						onCheckedChange={onTick}
						className={cn(
							"absolute opacity-0 group-focus-within:opacity-100 group-hover:opacity-100",
							anyTicked && "opacity-100",
						)}
					/>
				</span>
				<button
					type="button"
					aria-current={selected || undefined}
					onClick={onOpen}
					className="min-w-0 flex-1 py-2 text-left outline-none focus-visible:underline hover:bg-none!"
				>
					<span className="flex items-baseline gap-2">
						<span
							dir="auto"
							className="min-w-0 flex-1 truncate text-[13px] font-semibold text-foreground"
						>
							{title}
						</span>
						<span
							className={cn(
								"shrink-0 text-[11px] text-muted-foreground tabular-nums group-hover:invisible",
								tone === "overdue" && "font-semibold text-danger-ink",
								tone === "today" && "font-semibold text-attention-ink",
							)}
						>
							{whoOf(row)}
							{" · "}
							{row.due
								? dueLabel(row.due, Date.now())
								: row.at > 0 && formatRelativeTime(row.at)}
						</span>
					</span>
					{subline && (
						<span
							dir="auto"
							className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-muted-foreground"
						>
							{subline}
						</span>
					)}
					{(row.status !== "todo" || row.doneHint || row.person) && (
						<span className="mt-1.5 flex items-center gap-2 text-[11px]">
							{row.status !== "todo" && (
								<span className={cn(CHIP, STATUS_PILL[row.status])}>
									{STATUS_LABEL[row.status]}
								</span>
							)}
							{row.doneHint && (
								<span className={cn(CHIP, PILL.brand)}>Looks done</span>
							)}
							{row.person && <Person name={row.person} />}
						</span>
					)}
				</button>
				<div className="absolute top-1.5 right-2 hidden gap-0.5 rounded-[6px] bg-accent group-focus-within:flex group-hover:flex has-data-[state=open]:flex">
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

/** Who the task is with, their picture first. */
function Person({ name }: { name: string }) {
	const photo = useTeammate(name)?.photo;
	return (
		<span className="flex min-w-0 items-center gap-1 text-muted-foreground">
			<Face name={name} photo={photo} />
			<span className="truncate">{name}</span>
		</span>
	);
}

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

/** The box for a new task, small until you use it. */
function NewTask({
	tasks,
	actions,
	onAdded,
}: {
	tasks: TaskRows;
	actions: RowActions;
	onAdded: (key: string) => void;
}) {
	const createTask = useCreateTask(tasks, actions);
	const nightStart = useNextInLinePrompt((s) => s.offHours.start);
	const [text, setText] = useState("");
	const [when, setWhen] = useState<NewWhen>("now");
	const [starting, setStarting] = useState(false);
	const create = async () => {
		if (!text.trim() || starting) return;
		setStarting(true);
		try {
			const key = await createTask(text, when);
			if (!key) return;
			setText("");
			setWhen("now");
			onAdded(key);
		} finally {
			setStarting(false);
		}
	};
	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				void create();
			}}
			className="m-2 mb-1 flex shrink-0 flex-col gap-2 rounded-lg border border-border bg-card p-2.5 focus-within:border-primary/60"
		>
			<textarea
				id={NEW_TASK_ID}
				dir="auto"
				rows={1}
				aria-label="New task"
				placeholder="What should Odin do?"
				value={text}
				onChange={(e) => setText(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Escape") e.currentTarget.blur();
					if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing)
						return;
					e.preventDefault();
					void create();
				}}
				className="max-h-[30vh] w-full resize-none bg-transparent text-[13px] leading-relaxed outline-none [field-sizing:content] placeholder:text-muted-foreground"
			/>
			{text.trim() && (
				<>
					<div className="flex flex-wrap items-center justify-between gap-2">
						<Segments
							label="When"
							value={when}
							onChange={setWhen}
							options={(Object.keys(NEW_WHEN) as NewWhen[]).map((id) => ({
								id,
								label: NEW_WHEN[id].label,
							}))}
						/>
						<Btn look="primary" type="submit" disabled={starting}>
							{starting ? "Starting..." : NEW_WHEN[when].button}
						</Btn>
					</div>
					<p className="text-[11px] text-muted-foreground">
						{when === "now"
							? "Odin starts now, and asks you when it needs something."
							: when === "tonight"
								? `Odin works on it from ${nightStart}. The result is here in the morning.`
								: "It waits under Later until you start it."}
					</p>
				</>
			)}
		</form>
	);
}
