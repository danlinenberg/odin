import { toast } from "@odin/ui/sonner";
import { cn } from "@odin/ui/utils";
import { type ReactNode, useState } from "react";
import { LuBot, LuCheck, LuExternalLink, LuSparkles } from "react-icons/lu";
import { MarkdownRenderer } from "renderer/components/MarkdownRenderer";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { formatRelativeTime } from "renderer/lib/formatRelativeTime";
import { useDangerMode } from "renderer/stores/danger-mode";
import { openUrl } from "renderer/stores/in-app-browser";
import { useSimpleMode } from "renderer/stores/simple-mode";
import type { Pane } from "shared/tabs-types";
import { useAgentInbox } from "../agent-talk/use-agent-inbox";
import { type HandsOffNote, stampOf, useHandsOff } from "../all/hands-off";
import { Linked } from "../all/TaskDetails";
import type { TaskRows } from "../all/TaskTable";
import { useTaskMeta } from "../all/task-meta";
import { ConversationTurns } from "../board/AgentTalkPanel";
import { AnswerItem, useSendToSession } from "../board/AnswerItem";
import { userText } from "../board/ChatView";
import { useTeammate } from "../components/PersonChip";
import { Face } from "../components/TeammateFaces";
import { COMPACT_MARKDOWN } from "../components/TranscriptView";
import { useBacklogReview } from "../hooks/useBacklogReview";
import { useOdinProfile } from "../hooks/useOdinProfile";
import { usePaneMeta } from "../hooks/usePaneMeta";
import { SessionChat } from "./SessionChat";
import type { StartWith } from "./TaskHelpers";
import { asksOf, gist, myWords, stepsOf, type TimelineStep } from "./timeline";
import { Btn, FIELD } from "./ui";
import type { RowActions } from "./use-row-actions";
import type { SimpleRow } from "./use-simple-rows";

/** Rounds shown before "Show earlier". */
const RECENT = 3;

/** How long a session with nothing said yet counts as starting. */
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

	return (
		<section
			className={cn(
				"flex min-h-0 flex-col rounded-[12px] border border-border bg-card",
				whole && "h-[72vh] shrink-0",
			)}
		>
			<div className="flex h-12 shrink-0 items-center justify-between px-5">
				<h3 className="text-[15px] font-bold">Timeline</h3>
				{pane && !pane.odinQueued && (
					<button
						type="button"
						aria-expanded={whole}
						onClick={() => setWhole(!whole)}
						className="text-[13px] font-medium text-link outline-none hover:underline focus-visible:underline"
					>
						{whole ? "Back to the timeline" : "Show the whole conversation"}
					</button>
				)}
			</div>
			{whole && pane ? (
				<div className="flex min-h-0 flex-1 flex-col">
					<SessionChat pane={pane} alive={row.alive} />
				</div>
			) : (
				<ol className="px-5 pb-5">
					<Origin row={row} />
					{pane && <Past steps={steps.slice(0, -1)} />}
					<AgentTalks row={row} />
					{row.doneHint && <LooksDone row={row} actions={actions} />}
					{pane ? (
						<Now row={row} pane={pane} latest={steps.at(-1)} />
					) : (
						<NotStarted
							row={row}
							starting={tasks.launchingKey === row.item?.launch.key}
							startWith={startWith}
							onStart={onStart}
						/>
					)}
					<Event dot={<Dot className="border-2 border-input" />} last>
						<p className="text-[14px] text-muted-foreground">
							{nextWords(row, pane ? autopilot : startWith.autopilot)}
						</p>
					</Event>
				</ol>
			)}
		</section>
	);
}

/** What comes after "now", so nobody has to guess who moves next. */
function nextWords(row: SimpleRow, autopilot: boolean): string {
	if (row.tonight && !row.pane)
		return "Next: Odin works on it tonight. The result waits here in the morning.";
	if (row.pane && row.status === "todo")
		return "Next: write to Odin to go on, or mark it as done.";
	if (row.status === "review")
		return "Next: tell Odin what to change, or mark it as done.";
	if (row.status === "needs") return "Next: Odin goes on with your answer.";
	return autopilot
		? "Next: Odin goes on by itself, and stops only for something that needs you."
		: "Next: Odin comes back here with a question or a result.";
}

