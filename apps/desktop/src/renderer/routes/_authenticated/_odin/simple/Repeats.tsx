import { toast } from "@odin/ui/sonner";
import { Switch } from "@odin/ui/switch";
import { cn } from "@odin/ui/utils";
import { useState } from "react";
import { describeCron, nextRun } from "shared/cron";
import { joinAttachments, useAttachments } from "../components/TaskBox";
import { useMyTasks } from "../hooks/useOdinTasks";
import { scheduleFromWords } from "./schedule-words";
import { Btn, Empty, FIELD } from "./ui";

const at = (time: number | Date) =>
	new Date(time).toLocaleString([], {
		weekday: "short",
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});

/** Odin's automations, as the tasks that come back on their own. */
export function Repeats() {
	const { automations, add, remove, setPaused } = useMyTasks();
	const [value, setValue] = useState("");
	const create = () => {
		if (!said) return;
		add(joinAttachments(said.job, paths), said.cron);
		setValue("");
		toast.success(`Odin will do this ${said.when}`);
	};
	const { text, paths, change, submit, attach, chips } = useAttachments({
		value,
		onChange: setValue,
		onSubmit: create,
	});
	const said = scheduleFromWords(text);
	return (
		<div className="mt-2 flex flex-col gap-2 px-1">
			<form
				onSubmit={(e) => {
					e.preventDefault();
					submit();
				}}
				onDragOver={(e) => {
					if (e.dataTransfer.types.includes("Files")) e.preventDefault();
				}}
				onDrop={(e) => attach(e.dataTransfer.files, e)}
				onPaste={(e) => attach(e.clipboardData.files, e)}
				className="flex flex-col gap-2"
			>
				<div className="flex items-end gap-2">
					<textarea
						aria-label="New repeating task"
						dir="auto"
						rows={1}
						placeholder="Every weekday at 9, sum up the messages I missed"
						value={text}
						onChange={(e) => change(e.target.value)}
						onKeyDown={(e) => {
							if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing)
								return;
							e.preventDefault();
							e.currentTarget.form?.requestSubmit();
						}}
						className={cn(
							FIELD,
							"max-h-40 resize-none py-1.5 [field-sizing:content]",
						)}
					/>
					<Btn look="primary" type="submit" disabled={!said}>
						Add
					</Btn>
				</div>
				{chips}
				{text.trim() && (
					<p
						aria-live="polite"
						className="px-1 text-[12px] text-muted-foreground"
					>
						{said ? (
							<>
								Odin will do this {said.when}: <b dir="auto">{said.job}</b>
							</>
						) : (
							'Start with how often, like "Every Monday at 10, list what is due this week".'
						)}
					</p>
				)}
			</form>
			{automations.length === 0 && <Empty>Nothing repeats yet.</Empty>}
			<ul className="flex flex-col gap-1.5">
				{automations.map((task) => {
					const upcoming = task.cron ? nextRun(task.cron) : null;
					return (
						<li
							key={task.id}
							className="group flex items-center gap-2 rounded-[10px] border border-border bg-card px-3 py-2"
						>
							<div className="min-w-0 flex-1">
								<p dir="auto" className="truncate text-[13px] font-semibold">
									{task.title}
								</p>
								<p className="text-[12px] text-muted-foreground">
									<span className="inline-block first-letter:uppercase">
										{describeCron(task.cron ?? "")}
									</span>
									{task.paused
										? ". Off"
										: upcoming && `. Next: ${at(upcoming)}`}
								</p>
							</div>
							{!task.builtin && (
								<Btn
									onClick={() => {
										if (window.confirm(`Delete "${task.title}"?`))
											remove(task.id);
									}}
									className="sr-only focus-visible:not-sr-only group-hover:not-sr-only"
								>
									Delete
								</Btn>
							)}
							<Switch
								aria-label={`Repeat "${task.title}"`}
								checked={!task.paused}
								onCheckedChange={(on) => setPaused(task.id, !on)}
							/>
						</li>
					);
				})}
			</ul>
		</div>
	);
}
