import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { ComposeTask } from "../all/ComposeTask";
import { useMetaOptions } from "../all/MetaOptionSelect";
import {
	TABLE_LIST,
	TaskRow,
	TaskTableHeader,
	useTaskRows,
} from "../all/TaskTable";
import { useTaskMeta } from "../all/task-meta";
import { useAllItems, useSearchableItems } from "../all/use-all-items";
import { ROW_LINK_BUTTON } from "../components/FeedChrome";
import { projectSections } from "./project-sections";

export const Route = createFileRoute("/_authenticated/_odin/projects/")({
	component: ProjectsPage,
});

/**
 * Projects - work that takes several tasks, each project a section with its
 * open tasks from every feed. A task's project is the Project field in its
 * side panel (or under the box here while you write it); nothing is written
 * to the source. Rows are All's table; a title opens the task in All's panel.
 */
function ProjectsPage() {
	const projects = useMetaOptions("project");
	const projectOf = useTaskMeta((s) => s.projects);
	const addCustomOption = useTaskMeta((s) => s.addCustomOption);
	const removeCustomOption = useTaskMeta((s) => s.removeCustomOption);
	const open = useAllItems();
	const every = useSearchableItems();
	const rows = useTaskRows();
	const now = Date.now();
	const [name, setName] = useState("");
	const sections = useMemo(
		() => projectSections(projects, projectOf, open, every),
		[projects, projectOf, open, every],
	);

	return (
		<div className="flex h-full flex-col">
			<div className="flex items-center gap-2.5 border-b border-border px-[18px] py-2.5">
				<span className="text-[13px] font-semibold text-foreground">
					Projects
				</span>
				<span className="text-[12px] text-muted-foreground">
					work that takes several tasks, from any feed
				</span>
				<form
					className="ml-auto"
					onSubmit={(event) => {
						event.preventDefault();
						if (addCustomOption("project", name)) setName("");
					}}
				>
					<input
						aria-label="New project"
						placeholder="New project, Enter to add"
						value={name}
						maxLength={40}
						onChange={(event) => setName(event.target.value)}
						className="w-[200px] rounded-full border border-border bg-card px-2.5 py-1 text-[12px] text-foreground outline-none focus-visible:border-primary"
					/>
				</form>
			</div>

			<div className="border-b border-border px-[18px] py-2">
				<ComposeTask draftKey="projects-box" fields />
			</div>

			<div className={TABLE_LIST}>
				{sections.length === 0 ? (
					<div className="px-2 py-8 text-center text-xs text-muted-foreground">
						No projects yet - name one above, then set Project on a task: under
						the box here, or in any task's side panel.
					</div>
				) : (
					<TaskTableHeader />
				)}
				{sections.map((section) => (
					<section key={section.id} aria-label={section.label}>
						<div className="flex items-center gap-2.5 border-b border-border bg-secondary/40 px-3.5 py-1.5">
							<span className="text-[13px] font-semibold text-foreground">
								{section.label}
							</span>
							<span className="text-[12px] text-muted-foreground">
								{section.items.length} open
								{section.done > 0 && ` · ${section.done} done`}
							</span>
							{section.items.length === 0 && (
								<button
									type="button"
									title="Take this project off the list"
									onClick={() => removeCustomOption("project", section.id)}
									className={`${ROW_LINK_BUTTON} ml-auto`}
								>
									Remove
								</button>
							)}
						</div>
						{section.items.map((item) => (
							<TaskRow key={item.key} item={item} rows={rows} now={now} />
						))}
					</section>
				))}
			</div>
		</div>
	);
}
