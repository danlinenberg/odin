import { cn } from "@odin/ui/utils";
import { useState } from "react";
import { LuFolderKanban } from "react-icons/lu";
import { useMetaOptions } from "../all/MetaOptionSelect";
import { useTaskMeta } from "../all/task-meta";
import { fileUnder, taskForSession, useNewProject } from "./file-under";

const ROW =
	"flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] text-muted-foreground transition-colors hover:text-foreground";

/**
 * "Add to project" on a session card's right-click menu, a row of its own
 * beside Group and Tags: file the session's task under one of your projects
 * (its own is ticked; picking it again takes it out) or under a new one. In a
 * group, one more row files every session's task under a project named after
 * the group. `taskKey` is unset for a session that was not started from a
 * task: filing it writes its task first, named after its card.
 */
export function BoardProjectSection({
	taskKey,
	session,
	groupName,
	onGroupProject,
	onClose,
}: {
	taskKey: string | undefined;
	/** The right-clicked session, to write a task for when it has none. */
	session: Parameters<typeof taskForSession>[0] | undefined;
	groupName: string | undefined;
	onGroupProject: () => void;
	onClose: () => void;
}) {
	const [isOpen, setIsOpen] = useState(false);
	const projects = useMetaOptions("project");
	const current = useTaskMeta((s) =>
		taskKey ? s.projects[taskKey] : undefined,
	);
	const name = projects.find((p) => p.id === current)?.label;
	/** The session's row, written now when it was not started from a task. */
	const key = () => taskKey ?? (session && taskForSession(session));
	return (
		<>
			<button
				type="button"
				aria-expanded={isOpen}
				onClick={() => setIsOpen(!isOpen)}
				className={ROW}
			>
				<span className="w-3">{isOpen ? "▾" : "▸"}</span>
				{name ? "Project" : "Add to project"}
				{name && (
					<span className="min-w-0 flex-1 truncate text-right text-primary">
						{name}
					</span>
				)}
			</button>
			{isOpen && (
				<div className="mb-1 flex flex-col">
					{(taskKey || session) &&
						projects.map((project) => {
							const on = project.id === current;
							return (
								<button
									key={project.id}
									type="button"
									title={
										on
											? "Take its task out of this project"
											: `File its task under ${project.label}`
									}
									onClick={() => {
										const row = key();
										if (row) fileUnder([row], on ? null : project.id);
										onClose();
									}}
									className={cn(ROW, on && "text-foreground")}
								>
									<span className="w-3">{on ? "✓" : ""}</span>
									<span className="min-w-0 flex-1 truncate">
										{project.label}
									</span>
								</button>
							);
						})}
					{(taskKey || session) && (
						<button
							type="button"
							title="Name a new project and file this session's task under it"
							onClick={() => {
								const row = key();
								if (row) useNewProject.getState().open([row]);
								onClose();
							}}
							className={ROW}
						>
							<span className="w-3">+</span>
							New project...
						</button>
					)}
					{groupName && (
						<button
							type="button"
							title="File the task of every session in this group under a project named after the group, on the Projects page"
							onClick={() => {
								onGroupProject();
								onClose();
							}}
							className={ROW}
						>
							<LuFolderKanban className="size-3" aria-hidden />
							<span className="min-w-0 flex-1 truncate">
								Whole group, as project "{groupName}"
							</span>
						</button>
					)}
				</div>
			)}
		</>
	);
}
