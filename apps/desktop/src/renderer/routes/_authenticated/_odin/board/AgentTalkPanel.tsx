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
import { COMPACT_MARKDOWN } from "../components/TranscriptView";
import { splitEnd } from "./action-items";

/**
 * Agent to agent's look, the same wherever it shows (the drawer's bar, a
 * teammate's turn in the chat, the board pill): sky, with the bot icon.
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
 * and one I said yes to that waits for the teammate's yes. Nothing shows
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
	const answer = electronTrpc.agentTalk.answerMatch.useMutation({
		onSettled: () => void utils.agentTalk.matches.invalidate(),
	});
	if (!experiment || (!data?.length && !matches?.length)) return null;
	return (
		<div
			className={cn("space-y-1.5 border-b px-4 py-1.5 text-sm", AGENT_TALK.bar)}
		>
			{matches?.map((m) => (
				<MatchRow
					key={m.id}
					m={m}
					busy={answer.isPending}
					answer={(yes, reason) => answer.mutate({ id: m.id, yes, reason })}
				/>
			))}
			{data?.map((c) => (
				<div key={c.id}>
					<div className="flex items-center gap-2">
						<button
							type="button"
							aria-expanded={open}
							onClick={() => setOpen((o) => !o)}
							className="group mr-auto flex min-w-0 flex-1 items-center gap-2.5 text-left"
						>
							<LuChevronRight
								className={cn(
									"size-3.5 shrink-0 text-muted-foreground transition-transform",
									open && "rotate-90",
								)}
							/>
							<span
								className={cn(
									"flex size-6 shrink-0 items-center justify-center rounded-full ring-1 ring-sky-500/30",
									AGENT_TALK.badge,
								)}
							>
								<LuBot className="size-3.5" />
							</span>
							<span
								className={cn(
									"truncate font-semibold leading-none group-hover:opacity-80",
									AGENT_TALK.text,
								)}
							>
								{c.group ? `Agents of ${c.name}` : `${c.name}'s agent`}
							</span>
							<span className="shrink-0 rounded-full bg-sky-500/15 px-2 py-0.5 text-[11px] font-medium leading-4 text-muted-foreground">
								{c.messages.length} {c.messages.length === 1 ? "turn" : "turns"}
								{c.paused && " · replies paused, still connected"}
							</span>
						</button>
						<button
							type="button"
							onClick={() => pause.mutate({ id: c.id, paused: !c.paused })}
							title={
								c.paused
									? "Let both agents reply again"
									: "Stop both agents from replying. Nobody leaves the conversation: Resume goes on where it stopped."
							}
							className="flex shrink-0 items-center gap-1.5 rounded-md border border-sky-500/30 px-2 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-sky-500/25 hover:text-foreground"
						>
							{c.paused ? (
								<LuPlay className="size-3" />
							) : (
								<LuPause className="size-3" />
							)}
							{c.paused ? "Resume replies" : "Pause replies"}
						</button>
					</div>
					{open && (
						<div className="mt-2 ml-[3.5rem] max-h-96 cursor-text select-text space-y-2 overflow-y-auto pr-1">
							{c.messages.map((m) => {
								const { body, end } = splitEnd(m.text);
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
											<LuBot className="size-3.5 shrink-0" />
											{m.mine ? "My agent" : `${m.from ?? c.name}'s agent`}
											{m.pending && (
												<span className="font-normal text-muted-foreground">
													· waiting for their Odin
												</span>
											)}
											<time
												dateTime={new Date(m.at).toISOString()}
												title={new Date(m.at).toLocaleString()}
												className="ml-auto pl-2 font-normal text-muted-foreground"
											>
												{new Date(m.at).toLocaleString(undefined, {
													month: "short",
													day: "numeric",
													hour: "2-digit",
													minute: "2-digit",
												})}
											</time>
										</div>
										<MarkdownRenderer
											content={body}
											style="default"
											allowHtml={false}
											className={cn(
												COMPACT_MARKDOWN,
												"text-[13px] leading-relaxed text-foreground [&_p]:whitespace-pre-wrap",
											)}
										/>
										{end && (
											<span className="mt-1.5 inline-block rounded-full bg-secondary px-2 py-0.5 text-[11px] font-semibold text-muted-foreground">
												{end}
											</span>
										)}
									</div>
								);
							})}
						</div>
					)}
				</div>
			))}
		</div>
	);
}

type Match = ElectronRouterOutputs["agentTalk"]["matches"][number];

const BUTTON =
	"shrink-0 rounded-md px-2 py-0.5 text-xs font-semibold hover:opacity-80";

/**
 * One teammate match in the bar: the question (Connect or No), mine said yes
 * and waiting for theirs, or mine said no, kept so Connect still works. No
 * opens a box for an optional reason; only a written reason is sent to them.
 */
function MatchRow({
	m,
	busy,
	answer,
}: {
	m: Match;
	busy: boolean;
	answer: (yes: boolean, reason?: string) => void;
}) {
	const [asking, setAsking] = useState(false);
	const [reason, setReason] = useState("");
	const theirNo = m.theirNo && (
		<span className="block text-xs text-muted-foreground">
			They said no for now: “{m.theirNo}”
		</span>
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
						You said no to connecting with this teammate's agent.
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
						🤝 Someone on your team may be working on the same thing.
					</span>{" "}
					Connect your agents?
					{m.about && (
						<span className="block truncate text-xs text-muted-foreground">
							Their session: {m.about.replace(/\s+/g, " ")}
						</span>
					)}
					{m.progress && (
						<span className="block truncate text-xs text-muted-foreground">
							So far: {m.progress}
						</span>
					)}
					{theirNo}
				</span>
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
			{reasonBox}
		</div>
	);
}

/**
 * The teammates a session may start a conversation with, and the call that
 * asks it to. No teammates while Agent to agent is off or this session may not
 * take part.
 */
function useTalkWithTeammate(remote: boolean) {
	const { data } = electronTrpc.agentTalk.settings.useQuery();
	const connect = electronTrpc.agentTalk.connect.useMutation({
		onSuccess: (name) =>
			toast.success(`Asked the session to talk with ${name}'s agent`),
		onError: (error) => toast.error(error.message),
	});
	const teammates =
		data?.on && (remote || data.localSessions) ? data.teammates : [];
	return { teammates, connect };
}

/**
 * The drawer footer's "Talk with a teammate" button: the same as the session
 * menu's item, one click away while the session is open.
 */
export function TalkWithTeammateButton({
	paneId,
	remote,
	className,
}: {
	paneId: string;
	/** The session runs on a remote host. */
	remote: boolean;
	className: string;
}) {
	const [open, setOpen] = useState(false);
	const { teammates, connect } = useTalkWithTeammate(remote);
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
						className="flex w-full items-center rounded-md px-2 py-1.5 text-left text-[12px] text-muted-foreground transition-colors hover:bg-accent hover:text-primary"
					>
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
 * Odin to find a match. Shows only while Agent to agent is on, this session
 * may take part and there is a teammate to pick.
 */
export function TalkWithTeammate({
	paneId,
	remote,
	onDone,
}: {
	paneId: string;
	/** The session runs on a remote host. */
	remote: boolean;
	onDone: () => void;
}) {
	const [open, setOpen] = useState(false);
	const { teammates, connect } = useTalkWithTeammate(remote);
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
						{t.name}
					</button>
				))}
		</div>
	);
}
