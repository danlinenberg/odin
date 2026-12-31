import { Tooltip, TooltipContent, TooltipTrigger } from "@odin/ui/tooltip";
import { cn } from "@odin/ui/utils";
import { type ReactNode, useRef } from "react";
import { useHotkey } from "renderer/hotkeys";
import { FeedTabs } from "./FeedTabs";
import { BUTTON, PILL } from "./pill";

/**
 * One header row per feed. Every view used to stack two bars - the sources on
 * top, its own filters underneath - which read as two competing tab strips
 * over a list. They're one row now: sources, a hairline, this feed's filters,
 * then its tools on the right. It wraps: on a narrow window the tools drop to a
 * second line instead of running off the edge, where Sync and the last chips
 * were cut off with no way to reach them.
 */
export function FeedHeader({ children }: { children?: ReactNode }) {
	return (
		<div className="flex flex-wrap items-center gap-2.5 border-b border-border px-[18px] py-2.5">
			<FeedTabs />
			{children}
		</div>
	);
}

/**
 * Break between the source strip and a feed's own filters. It was a hairline in
 * the header's own border colour with 10px of gap either side - which read as
 * one continuous row of ten pills. Brighter, taller, and set further apart, so
 * "which source" and "which status" land as two groups at a glance.
 */
export function FeedDivider() {
	return <span className="mx-2 h-5 w-px shrink-0 bg-accent" />;
}

/**
 * A feed's own filter. Deliberately quieter than the source strip next to it -
 * same row, second rank.
 */
export function FilterPill({
	active,
	count,
	onClick,
	children,
}: {
	active: boolean;
	count?: number;
	onClick: () => void;
	children: ReactNode;
}) {
	return (
		<button
			type="button"
			onClick={onClick}
			className={cn(
				"flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors",
				active
					? BUTTON.selected
					: "text-muted-foreground hover:text-foreground",
			)}
		>
			{children}
			{count !== undefined && (
				<span
					className={cn(
						"rounded-[10px] px-1.5 text-[11px] tabular-nums",
						active ? "bg-accent text-soft-foreground" : "bg-secondary",
					)}
				>
					{count > 99 ? "99+" : count}
				</span>
			)}
		</button>
	);
}

/**
 * A feed's "narrow it down" picker - repo, project, channel, priority. A
 * select rather than more pills because the options are the data's, not the
 * app's: there can be two of them or forty.
 */
export function FeedSelect({
	value,
	onChange,
	title,
	children,
}: {
	value: string;
	onChange: (value: string) => void;
	title: string;
	children: ReactNode;
}) {
	return (
		<select
			value={value}
			onChange={(e) => onChange(e.target.value)}
			title={title}
			className={cn(
				"max-w-[180px] cursor-pointer rounded-full border px-2.5 py-1 text-[12px] font-medium outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring",
				value
					? "border-primary bg-primary/15 text-foreground"
					: "border-border bg-card text-muted-foreground hover:text-foreground",
			)}
		>
			{children}
		</select>
	);
}

/**
 * The search shortcut (⌘F by default) for whichever screen is mounted: focuses
 * the box behind `ref`, and `hint` is the key to show in its placeholder. Only
 * one screen's search box is mounted at a time, so one hotkey id serves all.
 */
export function useSearchHotkey() {
	const ref = useRef<HTMLInputElement>(null);
	const { text } = useHotkey("ODIN_BOARD_SEARCH", () => ref.current?.focus(), {
		// From another field or a filter dropdown too - but not a textarea,
		// which is xterm's input, where ⌘F is the terminal's own find.
		enableOnFormTags: ["input", "select"],
		enableOnContentEditable: false,
	});
	return { ref, hint: text ? ` (${text})` : "" };
}

/** Free-text row filter, same pill in every feed. Esc clears it. */
export function FeedSearch({
	value,
	onChange,
	placeholder = "Search",
	label = placeholder,
}: {
	value: string;
	onChange: (value: string) => void;
	placeholder?: string;
	label?: string;
}) {
	const { ref, hint } = useSearchHotkey();
	return (
		<input
			ref={ref}
			type="search"
			value={value}
			onChange={(e) => onChange(e.target.value)}
			onKeyDown={(e) => {
				if (e.key !== "Escape") return;
				onChange("");
				e.currentTarget.blur();
			}}
			placeholder={placeholder + hint}
			aria-label={label}
			className={cn(
				"w-[180px] rounded-full border bg-card grey:bg-background px-2.5 py-1 text-[12px] text-foreground outline-none placeholder:text-faint-foreground focus:border-primary",
				value ? "border-primary" : "border-border grey:not-focus:border-input",
			)}
		/>
	);
}

/** Refresh every feed, not just this one - same button in each view. */
export function SyncButton({
	syncing,
	onClick,
}: {
	/** Names of the feeds still fetching; empty when idle. */
	syncing: string[];
	onClick: () => void;
}) {
	const isSyncing = syncing.length > 0;
	return (
		<button
			type="button"
			onClick={onClick}
			disabled={isSyncing}
			title={
				isSyncing
					? `Waiting on ${syncing.join(", ")}`
					: "Refresh Slack, Jira, GitHub and Notion"
			}
			className="shrink-0 rounded-[7px] bg-secondary px-2.5 py-1 text-[12px] font-medium text-muted-foreground transition-colors hover:text-foreground disabled:opacity-40"
		>
			{isSyncing ? `syncing ${syncing.join(", ")}…` : "↻ Sync"}
		</button>
	);
}

