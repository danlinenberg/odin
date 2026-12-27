import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@odin/ui/dialog";
import { toast } from "@odin/ui/sonner";
import { cn } from "@odin/ui/utils";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import type { AgentSkill } from "lib/trpc/routers/skills";
import { useId, useState } from "react";
import { useLaunchTaskSession } from "renderer/hooks/useLaunchTaskSession";
import { electronTrpc } from "renderer/lib/electron-trpc";
import {
	type OdinRule,
	reposOf,
	useOdinRules,
} from "renderer/stores/odin-rules";
import { useTabsStore } from "renderer/stores/tabs/store";
import {
	cronOf,
	DEFAULT_SCHEDULE,
	isValidCron,
	nextRun,
	onceInputDate,
	type Repeat,
	SHORT_DAYS,
	scheduleOf,
	WEEKDAY_NAMES,
} from "shared/cron";
import { BOARD_TAGS, readCustomTags } from "shared/odin-tags";
import {
	RemindButton,
	remindSession,
	useOpenReminder,
	useResumeReminder,
} from "../board/SessionReminders";
import {
	FEED_LIST,
	FEED_ROW,
	ROW_LIVE_BUTTON,
	ROW_META,
	ROW_PRIMARY_BUTTON,
	RowActions,
} from "../components/FeedChrome";
import { BUTTON, PILL } from "../components/pill";
import {
	dayOf,
	dueLabel,
	isDue,
	isNote,
	type Reminder,
	useOpenReminders,
	useReminders,
} from "../components/Reminders";
import { matchRepos, repoLabel } from "../components/repo-picker";
import {
	BuiltinChip,
	NEXT_RUN_FORMAT,
	SkillChip,
	TaskBox,
} from "../components/TaskBox";
import { automationRun } from "../hooks/useAutomationRunner";
import {
	type OdinTask,
	parseTask,
	taskText,
	useMyTasks,
} from "../hooks/useOdinTasks";
import { useOdinWorkspace } from "../hooks/useOdinWorkspace";
import { usePendingFocus } from "../hooks/usePendingFocus";

type View = "schedules" | "rules" | "reminders";

export const Route = createFileRoute("/_authenticated/_odin/automations/")({
	// The board's Reminders bar links straight to the Reminders tab.
	validateSearch: (search: Record<string, unknown>): { view?: View } =>
		search.view === "rules" || search.view === "reminders"
			? { view: search.view }
			: {},
	component: AutomationsPage,
});

const CRON_HELP =
	"minute hour day-of-month month day-of-week - e.g. 0 9 * * 1-5 for weekdays at 09:00.";

/** What the Repeat menu offers, in order. */
const REPEATS: [Repeat, string][] = [
	// "On Thursday, do X": one run on a date, then the row pauses itself.
	["once", "Once"],
	["15m", "Every 15 minutes"],
	["30m", "Every 30 minutes"],
	["hourly", "Every hour"],
	["daily", "Every day"],
	// One entry, not "Every weekday" and "Every week": both were the same
	// schedule with a different number of days ticked, and two menu entries for
	// one thing is two places for it to disagree. It opens on Mon-Fri, so the
	// common case is still no clicks.
	["days", "On certain days"],
	["monthly", "Every month"],
];

const FIELD =
	"cursor-pointer rounded-[6px] bg-secondary px-1.5 py-[3px] text-[11px] font-semibold text-muted-foreground outline-none transition-colors hover:text-foreground focus:text-foreground";

const HOURS = Array.from({ length: 24 }, (_, hour) =>
	String(hour).padStart(2, "0"),
);

const MINUTES = Array.from({ length: 12 }, (_, i) =>
	String(i * 5).padStart(2, "0"),
);

/**
 * The hour and the minute, as two menus.
 *
 * Not `<input type="time">`: Chromium draws that popup itself - a tall
 * blue-highlighted spinner that ignores the palette and can't be styled, which
 * is a jarring thing to hit in the middle of a dark toolbar. Two selects are
 * the same two numbers, in the app's own clothes, and they open as the
 * platform's ordinary menu like every other field on this row.
 */
function TimeFields({
	time,
	onChange,
}: {
	time: string;
	onChange: (time: string) => void;
}) {
	const [hh = "09", mm = "00"] = time.split(":");
	return (
		<span className="flex items-center gap-[3px]">
			<select
				aria-label="Hour"
				value={hh}
				onChange={(event) => onChange(`${event.target.value}:${mm}`)}
				className={FIELD}
			>
				{HOURS.map((hour) => (
					<option key={hour} value={hour}>
						{hour}
					</option>
				))}
			</select>
			<span className="text-[11px] text-muted-foreground">:</span>
			<select
				aria-label="Minute"
				value={mm}
				onChange={(event) => onChange(`${hh}:${event.target.value}`)}
				className={FIELD}
			>
				{/* A cron already set to :07 by hand keeps it rather than snapping
				    to the nearest five minutes the moment the menu is drawn. */}
				{!MINUTES.includes(mm) && <option value={mm}>{mm}</option>}
				{MINUTES.map((minute) => (
					<option key={minute} value={minute}>
						{minute}
					</option>
				))}
			</select>
		</span>
	);
}

/**
 * When a job runs, said in the terms people think in - a repeat, a day, a
 * time. Cron is still what's stored and matched; nobody has to write one.
 *
 *
 * Anything the menu can't express (`0 9 * * 1,3,5`) stays a cron: the Custom
 * entry shows it verbatim in a text field rather than rounding it to the
 * nearest preset.
 */
