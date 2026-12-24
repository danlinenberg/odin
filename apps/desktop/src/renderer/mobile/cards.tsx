import { useState } from "react";
import { createPortal } from "react-dom";
import type { IconType } from "react-icons";
// biome-ignore lint/style/noRestrictedImports: the Bootstrap cloud is Odin's remote-session icon
import { BsCloud, BsCloudSlash } from "react-icons/bs";
import {
	LuBellRing,
	LuCheck,
	LuChevronDown,
	LuChevronRight,
	LuCornerDownRight,
	LuFileText,
	LuFolderGit2,
	LuGitPullRequest,
	LuHash,
	LuLaptop,
	LuMoon,
	LuNetwork,
	LuSquare,
	LuStar,
	LuTag,
	LuTicket,
	LuUser,
} from "react-icons/lu";
import type { ActiveSession } from "shared/active-sessions";
import { hoursLeft } from "shared/hours-left";
import { GROUP_HEX, type SessionGroup } from "shared/session-group";
import type { PaneStatus } from "shared/tabs-types";
import { SwipeAction, SwipeRow } from "./swipe-row";

/** An older Odin on the Mac sends sessions without these. */
type Session = Omit<ActiveSession, "starred" | "statusAt"> &
	Partial<Pick<ActiveSession, "starred" | "statusAt">> & {
		/** The desktop card's "Dropped: PR merged" / "Dropped: PR closed". */
		dropped?: string;
		/** The unread ping on a watched session: "New reply: ...", "Approved: ...". */
		ping?: string;
		/** A "Ping me" session in Idle, waiting on someone else, nothing new yet. */
		waiting?: boolean;
	};

/** The desktop card's moon: a session the Night Agent started overnight. */
export function NightPill() {
	return (
		<span className="flex shrink-0 items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-[11px] font-semibold text-primary">
			<LuMoon className="size-3" />
			Night Agent
		</span>
	);
}

/**
 * A session's group as a coloured chip, as the desktop card wears one; the
 * leader's chip carries a tree icon and "Parent".
 */
export function GroupChip({ group }: { group: SessionGroup }) {
	const hex = GROUP_HEX[group.color];
	return (
		<span
			data-group={group.name}
			className="flex max-w-[12rem] shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold tracking-[.2px]"
			style={{
				color: hex,
				background: `color-mix(in oklab, ${hex} 18%, transparent)`,
			}}
		>
			{group.leader && <LuNetwork className="size-3 shrink-0" />}
			<span className="truncate">
				{group.leader ? `Parent · ${group.name}` : group.name}
			</span>
		</span>
	);
}

/**
 * A heading above a group's members in a board column, as the desktop board's
 * group heading does: tap it to fold the group's cards to this line.
 */
export function GroupHeading({
	group,
	count,
	folded,
	onToggle,
}: {
	group: SessionGroup;
	count: number;
	folded: boolean;
	onToggle: () => void;
}) {
	const hex = GROUP_HEX[group.color];
	const Chevron = folded ? LuChevronRight : LuChevronDown;
	return (
		<button
			type="button"
			aria-expanded={!folded}
			onClick={onToggle}
			className="mx-3 my-1 flex w-[calc(100%-1.5rem)] items-center gap-1.5 rounded-[8px] px-2 py-1 text-left text-[11px] font-bold tracking-[.2px]"
			style={{
				color: hex,
				background: `color-mix(in oklab, ${hex} 18%, transparent)`,
			}}
		>
			<Chevron className="size-3.5 shrink-0" aria-hidden />
			{group.leader && <LuNetwork className="size-3 shrink-0" aria-hidden />}
			<span className="truncate">
				{group.leader ? `Parent · ${group.name}` : group.name}
			</span>
			<span className="opacity-70">· {count}</span>
		</button>
	);
}

