import { toast } from "@odin/ui/sonner";
import { Tooltip, TooltipContent, TooltipTrigger } from "@odin/ui/tooltip";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { LuAudioLines, LuMic } from "react-icons/lu";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { formatRelativeTime } from "renderer/lib/formatRelativeTime";
import { usePersistedDraft } from "renderer/stores/chat-drafts";
import {
	CLAUDE_MODELS,
	CROW_DEFAULT_MODEL,
	useClaudeCommand,
} from "renderer/stores/claude-command";
import {
	type CrowChat as SavedChat,
	useCrowChats,
} from "renderer/stores/crow-chats";
import { useTabsStore } from "renderer/stores/tabs/store";
import type { Pane } from "renderer/stores/tabs/types";
import { useAnswerMatch, useAnswerQuestion } from "../agent-talk/use-answers";
import { ConnectMeans, matchQuestion } from "../board/AgentTalkPanel";
import { ChatView, interruptClaude } from "../board/ChatView";
import { targetOwnsEsc } from "../board/drawer-esc";
import { useOnScreenTitle } from "../hooks/on-screen";
import { type TalkStage, useCrowTalk } from "../hooks/useCrowTalk";
import { endSession } from "../hooks/useDone";
import { CrowIcon } from "./CrowIcon";
import { cheerFor, weekStart } from "./cheer";
import { huginnToast } from "./huginn-toast";
import { type PromptImage, readFile } from "./OdinPromptDialog";
import { TeammateFaces } from "./TeammateFaces";

/** Set once the raven's panel has been opened; until then its tooltip says how to use it. */
const SEEN_KEY = "odin-huginn-seen";
const wasSeen = () => {
	try {
		return localStorage.getItem(SEEN_KEY) === "1";
	} catch {
		return true;
	}
};

/** The week Huginn last cheered, so he says it once a week at most. */
const CHEERED_KEY = "odin-huginn-cheered";
const cheeredWeek = () => {
	try {
		return Number(localStorage.getItem(CHEERED_KEY)) || 0;
	} catch {
		return 0;
	}
};

/**
 * Once a week, a pat on the back when last week's Insights beat the week
 * before: more merged PRs, or more agents running at once. Silent otherwise.
 */
function useCheer() {
	const week = weekStart(Date.now());
	// Asked a while after launch, and not at all once this week is done.
	const [due, setDue] = useState(false);
	useEffect(() => {
		if (cheeredWeek() === week) return;
		const timer = setTimeout(() => setDue(true), 60_000);
		return () => clearTimeout(timer);
	}, [week]);
	const { data } = electronTrpc.insights.workload.useQuery(undefined, {
		enabled: due,
		staleTime: Number.POSITIVE_INFINITY,
		refetchOnWindowFocus: false,
	});
	useEffect(() => {
		if (!data || cheeredWeek() === week) return;
		try {
			localStorage.setItem(CHEERED_KEY, String(week));
		} catch {}
		setDue(false);
		const message = cheerFor(data.weeks, Date.now());
		if (message) toast(message, { ...huginnToast(), duration: 15_000 });
	}, [data, week]);
}

/**
 * For a toast an effect shows: sonner stops listening while the effects of a
 * change to its own list run, and drops what is sent then.
 */
const toastSoon = (...args: Parameters<typeof toast>) =>
	queueMicrotask(() => toast(...args));

/**
 * A teammate may be working on the same thing as one of your sessions: Huginn
 * asks in one bubble at a time that stays, whichever session is open, until
 * you say Connect, No or Ignore things like this (the session's bar asks too). Back after a restart.
 */