function ScheduleFields({
	cron,
	onChange,
}: {
	cron: string;
	onChange: (cron: string) => void;
}) {
	// Custom is sticky once chosen, so picking it doesn't immediately snap back
	// on a cron the menu happens to be able to express.
	const [wantsCustom, setWantsCustom] = useState(false);
	const [draft, setDraft] = useState<string | null>(null);
	const parsed = scheduleOf(cron);
	const schedule = parsed ?? DEFAULT_SCHEDULE;
	const custom = wantsCustom || !parsed;
	const set = (patch: Partial<typeof schedule>) =>
		onChange(cronOf({ ...schedule, ...patch }));

	const text = draft ?? cron;
	const commit = () => {
		setDraft(null);
		const next = text.trim();
		if (next === cron) return;
		if (!isValidCron(next)) return toast.error(`Not a schedule. ${CRON_HELP}`);
		onChange(next);
	};

	return (
		<div className="flex flex-wrap items-center gap-1.5">
			<select
				aria-label="Repeat"
				value={custom ? "custom" : schedule.repeat}
				onChange={(event) => {
					const value = event.target.value;
					setWantsCustom(value === "custom");
					if (value === "once") {
						// Tomorrow, not the placeholder date: the likeliest pick.
						const at = new Date(Date.now() + 86_400_000);
						const two = (n: number) => String(n).padStart(2, "0");
						set({
							repeat: "once",
							date: `${two(at.getMonth() + 1)}-${two(at.getDate())}`,
						});
					} else if (value !== "custom") set({ repeat: value as Repeat });
				}}
				className={FIELD}
			>
				{REPEATS.map(([value, label]) => (
					<option key={value} value={value}>
						{label}
					</option>
				))}
				<option value="custom">Custom cron…</option>
			</select>

			{custom ? (
				<input
					value={text}
					spellCheck={false}
					aria-label="Cron expression"
					placeholder="0 9 * * 1-5"
					title={CRON_HELP}
					onChange={(event) => setDraft(event.target.value)}
					onBlur={commit}
					onKeyDown={(event) => {
						if (event.key === "Enter") commit();
					}}
					className={cn(
						"w-[124px] rounded-[6px] border bg-background px-2 py-[2px] font-mono text-[11px] text-foreground outline-none",
						text.trim() && !isValidCron(text)
							? "border-danger"
							: "border-border focus:border-primary",
					)}
				/>
			) : (
				<>
					{schedule.repeat === "days" && (
						/* Seven toggles rather than a multi-select: which days are on is
						   the answer, and a row of them shows it without opening
						   anything. */
						<span className="flex items-center gap-[3px]">
							{SHORT_DAYS.map((name, index) => {
								const on = schedule.weekdays.includes(index);
								return (
									<button
										key={name}
										type="button"
										aria-label={WEEKDAY_NAMES[index]}
										aria-pressed={on}
										// Turning the last one off would leave a schedule that
										// never fires and no way back except Custom, so the last
										// lit day stays lit.
										onClick={() =>
											set({
												weekdays: on
													? schedule.weekdays.filter((d) => d !== index)
													: [...schedule.weekdays, index],
											})
										}
										disabled={on && schedule.weekdays.length === 1}
										className={cn(
											"rounded-[5px] px-[5px] py-[3px] text-[11px] font-semibold transition-colors",
											on
												? "bg-primary/15 text-primary ring-1 ring-inset ring-primary/30"
												: // muted, not faint: an unpicked day still has to be
													// readable (odin-palette-contrast).
													"bg-secondary text-muted-foreground hover:text-foreground",
										)}
									>
										{name}
									</button>
								);
							})}
						</span>
					)}
					{schedule.repeat === "once" && (
						<input
							type="date"
							aria-label="Date"
							value={onceInputDate(cron)}
							onChange={(event) => {
								// "YYYY-MM-DD"; cron keeps the month and day.
								if (event.target.value)
									set({ date: event.target.value.slice(5) });
							}}
							className={FIELD}
						/>
					)}
					{schedule.repeat === "monthly" && (
						<select
							aria-label="Day of the month"
							// 1–28 only: the 29th-31st don't happen every month, and a
							// job that skips February isn't a monthly job.
							value={schedule.day}
							onChange={(event) => set({ day: Number(event.target.value) })}
							className={FIELD}
						>
							{Array.from({ length: 28 }, (_, i) => i + 1).map((day) => (
								<option key={day} value={day}>
									Day {day}
								</option>
							))}
						</select>
					)}
					{schedule.repeat !== "15m" &&
						schedule.repeat !== "30m" &&
						schedule.repeat !== "hourly" && (
							<>
								<span className="text-[11px] text-muted-foreground">at</span>
								<TimeFields
									time={schedule.time}
									onChange={(time) => set({ time })}
								/>
							</>
						)}
				</>
			)}
		</div>
	);
}

// Picking a <datalist> option marks the field as autofilled, and Chromium then
// paints it pale blue with an !important background - an inset shadow is the
// only thing that covers it.
const RULE_INPUT =
	"min-w-0 flex-1 rounded-[6px] border border-border bg-background px-2 py-1 text-[12px] text-foreground outline-none placeholder:text-faint-foreground focus:border-primary autofill:shadow-[inset_0_0_0_1000px_var(--background)] autofill:[-webkit-text-fill-color:#f5f5f7]";

