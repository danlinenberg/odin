import { toast } from "@odin/ui/sonner";
import { cn } from "@odin/ui/utils";
import {
	Fragment,
	type ReactNode,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { LuCheck, LuPlane, LuSquare, LuUser } from "react-icons/lu";
import { MarkdownRenderer } from "renderer/components/MarkdownRenderer";
import { SendToSession } from "renderer/components/MarkdownRenderer/components/CodeBlock/CodeBlock";
import { startQueuedPane } from "renderer/hooks/useTaskQueue";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { formatRelativeTime } from "renderer/lib/formatRelativeTime";
import { usePersistedDraft } from "renderer/stores/chat-drafts";
import { useDangerMode } from "renderer/stores/danger-mode";
import { useSimpleMode } from "renderer/stores/simple-mode";
import { useTabsStore } from "renderer/stores/tabs/store";
import { fileTarget } from "shared/file-paths";
import type { Pane } from "shared/tabs-types";
import { useAgentInbox } from "../agent-talk/use-agent-inbox";
import { type HandsOffNote, stampOf, useHandsOff } from "../all/hands-off";
import { Linked } from "../all/TaskDetails";
import { useTaskMeta } from "../all/task-meta";
import { AGENT_TALK, ConversationTurns } from "../board/AgentTalkPanel";
import { AnswerItem, useSendToSession } from "../board/AnswerItem";
import { LiveTurn, openChatFile, userText } from "../board/ChatView";
import { useMyPhoto, useTeammate } from "../components/PersonChip";
import { useAttachments } from "../components/TaskBox";
import { Face } from "../components/TeammateFaces";
import { COMPACT_MARKDOWN } from "../components/TranscriptView";
import { useBacklogReview } from "../hooks/useBacklogReview";
import { useOdinProfile } from "../hooks/useOdinProfile";
import { usePaneMeta } from "../hooks/usePaneMeta";
import { WithPictures } from "./Pictures";
import { SessionChat, useStop } from "./SessionChat";
import { useStartingTasks } from "./start-task";
import { Conversation, type TaskContext } from "./TaskContext";
import { QuickAsks } from "./TaskHelpers";
import {
	asksOf,
	gist,
	lastHeard,
	myWords,
	stepsOf,
	type TimelineStep,
} from "./timeline";
import { Btn, FIELD } from "./ui";
import type { RowActions } from "./use-row-actions";
import { isWaiting, type SimpleRow } from "./use-simple-rows";

/** Rounds shown before "Show earlier". */
const RECENT = 3;

/** How long a session that has not answered yet counts as working on it. */
const STARTING_MS = 60_000;

/**
 * A task as one line of events, oldest first: what started it, what Odin did,
 * what happens now, and what comes next. "Now" holds what you can do about it.
 */
export function TaskTimeline({
	row,
	context,
	actions,
	onStart,
}: {
	row: SimpleRow;
	context: TaskContext;
	actions: RowActions;
	/** Whether it started. */
	onStart: (note: string, autopilot: boolean) => Promise<boolean>;
}) {
	const { pane } = row;
	const [whole, setWhole] = useState(false);
	const [note, setNote, markNoteSent] = usePersistedDraft(`note:${row.key}`);
	const start = async (words: string, onAutopilot: boolean) => {
		const started = await onStart(words, onAutopilot);
		if (started) markNoteSent();
		return started;
	};
	const [stoppedAt, setStoppedAt] = useState(0);
	const sessionId =
		usePaneMeta((s) => (pane ? s.sessionIdByPane[pane.id] : undefined)) ??
		pane?.claudeSessionId;
	const {
		data: transcript,
		isLoading,
		isFetched,
	} = electronTrpc.terminal.readClaudeTranscript.useQuery(
		{ sessionId: sessionId ?? "" },
		{
			enabled: !!sessionId,
			retry: false,
			// While Odin is idle too: a message you send shows only once it is read
			// here, and nothing else says that it arrived. A read with nothing new
			// takes about a millisecond.
			refetchInterval: 1_000,
		},
	);
	const steps = stepsOf(transcript?.messages ?? [], userText);
	const autopilot = useDangerMode((s) => !!pane && !!s.on[pane.id]);
	const toggleAutopilot = useDangerMode((s) => s.toggle);
	const verdict = useVerdict(row);
	const starting = useStartingTasks((s) => s.keys.includes(row.key));
	// The first read only: a new session has no transcript for a while, and each
	// retry would blink the box away.
	const isReading = isLoading && !isFetched && !starting;
	const noteBox = useAttachments({
		value: note,
		onChange: setNote,
		onSubmit: () => void start(note.trim(), false),
	});
	// Odin's own suggestion is the one bright button on a task nobody started.
	const suggestAutopilot = !pane && !!verdict?.alone;

	const latest = steps.at(-1);
	const now = pane && nowOf(row, pane, latest, stoppedAt);

	// A task opens at its bottom, where you answer, and stays there as it grows
	// until you scroll up to read.
	const scrollRef = useRef<HTMLElement>(null);
	const contentRef = useRef<HTMLDivElement>(null);
	const pinnedRef = useRef(true);
	const lastTopRef = useRef(0);
	const toBottom = () => {
		const el = scrollRef.current;
		if (!el || !pinnedRef.current) return;
		el.scrollTop = el.scrollHeight;
		lastTopRef.current = el.scrollTop;
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: another task, view or round starts at the bottom again
	useLayoutEffect(() => {
		pinnedRef.current = true;
		toBottom();
	}, [row.key, whole, latest?.id]);
	// biome-ignore lint/correctness/useExhaustiveDependencies: toBottom reads only refs
	useEffect(() => {
		const observer = new ResizeObserver(toBottom);
		if (scrollRef.current) observer.observe(scrollRef.current);
		if (contentRef.current) observer.observe(contentRef.current);
		return () => observer.disconnect();
	}, []);

	return (
		<section
			ref={scrollRef}
			aria-label="Timeline"
			onScroll={({ currentTarget: el }) => {
				// Only scrolling up lets go: growing content moves the bottom away too.
				const up = el.scrollTop < lastTopRef.current;
				lastTopRef.current = el.scrollTop;
				const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
				if (atBottom || up) pinnedRef.current = atBottom;
			}}
			onClickCapture={(event) => {
				// Unfolding text to read it must not scroll it away.
				if ((event.target as HTMLElement).closest("[data-unfolds]"))
					pinnedRef.current = false;
			}}
			className={cn(
				"flex min-h-0 flex-1 flex-col @min-[1060px]:col-start-1 @min-[1060px]:row-start-2",
				!whole && "overflow-y-auto px-6 py-4",
			)}
		>
			<div
				ref={contentRef}
				className={cn(
					whole
						? "flex min-h-0 flex-1 flex-col"
						: "rounded-xl border border-border bg-card/60 grey:bg-card pb-4",
				)}
			>
				<header className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
					<h3 className="mr-auto text-[14px] font-semibold">
						{whole ? "Conversation" : "Timeline"}
					</h3>
					{pane && !pane.odinQueued && (
						<button
							type="button"
							aria-expanded={whole}
							onClick={() => setWhole(!whole)}
							className={TEXT_BUTTON}
						>
							{whole ? "Back to the timeline" : "Show the whole conversation"}
						</button>
					)}
					{(pane || row.item) && (
						<Btn
							look={
								autopilot
									? "selected"
									: suggestAutopilot
										? "primary"
										: "secondary"
							}
							className={cn(
								"px-3 py-1.5",
								autopilot
									? "grey:bg-working/20 grey:text-working-ink grey:ring-working/40"
									: "grey:bg-none grey:bg-[#2a72d4] grey:text-white grey:ring-transparent grey:hover:bg-[#3a80de]",
							)}
							aria-pressed={autopilot}
							disabled={starting || (!pane && noteBox.saving)}
							title={
								autopilot
									? "Stop Autopilot: Odin asks you at every step again"
									: "Odin goes on by itself, and stops only for something that needs you"
							}
							onClick={() =>
								pane
									? toggleAutopilot(pane.id, !autopilot)
									: void start(note.trim(), true)
							}
						>
							<LuPlane className="size-3.5" aria-hidden />
							{autopilot ? "Autopilot is on" : "Start Autopilot"}
						</Btn>
					)}
				</header>
				{whole && pane ? (
					<SessionChat pane={pane} alive={row.alive} />
				) : (
					<ol className="px-4">
						<Origin row={row} context={context} />
						{pane && <Past steps={steps.slice(0, -1)} />}
						<AgentTalks row={row} />
						{row.doneHint && <LooksDone row={row} actions={actions} />}
						{pane && now ? (
							// Its last words say which step it is at.
							!isReading && (
								<Now
									row={row}
									actions={actions}
									now={now}
									pane={pane}
									transcriptPath={transcript?.path ?? null}
									latest={latest}
									heard={lastHeard(transcript?.messages ?? [])}
									canStop={row.alive && row.status === "progress"}
									onStopped={() => setStoppedAt(Date.now())}
								/>
							)
						) : starting ? (
							<NowBox tone="working" label="Now: Odin is working">
								<p className="text-[13px] leading-relaxed">{READING}</p>
							</NowBox>
						) : (
							<NotStarted
								row={row}
								verdict={verdict}
								noteBox={noteBox}
								quiet={suggestAutopilot}
								actions={actions}
								onAsk={(text) =>
									start([note.trim(), text].filter(Boolean).join("\n\n"), false)
								}
							/>
						)}
						<Step
							marker={
								<span className="size-2.5 rounded-full border-2 border-muted-foreground/60" />
							}
						>
							<p className="pt-1 text-[12px] text-muted-foreground">
								{nextWords(row, autopilot)}
							</p>
						</Step>
					</ol>
				)}
			</div>
		</section>
	);
}

const TEXT_BUTTON =
	"text-[12px] font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:underline";

/** Before Odin's first word on a task. */
const READING = "Reading the task and what belongs to it.";

type NowState = "queued" | "working" | "asking" | "needs" | "paused" | "ready";

/** Where a started task stands. "asking" is a question on the session's own screen. */
function nowOf(
	row: SimpleRow,
	pane: Pane,
	latest: TimelineStep | undefined,
	stoppedAt: number,
): NowState {
	if (pane.odinQueued) return "queued";
	// A session sits idle for a few seconds before its first word on what you wrote.
	const asked = latest?.at
		? new Date(latest.at).getTime()
		: Number(pane.id.split("-")[1]);
	const hasAskedSince =
		pane.status === "permission" && (pane.odinStatusAt ?? 0) > asked;
	const starting =
		!latest?.odin &&
		!hasAskedSince &&
		asked > stoppedAt &&
		Date.now() - asked < STARTING_MS;
	if (row.status === "progress" || starting) return "working";
	const { asks } = asksOf(latest?.odin ?? "");
	if (pane.status === "permission" && row.alive && !asks.length)
		return "asking";
	if (asks.length > 0 || row.status === "needs") return "needs";
	return row.status === "todo" || !latest?.odin ? "paused" : "ready";
}

/** What comes after "now", so nobody has to guess who moves next. */
function nextWords(row: SimpleRow, autopilot: boolean): string {
	const isUnstarted = !row.pane && row.status === "todo";
	if (row.tonight && isUnstarted)
		return "Next: Odin works on it tonight. The result waits here in the morning.";
	if (row.pane && (row.status === "todo" || isWaiting(row)))
		return "Next: write to Odin to go on, or mark it as done.";
	if (row.status === "review")
		return "Next: tell Odin what to change, or mark it as done.";
	if (row.status === "needs") return "Next: Odin goes on with your answer.";
	if (isUnstarted)
		return autopilot
			? "Next: start it. Odin then works by itself, and stops only for something that needs you."
			: "Next: start it. Odin comes back here with a question or a result.";
	return autopilot
		? "Next: Odin goes on by itself, and stops only for something that needs you."
		: "Next: Odin comes back here with a question or a result.";
}

/** One event on the line: its marker, who and when, and what was said. */
function Step({
	marker,
	who,
	at,
	children,
}: {
	marker: ReactNode;
	who?: ReactNode;
	at?: ReactNode;
	children?: ReactNode;
}) {
	return (
		<li className="relative flex gap-3 pb-5 before:absolute before:top-7 before:bottom-0 before:left-[13px] before:w-px before:bg-border last:pb-0 last:before:hidden">
			<span
				aria-hidden
				className="flex size-7 shrink-0 items-center justify-center"
			>
				{marker}
			</span>
			<div className="min-w-0 flex-1">
				{who && (
					<p className="flex min-h-7 flex-wrap items-center gap-x-2 text-[13px] font-medium">
						{who}
						<span className="text-[12px] font-normal text-muted-foreground">
							{at}
						</span>
					</p>
				)}
				{children}
			</div>
		</li>
	);
}

const DISC = "flex size-7 items-center justify-center rounded-full";

/** My photo, or a plain figure when Slack and Jira have none. */
function You() {
	const photo = useMyPhoto();
	return photo ? (
		<Face name="You" photo={photo} className="size-7 text-[12px]" />
	) : (
		<span className={cn(DISC, "bg-primary/15 text-primary-ink")}>
			<LuUser className="size-3.5" />
		</span>
	);
}

const ODIN_DID = (
	<span className={cn(DISC, "bg-success/15 text-success-ink")}>
		<LuCheck className="size-3.5" />
	</span>
);

/** Somebody's own words. */
const Quote = ({ children }: { children: ReactNode }) => (
	<div
		dir="auto"
		className="mt-1 max-h-[190px] cursor-text select-text overflow-y-auto whitespace-pre-wrap break-words rounded-lg bg-background px-3 py-2 text-[13px] leading-relaxed"
	>
		{children}
	</div>
);

/** What started the task, in the words it was sent in. */
function Origin({ row, context }: { row: SimpleRow; context: TaskContext }) {
	const { item } = row;
	const who = item?.mention?.author ?? row.person;
	const photo = useTeammate(who)?.photo;
	const text = (item?.mention?.text ?? item?.body ?? "").trim();
	// A comment put it here: the ticket it is on says what it is about.
	const under = item?.mention ? item.body?.trim() : null;
	return (
		<Step
			marker={
				who ? (
					<Face name={who} photo={photo} className="size-7 text-[12px]" />
				) : (
					<You />
				)
			}
			who={who ? `${who} wrote` : "You added this"}
			at={[row.at > 0 && formatRelativeTime(row.at), who && item?.context]
				.filter(Boolean)
				.join(", ")}
		>
			<WithPictures text={text.slice(0, 6000)} image={item?.image}>
				{(words) => (
					<Quote>
						<Linked text={words} />
					</Quote>
				)}
			</WithPictures>
			{under && (
				<>
					<h4 className="mt-3 text-[12px] text-muted-foreground">
						Description
					</h4>
					<WithPictures text={under.slice(0, 6000)}>
						{(words) => (
							<Quote>
								<Linked text={words} />
							</Quote>
						)}
					</WithPictures>
				</>
			)}
			<Conversation key={row.key} context={context} url={row.url} />
		</Step>
	);
}

/** What was said and done before now, a line each. */
function Past({ steps }: { steps: TimelineStep[] }) {
	const [all, setAll] = useState(false);
	const shown = all ? steps : steps.slice(-RECENT);
	const hidden = steps.length - shown.length;
	return (
		<>
			{hidden > 0 && (
				<Step marker={<span className="size-2 rounded-full bg-border" />}>
					<button
						type="button"
						data-unfolds
						onClick={() => setAll(true)}
						className={cn(TEXT_BUTTON, "py-1.5")}
					>
						Show {hidden} earlier {hidden === 1 ? "step" : "steps"}
					</button>
				</Step>
			)}
			{shown.map((step) => (
				<Fragment key={step.id}>
					<YouSaid text={step.you} />
					{step.odin && (
						<Step
							marker={ODIN_DID}
							who="Odin"
							at={step.at && formatRelativeTime(new Date(step.at).getTime())}
						>
							<p
								dir="auto"
								className="cursor-text select-text text-[13px] leading-relaxed text-soft-foreground"
							>
								{gist(step.odin)}
							</p>
						</Step>
					)}
				</Fragment>
			))}
		</>
	);
}

const YouSaid = ({ text }: { text: string | null }) =>
	text ? (
		<Step marker={<You />} who="You">
			<WithPictures text={myWords(text)}>
				{(words) => (
					<Quote>
						<p className="line-clamp-4">{words}</p>
					</Quote>
				)}
			</WithPictures>
		</Step>
	) : null;

/** What teammates' agents and yours said about this task. */
function AgentTalks({ row }: { row: SimpleRow }) {
	const asks = useSimpleMode((s) => s.asks);
	const utils = electronTrpc.useUtils();
	const done = electronTrpc.agentTalk.done.useMutation({
		onSettled: () => void utils.agentTalk.invalidate(),
	});
	const talks = useAgentInbox(5_000).rows.filter(
		(c) => asks[c.id] === row.key || (!!row.pane && c.paneId === row.pane.id),
	);
	return talks.map((c) => (
		<Step
			key={c.id}
			marker={<span className="size-2.5 rounded-full bg-primary" />}
		>
			<details
				open={c.stage.group === "needs"}
				className={cn("rounded-lg border px-3 py-2", AGENT_TALK.surface)}
			>
				<summary className="cursor-pointer text-[12px] font-medium">
					<span className={AGENT_TALK.text}>Talking with {c.name}'s agent</span>{" "}
					<span className="text-muted-foreground">{c.stage.label}</span>
				</summary>
				<ConversationTurns c={c} className="mt-2 max-h-80 pr-1" />
				{c.stage.group === "needs" && (
					<Btn
						disabled={done.isPending}
						onClick={() => done.mutate({ id: c.id, done: true })}
						className="mt-2"
					>
						Got it
					</Btn>
				)}
			</details>
		</Step>
	));
}

/** Review's suggestion, with its reason and both answers. */
function LooksDone({ row, actions }: { row: SimpleRow; actions: RowActions }) {
	const { activeId } = useOdinProfile();
	return (
		<NowBox tone="brand" label="Looks done">
			<p dir="auto" className="text-[13px]">
				{row.doneHint}
			</p>
			<div className="flex gap-2">
				<Btn look="done" onClick={() => actions.done([row])}>
					Mark as done
				</Btn>
				<Btn
					onClick={() => useBacklogReview.getState().keep(activeId, row.key)}
				>
					Keep it
				</Btn>
			</div>
		</NowBox>
	);
}

/** The step it is at now, one colour a state: the box, its label and its marker. */
const BOX = {
	attention: [
		"border-attention/60 grey:shadow-[0_0_24px_-8px_color-mix(in_oklab,var(--attention)_60%,transparent)]",
		"text-attention-ink",
		"bg-attention",
	],
	working: [
		"border-working/60 grey:shadow-[0_0_24px_-8px_color-mix(in_oklab,var(--working)_60%,transparent)]",
		"text-working-ink",
		"bg-working",
	],
	success: [
		"border-success/60 grey:shadow-[0_0_24px_-8px_color-mix(in_oklab,var(--success)_60%,transparent)]",
		"text-success-ink",
		"bg-success",
	],
	brand: ["border-primary/60", "text-primary-ink", "bg-primary"],
	neutral: ["border-border", "text-soft-foreground", "bg-muted-foreground"],
} as const;

function NowBox({
	tone,
	label,
	children,
}: {
	tone: keyof typeof BOX;
	label: string;
	children: ReactNode;
}) {
	const [box, ink, dot] = BOX[tone];
	return (
		<Step marker={<span className={cn("size-3 rounded-full", dot)} />}>
			<div
				className={cn(
					"flex flex-col gap-3 rounded-lg border bg-background px-4 py-3",
					box,
				)}
			>
				<h4 className={cn("text-[13px] font-semibold", ink)}>{label}</h4>
				{children}
			</div>
		</Step>
	);
}

/** A task with no session: whether Odin can do it alone, and its start. */
function NotStarted({
	row,
	verdict,
	noteBox,
	quiet,
	actions,
	onAsk,
}: {
	row: SimpleRow;
	verdict: HandsOffNote | null;
	noteBox: Attachments;
	/** Start Autopilot is the button to press. */
	quiet: boolean;
	actions: RowActions;
	onAsk: (text: string) => Promise<boolean>;
}) {
	const judged = verdict?.line ? verdict : null;
	return (
		<NowBox
			tone={judged?.alone ? "brand" : "neutral"}
			label={
				!judged
					? "Now: not started"
					: judged.alone
						? "Now: Odin can do this alone"
						: "Now: this one needs you"
			}
		>
			{judged && (
				<p dir="auto" className="text-[13px]">
					{judged.line}
				</p>
			)}
			<WriteBox
				label="Note for Odin"
				placeholder="Add anything Odin should know (optional)"
				box={noteBox}
				quiet={quiet}
				button={row.tonight ? "Start now instead" : "Start task"}
			/>
			<QuickAsks
				key={row.key}
				row={row}
				actions={actions}
				disabled={noteBox.saving}
				sum={verdict?.sum}
				onAsk={onAsk}
			/>
		</NowBox>
	);
}

/** Whether Odin can do the task alone, while that was said of these words. */
export const verdictOf = (
	{ item }: SimpleRow,
	note: HandsOffNote | undefined,
	mine: string | undefined,
): HandsOffNote | null =>
	note && item && note.of === stampOf(item, mine) ? note : null;

export function useVerdict(row: SimpleRow): HandsOffNote | null {
	const note = useHandsOff((s) => s.notes[row.key]);
	const mine = useTaskMeta((s) => s.notes[row.key]);
	return verdictOf(row, note, mine);
}

const NOW: Record<NowState, [keyof typeof BOX, string]> = {
	queued: ["working", "Now: waiting for room"],
	working: ["working", "Now: Odin is working"],
	asking: ["attention", "Now: needs you"],
	needs: ["attention", "Now: needs you"],
	paused: ["neutral", "Now: paused"],
	ready: ["success", "Now: ready for you"],
};

function Now({
	row,
	actions,
	now,
	pane,
	transcriptPath,
	latest,
	heard,
	canStop,
	onStopped,
}: {
	row: SimpleRow;
	actions: RowActions;
	now: NowState;
	pane: Pane;
	transcriptPath: string | null;
	latest: TimelineStep | undefined;
	/** When the session last took a message. */
	heard: string | null;
	canStop: boolean;
	onStopped: () => void;
}) {
	const utils = electronTrpc.useUtils();
	const stop = useStop();
	const send = useSendToSession();
	/** Whether it was sent. */
	const tell = (text: string) =>
		send(pane.id, text).then(
			() => true,
			(error) => {
				toast.error(error instanceof Error ? error.message : String(error));
				return false;
			},
		);
	const [stopping, setStopping] = useState(false);
	const workspaceId = useTabsStore(
		(s) => s.tabs.find((tab) => tab.id === pane.tabId)?.workspaceId,
	);
	const [tone, label] = NOW[now];
	const { body, asks } = asksOf(latest?.odin ?? "");
	if (now === "asking")
		return (
			<NowBox tone={tone} label={label}>
				<div className="-mx-4 -mb-3 flex h-[420px] flex-col">
					<SessionChat pane={pane} alive />
				</div>
			</NowBox>
		);
	return (
		<>
			<YouSaid text={latest?.you ?? null} />
			<NowBox tone={tone} label={label}>
				{now === "queued" || now === "working" ? (
					<p dir="auto" className="text-[13px] leading-relaxed">
						{now === "queued"
							? `Odin starts this as soon as there is room: ${pane.odinQueued?.reason}`
							: latest?.odin
								? gist(latest.odin, 320)
								: READING}
					</p>
				) : latest?.odin ? (
					body && (
						// A draft's Regenerate and "In <language>" write to the session.
						<SendToSession.Provider value={tell}>
							<Words text={body} paneId={pane.id} />
						</SendToSession.Provider>
					)
				) : (
					<p className="text-[13px] text-muted-foreground">
						No answer from Odin yet. Write to it to go on.
					</p>
				)}
				{now === "working" && workspaceId && (
					<LiveTurn
						key={`live:${pane.id}`}
						paneId={pane.id}
						path={transcriptPath}
						workspaceId={workspaceId}
					/>
				)}
				{/* A remote host's own limit is never overruled. */}
				{now === "queued" && !pane.odinQueued?.remote && (
					<Btn
						className="self-start"
						title="Start this session now, gate or no gate"
						onClick={() =>
							void startQueuedPane(utils.client, pane).catch((error) =>
								toast.error(
									error instanceof Error ? error.message : String(error),
								),
							)
						}
					>
						Start now
					</Btn>
				)}
				{now === "working" && canStop && (
					<Btn
						className="self-start"
						disabled={stopping}
						onClick={() => {
							setStopping(true);
							void stop(pane.id)
								.then(onStopped)
								.catch((error) =>
									toast.error(
										error instanceof Error ? error.message : String(error),
									),
								)
								.finally(() => setStopping(false));
						}}
					>
						<LuSquare className="size-3" aria-hidden />
						{stopping ? "Stopping..." : "Stop"}
					</Btn>
				)}
				{now === "needs" && asks.length > 0 && (
					<ol className="flex flex-col gap-2 text-[13px]">
						{asks.map((item, index) => (
							<AnswerItem
								key={item}
								paneId={pane.id}
								item={item}
								number={index + 1}
							/>
						))}
					</ol>
				)}
				{/* Looks done, above, has the same button. */}
				{now === "ready" && !row.closed && !row.doneHint && (
					<div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-success/35 bg-success/[0.07] px-3 py-2">
						<p className="mr-auto text-[13px]">
							If it looks right, there is nothing left to do.
						</p>
						<Btn look="done" onClick={() => actions.done([row])}>
							<LuCheck className="size-3" aria-hidden />
							Mark as done
						</Btn>
					</div>
				)}
				{now !== "queued" && (
					<Reply
						key={pane.id}
						paneId={pane.id}
						heard={heard}
						placeholder={
							now === "working"
								? "Add something while it works"
								: "Tell Odin something"
						}
					/>
				)}
				{now !== "queued" && now !== "working" && (
					<QuickAsks
						key={`asks:${pane.id}`}
						row={row}
						actions={actions}
						onAsk={tell}
					/>
				)}
			</NowBox>
		</>
	);
}

/** Odin's reply, always whole. */
function Words({ text, paneId }: { text: string; paneId: string }) {
	return (
		<div
			onClickCapture={(event) => {
				const link = (event.target as HTMLElement).closest("a");
				const file = fileTarget(link?.getAttribute("href"));
				if (!file) return;
				event.preventDefault();
				void openChatFile(paneId, file);
			}}
			className="cursor-text select-text overflow-hidden"
		>
			<MarkdownRenderer
				content={text}
				style="default"
				allowHtml={false}
				linkPaths
				className={cn(COMPACT_MARKDOWN, "text-[13px] leading-relaxed")}
			/>
		</div>
	);
}

function Reply({
	paneId,
	heard,
	placeholder,
}: {
	paneId: string;
	heard: string | null;
	placeholder: string;
}) {
	const send = useSendToSession();
	// The same draft as the whole conversation's box, which can take its place.
	const [text, setText, markSent] = usePersistedDraft(paneId);
	// What you sent, until the session has it: that takes seconds, or as long as
	// its host is away.
	const [sent, setSent] = useState<{ text: string; heard: string | null }>();
	const reply = () => {
		if (!text.trim()) return;
		setSent({ text: text.trim(), heard });
		// Emptied at once: what you type while it goes is your next message.
		markSent();
		setText("");
		send(paneId, text.trim()).catch((error) => {
			setSent(undefined);
			setText((next) => [text, next].filter((t) => t.trim()).join("\n"));
			toast.error(error instanceof Error ? error.message : String(error));
		});
	};
	const box = useAttachments({
		value: text,
		onChange: setText,
		onSubmit: reply,
	});
	return (
		<>
			{sent?.heard === heard && (
				<output dir="auto" className="text-[12px] text-muted-foreground">
					On its way to Odin:
					<WithPictures text={sent.text}>
						{(words) => <p className="line-clamp-3 break-words">{words}</p>}
					</WithPictures>
				</output>
			)}
			<WriteBox
				label="Message to Odin"
				placeholder={placeholder}
				box={box}
				disabled={!text.trim() && !box.saving}
				button="Send"
			/>
		</>
	);
}

type Attachments = ReturnType<typeof useAttachments>;

/** Where you write to Odin. Enter sends; Shift+Enter is a new line. */
function WriteBox({
	label,
	placeholder,
	box,
	button,
	disabled,
	quiet,
}: {
	label: string;
	placeholder: string;
	box: Attachments;
	button: string;
	disabled?: boolean;
	/** Another button is the one to press. */
	quiet?: boolean;
}) {
	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				if (!disabled) box.submit();
			}}
			onDragOver={(e) => {
				if (e.dataTransfer.types.includes("Files")) e.preventDefault();
			}}
			onDrop={(e) => box.attach(e.dataTransfer.files, e)}
			onPaste={(e) => box.attach(e.clipboardData.files, e)}
			className="flex flex-col gap-2"
		>
			<div className="flex items-end gap-2">
				<textarea
					aria-label={label}
					dir="auto"
					rows={2}
					value={box.text}
					placeholder={placeholder}
					onChange={(e) => box.change(e.target.value)}
					onKeyDown={(e) => {
						if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing)
							return;
						e.preventDefault();
						e.currentTarget.form?.requestSubmit();
					}}
					className={cn(
						FIELD,
						"block max-h-40 resize-none py-2 [field-sizing:content]",
					)}
				/>
				<Btn
					look={quiet ? "secondary" : "primary"}
					type="submit"
					disabled={disabled}
					className="py-2"
				>
					{button}
				</Btn>
			</div>
			{box.chips}
		</form>
	);
}
