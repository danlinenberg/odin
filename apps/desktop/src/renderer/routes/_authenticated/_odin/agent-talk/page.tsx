import { cn } from "@odin/ui/utils";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { LuBot } from "react-icons/lu";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { AGENT_TALK, ConversationTurns } from "../board/AgentTalkPanel";
import { usePendingFocus } from "../hooks/usePendingFocus";

export const Route = createFileRoute("/_authenticated/_odin/agent-talk/")({
	component: AgentTalkPage,
});

const BUTTON =
	"shrink-0 rounded-md px-2.5 py-1 text-xs font-semibold hover:opacity-80";

/**
 * Agent to agent in one place: teammates' questions waiting for you to let
 * them in, then every conversation between your sessions and theirs, with
 * the session each is in (or the sessions Odin asked) and every turn.
 */
function AgentTalkPage() {
	const utils = electronTrpc.useUtils();
	const on = electronTrpc.agentTalk.settings.useQuery().data?.on === true;
	const questions = electronTrpc.agentTalk.questions.useQuery(undefined, {
		enabled: on,
		refetchInterval: 5_000,
	}).data;
	const all = electronTrpc.agentTalk.all.useQuery(undefined, {
		enabled: on,
		refetchInterval: 5_000,
	}).data;
	const answer = electronTrpc.agentTalk.answerQuestion.useMutation({
		onSettled: () => void utils.agentTalk.invalidate(),
	});
	const navigate = useNavigate();
	const open = (paneId: string) => {
		usePendingFocus.getState().focus(paneId);
		void navigate({ to: "/board" });
	};
	const conversations = all?.filter((c) => c.question !== "waiting") ?? [];
	return (
		<div className="h-full overflow-y-auto">
			<div className="mx-auto w-full max-w-4xl space-y-8 px-8 py-8">
				<h1 className="flex items-center gap-2 text-lg font-semibold">
					<LuBot className={AGENT_TALK.text} /> Agent to agent
				</h1>
				{!on && (
					<p className="text-sm text-muted-foreground">
						Agent conversations is off. Turn it on in Settings → Remote → Agent
						to agent.
					</p>
				)}
				{!!questions?.length && (
					<section className="space-y-2">
						<h2 className="text-sm font-semibold text-muted-foreground">
							Waiting for you
						</h2>
						{questions.map((q) => (
							<div
								key={q.id}
								className={cn("rounded-lg border p-3", AGENT_TALK.surface)}
							>
								<div
									className={cn("mb-1 text-xs font-semibold", AGENT_TALK.text)}
								>
									{q.name}'s agent asks your sessions
								</div>
								<p className="cursor-text select-text whitespace-pre-wrap text-sm">
									{q.text}
								</p>
								<div className="mt-2 flex items-center gap-2">
									<span className="mr-auto text-xs text-muted-foreground">
										Let it in and Odin asks your open sessions that may know.
									</span>
									<button
										type="button"
										disabled={answer.isPending}
										onClick={() => answer.mutate({ id: q.id, allow: true })}
										className={cn(BUTTON, "bg-primary text-primary-foreground")}
									>
										Let it in
									</button>
									<button
										type="button"
										disabled={answer.isPending}
										onClick={() => answer.mutate({ id: q.id, allow: false })}
										className={cn(BUTTON, "bg-secondary text-foreground")}
									>
										No
									</button>
								</div>
							</div>
						))}
					</section>
				)}
				{on && (
					<section className="space-y-3">
						<h2 className="text-sm font-semibold text-muted-foreground">
							Conversations
						</h2>
						{!conversations.length && (
							<p className="text-sm text-muted-foreground">
								None yet. Pick Talk with a teammate in a session's drawer to ask
								a teammate's agent something.
							</p>
						)}
						{conversations.map((c) => (
							<div key={c.id} className="rounded-lg border p-3">
								<div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
									<span className={cn("font-semibold", AGENT_TALK.text)}>
										{c.group ? `Agents of ${c.name}` : `${c.name}'s agent`}
									</span>
									<span className="text-muted-foreground">
										{c.messages.length}{" "}
										{c.messages.length === 1 ? "turn" : "turns"}
										{c.paused && " · replies paused"}
										{c.question === "declined" && " · you said no"}
									</span>
									<span className="ml-auto text-muted-foreground">
										{c.paneId ? (
											<button
												type="button"
												onClick={() => c.paneId && open(c.paneId)}
												className="underline-offset-2 hover:text-foreground hover:underline"
											>
												In "{c.session}"
											</button>
										) : c.asked?.length ? (
											`Asked: ${c.asked.map((t) => `"${t}"`).join(", ")}`
										) : (
											"On your task list"
										)}
									</span>
								</div>
								<ConversationTurns c={c} className="max-h-[28rem]" />
							</div>
						))}
					</section>
				)}
			</div>
		</div>
	);
}