/** A child session's link to its parent, under the title: opens the parent. */
export function ParentLink({
	paneId,
	title,
}: {
	paneId: string;
	title: string;
}) {
	// A button, not an anchor: the card itself already is an anchor, and one
	// anchor cannot sit inside another.
	return (
		<button
			type="button"
			onClick={(event) => {
				event.preventDefault();
				event.stopPropagation();
				window.location.hash = `#/s/${paneId}`;
			}}
			className="mt-1 flex min-w-0 items-center gap-1 pl-4 text-left text-[11px] font-medium text-muted-foreground active:text-foreground"
		>
			<LuCornerDownRight className="size-3 shrink-0" />
			<span className="truncate">Child of {title}</span>
		</button>
	);
}

const STATUS: Record<PaneStatus, { color: string; label: string }> = {
	permission: { color: "var(--attention)", label: "Needs you" },
	working: { color: "var(--working)", label: "Working" },
	review: { color: "var(--success)", label: "Final Review" },
	idle: { color: "var(--faint-foreground)", label: "Idle" },
	failed: { color: "var(--danger)", label: "Failed" },
};
const ORDER: PaneStatus[] = ["permission", "working", "review", "idle"];

/** The board's "just done" window: a turn that ended this recently is news. */
const JUST_DONE_MS = 10 * 60_000;

/** What an empty column says - every column shows, as the desktop board's do. */
const EMPTY: Record<PaneStatus, string> = {
	permission: "Nothing needs you.",
	working: "Nothing running.",
	review: "Nothing waiting for a final look.",
	idle: "No idle sessions.",
	failed: "",
};

/** Starred first, then by last activity, newest first. */
const byActivity = (a: Session, b: Session) =>
	Number(!!b.starred) - Number(!!a.starred) ||
	(b.statusAt ?? 0) - (a.statusAt ?? 0);

/**
 * The board's sections: every column - Needs you, Working, Final Review,
 * Idle - empty or not, with starred sessions at the top of their own column
 * and the rest by last activity, newest first. Above Idle, when there are
 * any, the desktop Idle column's "Waiting on others": "Ping me" sessions
 * with nothing new yet.
 */
export function boardSections(sessions: Session[]) {
	const waiting = sessions.filter((s) => s.column === "idle" && s.waiting);
	const sections: {
		key: PaneStatus | "waiting";
		label: string;
		rows: Session[];
		empty: string;
	}[] = ORDER.map((column) => ({
		key: column,
		label: STATUS[column].label,
		rows: sessions
			.filter((s) => s.column === column && !waiting.includes(s))
			.sort(byActivity),
		empty: EMPTY[column],
	}));
	if (waiting.length)
		sections.splice(ORDER.indexOf("idle"), 0, {
			key: "waiting",
			label: "Waiting on others",
			rows: waiting.sort(byActivity),
			empty: "",
		});
	return sections;
}

/** A row the board renders inside a section: a session's card, or a group's heading. */
export type SectionItem =
	| { kind: "card"; session: Session }
	| { kind: "heading"; group: SessionGroup; count: number; folded: boolean };

/**
 * A section's rows ready to render: members of the same group cluster at the
 * first one's spot, with a heading above a cluster of two or more that folds
 * them to that line. The heading uses the leader's chip when the group has a
 * leader on the board.
 */
export function sectionItems(
	rows: Session[],
	foldedGroups: string[],
): SectionItem[] {
	const members = new Map<string, Session[]>();
	for (const session of rows) {
		const name = session.group?.name;
		if (!name) continue;
		members.set(name, [...(members.get(name) ?? []), session]);
	}
	const items: SectionItem[] = [];
	const seen = new Set<string>();
	for (const session of rows) {
		const group = session.group;
		if (!group) {
			items.push({ kind: "card", session });
			continue;
		}
		if (seen.has(group.name)) continue;
		seen.add(group.name);
		const groupRows = members.get(group.name) ?? [];
		if (groupRows.length < 2) {
			items.push({ kind: "card", session });
			continue;
		}
		const folded = foldedGroups.includes(group.name);
		const leader = groupRows.find((row) => row.group?.leader)?.group;
		items.push({
			kind: "heading",
			group: leader ?? group,
			count: groupRows.length,
			folded,
		});
		if (!folded)
			for (const row of groupRows) items.push({ kind: "card", session: row });
	}
	return items;
}

type DoneRow = {
	key: string;
	title: string;
	source: string;
	url: string | null;
	at: number;
};

