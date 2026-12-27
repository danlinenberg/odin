import { Checkbox } from "@odin/ui/checkbox";
import { cn } from "@odin/ui/utils";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import {
	LuArchive,
	LuBot,
	LuChevronDown,
	LuCircleCheck,
	LuClipboardCheck,
	LuClock,
	LuExternalLink,
	LuListFilter,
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
import type { TaskRows } from "../all/TaskTable";
import { useTaskMeta } from "../all/task-meta";
import { useTeammate } from "../components/PersonChip";
import { dueLabel, dueTone } from "../components/Reminders";
import { Face } from "../components/TeammateFaces";
import { useReview } from "../hooks/useBacklogReview";
import { useDone } from "../hooks/useDone";
import { useMyTasks } from "../hooks/useOdinTasks";
import { Repeats } from "./Repeats";
import { groupsOf, type SimpleView } from "./simple-rows";
import { TaskPane } from "./TaskPane";
import { Btn, Empty, FIELD, Segments, STATUS_COLOR } from "./ui";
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
	const [filtering, setFiltering] = useState(false);
	const [source, setSource] = useState("");
	const [project, setProject] = useState("");
	const [folded, setFolded] = useState<Record<string, boolean>>({});
	const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
	const projects = useMetaOptions("project");
	const projectOf = useTaskMeta((s) => s.projects);
	const { recent, undo } = useDone();
	// Not useReviewRows().allDropped, which counts every task done since a sweep.
	const dropped = useReview((review) => review.dropped);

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
		<div className="flex h-full">
			<div
				className={cn(
					"flex h-full w-full shrink-0 flex-col border-r border-border md:w-[38%] md:min-w-[380px] md:max-w-[860px]",
					(selected || openTalk || open === "new") && "max-md:hidden",
				)}
			>
				<div className="flex shrink-0 flex-col gap-3 p-4 pb-2">
					<header className="flex items-center justify-between">
						<h1 className="text-[23px] font-bold">Tasks</h1>
						<Btn primary onClick={() => onOpen("new")}>
							<LuPlus className="size-4" aria-hidden />
							New task
						</Btn>
					</header>
					<input
						type="search"
						aria-label="Search tasks"
						placeholder="Search"
						value={find}
						onChange={(e) => setFind(e.target.value)}
						className={cn(FIELD, "h-[38px]")}
					/>
					<div className="flex items-start justify-between gap-2">
						<Segments
							label="What the list shows"
							value={view}
							onChange={(next) => {
								setView(next);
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
						<Btn
							aria-label="Filter"
							title="Filter"
							aria-expanded={filtering}
							onClick={() => setFiltering(!filtering)}
							className={cn((source || project) && "text-link")}
						>
							<LuListFilter className="size-4" aria-hidden />
						</Btn>
					</div>
					{filtering && (
						<div className="flex gap-2">
							<FilterSelect
								label="From"
								value={source}
								onChange={setSource}
								options={sources.map((id) => ({
									id,
									label: sourceName(id),
								}))}
							/>
							<FilterSelect
								label="Project"
								value={project}
								onChange={setProject}
								options={projects}
							/>
						</div>
					)}
				</div>

				<div className="min-h-0 flex-1 overflow-y-auto px-3 pb-6">
					{view === "today" && looksDone.length > 0 && (
						<div className="mt-2 flex flex-wrap items-center gap-2 rounded-[9px] border border-link/50 bg-link/10 px-3 py-2 text-[14px]">
							<span className="min-w-40 flex-1">
								{looksDone.length === 1
									? "Odin thinks 1 task is already done"
									: `Odin thinks ${looksDone.length} tasks are already done`}
							</span>
							{onlyClosable && (
								<Btn
									onClick={() => actions.done(looksDone)}
									className="h-[30px] px-2.5 text-[13px]"
								>
									Mark all as done
								</Btn>
							)}
							<Btn
								onClick={() => setClosable(!onlyClosable)}
								className="h-[30px] px-2.5 text-[13px]"
							>
								{onlyClosable ? "Show all tasks" : "Show"}
							</Btn>
						</div>
					)}
					{view === "repeats" && <Repeats />}
					{looseTalks.length > 0 && (
						<section className="mt-3">
							<h2 className="px-1 py-2 text-[15px] font-bold text-attention">
								Teammates' agents need you
							</h2>
							<ul className="overflow-hidden rounded-[9px]">
								{looseTalks.map((c) => (
									<li key={c.id}>
										<button
											type="button"
											aria-current={c === openTalk || undefined}
											onClick={() => onOpen({ talk: c.id })}
											className={cn(
												"flex w-full items-center gap-3 border-b border-l-4 border-border border-l-attention bg-card px-3 py-2.5 text-left outline-none hover:bg-secondary focus-visible:underline",
												c === openTalk && "bg-accent",
											)}
										>
											<LuBot
												className="size-4 shrink-0 text-muted-foreground"
												aria-hidden
											/>
											<span className="min-w-0">
												<span
													dir="auto"
													className="block truncate text-[15px] font-medium"
												>
													{topicOf(c)}
												</span>
												<span className="block truncate text-[14px] text-muted-foreground">
													{c.name}'s agent. {c.stage.label}
												</span>
											</span>
										</button>
									</li>
								))}
							</ul>
						</section>
					)}
					{groups.map((group) => (
						<section key={group.id} className="mt-3">
							<button
								type="button"
								aria-expanded={!folded[group.id]}
								onClick={() =>
									setFolded({ ...folded, [group.id]: !folded[group.id] })
								}
								className="flex w-full items-baseline gap-2 px-1 py-2 text-left text-[14px] text-muted-foreground"
							>
								<b
									className={cn(
										"text-[15px]",
										group.needsYou ? "text-attention" : "text-foreground",
									)}
								>
									{group.label}
								</b>
								<span className="tabular-nums">{group.rows.length}</span>
								<span className="min-w-0 flex-1 truncate">{group.hint}</span>
								<LuChevronDown
									aria-hidden
									className={cn(
										"size-4 self-center transition-transform",
										folded[group.id] && "-rotate-90",
									)}
								/>
							</button>
							{!folded[group.id] && (
								<ul className="overflow-hidden rounded-[9px]">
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
							className="group flex items-center gap-3 border-b border-border px-3 py-3"
						>
							<div className="min-w-0 flex-1">
								<p dir="auto" className="truncate text-[15px] font-medium">
									{emojify(row.title)}
								</p>
								<p className="truncate text-[14px] text-muted-foreground">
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
					<div className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border bg-popover p-3">
						<b className="mr-auto text-[14px]">{tickedRows.length} picked</b>
						<Btn onClick={onTicked(actions.done)}>Done</Btn>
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
	);
}

/** Room for the list and a task side by side (the md breakpoint). */
const isWide = () => window.matchMedia("(min-width: 768px)").matches;

/** Your own tasks have no app behind them. */
const sourceName = (source: string) =>
	source === "Tasks" ? "Added in Odin" : source;

function FilterSelect({
	label,
	value,
	onChange,
	options,
}: {
	label: string;
	value: string;
	onChange: (value: string) => void;
	options: { id: string; label: string }[];
}) {
	return (
		<label className="flex min-w-0 flex-1 items-center gap-2 rounded-[9px] bg-secondary px-3 text-[14px] text-muted-foreground">
			{label}
			<select
				value={value}
				onChange={(e) => onChange(e.target.value)}
				className="h-[34px] min-w-0 flex-1 bg-transparent font-semibold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring [&>option]:bg-popover"
			>
				<option value="">All</option>
				{options.map((option) => (
					<option key={option.id} value={option.id}>
						{option.label}
					</option>
				))}
			</select>
		</label>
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
	return (
		<li
			className={cn(
				"group relative flex items-center gap-3 border-b border-border border-l-4 bg-card pr-3 pl-3 last:border-b-0 [contain-intrinsic-size:auto_58px] [content-visibility:auto] hover:bg-secondary",
				selected && "bg-accent hover:bg-accent",
			)}
			style={{ borderLeftColor: STATUS_COLOR[row.status] }}
		>
			<span className="relative flex size-7 shrink-0 items-center justify-center">
				<span
					className={cn(
						"flex group-focus-within:invisible group-hover:invisible",
						anyTicked && "invisible",
					)}
				>
					<RowMark person={row.person} />
				</span>
				<Checkbox
					aria-label={`Pick ${title}`}
					checked={ticked}
					onCheckedChange={onTick}
					className={cn(
						"absolute border-input opacity-0 group-focus-within:opacity-100 group-hover:opacity-100",
						anyTicked && "opacity-100",
					)}
				/>
			</span>
			<button
				type="button"
				aria-current={selected || undefined}
				onClick={onOpen}
				className="min-w-0 flex-1 py-2.5 text-left outline-none focus-visible:underline"
			>
				<span className="flex items-baseline gap-3">
					<span
						dir="auto"
						className="min-w-0 flex-1 truncate text-[15px] font-medium"
					>
						{title}
					</span>
					{row.due && (
						<span
							className={cn(
								"shrink-0 text-[13px] font-medium text-muted-foreground group-hover:invisible",
								tone === "overdue" && "text-danger",
								tone === "today" && "text-attention",
							)}
						>
							{dueLabel(row.due, Date.now())}
						</span>
					)}
				</span>
				<span className="flex min-w-0 items-center gap-2 text-[14px] text-muted-foreground">
					{row.doneHint && (
						<span className="shrink-0 rounded-[5px] border border-link/60 px-1.5 text-[13px] font-medium text-link">
							Done?
						</span>
					)}
					<span dir="auto" className="min-w-0 truncate">
						{row.doneHint ?? (row.line || sourceName(row.source))}
					</span>
				</span>
			</button>
			<div className="absolute top-1/2 right-2 hidden -translate-y-1/2 gap-1 rounded-[9px] bg-inherit pl-2 group-focus-within:flex group-hover:flex">
				<QuickAction
					label="Mark as done"
					onClick={() => actions.done([row])}
					icon={<LuCircleCheck className="size-4" aria-hidden />}
				/>
				{row.place !== "later" && (
					<QuickAction
						label="Later"
						onClick={() => actions.setWhen([row], "later")}
						icon={<LuClock className="size-4" aria-hidden />}
					/>
				)}
				<QuickAction
					label="Archive"
					onClick={() => actions.archive([row])}
					icon={<LuArchive className="size-4" aria-hidden />}
				/>
			</div>
		</li>
	);
}

/** Who the task is with; one you added yourself has a clipboard. */
function RowMark({ person }: { person: string | null }) {
	const photo = useTeammate(person)?.photo;
	return person ? (
		<Face
			name={person}
			photo={photo}
			className="size-7 bg-accent text-[12px]"
		/>
	) : (
		<span className="flex size-7 items-center justify-center rounded-full bg-secondary text-muted-foreground">
			<LuClipboardCheck className="size-3.5" aria-hidden />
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
			className="flex size-[34px] items-center justify-center rounded-[9px] bg-accent text-foreground outline-none hover:bg-input focus-visible:ring-2 focus-visible:ring-ring"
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
		<div className="mx-auto flex max-w-[676px] flex-col gap-5 px-6 py-7">
			<h2 className="text-[21px] font-bold">New task</h2>
			<form
				onSubmit={(e) => {
					e.preventDefault();
					void create();
				}}
				className="flex flex-col gap-3 rounded-[14px] border border-input bg-card p-4"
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
					className="max-h-[50vh] w-full resize-none bg-transparent text-[15px] leading-[23px] outline-none [field-sizing:content] placeholder:text-muted-foreground"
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
						<Btn primary type="submit" disabled={!text.trim() || starting}>
							{starting ? "Starting..." : NEW_WHEN[when].button}
						</Btn>
					</div>
				</div>
			</form>
			<p className="text-[14px] text-muted-foreground">
				{when === "now"
					? "Odin starts working on it, and asks you when it needs something."
					: when === "tonight"
						? `Odin works on it from ${nightStart}. The result is here in the morning.`
						: "It waits under Later until you start it."}
			</p>
		</div>
	);
}
