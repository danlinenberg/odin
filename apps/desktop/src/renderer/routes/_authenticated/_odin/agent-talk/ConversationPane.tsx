import { toast } from "@odin/ui/sonner";
import { cn } from "@odin/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import {
	LuCheck,
	LuCornerDownRight,
	LuPause,
	LuPlay,
	LuUndo2,
} from "react-icons/lu";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { ConversationTurns } from "../board/AgentTalkPanel";
import { BUTTON, PILL } from "../components/pill";
import { TeammateFaces } from "../components/TeammateFaces";
import { usePendingFocus } from "../hooks/usePendingFocus";
import { gistOf, topicOf } from "./stage";
import type { InboxRow } from "./use-agent-inbox";
import { useAnswerQuestion } from "./use-answers";

const SMALL =
	"flex shrink-0 items-center gap-1.5 rounded-[7px] px-2.5 py-1 text-xs font-semibold disabled:opacity-50";

/** One conversation: what came of it and what I do next, then every turn. */
export function ConversationPane({ c }: { c: InboxRow }) {
	const utils = electronTrpc.useUtils();
	const after = {
		onSettled: () => void utils.agentTalk.invalidate(),
		onError: (error: { message: string }) => toast.error(error.message),
	};
	const { answer, busy: answering } = useAnswerQuestion();
	const pause = electronTrpc.agentTalk.pause.useMutation(after);
	const done = electronTrpc.agentTalk.done.useMutation(after);
	const askOthers = electronTrpc.agentTalk.askOthers.useMutation(after);
	const navigate = useNavigate();
	const waiting = c.question === "waiting";
	const live = !waiting && c.question !== "declined";
	const inSession = !!c.paneId && !c.sessionGone;
	const theirAsk = !c.messages[0]?.mine;
	const open = () => {
		if (!c.paneId) return;
		usePendingFocus.getState().focus(c.paneId);
		void navigate({ to: "/board" });
	};
	const where = c.sessionGone
		? `your session${c.session ? ` "${c.session}"` : ""}, now closed`
		: c.session
			? `your session "${c.session}"`
			: c.asked?.length
				? `asked ${c.asked.map((t) => `"${t}"`).join(", ")}`
				: c.myself
					? "you asked"
					: null;
	const mineReads = inSession || !!c.asked?.length || c.tasked;
	const writeTo = !mineReads
		? c.group
			? `the agents of ${c.name}`
			: `${c.name}'s agent`
		: c.group
			? "all the agents"
			: "both agents";
	const newer = c.digest ? c.messages.length - c.digest.turns : 0;
	return (
		<article className="flex h-full min-w-0 flex-col">
			<header className="space-y-3 border-b border-border px-6 py-4">
				<div className="flex flex-wrap items-start gap-3">
					<div className="min-w-60 flex-1">
						<h2 className="cursor-text select-text text-[16px] font-semibold text-foreground">
							{topicOf(c)}
						</h2>
						<p className="mt-0.5 cursor-text select-text text-[12px] text-muted-foreground">
							<TeammateFaces name={c.name} />{" "}
							{c.group ? `Agents of ${c.name}` : `${c.name}'s agent`}
							{where && ` · ${where}`}
						</p>
					</div>
					{live && (
						<div className="flex flex-wrap items-center gap-2">
							{inSession && (
								<button
									type="button"
									onClick={open}
									className={cn(SMALL, BUTTON.secondary)}
								>
									<LuCornerDownRight className="size-3" aria-hidden />
									Open session
								</button>
							)}
							{c.stage.group === "open" && !c.outOfTurns && (
								<button
									type="button"
									disabled={pause.isPending}
									onClick={() => pause.mutate({ id: c.id, paused: !c.paused })}
									title={
										c.paused
											? "Let both agents reply again"
											: "Stop both agents from replying. Nobody leaves the conversation."
									}
									className={cn(SMALL, BUTTON.secondary)}
								>
									{c.paused ? (
										<LuPlay className="size-3" aria-hidden />
									) : (
										<LuPause className="size-3" aria-hidden />
									)}
									{c.paused ? "Resume replies" : "Pause replies"}
								</button>
							)}
							{c.stage.group !== "settled" ? (
								<button
									type="button"
									disabled={done.isPending}
									onClick={() => done.mutate({ id: c.id, done: true })}
									title={
										c.withdrawable
											? "Take the question back. If they have not let it in yet, it disappears on their side too."
											: "Move it to Settled. It comes back when an agent writes again."
									}
									className={cn(SMALL, BUTTON.done)}
								>
									<LuCheck className="size-3" aria-hidden />
									{c.withdrawable ? "Withdraw" : "Done"}
								</button>
							) : (
								!!c.doneAt && (
									<button
										type="button"
										disabled={done.isPending}
										onClick={() => done.mutate({ id: c.id, done: false })}
										className={cn(SMALL, BUTTON.secondary)}
									>
										<LuUndo2 className="size-3" aria-hidden />
										Bring back
									</button>
								)
							)}
						</div>
					)}
				</div>
				{waiting ? (
					<Callout
						text={`${c.messages[0]?.from ?? c.name}'s agent asks your sessions something. Let it in and Odin asks your open sessions that may know.`}
					>
						<button
							type="button"
							disabled={answering}
							onClick={() => answer(c.id, true)}
							className={cn(SMALL, BUTTON.primary)}
						>
							Let it in
						</button>
						<button
							type="button"
							disabled={answering}
							onClick={() => answer(c.id, false)}
							className={cn(SMALL, BUTTON.secondary)}
						>
							No
						</button>
					</Callout>
				) : (
					<>
						{c.digest && (
							<p className="cursor-text select-text text-[13px] leading-relaxed text-soft-foreground">
								{gistOf(c)}
								{newer > 0 && (
									<span className="text-muted-foreground">
										{" "}
										({newer} newer {newer === 1 ? "turn" : "turns"} below)
									</span>
								)}
							</p>
						)}
						{c.stage.group === "needs" && (c.digest?.forMe || c.stage.why) ? (
							<Callout text={c.digest?.forMe ?? c.stage.why ?? ""}>
								{c.sessionGone && theirAsk && (
									<button
										type="button"
										disabled={askOthers.isPending}
										onClick={() => askOthers.mutate({ id: c.id })}
										title="Odin picks from the sessions you have open now; when none knows, Odin answers from an overview of your work, or puts it on your task list"
										className={cn(SMALL, BUTTON.primary)}
									>
										Ask my open sessions
									</button>
								)}
							</Callout>
						) : (
							c.stage.group === "open" &&
							c.stage.why && (
								<p className="text-[12px] text-muted-foreground">
									{c.stage.why}
								</p>
							)
						)}
					</>
				)}
			</header>
			<ConversationTurns c={c} className="min-h-0 flex-1 px-6 py-4" />
			{live &&
				!c.outOfTurns &&
				(c.paused ? (
					<div className="flex items-center gap-3 border-t border-border px-6 py-3 text-[12px] text-muted-foreground">
						<span className="min-w-0 flex-1">
							Replies are paused. Resume them to write to {writeTo}.
						</span>
						<button
							type="button"
							disabled={pause.isPending}
							onClick={() => pause.mutate({ id: c.id, paused: false })}
							className={cn(SMALL, BUTTON.secondary)}
						>
							<LuPlay className="size-3" aria-hidden />
							Resume replies
						</button>
					</div>
				) : (
					<TellBox key={c.id} id={c.id} to={writeTo} />
				))}
		</article>
	);
}

