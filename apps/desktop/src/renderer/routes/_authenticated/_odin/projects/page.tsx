import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { LuFolderKanban, LuPlus } from "react-icons/lu";
import { useMetaOptions } from "../all/MetaOptionSelect";
import { useTaskMeta } from "../all/task-meta";
import { useAllItems, useSearchableItems } from "../all/use-all-items";
import { BUTTON } from "../components/pill";
import { useNewProject } from "./file-under";
import { projectSections } from "./project-sections";

export const Route = createFileRoute("/_authenticated/_odin/projects/")({
	component: ProjectsPage,
});

/** How many of a project's tasks a card lists before "+N more". */
const PREVIEW = 3;

/**
 * Projects - work that takes several tasks. One card per project: how far
 * along it is and its next few tasks. A card opens the project's own page,
 * where its tasks are listed, added and taken out.
 */
function ProjectsPage() {
	const projects = useMetaOptions("project");
	const projectOf = useTaskMeta((s) => s.projects);
	const open = useAllItems();
	const every = useSearchableItems();
	const sections = useMemo(
		() => projectSections(projects, projectOf, open, every),
		[projects, projectOf, open, every],
	);
	const newProject = (
		<button
			type="button"
			onClick={() => useNewProject.getState().open()}
			className={`flex items-center gap-1.5 rounded-[7px] px-3 py-1.5 text-xs font-semibold ${BUTTON.primary}`}
		>
			<LuPlus className="size-3.5" aria-hidden />
			New project
		</button>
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
				<span className="ml-auto">{sections.length > 0 && newProject}</span>
			</div>

			{sections.length === 0 ? (
				<div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
					<LuFolderKanban
						className="size-8 text-muted-foreground"
						aria-hidden
					/>
					<div className="text-[14px] font-semibold text-foreground">
						No projects yet
					</div>
					<div className="max-w-[380px] text-[12px] text-muted-foreground">
						A project keeps the tasks of one piece of work together, whatever
						feed they came from. Make one, then add tasks to it.
					</div>
					{newProject}
				</div>
			) : (
				<div className="grid flex-1 auto-rows-min grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3 overflow-y-auto p-[18px]">
					{sections.map((section) => {
						const total = section.items.length + section.done;
						return (
							<Link
								key={section.id}
								to="/projects/$projectId"
								params={{ projectId: section.id }}
								data-project-card={section.label}
								className="flex flex-col gap-2.5 rounded-[10px] border border-border bg-card p-3.5 text-left transition-colors hover:border-primary/60 hover:bg-accent/40"
							>
								<div className="flex items-center gap-2">
									<LuFolderKanban
										className="size-4 shrink-0 text-primary-ink"
										aria-hidden
									/>
									<span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-foreground">
										{section.label}
									</span>
								</div>
								<div
									className="h-1 overflow-hidden rounded-full bg-secondary"
									role="progressbar"
									aria-label="Tasks done"
									aria-valuemin={0}
									aria-valuemax={total}
									aria-valuenow={section.done}
								>
									<div
										className="h-full rounded-full bg-success"
										style={{
											width: `${total ? (section.done / total) * 100 : 0}%`,
										}}
									/>
								</div>
								<div className="text-[12px] text-muted-foreground">
									{section.items.length} open · {section.done} done
								</div>
								<ul className="flex flex-col gap-1">
									{section.items.slice(0, PREVIEW).map((item) => (
										<li
											key={item.key}
											className="truncate text-[12px] text-soft-foreground"
										>
											{item.title}
										</li>
									))}
									{section.items.length > PREVIEW && (
										<li className="text-[11px] text-muted-foreground">
											+{section.items.length - PREVIEW} more
										</li>
									)}
									{total === 0 && (
										<li className="text-[12px] text-muted-foreground">
											No tasks yet - open it to add some
										</li>
									)}
								</ul>
							</Link>
						);
					})}
				</div>
			)}
		</div>
	);
}