function useTeammateMatches() {
	const on = electronTrpc.agentTalk.settings.useQuery().data?.on === true;
	const { data } = electronTrpc.agentTalk.matches.useQuery(undefined, {
		enabled: on,
		refetchInterval: 15_000,
	});
	const { answer, ignore, ignoring } = useAnswerMatch();
	const panes = useTabsStore((s) => s.panes);
	// One bubble at a time: the next match shows once this one is answered.
	const shownKey = useRef<string | null>(null);
	// Each match its own toast: a new one under the id of one still closing closes with it.
	const shownToast = useRef<string | null>(null);
	// Answered here: kept out until the list catches up, as the answer can take seconds.
	const answered = useRef(new Set<string>());
	useEffect(() => {
		// The next one may be like the one just ignored: wait until those are gone.
		if (ignoring) return;
		const m = data?.find(
			(match) =>
				!match.waiting && !match.declined && !answered.current.has(match.id),
		);
		const toastId = m && `teammate-match-${m.id}`;
		if (shownToast.current && shownToast.current !== toastId)
			toast.dismiss(shownToast.current);
		shownToast.current = toastId ?? null;
		if (!m) {
			shownKey.current = null;
			return;
		}
		const pane = panes[m.paneId];
		const title =
			pane?.userTitle ?? pane?.odinTaskTitle ?? pane?.name ?? "A session";
		const more =
			(data?.filter((match) => !answered.current.has(match.id)).length ?? 1) -
			1;
		const key = `${m.id}|${title}|${more}|${m.about}|${m.progress}`;
		if (shownKey.current === key) return;
		shownKey.current = key;
		const reply = (yes: boolean) => {
			shownKey.current = null;
			answered.current.add(m.id);
			answer(m.id, yes);
			if (yes) {
				toast("Connecting your agent with theirs", {
					id: "teammate-connected",
					...huginnToast(),
					icon: <ConnectedCheck />,
					duration: 3_000,
				});
			}
		};
		// A follower has no session: their topic is in the question already.
		const theirs = m.follows ? undefined : m.about?.split("\n")[0];
		const onTopic = matchQuestion(m, `"${title}"`);
		toastSoon(
			onTopic ? (
				`${onTopic} ${m.topic ? "Connect with their agent?" : "Connect your agents?"}`
			) : (
				<>
					<span className="text-violet-300">Someone on your team</span> may be
					working on the same thing as "{title}". Connect your agents?
				</>
			),
			{
				id: toastId,
				// Bold question, a rule under it, the buttons on their own row at the bottom.
				...huginnToast({
					toast: "flex-wrap! items-start! gap-y-3!",
					content: "grow basis-[calc(100%-2rem)]",
					title: "font-bold!",
					description: "mt-1 border-t border-violet-400/30 pt-2",
					actionButton: "ml-2!",
				}),
				description: (
					<div className="space-y-2">
						{(theirs || m.progress) && (
							<p>
								{theirs && `Their session: ${theirs}. `}
								{m.progress && `So far: ${m.progress}`}
							</p>
						)}
						<ConnectMeans topic={m.topic} />
						<p>
							Say No or ignore it and they’re never told.
							{more > 0 &&
								` ${more} more ${more === 1 ? "match" : "matches"} waiting.`}
						</p>
					</div>
				),
				duration: Number.POSITIVE_INFINITY,
				dismissible: false,
				action: { label: "Connect", onClick: () => reply(true) },
				// Our own button: sonner drops a cancel's click when dismissible is false.
				cancel: (
					<>
						<button
							type="button"
							data-button
							data-cancel
							className="mr-auto! ml-6! bg-transparent! px-0! text-muted-foreground! hover:text-foreground!"
							title="Say No, and don't ask about similar work again"
							onClick={() => {
								shownKey.current = null;
								answered.current.add(m.id);
								ignore(m.id);
								toast.dismiss(toastId);
							}}
						>
							Ignore things like this
						</button>
						<button
							type="button"
							data-button
							data-cancel
							className="ml-auto!"
							onClick={() => {
								reply(false);
								toast.dismiss(toastId);
							}}
						>
							No
						</button>
					</>
				),
			},
		);
	}, [data, panes, answer, ignore, ignoring]);
}