/**
 * Row actions that only matter once you're pointing at the row: hidden until
 * hover (or keyboard focus), so a long list is titles rather than buttons.
 * Put the primary action outside this - it stays visible. Always last on the
 * row, after the primary button: the ✕ lands in the same place in every feed.
 */
export function RowActions({ children }: { children: ReactNode }) {
	return (
		<span className="flex items-center gap-1.5 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100">
			{children}
		</span>
	);
}

/**
 * The primary "do the thing" button on a row: a quiet secondary at rest, so a
 * list of fifty rows isn't fifty violet buttons, and violet on the one you're
 * actually pointing at. Not on row hover - that lit this one up while the
 * cursor sat on the ✓ Done beside it.
 */
export const ROW_PRIMARY_BUTTON = `shrink-0 rounded-[7px] px-3 py-1 text-xs font-semibold transition-colors disabled:opacity-40 ${BUTTON.secondary} hover:bg-primary hover:text-primary-foreground hover:ring-primary`;

/** Start task: always violet, unlike the other row primaries. */
export const ROW_START_BUTTON = `shrink-0 rounded-[7px] px-3 py-1 text-xs font-semibold transition-[filter] disabled:opacity-40 ${BUTTON.primary}`;

/** Same, for a row whose session is live - blue, the board's "working". */
export const ROW_LIVE_BUTTON = `shrink-0 rounded-[7px] px-3 py-1 text-xs font-semibold transition-colors ${PILL.working} hover:bg-working/20`;

/** Low-signal row metadata - a date, a project key. Text, not another chip. */
export const ROW_META = "text-[11px] text-muted-foreground";

/**
 * Fixed-width meta columns, shared by every feed so they all read the same
 * way. A slot keeps its width with nothing in it: the name, the status and
 * the date line up down the whole list instead of drifting with the length
 * of the title above them.
 */
export const META_PERSON =
	"flex w-[160px] shrink-0 items-center overflow-hidden";
/** A short chip - live, priority, why this row is here. */
export const META_TAG = "flex w-[62px] shrink-0 items-center overflow-hidden";
/** A status chip, which can run as long as "Discovery & Scoping". */
export const META_STATUS =
	"flex w-[116px] shrink-0 items-center overflow-hidden";
/** Plain text - the project, the repo, the channel. */
export const META_TEXT =
	"w-[132px] shrink-0 truncate text-[11px] text-muted-foreground";
export const META_DATE = "w-[48px] shrink-0 text-[11px] text-muted-foreground";

/**
 * "Open it where it lives" - on the row rather than under a hover, because
 * reading the thread, the ticket or the PR is half of what a queue is for.
 * The slot keeps its width for rows that have no link.
 */
export const ROW_LINK_SLOT = "flex w-[84px] shrink-0 justify-end";
/**
 * The primary button sits in a fixed slot too: "Open on board →" is wider
 * than "Start task", and without one it drags every column on the row
 * left with it.
 */
export const ROW_PRIMARY_SLOT = "flex w-[132px] shrink-0 justify-end";
/**
 * The Tasks page's secondary buttons get slots too, sized to their widest
 * label ("Tonight ✓", "↺ Read later"): a row without Tonight or with Read later
 * on shifted Start task and Done out of line with the rows around it.
 */
export const ROW_SLOT_UP_NEXT = "flex w-[72px] shrink-0 justify-center";
export const ROW_SLOT_TONIGHT = "flex w-[96px] shrink-0 justify-center";
export const ROW_SLOT_READ_LATER = "flex w-[112px] shrink-0 justify-center";
/** A row action drawn as an icon - always shown, named by its tooltip. */
export const ROW_ICON_BUTTON =
	"flex size-6 shrink-0 items-center justify-center rounded-[6px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground hover:ring-1 hover:ring-inset hover:ring-border";

/**
 * An icon's name, shown the moment the cursor lands on it - a row of bare
 * icons is unreadable if their names wait a second behind a native title.
 */
export function IconTip({
	label,
	children,
}: {
	label: string;
	children: ReactNode;
}) {
	return (
		<Tooltip delayDuration={0}>
			<TooltipTrigger asChild>
				<span className="inline-flex">{children}</span>
			</TooltipTrigger>
			<TooltipContent side="top">{label}</TooltipContent>
		</Tooltip>
	);
}
export const ROW_LINK_BUTTON =
	"whitespace-nowrap rounded-[7px] px-2.5 py-1 text-xs font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground";

/**
 * The scroller under a header, one row in it, and a notice in the same stack.
 * Every feed grew its own gutter, row padding and gap - 4px here, 6px there -
 * which read as a different app per tab. One set of numbers, shared.
 */
export const FEED_LIST =
	"flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto px-[18px] pb-[18px] pt-2";
export const FEED_ROW =
	"group rounded-[10px] border border-border bg-card px-3.5 py-2 shadow-[inset_0_1px_0_rgb(255_255_255/0.035)] transition-colors hover:border-primary/30 hover:bg-secondary/60";
/** A full-width box in the list - not connected, nothing picked, failed. */
export const FEED_NOTICE_BOX = "rounded-[10px] px-3.5 py-2.5 text-xs";

/**
 * A band or section label over a run of rows. Small caps with air above, so
 * it reads as a heading: at the rows' own 11px muted weight it read as one
 * more line of meta, and four of them in a column were a wall of grey.
 */
export const SECTION_LABEL =
	"flex items-center gap-2 px-1 pt-3 pb-1 text-[11px] font-semibold uppercase tracking-[.08em] text-soft-foreground";
/** The aside after a label - a hint or a toggle - in the rows' own quiet voice. */
export const SECTION_HINT =
	"font-normal normal-case tracking-normal text-muted-foreground";
