import {
	ContextMenuItem,
	ContextMenuSeparator,
	ContextMenuSub,
	ContextMenuSubContent,
	ContextMenuSubTrigger,
} from "@odin/ui/context-menu";
import { useMetaOptions } from "../all/MetaOptionSelect";
import { useTaskMeta } from "../all/task-meta";
import { fileUnder, useNewProject } from "./file-under";

const ITEM = "text-[12px]";

/**
 * "Add to project" on a task row's right-click menu, for one row or every
 * ticked one: your projects (the row's own is ticked, and picking it again
 * takes the row out), then "New project...". `after` runs once a pick is made.
 */
export function ProjectMenuItems({
	keys,
	after,
}: {
	keys: string[];
	after?: () => void;
}) {
	const projects = useMetaOptions("project");
	const only = keys.length === 1 ? keys[0] : undefined;
	const current = useTaskMeta((s) => (only ? s.projects[only] : undefined));
	const name = projects.find((p) => p.id === current)?.label;
	const pick = (id: string | null) => {
		fileUnder(keys, id);
		after?.();
	};
	return (
		<ContextMenuSub>
			<ContextMenuSubTrigger className={ITEM}>
				{name
					? `Project: ${name}`
					: only
						? "Add to project"
						: `Add ${keys.length} to project`}
			</ContextMenuSubTrigger>
			<ContextMenuSubContent className="max-h-[320px] overflow-y-auto">
				{projects.map((project) => (
					<ContextMenuItem
						key={project.id}
						onSelect={() => pick(project.id === current ? null : project.id)}
						className={ITEM}
					>
						<span className="w-3">{project.id === current ? "✓" : ""}</span>
						{project.label}
					</ContextMenuItem>
				))}
				{projects.length > 0 && <ContextMenuSeparator />}
				<ContextMenuItem
					onSelect={() => {
						// Once the closing menu has given the focus back, which would close it.
						setTimeout(() => useNewProject.getState().open(keys), 200);
						after?.();
					}}
					className={ITEM}
				>
					<span className="w-3">+</span>
					New project...
				</ContextMenuItem>
			</ContextMenuSubContent>
		</ContextMenuSub>
	);
}
