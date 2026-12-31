import { Popover, PopoverContent, PopoverTrigger } from "@odin/ui/popover";
import { toast } from "@odin/ui/sonner";
import { cn } from "@odin/ui/utils";
import { useState } from "react";
import {
	LuBot,
	LuChevronRight,
	LuLoaderCircle,
	LuPause,
	LuPlay,
} from "react-icons/lu";
import { MarkdownRenderer } from "renderer/components/MarkdownRenderer";
import {
	type ElectronRouterOutputs,
	electronTrpc,
} from "renderer/lib/electron-trpc";
import { isLongTurn, type TurnSummary } from "shared/agent-turn";
import { useAnswerMatch } from "../agent-talk/use-answers";
import { Face, TeammateFaces } from "../components/TeammateFaces";
import { COMPACT_MARKDOWN } from "../components/TranscriptView";
import { splitEnd } from "./action-items";

/**
 * Agent to agent's look, the same wherever it shows (the drawer's bar, a
 * teammate's turn in the chat, the board pill, the session list): sky, with the bot icon.
 */
export const AGENT_TALK = {
	surface: "border-sky-500/40 bg-sky-500/10",
	bar: "border-sky-500/50 bg-sky-500/20",
	text: "text-sky-400",
	badge: "bg-sky-500/15 text-sky-400",
} as const;
export const AgentTalkIcon = LuBot;

/**
 * The drawer's Agent to agent view (main/lib/agent-talk): this session's
 * conversations with teammates' agents, folded to one line until opened
 * (no message text until then), with Pause, a teammate match waiting for Connect or No,
 * and one I said yes to that waits for the teammate's yes. Those I said no to
 * fold into one line. A settled or paused conversation is grey. Nothing shows
 * for a session that never talked with one and has no match waiting.
 */
export function AgentTalkPanel({ paneId }: { paneId: string }) {
	const experiment =
		electronTrpc.agentTalk.settings.useQuery().data?.on === true;
	const [open, setOpen] = useState(false);
	const utils = electronTrpc.useUtils();
	const { data } = electronTrpc.agentTalk.conversations.useQuery(
		{ paneId },
		{ enabled: experiment, refetchInterval: 5_000 },
	);
	const pause = electronTrpc.agentTalk.pause.useMutation({
		onSuccess: () => void utils.agentTalk.conversations.invalidate(),
	});
	// A teammate match waiting for Connect or No: asked here until answered.
	const matches = electronTrpc.agentTalk.matches
		.useQuery(undefined, { enabled: experiment, refetchInterval: 15_000 })
		.data?.filter((m) => m.paneId === paneId);
	const { answer, ignore, busy } = useAnswerMatch();
	if (!experiment || (!data?.length && !matches?.length)) return null;
	const live = matches?.filter((m) => !m.declined) ?? [];
	const declined = matches?.filter((m) => m.declined) ?? [];
	const row = (m: Match) => (
		<MatchRow
			key={m.id}
			m={m}
			busy={busy}
			answer={(yes, reason) => answer(m.id, yes, reason)}
			ignore={() => ignore(m.id)}
		/>
	);
	return (
		<div
			className={cn(
				"space-y-1 border-b px-4 py-1 text-xs",
				// Nothing going on and nothing to act on: no colour.
				(data?.some((c) => !isQuiet(c)) || live.length) && AGENT_TALK.bar,
			)}
		>
			{live.map(row)}
			{data?.map((c) => (
				<div key={c.id}>
					<div className="flex items-center gap-2">
						<button
							type="button"
							aria-expanded={open}
							onClick={() => setOpen((o) => !o)}
							className="group -my-0.5 mr-auto -ml-2 flex min-w-0 flex-1 items-center gap-2.5 rounded-md py-0.5 pl-2 text-left"
						>
							<LuChevronRight
								className={cn(
									"size-3.5 shrink-0 text-muted-foreground transition-transform",
									open && "rotate-90",
								)}
							/>
							<span
								className={cn(
									"flex size-5 shrink-0 items-center justify-center rounded-full ring-1",
									isQuiet(c)
										? "bg-secondary text-muted-foreground ring-border"
										: cn("ring-sky-500/30", AGENT_TALK.badge),
								)}
							>
								<LuBot className="size-3" />
							</span>
							<TeammateFaces
								name={c.name}
								className={cn(isQuiet(c) && "opacity-60 grayscale")}
							/>
							<span
								className={cn(
									"truncate text-xs font-semibold group-hover:opacity-80",
									isQuiet(c) ? "text-muted-foreground" : AGENT_TALK.text,
								)}
							>
								{c.group ? `Agents of ${c.name}` : `${c.name}'s agent`}
							</span>
							<span
								className={cn(
									"shrink-0 rounded-full px-2 py-0.5 text-[11px] font-medium leading-4 text-muted-foreground",
									isQuiet(c) ? "bg-secondary" : "bg-sky-500/15",
								)}
							>
								{c.messages.length} {c.messages.length === 1 ? "turn" : "turns"}
								{c.settled
									? " · settled"
									: c.paused && " · replies paused, still connected"}
							</span>
						</button>
						{!c.settled && (
							<button
								type="button"
								onClick={() => pause.mutate({ id: c.id, paused: !c.paused })}
								title={
									c.paused
										? "Let both agents reply again"
										: "Stop both agents from replying. Nobody leaves the conversation: Resume goes on where it stopped."
								}
								className={cn(
									"flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-px text-xs font-medium text-muted-foreground transition-colors hover:text-foreground",
									c.paused
										? "border-border hover:bg-secondary"
										: "border-sky-500/30 hover:bg-sky-500/25",
								)}
							>
								{c.paused ? (
									<LuPlay className="size-3" />
								) : (
									<LuPause className="size-3" />
								)}
								{c.paused ? "Resume replies" : "Pause replies"}
							</button>
						)}
					</div>
					{c.quietSince && !c.settled && (
						<p className="ml-[3.25rem] cursor-text select-text text-xs text-muted-foreground">
							No reply since{" "}
							{new Date(c.quietSince).toLocaleTimeString(undefined, {
								hour: "2-digit",
								minute: "2-digit",
							})}
							. Their Odin may be closed (a reply waits there until it reaches
							yours), or they have not answered yet.
						</p>
					)}
					{open && (
						<ConversationTurns
							c={c}
							className="mt-2 ml-[3.25rem] max-h-96 pr-1"
						/>
					)}
				</div>
			))}
			{declined.length > 0 && (
				<details>
					<summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">
						{declined.length} declined teammate{" "}
						{declined.length === 1 ? "match" : "matches"}
					</summary>
					<div className="mt-1 space-y-1">{declined.map(row)}</div>
				</details>
			)}
		</div>
	);
}

