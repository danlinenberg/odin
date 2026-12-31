import {
	HoverCard,
	HoverCardContent,
	HoverCardTrigger,
} from "@odin/ui/hover-card";
import { Popover, PopoverContent, PopoverTrigger } from "@odin/ui/popover";
import { toast } from "@odin/ui/sonner";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { LuBellRing } from "react-icons/lu";
import { useLaunchTaskSession } from "renderer/hooks/useLaunchTaskSession";
import { electronTrpcClient } from "renderer/lib/trpc-client";
import { openUrl } from "renderer/stores/in-app-browser";
import { useTabsStore } from "renderer/stores/tabs/store";
import { hoursLeft } from "shared/hours-left";
import { allItems } from "../all/all-items";
import { useStartAllItem } from "../all/use-start-item";
import { BUTTON } from "../components/pill";
import {
	dayOf,
	dueLabel,
	isDue,
	isNote,
	useOpenReminders,
	useReminders,
} from "../components/Reminders";
import { unreadPings, useReplyWatch } from "../components/ReplyWatch";
import { useOdinFeeds } from "../hooks/useOdinFeeds";
import { useOdinProfile } from "../hooks/useOdinProfile";
import { useMyTasks } from "../hooks/useOdinTasks";
import { useOdinWorkspace } from "../hooks/useOdinWorkspace";
import { usePendingFocus } from "../hooks/usePendingFocus";
import { HoverBrief } from "./SessionBrief";

/**
 * "Remind me" on a board session: Done now, back on a day you pick. The
 * reminder rides the existing due-date store under `remind:<sessionId>`, so
 * the minute ticker (layout's useDueReminders) sends the notification; this
 * file adds the resume info and the strip that brings it back.
 */
export const PREFIX = "remind:";

/** Resume a reminded session into a fresh pane and drop the reminder. */
export function useResumeReminder() {
	const clear = useReminders((s) => s.clear);
	const { ensureWorkspace } = useOdinWorkspace();
	const { launch, isLaunching } = useLaunchTaskSession();
	const navigate = useNavigate();
	const resume = async (key: string) => {
		const r = useReminders.getState().reminders[key];
		if (!r?.resume) return;
		await electronTrpcClient.repos.reviveSessionWorktree.mutate({
			path: r.resume.cwd,
			sessionId: r.resume.sessionId,
		});
		const ensured = await ensureWorkspace(r.resume.cwd);
		if (!ensured.ok) return void toast.error(ensured.error);
		const result = await launch({
			workspaceId: ensured.workspace.id,
			title: r.title,
			description: null,
			resumeSessionId: r.resume.sessionId,
			repoPath: r.resume.cwd,
		});
		if (!result.ok) return void toast.error(result.error);
		clear(key);
		usePendingFocus.getState().focus(result.paneId);
		navigate({ to: "/board" });
	};
	return { resume, isLaunching };
}

/**
 * Go to what a dated reminder is about: a board card opens its drawer, a row
 * opens the session working it. With no session, a feed row starts one, the
 * way All's Start session does, and a task of your own opens in Tasks: Open
 * must not start work on it. A row that has left its feed goes to Tasks too.
 * Snoozed sessions resume instead - see useResumeReminder.
 */
export function useOpenReminder() {
	const { reactions, jira, pulls, notion, emails } = useOdinFeeds();
	const { todos } = useMyTasks();
	const navigate = useNavigate();
	const { start, livePaneFor } = useStartAllItem();
	return (key: string) => {
		if (key.startsWith("session:")) {
			usePendingFocus.getState().focus(key.slice("session:".length));
			return void navigate({ to: "/board" });
		}
		const item = allItems({
			tasks: todos,
			slack: reactions.data?.rows ?? [],
			jira: jira.data?.issues ?? [],
			pulls: pulls.data?.pulls ?? [],
			notion: notion.data?.rows ?? [],
			// Junk too: All hides calendar mail, but one you dated is one you want.
			emails: (emails.data?.emails ?? []).map((e) => ({ ...e, junk: false })),
		}).find((row) => row.key === key);
		const paneId = item ? livePaneFor(item) : null;
		if (paneId) {
			usePendingFocus.getState().focus(paneId);
			return void navigate({ to: "/board" });
		}
		if (item && item.source !== "Tasks") return void start(item);
		navigate({ to: "/all", search: { open: key } });
	};
}

