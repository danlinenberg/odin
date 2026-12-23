import {
	DndContext,
	type DragEndEvent,
	DragOverlay,
	MouseSensor,
	useDraggable,
	useDroppable,
	useSensor,
	useSensors,
} from "@dnd-kit/core";
import { toast } from "@odin/ui/sonner";
import { cn } from "@odin/ui/utils";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useMemo, useState } from "react";
import {
	LuArrowLeft,
	LuFolderKanban,
	LuListPlus,
	LuPencil,
	LuTrash2,
	LuWandSparkles,
} from "react-icons/lu";
import { electronTrpc } from "renderer/lib/electron-trpc";
import type { AllItem } from "../../all/all-items";
import { ComposeTask } from "../../all/ComposeTask";
import { useMetaOptions } from "../../all/MetaOptionSelect";
import { TaskSidePanel } from "../../all/TaskSidePanel";
import {
	SOURCE_ICON,
	TABLE_LIST,
	TaskRow,
	TaskTableHeader,
	useTaskRows,
} from "../../all/TaskTable";
import { useTaskMeta } from "../../all/task-meta";
import { ROW_LINK_BUTTON } from "../../components/FeedChrome";
import { BUTTON } from "../../components/pill";
import { usePendingFocus } from "../../hooks/usePendingFocus";
import { AddTasksDialog } from "../AddTasksDialog";
import { deleteProject, fileUnder } from "../file-under";
import { LibraryList, useLibraryItems, useResourceProject } from "../library";
import { suggestedTasks } from "../suggested-tasks";
import { useProjectItems } from "../use-project-items";

export const Route = createFileRoute(
	"/_authenticated/_odin/projects/$projectId/",
)({
	component: ProjectPage,
});

const HEADER_BUTTON =
	"flex items-center gap-1.5 rounded-[7px] px-3 py-1.5 text-xs font-semibold";
/** A card in the area over the table: Assign here and Suggested. */
const PANEL =
	"rounded-[10px] bg-card/60 px-3 py-2 ring-1 ring-inset ring-border";
const PANEL_TITLE =
	"text-[11px] font-semibold uppercase tracking-[.06em] text-faint-foreground";

/**
 * One project: its open tasks in All's table, the finished ones listed under
 * them (Hide N done folds them away), a box that writes a new task straight into it, and Add existing tasks
 * to pick from what is already on your list. Suggested lists the open tasks
 * that look like they belong here, each with its own Add. Rename and Delete sit in the
 * header; deleting leaves the tasks on your list.
 */
