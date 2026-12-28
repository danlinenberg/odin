import { Checkbox } from "@odin/ui/checkbox";
import { cn } from "@odin/ui/utils";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
	LuArchive,
	LuCheck,
	LuChevronDown,
	LuChevronRight,
	LuCircleCheck,
	LuClipboardCheck,
	LuClock,
	LuExternalLink,
	LuMoon,
	LuPlus,
	LuRepeat,
	LuSun,
} from "react-icons/lu";
import { isHotkey } from "renderer/hotkeys";
import { emojify } from "renderer/lib/emoji";
import { formatRelativeTime } from "renderer/lib/formatRelativeTime";
import { openUrl } from "renderer/stores/in-app-browser";
import { useNextInLinePrompt } from "renderer/stores/next-in-line-prompt";
import { useSimpleMode } from "renderer/stores/simple-mode";
import { ConversationPane } from "../agent-talk/ConversationPane";
import { topicOf } from "../agent-talk/stage";
import { useAgentInbox } from "../agent-talk/use-agent-inbox";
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
import { useReview } from "../hooks/useBacklogReview";
import { useDone } from "../hooks/useDone";
import { useOdinFeeds } from "../hooks/useOdinFeeds";
import { useMyTasks } from "../hooks/useOdinTasks";
import { Repeats } from "./Repeats";
import { groupsOf, type SimpleView, STATUS_LABEL } from "./simple-rows";
import { TaskPane } from "./TaskPane";
import { Btn, Empty, Segments, STATUS_PILL } from "./ui";
import { type NewWhen, useCreateTask } from "./use-create-task";
import type { RowActions } from "./use-row-actions";
import type { SimpleRow } from "./use-simple-rows";

const VIEWS: { id: SimpleView; label: string; Icon: typeof LuSun }[] = [
	{ id: "today", label: "Today", Icon: LuSun },
	{ id: "tonight", label: "Tonight", Icon: LuMoon },
	{ id: "later", label: "Later", Icon: LuClock },
	{ id: "repeats", label: "Repeats", Icon: LuRepeat },
	{ id: "done", label: "Done", Icon: LuCircleCheck },
];

const NOTHING: Record<SimpleView, string> = {
	today: "Nothing for today.",
	tonight:
		"Nothing yet. Turn on Run tonight on a task, and Odin works on it while you sleep.",
	later: "Nothing put off for later.",
	repeats: "",
	done: "Nothing done yet.",
};

/** The most finished tasks one list draws. Search reaches the rest. */
const MAX_CLOSED = 100;