/** The leading Jira key of a title ("CRR-917: Add ..." -> "CRR-917"), if any. */
export function ticketKey(title: string): string | null {
	return /^([A-Z][A-Z0-9]+-\d+)\b/.exec(title.trim())?.[1] ?? null;
}

export function remindSession(
	session: { sessionId: string; cwd: string; title: string; brief?: string },
	day: string,
	at?: string,
): void {
	const { reminders, clear, setReminder } = useReminders.getState();
	// A second session on the same ticket replaces the first one's reminder -
	// otherwise the strip shows the ticket twice under two auto-titles.
	const ticket = ticketKey(session.title);
	if (ticket)
		for (const [key, r] of Object.entries(reminders))
			if (key.startsWith(PREFIX) && ticketKey(r.title) === ticket) clear(key);
	setReminder(PREFIX + session.sessionId, {
		due: day,
		title: session.title,
		...(at && { at }),
		resume: {
			sessionId: session.sessionId,
			cwd: session.cwd,
			brief: session.brief,
			setAt: Date.now(),
		},
	});
}

/**
 * The days a month's grid shows, Sunday first: leading nulls pad the first
 * week. `month` is 0-based, like Date's.
 */
export function monthDays(year: number, month: number): (string | null)[] {
	const pad = new Date(year, month, 1).getDay();
	const count = new Date(year, month + 1, 0).getDate();
	const mm = String(month + 1).padStart(2, "0");
	return [
		...Array<null>(pad).fill(null),
		...Array.from(
			{ length: count },
			(_, i) => `${year}-${mm}-${String(i + 1).padStart(2, "0")}`,
		),
	];
}

/**
 * The bell: the hours left today, and a small calendar from tomorrow on. Only
 * a click on an hour or a day picks - the OS date picker fired on its month arrows too, and a pick ends
 * the session.
 */
export function RemindButton({
	onPick,
	className,
	label,
}: {
	/** `at` (`HH:MM`) comes with an hour of today; a day alone has none. */
	onPick: (day: string, at?: string) => void;
	className: string;
	label?: string;
}) {
	const [open, setOpen] = useState(false);
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<button
					type="button"
					title="Remind me - done for now, back at an hour or on a day you pick"
					aria-label="Remind me"
					// A board card is itself a button - don't open its drawer.
					onClick={(e) => e.stopPropagation()}
					className={className}
				>
					<LuBellRing className="inline size-3 align-[-2px]" aria-hidden />
					{label && ` ${label}`}
				</button>
			</PopoverTrigger>
			<PopoverContent
				// Above the card's right-click menu (z-60), which this opens from.
				className="z-[70] w-auto p-3"
				// The portal still bubbles through React: keep clicks off the card,
				// and mousedowns off a menu that closes on outside mousedown.
				onClick={(e) => e.stopPropagation()}
				onMouseDown={(e) => e.stopPropagation()}
			>
				<RemindCalendar
					onPick={(day, at) => {
						setOpen(false);
						onPick(day, at);
					}}
				/>
			</PopoverContent>
		</Popover>
	);
}

/**
 * The month grid, its own component so it only renders while the popover is
 * open: every board card has a Remind button, and building the grid (dates,
 * a locale-formatted month name) on each card's every render added up.
 */
