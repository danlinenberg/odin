import { useMemo, useState } from "react";
import { LuPlus } from "react-icons/lu";
import { emojify } from "renderer/lib/emoji";
import { useMetaOptions } from "../all/MetaOptionSelect";
import { useTaskMeta } from "../all/task-meta";
import { useNewProject } from "../projects/file-under";
import { SourceIcon, useLibraryItems } from "../projects/library";
import { useProjectItems } from "../projects/use-project-items";
import { type SimpleStatus, STATUS_LABEL } from "./simple-rows";
import { Btn, Card, Empty, Page, STATUS_COLOR } from "./ui";
import type { SimpleRow } from "./use-simple-rows";

const ORDER: SimpleStatus[] = ["needs", "review", "progress", "todo"];

export function ProjectsPage({
	rows,
	onOpenTask,
}: {
	rows: SimpleRow[];
	onOpenTask: (key: string) => void;
}) {
	const projects = useMetaOptions("project");
	const projectOf = useTaskMeta((s) => s.projects);
	const { every } = useProjectItems();
	const [openId, setOpenId] = useState<string | null>(null);
	const byProject = useMemo(() => {
		const map = new Map<string, { rows: SimpleRow[]; done: number }>();
		for (const { id } of projects) map.set(id, { rows: [], done: 0 });
		for (const row of rows) map.get(projectOf[row.key] ?? "")?.rows.push(row);
		for (const item of every) {
			const entry = item.done && map.get(projectOf[item.key] ?? "");
			if (entry) entry.done++;
		}
		return map;
	}, [projects, projectOf, rows, every]);

	const opened = projects.find((project) => project.id === openId);
	if (opened)
		return (
			<Page
				title={opened.label}
				action={<Btn onClick={() => setOpenId(null)}>All projects</Btn>}
			>
				<ProjectTasks
					rows={byProject.get(opened.id)?.rows ?? []}
					onOpenTask={onOpenTask}
				/>
				<ProjectFiles id={opened.id} />
			</Page>
		);

	return (
		<Page
			title="Projects"
			action={
				<Btn primary onClick={() => useNewProject.getState().open()}>
					<LuPlus className="size-4" aria-hidden />
					New project
				</Btn>
			}
		>
			{projects.length === 0 && (
				<Empty>
					No projects yet. Make one, then pick it on a task to keep related
					tasks together.
				</Empty>
			)}
			<div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
				{projects.map((project) => {
					const { rows: open = [], done = 0 } = byProject.get(project.id) ?? {};
					const needs = open.filter(
						(row) => row.status === "needs" || row.status === "review",
					).length;
					const total = open.length + done;
					return (
						<button
							key={project.id}
							type="button"
							onClick={() => setOpenId(project.id)}
							className="flex flex-col gap-3 rounded-[12px] border border-border bg-card p-5 text-left outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring"
						>
							<span className="flex items-baseline justify-between gap-3">
								<b dir="auto" className="min-w-0 truncate text-[17px]">
									{project.label}
								</b>
								{needs > 0 && (
									<span className="shrink-0 text-[13.5px] font-semibold text-attention">
										{needs} {needs === 1 ? "needs" : "need"} you
									</span>
								)}
							</span>
							<span className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
								<span
									className="block h-full rounded-full bg-success"
									style={{ width: `${total ? (done / total) * 100 : 0}%` }}
								/>
							</span>
							<span className="text-[13.5px] text-muted-foreground">
								{total === 0
									? "No tasks yet"
									: `${open.length} open, ${done} done`}
							</span>
						</button>
					);
				})}
			</div>
		</Page>
	);
}

function ProjectTasks({
	rows,
	onOpenTask,
}: {
	rows: SimpleRow[];
	onOpenTask: (key: string) => void;
}) {
	if (rows.length === 0)
		return <Empty>No open tasks. Pick this project on a task to add it.</Empty>;
	return ORDER.map((status) => {
		const list = rows.filter((row) => row.status === status);
		if (list.length === 0) return null;
		return (
			<section key={status}>
				<h2 className="mb-2 flex items-baseline gap-2 text-[15px] font-bold">
					{STATUS_LABEL[status]}
					<span className="font-normal text-muted-foreground">
						{list.length}
					</span>
				</h2>
				<div className="overflow-hidden rounded-[9px]">
					{list.map((row) => (
						<button
							key={row.key}
							type="button"
							onClick={() => onOpenTask(row.key)}
							className="block w-full border-b border-border border-l-4 bg-card px-4 py-2.5 text-left outline-none last:border-b-0 hover:bg-secondary focus-visible:bg-secondary"
							style={{ borderLeftColor: STATUS_COLOR[status] }}
						>
							<span
								dir="auto"
								className="block truncate text-[15px] font-medium"
							>
								{emojify(row.title)}
							</span>
							<span className="block truncate text-[13.5px] text-muted-foreground">
								{row.line}
							</span>
						</button>
					))}
				</div>
			</section>
		);
	});
}

/** The pages and files filed under the project in Library. */
function ProjectFiles({ id }: { id: string }) {
	const { items } = useLibraryItems();
	const projectOf = useTaskMeta((s) => s.projects);
	const files = items.filter((item) => projectOf[item.key] === id);
	if (files.length === 0) return null;
	return (
		<Card title="Files and links">
			<div className="-mx-2 flex flex-col">
				{files.map((file) => (
					<button
						key={file.key}
						type="button"
						onClick={file.open}
						className="flex items-center gap-3 rounded-[9px] px-2 py-2 text-left text-[15px] outline-none hover:bg-secondary focus-visible:bg-secondary"
					>
						<SourceIcon id={file.source} />
						<span dir="auto" className="min-w-0 flex-1 truncate">
							{file.title}
						</span>
						<span className="shrink-0 text-[13.5px] text-muted-foreground">
							{file.from}
						</span>
					</button>
				))}
			</div>
		</Card>
	);
}