/**
 * A teammate's agent asks you something: Huginn asks whether to let it in,
 * one bubble at a time, staying until you answer (the Agent to agent page
 * lists them too). Let it in and Odin asks your sessions that may know.
 */
function useTeammateQuestions() {
	const on = electronTrpc.agentTalk.settings.useQuery().data?.on === true;
	const { data } = electronTrpc.agentTalk.questions.useQuery(undefined, {
		enabled: on,
		refetchInterval: 15_000,
	});
	const { answer } = useAnswerQuestion();
	const shownKey = useRef<string | null>(null);
	const answered = useRef(new Set<string>());
	useEffect(() => {
		const left = data?.filter((q) => !answered.current.has(q.id)) ?? [];
		const q = left[0];
		if (!q) {
			if (shownKey.current) toast.dismiss("teammate-question");
			shownKey.current = null;
			return;
		}
		const more = left.length - 1;
		const key = `${q.id}|${more}`;
		if (shownKey.current === key) return;
		shownKey.current = key;
		const reply = (allow: boolean) => {
			shownKey.current = null;
			answered.current.add(q.id);
			answer(q.id, allow);
			toast.dismiss("teammate-question");
		};
		toastSoon(
			<>
				<TeammateFaces name={q.name} />{" "}
				<span className="text-violet-300">{q.name}'s agent</span> asks your
				sessions something. Let it in?
			</>,
			{
				id: "teammate-question",
				...huginnToast({
					toast: "flex-wrap! items-start! gap-y-3!",
					content: "grow basis-[calc(100%-2rem)]",
					title: "font-bold!",
					description:
						"mt-1 border-t border-violet-400/30 pt-2 line-clamp-6 whitespace-pre-wrap",
					actionButton: "ml-2!",
				}),
				description: `${q.text.slice(0, 600)}\n\nLet it in and Odin asks your open sessions that may know. No pauses it, and they're told.${more > 0 ? ` ${more} more waiting.` : ""}`,
				duration: Number.POSITIVE_INFINITY,
				dismissible: false,
				action: { label: "Let it in", onClick: () => reply(true) },
				cancel: (
					<button
						type="button"
						data-button
						data-cancel
						className="ml-auto!"
						onClick={() => reply(false)}
					>
						No
					</button>
				),
			},
		);
	}, [data, answer]);
}

/** Connect's answer: a sky check that pops in and draws itself (check-draw in globals.css). */
function ConnectedCheck() {
	return (
		<svg
			viewBox="0 0 24 24"
			aria-hidden="true"
			className="size-5 animate-in zoom-in-50 duration-300 text-sky-400"
		>
			<circle cx="12" cy="12" r="10" fill="currentColor" opacity="0.2" />
			<path
				d="M7 12.5l3.5 3.5L17 9"
				fill="none"
				stroke="currentColor"
				strokeWidth="2.5"
				strokeLinecap="round"
				strokeLinejoin="round"
				strokeDasharray="26"
				strokeDashoffset="26"
				style={{ animation: "check-draw 400ms 150ms ease-out forwards" }}
			/>
		</svg>
	);
}

type AskCrow = (
	text: string,
	files: PromptImage[],
	spoken?: boolean,
) => Promise<boolean>;

/** A rail icon's size, so it sits in the rail like one. */
const SIZE = 36;

const PANEL_W = 300;
/** Wider and taller once there's a conversation to read. */
const CHAT_W = 440;
const CHAT_H = 560;

/** Asks that show what the crow can do in Odin - a click sends one. */
const SUGGESTIONS = [
	"Turn on the Night Agent tonight, 23:00 to 07:00",
	"Start my 3 highest-priority backlog tasks",
	"Which sessions are waiting on me, and why?",
	"What did my sessions ship this week?",
];

/** The first ask on offer with a session or a task on screen. */
const SCREEN_ASK = "Where does this stand, and what's left?";