/**
 * The All page's Done shelf: what you put away as Done, newest first. Folded
 * until you open it - it's history, not work.
 */
export function DoneShelf({ rows }: { rows: DoneRow[] }) {
	const [open, setOpen] = useState(false);
	if (rows.length === 0) return null;
	const Chevron = open ? LuChevronDown : LuChevronRight;
	return (
		<section>
			<button
				type="button"
				onClick={() => setOpen((shown) => !shown)}
				className="flex w-full items-center gap-1 px-4 pt-4 pb-1 text-[11px] font-semibold uppercase tracking-wide text-faint-foreground"
			>
				<Chevron className="size-3.5" />
				Done · {rows.length}
			</button>
			{open &&
				rows.map((row) => {
					const body = (
						<>
							<div className="line-clamp-2 text-[15px] text-soft-foreground">
								{row.title}
							</div>
							<div className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
								<LuCheck className="size-3.5 text-success" />
								<span className="truncate">{row.source}</span>
								<span className="ml-auto shrink-0">{ago(row.at)}</span>
							</div>
						</>
					);
					const style =
						"mx-3 my-1.5 block rounded-[10px] border border-border bg-card/60 px-3 py-2.5";
					return row.url ? (
						<a
							key={row.key}
							href={row.url}
							target="_blank"
							rel="noreferrer"
							className={`${style} active:bg-accent`}
						>
							{body}
						</a>
					) : (
						<div key={row.key} className={style}>
							{body}
						</div>
					);
				})}
		</section>
	);
}

