import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogCancel,
	AlertDialogContent,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@odin/ui/alert-dialog";
import { MyTodos } from "../board/SessionBrief";
import { useDoneGuard, withOpenTodos } from "../hooks/done-guard";
import { usePaneMeta } from "../hooks/usePaneMeta";

/**
 * Done pressed while My notes still has unticked to-dos, or the agent is
 * Working right now: the to-dos listed live so you can tick them here, and
 * the still-working sessions named, then Done anyway or Cancel. Mounted once
 * in the shell; guardDone opens it.
 */
export function OpenTodosDialog() {
	const pending = useDoneGuard((s) => s.pending);
	const close = useDoneGuard((s) => s.close);
	const todosByPane = usePaneMeta((s) => s.todosByPane);
	const sessions = pending?.sessions ?? [];
	const working = pending?.working ?? [];
	const stillOpen = withOpenTodos(sessions, todosByPane);
	const count = stillOpen.reduce(
		(n, s) => n + (todosByPane[s.paneId] ?? []).filter((t) => !t.done).length,
		0,
	);
	const what = pending?.what ?? "it";
	const title = count
		? `${count} to-do${count === 1 ? "" : "s"} still open in My notes`
		: working.length
			? working.length === 1
				? "A session is still working"
				: `${working.length} sessions are still working`
			: "Every to-do is ticked";
	const description = count
		? `Tick them off here, or finish ${what} anyway - unticked to-dos come back if you resume it from Done, on Tasks.`
		: working.length
			? `Done cuts the turn off. Wait for the agent, or finish ${what} anyway.`
			: `Nothing left open - Done finishes ${what}.`;
	const confirmLabel = count || working.length ? "Done anyway" : "Done";
	return (
		<AlertDialog open={!!pending} onOpenChange={(open) => !open && close()}>
			<AlertDialogContent className="max-w-[520px]">
				<AlertDialogHeader>
					<AlertDialogTitle>{title}</AlertDialogTitle>
					<AlertDialogDescription>{description}</AlertDialogDescription>
				</AlertDialogHeader>
				<div className="flex max-h-[50vh] flex-col gap-3 overflow-y-auto">
					{sessions.map((session) => (
						<div key={session.paneId} className="flex flex-col gap-1">
							{sessions.length > 1 && (
								<div className="truncate text-[11px] font-medium text-muted-foreground">
									{session.title}
								</div>
							)}
							<MyTodos paneId={session.paneId} />
						</div>
					))}
					{!sessions.length && working.length > 1 && (
						<ul className="flex flex-col gap-1 text-sm">
							{working.map((session) => (
								<li
									key={session.paneId}
									className="truncate text-muted-foreground"
								>
									{session.title}
								</li>
							))}
						</ul>
					)}
				</div>
				<AlertDialogFooter>
					<AlertDialogCancel>Cancel</AlertDialogCancel>
					<AlertDialogAction
						onClick={() => {
							const proceed = pending?.proceed;
							close();
							proceed?.();
						}}
					>
						{confirmLabel}
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialogContent>
		</AlertDialog>
	);
}
