import { cn } from "@odin/ui/utils";
import { type ReactNode, useEffect, useState } from "react";
import { LuCheck, LuExternalLink, LuStar } from "react-icons/lu";
import { emojify } from "renderer/lib/emoji";
import { formatRelativeTime } from "renderer/lib/formatRelativeTime";
import { openUrl } from "renderer/stores/in-app-browser";
import type { AllItem } from "../all/all-items";
import { MetaOptionSelect, useMetaOptions } from "../all/MetaOptionSelect";
import { OWN_PRIORITIES, SOURCE_PRIORITIES } from "../all/TaskSidePanel";
import type { TaskRows } from "../all/TaskTable";
import { useTaskMeta } from "../all/task-meta";
import { useTitleOverrides } from "../all/title-overrides";
import { useTeammate } from "../components/PersonChip";
import { DueChip } from "../components/Reminders";
import { Face } from "../components/TeammateFaces";
import { sessionIdOf, sessionIdsOn, useShowOnScreen } from "../hooks/on-screen";
import { useDone } from "../hooks/useDone";
import { priorityOf, useOdinTasks } from "../hooks/useOdinTasks";
import { usePendingFocus } from "../hooks/usePendingFocus";
import { RemoteCloud } from "./RemoteCloud";
import { type SimpleStatus, STATUS_LABEL, sourceRating } from "./simple-rows";
import { startTask } from "./start-task";
import { TaskBrief } from "./TaskBrief";
import {
	AboutTask,
	SourceFacts,
	type TaskContext,
	useTaskContext,
} from "./TaskContext";
import { TaskHelpers } from "./TaskHelpers";
import { TaskTimeline } from "./TaskTimeline";
import { Btn, FIELD } from "./ui";
import type { RowActions } from "./use-row-actions";
import type { SimpleRow } from "./use-simple-rows";
import { WhenMenu } from "./WhenMenu";

