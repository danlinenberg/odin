import { useState } from "react";
import { LuChevronLeft, LuChevronRight } from "react-icons/lu";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { emojify } from "renderer/lib/emoji";
import { Btn, Card, Empty, Page, Segments } from "./ui";

type InsightsView = "overview" | "finished" | "time" | "requests";

const ODIN = "var(--primary)";
const YOU = "var(--working)";

const day = (ms: number) =>
	new Date(ms).toLocaleDateString([], { month: "short", day: "numeric" });
const hours = (n: number) =>
	`${n < 10 ? Math.round(n * 10) / 10 : Math.round(n)} h`;

export function InsightsPage() {
	const [view, setView] = useState<InsightsView>("overview");
	/** Weeks back from the current one. */
	const [back, setBack] = useState(0);
	const { data, isLoading, error } = electronTrpc.insights.workload.useQuery({
		only: null,
		hide: [],
	});
	const { data: asks } = electronTrpc.insights.summary.useQuery();

	const weeks = data?.weeks ?? [];
	const week = weeks.at(-1 - back);
	const finished =
		data?.recap.find((entry) => entry.start === week?.start)?.tasks ?? [];
	const newestFirst = [...finished].sort((a, b) => b.endedAt - a.endedAt);
	const chartWeeks = weeks.slice(-8 - back, weeks.length - back);

	return (
		<Page title="Insights" wide>
			<div className="flex flex-wrap items-center justify-between gap-3">
				<Segments
					label="Insights"
					value={view}
					onChange={setView}
					options={[
						{ id: "overview", label: "Overview" },
						{ id: "finished", label: "Finished" },
						{ id: "time", label: "Time" },
						{ id: "requests", label: "Requests" },
					]}
				/>
				{week && view !== "requests" && (
					<div className="flex items-center gap-2">
						<Btn
							aria-label="Week before"
							disabled={back >= weeks.length - 1}
							onClick={() => setBack(back + 1)}
						>
							<LuChevronLeft className="size-4" aria-hidden />
						</Btn>
						<span className="min-w-36 text-center text-[14px] font-semibold">
							{back === 0 ? "This week" : `Week of ${day(week.start)}`}
						</span>
						<Btn
							aria-label="Week after"
							disabled={back === 0}
							onClick={() => setBack(back - 1)}
						>
							<LuChevronRight className="size-4" aria-hidden />
						</Btn>
					</div>
				)}
			</div>
			{isLoading && <Empty>Counting...</Empty>}
			{error && (
				<p className="cursor-text select-text text-[15px] text-danger">
					{error.message}
				</p>
			)}

			{week && view === "overview" && (
				<>
					<div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
						<Tile label="Tasks worked on" value={String(finished.length)} />
						<Tile label="Odin worked" value={hours(week.agentHours)} />
						<Tile label="You worked with Odin" value={hours(week.yourHours)} />
					</div>
					<WeekChart weeks={chartWeeks} picked={week.start} />
					<div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
						<Card title="Latest work">
							<TaskList tasks={newestFirst.slice(0, 6)} />
						</Card>
						<Card title="Where the time went">
							<TimeBars tasks={finished} limit={6} />
						</Card>
					</div>
				</>
			)}
			{week && view === "finished" && (
				<Card>
					<TaskList tasks={newestFirst} />
				</Card>
			)}
			{week && view === "time" && (
				<>
					<WeekChart weeks={chartWeeks} picked={week.start} />
					<Card title="Time by task">
						<TimeBars tasks={finished} limit={30} />
					</Card>
				</>
			)}
			{view === "requests" && asks && (
				<>
					<div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
						<Tile label="Requests in Slack" value={String(asks.seen)} />
						<Tile label="Given to Odin" value={String(asks.delegated)} />
						<Tile label="Still waiting" value={String(asks.waiting)} />
					</div>
					<Card title="Who asks most">
						{asks.askers.length === 0 ? (
							<Empty>No requests yet. Connect Slack to see them here.</Empty>
						) : (
							<Bars
								rows={asks.askers.slice(0, 10).map((asker) => ({
									key: asker.name,
									label: asker.name,
									value: asker.asks,
									shown: String(asker.asks),
								}))}
							/>
						)}
					</Card>
				</>
			)}
		</Page>
	);
}

