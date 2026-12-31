import { Popover, PopoverContent, PopoverTrigger } from "@odin/ui/popover";
import { toast } from "@odin/ui/sonner";
import { cn } from "@odin/ui/utils";
import { type ReactNode, useState } from "react";
import { LuCheck, LuChevronDown, LuClock } from "react-icons/lu";
import { useNextInLinePrompt } from "renderer/stores/next-in-line-prompt";
import type { SimpleWhen } from "renderer/stores/simple-mode";
import { cronOf, DEFAULT_SCHEDULE, describeCron } from "shared/cron";
import { dayAfter } from "../all/task-meta";
import { ROW_ICON_BUTTON, SECTION_LABEL } from "../components/FeedChrome";
import { dueLabel, useReminders } from "../components/Reminders";
import { useMyTasks } from "../hooks/useOdinTasks";
import { Btn, FIELD } from "./ui";
import { canRunTonight, type RowActions, WAIT_DAYS } from "./use-row-actions";
import type { SimpleRow } from "./use-simple-rows";

const YOURS: { id: SimpleWhen; label: string }[] = [
	{ id: "now", label: "Top of my list" },
	{ id: "today", label: "Today" },
	{ id: "later", label: "Later" },
];

const REPEATS = [
	cronOf({ ...DEFAULT_SCHEDULE, repeat: "daily" }),
	cronOf({ ...DEFAULT_SCHEDULE, repeat: "days", weekdays: [1, 2, 3, 4, 5] }),
	cronOf({ ...DEFAULT_SCHEDULE, repeat: "days", weekdays: [1] }),
	cronOf({ ...DEFAULT_SCHEDULE, repeat: "monthly", day: 1 }),
];

/** The task's time in a few words, saying when it is Odin that starts it. */
function whenWords(row: SimpleRow): string {
	if (row.place === "tonight") return "Odin starts it tonight";
	if (row.place === "later" && row.waitingUntil)
		return `Waiting, back ${dueLabel(row.waitingUntil, Date.now())}`;
	if (row.place === "later" && row.due)
		return `Remind me: ${dueLabel(row.due, Date.now())}`;
	return YOURS.find((when) => when.id === row.place)?.label ?? "Today";
}

/**
 * Every "when" of a task in one place. A reminder only brings the task back to
 * you; what Odin starts by itself is under its own heading.
 */
export function WhenMenu({
	row,
	actions,
	compact,
	open: isOpen,
	onOpenChange,
}: {
	row: SimpleRow;
	actions: RowActions;
	/** Only the clock, for a row of the list. */
	compact?: boolean;
	/** Opened from elsewhere too: the row's right-click menu. */
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
}) {
	const [ownOpen, setOwnOpen] = useState(false);
	const open = isOpen ?? ownOpen;
	const setOpen = onOpenChange ?? setOwnOpen;
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				{compact ? (
					<button
						type="button"
						aria-label="When"
						title="When"
						className={ROW_ICON_BUTTON}
					>
						<LuClock className="size-3.5" aria-hidden />
					</button>
				) : (
					<Btn>
						<LuClock className="size-3" aria-hidden />
						<span className="text-muted-foreground">When</span>
						{whenWords(row)}
						<LuChevronDown className="size-3" aria-hidden />
					</Btn>
				)}
			</PopoverTrigger>
			<PopoverContent align={compact ? "end" : "start"} className="w-64 p-1.5">
				<Choices row={row} actions={actions} onDone={() => setOpen(false)} />
			</PopoverContent>
		</Popover>
	);
}

/** Apart from the button, so a long list doesn't work these out for every row. */
function Choices({
	row,
	actions,
	onDone,
}: {
	row: SimpleRow;
	actions: RowActions;
	onDone: () => void;
}) {
	const { add } = useMyTasks();
	const { clear } = useReminders.getState();
	const nightStart = useNextInLinePrompt((s) => s.offHours.start);
	const pick = (act: () => void) => () => {
		act();
		onDone();
	};
	const tomorrow = dayAfter(Date.now(), 1);
	const monday = dayAfter(Date.now(), (8 - new Date().getDay()) % 7 || 7);
	return (
		<>
			<Heading>You get to it</Heading>
			{YOURS.map(({ id, label }) => (
				<Item
					key={id}
					on={
						row.place === id && !(id === "later" && (row.due || row.waitingOn))
					}
					onClick={pick(() => actions.setWhen([row], id))}
				>
					{label}
				</Item>
			))}
			<Heading>Remind me</Heading>
			<Item onClick={pick(() => actions.remind(row, tomorrow))}>Tomorrow</Item>
			{monday !== tomorrow && (
				<Item onClick={pick(() => actions.remind(row, monday))}>
					Next Monday
				</Item>
			)}
			<label className="flex items-center gap-2 px-2.5 py-1 text-[12px]">
				On
				<input
					type="date"
					aria-label="Remind me on"
					min={tomorrow}
					value={row.due ?? ""}
					onChange={(e) =>
						e.target.value >= tomorrow && actions.remind(row, e.target.value)
					}
					className={cn(FIELD, "px-2 py-0.5 text-[12px]")}
				/>
			</label>
			{row.due && (
				<Item onClick={pick(() => clear(row.key))}>Remove the date</Item>
			)}
			{row.item && (
				<>
					<Heading>Waiting on someone else</Heading>
					<div className="flex flex-wrap">
						{WAIT_DAYS.map(({ days, label }) => (
							<button
								key={days}
								type="button"
								title={`Back to you ${label}`}
								onClick={pick(() => actions.wait([row], days))}
								className="rounded-[6px] px-2.5 py-1 text-[12px] outline-none first-letter:uppercase hover:bg-accent focus-visible:bg-accent"
							>
								<span className="inline-block first-letter:uppercase">
									{label}
								</span>
							</button>
						))}
					</div>
				</>
			)}
			{row.item && (
				<>
					<Heading>Odin starts it by itself</Heading>
					{(row.tonight || canRunTonight(row)) && (
						<Item
							on={row.tonight}
							onClick={pick(() => actions.setTonight([row], !row.tonight))}
						>
							Tonight, from {nightStart}
						</Item>
					)}
					{REPEATS.map((cron) => (
						<Item
							key={cron}
							onClick={pick(() => {
								add(
									[row.title, row.item?.launch.description]
										.filter(Boolean)
										.join("\n"),
									cron,
								);
								toast.success("Odin will repeat it", {
									description: `It runs ${describeCron(cron)}, and is under Repeating in the list.`,
								});
							})}
						>
							{describeCron(cron)}
						</Item>
					))}
				</>
			)}
			<div className="my-1.5 border-t border-border" />
			<Item onClick={pick(() => actions.showWeek(row.key))}>
				See your next 7 days
			</Item>
		</>
	);
}

const Heading = ({ children }: { children: ReactNode }) => (
	<h4 className={cn(SECTION_LABEL, "px-2.5 pt-2")}>{children}</h4>
);

function Item({
	on,
	onClick,
	children,
}: {
	on?: boolean;
	onClick: () => void;
	children: ReactNode;
}) {
	return (
		<button
			type="button"
			aria-pressed={on}
			onClick={onClick}
			className="flex w-full items-center justify-between rounded-[6px] px-2.5 py-1 text-left text-[12px] outline-none hover:bg-accent focus-visible:bg-accent"
		>
			<span className="inline-block first-letter:uppercase">{children}</span>
			{on && <LuCheck className="size-3 text-primary-ink" aria-hidden />}
		</button>
	);
}
