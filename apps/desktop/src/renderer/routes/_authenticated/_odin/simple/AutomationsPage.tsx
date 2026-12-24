import { toast } from "@odin/ui/sonner";
import { Switch } from "@odin/ui/switch";
import { cn } from "@odin/ui/utils";
import { useState } from "react";
import { describeCron, nextRun } from "shared/cron";
import { useMyTasks } from "../hooks/useOdinTasks";
import { scheduleFromWords } from "./schedule-words";
import { Btn, Card, Empty, FIELD, Page, SWITCH } from "./ui";

const at = (time: number | Date) =>
	new Date(time).toLocaleString([], {
		weekday: "short",
		month: "short",
		day: "numeric",
		hour: "2-digit",
		minute: "2-digit",
	});

export function AutomationsPage() {
	const { automations, add, remove, setPaused } = useMyTasks();
	const [text, setText] = useState("");
	const said = scheduleFromWords(text);
	const next = said && nextRun(said.cron);

	return (
		<Page title="Automations">
			<Card title="What should Odin do again and again?">
				<form
					onSubmit={(e) => {
						e.preventDefault();
						if (!said) return;
						add(said.job, said.cron);
						setText("");
						toast.success(`Odin will do this ${said.when}`);
					}}
					className="flex flex-col gap-3"
				>
					<textarea
						aria-label="New automation"
						dir="auto"
						rows={2}
						placeholder="Every weekday at 9, sum up the messages I missed"
						value={text}
						onChange={(e) => setText(e.target.value)}
						className={cn(
							FIELD,
							"max-h-60 resize-none py-2.5 leading-[23px] [field-sizing:content]",
						)}
					/>
					{said ? (
						<dl
							aria-live="polite"
							className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-[9px] bg-muted px-4 py-3 text-[15px]"
						>
							<dt className="text-muted-foreground">When</dt>
							<dd className="first-letter:uppercase">{said.when}</dd>
							<dt className="text-muted-foreground">Odin does</dt>
							<dd dir="auto">{said.job}</dd>
							{next && (
								<>
									<dt className="text-muted-foreground">First time</dt>
									<dd>{at(next)}</dd>
								</>
							)}
						</dl>
					) : (
						text.trim() && (
							<p
								aria-live="polite"
								className="text-[13.5px] text-muted-foreground"
							>
								Say how often and what to do, like "Every Monday at 10, list
								what is due this week".
							</p>
						)
					)}
					<Btn primary type="submit" disabled={!said} className="self-end">
						Add automation
					</Btn>
				</form>
			</Card>

			{automations.length === 0 && <Empty>No automations yet.</Empty>}
			{automations.map((task) => {
				const upcoming = task.cron ? nextRun(task.cron) : null;
				return (
					<Card key={task.id} className="flex items-center gap-4 py-4">
						<div className="min-w-0 flex-1">
							<h2 dir="auto" className="text-[15px] font-semibold">
								{task.title}
							</h2>
							<p className="text-[13.5px] text-muted-foreground">
								<span className="inline-block first-letter:uppercase">
									{describeCron(task.cron ?? "")}
								</span>
								{task.paused ? ". Off" : upcoming && `. Next: ${at(upcoming)}`}
								{!!task.lastRunAt && `. Last: ${at(task.lastRunAt)}`}
							</p>
						</div>
						{!task.builtin && (
							<Btn
								onClick={() => {
									if (window.confirm(`Delete "${task.title}"?`))
										remove(task.id);
								}}
							>
								Delete
							</Btn>
						)}
						<Switch
							aria-label={`Run "${task.title}"`}
							checked={!task.paused}
							onCheckedChange={(on) => setPaused(task.id, !on)}
							className={SWITCH}
						/>
					</Card>
				);
			})}
		</Page>
	);
}
