import { toast } from "@odin/ui/sonner";
import { Switch } from "@odin/ui/switch";
import { cn } from "@odin/ui/utils";
import { useState } from "react";
import { describeCron, nextRun } from "shared/cron";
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
	const [text, setText] = useState("");
	const said = scheduleFromWords(text);
	return (
		<div className="mt-3 flex flex-col gap-3">
			<form
				onSubmit={(e) => {
					e.preventDefault();
					if (!said) return;
					add(said.job, said.cron);
					setText("");
					toast.success(`Odin will do this ${said.when}`);
				}}
				className="flex flex-col gap-2"
			>
				<div className="flex items-end gap-2">
					<textarea
						aria-label="New repeating task"
						dir="auto"
						rows={1}
						placeholder="Every weekday at 9, sum up the messages I missed"
						value={text}
						onChange={(e) => setText(e.target.value)}
						onKeyDown={(e) => {
							if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing)
								return;
							e.preventDefault();
							e.currentTarget.form?.requestSubmit();
						}}
						className={cn(
							FIELD,
							"max-h-40 min-h-[38px] resize-none py-[7px] [field-sizing:content]",
						)}
					/>
					<Btn primary type="submit" disabled={!said}>
						Add
					</Btn>
				</div>
				{text.trim() && (
					<p
						aria-live="polite"
						className="px-1 text-[14px] text-muted-foreground"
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
			<ul className="overflow-hidden rounded-[9px]">
				{automations.map((task) => {
					const upcoming = task.cron ? nextRun(task.cron) : null;
					return (
						<li
							key={task.id}
							className="group flex items-center gap-3 border-b border-border bg-card px-4 py-2.5 last:border-b-0"
						>
							<div className="min-w-0 flex-1">
								<p dir="auto" className="truncate text-[15px] font-medium">
									{task.title}
								</p>
								<p className="truncate text-[14px] text-muted-foreground">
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
									className="h-[30px] px-2.5 text-[13px] opacity-0 focus-visible:opacity-100 group-hover:opacity-100"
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