function RemindCalendar({
	onPick,
}: {
	onPick: (day: string, at?: string) => void;
}) {
	const hours = hoursLeft(Date.now());
	const min = dayOf(Date.now() + 86_400_000);
	const [view, setView] = useState(() => {
		const d = new Date(`${min}T00:00`);
		return { year: d.getFullYear(), month: d.getMonth() };
	});
	const shift = (by: number) =>
		setView(({ year, month }) => {
			const d = new Date(year, month + by, 1);
			return { year: d.getFullYear(), month: d.getMonth() };
		});
	return (
		<>
			{hours.length > 0 && (
				<div className="mb-3 border-b border-border pb-3">
					<div className="mb-1.5 text-[13px] font-semibold">Later today</div>
					<div className="grid grid-cols-5 gap-0.5 text-center text-[12px]">
						{hours.map((hour) => (
							<button
								key={hour}
								type="button"
								onClick={() => onPick(dayOf(Date.now()), hour)}
								className="h-7 rounded hover:bg-attention/20"
							>
								{hour}
							</button>
						))}
					</div>
				</div>
			)}
			<div className="mb-2 flex items-center justify-between text-[13px] font-semibold">
				<button
					type="button"
					aria-label="Previous month"
					onClick={() => shift(-1)}
					className="rounded px-2 hover:bg-accent"
				>
					‹
				</button>
				{new Date(view.year, view.month).toLocaleDateString(undefined, {
					month: "long",
					year: "numeric",
				})}
				<button
					type="button"
					aria-label="Next month"
					onClick={() => shift(1)}
					className="rounded px-2 hover:bg-accent"
				>
					›
				</button>
			</div>
			<div className="grid grid-cols-7 gap-0.5 text-center text-[12px]">
				{["S", "M", "T", "W", "T", "F", "S"].map((d, i) => (
					<span
						// biome-ignore lint/suspicious/noArrayIndexKey: fixed weekday row
						key={i}
						className="py-1 font-semibold text-muted-foreground"
					>
						{d}
					</span>
				))}
				{monthDays(view.year, view.month).map((day, i) =>
					day ? (
						<button
							key={day}
							type="button"
							disabled={day < min}
							onClick={() => onPick(day)}
							className="size-7 rounded hover:bg-attention/20 disabled:pointer-events-none disabled:opacity-35"
						>
							{Number(day.slice(8))}
						</button>
					) : (
						// biome-ignore lint/suspicious/noArrayIndexKey: leading blanks
						<span key={i} />
					),
				)}
			</div>
		</>
	);
}

/**
 * Whether the bar has anything for now: a reminder whose day has come, or an
 * unread reply. Reminders for a later day alone don't raise it - they wait in
 * Automations → Reminders until their day.
 */
export function showsBar(
	reminders: Record<string, { due: string; at?: string }>,
	unreadReplies: number,
	now: number,
): boolean {
	return (
		unreadReplies > 0 ||
		Object.values(reminders).some((r) => isDue(r.due, now, r.at))
	);
}

/**
 * Every reminder whose day has come, above the columns, and a link to the
 * rest in Automations → Reminders. A snoozed session gets
 * Resume - the same `claude --resume` into a fresh pane Task History does;
 * a dated card or feed row gets Open. An unread "Ping me" reply or approval
 * shows here too, until its session is opened.
 */
