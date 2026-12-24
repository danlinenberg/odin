import { cn } from "@odin/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useRowPreview } from "../all/row-preview";
import { useTaskRows } from "../all/TaskTable";
import { useTaskMeta } from "../all/task-meta";
import { useAllItems } from "../all/use-all-items";
import { ROW_START_BUTTON } from "../components/FeedChrome";
import { useQuietStart } from "../components/GettingStarted";
import { effectiveDue, isDue, useReminders } from "../components/Reminders";
import { useDone } from "../hooks/useDone";
import { BOARD_COLUMN_MIN_W } from "./NextInLine";
import { toDoList } from "./to-do-list";

/**
 * The tasks to start next, first on the board, so a task has one home from
 * written down to done. A short list: Tasks stays the full inbox behind it.
 */
export function ToDoColumn({
	children,
}: {
	/** In its place when every task is started or done. */
	children?: ReactNode;
}) {
	const navigate = useNavigate();
	const { isDone } = useDone();
	const { livePaneFor, start, isLaunching, readingKeys } = useTaskRows(
		undefined,
		true,
	);
	const togglePreview = useRowPreview((s) => s.toggle);
	const openKey = useRowPreview((s) => s.item?.key);
	const { quiet } = useQuietStart();
	const reminders = useReminders((s) => s.reminders);
	const queue = useTaskMeta((s) => s.queue);
	const parked = useTaskMeta((s) => s.waiting);
	const open = useAllItems().filter(
		(item) => !isDone(item) && !livePaneFor(item),
	);
	const now = Date.now();
	const { shown, more } = toDoList(open, {
		queue,
		isParked: (key) => !!parked[key],
		isDue: (item) =>
			isDue(effectiveDue(item.key, reminders, item.dueDate), now),
		isReading: (key) => readingKeys.has(key),
		now,
		all: quiet,
	});
	if (open.length === 0) return children;
	return (
		<section
			aria-label="To do"
			className={cn(
				BOARD_COLUMN_MIN_W,
				"relative flex max-w-[440px] flex-1 flex-col overflow-hidden rounded-xl border border-border bg-tertiary/85 bg-[linear-gradient(to_bottom,color-mix(in_oklab,var(--primary)_9%,transparent),transparent_160px)]",
			)}
		>
			<div className="flex items-center gap-2 px-3 py-2.5 text-xs font-semibold uppercase tracking-[.4px] text-soft-foreground">
				<span className="size-2 rounded-full bg-primary" />
				To do
				<span className="ml-auto rounded-[10px] bg-secondary px-2 font-medium">
					{shown.length}
				</span>
			</div>
			<div className="flex flex-col gap-2 overflow-y-auto px-2 pt-0.5 pb-2.5">
				{shown.map((item) => (
					<div
						key={item.key}
						className={cn(
							"flex items-start gap-2 rounded-[10px] border bg-card px-3 py-2.5",
							openKey === item.key ? "border-primary" : "border-border",
						)}
					>
						<button
							type="button"
							dir="auto"
							onClick={() => togglePreview(item)}
							className="min-w-0 flex-1 text-start"
						>
							<span className="line-clamp-2 text-[13px] font-semibold">
								{item.title}
							</span>
							{item.source !== "Tasks" && (
								<span className="text-[12px] text-muted-foreground">
									{item.source}
								</span>
							)}
						</button>
						<button
							type="button"
							disabled={isLaunching}
							onClick={() => void start(item)}
							className={cn(ROW_START_BUTTON, "shrink-0")}
						>
							Start
						</button>
					</div>
				))}
				{more > 0 && (
					<button
						type="button"
						onClick={() => navigate({ to: "/all" })}
						className="py-1 text-[12px] font-semibold text-muted-foreground hover:text-foreground"
					>
						{more} more in Tasks
					</button>
				)}
			</div>
		</section>
	);
}