/**
 * Chromium's datalist popup can't be styled: a long label runs under the value
 * and overprints it. Keep the first sentence, capped.
 */
function shortLabel(description: string): string {
	const sentence = description.split(/(?<=\.)\s/)[0] ?? "";
	return sentence.length > 60 ? `${sentence.slice(0, 59)}…` : sentence;
}

/** Every skill as "/name", for the Do field's suggestions. */
function SkillOptions({ id }: { id: string }) {
	const { data: skills } = electronTrpc.skills.list.useQuery();
	return (
		<datalist id={id}>
			{skills?.map((skill) => (
				<option key={skill.name} value={`run /${skill.name}`}>
					{shortLabel(skill.description)}
				</option>
			))}
		</datalist>
	);
}

/** "in" / "not in" - whether the repos beside it are the only ones or the ones left out. */
function RepoModeToggle({
	exclude,
	onChange,
}: {
	exclude: boolean;
	onChange: (exclude: boolean) => void;
}) {
	return (
		<button
			type="button"
			title={
				exclude
					? "Every repo except these - click for only these"
					: "Only these repos - click for every repo except them"
			}
			onClick={() => onChange(!exclude)}
			className={cn(
				"shrink-0 rounded-[6px] px-1.5 py-[2px] text-[11px] font-semibold hover:bg-secondary",
				exclude ? "text-danger" : "text-muted-foreground",
			)}
		>
			{exclude ? "not in" : "in"}
		</button>
	);
}

/**
 * The repos a rule is pinned to, as removable chips - none leaves it on every
 * session. Type any part of a path to search the checkouts; picking from the
 * list adds it at once, typed text resolves on Enter or blur, the same way the
 * new-session dialog's repo field does (`matchRepos`).
 */
function RepoPicker({
	value,
	onChange,
}: {
	value: string[];
	onChange: (repos: string[]) => void;
}) {
	const { data: repos = [] } = electronTrpc.repos.list.useQuery();
	const listId = useId();
	const [draft, setDraft] = useState("");
	const addRepo = (repo: string) => {
		setDraft("");
		if (!value.includes(repo)) onChange([...value, repo]);
	};
	const commit = () => {
		if (!draft.trim()) return;
		const hits = matchRepos(repos, draft);
		if (hits.length === 1) return addRepo(hits[0] as string);
		toast.error(
			hits.length > 1
				? `"${draft}" matches ${hits.length} repos - type more of the path.`
				: `No repo matches "${draft}".`,
		);
	};
	return (
		<div className="flex min-w-0 max-w-[45%] flex-wrap items-center gap-1">
			{value.map((repo) => (
				<span
					key={repo}
					title={repo}
					className="flex items-center gap-1 rounded-[6px] bg-secondary px-1.5 py-[2px] text-[11px] font-semibold text-foreground"
				>
					{repoLabel(repo)}
					<button
						type="button"
						aria-label={`Remove ${repo}`}
						onClick={() => onChange(value.filter((r) => r !== repo))}
						className="text-muted-foreground hover:text-foreground"
					>
						✕
					</button>
				</span>
			))}
			<input
				aria-label="Add repo"
				list={listId}
				value={draft}
				placeholder={value.length ? "+ repo" : "any repo"}
				title="Search your git checkouts"
				onChange={(event) => {
					const text = event.target.value;
					// A pick from the datalist is a whole path - take it right away.
					if (repos.includes(text)) addRepo(text);
					else setDraft(text);
				}}
				onBlur={commit}
				onKeyDown={(event) => {
					if (event.key === "Enter") commit();
				}}
				className={cn(RULE_INPUT, "w-[110px] flex-none")}
			/>
			<datalist id={listId}>
				{repos
					.filter((path) => !value.includes(path))
					.map((path) => (
						<option key={path} value={path}>
							{repoLabel(path)}
						</option>
					))}
			</datalist>
		</div>
	);
}

function TagPicker({
	value,
	onChange,
}: {
	value: string[];
	onChange: (tags: string[]) => void;
}) {
	const options = [...new Set([...BOARD_TAGS, ...readCustomTags()])].filter(
		(tag) => !value.includes(tag),
	);
	return (
		<span className="flex flex-wrap items-center gap-1">
			{value.map((tag) => (
				<span
					key={tag}
					className="flex items-center gap-1 rounded-[6px] bg-secondary px-1.5 py-[2px] text-[11px] font-semibold text-foreground"
				>
					#{tag}
					<button
						type="button"
						aria-label={`Remove #${tag}`}
						onClick={() => onChange(value.filter((t) => t !== tag))}
						className="text-muted-foreground hover:text-foreground"
					>
						✕
					</button>
				</span>
			))}
			<select
				aria-label="Only run when a session has this tag"
				title="Optional. With a tag set, the automation runs only if some open session on the board has that tag."
				value=""
				onChange={(event) => onChange([...value, event.target.value])}
				className={cn(RULE_INPUT, "w-auto flex-none")}
			>
				<option value="" disabled>
					{value.length ? "+ tag" : "+ tag (optional)"}
				</option>
				{options.map((tag) => (
					<option key={tag} value={tag}>
						#{tag}
					</option>
				))}
			</select>
			{value.length > 0 && (
				<span className={ROW_META}>
					runs only if a session has{" "}
					{value.length > 1 ? "one of these tags" : "this tag"}
				</span>
			)}
		</span>
	);
}

/**
 * One rule, edited in place. The fields hold a draft and write it back on
 * blur, so typing doesn't rewrite localStorage on every keystroke.
 */
