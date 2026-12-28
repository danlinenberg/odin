import { toast } from "@odin/ui/sonner";
import { cn } from "@odin/ui/utils";
import { Fragment, type ReactNode, useState } from "react";
import { LuSquare } from "react-icons/lu";
import { MarkdownRenderer } from "renderer/components/MarkdownRenderer";
import { startQueuedPane } from "renderer/hooks/useTaskQueue";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { formatRelativeTime } from "renderer/lib/formatRelativeTime";
import { useDangerMode } from "renderer/stores/danger-mode";
import { useSimpleMode } from "renderer/stores/simple-mode";
import { fileTarget } from "shared/file-paths";
import type { Pane } from "shared/tabs-types";
import { useAgentInbox } from "../agent-talk/use-agent-inbox";
import { type HandsOffNote, stampOf, useHandsOff } from "../all/hands-off";
import { Linked } from "../all/TaskDetails";
import type { TaskRows } from "../all/TaskTable";
import { useTaskMeta } from "../all/task-meta";
import { AGENT_TALK, ConversationTurns } from "../board/AgentTalkPanel";
import { AnswerItem, useSendToSession } from "../board/AnswerItem";
import { openChatFile, userText } from "../board/ChatView";
import { useTeammate } from "../components/PersonChip";
import { PILL } from "../components/pill";
import { Face } from "../components/TeammateFaces";
import { COMPACT_MARKDOWN } from "../components/TranscriptView";
import { useBacklogReview } from "../hooks/useBacklogReview";
import { useOdinProfile } from "../hooks/useOdinProfile";
import { usePaneMeta } from "../hooks/usePaneMeta";
import { SessionChat, useStop } from "./SessionChat";
import type { StartWith } from "./TaskHelpers";
import { asksOf, gist, myWords, stepsOf, type TimelineStep } from "./timeline";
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
	tasks,
	actions,
	startWith,
	onStart,
}: {
	row: SimpleRow;
	tasks: TaskRows;
	actions: RowActions;
	startWith: StartWith;
	onStart: (note: string) => Promise<void>;
}) {
	const { pane } = row;
	const [whole, setWhole] = useState(false);
	const [stoppedAt, setStoppedAt] = useState(0);
	const sessionId =
		usePaneMeta((s) => (pane ? s.sessionIdByPane[pane.id] : undefined)) ??
		pane?.claudeSessionId;
	const { data: transcript } =
		electronTrpc.terminal.readClaudeTranscript.useQuery(
			{ sessionId: sessionId ?? "" },
			{
				enabled: !!sessionId,
				retry: false,
				// Its last words land in the transcript just after the status turns.
				refetchInterval: ({ state }) =>
					row.status === "progress" ||
					state.data?.messages.at(-1)?.role !== "assistant"
						? 2_500
						: 10_000,
			},
		);
	const steps = stepsOf(transcript?.messages ?? [], userText);
	const autopilot = useDangerMode((s) => !!pane && !!s.on[pane.id]);

	const latest = steps.at(-1);
	const now = pane && nowOf(row, pane, latest, stoppedAt);

	return (
		<>
			{whole && pane ? (
				<div className="flex min-h-0 flex-1 flex-col">
					<WholeToggle whole onClick={() => setWhole(false)} />
					<SessionChat pane={pane} alive={row.alive} />
				</div>
			) : (
				<div className="min-h-0 flex-1 overflow-y-auto">
					{pane && !pane.odinQueued && (
						<WholeToggle whole={false} onClick={() => setWhole(true)} />
					)}
					<div
						className={cn(
							"flex flex-col gap-2 px-6 pb-4",
							(!pane || pane.odinQueued) && "pt-4",
						)}
					>
						<Origin row={row} />
						{pane && <Past steps={steps.slice(0, -1)} />}
						<AgentTalks row={row} />
						{row.doneHint && <LooksDone row={row} actions={actions} />}
						{pane && now ? (
							<Now
								now={now}
								pane={pane}
								latest={latest}
								canStop={row.alive && row.status === "progress"}
								onStopped={() => setStoppedAt(Date.now())}
							/>
						) : (
							<Verdict row={row} />
						)}
						<p className="px-1 text-[12px] text-muted-foreground">
							{nextWords(row, pane ? autopilot : startWith.autopilot)}
						</p>
					</div>
				</div>
			)}
			{!pane ? (
				<StartBox
					row={row}
					starting={tasks.launchingKey === row.item?.launch.key}
					autopilot={startWith.autopilot}
					onStart={onStart}
				/>
			) : (
				!whole &&
				now !== "queued" &&
				now !== "asking" && (
					<Reply
						paneId={pane.id}
						placeholder={
							now === "working"
								? "Add something while it works"
								: "Tell Odin something"
						}
					/>
				)
			)}
		</>
	);
}

