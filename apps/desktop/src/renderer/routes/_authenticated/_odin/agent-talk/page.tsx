import { cn } from "@odin/ui/utils";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
	LuBot,
	LuChevronDown,
	LuChevronRight,
	LuSettings,
} from "react-icons/lu";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { useTabsStore } from "renderer/stores/tabs/store";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { toggleFold } from "../all/task-board";
import { AGENT_TALK, MatchRow } from "../board/AgentTalkPanel";
import { SECTION_LABEL } from "../components/FeedChrome";
import { PILL } from "../components/pill";
import { TeammateFaces } from "../components/TeammateFaces";
import { AgentTalkSettings } from "./AgentTalkSettings";
import { AskTeammate } from "./AskTeammate";
import { ConversationPane } from "./ConversationPane";
import { gistOf, type Stage, topicOf } from "./stage";
import { type InboxRow, useAgentInbox } from "./use-agent-inbox";
import { useAnswerMatch } from "./use-answers";

/**
 * `open` shows that conversation; `match` the one a match I said yes to
 * becomes. Settings search opens the page on its settings.
 */
type AgentTalkSearch = { open?: string; match?: string; view?: "settings" };

export const Route = createFileRoute("/_authenticated/_odin/agent-talk/")({
	validateSearch: (search: Record<string, unknown>): AgentTalkSearch => ({
		open: typeof search.open === "string" ? search.open : undefined,
		match: typeof search.match === "string" ? search.match : undefined,
		view: search.view === "settings" ? "settings" : undefined,
	}),
	component: AgentTalkPage,
});

const GROUPS: { group: Stage["group"]; title: string; pill: string }[] = [
	{ group: "needs", title: "Needs you", pill: PILL.attention },
	{ group: "open", title: "In progress", pill: PILL.working },
	{ group: "settled", title: "Settled", pill: PILL.neutral },
];

type Foldable = Stage["group"] | "matches";

/** The groups folded to their heading, kept after a restart. */
const useFolds = create<{
	folded: string[];
	toggle: (group: Foldable) => void;
}>()(
	persist(
		(set) => ({
			folded: [],
			toggle: (group) =>
				set((state) => ({ folded: toggleFold(state.folded, group) })),
		}),
		{ name: "odin.agent-talk.folds" },
	),
);

