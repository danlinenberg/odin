import { cn } from "@odin/ui/utils";
import { type ReactNode, useEffect, useState } from "react";
import { LuCheck, LuExternalLink } from "react-icons/lu";
import { emojify } from "renderer/lib/emoji";
import { formatRelativeTime } from "renderer/lib/formatRelativeTime";
import { openUrl } from "renderer/stores/in-app-browser";
import { useMetaOptions } from "../all/MetaOptionSelect";
import type { TaskRows } from "../all/TaskTable";
import { useTaskMeta } from "../all/task-meta";
import { useTitleOverrides } from "../all/title-overrides";
import { useTeammate } from "../components/PersonChip";
import { dueLabel } from "../components/Reminders";
import { Face } from "../components/TeammateFaces";
import { sessionIdOf, sessionIdsOn, useShowOnScreen } from "../hooks/on-screen";
import { usePendingFocus } from "../hooks/usePendingFocus";
import { type SimpleStatus, STATUS_LABEL } from "./simple-rows";
import { startTask } from "./start-task";
import { TaskHelpers } from "./TaskHelpers";
import { COLUMN, TaskTimeline } from "./TaskTimeline";
import { Btn } from "./ui";
import type { RowActions } from "./use-row-actions";
import type { SimpleRow } from "./use-simple-rows";
import { WhenMenu } from "./WhenMenu";

/** One task: its name and facts, what Odin can do for it, and its timeline. */
export function TaskPane({
	row,
	tasks,
	actions,
	onBack,
}: {
	row: SimpleRow;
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

	// Odin keeps a session on screen where it is while you type in it.
	const paneId = pane?.id ?? null;
	useEffect(() => {
		usePendingFocus.getState().setShown(paneId);
		return () => usePendingFocus.getState().setShown(null);
	}, [paneId]);

	return (
		<article className="flex h-full min-w-0 flex-col">
			<header className="shrink-0 border-b border-border px-6 pt-5 pb-4">
				<div className={cn(COLUMN, "space-y-3")}>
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
						<WhenMenu row={row} actions={actions} />
						<Btn look="done" onClick={() => actions.done([row])}>
							<LuCheck className="size-3" aria-hidden />
							Mark as done
						</Btn>
						<TaskHelpers
							row={row}
							actions={actions}
							onHost={onHost}
							onOnHost={setOnHost}
						/>
					</div>
					<Facts row={row} />
				</div>
			</header>
			<TaskTimeline
				row={row}
				tasks={tasks}
				actions={actions}
				onStart={(note, autopilot) =>
					startTask(row, tasks, { autopilot, onHost }, note)
				}
			/>
		</article>
	);
}

const TITLE = "min-w-60 flex-1 text-[20px] leading-tight font-semibold";

const DOT: Record<SimpleStatus, string> = {
	needs: "bg-attention",
	review: "bg-success",
	progress: "bg-working",
	todo: "bg-muted-foreground",
};

/** The task in one line: where it stands, its project, its dates and who it is with. */
function Facts({ row }: { row: SimpleRow }) {
	const projectId = useTaskMeta((s) => s.projects[row.key]);
	const project = useMetaOptions("project").find((p) => p.id === projectId);
	const photo = useTeammate(row.person)?.photo;
	return (
		<dl className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[12px]">
			<dt className="sr-only">Status</dt>
			<dd className="flex items-center gap-1.5 font-medium">
				<span
					aria-hidden
					className={cn("size-2 rounded-full", DOT[row.status])}
				/>
				{STATUS_LABEL[row.status]}
			</dd>
			{project && <Fact name="Project">{project.label}</Fact>}
			{row.due && <Fact name="Due">{dueLabel(row.due, Date.now())}</Fact>}
			{row.at > 0 && <Fact name="Updated">{formatRelativeTime(row.at)}</Fact>}
			{row.person && (
				<Fact name="With">
					<Face name={row.person} photo={photo} className="size-5" />
					{row.person}
				</Fact>
			)}
		</dl>
	);
}

const Fact = ({ name, children }: { name: string; children: ReactNode }) => (
	<div className="flex items-center gap-1.5">
		<dt className="text-muted-foreground">{name}</dt>
		<dd className="flex items-center gap-1.5 font-medium">{children}</dd>
	</div>
);