export function SessionReminders() {
	const reminders = useOpenReminders();
	// A ping changes only this: read it, so the bar shows up with the ping.
	useReminders((s) => s.notified);
	const clear = useReminders((s) => s.clear);
	const setReminder = useReminders((s) => s.setReminder);
	const { resume, isLaunching } = useResumeReminder();
	const open = useOpenReminder();
	const navigate = useNavigate();
	const now = Date.now();
	const due = Object.entries(reminders).filter(([, r]) =>
		isDue(r.due, now, r.at),
	);
	// Reminders not due yet live only in Automations -> Reminders: say so here.
	const upcoming = Object.keys(reminders).length - due.length;
	const watches = useReplyWatch((s) => s.watches);
	const seen = useReplyWatch((s) => s.seen);
	const dismiss = useReplyWatch((s) => s.dismiss);
	const { activeId } = useOdinProfile();
	const replies = unreadPings(watches, activeId);
	if (!showsBar(reminders, replies.length, now)) return null;

	return (
		<div className="mx-[18px] mb-2 flex flex-wrap items-center gap-2 rounded-xl border border-attention/25 bg-attention/8 px-3 py-2 text-[12px]">
			<span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[.4px] text-attention">
				<LuBellRing className="size-3.5" aria-hidden />
				Reminders · {due.length + replies.length}
			</span>
			{upcoming > 0 && (
				<button
					type="button"
					title="Every reminder, with Resume now - Automations → Reminders"
					onClick={() =>
						navigate({ to: "/automations", search: { view: "reminders" } })
					}
					className={`order-last ml-auto rounded-md px-2 py-0.5 text-[11px] font-semibold ${BUTTON.secondary}`}
				>
					{upcoming} upcoming - see all
				</button>
			)}
			{replies.map((w) => (
				<span
					key={w.key}
					title={w.reply}
					className="flex min-w-0 items-center gap-1.5 rounded-lg border border-attention/30 bg-card py-0.5 pl-2.5 pr-1"
				>
					<span
						dir="auto"
						className="max-w-[320px] cursor-text select-text truncate font-medium text-foreground"
					>
						{w.title}
					</span>
					<span
						dir="auto"
						className="max-w-[260px] cursor-text select-text truncate text-[11px] text-attention"
					>
						{w.event}: {w.reply}
					</span>
					<button
						type="button"
						onClick={() => {
							const paneId = w.paneId ?? "";
							if (useTabsStore.getState().panes[paneId])
								return usePendingFocus.getState().focus(paneId);
							// Its session is closed: the thread is what's left to open.
							seen(paneId);
							if (w.url) openUrl(w.url);
							else toast.info("That session is closed.");
						}}
						className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${BUTTON.secondary}`}
					>
						Open
					</button>
					<button
						type="button"
						title="Mark this ping read"
						onClick={() => dismiss(w.key)}
						className="rounded-md px-1 text-[11px] text-muted-foreground hover:text-foreground"
					>
						✕
					</button>
				</span>
			))}
			{due.map(([key, r]) => (
				<span
					key={key}
					className="flex min-w-0 items-center gap-1.5 rounded-lg border border-attention/30 bg-card py-0.5 pl-2.5 pr-1"
				>
					<HoverCard openDelay={300} closeDelay={80}>
						<HoverCardTrigger asChild>
							<span
								dir="auto"
								className="max-w-[320px] cursor-text select-text truncate font-medium text-foreground"
							>
								{r.title}
							</span>
						</HoverCardTrigger>
						<HoverCardContent
							align="start"
							// Selectable (the app is select-none): the whole reminder is
							// here to copy, not only the truncated line in the bar.
							className="flex max-h-[70vh] w-[400px] cursor-text select-text flex-col gap-2 overflow-y-auto border-input bg-secondary p-3 shadow-[0_12px_40px_rgba(0,0,0,0.75)]"
						>
							<div
								dir="auto"
								className="whitespace-pre-wrap break-words text-[13px] font-semibold text-foreground"
							>
								{r.title}
							</div>
							{/* The launch-time brief is usually just the title - don't repeat it. */}
							{r.resume?.brief && r.resume.brief.trim() !== r.title.trim() && (
								<div
									dir="auto"
									className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-soft-foreground"
								>
									{r.resume.brief.slice(0, 1500)}
								</div>
							)}
							<HoverBrief sessionId={r.resume?.sessionId} />
							<div className="border-t border-border pt-2 text-[11px] text-muted-foreground">
								{r.resume && (
									<div>
										In {r.resume.cwd.split("/").pop()} · {r.resume.cwd}
									</div>
								)}
								<div>
									Due {r.due}
									{r.resume?.setAt &&
										` · snoozed ${new Date(r.resume.setAt).toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}`}
								</div>
							</div>
						</HoverCardContent>
					</HoverCard>
					<span className="text-[11px] text-muted-foreground">
						{dueLabel(r.due, now)}
						{r.at && ` ${r.at}`}
					</span>
					{isNote(key) ? (
						<button
							type="button"
							title="Done - drop the reminder"
							onClick={() => clear(key)}
							className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${BUTTON.secondary}`}
						>
							Done
						</button>
					) : (
						<button
							type="button"
							disabled={isLaunching}
							onClick={() => (r.resume ? void resume(key) : open(key))}
							className={`rounded-md px-2 py-0.5 text-[11px] font-semibold disabled:opacity-60 ${BUTTON.secondary}`}
						>
							{r.resume ? "↻ Resume" : "Open"}
						</button>
					)}
					<RemindButton
						label="Snooze"
						onPick={(day, at) =>
							setReminder(key, {
								...r,
								due: day,
								// Only my own reminder keeps its hour on another day.
								at: at ?? (isNote(key) ? r.at : undefined),
							})
						}
						className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${BUTTON.secondary}`}
					/>
					<button
						type="button"
						title="Dismiss the reminder"
						onClick={() => clear(key)}
						className="rounded-md px-1 text-[11px] text-muted-foreground hover:text-foreground"
					>
						✕
					</button>
				</span>
			))}
		</div>
	);
}
