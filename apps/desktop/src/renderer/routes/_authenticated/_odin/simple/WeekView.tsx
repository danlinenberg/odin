import { cn } from "@odin/ui/utils";
import { useMemo, useState } from "react";
import { emojify } from "renderer/lib/emoji";
import { useNextInLinePrompt } from "renderer/stores/next-in-line-prompt";
import { SECTION_LABEL } from "../components/FeedChrome";
import { dueLabel } from "../components/Reminders";
import type { OdinTask } from "../hooks/useOdinTasks";
import { whoOf } from "./simple-rows";
import { Btn } from "./ui";
import type { SimpleRow } from "./use-simple-rows";
import { runsOfWeek, weekOf } from "./week";

/** What a dragged row of the list carries: its task's key. */
export const TASK_DRAG = "application/x-odin-task";

/**
 * The next seven days: what Odin starts by itself, and what comes back to you.
 * A task dropped on a day comes back that day; nothing starts because of it.
 */
export function WeekView({
	rows,
	repeating,
	onOpen,
	onMove,
	onBack,
}: {
	rows: SimpleRow[];
	repeating: OdinTask[];
	onOpen: (key: string) => void;
	onMove: (key: string, day: string) => void;
	onBack: () => void;
}) {
	const nightStart = useNextInLinePrompt((s) => s.offHours.start);
	const [over, setOver] = useState<string | null>(null);
	const now = Date.now();
	const { days, after } = weekOf(rows, now);
	const minute = Math.floor(now / 60_000);
	const runs = useMemo(
		() => runsOfWeek(repeating, minute * 60_000),
		[repeating, minute],
	);
	const today = days[0]?.day;

	const whenOf = (row: SimpleRow) =>
		row.status === "progress"
			? "Now"
			: row.place === "tonight"
				? nightStart
				: row.due && today && row.due < today
					? dueLabel(row.due, Date.now())
					: null;
	const card = (row: SimpleRow, when: string | null) => (
		<button
			key={row.key}
			type="button"
			draggable={row.status !== "progress"}
			onDragStart={(e) => e.dataTransfer.setData(TASK_DRAG, row.key)}
			onClick={() => onOpen(row.key)}
			className="block w-full rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
		>
			<Card who={whoOf(row)} when={when} title={emojify(row.title)} />
		</button>
	);

	return (
		<div className="flex h-full flex-col overflow-y-auto px-6 py-4">
			<div className="flex items-start gap-2">
				<div className="mr-auto">
					<h2 className="text-[17px] font-semibold">Your next 7 days</h2>
					<p className="mt-1 text-[12px] text-muted-foreground">
						Odin starts the coloured ones by itself. The others come back to you
						on their day. Drag a task from the list to a day.
					</p>
				</div>
				<Btn onClick={onBack}>Close</Btn>
			</div>
			<div className="mt-4 grid flex-1 auto-rows-min gap-2 lg:auto-rows-auto lg:grid-cols-7">
				{days.map(({ day, rows: due }, i) => (
					<section
						key={day}
						aria-label={dayName(day, i)}
						onDragOver={(e) => {
							if (!e.dataTransfer.types.includes(TASK_DRAG)) return;
							e.preventDefault();
							setOver(day);
						}}
						onDragLeave={() => setOver(null)}
						onDrop={(e) => {
							const key = e.dataTransfer.getData(TASK_DRAG);
							setOver(null);
							if (!key) return;
							e.preventDefault();
							onMove(key, day);
						}}
						className={cn(
							"min-h-14 min-w-0 rounded-lg border p-1.5 transition-colors",
							over === day
								? "border-primary bg-primary/10"
								: "border-border bg-card/40",
						)}
					>
						<h3 className={cn(SECTION_LABEL, "px-1", !i && "text-foreground")}>
							{dayName(day, i)}
						</h3>
						<div className="mt-1 flex flex-col gap-1.5">
							{due.map((row) => card(row, whenOf(row)))}
							{runs[i]?.map((run) => (
								<Card
									key={run.id}
									who="Odin"
									when={run.when}
									title={run.title}
								/>
							))}
						</div>
					</section>
				))}
			</div>
			{after.length > 0 && (
				<section className="mt-4">
					<h3 className={SECTION_LABEL}>After that</h3>
					<div className="mt-1 grid gap-1.5 lg:grid-cols-3">
						{after.map((row) =>
							card(row, row.due && dueLabel(row.due, Date.now())),
						)}
					</div>
				</section>
			)}
		</div>
	);
}

const dayName = (day: string, index: number) =>
	index === 0
		? "Today"
		: new Date(`${day}T12:00`).toLocaleDateString([], {
				weekday: "short",
				month: "short",
				day: "numeric",
			});

function Card({
	who,
	when,
	title,
}: {
	who: "You" | "Odin";
	when: string | null;
	title: string;
}) {
	return (
		<span
			className={cn(
				"block rounded-lg border px-2 py-1.5",
				who === "Odin"
					? "border-primary/40 bg-primary/10 grey:border-working/50 grey:bg-working/10"
					: "border-border bg-card",
			)}
		>
			<span className="block text-[11px] text-muted-foreground tabular-nums">
				{[who, when].filter(Boolean).join(" · ")}
			</span>
			<span
				dir="auto"
				className="mt-0.5 line-clamp-3 text-[12px] leading-snug font-semibold break-words"
			>
				{title}
			</span>
		</span>
	);
}
