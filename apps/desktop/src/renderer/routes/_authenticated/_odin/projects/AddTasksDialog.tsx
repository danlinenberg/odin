import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@odin/ui/dialog";
import { useMemo, useState } from "react";
import type { AllItem } from "../all/all-items";
import { SOURCE_ICON } from "../all/TaskTable";
import type { MetaOption } from "../all/task-meta";
import { BUTTON } from "../components/pill";
import { fileUnder, sessionTitle, taskForSession } from "./file-under";

/** Rows drawn at once: past this, the search narrows it down. */
const SHOWN = 200;

/**
 * The open tasks that can still join `project`, narrowed by `search`: every
 * open row not in it already, matched on its title, where it came from, or the
 * name of its session on the board. The ones on the board come first, and a
 * row is listed once even when the list hands it over twice.
 */
export function addableTasks<
	T extends { key: string; title: string; source: string },
>(
	open: readonly T[],
	projectOf: Record<string, string>,
	project: string,
	search: string,
	onBoard: ReadonlyMap<string, string> = new Map(),
): T[] {
	const needle = search.trim().toLowerCase();
	const seen = new Set<string>();
	const matches = open.filter(
		(item) =>
			seen.size !== seen.add(item.key).size &&
			projectOf[item.key] !== project &&
			(!needle ||
				item.title.toLowerCase().includes(needle) ||
				item.source.toLowerCase().includes(needle) ||
				onBoard.get(item.key)?.toLowerCase().includes(needle)),
	);
	return [
		...matches.filter((item) => onBoard.has(item.key)),
		...matches.filter((item) => !onBoard.has(item.key)),
	];
}

/**
 * Pick tasks already on your list for a project: search, tick, add. A task in
 * another project says which, and moves here when you add it. A session
 * started on the board, not from a task, is listed too: adding it writes its
 * task, named after its card.
 */
export function AddTasksDialog({
	project,
	projects,
	projectOf,
	open,
	onBoard,
	sessions,
	inProject,
	onClose,
}: {
	project: MetaOption;
	projects: readonly MetaOption[];
	projectOf: Record<string, string>;
	open: readonly AllItem[];
	/** Rows with a live session, each with the session's name. */
	onBoard: ReadonlyMap<string, string>;
	/** Open sessions on the board with no task yet. */
	sessions: readonly Parameters<typeof taskForSession>[0][];
	/** The project's own rows, open and done: a search finds them too, so a task you look for here is not just missing. */
	inProject: readonly { key: string; title: string; done?: boolean }[];
	onClose: () => void;
}) {
	const [search, setSearch] = useState("");
	const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
	const { matches, board } = useMemo(() => {
		const loose = sessions.map((pane) => ({
			key: `pane:${pane.id}`,
			title: sessionTitle(pane),
			source: "Session",
			to: undefined,
		}));
		const rows: {
			key: string;
			title: string;
			source: string;
			to?: AllItem["to"];
		}[] = [...loose.filter((row) => row.title), ...open];
		// A session with no task is on the board under its own name.
		const board = new Map([
			...loose.map((row) => [row.key, row.title] as const),
			...onBoard,
		]);
		return {
			matches: addableTasks(rows, projectOf, project.id, search, board),
			board,
		};
	}, [open, sessions, projectOf, project.id, search, onBoard]);
	const needle = search.trim().toLowerCase();
	const here = needle
		? inProject.filter((row) => row.title.toLowerCase().includes(needle))
		: [];
	const toggle = (key: string) => {
		const next = new Set(picked);
		if (!next.delete(key)) next.add(key);
		setPicked(next);
	};
	const add = () => {
		const byPane = new Map(sessions.map((pane) => [`pane:${pane.id}`, pane]));
		fileUnder(
			[...picked].flatMap((key) => {
				const pane = byPane.get(key);
				return (pane ? taskForSession(pane) : key) ?? [];
			}),
			project.id,
		);
		onClose();
	};
	return (
		<Dialog open onOpenChange={(isOpen) => !isOpen && onClose()}>
			<DialogContent
				aria-label="Add existing tasks"
				className="flex max-h-[80vh] flex-col gap-3 sm:max-w-[640px]"
			>
				<DialogHeader>
					<DialogTitle>Add tasks to {project.label}</DialogTitle>
					<DialogDescription>
						Your open tasks, from every feed, and the sessions on the board,
						which come first. Tick the ones that belong to this project. A
						search also lists the tasks already in it, greyed out.
					</DialogDescription>
				</DialogHeader>
				<input
					autoFocus
					aria-label="Search tasks"
					placeholder="Search tasks"
					value={search}
					onChange={(event) => setSearch(event.target.value)}
					className="w-full rounded-md border border-border bg-card px-3 py-2 text-[13px] text-foreground outline-none focus-visible:border-primary"
				/>
				<div className="-mx-1 flex min-h-[160px] flex-1 flex-col overflow-y-auto">
					{matches.length === 0 && here.length === 0 && (
						<div className="px-2 py-8 text-center text-xs text-muted-foreground">
							{search.trim()
								? "No open task matches that"
								: "Every open task is in this project already"}
						</div>
					)}
					{matches.slice(0, SHOWN).map((item) => {
						const Icon = item.to && SOURCE_ICON[item.to];
						const other = projects.find((p) => p.id === projectOf[item.key]);
						const session = board.get(item.key);
						return (
							<label
								key={item.key}
								data-add-task={item.title}
								className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 hover:bg-accent/60"
							>
								<input
									type="checkbox"
									checked={picked.has(item.key)}
									onChange={() => toggle(item.key)}
									className="size-3.5 shrink-0 accent-primary"
								/>
								{Icon && (
									<Icon
										className="size-3.5 shrink-0 text-muted-foreground"
										aria-label={item.source}
									/>
								)}
								<span className="min-w-0 flex-1 truncate text-[13px] text-foreground">
									{item.title}
									{session && session !== item.title && (
										<span className="ml-2 text-muted-foreground">
											{session}
										</span>
									)}
								</span>
								{session != null && (
									<span className="shrink-0 rounded-full bg-primary/15 px-1.5 py-px text-[10px] font-medium text-primary">
										On board
									</span>
								)}
								{other && (
									<span className="shrink-0 text-[11px] text-muted-foreground">
										in {other.label}
									</span>
								)}
							</label>
						);
					})}
					{matches.length > SHOWN && (
						<div className="px-2 py-2 text-[11px] text-muted-foreground">
							{matches.length - SHOWN} more - search to narrow them down
						</div>
					)}
					{here.slice(0, SHOWN).map((row) => (
						<div
							key={row.key}
							data-in-project={row.title}
							className="flex items-center gap-2.5 px-2 py-1.5 text-[13px] text-muted-foreground"
						>
							<span className="min-w-0 flex-1 truncate">{row.title}</span>
							<span className="shrink-0 text-[11px]">
								{row.done ? "Done, in this project" : "In this project"}
							</span>
						</div>
					))}
				</div>
				<DialogFooter>
					<button
						type="button"
						disabled={picked.size === 0}
						onClick={add}
						className={`rounded-[7px] px-3.5 py-1.5 text-xs font-semibold disabled:opacity-40 ${BUTTON.primary}`}
					>
						{picked.size === 0
							? "Add tasks"
							: `Add ${picked.size} ${picked.size === 1 ? "task" : "tasks"}`}
					</button>
				</DialogFooter>
			</DialogContent>
		</Dialog>
	);
}
