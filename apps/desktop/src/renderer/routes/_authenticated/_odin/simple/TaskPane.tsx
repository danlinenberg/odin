import { Switch } from "@odin/ui/switch";
import { cn } from "@odin/ui/utils";
import { type ReactNode, useEffect, useState } from "react";
import {
	LuArchive,
	LuBell,
	LuCircleCheck,
	LuExternalLink,
	LuMoon,
} from "react-icons/lu";
import { emojify } from "renderer/lib/emoji";
import { formatRelativeTime } from "renderer/lib/formatRelativeTime";
import { useDangerMode } from "renderer/stores/danger-mode";
import { openUrl } from "renderer/stores/in-app-browser";
import { type SimpleWhen, useSimpleMode } from "renderer/stores/simple-mode";
import { MetaOptionSelect } from "../all/MetaOptionSelect";
import { Linked } from "../all/TaskDetails";
import type { TaskRows } from "../all/TaskTable";
import { useTaskMeta } from "../all/task-meta";
import { useTitleOverrides } from "../all/title-overrides";
import { dueLabel, dueTone, useReminders } from "../components/Reminders";
import { usePendingFocus } from "../hooks/usePendingFocus";
import { SessionChat } from "./SessionChat";
import { STATUS_LABEL } from "./simple-rows";
import { Btn, CONTROL, FIELD, STATUS_COLOR, SWITCH } from "./ui";
import { canRunTonight, type RowActions } from "./use-row-actions";
import type { SimpleRow } from "./use-simple-rows";

/** One task: what you can do with it, its facts, and its conversation. */
export function TaskPane({
	row,
	tasks,
	actions,
	onBack,
}: {
	row: SimpleRow;
	tasks: TaskRows;
	actions: RowActions;
	onBack: () => void;
}) {
	const { item, pane } = row;
	const rename = useTitleOverrides((s) => s.rename);
	const setDue = useReminders((s) => s.setDue);
	const clearDue = useReminders((s) => s.clear);
	const project = useTaskMeta((s) => s.projects[row.key] ?? "");
	const setProject = useTaskMeta((s) => s.setProject);
	const title = emojify(row.title);

	// Odin keeps a session on screen where it is while you type in it.
	const paneId = pane?.id ?? null;
	useEffect(() => {
		usePendingFocus.getState().setShown(paneId);
		return () => usePendingFocus.getState().setShown(null);
	}, [paneId]);

	return (
		<div className="mx-auto flex h-full w-full max-w-[860px] flex-col gap-4 px-6 pt-6 pb-4">
			<header className="flex shrink-0 items-start gap-3">
				<Btn className="md:hidden" onClick={onBack}>
					Back
				</Btn>
				{item ? (
					<textarea
						key={`${row.key}:${row.title}`}
						aria-label="Task name"
						dir="auto"
						rows={1}
						defaultValue={title}
						onKeyDown={(e) => {
							if (e.key === "Escape") e.currentTarget.value = title;
							if (e.key === "Enter" || e.key === "Escape") {
								e.preventDefault();
								e.currentTarget.blur();
							}
						}}
						onBlur={(e) => {
							const next = e.currentTarget.value.trim();
							if (next !== title) rename(row.key, next);
						}}
						className="-mx-2 max-h-40 min-w-0 flex-1 resize-none rounded-[9px] bg-transparent px-2 py-1 text-[21px] font-bold leading-[1.3] outline-none [field-sizing:content] hover:bg-secondary focus:bg-secondary"
					/>
				) : (
					<h2
						dir="auto"
						className="min-w-0 flex-1 py-1 text-[21px] font-bold leading-[1.3]"
					>
						{title}
					</h2>
				)}
				{row.url && (
					<button
						type="button"
						onClick={() => row.url && openUrl(row.url)}
						className={cn(
							CONTROL,
							"bg-[#2b4058] text-link hover:brightness-125",
						)}
					>
						{row.source}
						<LuExternalLink className="size-3.5" aria-hidden />
					</button>
				)}
			</header>

			<div className="flex shrink-0 flex-wrap items-center gap-2">
				<label className={cn(CONTROL, "border border-input pr-1.5")}>
					<span className="font-medium text-muted-foreground">When</span>
					<select
						value={row.place}
						onChange={(e) =>
							actions.setWhen([row], e.target.value as SimpleWhen)
						}
						className="h-full bg-transparent pr-1 font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring [&>option]:bg-popover"
					>
						<option value="now">Now</option>
						<option value="today">Today</option>
						<option value="later">Later</option>
						{row.place === "tonight" && (
							<option value="tonight" disabled>
								Tonight
							</option>
						)}
					</select>
				</label>
				{(row.tonight || canRunTonight(row)) && (
					<label
						htmlFor="simple-tonight"
						className={cn(CONTROL, "cursor-pointer bg-secondary")}
					>
						<LuMoon className="size-3.5" aria-hidden />
						Run tonight
						<Switch
							id="simple-tonight"
							checked={row.tonight}
							onCheckedChange={(on) => actions.setTonight(row, on)}
							className={SWITCH}
						/>
					</label>
				)}
				<label className={cn(CONTROL, "bg-secondary")}>
					<LuBell className="size-3.5" aria-hidden />
					Remind me
					<input
						type="date"
						aria-label="Remind me on"
						value={row.due ?? ""}
						onChange={(e) =>
							e.target.value
								? setDue(row.key, e.target.value, row.title)
								: clearDue(row.key)
						}
						className="bg-transparent text-[13px] font-medium text-soft-foreground outline-none"
					/>
				</label>
				<Btn onClick={() => actions.done([row])}>
					<LuCircleCheck className="size-4" aria-hidden />
					Mark as done
				</Btn>
				<Btn onClick={() => actions.archive([row])}>
					<LuArchive className="size-3.5" aria-hidden />
					Archive
				</Btn>
			</div>

			<div className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-2 text-[14px]">
				<span className="flex items-center gap-2 font-semibold">
					<span
						aria-hidden
						className="size-2 rounded-full"
						style={{ background: STATUS_COLOR[row.status] }}
					/>
					{STATUS_LABEL[row.status]}
				</span>
				{item && (
					<Fact label="Project">
						<MetaOptionSelect
							kind="project"
							value={project}
							empty={<option value="">None</option>}
							onChange={(id) => setProject(row.key, id || null)}
							inputClassName="w-32 rounded bg-secondary px-1.5 outline-none"
							select={(value, onChange, options) => (
								<select
									aria-label="Project"
									value={value}
									onChange={(e) => onChange(e.target.value)}
									className="max-w-40 bg-transparent font-semibold underline underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-ring [&_option]:bg-popover"
								>
									{options}
								</select>
							)}
						/>
					</Fact>
				)}
				{row.due && (
					<Fact label="Due">
						<span
							className={cn(
								dueTone(row.due, Date.now()) === "overdue" && "text-danger",
							)}
						>
							{dueLabel(row.due, Date.now())}
						</span>
					</Fact>
				)}
				{row.at > 0 && (
					<Fact label="Updated">{formatRelativeTime(row.at)}</Fact>
				)}
				{row.person && <Fact label="With">{row.person}</Fact>}
			</div>

			{row.doneHint && (
				<div className="flex shrink-0 items-center justify-between gap-3 rounded-[12px] border border-link/50 px-4 py-2.5 text-[14px]">
					<span>
						<b>Done already?</b> {row.doneHint}
					</span>
					<Btn onClick={() => actions.done([row])}>Yes, mark as done</Btn>
				</div>
			)}

			<section className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-[12px] border border-border bg-card">
				<div className="flex h-12 shrink-0 items-center justify-between px-5">
					<h3 className="text-[15px] font-bold">Timeline</h3>
					{pane && <AutopilotSwitch paneId={pane.id} />}
				</div>
				{/* Your own words already open the conversation with Odin. */}
				{item && !(pane && item.source === "Tasks") && (
					<Original row={row} compact={!!pane} />
				)}
				<div className="flex min-h-0 flex-1 flex-col">
					{pane ? (
						<SessionChat pane={pane} alive={row.alive} />
					) : (
						item && (
							<StartBox
								key={row.key}
								starting={tasks.launchingKey === item.key}
								onStart={async (note) => {
									const started = await tasks.start(item, undefined, {
										guidelines: note,
										images: [],
									});
									if (started.ok)
										useSimpleMode.getState().setWhen(row.key, "today");
								}}
							/>
						)
					)}
				</div>
			</section>
		</div>
	);
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
	return (
		<span className="flex items-center gap-1.5 text-muted-foreground">
			{label}
			<span className="font-semibold text-foreground">{children}</span>
		</span>
	);
}