function ProjectPage() {
	const { projectId } = Route.useParams();
	const navigate = useNavigate();
	const projects = useMetaOptions("project");
	const project = projects.find((p) => p.id === projectId);
	const projectOf = useTaskMeta((s) => s.projects);
	const { open, every, onBoard, sessions } = useProjectItems();
	const rows = useTaskRows();
	const now = Date.now();
	// A row opens in All's side panel here, beside the project's list.
	const [openKey, setOpenKey] = useState<string | null>(null);
	const toggleOpen = (key: string) => setOpenKey(key === openKey ? null : key);
	const [isAdding, setIsAdding] = useState(false);
	const library = useLibraryItems();
	const projectOfItem = useResourceProject();
	const resources = library.items.filter(
		(item) => projectOfItem(item) === projectId,
	);
	// Folding Suggested or the done list holds on every project, across restarts.
	const folds = useTaskMeta((s) => s.projectFolds);
	const toggleFold = useTaskMeta((s) => s.toggleProjectFold);
	const isDoneShown = !folds.includes("done");
	const isSuggestedShown = !folds.includes("suggested");
	const [draftName, setDraftName] = useState<string | null>(null);
	const items = useMemo(
		() => open.filter((item) => projectOf[item.key] === projectId),
		[open, projectOf, projectId],
	);
	const done = useMemo(
		() => every.filter((row) => row.done && projectOf[row.key] === projectId),
		[every, projectOf, projectId],
	);
	// Drag a row between the open list and the done list: Done, or Undo.
	const sensors = useSensors(
		useSensor(MouseSensor, { activationConstraint: { distance: 4 } }),
	);
	const [dragging, setDragging] = useState<AllItem | null>(null);
	const onDragEnd = ({ over }: DragEndEvent) => {
		const item = dragging;
		setDragging(null);
		if (!item || !over) return;
		const isDone = done.some((row) => row.key === item.key);
		if (over.id === "done" && !isDone) rows.finish(item);
		if (over.id === "open" && isDone) rows.undo(item);
	};
	const name = project?.label ?? "";
	// Run in the box: the task it wrote starts once its row is on the list.
	const [running, setRunning] = useState<string | null>(null);
	const toRun = running && items.find((item) => item.key === running);
	const { start } = rows;
	useEffect(() => {
		if (!toRun) return;
		setRunning(null);
		void start(toRun);
	}, [toRun, start]);
	const hiddenSuggested = useTaskMeta((s) => s.hiddenSuggested);
	const unfiled = useMemo(
		() => open.filter((item) => !(item.key in projectOf)),
		[open, projectOf],
	);
	const candidates = useMemo(() => {
		const hidden = new Set(hiddenSuggested);
		return unfiled.filter((item) => !hidden.has(`${projectId} ${item.key}`));
	}, [unfiled, hiddenSuggested, projectId]);
	// Hide takes a row off without another one taking its place: the list is
	// shorter by what you hid on this visit, and full again on the next one.
	const [hiddenBefore] = useState(() => new Set(hiddenSuggested));
	const limit =
		5 -
		hiddenSuggested.filter(
			(entry) => entry.startsWith(`${projectId} `) && !hiddenBefore.has(entry),
		).length;
	// By meaning, from a small model: it takes a few seconds and can fail, so
	// the word matches show at once and its picks go on top when they come.
	const related = electronTrpc.backlogReview.relatedToProject.useQuery(
		{
			name,
			inProject: [...items, ...done].map((task) => task.title),
			// Hidden rows too: Hide must not ask the model again and reorder the list.
			items: unfiled.map(({ key, title, context }) => ({
				key,
				title,
				context,
			})),
		},
		{
			enabled: !!name && candidates.length > 0,
			staleTime: Number.POSITIVE_INFINITY,
			retry: false,
			placeholderData: (previous) => previous,
		},
	);
	const suggested = useMemo(() => {
		const byKey = new Map(candidates.map((item) => [item.key, item]));
		const picked = (related.data ?? []).flatMap((key) => byKey.get(key) ?? []);
		return [
			...new Set([
				...picked,
				...suggestedTasks(name, [...items, ...done], candidates),
			]),
		].slice(0, Math.max(0, limit));
	}, [name, items, done, candidates, related.data, limit]);
	const openItem =
		[...items, ...done].find((item) => item.key === openKey) ?? null;

	const back = (
		<Link
			to="/projects"
			className="flex items-center gap-1 text-[12px] text-muted-foreground hover:text-foreground"
		>
			<LuArrowLeft className="size-3.5" aria-hidden />
			Library
		</Link>
	);
	if (!project)
		return (
			<div className="flex h-full flex-col items-center justify-center gap-3 text-[13px] text-muted-foreground">
				This project is not on the list any more.
				{back}
			</div>
		);

	const rename = () => {
		if (draftName === null) return;
		const { renameCustomOption } = useTaskMeta.getState();
		if (
			draftName.trim() !== project.label &&
			!renameCustomOption("project", project.id, draftName)
		)
			return toast.error("That name is empty, or another project has it");
		setDraftName(null);
	};
	const remove = () => {
		deleteProject(project.id);
		void navigate({ to: "/projects" });
	};

	return (
		<div className="flex h-full flex-col">
			<div className="flex items-center gap-3 border-b border-border px-[18px] py-3">
				{back}
				<span className="text-faint-foreground">/</span>
				<LuFolderKanban
					className="size-4 shrink-0 text-primary-ink"
					aria-hidden
				/>
				{draftName === null ? (
					<button
						type="button"
						title="Rename this project"
						onClick={() => setDraftName(project.label)}
						className="group flex min-w-0 items-center gap-1.5 text-[16px] font-semibold tracking-tight text-foreground"
					>
						<span className="truncate">{project.label}</span>
						<LuPencil
							className="size-3 shrink-0 text-muted-foreground opacity-0 group-hover:opacity-100"
							aria-hidden
						/>
					</button>
				) : (
					<input
						// Opened by the click on the name: take the typing.
						ref={(el) => el?.focus()}
						aria-label="Project name"
						value={draftName}
						maxLength={40}
						onChange={(event) => setDraftName(event.target.value)}
						onBlur={rename}
						onKeyDown={(event) => {
							if (event.key === "Enter") rename();
							if (event.key === "Escape") setDraftName(null);
						}}
						className="w-[240px] rounded-md border border-primary bg-card px-2 py-0.5 text-[16px] font-semibold text-foreground outline-none"
					/>
				)}
				<div
					className="h-1 w-24 shrink-0 overflow-hidden rounded-full bg-secondary"
					role="progressbar"
					aria-label="Tasks done"
					aria-valuemin={0}
					aria-valuemax={items.length + done.length}
					aria-valuenow={done.length}
				>
					<div
						className="h-full rounded-full bg-success transition-[width]"
						style={{
							width: `${(done.length / Math.max(1, items.length + done.length)) * 100}%`,
						}}
					/>
				</div>
				<span className="shrink-0 text-[12px] tabular-nums text-muted-foreground">
					{items.length} open · {done.length} done
				</span>
				<span className="flex-1" />
				<button
					type="button"
					title="Pick tasks already on your list, from any feed"
					aria-label="Add existing tasks"
					onClick={() => setIsAdding(true)}
					className={`${HEADER_BUTTON} ${BUTTON.primary}`}
				>
					<LuListPlus className="size-3.5" aria-hidden />
					Add existing tasks
				</button>
				<button
					type="button"
					title="Take this project off the list. Its tasks stay on your list."
					onClick={remove}
					className={`${HEADER_BUTTON} text-muted-foreground hover:bg-danger/10 hover:text-danger-ink`}
				>
					<LuTrash2 className="size-3.5" aria-hidden />
					Delete project
				</button>
			</div>

			<div className="flex flex-col gap-2 border-b border-border px-[18px] py-3">
				<ComposeTask
					draftKey={`project-box:${project.id}`}
					project={project.id}
					onRun={setRunning}
					placeholder={`New task in ${project.label}`}
				/>

				<AssignRule projectId={project.id} />

				{suggested.length > 0 && (
					<section aria-label="Suggested tasks" className={PANEL}>
						<h2
							title="Open tasks in no project that look like part of this project, by what they are about or by a shared word or ticket"
							className={cn(
								PANEL_TITLE,
								"flex items-center gap-2",
								isSuggestedShown && "mb-1",
							)}
						>
							Suggested
							<button
								type="button"
								aria-expanded={isSuggestedShown}
								onClick={() => toggleFold("suggested")}
								className="font-semibold normal-case tracking-normal text-muted-foreground hover:text-foreground"
							>
								{isSuggestedShown ? "Hide" : `Show ${suggested.length}`}
							</button>
						</h2>
						{isSuggestedShown &&
							suggested.map((item) => {
								const Icon = SOURCE_ICON[item.to];
								return (
									<div
										key={item.key}
										data-suggested-task={item.title}
										className="-mx-1.5 flex items-center gap-2.5 rounded-md px-1.5 py-1 hover:bg-accent/60"
									>
										{Icon && (
											<Icon
												className="size-3.5 shrink-0 text-muted-foreground"
												aria-label={item.source}
											/>
										)}
										<span className="min-w-0 flex-1 truncate text-[13px] text-foreground">
											{item.title}
										</span>
										<button
											type="button"
											aria-label={`Add "${item.title}" to ${project.label}`}
											onClick={() => fileUnder([item.key], project.id)}
											className={`shrink-0 rounded-[7px] px-2.5 py-0.5 text-[11px] font-semibold ${BUTTON.secondary}`}
										>
											Add
										</button>
										<button
											type="button"
											aria-label={`Hide "${item.title}" from ${project.label}'s suggestions`}
											onClick={() => {
												const entry = `${project.id} ${item.key}`;
												const { hideSuggested } = useTaskMeta.getState();
												hideSuggested(entry);
												toast.success(
													`Hidden from "${project.label}" suggestions`,
													{
														action: {
															label: "Undo",
															onClick: () => hideSuggested(entry, false),
														},
													},
												);
											}}
											className="shrink-0 rounded-[7px] px-2 py-0.5 text-[11px] font-semibold text-muted-foreground hover:text-foreground"
										>
											Hide
										</button>
									</div>
								);
							})}
					</section>
				)}
			</div>

			<div className="flex min-h-0 flex-1">
				<div className={TABLE_LIST}>
					{items.length === 0 && done.length === 0 ? (
						<div className="flex flex-col items-center gap-3 px-2 py-12 text-center text-xs text-muted-foreground">
							No tasks in this project yet. Write a new one above, or pick from
							the tasks already on your list.
							<button
								type="button"
								onClick={() => setIsAdding(true)}
								className={`${HEADER_BUTTON} ${BUTTON.secondary}`}
							>
								<LuListPlus className="size-3.5" aria-hidden />
								Add existing tasks
							</button>
						</div>
					) : (
						<TaskTableHeader />
					)}
					<DndContext
						sensors={sensors}
						onDragStart={({ active }) =>
							setDragging(
								[...items, ...done].find((row) => row.key === active.id) ??
									null,
							)
						}
						onDragEnd={onDragEnd}
						onDragCancel={() => setDragging(null)}
					>
						<DropZone id="open">
							{items.map((item) => (
								<DragRow key={item.key} id={item.key}>
									<TaskRow
										item={item}
										rows={rows}
										now={now}
										open={item.key === openKey}
										onOpen={() => toggleOpen(item.key)}
									/>
								</DragRow>
							))}
							{items.length === 0 && done.length > 0 && (
								<div className="px-2 py-6 text-center text-xs text-muted-foreground">
									Every task in this project is done.
								</div>
							)}
						</DropZone>
						<DropZone id="done">
							{done.length === 0 && dragging && (
								<div className="px-2 py-4 text-center text-xs text-muted-foreground">
									Drop here to mark it done
								</div>
							)}
							{done.length > 0 && (
								<button
									type="button"
									aria-expanded={isDoneShown}
									onClick={() => toggleFold("done")}
									className={`${ROW_LINK_BUTTON} mt-2 self-start px-3.5`}
								>
									{isDoneShown ? "Hide" : "Show"} {done.length} done
								</button>
							)}
							{isDoneShown &&
								done.map((item) => (
									<DragRow key={item.key} id={item.key}>
										<TaskRow
											item={item}
											rows={rows}
											now={now}
											done
											open={item.key === openKey}
											onOpen={() => toggleOpen(item.key)}
										/>
									</DragRow>
								))}
						</DropZone>
						<DragOverlay dropAnimation={null}>
							{dragging && (
								<div className="bg-background shadow-lg">
									<TaskRow
										item={dragging}
										rows={rows}
										now={now}
										done={done.some((row) => row.key === dragging.key)}
									/>
								</div>
							)}
						</DragOverlay>
					</DndContext>
					<div className="mt-6 border-t border-border" />
					<LibraryList
						title="Resources"
						hint="what this project's sessions published or named, and what you filed here"
						items={resources}
						loading={library.loading}
						project={project}
						pool={library.items}
						empty="None yet. Artifacts and Notion pages from this project's sessions show here, and so does anything you add: a link, or a search of Library."
					/>
				</div>
				{openItem && (
					<TaskSidePanel
						key={openItem.key}
						item={openItem}
						onGoTo={(paneId) => {
							usePendingFocus.getState().focus(paneId);
							void navigate({ to: "/board" });
						}}
						onClose={() => setOpenKey(null)}
						onOpenFeed={() => void navigate({ to: openItem.to })}
					/>
				)}
			</div>

			{isAdding && (
				<AddTasksDialog
					project={project}
					projects={projects}
					projectOf={projectOf}
					open={open}
					onBoard={onBoard}
					sessions={sessions}
					inProject={[...items, ...done]}
					onClose={() => setIsAdding(false)}
				/>
			)}
		</div>
	);
}