/** Between what matters of the conversation and all of it. */
const WholeToggle = ({
	whole,
	onClick,
}: {
	whole: boolean;
	onClick: () => void;
}) => (
	<div className="flex shrink-0 justify-end px-6 py-2">
		<button
			type="button"
			aria-expanded={whole}
			onClick={onClick}
			className={TEXT_BUTTON}
		>
			{whole ? "Show the short version" : "Show the whole conversation"}
		</button>
	</div>
);

const TEXT_BUTTON =
	"text-[12px] font-semibold text-muted-foreground outline-none hover:text-foreground focus-visible:underline";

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
	const starting =
		!latest?.odin && asked > stoppedAt && Date.now() - asked < STARTING_MS;
	if (row.status === "progress" || starting) return "working";
	const { asks } = asksOf(latest?.odin ?? "");
	if (pane.status === "permission" && row.alive && !asks.length)
		return "asking";
	if (asks.length > 0 || row.status === "needs") return "needs";
	return row.status === "todo" || !latest?.odin ? "paused" : "ready";
}

/** What comes after "now", so nobody has to guess who moves next. */
function nextWords(row: SimpleRow, autopilot: boolean): string {
	if (row.tonight && !row.pane)
		return "Next: Odin works on it tonight. The result waits here in the morning.";
	if (row.pane && (row.status === "todo" || isWaiting(row)))
		return "Next: write to Odin to go on, or mark it as done.";
	if (row.status === "review")
		return "Next: tell Odin what to change, or mark it as done.";
	if (row.status === "needs") return "Next: Odin goes on with your answer.";
	if (!row.pane)
		return autopilot
			? "Next: start it. Odin then works by itself, and stops only for something that needs you."
			: "Next: start it. Odin comes back here with a question or a result.";
	return autopilot
		? "Next: Odin goes on by itself, and stops only for something that needs you."
		: "Next: Odin comes back here with a question or a result.";
}

/** One turn, drawn like the turns in Agent to agent: yours on the right. */
function Bubble({
	mine,
	who,
	at,
	children,
}: {
	mine?: boolean;
	who: ReactNode;
	at?: ReactNode;
	children?: ReactNode;
}) {
	return (
		<div
			className={cn(
				"w-fit min-w-48 max-w-[85%] cursor-text select-text break-words rounded-2xl border px-3 py-2 text-[13px] leading-relaxed shadow-sm",
				mine
					? "ml-auto rounded-br-md border-primary/40 bg-primary/15"
					: "mr-auto rounded-bl-md border-border bg-card",
			)}
		>
			<div
				className={cn(
					"flex items-center gap-1.5 text-xs font-medium",
					mine ? "text-primary" : "text-soft-foreground",
					!!children && "mb-1",
				)}
			>
				{who}
				<span className="ml-auto shrink-0 pl-2 font-normal text-muted-foreground">
					{at}
				</span>
			</div>
			{children}
		</div>
	);
}