/** What he answers about first: the session or task on screen, if any. */
function LookingAt({ title }: { title: string }) {
	return (
		<div
			title={`Huginn answers from "${title}" first, then searches your other sessions`}
			className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground"
		>
			Looking at <span className="text-foreground/85">{title}</span>
		</div>
	);
}

const TALK_LABEL: Record<Exclude<TalkStage, "off">, string> = {
	starting: "Getting ready...",
	listening: "Listening...",
	thinking: "Thinking...",
	speaking: "Speaking",
};

/** A spoken conversation, while it runs: whose turn it is, your words, and how to end it. */
function TalkBar({ talk }: { talk: ReturnType<typeof useCrowTalk> }) {
	if (talk.stage === "off") return null;
	const listening = talk.stage === "listening";
	return (
		<div className="flex shrink-0 items-center gap-2 rounded-lg bg-violet-500/15 px-2.5 py-1.5 text-[13px]">
			<LuMic
				aria-hidden="true"
				className={`size-4 shrink-0 ${listening ? "animate-pulse text-violet-300 motion-reduce:animate-none" : "text-muted-foreground"}`}
			/>
			<output className="min-w-0 flex-1 break-words">
				{(listening && talk.heard) || TALK_LABEL[talk.stage]}
			</output>
			{talk.stage === "speaking" && (
				<button
					type="button"
					title="Stop the answer and talk (or just start talking)"
					onClick={() => void talk.interrupt()}
					className="shrink-0 rounded-md px-2 py-0.5 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground"
				>
					Interrupt
				</button>
			)}
			<button
				type="button"
				title="End the voice conversation (closing this panel does too)"
				onClick={talk.end}
				className="shrink-0 rounded-md bg-foreground/10 px-2 py-0.5 text-[12px] hover:bg-foreground/20"
			>
				End
			</button>
		</div>
	);
}

function TalkButton({ talk }: { talk: ReturnType<typeof useCrowTalk> }) {
	if (talk.stage !== "off") return null;
	return (
		<button
			type="button"
			aria-label="Talk with the raven"
			title="Talk out loud: he listens, answers when you pause, then listens again"
			onClick={() => void talk.start()}
			className="flex h-6 shrink-0 items-center gap-1 rounded-md px-2 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground"
		>
			<LuAudioLines className="size-3.5" aria-hidden="true" />
			Talk
		</button>
	);
}

/** "dan" from the OS account - Odin has no profile name of its own. */
const firstName = () => {
	const user = window.App?.username ?? "";
	return user && user[0].toUpperCase() + user.slice(1);
};

/** The raven's models: New Task's, less "Default model" - his own default is Opus. */
const CROW_MODELS = CLAUDE_MODELS.filter((option) => option.value);

/**
 * Which Claude a new raven chat starts on. Opus by default; Haiku is quicker
 * and cheaper for a simple question. Only on the greeting: an open chat
 * changes its model with the chat's own picker.
 */
function CrowModelPicker() {
	const model = useClaudeCommand((s) => s.crowModel);
	const setModel = useClaudeCommand((s) => s.setCrowModel);
	const known = CROW_MODELS.some((option) => option.value === model);
	return (
		<select
			aria-label="Model"
			title="The model a new chat with the raven starts on. Opus by default; Haiku is quicker and cheaper for a simple question. Kept for later chats."
			value={known ? model : CROW_DEFAULT_MODEL}
			onChange={(event) => setModel(event.target.value)}
			className="h-6 shrink-0 cursor-pointer rounded-md bg-foreground/10 pl-1.5 pr-1 text-[12px] text-muted-foreground outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring [color-scheme:inherit] hover:text-foreground"
		>
			{CROW_MODELS.map((option) => (
				<option key={option.value} value={option.value}>
					{option.label}
				</option>
			))}
		</select>
	);
}

/**
 * The crow's panel: opens beside the button, Assistant-style - a greeting,
 * a couple of asks to click, and one box. Paste an image to attach it.
 */