/** One point on the line: its mark on the left, what happened on the right. */
function Event({
	dot,
	last,
	children,
}: {
	dot: ReactNode;
	last?: boolean;
	children: ReactNode;
}) {
	return (
		<li className={cn("relative flex gap-3.5", !last && "pb-5")}>
			{!last && (
				<span
					aria-hidden
					className="absolute top-3 bottom-[-12px] left-[13px] w-0.5 bg-border"
				/>
			)}
			<span className="relative flex size-7 shrink-0 items-center justify-center">
				{dot}
			</span>
			<div className="min-w-0 flex-1 pt-[3px]">{children}</div>
		</li>
	);
}

const Dot = ({
	className,
	children,
}: {
	className?: string;
	children?: ReactNode;
}) => (
	<span
		aria-hidden
		className={cn("rounded-full bg-card", !children && "size-3")}
	>
		<span
			className={cn(
				"flex items-center justify-center rounded-full",
				children ? "size-6" : "size-3",
				className,
			)}
		>
			{children}
		</span>
	</span>
);

/** What started the task, in the words it was sent in. */
function Origin({ row }: { row: SimpleRow }) {
	const { item, url } = row;
	const who = item?.mention?.author ?? row.person;
	const photo = useTeammate(who)?.photo;
	const text = (item?.mention?.text ?? item?.body ?? "").trim();
	return (
		<Event
			dot={
				<Face
					name={who ?? "You"}
					photo={photo}
					className="size-7 bg-accent text-[12px]"
				/>
			}
		>
			<p className="flex flex-wrap items-baseline gap-x-2 text-[14px]">
				<b>{who ? `${who} wrote` : "You added this"}</b>
				<span className="text-[13px] text-muted-foreground">
					{[row.at > 0 && formatRelativeTime(row.at), item?.context]
						.filter(Boolean)
						.join(", ")}
				</span>
				{url && (
					<button
						type="button"
						onClick={() => openUrl(url)}
						className="inline-flex items-center gap-1 text-[13px] font-medium text-link outline-none hover:underline focus-visible:underline"
					>
						<LuExternalLink className="size-3.5" aria-hidden />
						Open in {row.source}
					</button>
				)}
			</p>
			{(text || item?.image) && (
				<div
					dir="auto"
					className="mt-2 max-h-[190px] cursor-text select-text overflow-y-auto whitespace-pre-wrap break-words rounded-[9px] bg-muted px-4 py-3 text-[15px] leading-[23px]"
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
		</Event>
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
				<Event dot={<Dot className="bg-input" />}>
					<button
						type="button"
						onClick={() => setAll(true)}
						className="text-[14px] font-medium text-link outline-none hover:underline focus-visible:underline"
					>
						Show {hidden} earlier {hidden === 1 ? "step" : "steps"}
					</button>
				</Event>
			)}
			{shown.map((step) => (
				<Event
					key={step.id}
					dot={
						<Dot className="bg-success/20 text-success">
							<LuCheck className="size-3.5" />
						</Dot>
					}
				>
					<YouSaid text={step.you} />
					<p dir="auto" className="text-[15px] leading-[22px]">
						{step.odin && gist(step.odin)}{" "}
						{step.at && (
							<span className="text-[13px] text-muted-foreground">
								{formatRelativeTime(new Date(step.at).getTime())}
							</span>
						)}
					</p>
				</Event>
			))}
		</>
	);
}

const YouSaid = ({ text }: { text: string | null }) =>
	text ? (
		<p
			dir="auto"
			className="mb-1 line-clamp-2 text-[14px] text-muted-foreground"
		>
			You: {myWords(text)}
		</p>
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
		<Event
			key={c.id}
			dot={
				<Dot className="bg-sky-500/20 text-sky-400">
					<LuBot className="size-3.5" />
				</Dot>
			}
		>
			<details open={c.stage.group === "needs"}>
				<summary className="cursor-pointer text-[15px]">
					Talking with {c.name}'s agent{" "}
					<span className="text-[13px] text-muted-foreground">
						{c.stage.label}
					</span>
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
		</Event>
	));
}

