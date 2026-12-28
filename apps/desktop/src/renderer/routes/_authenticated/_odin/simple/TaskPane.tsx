import { cn } from "@odin/ui/utils";
import { type ReactNode, useEffect, useState } from "react";
import { LuArchive, LuCheck, LuExternalLink } from "react-icons/lu";
import { emojify } from "renderer/lib/emoji";
import { formatRelativeTime } from "renderer/lib/formatRelativeTime";
import { useDangerMode } from "renderer/stores/danger-mode";
import { openUrl } from "renderer/stores/in-app-browser";
import { type SimpleWhen, useSimpleMode } from "renderer/stores/simple-mode";
import { MetaOptionSelect } from "../all/MetaOptionSelect";
import type { TaskRows } from "../all/TaskTable";
import { useTaskMeta } from "../all/task-meta";
import { useTitleOverrides } from "../all/title-overrides";
import { FeedSelect } from "../components/FeedChrome";
import { dueTone, useReminders } from "../components/Reminders";
import { usePendingFocus } from "../hooks/usePendingFocus";
import { STATUS_LABEL } from "./simple-rows";
import { type StartWith, TaskHelpers } from "./TaskHelpers";
import { TaskTimeline, useVerdict } from "./TaskTimeline";
import { Btn, STATUS_PILL } from "./ui";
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
		<article className="flex h-full min-w-0 flex-col">
			<header className="shrink-0 space-y-3 border-b border-border px-6 py-4">
				<div className="flex flex-wrap items-start gap-3">
					<div className="min-w-60 flex-1">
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
								className="-mx-1.5 block max-h-40 w-full resize-none rounded-[6px] bg-transparent px-1.5 text-[16px] font-semibold text-foreground outline-none [field-sizing:content] hover:bg-secondary focus:bg-secondary"
							/>
						) : (
							<h2 dir="auto" className="text-[16px] font-semibold">
								{title}
							</h2>
						)}
						<p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-muted-foreground">
							<span
								className={cn(
									"rounded-[5px] px-1.5 py-px text-[11px] font-medium",
									STATUS_PILL[row.status],
								)}
							>
								{STATUS_LABEL[row.status]}
							</span>
							{[
								row.person && `with ${row.person}`,
								row.at > 0 && `updated ${formatRelativeTime(row.at)}`,
							]
								.filter(Boolean)
								.join(" · ")}
						</p>
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<Btn className="md:hidden" onClick={onBack}>
							Back
						</Btn>
						{row.url && (
							<Btn onClick={() => row.url && openUrl(row.url)}>
								Open in {row.source}
								<LuExternalLink className="size-3" aria-hidden />
							</Btn>
						)}
						<Btn onClick={() => actions.archive([row])}>
							<LuArchive className="size-3" aria-hidden />
							Archive
						</Btn>
						<Btn look="done" onClick={() => actions.done([row])}>
							<LuCheck className="size-3" aria-hidden />
							Mark as done
						</Btn>
					</div>
				</div>
				<div className="flex flex-wrap items-end gap-x-3 gap-y-2">
					<Field label="When">
						<FeedSelect
							value={row.place}
							onChange={(when) => actions.setWhen([row], when as SimpleWhen)}
							title="When"
						>
							<option value="now">Now</option>
							<option value="today">Today</option>
							<option value="later">Later</option>
							{row.place === "tonight" && (
								<option value="tonight" disabled>
									Tonight
								</option>
							)}
						</FeedSelect>
					</Field>
					{item && (
						<Field label="Project">
							<MetaOptionSelect
								kind="project"
								value={project}
								empty={<option value="">No project</option>}
								onChange={(id) => setProject(row.key, id || null)}
								inputClassName="w-[180px] rounded-full border border-primary bg-card px-2.5 py-1 text-[12px] text-foreground outline-none"
								select={(value, onChange, options) => (
									<FeedSelect value={value} onChange={onChange} title="Project">
										{options}
									</FeedSelect>
								)}
							/>
						</Field>
					)}
					<Field label="Remind me">
						<input
							type="date"
							aria-label="Remind me on"
							value={row.due ?? ""}
							onChange={(e) =>
								e.target.value
									? setDue(row.key, e.target.value, row.title)
									: clearDue(row.key)
							}
							className={cn(
								"rounded-full border border-border bg-card px-2.5 py-[3px] text-[12px] text-muted-foreground outline-none focus:border-primary",
								row.due && "text-foreground",
								row.due &&
									dueTone(row.due, Date.now()) === "overdue" &&
									"text-danger-ink",
							)}
						/>
					</Field>
				</div>
				{pane && helpers}
			</header>
			<TaskTimeline
				row={row}
				tasks={tasks}
				actions={actions}
				startWith={startWith}
				helpers={pane ? null : helpers}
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
		</article>
	);
}

/** A field with its small name above it, as in Tasks' side panel. */
function Field({ label, children }: { label: string; children: ReactNode }) {
	return (
		<div className="flex flex-col">
			<span className="mb-0.5 select-none text-[11px] font-medium text-muted-foreground">
				{label}
			</span>
			{children}
		</div>
	);
}
