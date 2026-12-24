import { cn } from "@odin/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useRowPreview } from "../all/row-preview";
import { useTaskRows } from "../all/TaskTable";
import { useAllItems } from "../all/use-all-items";
import { ROW_START_BUTTON } from "../components/FeedChrome";
import { useDone } from "../hooks/useDone";
import { BOARD_COLUMN_MIN_W } from "./NextInLine";

/** Cards drawn at most: the rest are a click away in Tasks. */
const MAX_CARDS = 50;

/**
 * Tasks nobody started yet, first on a new user's board: a task has one home
 * from written down to done, not a list before it starts and a board after.
 */
export function ToDoColumn({
	children,
}: {
	/** In its place when every task is started or done. */
	children: ReactNode;
}) {
	const navigate = useNavigate();
	const { isDone } = useDone();
	const { livePaneFor, start, isLaunching } = useTaskRows(undefined, true);
	const togglePreview = useRowPreview((s) => s.toggle);
	const openKey = useRowPreview((s) => s.item?.key);
	const items = useAllItems().filter(
		(item) => !isDone(item) && !livePaneFor(item),
	);
	if (items.length === 0) return children;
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
					{items.length}
				</span>
			</div>
			<div className="flex flex-col gap-2 overflow-y-auto px-2 pt-0.5 pb-2.5">
				{items.slice(0, MAX_CARDS).map((item) => (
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
				{items.length > MAX_CARDS && (
					<button
						type="button"
						onClick={() => navigate({ to: "/all" })}
						className="py-1 text-[12px] font-semibold text-muted-foreground hover:text-foreground"
					>
						{items.length - MAX_CARDS} more in Tasks
					</button>
				)}
			</div>
		</section>
	);
}
