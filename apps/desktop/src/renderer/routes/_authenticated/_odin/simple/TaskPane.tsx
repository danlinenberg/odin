import { cn } from "@odin/ui/utils";
import { useEffect, useState } from "react";
import { LuCheck, LuExternalLink } from "react-icons/lu";
import { emojify } from "renderer/lib/emoji";
import { formatRelativeTime } from "renderer/lib/formatRelativeTime";
import { useDangerMode } from "renderer/stores/danger-mode";
import { openUrl } from "renderer/stores/in-app-browser";
import { useSimpleMode } from "renderer/stores/simple-mode";
import type { TaskRows } from "../all/TaskTable";
import { useTitleOverrides } from "../all/title-overrides";
import { sessionIdOf, sessionIdsOn, useShowOnScreen } from "../hooks/on-screen";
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
						<Btn look="done" onClick={() => actions.done([row])}>
							<LuCheck className="size-3" aria-hidden />
							Mark as done
						</Btn>
					</div>
				</div>
				<TaskHelpers
					row={row}
					actions={actions}
					startWith={startWith}
					onStartWith={setPicked}
				/>
			</header>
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
		</article>
	);
}
