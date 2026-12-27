import { cn } from "@odin/ui/utils";
import { type ReactNode, useEffect, useState } from "react";
import {
	LuArchive,
	LuBell,
	LuCircleCheck,
	LuExternalLink,
} from "react-icons/lu";
import { emojify } from "renderer/lib/emoji";
import { formatRelativeTime } from "renderer/lib/formatRelativeTime";
import { useDangerMode } from "renderer/stores/danger-mode";
import { openUrl } from "renderer/stores/in-app-browser";
import { type SimpleWhen, useSimpleMode } from "renderer/stores/simple-mode";
import { MetaOptionSelect } from "../all/MetaOptionSelect";
import type { TaskRows } from "../all/TaskTable";
import { useTaskMeta } from "../all/task-meta";
import { useTitleOverrides } from "../all/title-overrides";
import { dueLabel, dueTone, useReminders } from "../components/Reminders";
import { usePendingFocus } from "../hooks/usePendingFocus";
import { STATUS_LABEL } from "./simple-rows";
import { type StartWith, TaskHelpers } from "./TaskHelpers";
import { TaskTimeline, useVerdict } from "./TaskTimeline";
import { Btn, CONTROL, STATUS_COLOR } from "./ui";
import type { RowActions } from "./use-row-actions";
import type { SimpleRow } from "./use-simple-rows";

/** One task: its facts, its timeline, and what Odin can do for it. */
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
	const rename = useTitleOverrides((s) => s.rename);
	const setDue = useReminders((s) => s.setDue);
	const clearDue = useReminders((s) => s.clear);
	const project = useTaskMeta((s) => s.projects[row.key] ?? "");
	const setProject = useTaskMeta((s) => s.setProject);
	const title = emojify(row.title);
	const verdict = useVerdict(row);
	const [picked, setPicked] = useState<StartWith | null>(null);
	// Odin's own suggestion until you touch a switch.
	const startWith = picked ?? {
		autopilot: verdict?.alone ?? false,
		onHost: undefined,
	};

	// Odin keeps a session on screen where it is while you type in it.
	const paneId = pane?.id ?? null;
	useEffect(() => {
		usePendingFocus.getState().setShown(paneId);
		return () => usePendingFocus.getState().setShown(null);
	}, [paneId]);

	const helpers = (
		<TaskHelpers
			row={row}
			actions={actions}
			startWith={startWith}
			onStartWith={setPicked}
		/>
	);

	return (
		<div className="h-full overflow-y-auto">
			<div className="mx-auto flex w-full max-w-[860px] flex-col gap-4 px-6 pt-6 pb-8">
				<header className="flex shrink-0 items-start gap-3">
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
							className="-mx-2 max-h-40 min-w-0 flex-1 resize-none rounded-[9px] bg-transparent px-2 py-1 text-[21px] font-bold leading-[1.3] outline-none [field-sizing:content] hover:bg-secondary focus:bg-secondary"
						/>
					) : (
						<h2
							dir="auto"
							className="min-w-0 flex-1 py-1 text-[21px] font-bold leading-[1.3]"
						>
							{title}
						</h2>
					)}
					{row.url && (
						<button
							type="button"
							onClick={() => row.url && openUrl(row.url)}
							className={cn(CONTROL, "bg-link/15 text-link hover:bg-link/25")}
						>
							{row.source}
							<LuExternalLink className="size-3.5" aria-hidden />
						</button>
					)}
				</header>

				<div className="flex shrink-0 flex-wrap items-center gap-2">
					<label className={cn(CONTROL, "border border-input pr-1.5")}>
						<span className="font-medium text-muted-foreground">When</span>
						<select
							value={row.place}
							onChange={(e) =>
								actions.setWhen([row], e.target.value as SimpleWhen)
							}
							className="h-full bg-transparent pr-1 font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring [&>option]:bg-popover"
						>
							<option value="now">Now</option>
							<option value="today">Today</option>
							<option value="later">Later</option>
							{row.place === "tonight" && (
								<option value="tonight" disabled>
									Tonight
								</option>
							)}
						</select>
					</label>
					<label className={cn(CONTROL, "bg-secondary")}>
						<LuBell className="size-3.5" aria-hidden />
						Remind me
						<input
							type="date"
							aria-label="Remind me on"
							value={row.due ?? ""}
							onChange={(e) =>
								e.target.value
									? setDue(row.key, e.target.value, row.title)
									: clearDue(row.key)
							}
							className="bg-transparent text-[13px] font-medium text-soft-foreground outline-none"
						/>
					</label>
					<Btn onClick={() => actions.done([row])}>
						<LuCircleCheck className="size-4" aria-hidden />
						Mark as done
					</Btn>
					<Btn onClick={() => actions.archive([row])}>
						<LuArchive className="size-3.5" aria-hidden />
						Archive
					</Btn>
				</div>

				<div className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-2 text-[14px]">
					<span className="flex items-center gap-2 font-semibold">
						<span
							aria-hidden
							className="size-2 rounded-full"
							style={{ background: STATUS_COLOR[row.status] }}
						/>
						{STATUS_LABEL[row.status]}
					</span>
					{item && (
						<Fact label="Project">
							<MetaOptionSelect
								kind="project"
								value={project}
								empty={<option value="">None</option>}
								onChange={(id) => setProject(row.key, id || null)}
								inputClassName="w-32 rounded bg-secondary px-1.5 outline-none"
								select={(value, onChange, options) => (
									<select
										aria-label="Project"
										value={value}
										onChange={(e) => onChange(e.target.value)}
										className="max-w-40 bg-transparent font-semibold underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring [&_option]:bg-popover"
									>
										{options}
									</select>
								)}
							/>
						</Fact>
					)}
					{row.due && (
						<Fact label="Due">
							<span
								className={cn(
									dueTone(row.due, Date.now()) === "overdue" && "text-danger",
								)}
							>
								{dueLabel(row.due, Date.now())}
							</span>
						</Fact>
					)}
					{row.at > 0 && (
						<Fact label="Updated">{formatRelativeTime(row.at)}</Fact>
					)}
					{row.person && <Fact label="With">{row.person}</Fact>}
				</div>

				{pane && helpers}
				<TaskTimeline
					row={row}
					tasks={tasks}
					actions={actions}
					startWith={startWith}
					onStart={async (note) => {
						if (!item) return;
						const started = await tasks.start(item, undefined, {
							guidelines: note,
							images: [],
							onHost: startWith.onHost,
						});
						if (!started.ok) return;
						if (startWith.autopilot)
							useDangerMode.getState().toggle(started.paneId, true);
						useSimpleMode.getState().setWhen(row.key, "today");
					}}
				/>
				{!pane && helpers}
			</div>
		</div>
	);
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
	return (
		<span className="flex items-center gap-1.5 text-muted-foreground">
			{label}
			<span className="font-semibold text-foreground">{children}</span>
		</span>
	);
}