function CrowPanel({
	anchor,
	conversation,
	onAsk,
	listenIn,
	onResume,
	onClose,
	onShowOnBoard,
}: {
	anchor: { x: number; y: number };
	/** The open conversation - shown right here, with its reply box. */
	conversation?: Pane;
	onAsk: AskCrow;
	listenIn: () => Promise<string | null>;
	onResume: (chat: SavedChat) => Promise<boolean>;
	onClose: () => void;
	/** `stay`: the panel stays open over the session it opens. */
	onShowOnBoard: (paneId: string, stay?: boolean) => void;
}) {
	// Kept until it is sent, like a session's reply box.
	const [text, setText, markSent] = usePersistedDraft("huginn");
	const [files, setFiles] = useState<PromptImage[]>([]);
	const [sending, setSending] = useState(false);
	const panel = useRef<HTMLDivElement>(null);
	const chats = useCrowChats((s) => s.chats);
	const dropChat = useCrowChats((s) => s.drop);
	const seen = useOnScreenTitle();
	const talk = useCrowTalk({
		listenIn,
		onAsk: (words) => onAsk(words, [], true),
	});
	const talking = talk.stage !== "off";

	// Click anywhere else, or Escape, closes it. Not a click while you talk:
	// you open sessions as you ask about them.
	useEffect(() => {
		const onDown = (e: PointerEvent) => {
			if (talking) return;
			const target = e.target as HTMLElement;
			if (!panel.current?.contains(target) && !target.closest("[data-crow]"))
				onClose();
		};
		// Captured, so a focused terminal can't swallow it first, and stopped,
		// so the session drawer under the panel stays open.
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			// The reply box's @ or / list closes alone, the panel stays.
			if (targetOwnsEsc(e.target)) return;
			e.stopPropagation();
			onClose();
		};
		document.addEventListener("pointerdown", onDown);
		document.addEventListener("keydown", onKey, { capture: true });
		return () => {
			document.removeEventListener("pointerdown", onDown);
			document.removeEventListener("keydown", onKey, { capture: true });
		};
	}, [onClose, talking]);

	const send = async (ask: string) => {
		if (sending || (!ask.trim() && files.length === 0)) return;
		setSending(true);
		if (await onAsk(ask, files)) {
			markSent();
			setText("");
			setFiles([]);
		}
		setSending(false);
	};

	// Beside the button, on whichever side has room. Low on the screen it
	// grows up from the button's bottom; high up, down from its top.
	const width = conversation ? CHAT_W : PANEL_W;
	const right = anchor.x + SIZE / 2 < window.innerWidth / 2;
	const left = right ? anchor.x + SIZE + 10 : anchor.x - width - 10;
	const down = anchor.y + SIZE / 2 < window.innerHeight / 2;
	const vertical = down
		? { top: Math.max(anchor.y, 8) }
		: { bottom: Math.max(window.innerHeight - anchor.y - SIZE, 8) };
	const room = window.innerHeight - (vertical.top ?? vertical.bottom ?? 0) - 8;
	const name = firstName();
	const icon = (
		<span className="relative flex size-6 shrink-0 items-center justify-center">
			<span className="absolute inset-0 rounded-full bg-violet-500/60 blur-md" />
			<CrowIcon className="relative size-5" />
		</span>
	);

	if (conversation)
		return (
			<div
				ref={panel}
				data-crow-panel
				style={{
					left: Math.max(left, 8),
					...vertical,
					width,
					height: Math.min(CHAT_H, room),
				}}
				className="fixed z-[60] flex flex-col overflow-hidden rounded-2xl border border-violet-400/50 bg-tertiary text-popover-foreground shadow-2xl shadow-black/30"
			>
				{/* A row of its own: floated over the chat, scrolled text ran under them. */}
				<div className="flex shrink-0 items-center gap-2 px-2.5 pt-2.5">
					{icon}
					{seen && <LookingAt title={seen} />}
					<button
						type="button"
						title="Start a fresh conversation - this one stays under Earlier chats"
						onClick={() => endSession(conversation.id)}
						className="ml-auto shrink-0 rounded-md px-2 py-0.5 text-[12px] text-muted-foreground hover:bg-accent hover:text-foreground"
					>
						New chat
					</button>
				</div>
				<CrowChat
					pane={conversation}
					onAsk={onAsk}
					onShowOnBoard={(paneId) => onShowOnBoard(paneId, talking)}
					talkButton={<TalkButton talk={talk} />}
					talkBar={
						talking && (
							<div className="shrink-0 px-4 pb-2">
								<TalkBar talk={talk} />
							</div>
						)
					}
				/>
			</div>
		);

	return (
		<div
			ref={panel}
			data-crow-panel
			style={{ left: Math.max(left, 8), ...vertical, width, maxHeight: room }}
			className="fixed z-[60] flex flex-col gap-3.5 rounded-xl border border-violet-400/50 bg-tertiary p-4 text-popover-foreground shadow-2xl shadow-black/30"
		>
			<div className="flex items-start gap-2.5 text-[14px] leading-snug">
				{icon}
				<div className="min-w-0 flex-1">
					<div className="font-semibold">Hi{name && ` ${name}`},</div>
					<div className="text-foreground/85">How can I help you today?</div>
				</div>
				<CrowModelPicker />
			</div>
			<div className="flex flex-col gap-2">
				{(seen ? [SCREEN_ASK, ...SUGGESTIONS] : SUGGESTIONS).map((ask) => (
					<button
						key={ask}
						type="button"
						disabled={sending}
						onClick={() => void send(ask)}
						className="flex items-start gap-2 text-left text-[13px] text-link hover:underline"
					>
						<span aria-hidden="true">↳</span>
						{ask}
					</button>
				))}
			</div>
			{chats.length > 0 && (
				<div className="flex min-h-0 flex-col gap-1">
					<div className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
						Earlier chats
					</div>
					<div className="-mx-1.5 flex max-h-40 flex-col overflow-y-auto">
						{chats.map((chat) => (
							<div
								key={chat.sessionId}
								className="group flex items-center rounded-md hover:bg-accent"
							>
								<button
									type="button"
									disabled={sending}
									title="Pick up this conversation where it left off"
									onClick={async () => {
										setSending(true);
										try {
											await onResume(chat);
										} catch (error) {
											toast.error(String(error));
										} finally {
											setSending(false);
										}
									}}
									className="flex min-w-0 flex-1 items-baseline gap-2 px-1.5 py-1 text-left text-[13px] disabled:opacity-50"
								>
									<span className="min-w-0 flex-1 truncate text-foreground/85">
										{chat.title}
									</span>
									<span className="shrink-0 text-[11px] text-muted-foreground">
										{formatRelativeTime(chat.at)}
									</span>
								</button>
								<button
									type="button"
									aria-label={`Delete "${chat.title}"`}
									title="Delete this chat"
									onClick={() => dropChat(chat.sessionId)}
									className="mr-1 shrink-0 rounded px-1 text-[12px] text-muted-foreground opacity-0 hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
								>
									✕
								</button>
							</div>
						))}
					</div>
				</div>
			)}
			{seen && (
				<div className="flex">
					<LookingAt title={seen} />
				</div>
			)}
			{files.length > 0 && (
				<div className="flex flex-wrap gap-1.5">
					{files.map((file, index) => (
						<button
							key={`${file.name}-${index}`}
							type="button"
							title="Remove"
							onClick={() => setFiles(files.filter((_, i) => i !== index))}
							className="rounded-full bg-foreground/10 px-2 py-0.5 text-[11px] text-foreground/70 hover:bg-foreground/15"
						>
							{file.name} ✕
						</button>
					))}
				</div>
			)}
			<TalkBar talk={talk} />
			<form
				onSubmit={(e) => {
					e.preventDefault();
					void send(text);
				}}
				className="flex items-end gap-2 rounded-[14px] bg-foreground/10 py-1 pl-3.5 pr-1"
			>
				<textarea
					// biome-ignore lint/a11y/noAutofocus: the panel only opens on an explicit click, and typing is the next step
					autoFocus
					rows={1}
					value={text}
					onChange={(e) => setText(e.target.value)}
					onKeyDown={(e) => {
						if (
							e.key === "Enter" &&
							!e.shiftKey &&
							!e.nativeEvent.isComposing
						) {
							e.preventDefault();
							e.currentTarget.form?.requestSubmit();
						}
					}}
					onPaste={async (e) => {
						const pasted = [...e.clipboardData.files].filter((file) =>
							file.type.startsWith("image/"),
						);
						if (pasted.length === 0) return;
						e.preventDefault();
						const read = await Promise.all(pasted.map(readFile));
						setFiles((current) => [...current, ...read]);
					}}
					placeholder="Ask about any session, or give me a job"
					// Grows with the text, Shift+Enter for a new line, like the chat's reply box.
					className="max-h-40 min-w-0 flex-1 resize-none self-center bg-transparent py-0.5 text-[13px] text-foreground outline-none [field-sizing:content] placeholder:text-muted-foreground"
				/>
				<TalkButton talk={talk} />
				<button
					type="submit"
					aria-label="Send"
					disabled={sending || (!text.trim() && files.length === 0)}
					className="flex size-6 shrink-0 items-center justify-center rounded-full bg-foreground/15 text-foreground transition-colors hover:bg-foreground/25 disabled:opacity-40"
				>
					↑
				</button>
			</form>
		</div>
	);
}

