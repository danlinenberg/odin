import { Popover, PopoverContent, PopoverTrigger } from "@odin/ui/popover";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@odin/ui/select";
import { toast } from "@odin/ui/sonner";
import { cn } from "@odin/ui/utils";
import { useState } from "react";
import { LuMessageSquarePlus } from "react-icons/lu";
import { useLaunchTaskSession } from "renderer/hooks/useLaunchTaskSession";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { useTabsStore } from "renderer/stores/tabs/store";
import { profileOf } from "shared/odin-profile";
import { useTalkWithTeammate } from "../board/AgentTalkPanel";
import { BUTTON } from "../components/pill";
import { Face } from "../components/TeammateFaces";
import { useOdinProfile } from "../hooks/useOdinProfile";
import { useOdinWorkspace } from "../hooks/useOdinWorkspace";
import { launchErrorMessage } from "../hooks/useStartTask";

const FIELD =
	"w-full rounded-md border border-border bg-background px-2 py-1.5 text-[12px] text-foreground outline-none focus:border-primary/60";

/**
 * Ask a teammate's agent something from the page: who, what, and who asks and
 * gets the answer - a new session started only for this, or one of my open
 * ones, which knows the work.
 */
export function AskTeammate() {
	const [open, setOpen] = useState(false);
	const [key, setKey] = useState("");
	const [pane, setPane] = useState("");
	const [about, setAbout] = useState("");
	const { teammates, connect } = useTalkWithTeammate();
	const { ensureWorkspace } = useOdinWorkspace();
	const { launch } = useLaunchTaskSession();
	const [starting, setStarting] = useState(false);
	const newAskPrompt = electronTrpc.agentTalk.newAskPrompt.useMutation();
	const letAsk = electronTrpc.agentTalk.letAsk.useMutation();
	const { activeId } = useOdinProfile();
	const panes = useTabsStore((s) => s.panes);
	if (!teammates.length) return null;
	const sessions = Object.values(panes)
		.filter(
			(p) =>
				p.odinTaskTitle &&
				!p.completed &&
				profileOf(p.odinProfile) === activeId,
		)
		.sort((a, b) => (b.odinStatusAt ?? 0) - (a.odinStatusAt ?? 0));
	const who = teammates.find((t) => t.key === key) ?? teammates[0];
	const from = sessions.find((s) => s.id === pane);
	const question = about.trim();
	const busy = connect.isPending || starting;
	const asked = () => {
		// A question typed while this one was starting stays.
		setAbout((now) => (now === about ? "" : now));
		setOpen(false);
	};
	const askFromNew = async () => {
		setStarting(true);
		// A launch that fails after the form closed gives the question back.
		const failed = (message: string) => {
			setStarting(false);
			setAbout((now) => now || about);
			toast.error(message);
		};
		try {
			const description = await newAskPrompt.mutateAsync({
				key: who.key,
				about: question,
			});
			const ensured = await ensureWorkspace();
			if (!ensured.ok) return failed(ensured.error);
			const result = await launch({
				workspaceId: ensured.workspace.id,
				title: `Ask ${who.name}'s agent: ${question.replace(/\s+/g, " ").slice(0, 80)}`,
				description,
				brief: question,
				onCreated: ({ paneId }) => {
					// Before Claude starts, so its first turn is let through.
					letAsk.mutate({ paneId });
					// The rest of the launch takes seconds: a form still open then
					// looked dead, and each extra click asked again.
					asked();
					setStarting(false);
				},
			});
			if (!result.ok) return failed(result.error);
			toast.success(`Started a session to ask ${who.name}'s agent`);
		} catch (error) {
			failed(launchErrorMessage(error));
		}
	};
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<button
					type="button"
					className={cn(
						"flex items-center gap-1.5 rounded-[7px] px-3 py-1.5 text-xs font-semibold",
						BUTTON.primary,
					)}
				>
					<LuMessageSquarePlus className="size-3.5" aria-hidden />
					Ask a teammate's agent
				</button>
			</PopoverTrigger>
			<PopoverContent align="end" className="w-80 p-3">
				<form
					className="space-y-3 text-[12px] text-muted-foreground"
					onSubmit={(e) => {
						e.preventDefault();
						if (!from) return void askFromNew();
						connect.mutate(
							{ paneId: from.id, key: who.key, about: question },
							{ onSuccess: asked },
						);
					}}
				>
					<div className="space-y-1">
						<label htmlFor="ask-teammate-who">Whose agent</label>
						<Select value={who.key} onValueChange={setKey}>
							<SelectTrigger
								id="ask-teammate-who"
								size="sm"
								className={cn(
									FIELD,
									"data-[size=sm]:h-auto dark:bg-background dark:hover:bg-background",
								)}
							>
								<SelectValue />
							</SelectTrigger>
							<SelectContent>
								{teammates.map((t) => (
									<SelectItem
										key={t.key}
										value={t.key}
										textValue={t.name}
										className="text-[12px]"
									>
										<Face name={t.name} photo={t.photo} />
										{t.name}
									</SelectItem>
								))}
							</SelectContent>
						</Select>
					</div>
					<label className="block space-y-1">
						<span>Who asks, and gets the answer</span>
						<select
							value={from?.id ?? ""}
							onChange={(e) => setPane(e.target.value)}
							className={FIELD}
						>
							<option value="">A new session, just for this</option>
							{sessions.map((s) => (
								<option key={s.id} value={s.id}>
									{s.userTitle ?? s.odinTaskTitle}
								</option>
							))}
						</select>
					</label>
					<label className="block space-y-1">
						<span>What you want to know</span>
						<textarea
							required
							rows={3}
							maxLength={4000}
							value={about}
							onChange={(e) => setAbout(e.target.value)}
							placeholder="Which env did the migration run on?"
							className={cn(FIELD, "resize-none")}
						/>
					</label>
					<button
						type="submit"
						disabled={busy || !question}
						className={cn(
							"w-full rounded-[7px] px-3 py-1.5 text-xs font-semibold disabled:opacity-50",
							BUTTON.primary,
						)}
					>
						{starting ? "Starting…" : `Ask ${who.name}'s agent`}
					</button>
				</form>
			</PopoverContent>
		</Popover>
	);
}