function Tile({ label, value }: { label: string; value: string }) {
	return (
		<Card>
			<p className="text-[14px] text-muted-foreground">{label}</p>
			<p className="mt-1 text-[32px] font-bold tabular-nums leading-tight">
				{value}
			</p>
		</Card>
	);
}

function WeekChart({
	weeks,
	picked,
}: {
	weeks: { start: number; agentHours: number; yourHours: number }[];
	picked: number;
}) {
	const top = Math.max(1, ...weeks.flatMap((w) => [w.agentHours, w.yourHours]));
	return (
		<Card title="Hours by week">
			<div className="mb-4 flex gap-5 text-[14px] text-muted-foreground">
				{[
					["Odin", ODIN],
					["You", YOU],
				].map(([name, color]) => (
					<span key={name} className="flex items-center gap-2">
						<span
							aria-hidden
							className="size-2.5 rounded-[3px]"
							style={{ background: color }}
						/>
						{name}
					</span>
				))}
			</div>
			<div className="flex h-44 items-end gap-3">
				{weeks.map((week) => (
					<div
						key={week.start}
						role="img"
						aria-label={`Week of ${day(week.start)}: Odin ${hours(week.agentHours)}, you ${hours(week.yourHours)}`}
						title={`Odin ${hours(week.agentHours)}, you ${hours(week.yourHours)}`}
						className="flex h-full min-w-0 flex-1 flex-col justify-end gap-2"
					>
						<div className="flex min-h-0 flex-1 items-end justify-center gap-1">
							{[
								[week.agentHours, ODIN] as const,
								[week.yourHours, YOU] as const,
							].map(([value, color]) => (
								<div
									key={color}
									className="w-full max-w-7 rounded-t-[4px]"
									style={{
										height: `${(value / top) * 100}%`,
										minHeight: value > 0 ? 2 : 0,
										background: color,
									}}
								/>
							))}
						</div>
						<span
							className={
								week.start === picked
									? "text-center text-[13px] font-semibold"
									: "text-center text-[13px] text-muted-foreground"
							}
						>
							{day(week.start)}
						</span>
					</div>
				))}
			</div>
		</Card>
	);
}

interface Worked {
	sessionId: string;
	title: string;
	hours: number;
	endedAt: number;
}

function TaskList({ tasks }: { tasks: Worked[] }) {
	if (tasks.length === 0) return <Empty>Nothing in this week.</Empty>;
	return (
		<ul className="divide-y divide-border">
			{tasks.map((task) => (
				<li
					key={task.sessionId}
					className="flex items-baseline justify-between gap-4 py-2.5 text-[15px]"
				>
					<span dir="auto" className="min-w-0 truncate">
						{emojify(task.title)}
					</span>
					<span className="shrink-0 text-[14px] text-muted-foreground">
						{day(task.endedAt)}
					</span>
				</li>
			))}
		</ul>
	);
}

function TimeBars({ tasks, limit }: { tasks: Worked[]; limit: number }) {
	const longest = [...tasks]
		.sort((a, b) => b.hours - a.hours)
		.slice(0, limit)
		.filter((task) => task.hours > 0);
	if (longest.length === 0) return <Empty>Nothing in this week.</Empty>;
	return (
		<Bars
			rows={longest.map((task) => ({
				key: task.sessionId,
				label: emojify(task.title),
				value: task.hours,
				shown: hours(task.hours),
			}))}
		/>
	);
}

function Bars({
	rows,
}: {
	rows: { key: string; label: string; value: number; shown: string }[];
}) {
	const top = Math.max(...rows.map((row) => row.value));
	return (
		<ul className="flex flex-col gap-3">
			{rows.map((row) => (
				<li key={row.key}>
					<div className="mb-1 flex items-baseline justify-between gap-4 text-[14px]">
						<span dir="auto" className="min-w-0 truncate">
							{row.label}
						</span>
						<span className="shrink-0 tabular-nums text-muted-foreground">
							{row.shown}
						</span>
					</div>
					<div className="h-2 rounded-full bg-muted">
						<div
							className="h-full rounded-full"
							style={{ width: `${(row.value / top) * 100}%`, background: ODIN }}
						/>
					</div>
				</li>
			))}
		</ul>
	);
}