/** "now", "5m", "2h", "3d" since a time. */
function ago(at: number): string {
	const minutes = Math.floor((Date.now() - at) / 60_000);
	if (minutes < 1) return "now";
	if (minutes < 60) return `${minutes}m`;
	const hours = Math.floor(minutes / 60);
	return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

/**
 * Agent to agent as an inbox: on the left every conversation between my
 * sessions and teammates' ones, what needs me first, each with what came of
 * it; on the right the one I picked, with what I can do about it. Its
 * settings are here too, behind the header's Settings.
 */
function AgentTalkPage() {
	const { settings, on, rows, matches } = useAgentInbox(5_000);
	const { open, match, view } = Route.useSearch();
	const inSettings = view === "settings";
	const navigate = useNavigate();
	const pick = (id: string) =>
		void navigate({ to: "/agent-talk", search: { open: id }, replace: true });
	const { data: matched } = electronTrpc.agentTalk.matchConversation.useQuery(
		{ id: match ?? "" },
		{ enabled: on && !!match, refetchInterval: 5_000 },
	);
	const folded = useFolds((state) => state.folded);
	const groups = GROUPS.map((g) => ({
		...g,
		rows: rows.filter((r) => r.stage.group === g.group),
	})).filter((g) => g.rows.length);
	const picked = rows.find((r) => r.id === (match ? matched?.id : open));
	// I said yes and their conversation isn't there yet: don't show another one in its place.
	const starting = on && !!match && !picked && matched !== null;
	const shown = picked ?? (starting ? undefined : groups[0]?.rows[0]);
	return (
		<div className="flex h-full flex-col">
			<div className="flex items-center gap-2.5 border-b border-border px-[18px] py-2.5">
				<LuBot className={cn("size-4", AGENT_TALK.text)} aria-hidden />
				<h1 className="text-[13px] font-semibold text-foreground">
					Agent to agent
				</h1>
				<span className="truncate text-[12px] text-muted-foreground">
					what your sessions and your teammates' sessions told each other
				</span>
				<span className="ml-auto flex shrink-0 items-center gap-2">
					<Link
						to="/agent-talk"
						search={{ open, match, view: inSettings ? undefined : "settings" }}
						className={cn(
							"flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] hover:text-foreground",
							inSettings
								? "bg-accent text-foreground"
								: "text-muted-foreground",
						)}
					>
						<LuSettings className="size-3.5" aria-hidden />
						{inSettings ? "Close settings" : "Settings"}
					</Link>
					{on && !inSettings && <AskTeammate onAsked={pick} />}
				</span>
			</div>
			{inSettings ? (
				<div className="min-h-0 flex-1 overflow-y-auto">
					<div className="mx-auto w-full max-w-3xl px-8 py-8">
						<AgentTalkSettings />
					</div>
				</div>
			) : (
				<>
					{matches.length > 0 && <Matches matches={matches} />}
					{shown || starting ? (
						<div className="flex min-h-0 flex-1">
							<nav
								aria-label="Conversations"
								className="w-[360px] shrink-0 overflow-y-auto border-r border-border px-2 pb-2"
							>
								{groups.map((g) => (
									<section key={g.group} className="mb-3">
										<GroupHeading
											group={g.group}
											title={g.title}
											pill={g.pill}
											count={g.rows.length}
										/>
										{!folded.includes(g.group) &&
											g.rows.map((r) => (
												<Row
													key={r.id}
													r={r}
													pill={g.pill}
													selected={r.id === shown?.id}
													onPick={() => pick(r.id)}
												/>
											))}
									</section>
								))}
							</nav>
							<div className="min-w-0 flex-1">
								{shown ? <ConversationPane c={shown} /> : <Starting />}
							</div>
						</div>
					) : (
						settings && <Empty on={on} alone={!settings.teammates.length} />
					)}
				</>
			)}
		</div>
	);
}

/**
 * A group's heading, like the ones in Tasks: a click folds the group to this
 * line. It stays at the top while its rows scroll.
 */
function GroupHeading({
	group,
	title,
	pill,
	count,
}: {
	group: Foldable;
	title: string;
	pill: string;
	count: number;
}) {
	const folded = useFolds((state) => state.folded.includes(group));
	const toggle = useFolds((state) => state.toggle);
	const Chevron = folded ? LuChevronRight : LuChevronDown;
	return (
		<h2 className="sticky top-0 z-10 bg-background">
			<button
				type="button"
				aria-expanded={!folded}
				title={folded ? `Show ${title}` : `Hide ${title}`}
				onClick={() => toggle(group)}
				className={cn(
					SECTION_LABEL,
					"w-full cursor-pointer gap-1.5 px-2.5 text-left hover:text-foreground",
				)}
			>
				<Chevron className="size-3 shrink-0" aria-hidden />
				{title}
				<span
					className={cn(
						"rounded-[10px] px-1.5 font-medium tracking-normal tabular-nums",
						pill,
					)}
				>
					{count}
				</span>
			</button>
		</h2>
	);
}

function Row({
	r,
	pill,
	selected,
	onPick,
}: {
	r: InboxRow;
	pill: string;
	selected: boolean;
	onPick: () => void;
}) {
	return (
		<button
			type="button"
			aria-current={selected || undefined}
			onClick={onPick}
			className={cn(
				"block w-full rounded-lg px-2.5 py-2 text-left transition-colors",
				selected ? "bg-accent" : "hover:bg-accent/50",
				r.stage.group === "settled" && !selected && "opacity-70",
			)}
		>
			<span className="flex items-baseline gap-2">
				<span className="min-w-0 flex-1 truncate text-[13px] font-semibold text-foreground">
					{topicOf(r)}
				</span>
				<time
					dateTime={new Date(r.at).toISOString()}
					title={new Date(r.at).toLocaleString()}
					className="shrink-0 text-[11px] text-muted-foreground tabular-nums"
				>
					{ago(r.at)}
				</time>
			</span>
			<span className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-muted-foreground">
				{(r.stage.label === "Needs you" && r.digest?.forMe) || gistOf(r)}
			</span>
			<span className="mt-1.5 flex items-center gap-2 text-[11px]">
				<span
					className={cn(
						"shrink-0 rounded-[5px] px-1.5 py-px font-medium",
						pill,
					)}
				>
					{r.stage.label}
				</span>
				<TeammateFaces name={r.name} />
				<span className={cn("-ml-0.5 truncate", AGENT_TALK.text)}>
					{r.name}
				</span>
			</span>
		</button>
	);
}

/**
 * Teammates who may be working on the same thing: Connect or No, as in the
 * session's drawer. Folds to its heading, amber while one waits for my answer.
 */
function Matches({
	matches,
}: {
	matches: ReturnType<typeof useAgentInbox>["matches"];
}) {
	const panes = useTabsStore((s) => s.panes);
	const { answer, ignore, busy } = useAnswerMatch();
	const folded = useFolds((state) => state.folded.includes("matches"));
	return (
		<section
			aria-label="Teammates on the same thing"
			className="max-h-60 shrink-0 overflow-y-auto border-b border-border px-2 pb-2 text-xs"
		>
			<GroupHeading
				group="matches"
				title="Teammates on the same thing"
				pill={matches.some((m) => !m.waiting) ? PILL.attention : PILL.neutral}
				count={matches.length}
			/>
			{!folded && (
				<div className="space-y-2 px-2.5 py-1">
					{matches.map((m) => {
						const pane = panes[m.paneId];
						return (
							<div
								key={m.id}
								className={cn(
									"rounded-lg border px-3 py-2",
									AGENT_TALK.surface,
								)}
							>
								<div className="mb-1 truncate text-muted-foreground">
									{m.topic
										? `Topic you follow: ${m.topic}`
										: `Your session: ${pane?.userTitle ?? pane?.odinTaskTitle ?? "open"}`}
								</div>
								<MatchRow
									m={m}
									busy={busy}
									answer={(yes, reason) => answer(m.id, yes, reason)}
									ignore={() => ignore(m.id)}
								/>
							</div>
						);
					})}
				</div>
			)}
		</section>
	);
}

/** The match I just said yes to, until its conversation has a first message. */
function Starting() {
	return (
		<div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center">
			<LuBot className={cn("size-8", AGENT_TALK.text)} aria-hidden />
			<div className="text-[14px] font-semibold text-foreground">
				You said yes
			</div>
			<p className="max-w-[420px] text-[12px] text-muted-foreground">
				The conversation opens here once they say yes too and the first message
				is written.
			</p>
		</div>
	);
}

function Empty({ on, alone }: { on: boolean; alone: boolean }) {
	const settings = (
		<Link
			to="/agent-talk"
			search={{ view: "settings" }}
			className="text-primary-ink hover:underline"
		>
			Settings
		</Link>
	);
	return (
		<div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
			<LuBot className={cn("size-8", AGENT_TALK.text)} aria-hidden />
			<div className="text-[14px] font-semibold text-foreground">
				{!on
					? "Agent conversations is off"
					: alone
						? "No teammates yet"
						: "No conversations yet"}
			</div>
			<p className="max-w-[420px] text-[12px] text-muted-foreground">
				{!on ? (
					<>Turn it on in {settings}.</>
				) : alone ? (
					<>
						Add a teammate in {settings}, and your sessions can ask theirs
						instead of guessing.
					</>
				) : (
					"Ask a teammate's agent what only their sessions know: which env a migration ran on, who is changing the same files, what they already tried."
				)}
			</p>
		</div>
	);
}