/** The conversation itself - the board drawer's chat view, reply box and all. */
function CrowChat({
	pane,
	onAsk,
	onShowOnBoard,
	talkButton,
	talkBar,
}: {
	pane: Pane;
	onAsk: (text: string, files: PromptImage[]) => Promise<boolean>;
	onShowOnBoard: (paneId: string) => void;
	talkButton: ReactNode;
	talkBar: ReactNode;
}) {
	const utils = electronTrpc.useUtils();
	const workspaceId = useTabsStore(
		(s) => s.tabs.find((tab) => tab.id === pane.tabId)?.workspaceId,
	);
	if (!workspaceId) return null;
	return (
		<div className="flex min-h-0 flex-1 flex-col">
			<ChatView
				key={pane.id}
				paneId={pane.id}
				sessionId={pane.claudeSessionId ?? null}
				cwd={pane.cwd ?? pane.initialCwd ?? undefined}
				workspaceId={workspaceId}
				working={pane.status === "working"}
				noTerminal
				tldrOnly
				placeholder="What else can I do for you?"
				talkButton={talkButton}
				talkBar={talkBar}
				// Through ask: it resumes a PTY a daemon restart killed, where
				// typing straight in would vanish.
				onSend={(text) => void onAsk(text, [])}
				onShowTerminal={() => onShowOnBoard(pane.id)}
				onOpenSession={onShowOnBoard}
				onStop={async () => {
					// The drawer's Interrupt: Ctrl+C, and out of Working now - Claude
					// fires no Stop hook on an interrupt.
					const sent = await interruptClaude(
						utils.client.terminal.write.mutate,
						utils.client.terminal.readScreen.query,
						pane.id,
					);
					useTabsStore
						.getState()
						.setPaneStatus(pane.id, sent ? "idle" : "review");
				}}
			/>
		</div>
	);
}