/**
 * "Assign here": the tasks you want in this project, in your words. Odin files
 * each open task in no project that fits it, now and as new ones arrive.
 */
function AssignRule({ projectId }: { projectId: string }) {
	const saved = useTaskMeta((s) => s.projectRules[projectId] ?? "");
	const [draft, setDraft] = useState(saved);
	useEffect(() => setDraft(saved), [saved]);
	const save = () => {
		if (draft.trim() === saved) return;
		useTaskMeta.getState().setProjectRule(projectId, draft);
		toast.success(
			draft.trim()
				? "Saved. Matching tasks get filed here as they come in"
				: "Assign here is off",
		);
	};
	return (
		<label className={cn(PANEL, "flex items-start gap-2")}>
			<span
				title="Tasks in no project that fit this get filed here on their own, the ones on your list now and each new one. A task you take out stays out."
				className={cn(PANEL_TITLE, "flex shrink-0 items-center gap-1.5 pt-1")}
			>
				<LuWandSparkles className="size-3.5 text-primary-ink" aria-hidden />
				Assign here
			</span>
			<textarea
				aria-label="Assign here"
				value={draft}
				maxLength={1000}
				rows={1}
				placeholder="Which tasks belong here, in your words - e.g. every PR in the billing repo and any ticket about invoices"
				onChange={(event) => setDraft(event.target.value)}
				onBlur={save}
				onKeyDown={(event) => {
					if (event.key === "Enter" && !event.shiftKey) {
						event.preventDefault();
						event.currentTarget.blur();
					}
					if (event.key === "Escape") setDraft(saved);
				}}
				className="field-sizing-content min-h-6 flex-1 resize-none rounded-md bg-transparent px-1.5 py-1 text-[13px] text-foreground outline-none placeholder:text-faint-foreground focus:bg-card focus:ring-1 focus:ring-primary"
			/>
		</label>
	);
}

/** A part of the list a row can be dropped on: open or done. */
function DropZone({ id, children }: { id: string; children: ReactNode }) {
	const { setNodeRef, isOver } = useDroppable({ id });
	return (
		<div
			ref={setNodeRef}
			className={cn("flex flex-col", isOver && "bg-primary/5")}
		>
			{children}
		</div>
	);
}

/** A row you can drag to the other list. */
function DragRow({ id, children }: { id: string; children: ReactNode }) {
	const { setNodeRef, attributes, listeners, isDragging } = useDraggable({
		id,
	});
	return (
		<div
			ref={setNodeRef}
			{...attributes}
			{...listeners}
			className={cn(isDragging && "opacity-40")}
		>
			{children}
		</div>
	);
}