/** A task, a conversation between agents, or the box for a new task. */
export type OpenTask = { key: string } | { talk: string } | "new" | null;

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
	const [view, setView] = useState<SimpleView>("today");
	const [find, setFind] = useState("");
	const [source, setSource] = useState("");
	const [project, setProject] = useState("");
	const [folded, setFolded] = useState<Record<string, boolean>>({});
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

	const closed = useMemo(() => {
		const archived = new Set(dropped.map((row) => row.key));
		return [
			...recent
				.filter((row) => !archived.has(row.key))
				.map((row) => ({ ...row, note: "" })),
			...dropped.map((row) => ({
				...row,
				at: row.droppedAt,
				note: `Archived. ${row.evidence}`,
			})),
		].sort((a, b) => b.at - a.at);
	}, [recent, dropped]);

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
	const groups = groupsOf(shown, view);
	const finished = view === "done" ? closed.filter(matches) : null;
	const count = (id: SimpleView) =>
		id === "done"
			? closed.length
			: id === "repeats"
				? automations.filter((task) => !task.paused).length
				: groupsOf(rows, id).reduce((sum, group) => sum + group.rows.length, 0);
	const selected =
		open && open !== "new" && "key" in open
			? rows.find((row) => row.key === open.key)
			: null;
	// The first task is open from the start, and the next one after you close it.
	const first = groups[0]?.rows[0]?.key;
	const openKey = open && open !== "new" && "key" in open ? open.key : null;
	const wasOpen = useRef<string | null>(null);
	useEffect(() => {
		if (selected) {
			wasOpen.current = selected.key;
			return;
		}
		// One just added is not in the list yet: leave it open.
		const closed = openKey !== null && openKey === wasOpen.current;
		if ((open === null || closed) && first && isWide()) onOpen({ key: first });
	}, [selected, open, openKey, first, onOpen]);
	const openTalk =
		open && open !== "new" && "talk" in open
			? talks.find((c) => c.id === open.talk)
			: null;
	// One about a task you can open is on that task's timeline.
	const onTasks = new Set(
		rows.flatMap((row) => (row.pane ? [row.key, row.pane.id] : [row.key])),
	);
	const looseTalks =
		view === "today" && !onlyClosable
			? talks.filter(
					(c) =>
						c.stage.group === "needs" &&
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

	return (
		<div className="flex h-full flex-col">
			<div className="flex shrink-0 flex-wrap items-center gap-2.5 border-b border-border px-[18px] py-2.5">
				<h1 className="text-[13px] font-semibold text-foreground">Tasks</h1>
				<Segments
					label="What the list shows"
					value={view}
					onChange={(next) => {
						setView(next);
						// A narrow window shows the open task in the list's place.
						if (!isWide()) onOpen(null);
						setClosable(false);
						setTicked(new Set());
					}}
					options={VIEWS.map(({ id, label, Icon }) => ({
						id,
						count: count(id),
						label: (
							<>
								<Icon className="size-3.5" aria-hidden />
								{label}
							</>
						),
					}))}
				/>
				<div className="ml-auto flex flex-wrap items-center gap-2">
					<FeedSearch value={find} onChange={setFind} label="Search tasks" />
					{sources.length > 1 && (
						<FeedSelect value={source} onChange={setSource} title="From">
							<option value="">All sources</option>
							{sources.map((id) => (
								<option key={id} value={id}>
									{sourceName(id)}
								</option>
							))}
						</FeedSelect>
					)}
					{projects.length > 0 && (
						<FeedSelect value={project} onChange={setProject} title="Project">
							<option value="">All projects</option>
							{projects.map(({ id, label }) => (
								<option key={id} value={id}>
									{label}
								</option>
							))}
						</FeedSelect>
					)}
					<SyncButton syncing={syncingFeeds} onClick={() => void syncAll()} />
					<Btn look="primary" onClick={() => onOpen("new")}>
						<LuPlus className="size-3.5" aria-hidden />
						New task
					</Btn>
				</div>
			</div>
			<div className="flex min-h-0 flex-1">
				<div
					className={cn(
						"flex h-full w-full shrink-0 flex-col border-r border-border md:w-[360px]",
						(selected || openTalk || open === "new") && "max-md:hidden",
					)}
				>
					<div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
						{view === "today" && looksDone.length > 0 && (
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
						{view === "repeats" && <Repeats />}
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
									folded={!!folded[group.id]}
									onFold={() =>
										setFolded({ ...folded, [group.id]: !folded[group.id] })
									}
								/>
								{!folded[group.id] && (
									<ul>
										{group.rows.map((row) => (
											<TaskRow
												key={row.key}
												row={row}
												selected={row === selected}
												ticked={ticked.has(row.key)}
												anyTicked={tickedRows.length > 0}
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
						{finished?.slice(0, MAX_CLOSED).map((row) => (
							<div
								key={row.key}
								className="group flex items-center gap-2 rounded-lg px-2.5 py-2 hover:bg-accent/50"
							>
								<div className="min-w-0 flex-1">
									<p dir="auto" className="truncate text-[13px] font-semibold">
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
						{view !== "repeats" &&
							!looseTalks.length &&
							!groups.length &&
							!finished?.length && (
								<Empty>
									{words || source || project
										? "No task matches here."
										: NOTHING[view]}
								</Empty>
							)}
					</div>

					{tickedRows.length > 0 && (
						<div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border px-3 py-2.5">
							<b className="mr-auto text-[12px]">{tickedRows.length} picked</b>
							<Btn look="done" onClick={onTicked(actions.done)}>
								Done
							</Btn>
							<Btn onClick={onTicked((list) => actions.setWhen(list, "later"))}>
								Later
							</Btn>
							<Btn onClick={onTicked(actions.archive)}>Archive</Btn>
							<Btn onClick={() => setTicked(new Set())}>Cancel</Btn>
						</div>
					)}
				</div>

				<main
					className={cn(
						"h-full min-w-0 flex-1",
						!selected && !openTalk && open !== "new" && "max-md:hidden",
					)}
				>
					{open === "new" ? (
						<NewTask
							tasks={tasks}
							actions={actions}
							onClose={(key) => onOpen(key ? { key } : null)}
						/>
					) : selected ? (
						<TaskPane
							key={selected.key}
							row={selected}
							tasks={tasks}
							actions={actions}
							onBack={() => onOpen(null)}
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
						<Empty>Pick a task to see it here.</Empty>
					)}
				</main>
			</div>
		</div>
	);
}

/** Room for the list and a task side by side (the md breakpoint). */
const isWide = () => window.matchMedia("(min-width: 768px)").matches;

/** Your own tasks have no app behind them. */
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
	ticked,
	anyTicked,
	onTick,
	onOpen,
	actions,
}: {
	row: SimpleRow;
	selected: boolean;
	ticked: boolean;
	anyTicked: boolean;
	onTick: () => void;
	onOpen: () => void;
	actions: RowActions;
}) {
	const title = emojify(row.title);
	const tone = row.due && dueTone(row.due, Date.now());
	const Icon = (row.item && SOURCE_ICON[row.item.to]) || LuClipboardCheck;
	return (
		<li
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
						{row.due
							? dueLabel(row.due, Date.now())
							: row.at > 0 && formatRelativeTime(row.at)}
					</span>
				</span>
				<span
					dir="auto"
					className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-muted-foreground"
				>
					{row.doneHint ?? (row.line || sourceName(row.source))}
				</span>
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
			<div className="absolute top-1.5 right-2 hidden gap-0.5 rounded-[6px] bg-accent group-focus-within:flex group-hover:flex">
				<QuickAction
					label="Mark as done"
					onClick={() => actions.done([row])}
					icon={<LuCheck className="size-3.5" aria-hidden />}
				/>
				{row.place !== "later" && (
					<QuickAction
						label="Later"
						onClick={() => actions.setWhen([row], "later")}
						icon={<LuClock className="size-3.5" aria-hidden />}
					/>
				)}
				<QuickAction
					label="Archive"
					onClick={() => actions.archive([row])}
					icon={<LuArchive className="size-3.5" aria-hidden />}
				/>
			</div>
		</li>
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
	now: { label: "Start now", button: "Start task" },
	tonight: { label: "Tonight", button: "Add to Tonight" },
	later: { label: "Later", button: "Add to Later" },
};

function NewTask({
	tasks,
	actions,
	onClose,
}: {
	tasks: TaskRows;
	actions: RowActions;
	onClose: (key?: string) => void;
}) {
	const createTask = useCreateTask(tasks, actions);
	const nightStart = useNextInLinePrompt((s) => s.offHours.start);
	const [text, setText] = useState("");
	const [when, setWhen] = useState<NewWhen>("now");
	const [starting, setStarting] = useState(false);
	const create = async () => {
		setStarting(when === "now");
		const key = await createTask(text, when);
		setStarting(false);
		if (key) onClose(key);
	};
	return (
		<div className="flex max-w-[720px] flex-col gap-3 px-6 py-4">
			<h2 className="text-[16px] font-semibold">New task</h2>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					void create();
				}}
				className="flex flex-col gap-3 rounded-lg border border-border bg-card p-3"
			>
				<textarea
					// biome-ignore lint/a11y/noAutofocus: the box only opens on New task, and typing is the next step
					autoFocus
					dir="auto"
					rows={5}
					aria-label="What needs doing?"
					placeholder="What needs doing?"
					value={text}
					onChange={(e) => setText(e.target.value)}
					onKeyDown={(e) => {
						if (isHotkey("SUBMIT", e.nativeEvent))
							e.currentTarget.form?.requestSubmit();
						if (e.key === "Escape" && !text.trim()) onClose();
					}}
					className="max-h-[50vh] w-full resize-none bg-transparent text-[13px] leading-relaxed outline-none [field-sizing:content] placeholder:text-muted-foreground"
				/>
				<div className="flex flex-wrap items-center justify-between gap-3">
					<Segments
						label="When"
						value={when}
						onChange={setWhen}
						options={(Object.keys(NEW_WHEN) as NewWhen[]).map((id) => ({
							id,
							label: NEW_WHEN[id].label,
						}))}
					/>
					<div className="flex gap-2">
						<Btn onClick={() => onClose()}>Cancel</Btn>
						<Btn
							look="primary"
							type="submit"
							disabled={!text.trim() || starting}
						>
							{starting ? "Starting..." : NEW_WHEN[when].button}
						</Btn>
					</div>
				</div>
			</form>
			<p className="text-[12px] text-muted-foreground">
				{when === "now"
					? "Odin starts working on it, and asks you when it needs something."
					: when === "tonight"
						? `Odin works on it from ${nightStart}. The result is here in the morning.`
						: "It waits under Later until you start it."}
			</p>
		</div>
	);
}