/** What started the task, in the words it was sent in. */
function Origin({ row }: { row: SimpleRow }) {
	const { item } = row;
	const who = item?.mention?.author ?? row.person;
	const photo = useTeammate(who)?.photo;
	const text = (item?.mention?.text ?? item?.body ?? "").trim();
	return (
		<Bubble
			mine={!who}
			who={
				who ? (
					<>
						<Face name={who} photo={photo} />
						{who}
						<span className="font-normal text-muted-foreground">
							{item?.context}
						</span>
					</>
				) : (
					"You added this"
				)
			}
			at={row.at > 0 && formatRelativeTime(row.at)}
		>
			{(text || item?.image) && (
				<div
					dir="auto"
					className="max-h-[190px] overflow-y-auto whitespace-pre-wrap"
				>
					{item?.image && (
						<img
							src={item.image}
							alt=""
							className="max-h-[160px] max-w-full rounded-[6px] object-contain"
						/>
					)}
					{text && <Linked text={text.slice(0, 6000)} />}
				</div>
			)}
		</Bubble>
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
				<button
					type="button"
					onClick={() => setAll(true)}
					className={cn(TEXT_BUTTON, "self-center py-1")}
				>
					Show {hidden} earlier {hidden === 1 ? "step" : "steps"}
				</button>
			)}
			{shown.map((step) => (
				<Fragment key={step.id}>
					<YouSaid text={step.you} />
					{step.odin && (
						<Bubble
							who="Odin"
							at={step.at && formatRelativeTime(new Date(step.at).getTime())}
						>
							<p dir="auto">{gist(step.odin)}</p>
						</Bubble>
					)}
				</Fragment>
			))}
		</>
	);
}

const YouSaid = ({ text }: { text: string | null }) =>
	text ? (
		<Bubble mine who="You">
			<p dir="auto" className="line-clamp-4">
				{myWords(text)}
			</p>
		</Bubble>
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
		<details
			key={c.id}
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

/** The tinted box of the session's Action items, one tint a state. */
const BOX = {
	attention: "border-attention/35 bg-attention/[0.07]",
	working: "border-working/35 bg-working/[0.07]",
	success: "border-success/35 bg-success/[0.07]",
	brand: "border-primary/35 bg-primary/[0.07]",
	neutral: "border-border bg-card",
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
	return (
		<section
			className={cn(
				"flex flex-col gap-2.5 rounded-lg border px-3 py-2.5",
				BOX[tone],
			)}
		>
			<h3
				className={cn(
					"self-start rounded-[5px] px-1.5 py-px text-[11px] font-medium",
					PILL[tone],
				)}
			>
				{label}
			</h3>
			{children}
		</section>
	);
}

/** Whether Odin can do the task alone, and why. */
function Verdict({ row }: { row: SimpleRow }) {
	const judged = useVerdict(row);
	if (!judged?.line) return null;
	return (
		<NowBox
			tone={judged.alone ? "brand" : "neutral"}
			label={judged.alone ? "Odin can do this alone" : "This one needs you"}
		>
			<p dir="auto" className="text-[13px]">
				{judged.line}
			</p>
		</NowBox>
	);
}

/** The start of a task, where its replies go once it runs. */
function StartBox({
	row,
	starting,
	autopilot,
	onStart,
}: {
	row: SimpleRow;
	starting: boolean;
	autopilot: boolean;
	onStart: (note: string) => Promise<void>;
}) {
	const [note, setNote] = useState("");
	return (
		<WriteBox
			label="Note for Odin"
			placeholder="Add anything Odin should know (optional)"
			value={note}
			onChange={setNote}
			onSend={() => void onStart(note.trim())}
			disabled={starting}
			button={
				starting
					? "Starting..."
					: row.tonight
						? "Start now instead"
						: autopilot
							? "Let Odin do it"
							: "Start task"
			}
			hint={
				autopilot
					? "On Autopilot. It never merges, sends or deletes by itself unless you allowed it."
					: "Odin asks you when it needs something."
			}
		/>
	);
}

/** Whether Odin can do the task alone, while that was said of these words. */
export function useVerdict(row: SimpleRow): HandsOffNote | null {
	const note = useHandsOff((s) => s.notes[row.key]);
	const mine = useTaskMeta((s) => s.notes[row.key]);
	return note && row.item && note.of === stampOf(row.item, mine) ? note : null;
}

const NOW: Record<NowState, [keyof typeof BOX, string]> = {
	queued: ["working", "Waiting for room"],
	working: ["working", "Odin is working"],
	asking: ["attention", "Needs you"],
	needs: ["attention", "Needs you"],
	paused: ["neutral", "Paused"],
	ready: ["success", "Ready for you"],
};

function Now({
	now,
	pane,
	latest,
	canStop,
	onStopped,
}: {
	now: NowState;
	pane: Pane;
	latest: TimelineStep | undefined;
	canStop: boolean;
	onStopped: () => void;
}) {
	const utils = electronTrpc.useUtils();
	const stop = useStop();
	const [stopping, setStopping] = useState(false);
	const [tone, label] = NOW[now];
	const { body, asks } = asksOf(latest?.odin ?? "");
	if (now === "asking")
		return (
			<NowBox tone={tone} label={label}>
				<div className="-mx-3 -mb-2.5 flex h-[420px] flex-col">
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
								: "Reading the task and what belongs to it."}
					</p>
				) : latest?.odin ? (
					body && <Words text={body} paneId={pane.id} />
				) : (
					<p className="text-[13px] text-muted-foreground">
						No answer from Odin yet. Write to it to go on.
					</p>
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
			</NowBox>
		</>
	);
}