/** One task: its name and facts, what Odin can do for it, and its timeline. */
export function TaskPane({
	row,
	parent,
	onParent,
	tasks,
	actions,
	onBack,
}: {
	row: SimpleRow;
	/** The task whose session started this one. */
	parent?: SimpleRow;
	onParent: (key: string) => void;
	tasks: TaskRows;
	actions: RowActions;
	onBack: () => void;
}) {
	const { item, pane } = row;
	// Huginn answers about the task that is open.
	useShowOnScreen({
		kind: item ? "task" : "session",
		title: row.title,
		item,
		sessionId: item || !pane ? undefined : (sessionIdOf(pane) ?? pane.id),
		sessionIds: item && sessionIdsOn(item),
	});
	const rename = useTitleOverrides((s) => s.rename);
	const title = emojify(row.title);
	const [onHost, setOnHost] = useState<boolean>();
	const context = useTaskContext(row);

	// Odin keeps a session on screen where it is while you type in it.
	const paneId = pane?.id ?? null;
	useEffect(() => {
		usePendingFocus.getState().setShown(paneId);
		return () => usePendingFocus.getState().setShown(null);
	}, [paneId]);

	return (
		<article className="@container h-full min-w-0">
			{/* With room to spare, its facts are a panel beside the timeline. */}
			<div className="flex h-full flex-col @min-[1060px]:grid @min-[1060px]:grid-cols-[minmax(0,1200px)_300px] @min-[1060px]:grid-rows-[auto_minmax(0,1fr)]">
				<header className="shrink-0 space-y-3 px-6 pt-5 pb-3 @min-[1060px]:col-span-2 @min-[1060px]:pb-1">
					{parent && (
						<button
							type="button"
							onClick={() => onParent(parent.key)}
							className="mb-1 flex max-w-full gap-1 text-[12px] text-muted-foreground outline-none hover:text-foreground focus-visible:underline"
						>
							<span className="shrink-0">Part of</span>
							<span dir="auto" className="truncate font-medium">
								{emojify(parent.title)}
							</span>
						</button>
					)}
					<div className="flex flex-wrap items-start gap-3">
						<Btn className="md:hidden" onClick={onBack}>
							Back
						</Btn>
						{item ? (
							<textarea
								key={`${row.key}:${row.title}`}
								aria-label="Task name"
								dir="auto"
								rows={1}
								defaultValue={title}
								onKeyDown={(e) => {
									if (e.key === "Escape") e.currentTarget.value = title;
									if (e.key === "Enter" || e.key === "Escape") {
										e.preventDefault();
										e.currentTarget.blur();
									}
								}}
								onBlur={(e) => {
									const next = e.currentTarget.value.trim();
									if (next !== title) rename(row.key, next);
								}}
								className={cn(
									TITLE,
									"-mx-1.5 block max-h-40 resize-none rounded-[6px] bg-transparent px-1.5 text-foreground outline-none [field-sizing:content] hover:bg-secondary focus:bg-secondary",
								)}
							/>
						) : (
							<h2 dir="auto" className={TITLE}>
								{title}
							</h2>
						)}
						{row.url && (
							<Btn
								className="mt-0.5"
								onClick={() => row.url && openUrl(row.url)}
							>
								Open in {row.source}
								<LuExternalLink className="size-3" aria-hidden />
							</Btn>
						)}
					</div>
					<div className="flex flex-wrap items-center gap-2">
						{row.closed ? (
							<Closed row={row} />
						) : (
							<>
								<WhenMenu row={row} actions={actions} />
								<Btn
									aria-pressed={!!row.starred}
									title="Starred tasks are at the top of their group"
									onClick={() => actions.star([row], !row.starred)}
								>
									<LuStar
										className={cn(
											"size-3",
											row.starred && "fill-current text-attention",
										)}
										aria-hidden
									/>
									{row.starred ? "Starred" : "Star"}
								</Btn>
								<Btn look="done" onClick={() => actions.done([row])}>
									<LuCheck className="size-3" aria-hidden />
									Mark as done
								</Btn>
							</>
						)}
						<TaskHelpers
							row={row}
							actions={actions}
							onHost={onHost}
							onOnHost={setOnHost}
						/>
					</div>
				</header>
				<Facts row={row} context={context} />
				<TaskTimeline
					row={row}
					context={context}
					actions={actions}
					onStart={(note, autopilot) =>
						startTask(row, tasks, { autopilot, onHost }, note)
					}
				/>
			</div>
		</article>
	);
}

/** A finished task you looked up. One its own app closed has nothing to put back. */
function Closed({ row: { key, item } }: { row: SimpleRow }) {
	const { recent, undo } = useDone();
	return (
		<>
			<span className="flex items-center gap-1.5 text-[12px] font-semibold text-success-ink">
				<LuCheck className="size-3" aria-hidden />
				Done
			</span>
			{item && recent.some((row) => row.key === key) && (
				<Btn onClick={() => undo(item)}>Put back</Btn>
			)}
		</>
	);
}

const TITLE = "min-w-60 flex-1 text-[20px] leading-tight font-semibold";

export const STATUS_DOT: Record<SimpleStatus, string> = {
	needs: "bg-attention",
	review: "bg-success",
	progress: "bg-working",
	todo: "bg-muted-foreground",
};