function RuleRow({ rule }: { rule: OdinRule }) {
	const { update, remove } = useOdinRules();
	const [when, setWhen] = useState(rule.when);
	const [action, setAction] = useState(rule.action);
	// Emptying a field would leave a rule that says nothing; put it back.
	const commit = () => {
		if (!when.trim() || !action.trim()) {
			setWhen(rule.when);
			setAction(rule.action);
			return;
		}
		if (when.trim() !== rule.when || action.trim() !== rule.action)
			update(rule.id, { when: when.trim(), action: action.trim() });
	};
	return (
		<div
			className={cn(
				FEED_ROW,
				"flex items-center gap-2 border-l-2 border-l-primary/60",
				rule.paused && "border-l-input opacity-60",
			)}
		>
			<span className="text-[11px] text-muted-foreground">When</span>
			<input
				aria-label="When"
				value={when}
				onChange={(event) => setWhen(event.target.value)}
				onBlur={commit}
				className={RULE_INPUT}
			/>
			<span className="text-[11px] text-muted-foreground">do</span>
			<input
				aria-label="Do"
				list="odin-rule-skills"
				value={action}
				onChange={(event) => setAction(event.target.value)}
				onBlur={commit}
				className={RULE_INPUT}
			/>
			<RepoModeToggle
				exclude={!!rule.exclude}
				onChange={(exclude) =>
					update(rule.id, { exclude: exclude || undefined })
				}
			/>
			<RepoPicker
				value={reposOf(rule.repos) ?? []}
				onChange={(repos) =>
					update(rule.id, { repos: repos.length ? repos : undefined })
				}
			/>
			<button
				type="button"
				title={
					rule.paused
						? "Resume - hand it to new sessions again"
						: "Pause - keep it, stop handing it out"
				}
				onClick={() => update(rule.id, { paused: !rule.paused })}
				className="shrink-0 rounded-[7px] px-2 py-1 text-xs font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground"
			>
				{rule.paused ? "Resume" : "Pause"}
			</button>
			<RowActions>
				<button
					type="button"
					title="Delete this rule"
					onClick={() => remove(rule.id)}
					className="rounded-[7px] px-2 py-1 text-xs font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground"
				>
					✕
				</button>
			</RowActions>
		</div>
	);
}

/**
 * Rules - what an agent does when something comes up, rather than at a time.
 * Each one rides in the launch prompt of every session Odin starts from here
 * on; a session already running, or one you resume, has the prompt it had.
 */
function RulesPanel() {
	const { rules, add } = useOdinRules();
	const [when, setWhen] = useState("");
	const [action, setAction] = useState("");
	const [repos, setRepos] = useState<string[]>([]);
	const [exclude, setExclude] = useState(false);
	const submit = () => {
		if (!when.trim() || !action.trim())
			return toast.error("A rule needs both a when and a do.");
		add(when, action, repos, exclude);
		setWhen("");
		setAction("");
		setRepos([]);
		setExclude(false);
	};
	const onEnter = (event: React.KeyboardEvent) => {
		if (event.key === "Enter") submit();
	};
	return (
		<>
			<SkillOptions id="odin-rule-skills" />
			<div className="flex shrink-0 items-center gap-2 border-b border-border px-[18px] py-3">
				<span className="text-[11px] text-muted-foreground">When</span>
				<input
					aria-label="When"
					value={when}
					placeholder="you open a pull request"
					onChange={(event) => setWhen(event.target.value)}
					onKeyDown={onEnter}
					className={RULE_INPUT}
				/>
				<span className="text-[11px] text-muted-foreground">do</span>
				<input
					aria-label="Do"
					list="odin-rule-skills"
					value={action}
					placeholder="run /pr-iterate on it"
					onChange={(event) => setAction(event.target.value)}
					onKeyDown={onEnter}
					className={RULE_INPUT}
				/>
				<RepoModeToggle exclude={exclude} onChange={setExclude} />
				<RepoPicker value={repos} onChange={setRepos} />
				<button type="button" onClick={submit} className={ROW_PRIMARY_BUTTON}>
					Add rule
				</button>
			</div>
			<div className={FEED_LIST}>
				{rules.length === 0 && (
					<div className="px-2 py-8 text-center text-xs text-muted-foreground">
						No rules. Say what should happen when - every session Odin starts
						gets told.
					</div>
				)}
				{rules.map((rule) => (
					<RuleRow key={rule.id} rule={rule} />
				))}
			</div>
		</>
	);
}

/**
 * Automations - the tasks that start themselves.
 *
 * Its own panel rather than another tab in the feed strip: every feed there
 * answers "what's waiting on me", and an automation is the opposite of that.
 * They still show up in My Tasks, marked amber with their schedule, so the
 * list you scan doesn't hide a job that's about to run on its own.
 */