/** "now", "5m", "2h", "3d" since a time. */
export function ago(at: number, now = Date.now()): string {
	const minutes = Math.floor((now - at) / 60_000);
	if (minutes < 1) return "now";
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

export function Dot({ status }: { status: PaneStatus }) {
	return (
		<span
			className="inline-block size-2 shrink-0 rounded-full"
			style={{ background: STATUS[status].color }}
		/>
	);
}

export { STATUS };

/**
 * A session screen's status line. While the Mac doesn't answer, the screen
 * still holds its last answer, which can be hours old: that status is not
 * shown as live, so a session that finished (or was Done'd) meanwhile doesn't
 * read as Working.
 */
export function statusLine(
	status: PaneStatus,
	offline: boolean,
): { color: string; label: string } {
	return offline
		? {
				color: STATUS.idle.color,
				label: `Not connected - last seen ${STATUS[status].label}`,
			}
		: STATUS[status];
}

/** A source the card names: the feed it came from. */
const SOURCES: Partial<Record<string, { icon: IconType; label: string }>> = {
	slack: { icon: LuHash, label: "Slack" },
	reactions: { icon: LuHash, label: "Slack" },
	jira: { icon: LuTicket, label: "Jira" },
	pr: { icon: LuGitPullRequest, label: "PR" },
	notion: { icon: LuFileText, label: "Notion" },
};

type Chip = {
	icon?: IconType;
	/** Drawn in place of the icon: the Auto-started pill's emoji. */
	emoji?: string;
	label: string;
	on?: boolean;
	off?: boolean;
	/** Drawn bold and outlined, to be seen at a glance: the Remote chip. */
	strong?: boolean;
};

/** A tag as the desktop card shows it: Auto-started wears its emoji, the rest a tag icon. */
function tagChip(tag: string, launchEmoji: string | undefined): Chip {
	return tag === "auto-started"
		? { emoji: launchEmoji ?? "\u{1F916}", label: "Auto-started" }
		: { icon: LuTag, label: tag };
}

export type Details = {
	contact?: string | null;
	source?: string;
	remote?: string | null;
	connected?: boolean;
	tags?: string[];
	repo?: string | null;
	/** The Auto-started pill's emoji: the launch reaction. An older Odin sends none. */
	launchEmoji?: string;
	/** Why it runs on the Mac though the host switch is on. */
	localWhy?: string | null;
	/** Held back by the launch gate: why it hasn't started yet. */
	queued?: string | null;
	/** Start now can start it here: false for a Resume held for the host's room. */
	startable?: boolean;
	/** The Mac's AWS sign-in expired, so the session can't reach its host. */
	awsSignIn?: boolean;
};

/** The lines LaunchNotes shows, in order. */
export function launchNotes(details: Details): string[] {
	return [
		details.awsSignIn &&
			"Can't reach the remote host: your AWS sign-in expired. Sign in to AWS in Odin on your Mac, and it connects by itself.",
		details.queued && `Waiting to start: ${details.queued}`,
		details.localWhy && `On this Mac: ${details.localWhy}`,
	].filter((note): note is string => !!note);
}

/**
 * What the desktop says in a toast and the card's Queued row, which the phone
 * otherwise never sees: a session that hasn't started, or didn't go to the host.
 */
export function LaunchNotes({
	details,
	onStart,
	starting,
}: {
	details: Details;
	/** The drawer's Start now: skips the wait. */
	onStart?: () => void;
	starting?: boolean;
}) {
	const notes = launchNotes(details);
	if (!notes.length) return null;
	return (
		<div className="mt-1.5 flex flex-col gap-0.5 text-[12px] text-soft-foreground select-text">
			{notes.map((note) => (
				<span
					key={note}
					className={
						note.startsWith("Can't reach")
							? "font-semibold text-danger-ink"
							: ""
					}
				>
					{note}
				</span>
			))}
			{details.queued && details.startable && onStart && (
				<button
					type="button"
					disabled={starting}
					onClick={onStart}
					className="mt-1 self-start rounded-full bg-(--brand) px-3.5 py-1.5 text-[13px] font-semibold text-primary-foreground disabled:opacity-40"
				>
					{starting ? "Starting…" : "Start now"}
				</button>
			)}
		</div>
	);
}

/**
 * What the desktop card shows beside its title: where it runs (Remote or
 * Local) first, then who it's for, the feed it came from, the repo and its tags.
 * A board card passes `cloud`: its cloud already says Remote, so the chip is left out.
 */
export function Chips({
	details,
	cloud,
}: {
	details: Details;
	cloud?: boolean;
}) {
	const source = details.source ? SOURCES[details.source] : undefined;
	const chips = [
		// Where it runs, first; a remote one says whether it's connected to the host.
		details.remote
			? cloud
				? null
				: details.connected === false
					? { icon: BsCloudSlash, label: "Remote · offline", off: true }
					: {
							icon: BsCloud,
							label: "Remote",
							on: details.connected === true,
							strong: true,
						}
			: { icon: LuLaptop, label: "Local" },
		details.contact && { icon: LuUser, label: details.contact },
		source,
		details.repo && { icon: LuFolderGit2, label: details.repo },
		...(details.tags ?? []).map((tag) => tagChip(tag, details.launchEmoji)),
	].filter((chip): chip is Chip => !!chip);
	if (!chips.length) return null;
	return (
		<span className="flex min-w-0 flex-wrap items-center gap-1">
			{chips.map(({ icon: Icon, emoji, label, on, off, strong }) => (
				<span
					key={label}
					className={`flex max-w-[12rem] items-center gap-1 rounded-full px-2 py-0.5 text-[11px] ${off ? "bg-danger/15 font-semibold text-danger-ink ring-1 ring-danger/40 ring-inset" : strong ? "bg-foreground/10 font-semibold text-foreground ring-1 ring-foreground/30 ring-inset" : "bg-secondary text-soft-foreground"}`}
				>
					{Icon ? (
						<Icon className="size-3 shrink-0" />
					) : (
						<span className="shrink-0 leading-none">{emoji}</span>
					)}
					<span className="truncate">{label}</span>
					{on && (
						<span
							role="img"
							aria-label="connected"
							className="size-1.5 shrink-0 rounded-full bg-success"
						/>
					)}
				</span>
			))}
		</span>
	);
}

/**
 * The one mark a remote session wears on its board card: a cloud in the colour
 * of its link to the host. Green is connected, red and struck through is
 * offline, plain is not known yet (an older Odin sends no state).
 */
export function remoteCloud(connected: boolean | undefined): {
	icon: IconType;
	label: string;
	className: string;
} {
	if (connected === false)
		return {
			icon: BsCloudSlash,
			label: "Remote, offline",
			className: "text-danger",
		};
	if (connected)
		return {
			icon: BsCloud,
			label: "Remote, connected",
			className: "text-success",
		};
	return { icon: BsCloud, label: "Remote", className: "text-foreground" };
}

/** A day `days` from today as YYYY-MM-DD, local time. */
function dayFrom(days: number): string {
	const day = new Date();
	day.setDate(day.getDate() + days);
	const pad = (n: number) => String(n).padStart(2, "0");
	return `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
}

/** Days until next Monday: a week on a Monday, never today. */
const toMonday = () => (8 - new Date().getDay()) % 7 || 7;

/**
 * Remind me under a swiped card: a sheet of the hours left today, then days.
 * Nothing happens until a button is tapped - iOS fills an empty date field
 * the moment its picker opens, so a pick-on-change snoozed at once.
 */
function RemindAction({
	onPick,
}: {
	onPick: (day: string, at?: string) => void;
}) {
	const [open, setOpen] = useState(false);
	const [day, setDay] = useState("");
	const pick = (value: string, at?: string) => {
		setOpen(false);
		setDay("");
		onPick(value, at);
	};
	const hours = hoursLeft(Date.now());
	const quick: [string, string][] = [
		["Tomorrow", dayFrom(1)],
		["In 3 days", dayFrom(3)],
		["Next Monday", dayFrom(toMonday())],
	];
	return (
		<>
			<button
				type="button"
				onClick={() => setOpen(true)}
				className="flex w-[76px] flex-col items-center justify-center gap-1 bg-attention text-[12px] font-semibold text-black"
			>
				<LuBellRing className="size-5" />
				Remind me
			</button>
			{open &&
				createPortal(
					<div
						role="dialog"
						aria-label="Remind me"
						className="fixed inset-0 z-50 flex items-end"
					>
						<button
							type="button"
							aria-label="Cancel"
							onClick={() => setOpen(false)}
							className="absolute inset-0 bg-black/50"
						/>
						<div className="relative w-full rounded-t-2xl border-t border-border bg-card px-4 pt-4 pb-[calc(env(safe-area-inset-bottom)+16px)]">
							<div className="mb-3 text-[15px] font-semibold">
								Remind me - off the board until
							</div>
							<div className="flex flex-col gap-2">
								{hours.length > 0 && (
									<fieldset
										aria-label="Later today"
										className="-mx-4 flex gap-2 overflow-x-auto px-4"
									>
										{hours.map((hour) => (
											<button
												key={hour}
												type="button"
												onClick={() => pick(dayFrom(0), hour)}
												className="h-11 shrink-0 rounded-[10px] bg-secondary px-3 text-[15px]"
											>
												{hour}
											</button>
										))}
									</fieldset>
								)}
								{quick.map(([label, value]) => (
									<button
										key={label}
										type="button"
										onClick={() => pick(value)}
										className="flex h-11 items-center justify-between rounded-[10px] bg-secondary px-3 text-[15px]"
									>
										{label}
										<span className="text-[13px] text-muted-foreground">
											{value}
										</span>
									</button>
								))}
								<div className="flex gap-2">
									<input
										type="date"
										aria-label="Another day"
										min={dayFrom(1)}
										value={day}
										onChange={(event) => setDay(event.target.value)}
										className="h-11 min-w-0 flex-1 rounded-[10px] border border-input bg-secondary px-3 text-[15px]"
									/>
									<button
										type="button"
										disabled={!day}
										onClick={() => pick(day)}
										className="h-11 rounded-[10px] bg-attention px-4 text-[15px] font-semibold text-black disabled:opacity-40"
									>
										Remind me
									</button>
								</div>
								<button
									type="button"
									onClick={() => setOpen(false)}
									className="h-11 text-[15px] text-muted-foreground"
								>
									Cancel
								</button>
							</div>
						</div>
					</div>,
					document.body,
				)}
		</>
	);
}

/**
 * One session on the board: its column's dot, a cloud for a remote one in the
 * colour of its host link, the
 * title (two lines), where
 * it runs and how long since its status changed, a Just done pill for a turn
 * that ended in the last 10 minutes, a moon for the Night Agent's, and its star.
 * Under that, as on the desktop card: "Dropped: PR merged" and the unread ping.
 */
export function SessionCard({
	session,
	onStar,
	onRemind,
	onDone,
	onStop,
}: {
	session: Session;
	onStar: (starred: boolean) => void;
	/** Swipe right: off the board now, back on the day picked. */
	onRemind?: (day: string, at?: string) => void;
	/** Swipe left: off the board, as its Done. */
	onDone?: () => void;
	/** Swipe left on a working session: stop its turn. */
	onStop?: () => void;
}) {
	const column = session.column as PaneStatus;
	const at = session.statusAt ?? null;
	const justDone =
		column === "review" && at !== null && Date.now() - at < JUST_DONE_MS;
	const cloud = session.remote ? remoteCloud(session.connected) : null;
	return (
		<SwipeRow
			className="mx-3 my-1.5 rounded-[10px]"
			left={
				onRemind &&
				((close) => (
					<RemindAction
						onPick={(day, at) => {
							onRemind(day, at);
							close();
						}}
					/>
				))
			}
			right={(close) => (
				<>
					{onStop && column === "working" && (
						<SwipeAction
							label="Stop"
							icon={<LuSquare className="size-4 fill-current" />}
							onClick={() => {
								onStop();
								close();
							}}
							className="bg-secondary text-foreground"
						/>
					)}
					{onDone && (
						<SwipeAction
							label="Done"
							icon={<LuCheck className="size-5" />}
							onClick={() => {
								onDone();
								close();
							}}
							className="bg-success text-black"
						/>
					)}
				</>
			)}
		>
			{/* A starred card carries the desktop card's amber edge and tint. */}
			<div
				className={`flex rounded-[10px] border border-border ${session.starred ? "bg-[color:color-mix(in_oklab,var(--attention)_10%,var(--card))] shadow-[inset_3px_0_0_var(--attention)]" : "bg-card"}`}
			>
				{/* Not draggable: a link drag cancels the row's swipe. */}
				<a
					href={`#/s/${session.paneId}`}
					draggable={false}
					className="min-w-0 flex-1 rounded-l-[10px] py-2.5 pl-3 [-webkit-touch-callout:none] [-webkit-user-drag:none] active:bg-accent"
				>
					<div className="flex items-start gap-2 text-[15px] font-semibold leading-snug">
						<span className="mt-[7px]">
							<Dot status={column} />
						</span>
						{cloud && (
							<cloud.icon
								role="img"
								aria-label={cloud.label}
								className={`mt-[3px] size-4 shrink-0 ${cloud.className}`}
							/>
						)}
						<span className="line-clamp-2">{session.title}</span>
					</div>
					<div className="mt-1 flex flex-wrap items-center gap-2 pl-4 text-xs text-muted-foreground">
						{justDone && (
							<span className="shrink-0 rounded-full bg-success/20 px-2 py-0.5 text-[11px] font-semibold text-success-ink">
								Just done
							</span>
						)}
						{session.night && <NightPill />}
						{session.group && <GroupChip group={session.group} />}
						<Chips details={session} cloud />
						{at !== null && <span className="ml-auto shrink-0">{ago(at)}</span>}
					</div>
					{session.parent && (
						<ParentLink
							paneId={session.parent.paneId}
							title={session.parent.title}
						/>
					)}
					{session.dropped && (
						<div className="mt-1 pl-4 text-xs font-medium text-danger-ink">
							{session.dropped}
						</div>
					)}
					{session.ping && (
						<div className="mt-1 flex min-w-0 items-center gap-1 pl-4 text-xs font-medium text-attention-ink">
							<LuBellRing className="size-3 shrink-0" aria-hidden />
							<span className="truncate">{session.ping}</span>
						</div>
					)}
				</a>
				<button
					type="button"
					aria-label={session.starred ? "Unstar" : "Star"}
					onClick={() => onStar(!session.starred)}
					className={`flex w-11 shrink-0 items-center justify-center ${session.starred ? "text-attention" : "text-faint-foreground"}`}
				>
					<LuStar
						className={`size-[18px] ${session.starred ? "fill-current" : ""}`}
					/>
				</button>
			</div>
		</SwipeRow>
	);
}
