import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from "@odin/ui/dialog";
import { toast } from "@odin/ui/sonner";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { MAX_CUSTOM_OPTIONS, projectNamed } from "../all/task-meta";
import { BUTTON } from "../components/pill";
import { fileUnder, useNewProject } from "./file-under";

/**
 * Name a new project. Opened by the Projects page's New project button, and
 * by "New project..." on a task's or a session's right-click menu, which also
 * files those tasks under it. A name you already have picks that project.
 */
export function NewProjectDialog() {
	const keys = useNewProject((s) => s.keys);
	const close = useNewProject((s) => s.close);
	const navigate = useNavigate();
	const [name, setName] = useState("");
	const isOpen = keys !== null;
	useEffect(() => {
		if (isOpen) setName("");
	}, [isOpen]);
	const create = () => {
		if (!keys || !name.trim()) return;
		const id = projectNamed(name);
		if (!id)
			return toast.error(
				`No room for a new project (${MAX_CUSTOM_OPTIONS} at most)`,
			);
		close();
		// With tasks: stay where you are. Without: open the new project to fill it.
		if (keys.length > 0) fileUnder(keys, id);
		else
			void navigate({ to: "/projects/$projectId", params: { projectId: id } });
	};
	return (
		<Dialog open={isOpen} onOpenChange={(open) => !open && close()}>
			<DialogContent aria-label="New project" className="max-w-[420px]">
				<DialogHeader>
					<DialogTitle>New project</DialogTitle>
					<DialogDescription>
						{keys?.length
							? `A project for ${keys.length === 1 ? "this task" : `these ${keys.length} tasks`}. Add more from its page.`
							: "Work that takes several tasks. Next you add tasks to it: new ones, or ones already on your list."}
					</DialogDescription>
				</DialogHeader>
				<form
					onSubmit={(event) => {
						event.preventDefault();
						create();
					}}
					className="flex flex-col gap-4"
				>
					<input
						autoFocus
						aria-label="Project name"
						placeholder="Project name"
						value={name}
						maxLength={40}
						onChange={(event) => setName(event.target.value)}
						className="w-full rounded-md border border-border bg-card px-3 py-2 text-[13px] text-foreground outline-none focus-visible:border-primary"
					/>
					<DialogFooter>
						<button
							type="submit"
							disabled={!name.trim()}
							className={`rounded-[7px] px-3.5 py-1.5 text-xs font-semibold disabled:opacity-40 ${BUTTON.primary}`}
						>
							Create project
						</button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}