function AutopilotSwitch({ paneId }: { paneId: string }) {
	const on = useDangerMode((s) => !!s.on[paneId]);
	const toggle = useDangerMode((s) => s.toggle);
	return (
		<label
			htmlFor="simple-autopilot"
			title="On: Odin goes on by itself, without asking you between steps"
			className="flex cursor-pointer items-center gap-2 text-[14px] font-medium text-soft-foreground"
		>
			Autopilot
			<Switch
				id="simple-autopilot"
				checked={on}
				onCheckedChange={(next) => toggle(paneId, next)}
				className={SWITCH}
			/>
		</label>
	);
}

/** What started the task, in the words it was sent in. */
function Original({ row, compact }: { row: SimpleRow; compact: boolean }) {
	const { item } = row;
	const text = item?.mention?.text ?? item?.body?.trim();
	if (!item || (!text && !item.image)) return null;
	const who = item.mention?.author ?? item.person;
	return (
		<div className="shrink-0 px-5 pb-4">
			<p className="mb-2 text-[14px] text-muted-foreground">
				<b className="text-foreground">{who ? `${who} wrote` : "The task"}</b>
				{item.context && `, ${item.context}`}
			</p>
			<div
				dir="auto"
				className={cn(
					"cursor-text select-text overflow-y-auto whitespace-pre-wrap break-words rounded-[9px] bg-muted px-4 py-3 text-[15px] leading-[23px]",
					compact ? "max-h-[118px]" : "max-h-[45vh]",
				)}
			>
				{item.image && (
					<img
						src={item.image}
						alt={row.title}
						className="max-h-[240px] max-w-full rounded-[6px] object-contain"
					/>
				)}
				{text && <Linked text={text.slice(0, 6000)} />}
			</div>
		</div>
	);
}

function StartBox({
	starting,
	onStart,
}: {
	starting: boolean;
	onStart: (note: string) => Promise<void>;
}) {
	const [note, setNote] = useState("");
	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				if (!starting) void onStart(note);
			}}
			className="mt-auto flex shrink-0 items-end gap-2 border-t border-border p-4"
		>
			<textarea
				aria-label="Note for Odin"
				dir="auto"
				rows={2}
				value={note}
				onChange={(e) => setNote(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
						e.preventDefault();
						e.currentTarget.form?.requestSubmit();
					}
				}}
				placeholder="Add a note for Odin before you start (optional)"
				className={cn(
					FIELD,
					"max-h-40 resize-none py-2 [field-sizing:content]",
				)}
			/>
			<Btn primary type="submit" disabled={starting}>
				{starting ? "Starting..." : "Start task"}
			</Btn>
		</form>
	);
}