/** The task in one line, or a panel when there is room: where it stands, what you can set on it, and who it is with. */
function Facts({ row, context }: { row: SimpleRow; context: TaskContext }) {
	const photo = useTeammate(row.person)?.photo;
	return (
		<div className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1.5 border-b border-border px-6 pb-4 text-[12px] @min-[1060px]:col-start-2 @min-[1060px]:row-start-2 @min-[1060px]:my-4 @min-[1060px]:mr-6 @min-[1060px]:flex-col @min-[1060px]:flex-nowrap @min-[1060px]:items-stretch @min-[1060px]:gap-y-3 @min-[1060px]:self-start @min-[1060px]:rounded-xl @min-[1060px]:border @min-[1060px]:bg-card/60 grey:@min-[1060px]:bg-card @min-[1060px]:p-4 @min-[1060px]:max-h-[calc(100%-2rem)] @min-[1060px]:overflow-y-auto">
			<dl className="contents">
				<dt className="sr-only">Status</dt>
				<dd className="flex items-center gap-1.5 font-medium">
					<span
						aria-hidden
						className={cn(
							"size-2 rounded-full",
							STATUS_DOT[row.closed ? "review" : row.status],
						)}
					/>
					{row.closed ? "Done" : STATUS_LABEL[row.status]}
				</dd>
				{row.item && <Details item={row.item} />}
				{row.at > 0 && <Fact name="Updated">{formatRelativeTime(row.at)}</Fact>}
				{row.pane && (row.pane.odinRemote || row.pane.odinLocalWhy) && (
					<Fact name="Runs on">
						{row.pane.odinRemote ? (
							<>
								<RemoteCloud className="size-3" />
								{row.pane.odinRemote}
							</>
						) : (
							<span title={row.pane.odinLocalWhy}>This computer</span>
						)}
					</Fact>
				)}
				{row.person && (
					<Fact name="With">
						<Face name={row.person} photo={photo} className="size-5" />
						{row.person}
					</Fact>
				)}
				{row.item && <SourceFacts item={row.item} />}
			</dl>
			{row.pane ? (
				<TaskBrief key={row.pane.id} pane={row.pane} />
			) : (
				<AboutTask context={context} />
			)}
		</div>
	);
}

/** Its due date, priority and, once you have one, project, each changed where it is read. */
function Details({ item }: { item: AllItem }) {
	const task = useOdinTasks((s) =>
		s.tasks.find((t) => `task:${t.id}` === item.key),
	);
	const priority = useTitleOverrides((s) => s.priorities[item.key] ?? "");
	const project = useTaskMeta((s) => s.projects[item.key] ?? "");
	const hasProjects = useMetaOptions("project").length > 0;
	return (
		<>
			<span className="[&_button]:text-[12px] [&_button]:opacity-100 @min-[1060px]:-ml-1.5">
				<DueChip
					itemKey={item.key}
					title={item.title}
					upstream={item.dueDate}
				/>
			</span>
			<Fact name="Priority">
				<select
					aria-label="Priority"
					value={task ? String(priorityOf(task)) : priority}
					onChange={(e) =>
						task
							? useOdinTasks
									.getState()
									.setPriority(task.id, Number(e.target.value))
							: useTitleOverrides
									.getState()
									.setPriority(item.key, e.target.value)
					}
					className={PICK}
				>
					{!task && <option value="">{sourceRating(item) ?? "None"}</option>}
					{(task ? OWN_PRIORITIES : SOURCE_PRIORITIES).map(([id, label]) => (
						<option key={id} value={id}>
							{label}
						</option>
					))}
				</select>
			</Fact>
			{hasProjects && (
				<Fact name="Project">
					<MetaOptionSelect
						kind="project"
						value={project}
						empty={<option value="">None</option>}
						onChange={(id) =>
							useTaskMeta.getState().setProject(item.key, id || null)
						}
						inputClassName={cn(FIELD, "w-[130px] px-2 py-0.5 text-[12px]")}
						select={(value, onChange, options) => (
							<select
								aria-label="Project"
								value={value}
								onChange={(e) => onChange(e.target.value)}
								className={PICK}
							>
								{options}
							</select>
						)}
					/>
				</Fact>
			)}
		</>
	);
}

/** Reads as text until you point at it. */
const PICK =
	"max-w-[160px] cursor-pointer [field-sizing:content] rounded-[6px] bg-transparent py-0.5 font-medium text-foreground outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring [&>option]:bg-popover";

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
	<div className="flex items-center gap-1.5 @min-[1060px]:justify-between">
		<dt className="text-muted-foreground">{name}</dt>
		<dd className="flex items-center gap-1.5 font-medium">{children}</dd>
	</div>
);