type Conversation = ElectronRouterOutputs["agentTalk"]["conversations"][number];

/** A turn's one-line summary: what the agent said, then what it asks. */
export function TurnSummaryLine({ said, asks }: TurnSummary) {
	return (
		<p>
			{said}
			{asks && (
				<>
					{" "}
					<span className={cn("font-semibold", AGENT_TALK.text)}>Asks:</span>{" "}
					{asks}
				</>
			)}
		</p>
	);
}

/**
 * What a turn says: a long one from an agent as its summary (its first line
 * until Claude wrote one), with the whole message a click away.
 */
function TurnText({
	text,
	summary,
	whole,
}: {
	text: string;
	summary?: TurnSummary | null;
	/** Shown in full, with nothing to fold. */
	whole: boolean;
}) {
	const [open, setOpen] = useState(false);
	const full = (
		<MarkdownRenderer
			content={text}
			style="default"
			allowHtml={false}
			className={cn(
				COMPACT_MARKDOWN,
				"text-[13px] leading-relaxed text-foreground [&_p]:whitespace-pre-wrap",
			)}
		/>
	);
	if (whole) return full;
	return (
		<div className="text-[13px] leading-relaxed text-foreground">
			{summary ? (
				<TurnSummaryLine {...summary} />
			) : (
				!open && (
					<p className="truncate">
						{text.trim().split("\n")[0]?.replace(/[*#`]/g, "")}
					</p>
				)
			)}
			{open && (
				<div className={cn(summary && "mt-2 border-t border-border pt-2")}>
					{full}
				</div>
			)}
			<button
				type="button"
				aria-expanded={open}
				onClick={() => setOpen(!open)}
				className="mt-1 block text-[12px] text-link hover:underline"
			>
				{open ? "Hide full message" : "Show full message"}
			</button>
		</div>
	);
}

/** No turn is coming: shown grey. */
const isQuiet = (c: Conversation) => c.settled || c.paused;

/**
 * A conversation's turns as chat bubbles: mine on the right, theirs on the
 * left naming the session of theirs that wrote it. A note Odin wrote itself
 * reads as that person's agent; words a person wrote themselves carry only their name.
 * An agent's long turn shows as one line, with the whole message a click away;
 * a question waiting for my Let it in shows whole.
 * In a conversation I started, a turn from one of their sessions offers
 * Connect: from then on only that session answers. The drawer and the Agent to agent page both show this.
 */
export function ConversationTurns({
	c,
	className,
}: {
	c: Pick<Conversation, "id" | "name" | "messages" | "connected" | "myself"> & {
		question?: string;
	};
	className?: string;
}) {
	const utils = electronTrpc.useUtils();
	const connect = electronTrpc.agentTalk.connectSession.useMutation({
		onSuccess: () => {
			void utils.agentTalk.invalidate();
			toast.success("Connected: only that session answers from now on");
		},
		onError: (error) => toast.error(error.message),
	});
	return (
		<div
			className={cn(
				"cursor-text select-text space-y-2 overflow-y-auto",
				className,
			)}
		>
			{c.messages.map((m) => {
				const { body, end } = splitEnd(m.text);
				// One I started: they started theirs from the one session that is in it.
				const theirSession = c.messages[0]?.mine && !m.mine && m.session;
				return (
					<div
						key={`${m.at}-${m.mine}`}
						className={cn(
							"max-w-[85%] break-words rounded-2xl border px-3 py-2 shadow-sm",
							m.mine
								? "ml-auto rounded-br-md border-primary/40 bg-primary/15"
								: cn("mr-auto rounded-bl-md", AGENT_TALK.surface),
						)}
					>
						<div
							className={cn(
								"mb-1 flex items-center gap-1.5 text-xs font-medium",
								m.mine ? "text-primary" : AGENT_TALK.text,
							)}
						>
							{!m.user && !(m.mine && c.myself) && (
								<LuBot className="size-3.5 shrink-0" />
							)}
							{!m.mine && <TeammateFaces name={m.from ?? c.name} />}
							{!m.mine
								? `${m.from ?? c.name}${m.user ? "" : "'s agent"}`
								: c.myself || m.user
									? "You"
									: "My agent"}
							{m.session && (
								<span
									className="truncate font-normal text-muted-foreground"
									title="The session that wrote this turn"
								>
									· {m.session.title}
								</span>
							)}
							{m.pending && (
								<span className="font-normal text-muted-foreground">
									· waiting for their Odin
								</span>
							)}
							<time
								dateTime={new Date(m.at).toISOString()}
								title={new Date(m.at).toLocaleString()}
								className="ml-auto shrink-0 pl-2 font-normal text-muted-foreground"
							>
								{new Date(m.at).toLocaleString(undefined, {
									month: "short",
									day: "numeric",
									hour: "2-digit",
									minute: "2-digit",
								})}
							</time>
						</div>
						<TurnText
							text={body}
							summary={m.summary}
							whole={
								!!m.user ||
								!!m.odin ||
								c.question === "waiting" ||
								!isLongTurn(m.text)
							}
						/>
						{end && (
							<span className="mt-1.5 inline-block rounded-full bg-secondary px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
								{end}
							</span>
						)}
						{theirSession &&
							(c.connected?.id === theirSession.id ? (
								<span className="mt-1.5 block text-[11px] font-semibold text-sky-400">
									Connected with this session
								</span>
							) : (
								!c.connected && (
									<button
										type="button"
										disabled={connect.isPending}
										onClick={() =>
											connect.mutate({ id: c.id, session: theirSession.id })
										}
										title="From now on only this session of theirs answers this conversation"
										className={cn(
											BUTTON,
											"mt-1.5 block bg-sky-500/20 text-sky-300",
										)}
									>
										Connect with this session
									</button>
								)
							))}
					</div>
				);
			})}
		</div>
	);
}

type Match = ElectronRouterOutputs["agentTalk"]["matches"][number];

/** The question of a match, as Huginn's bubble and the bar ask it. */
export const matchQuestion = (m: Match, session = "this session") =>
	m.topic
		? `A teammate's session is about "${m.topic}", a topic you follow.`
		: m.follows
			? `Someone on your team follows "${m.follows}", and ${session} looks related to it.`
			: null;

/** What a yes to a teammate match does and shares, wherever Connect is asked. */
export function ConnectMeans({ topic }: { topic?: string }) {
	return (
		<ul className="list-disc space-y-1 pl-4">
			{topic ? (
				<li>
					If you both connect, Odin asks their agent what the task changes and
					how far it is. The answer comes to the Agent to agent page, where you
					can write back.
				</li>
			) : (
				<>
					<li>
						If you both connect, your agents message each other to compare
						notes.
					</li>
					<li>
						Your chat isn't sent, only what your agent writes. You can read it
						all and pause.
					</li>
				</>
			)}
			<li>
				No names until you both say yes: each side sees only the other's topic
				and latest line.
			</li>
		</ul>
	);
}

const BUTTON =
	"shrink-0 rounded-md px-2 py-0.5 text-xs font-semibold hover:opacity-80";

/**
 * One teammate match, in the bar and on the Agent to agent page: the question (Connect or No), mine said yes
 * and waiting for theirs, or mine said no, kept so Connect still works. No
 * opens a box for an optional reason; only a written reason is sent to them.
 */
export function MatchRow({
	m,
	busy,
	answer,
	ignore,
}: {
	m: Match;
	busy: boolean;
	answer: (yes: boolean, reason?: string) => void;
	ignore: () => void;
}) {
	const [asking, setAsking] = useState(false);
	const [reason, setReason] = useState("");
	const theirNo = m.theirNo && (
		<span className="block text-xs text-muted-foreground">
			They said no for now: “{m.theirNo}”
		</span>
	);
	// In every state, so two matches on one topic can be told apart after a yes too.
	const theirWork = (
		<>
			{m.about && !m.follows && (
				<span className="block truncate text-xs text-muted-foreground">
					Their session: {m.about.replace(/\s+/g, " ")}
				</span>
			)}
			{m.follows && (m.waiting || m.declined) && (
				<span className="block truncate text-xs text-muted-foreground">
					They follow: {m.follows}
				</span>
			)}
		</>
	);
	const connect = (label: string) => (
		<button
			type="button"
			disabled={busy}
			onClick={() => answer(true)}
			className={cn(BUTTON, "bg-primary text-primary-foreground")}
		>
			{label}
		</button>
	);
	const reasonBox = asking && (
		<form
			className="mt-1.5 flex items-center gap-2"
			onSubmit={(e) => {
				e.preventDefault();
				answer(false, reason.trim() || undefined);
				setAsking(false);
			}}
		>
			<input
				// biome-ignore lint/a11y/noAutofocus: the box opens on a click that asks for it
				autoFocus
				value={reason}
				maxLength={300}
				onChange={(e) => setReason(e.target.value)}
				onKeyDown={(e) => e.key === "Escape" && setAsking(false)}
				placeholder="Why not? Optional, they see it (not who you are)"
				className="min-w-0 flex-1 rounded-md border border-sky-500/30 bg-background px-2 py-1 text-xs text-foreground outline-none focus:border-sky-500/60"
			/>
			<button
				type="submit"
				disabled={busy}
				className={cn(BUTTON, "bg-secondary text-foreground")}
			>
				{reason.trim() ? "Send no" : "No"}
			</button>
			<button
				type="button"
				onClick={() => setAsking(false)}
				className="shrink-0 text-xs text-muted-foreground hover:text-foreground"
			>
				Cancel
			</button>
		</form>
	);
	if (m.waiting)
		return (
			<div className="flex items-center gap-2">
				<LuLoaderCircle
					className={cn("size-3.5 shrink-0 animate-spin", AGENT_TALK.text)}
				/>
				<span className="mr-auto min-w-0 cursor-text select-text text-foreground">
					<span className={cn("font-semibold", AGENT_TALK.text)}>
						Waiting to connect to someone's agent.
					</span>{" "}
					<span className="text-muted-foreground">
						Your agents talk once they say yes too.
					</span>
					{theirWork}
					{theirNo}
				</span>
				<button
					type="button"
					disabled={busy}
					onClick={() => answer(false)}
					title="Take back your yes. They aren't told."
					className={cn(BUTTON, "bg-secondary text-foreground")}
				>
					Cancel
				</button>
			</div>
		);
	if (m.declined)
		return (
			<div>
				<div className="flex items-center gap-2">
					<span className="mr-auto min-w-0 cursor-text select-text text-muted-foreground">
						{m.ignored
							? "Ignored: it is like something you said to ignore."
							: "You said no to connecting with this teammate's agent."}
						{theirWork}
						{m.reason ? (
							<span className="block text-xs">Sent to them: “{m.reason}”</span>
						) : (
							<span className="block text-xs">They weren't told.</span>
						)}
						{theirNo}
					</span>
					{!m.reason && !asking && (
						<button
							type="button"
							onClick={() => setAsking(true)}
							className="shrink-0 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
						>
							Tell them why
						</button>
					)}
					{connect("Connect after all")}
				</div>
				{reasonBox}
			</div>
		);
	return (
		<div>
			<div className="flex items-center gap-2">
				<span className="mr-auto min-w-0 cursor-text select-text text-foreground">
					<span className={cn("font-semibold", AGENT_TALK.text)}>
						🤝{" "}
						{matchQuestion(m) ??
							"Someone on your team may be working on the same thing."}
					</span>{" "}
					{m.topic ? "Connect with their agent?" : "Connect your agents?"}
					{theirWork}
					{m.progress && (
						<span className="block truncate text-xs text-muted-foreground">
							So far: {m.progress}
						</span>
					)}
					{theirNo}
				</span>
				<button
					type="button"
					disabled={busy}
					onClick={ignore}
					title="Say No, and don't ask about similar work again"
					className="shrink-0 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
				>
					Ignore things like this
				</button>
				{connect("Connect")}
				{!asking && (
					<button
						type="button"
						disabled={busy}
						onClick={() => setAsking(true)}
						className={cn(BUTTON, "bg-secondary text-foreground")}
					>
						No
					</button>
				)}
			</div>
			<details className="text-muted-foreground">
				<summary className="w-fit cursor-pointer hover:text-foreground">
					What happens if I connect?
				</summary>
				<div className="mt-1 cursor-text select-text">
					<ConnectMeans topic={m.topic} />
				</div>
			</details>
			{reasonBox}
		</div>
	);
}

/**
 * The teammates a session may start a conversation with, and the call that
 * asks it to. No teammates while Agent to agent is off.
 */
export function useTalkWithTeammate() {
	const { data } = electronTrpc.agentTalk.settings.useQuery();
	const connect = electronTrpc.agentTalk.connect.useMutation({
		onSuccess: (name) =>
			toast.success(`Asked the session to talk with ${name}'s agent`),
		onError: (error) => toast.error(error.message),
	});
	// Asked for by the user, so a session on this computer may take part too.
	const teammates = data?.on ? data.teammates : [];
	return { teammates, connect };
}

/**
 * The drawer footer's "Talk with a teammate" button: the same as the session
 * menu's item, one click away while the session is open.
 */
export function TalkWithTeammateButton({
	paneId,
	className,
}: {
	paneId: string;
	className: string;
}) {
	const [open, setOpen] = useState(false);
	const { teammates, connect } = useTalkWithTeammate();
	if (!teammates.length) return null;
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<button
					type="button"
					title="Start a conversation between this session and a teammate's session now, without waiting for Odin to find you work on the same thing"
					className={className}
				>
					<LuBot className="inline size-3 align-[-2px]" aria-hidden /> Talk with
					a teammate
				</button>
			</PopoverTrigger>
			<PopoverContent align="start" className="z-[70] w-48 p-1">
				{teammates.map((t) => (
					<button
						key={t.key}
						type="button"
						disabled={connect.isPending}
						onClick={() => {
							connect.mutate({ paneId, key: t.key });
							setOpen(false);
						}}
						className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] text-muted-foreground transition-colors hover:bg-accent hover:text-primary"
					>
						<Face name={t.name} photo={t.photo} />
						{t.name}
					</button>
				))}
			</PopoverContent>
		</Popover>
	);
}

/**
 * The session menu's "Talk with a teammate's agent": pick a teammate and the
 * session starts a conversation with their agent now, instead of waiting for
 * Odin to find a match. Shows only while Agent to agent is on and there is a
 * teammate to pick: on this computer too, since the user asks for it.
 */
export function TalkWithTeammate({
	paneId,
	onDone,
}: {
	paneId: string;
	onDone: () => void;
}) {
	const [open, setOpen] = useState(false);
	const { teammates, connect } = useTalkWithTeammate();
	if (!teammates.length) return null;
	return (
		<div>
			<button
				type="button"
				aria-expanded={open}
				title="Start a conversation between this session and a teammate's session now, without waiting for Odin to find you work on the same thing"
				onClick={() => setOpen((o) => !o)}
				className="flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] text-muted-foreground transition-colors hover:text-primary"
			>
				<LuBot className="size-3" aria-hidden />
				Talk with a teammate's agent
			</button>
			{open &&
				teammates.map((t) => (
					<button
						key={t.key}
						type="button"
						disabled={connect.isPending}
						onClick={() => {
							connect.mutate({ paneId, key: t.key });
							onDone();
						}}
						className="flex w-full items-center gap-2 rounded-md py-1 pr-1.5 pl-6 text-left text-[12px] text-muted-foreground transition-colors hover:text-primary"
					>
						<Face name={t.name} photo={t.photo} />
						{t.name}
					</button>
				))}
		</div>
	);
}