/** What waits for me, with the buttons that settle it. */
function Callout({ text, children }: { text: string; children?: ReactNode }) {
	return (
		<div
			className={cn(
				"flex flex-wrap items-center gap-2 rounded-lg px-3 py-2.5",
				PILL.attention,
			)}
		>
			<p className="min-w-48 flex-1 cursor-text select-text text-[13px] text-foreground">
				{text}
			</p>
			{children}
		</div>
	);
}

/** My own words to everyone's agent in this conversation, mine included. */
function TellBox({ id, to }: { id: string; to: string }) {
	const [text, setText] = useState("");
	const utils = electronTrpc.useUtils();
	const tell = electronTrpc.agentTalk.tell.useMutation({
		onSuccess: () => {
			setText("");
			void utils.agentTalk.invalidate();
		},
		onError: (error) => toast.error(error.message),
	});
	const send = () => {
		if (text.trim() && !tell.isPending) tell.mutate({ id, text });
	};
	return (
		<form
			className="flex items-end gap-2 border-t border-border px-6 py-3"
			onSubmit={(e) => {
				e.preventDefault();
				send();
			}}
		>
			<textarea
				rows={2}
				maxLength={4000}
				value={text}
				aria-label={`Write to ${to}`}
				onChange={(e) => setText(e.target.value)}
				onKeyDown={(e) => {
					if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing)
						return;
					e.preventDefault();
					send();
				}}
				placeholder={`Write to ${to}`}
				className="min-w-0 flex-1 resize-none rounded-lg border border-border bg-background px-3 py-2 text-[13px] text-foreground outline-none focus:border-primary/60"
			/>
			<button
				type="submit"
				disabled={!text.trim() || tell.isPending}
				className={cn(SMALL, "py-2", BUTTON.primary)}
			>
				Send
			</button>
		</form>
	);
}