function AutomationsPage() {
	const [view, setView] = useState<View>(Route.useSearch().view ?? "schedules");
	return (
		<div className="flex h-full flex-col">
			<div className="flex items-center gap-2.5 border-b border-border px-[18px] py-2.5">
				<span className="text-[13px] font-semibold text-foreground">
					Automations
				</span>
				{/* A segmented control, not two bare labels: the unselected one has
				    to look clickable too, or it reads as a caption. */}
				<div
					role="tablist"
					className="flex items-center gap-[2px] rounded-[8px] border border-border bg-background p-[2px]"
				>
					{(
						[
							["schedules", "Schedules"],
							["rules", "Rules"],
							["reminders", "Reminders"],
						] as const
					).map(([value, label]) => (
						<button
							key={value}
							type="button"
							role="tab"
							aria-selected={view === value}
							onClick={() => setView(value)}
							className={cn(
								"cursor-pointer rounded-[6px] px-2.5 py-[3px] text-[12px] font-semibold transition-colors",
								view === value
									? BUTTON.selected
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							{label}
						</button>
					))}
				</div>
				<span className="text-[12px] text-muted-foreground">
					{view === "schedules"
						? "tasks that start themselves, on a cron - while Odin is open"
						: view === "rules"
							? "what every session Odin starts should do when something comes up"
							: "every reminder you set - your own, snoozed sessions and dated feed rows, soonest first"}
				</span>
			</div>
			{view === "schedules" ? (
				<SchedulesPanel />
			) : view === "rules" ? (
				<RulesPanel />
			) : (
				<RemindersPanel />
			)}
		</div>
	);
}

/**
 * Every reminder - snoozed sessions and dated feed rows - soonest first. The board only shows sessions once
 * they're due. Resume early, move the day, or drop it.
 */
function RemindersPanel() {
	const reminders = useOpenReminders();
	const notifyAt = useReminders((s) => s.notifyAt);
	const clear = useReminders((s) => s.clear);
	const setDue = useReminders((s) => s.setDue);
	const setReminder = useReminders((s) => s.setReminder);
	const { resume, isLaunching } = useResumeReminder();
	const open = useOpenReminder();
	const now = Date.now();
	const rows = Object.entries(reminders)
		// Every reminder, not just snoozed sessions: a due date set on a feed row
		// (Next in line, All) pings the same way and belongs on the same list.
		.toSorted(([, a], [, b]) =>
			(a.due + (a.at ?? notifyAt)).localeCompare(b.due + (b.at ?? notifyAt)),
		);
	return (
		<>
			<NewReminder />
			<div className={FEED_LIST}>
				{rows.length === 0 && (
					<div className="px-2 py-8 text-center text-xs text-muted-foreground">
						No reminders. Write one above, click the bell on a board session, or
						set a due date on a feed row.
					</div>
				)}
				{rows.map(([key, r]) => (
					<div
						key={key}
						className={cn(
							FEED_ROW,
							"border-l-2",
							isDue(r.due, now, r.at) ? "border-l-attention" : "border-l-input",
						)}
					>
						<div className="flex items-start gap-3">
							<div className="min-w-0 flex-1">
								{/* Selectable and whole (the app is select-none), so a
								    command written into a reminder can be copied out. */}
								<span
									dir="auto"
									className="block cursor-text select-text whitespace-pre-wrap break-words text-[13px] font-semibold text-foreground"
								>
									{r.title}
								</span>
								{r.resume?.brief && (
									<span
										dir="auto"
										className="mt-1 block cursor-text select-text truncate text-[12px] text-muted-foreground"
									>
										{r.resume.brief.replace(/\s+/g, " ")}
									</span>
								)}
								<div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px]">
									<WhenChip itemKey={key} reminder={r} />
									<span className={ROW_META}>
										{r.resume
											? r.resume.cwd.split("/").pop()
											: isNote(key)
												? "reminder"
												: key.split(":")[0]}
									</span>
									{r.resume?.setAt && (
										<span className={ROW_META}>
											snoozed{" "}
											{new Date(r.resume.setAt).toLocaleString(undefined, {
												month: "short",
												day: "numeric",
												hour: "2-digit",
												minute: "2-digit",
											})}
										</span>
									)}
								</div>
							</div>
							<div className="flex shrink-0 items-center gap-1.5">
								{isNote(key) ? (
									<button
										type="button"
										title="Done - drop the reminder"
										onClick={() => clear(key)}
										className={ROW_PRIMARY_BUTTON}
									>
										Done
									</button>
								) : r.resume ? (
									<button
										type="button"
										disabled={isLaunching}
										onClick={() => void resume(key)}
										className={ROW_PRIMARY_BUTTON}
									>
										↻ Resume now
									</button>
								) : (
									<button
										type="button"
										onClick={() => open(key)}
										className={ROW_PRIMARY_BUTTON}
									>
										Open
									</button>
								)}
								<RemindButton
									label="Move"
									onPick={(day, at) =>
										r.resume
											? remindSession(
													{
														sessionId: r.resume.sessionId,
														cwd: r.resume.cwd,
														title: r.title,
														brief: r.resume.brief,
													},
													day,
													at,
												)
											: isNote(key)
												? setReminder(key, { ...r, due: day, at: at ?? r.at })
												: at
													? setReminder(key, { due: day, title: r.title, at })
													: setDue(key, day, r.title)
									}
									className="rounded-[7px] px-2 py-1 text-xs font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground"
								/>
								<button
									type="button"
									title="Drop this reminder"
									onClick={() => clear(key)}
									className="rounded-[7px] px-2 py-1 text-xs font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground"
								>
									✕
								</button>
							</div>
						</div>
					</div>
				))}
			</div>
		</>
	);
}

/**
 * When a reminder fires, as a chip. Click it to change the day or the time in
 * place, with the same day field and hour and minute menus as the box above.
 * A new day or time arms it again, like Move does.
 */
function WhenChip({
	itemKey,
	reminder,
}: {
	itemKey: string;
	reminder: Reminder;
}) {
	const notifyAt = useReminders((s) => s.notifyAt);
	const setReminder = useReminders((s) => s.setReminder);
	const [editing, setEditing] = useState(false);
	const now = Date.now();
	const at = reminder.at ?? notifyAt;
	if (editing)
		return (
			<span className="flex items-center gap-1.5">
				<input
					type="date"
					aria-label="Day"
					value={reminder.due}
					min={dayOf(now)}
					onChange={(event) =>
						event.target.value &&
						setReminder(itemKey, { ...reminder, due: event.target.value })
					}
					style={{ colorScheme: "dark" }}
					className={FIELD}
				/>
				<span className="text-muted-foreground">at</span>
				<TimeFields
					time={at}
					onChange={(time) => setReminder(itemKey, { ...reminder, at: time })}
				/>
				<button
					type="button"
					title="Close - the new day and time are already saved"
					onClick={() => setEditing(false)}
					className="rounded-[5px] px-[7px] py-[1px] font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground"
				>
					OK
				</button>
			</span>
		);
	const due = isDue(reminder.due, now, reminder.at);
	return (
		<button
			type="button"
			title="Change the day or time"
			onClick={() => setEditing(true)}
			className={cn(
				"cursor-pointer rounded-[5px] px-[7px] py-[1px] font-semibold transition-colors hover:text-foreground",
				due ? PILL.attention : "bg-secondary text-muted-foreground",
			)}
		>
			{due
				? `Due ${dueLabel(reminder.due, now)} - on the board`
				: `${dueLabel(reminder.due, now)} at ${at}`}
		</button>
	);
}

/**
 * A reminder of your own - "call the bank", "renew the cert" - that needs no
 * task or session behind it. It lands in the same store as the rest, so the
 * same minute ticker pings it and the board bar shows it when it's due.
 */
function NewReminder() {
	const notifyAt = useReminders((s) => s.notifyAt);
	const addNote = useReminders((s) => s.addNote);
	const [text, setText] = useState("");
	const [day, setDay] = useState(() => dayOf(Date.now()));
	const [time, setTime] = useState(notifyAt);
	const submit = () => {
		if (!text.trim()) return toast.error("Write what to remind you about.");
		if (!day) return toast.error("Pick a day.");
		addNote(text, day, time);
		setText("");
	};
	return (
		<div className="flex shrink-0 items-center gap-2 border-b border-border px-[18px] py-3">
			<span className="text-[11px] text-muted-foreground">Remind me to</span>
			<input
				aria-label="Reminder"
				dir="auto"
				value={text}
				placeholder="call the bank"
				onChange={(event) => setText(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter") submit();
				}}
				className={RULE_INPUT}
			/>
			<span className="text-[11px] text-muted-foreground">on</span>
			<input
				type="date"
				aria-label="Day"
				value={day}
				min={dayOf(Date.now())}
				onChange={(event) => setDay(event.target.value)}
				// Chromium draws the calendar popup in the element's own colour
				// scheme, and the app is dark whatever the OS is set to.
				style={{ colorScheme: "dark" }}
				className={FIELD}
			/>
			<span className="text-[11px] text-muted-foreground">at</span>
			<TimeFields time={time} onChange={setTime} />
			<button type="button" onClick={submit} className={ROW_PRIMARY_BUTTON}>
				Add reminder
			</button>
		</div>
	);
}

/**
 * One schedule, whole: its prompt in a box tall enough to read, with its
 * repeat and tags. Nothing is written until Save, which says so in a toast;
 * Cancel or Esc leaves the schedule as it was.
 */
function ScheduleEditDialog({
	task,
	skills,
	onClose,
}: {
	task: OdinTask;
	skills?: AgentSkill[];
	onClose: () => void;
}) {
	const { edit, setCron, setTags } = useMyTasks();
	const [text, setText] = useState(() => taskText(task));
	const [cron, setCronDraft] = useState(task.cron ?? "");
	const [tags, setTagsDraft] = useState(task.tags ?? []);
	const hasTitle = !!parseTask(text).title;
	const save = () => {
		// An emptied prompt is not a schedule; the row's X is how one is deleted.
		if (!hasTitle) return;
		if (!isValidCron(cron)) return toast.error(`Not a schedule. ${CRON_HELP}`);
		edit(task.id, text);
		if (cron.trim() !== task.cron) setCron(task.id, cron.trim());
		if (tags.join() !== (task.tags ?? []).join()) setTags(task.id, tags);
		onClose();
		const next = task.paused ? null : nextRun(cron);
		toast.success(
			next
				? `Saved - runs ${next.toLocaleString(undefined, NEXT_RUN_FORMAT)}`
				: "Saved",
		);
	};
	return (
		<Dialog open onOpenChange={(open) => !open && onClose()}>
			<DialogContent
				aria-label="Edit schedule"
				showCloseButton={false}
				// A click outside must not throw away a long prompt half edited.
				onInteractOutside={(event) => event.preventDefault()}
				// Esc is handled below instead: the Skill menu takes its own Esc
				// first, and Radix would close the dialog under it.
				onEscapeKeyDown={(event) => event.preventDefault()}
				onKeyDown={(event) => {
					if (event.key === "Escape") onClose();
				}}
				// No translate: the Skill menu places itself in window coordinates,
				// and a translated box would be what it is measured from.
				className="inset-x-0 top-[8vh] mx-auto flex h-[620px] max-h-[84vh] w-[760px] max-w-[92vw] translate-x-0 translate-y-0 flex-col gap-3 bg-popover p-4 [translate:none] sm:max-w-[92vw]"
			>
				<DialogTitle className="text-[13px]">Edit schedule</DialogTitle>
				<DialogDescription className="sr-only">
					The whole prompt, when it runs and its tags. Save writes it.
				</DialogDescription>
				<div className="min-h-0 grow">
					<TaskBox
						value={text}
						autoFocus
						skills={skills}
						hidePriority
						placeholder="What should run on a schedule?"
						onChange={setText}
						onSubmit={save}
					/>
				</div>
				<div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
					<span className="text-[11px] text-muted-foreground">Repeat</span>
					<ScheduleFields cron={cron} onChange={setCronDraft} />
					<TagPicker value={tags} onChange={setTagsDraft} />
				</div>
				<div className="flex items-center gap-2 border-t border-border pt-3">
					<span className="text-[11px] text-faint-foreground">
						esc to cancel
					</span>
					<div className="flex-1" />
					<button
						type="button"
						onClick={onClose}
						className="rounded-[7px] px-3 py-1 text-xs font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground"
					>
						Cancel
					</button>
					<button
						type="button"
						disabled={!hasTitle}
						onClick={save}
						className={cn(
							"rounded-[7px] px-3.5 py-1 text-xs font-semibold disabled:opacity-40",
							BUTTON.primary,
						)}
					>
						Save
					</button>
				</div>
			</DialogContent>
		</Dialog>
	);
}

function SchedulesPanel() {
	const {
		automations,
		add,
		remove,
		setCron,
		setPaused,
		setHere,
		setKeep,
		setPane,
		setTags,
	} = useMyTasks();
	const { data: hostConfig } = electronTrpc.remoteHost.get.useQuery();
	const hostName = hostConfig?.host?.on
		? hostConfig.host.name || hostConfig.host.instanceId
		: null;
	const [draft, setDraft] = useState("");
	const [draftCron, setDraftCron] = useState("0 9 * * 1-5");
	const [editingId, setEditingId] = useState<string | null>(null);
	const editing = automations.find((task) => task.id === editingId);
	const { ensureWorkspace } = useOdinWorkspace();
	const { launch, isLaunching, launchingKey } = useLaunchTaskSession();
	const navigate = useNavigate();
	const panes = useTabsStore((s) => s.panes);
	// The agent's own skills, for the compose box and every edit box below.
	const { data: skills } = electronTrpc.skills.list.useQuery();

	/** The session this automation's last run started, while it's still open. */
	const livePaneId = (task: OdinTask) => {
		if (!task.paneId) return null;
		const pane = panes[task.paneId];
		return pane && !pane.completed ? pane.id : null;
	};

	/** The same launch the scheduler makes, off a button instead of the clock. */
	const runNow = async (task: OdinTask) => {
		const run = automationRun(task, panes);
		if (run === null)
			return toast.info(
				`No open session has ${task.tags?.map((tag) => `#${tag}`).join(" or ")} - nothing to run.`,
			);
		const ensured = await ensureWorkspace();
		if (!ensured.ok) return toast.error(ensured.error);
		const result = await launch({
			key: task.id,
			workspaceId: ensured.workspace.id,
			title: task.title,
			...run,
			tags: ["automation"],
			skill: task.skill,
			repoPath: task.repo,
			...(task.here ? { onHost: false } : {}),
		});
		if (!result.ok) return toast.error(result.error);
		setPane(task.id, result.paneId);
		usePendingFocus.getState().focus(result.paneId);
		navigate({ to: "/board" });
	};

	const addAutomation = () => {
		if (!isValidCron(draftCron))
			return toast.error(`Not a schedule. ${CRON_HELP}`);
		add(draft, draftCron.trim());
		setDraft("");
		// Say when it will run, so a wrong day or time is caught now, not after.
		const next = nextRun(draftCron);
		toast.success(
			next
				? `Scheduled - runs ${next.toLocaleString(undefined, NEXT_RUN_FORMAT)}`
				: "Scheduled - but this schedule never fires",
		);
	};

	return (
		<>
			<div className="shrink-0 border-b border-border px-[18px] py-3">
				{/* TaskBox is `h-full` so a dialog can stretch it. Left as a direct
				    child here it claims this whole block - schedule row included -
				    and its fields paint over the first automation below. Its own
				    auto-height wrapper is what makes `h-full` mean "as tall as the
				    box wants". */}
				<div>
					<TaskBox
						value={draft}
						skills={skills}
						// Priority says which task you'd do first. An automation has a
						// time instead - the schedule below is its whole answer.
						hidePriority
						placeholder="What should run on a schedule?"
						onChange={setDraft}
						onSubmit={addAutomation}
						onCancel={() => setDraft("")}
					/>
				</div>
				<div className="mt-2 flex items-center gap-2">
					<span className="text-[11px] text-muted-foreground">Repeat</span>
					<ScheduleFields cron={draftCron} onChange={setDraftCron} />
					<span className={ROW_META}>
						{isValidCron(draftCron)
							? `next ${nextRun(draftCron)?.toLocaleString(undefined, NEXT_RUN_FORMAT) ?? "- never fires"}`
							: "not a cron expression"}
					</span>
					<div className="flex-1" />
					<button
						type="button"
						onClick={addAutomation}
						className={ROW_PRIMARY_BUTTON}
					>
						Add automation
					</button>
				</div>
			</div>

			{editing && (
				<ScheduleEditDialog
					key={editing.id}
					task={editing}
					skills={skills}
					onClose={() => setEditingId(null)}
				/>
			)}
			<div className={FEED_LIST}>
				{automations.length === 0 && (
					<div className="px-2 py-8 text-center text-xs text-muted-foreground">
						Nothing scheduled. Write the job above, give it a cron, and Odin
						starts the session for you.
					</div>
				)}
				{automations.map((task) => {
					const activePaneId = livePaneId(task);
					const next = task.paused ? null : nextRun(task.cron ?? "");
					return (
						<div
							key={task.id}
							className={cn(
								FEED_ROW,
								// Violet left edge - Odin runs it, the same as the
								// Automation chip it carries on the board and in My Tasks.
								"border-l-2 border-l-primary/60",
								task.paused && "border-l-input opacity-60",
								activePaneId && "border-l-working",
							)}
						>
							<div className="flex items-start gap-3">
								<div className="min-w-0 flex-1">
									<button
										type="button"
										title="Click to edit"
										onClick={() => setEditingId(task.id)}
										className="w-full cursor-text text-left"
									>
										<span className="block truncate text-[13px] font-semibold text-foreground">
											{task.title}
										</span>
										{task.notes && (
											<span className="mt-1 block truncate text-[12px] text-muted-foreground">
												{task.notes.replace(/\s+/g, " ")}
											</span>
										)}
									</button>
									<div className="mt-2 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px]">
										{/* Editable in place: changing when a job runs is the whole
										    point of this panel, and burying it behind the task
										    editor makes it the one thing you have to reopen the
										    task to do. */}
										<ScheduleFields
											cron={task.cron ?? ""}
											onChange={(next) => setCron(task.id, next)}
										/>
										<TagPicker
											value={task.tags ?? []}
											onChange={(tags) => setTags(task.id, tags)}
										/>
										{task.skill && <SkillChip skill={task.skill} />}
										{task.builtin && <BuiltinChip />}
										<span className={ROW_META}>
											{task.paused
												? "paused"
												: next
													? `next ${next.toLocaleString(undefined, NEXT_RUN_FORMAT)}`
													: "never fires"}
										</span>
										<span className={ROW_META}>
											{task.lastRunAt
												? `last ran ${new Date(task.lastRunAt).toLocaleString(
														undefined,
														{
															month: "short",
															day: "numeric",
															hour: "2-digit",
															minute: "2-digit",
														},
													)}`
												: "never run"}
										</span>
										{activePaneId && (
											<span
												className={cn(
													"inline-flex items-center gap-1 rounded-[5px] px-[7px] py-[1px] font-semibold",
													PILL.working,
												)}
											>
												<span className="size-1.5 animate-pulse rounded-full bg-current" />
												Session live
											</span>
										)}
									</div>
								</div>
								<div className="flex shrink-0 items-center gap-1.5">
									{/* Both, not either/or: the schedule starts a run whether
									    or not the last one is still open, so the button has no
									    business refusing to. */}
									{activePaneId && (
										<button
											type="button"
											onClick={() => {
												usePendingFocus.getState().focus(activePaneId);
												navigate({ to: "/board" });
											}}
											className={ROW_LIVE_BUTTON}
										>
											Open on board →
										</button>
									)}
									<button
										type="button"
										disabled={isLaunching}
										onClick={() => void runNow(task)}
										className={ROW_PRIMARY_BUTTON}
									>
										{launchingKey === task.id ? "Starting…" : "Run now"}
									</button>
									<button
										type="button"
										title="Edit - the whole prompt, its repeat and tags, with Save"
										onClick={() => setEditingId(task.id)}
										className="shrink-0 rounded-[7px] px-2 py-1 text-xs font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground"
									>
										Edit
									</button>
									{/* Pause stays visible: an automation you can only stop by
									    deleting it is one you retype next week. */}
									<button
										type="button"
										title={
											task.paused
												? "Resume - put it back on its schedule"
												: "Pause - keep it, stop running it"
										}
										onClick={() => setPaused(task.id, !task.paused)}
										className="shrink-0 rounded-[7px] px-2 py-1 text-xs font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground"
									>
										{task.paused ? "Resume" : "Pause"}
									</button>
									<button
										type="button"
										title={
											task.keep
												? "Finished runs stay on the board - click to mark them Done by themselves"
												: "A run that ends with nothing for you is marked Done by itself - click to keep runs on the board"
										}
										onClick={() => setKeep(task.id, !task.keep)}
										className="shrink-0 rounded-[7px] px-2 py-1 text-xs font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground"
									>
										{task.keep ? "Keep on board" : "Done when finished"}
									</button>
									{hostName && (
										<button
											type="button"
											title={
												task.here
													? `Runs on this Mac - click to let it run on ${hostName}`
													: `Runs on ${hostName} - click to keep it on this Mac`
											}
											onClick={() => setHere(task.id, !task.here)}
											className="shrink-0 rounded-[7px] px-2 py-1 text-xs font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground"
										>
											{task.here ? "On this Mac" : `On ${hostName}`}
										</button>
									)}
									<RowActions>
										<button
											type="button"
											title="Delete this automation"
											onClick={() => remove(task.id)}
											className="rounded-[7px] px-2 py-1 text-xs font-semibold text-muted-foreground hover:bg-secondary hover:text-foreground"
										>
											✕
										</button>
									</RowActions>
								</div>
							</div>
						</div>
					);
				})}
			</div>
		</>
	);
}