/** Odin's reply, a long one folded. */
function Words({ text, paneId }: { text: string; paneId: string }) {
	const [open, setOpen] = useState(false);
	const long = text.length > 900 || text.split("\n").length > 14;
	return (
		<div>
			<div
				onClickCapture={(event) => {
					const link = (event.target as HTMLElement).closest("a");
					const file = fileTarget(link?.getAttribute("href"));
					if (!file) return;
					event.preventDefault();
					void openChatFile(paneId, file);
				}}
				className={cn(
					"cursor-text select-text overflow-hidden",
					long &&
						!open &&
						"max-h-[260px] [mask-image:linear-gradient(black_80%,transparent)]",
				)}
			>
				<MarkdownRenderer
					content={text}
					style="default"
					allowHtml={false}
					linkPaths
					className={cn(COMPACT_MARKDOWN, "text-[13px] leading-relaxed")}
				/>
			</div>
			{long && (
				<button
					type="button"
					aria-expanded={open}
					onClick={() => setOpen(!open)}
					className={cn(TEXT_BUTTON, "mt-1")}
				>
					{open ? "Show less" : "Show all of it"}
				</button>
			)}
		</div>
	);
}

function Reply({
	paneId,
	placeholder,
}: {
	paneId: string;
	placeholder: string;
}) {
	const send = useSendToSession();
	const [text, setText] = useState("");
	const [sending, setSending] = useState(false);
	return (
		<WriteBox
			label="Message to Odin"
			placeholder={placeholder}
			value={text}
			onChange={setText}
			disabled={!text.trim() || sending}
			button={sending ? "Sending..." : "Send"}
			onSend={() => {
				setSending(true);
				send(paneId, text.trim())
					.then(() => setText(""))
					.catch((error) =>
						toast.error(error instanceof Error ? error.message : String(error)),
					)
					.finally(() => setSending(false));
			}}
		/>
	);
}

/** The box at the foot of a task. Enter sends; Shift+Enter is a new line. */
function WriteBox({
	label,
	placeholder,
	value,
	onChange,
	onSend,
	button,
	disabled,
	hint,
}: {
	label: string;
	placeholder: string;
	value: string;
	onChange: (value: string) => void;
	onSend: () => void;
	button: string;
	disabled: boolean;
	hint?: string;
}) {
	return (
		<form
			className="shrink-0 border-t border-border px-6 py-3"
			onSubmit={(e) => {
				e.preventDefault();
				if (!disabled) onSend();
			}}
		>
			<div className="flex items-end gap-2">
				<textarea
					aria-label={label}
					dir="auto"
					rows={2}
					value={value}
					placeholder={placeholder}
					onChange={(e) => onChange(e.target.value)}
					onKeyDown={(e) => {
						if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing)
							return;
						e.preventDefault();
						e.currentTarget.form?.requestSubmit();
					}}
					className={cn(
						FIELD,
						"max-h-40 resize-none py-2 [field-sizing:content]",
					)}
				/>
				<Btn look="primary" type="submit" disabled={disabled} className="py-2">
					{button}
				</Btn>
			</div>
			{hint && (
				<p className="mt-1.5 text-[11px] text-muted-foreground">{hint}</p>
			)}
		</form>
	);
}