/**
 * Odin's raven: the last icon in the rail, under Settings. Opens Odin's own agent
 * in a panel beside it.
 */
export function CrowButton({
	open,
	onOpen,
	onClose,
	onAsk,
	listenIn,
	onResume,
	conversation,
	onShowOnBoard,
	keys,
	compact,
}: {
	open: boolean;
	onOpen: () => void;
	onClose: () => void;
	onAsk: AskCrow;
	listenIn: () => Promise<string | null>;
	onResume: (chat: SavedChat) => Promise<boolean>;
	conversation?: Pane;
	onShowOnBoard: (paneId: string, stay?: boolean) => void;
	/** The hotkey, for the tooltip. */
	keys?: string;
	/** In a top bar: a small button, with the panel under the bar. */
	compact?: boolean;
}) {
	useCheer();
	useTeammateMatches();
	useTeammateQuestions();
	// Same query and interval as useCrow's, so a cache hit.
	const { data: daemon } = electronTrpc.terminal.listDaemonSessions.useQuery(
		undefined,
		{ refetchInterval: 15_000 },
	);
	// Shown only while its Claude runs. One a restart ended has nothing to
	// type into; the greeting's box asks through useCrow, which resumes it.
	const liveConversation = daemon?.sessions.some(
		(s) => s.sessionId === conversation?.id && s.isAlive,
	)
		? conversation
		: undefined;
	const button = useRef<HTMLButtonElement>(null);
	const status = liveConversation?.status;
	const working = status === "working";
	// An answer, a question, or a failure waiting for you.
	const waiting =
		status === "review" || status === "permission" || status === "failed";
	// Reading it is enough: an answer, a question or a failure, the dot goes.
	useEffect(() => {
		const status = conversation?.status;
		if (
			open &&
			conversation &&
			(status === "review" || status === "permission" || status === "failed")
		)
			useTabsStore.getState().setPaneStatus(conversation.id, "idle");
	}, [open, conversation]);
	const rect = open ? button.current?.getBoundingClientRect() : undefined;
	// Never opened: the tooltip says how to use it.
	const [seen, setSeen] = useState(wasSeen);
	useEffect(() => {
		if (!open || seen) return;
		setSeen(true);
		try {
			localStorage.setItem(SEEN_KEY, "1");
		} catch {}
	}, [open, seen]);

	return (
		<>
			<Tooltip delayDuration={300}>
				<TooltipTrigger asChild>
					<button
						type="button"
						data-crow
						aria-label="Ask the raven"
						ref={button}
						className={`relative z-[60] flex ${compact ? "size-6" : "size-9"} items-center justify-center rounded-[9px] transition-colors ${open ? "bg-violet-500/20 text-violet-200" : "text-muted-foreground hover:text-foreground"}`}
						onClick={open ? onClose : onOpen}
					>
						<CrowIcon
							className={`size-[19px] drop-shadow-[0_0_5px_rgba(167,139,250,0.6)] ${working ? "animate-[odin-nod_1.6s_ease-in-out_infinite]" : ""} motion-reduce:[&_*]:animate-none motion-reduce:animate-none`}
							idle={!working}
						/>
						{(working || waiting) && !open && (
							<span
								className={`absolute ${compact ? "-right-0.5 -top-0.5" : "right-1 top-1"} size-2 rounded-full ring-2 ring-tertiary ${working ? "animate-pulse bg-working" : "bg-attention"}`}
							/>
						)}
					</button>
				</TooltipTrigger>
				{!open && (
					<TooltipContent
						side={compact ? "bottom" : "right"}
						align="end"
						className="max-w-[240px]"
					>
						<div className="font-semibold">
							{!seen && "New: "}Huginn, Odin's raven{keys && ` (${keys})`}
						</div>
						<div className="text-muted-foreground">
							{!seen
								? 'Click me and tell me what to do in Odin, like "Start my top 5 backlog tasks". I answer questions about any session too.'
								: working
									? "Working on it..."
									: waiting
										? "Has something for you."
										: "Ask about any session, or give it a job in Odin."}
						</div>
					</TooltipContent>
				)}
			</Tooltip>
			{rect && (
				<CrowPanel
					anchor={{ x: rect.x, y: compact ? rect.bottom + 6 : rect.y }}
					conversation={liveConversation}
					onAsk={onAsk}
					listenIn={listenIn}
					onResume={onResume}
					onClose={onClose}
					onShowOnBoard={onShowOnBoard}
				/>
			)}
		</>
	);
}