/** Review's suggestion, with its reason and both answers. */
function LooksDone({ row, actions }: { row: SimpleRow; actions: RowActions }) {
	const { activeId } = useOdinProfile();
	return (
		<Event dot={<Dot className="bg-link" />}>
			<NowBox tone="link" label="Looks done">
				<p dir="auto" className="text-[15px]">
					{row.doneHint}
				</p>
				<div className="flex gap-2">
					<Btn primary onClick={() => actions.done([row])}>
						Mark as done
					</Btn>
					<Btn
						onClick={() => useBacklogReview.getState().keep(activeId, row.key)}
					>
						Keep it
					</Btn>
				</div>
			</NowBox>
		</Event>
	);
}

const TONES = {
	attention: ["border-attention/70", "text-attention"],
	working: ["border-working/70", "text-working"],
	success: ["border-success/70", "text-success"],
	link: ["border-link/60", "text-link"],
	plain: ["border-input", "text-muted-foreground"],
} as const;

function NowBox({
	tone,
	label,
	children,
}: {
	tone: keyof typeof TONES;
	label: string;
	children: ReactNode;
}) {
	const [border, text] = TONES[tone];
	return (
		<div
			className={cn(
				"flex flex-col gap-3 rounded-[12px] border bg-background/40 px-4 py-3.5",
				border,
			)}
		>
			<h4 className={cn("text-[14px] font-bold", text)}>{label}</h4>
			{children}
		</div>
	);
}

/** What the task waits for, before anybody works on it. */
function NotStarted({
	row,
	starting,
	startWith,
	onStart,
}: {
	row: SimpleRow;
	starting: boolean;
	startWith: StartWith;
	onStart: (note: string) => Promise<void>;
}) {
	const [note, setNote] = useState("");
	const judged = useVerdict(row);
	return (
		<Event dot={<Dot className="bg-muted-foreground" />}>
			<NowBox tone="plain" label="Now: not started">
				{judged?.line && (
					<p dir="auto" className="flex items-start gap-2 text-[15px]">
						<LuSparkles
							aria-hidden
							className="mt-1 size-4 shrink-0 text-primary-ink"
						/>
						<span>
							<b>
								{judged.alone
									? "Odin can do this alone: "
									: "This one needs you: "}
							</b>
							{judged.line}
						</span>
					</p>
				)}
				<form
					className="flex flex-col gap-2"
					onSubmit={(e) => {
						e.preventDefault();
						if (!starting) void onStart(note.trim());
					}}
				>
					<Say
						label="Note for Odin"
						placeholder="Add anything Odin should know (optional)"
						value={note}
						onChange={setNote}
					/>
					<div className="flex flex-wrap items-center gap-3">
						<Btn primary type="submit" disabled={starting}>
							{starting
								? "Starting..."
								: row.tonight
									? "Start now instead"
									: startWith.autopilot
										? "Let Odin do it"
										: "Start"}
						</Btn>
						<span className="text-[13px] text-muted-foreground">
							{startWith.autopilot
								? "On Autopilot. It never merges, sends or deletes by itself unless you allowed it."
								: "Odin asks you when it needs something."}
						</span>
					</div>
				</form>
			</NowBox>
		</Event>
	);
}

/** Whether Odin can do the task alone, while that was said of these words. */
export function useVerdict(row: SimpleRow): HandsOffNote | null {
	const note = useHandsOff((s) => s.notes[row.key]);
	const mine = useTaskMeta((s) => s.notes[row.key]);
	return note && row.item && note.of === stampOf(row.item, mine) ? note : null;
}

