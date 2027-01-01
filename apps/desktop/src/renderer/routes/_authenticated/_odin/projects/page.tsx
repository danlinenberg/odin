import { toast } from "@odin/ui/sonner";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMemo } from "react";
import { LuFolderKanban, LuPlus, LuUndo2 } from "react-icons/lu";
import { useMetaOptions } from "../all/MetaOptionSelect";
import { useTaskMeta } from "../all/task-meta";
import { BUTTON } from "../components/pill";
import {
	daysLeft,
	recentlyDeleted,
	restoreProject,
	useNewProject,
} from "./file-under";
import { LibraryList, useLibraryItems, useResourceProject } from "./library";
import { isJunk } from "./library-search";
import { projectSections } from "./project-sections";
import { useProjectItems } from "./use-project-items";

export const Route = createFileRoute("/_authenticated/_odin/projects/")({
	component: ProjectsPage,
});

/** How many of a project's tasks a card lists before "+N more". */
const PREVIEW = 3;

/**
 * Library - projects, work that takes several tasks. One card per project: how far
 * along it is and its next few tasks. A card opens the project's own page,
 * where its tasks are listed, added and taken out.
 */
function ProjectsPage() {
	const projects = useMetaOptions("project");
	const projectOf = useTaskMeta((s) => s.projects);
	const { open, every } = useProjectItems();
	const sections = useMemo(
		() => projectSections(projects, projectOf, open, every),
		[projects, projectOf, open, every],
	);
	const library = useLibraryItems();
	const projectOfItem = useResourceProject();
	const resources = new Map<string, number>();
	const unfiled = library.items.filter((item) => {
		const id = projectOfItem(item);
		// A filed item counts whatever it is; one a session brought, if it's a resource.
		if (id && (projectOf[item.key] || !isJunk(item)))
			resources.set(id, (resources.get(id) ?? 0) + 1);
		return !id;
	});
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
					Library
				</span>
				<span className="text-[12px] text-muted-foreground">
					work that takes several tasks, from any feed
				</span>
				<span className="ml-auto">{sections.length > 0 && newProject}</span>
			</div>

			<div className="min-h-0 flex-1 overflow-y-auto">
				{sections.length === 0 ? (
					<div className="flex flex-col items-center justify-center gap-3 px-6 py-12 text-center">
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
					<div className="grid auto-rows-min grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3 p-[18px]">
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
										{resources.get(section.id)
											? ` · ${resources.get(section.id)} resources`
											: ""}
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
				<RecentlyDeleted />
				<LibraryList
					title="Not in a project"
					hint="docs, saved sessions, Read later, :bookmark: Slack messages, artifacts, Notion pages and links in no project yet"
					items={unfiled}
					loading={library.loading}
					empty="Nothing here yet. Press Refresh from claude.ai to list your artifacts, react :bookmark: on a Slack message, or add a link."
				/>
			</div>
		</div>
	);
}

/**
 * Projects deleted in the last 30 days, newest first, each with Restore. Not
 * shown when there are none.
 */
function RecentlyDeleted() {
	const deleted = recentlyDeleted(useTaskMeta((s) => s.deletedProjects));
	if (!deleted.length) return null;
	return (
		<section className="px-[18px] pb-3" data-recently-deleted>
			<div className="flex items-baseline gap-2 pb-1.5">
				<span className="text-[13px] font-semibold text-foreground">
					Recently deleted
				</span>
				<span className="text-[12px] text-muted-foreground">
					kept 30 days, then gone for good. Their tasks stay on your list
				</span>
			</div>
			<ul className="flex flex-col divide-y divide-border rounded-[10px] border border-border">
				{deleted.map((project) => (
					<li
						key={project.deletedAt}
						className="flex items-center gap-2.5 px-3 py-2"
					>
						<LuFolderKanban
							className="size-4 shrink-0 text-muted-foreground"
							aria-hidden
						/>
						<span className="min-w-0 flex-1 truncate text-[13px] text-foreground">
							{project.label}
						</span>
						<span className="text-[12px] text-muted-foreground">
							{project.keys.length}{" "}
							{project.keys.length === 1 ? "task" : "tasks"} ·{" "}
							{daysLeft(project)} {daysLeft(project) === 1 ? "day" : "days"}{" "}
							left
						</span>
						<button
							type="button"
							onClick={() => {
								const done = restoreProject(project.deletedAt);
								if ("error" in done) toast.error(done.error);
							}}
							className={`flex items-center gap-1 rounded-[7px] px-2.5 py-1 text-xs font-semibold ${BUTTON.secondary}`}
						>
							<LuUndo2 className="size-3.5" aria-hidden />
							Restore
						</button>
					</li>
				))}
			</ul>
		</section>
	);
}