function Now({
	row,
	pane,
	latest,
}: {
	row: SimpleRow;
	pane: Pane;
	latest: TimelineStep | undefined;
}) {
	if (pane.odinQueued)
		return (
			<Event dot={<Dot className="bg-working" />}>
				<NowBox tone="working" label="Now: waiting for room">
					<p className="text-[15px]">
						Odin starts this as soon as there is room.
					</p>
				</NowBox>
			</Event>
		);
	// A new session sits idle for a few seconds before its first word.
	const starting =
		!latest?.odin && Date.now() - Number(pane.id.split("-")[1]) < STARTING_MS;
	if (row.status === "progress" || starting)
		return (
			<Event dot={<Dot className="bg-working" />}>
				<NowBox tone="working" label="Now: Odin is working">
					<YouSaid text={latest?.you ?? null} />
					<p dir="auto" className="text-[15px] leading-[22px]">
						{latest?.odin
							? gist(latest.odin, 320)
							: "Reading the task and what belongs to it."}
					</p>
					<Reply paneId={pane.id} placeholder="Add something while it works" />
				</NowBox>
			</Event>
		);
	const { body, asks } = asksOf(latest?.odin ?? "");
	// A question on the session's own screen is answered there, in place.
	if (pane.status === "permission" && row.alive && !asks.length)
		return (
			<Event dot={<Dot className="bg-attention" />}>
				<NowBox tone="attention" label="Now: needs you">
					<div className="-mx-4 -mb-3.5 flex h-[420px] flex-col">
						<SessionChat pane={pane} alive />
					</div>
				</NowBox>
			</Event>
		);
	const waits = asks.length > 0 || row.status === "needs";
	const [tone, label, dot] = waits
		? (["attention", "Now: needs you", "bg-attention"] as const)
		: row.status === "todo"
			? (["plain", "Now: paused", "bg-muted-foreground"] as const)
			: (["success", "Now: ready for you", "bg-success"] as const);
	return (
		<Event dot={<Dot className={dot} />}>
			<NowBox tone={tone} label={label}>
				<YouSaid text={latest?.you ?? null} />
				{latest?.odin ? (
					body && <Words text={body} />
				) : (
					<p className="text-[15px] text-muted-foreground">
						No answer from Odin yet. Write to it to go on.
					</p>
				)}
				{asks.length > 0 && (
					<ol className="flex flex-col gap-2 text-[14px]">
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
				<Reply paneId={pane.id} placeholder="Tell Odin something" />
			</NowBox>
		</Event>
	);
}

/** Odin's reply, a long one folded. */
function Words({ text }: { text: string }) {
	const [open, setOpen] = useState(false);
	const long = text.length > 900 || text.split("\n").length > 14;
	return (
		<div>
			<div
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
					className={cn(COMPACT_MARKDOWN, "text-[15px] leading-[23px]")}
				/>
			</div>
			{long && (
				<button
					type="button"
					aria-expanded={open}
					onClick={() => setOpen(!open)}
					className="mt-1 text-[13px] font-medium text-link outline-none hover:underline focus-visible:underline"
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
		<form
			className="flex items-end gap-2"
			onSubmit={(e) => {
				e.preventDefault();
				const said = text.trim();
				if (!said || sending) return;
				setSending(true);
				send(paneId, said)
					.then(() => setText(""))
					.catch((error) =>
						toast.error(error instanceof Error ? error.message : String(error)),
					)
					.finally(() => setSending(false));
			}}
		>
			<Say
				label="Message to Odin"
				placeholder={placeholder}
				value={text}
				onChange={setText}
			/>
			<Btn type="submit" disabled={!text.trim() || sending}>
				{sending ? "Sending..." : "Send"}
			</Btn>
		</form>
	);
}

/** A box that sends on Enter; Shift+Enter is a new line. */
function Say({
	label,
	placeholder,
	value,
	onChange,
}: {
	label: string;
	placeholder: string;
	value: string;
	onChange: (value: string) => void;
}) {
	return (
		<textarea
			aria-label={label}
			dir="auto"
			rows={1}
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
				"max-h-40 min-h-[38px] resize-none py-[7px] [field-sizing:content]",
			)}
		/>
	);
}
