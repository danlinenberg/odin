import { Popover, PopoverContent, PopoverTrigger } from "@odin/ui/popover";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@odin/ui/select";
import { toast } from "@odin/ui/sonner";
import { Switch } from "@odin/ui/switch";
import { cn } from "@odin/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useId, useState } from "react";
import type { IconType } from "react-icons";
import {
	LuBan,
	LuBellPlus,
	LuBot,
	LuCode,
	LuEllipsis,
	LuPenLine,
	LuScale,
	LuText,
} from "react-icons/lu";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { useSimpleMode } from "renderer/stores/simple-mode";
import { neverTurnedOn } from "shared/never-turned-on";
import { useTalkWithTeammate } from "../board/AgentTalkPanel";
import { useReplyWatch, watchConditions } from "../components/ReplyWatch";
import { Face } from "../components/TeammateFaces";
import { useCheckOne } from "../hooks/useBacklogReview";
import { usePaneMeta } from "../hooks/usePaneMeta";
import { RemoteCloud } from "./RemoteCloud";
import { SumUp } from "./SumUp";
import { Btn, FIELD } from "./ui";
import { useOpenInFull } from "./use-open-in-full";
import type { RowActions } from "./use-row-actions";
import type { SimpleRow } from "./use-simple-rows";

/** How a task will start: what is picked before there is a session. */
export interface StartWith {
	autopilot: boolean;
	onHost: boolean | undefined;
}

interface HelperProps {
	row: SimpleRow;
	actions: RowActions;
	/** Undefined: on the remote host, unless you turned it off in Settings. */
	onHost: boolean | undefined;
	onOnHost: (on: boolean) => void;
}

/** Under More: each of Odin's other features, saying what it does to this task. */
export function TaskHelpers(props: HelperProps) {
	return (
		<Popover>
			<PopoverTrigger asChild>
				<Btn>
					<LuEllipsis className="size-3" aria-hidden />
					More
				</Btn>
			</PopoverTrigger>
			<PopoverContent align="start" className="w-[340px] p-2">
				<More {...props} />
			</PopoverContent>
		</Popover>
	);
}

function More({ row, actions, onHost: picked, onOnHost }: HelperProps) {
	const { pane } = row;
	const navigate = useNavigate();
	const openInFull = useOpenInFull();
	const { teammates } = useTalkWithTeammate();
	const { data: remote } = electronTrpc.remoteHost.get.useQuery();
	const host = remote?.host;
	// The first task started here turns the host on.
	const onHost = picked ?? (!!host && (host.on || neverTurnedOn(host)));
	return (
		<section aria-label="More for this task" className="flex flex-col gap-1.5">
			{!teammates.length && (
				<Tile
					Icon={LuBot}
					name="Ask a teammate's agent"
					says="Odin asks theirs, and the answer comes here"
					end={
						<Btn onClick={() => void navigate({ to: "/agent-talk" })}>
							Set up
						</Btn>
					}
				/>
			)}
			{/* One you typed yourself has no source to check it against. */}
			{row.url && <StillNeeded row={row} />}
			{!pane &&
				(remote?.host ? (
					<Toggle
						Icon={RemoteCloud}
						name="Run remotely"
						says={`On ${remote.host.name || "your remote host"}, so your computer can sleep`}
						on={onHost}
						onChange={onOnHost}
					/>
				) : (
					<Tile
						Icon={RemoteCloud}
						name="Run remotely"
						says="On another computer, so yours can sleep"
						end={
							<Btn onClick={() => navigate({ to: "/settings/remote" })}>
								Set up
							</Btn>
						}
					/>
				))}
			{pane?.odinRemote && (
				<Tile
					Icon={RemoteCloud}
					name="Runs remotely"
					says="It goes on when your computer sleeps"
				/>
			)}
			{pane && (
				<Tile
					Icon={LuCode}
					name="Code and terminal"
					says="The session itself, on the Dev Board"
					end={<Btn onClick={() => openInFull(pane.id)}>Open</Btn>}
				/>
			)}
			<Tile
				Icon={LuBan}
				name="Not needed"
				says={
					row.item
						? "Off your list. You can put it back from Done"
						: "Off your list, and its session ends"
				}
				end={<Btn onClick={() => actions.notNeeded([row])}>Not needed</Btn>}
			/>
		</section>
	);
}

const DRAFT =
	"Draft my reply to this in my voice. Only show it here, don't send it.";

/** When an ask Odin never took can be made again: opening a closed session takes a while. */
const ASK_AGAIN_MS = 30_000;

/** The asks people make most, one click each, under the box you write in. */
export function QuickAsks({
	row,
	actions,
	disabled,
	sum,
	onAsk,
}: {
	row: SimpleRow;
	actions: RowActions;
	disabled?: boolean;
	/** What a task nobody started asks. A started one has its brief. */
	sum?: string;
	/** Whether it went. */
	onAsk: (text: string) => Promise<boolean>;
}) {
	const [isSummed, setIsSummed] = useState(false);
	const [isAsking, setIsAsking] = useState(false);
	const askDraft = async () => {
		setIsAsking(true);
		const went = await onAsk(DRAFT);
		// These buttons go away once Odin works on it.
		setTimeout(() => setIsAsking(false), went ? ASK_AGAIN_MS : 0);
	};
	const { pane } = row;
	const sessionId =
		usePaneMeta((s) => (pane ? s.sessionIdByPane[pane.id] : undefined)) ??
		pane?.claudeSessionId;
	const canSum = !!sessionId || !!sum;
	return (
		<>
			<fieldset
				aria-label="One click"
				disabled={disabled}
				className="flex flex-wrap gap-2"
			>
				{row.url && row.person && (
					<Btn disabled={isAsking} onClick={() => void askDraft()}>
						<LuPenLine className="size-3" aria-hidden />
						{isAsking ? "Asking Odin..." : "Draft my reply"}
					</Btn>
				)}
				{canSum && (
					<Btn
						look={isSummed ? "selected" : "secondary"}
						aria-expanded={isSummed}
						onClick={() => setIsSummed(!isSummed)}
					>
						<LuText className="size-3" aria-hidden />
						Sum it up
					</Btn>
				)}
				<AskTeammate row={row} />
				{row.pane && <Ping row={row} actions={actions} />}
			</fieldset>
			{canSum && isSummed && <SumUp sessionId={sessionId} sum={sum} />}
		</>
	);
}

/** Your agent asks a teammate's agent; the answer comes to this task. */
function AskTeammate({ row }: { row: SimpleRow }) {
	const utils = electronTrpc.useUtils();
	const { teammates, connect } = useTalkWithTeammate();
	const askMyself = electronTrpc.agentTalk.askMyself.useMutation({
		onError: (error) => toast.error(error.message),
	});
	const [open, setOpen] = useState(false);
	const [key, setKey] = useState("");
	const [about, setAbout] = useState("");
	if (!teammates.length) return null;
	const who = teammates.find((t) => t.key === key) ?? teammates[0];
	const sent = () => {
		setAbout("");
		setOpen(false);
		void utils.agentTalk.invalidate();
	};
	const ask = () => {
		const question = about.trim();
		if (!who || !question) return;
		// The task's own session knows the work, so it does the asking.
		if (row.pane && row.alive)
			return connect.mutate(
				{ paneId: row.pane.id, key: who.key, about: question },
				{ onSuccess: sent },
			);
		askMyself.mutate(
			{ key: who.key, about: `About "${row.title}": ${question}` },
			{
				onSuccess: (id) => {
					useSimpleMode.getState().noteAsk(id, row.key);
					sent();
				},
			},
		);
	};
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<Btn>
					<LuBot className="size-3" aria-hidden />
					Ask a teammate's agent
				</Btn>
			</PopoverTrigger>
			<PopoverContent align="start" className="w-80 p-3">
				<form
					className="flex flex-col gap-2"
					onSubmit={(e) => {
						e.preventDefault();
						ask();
					}}
				>
					<Select value={who?.key} onValueChange={setKey}>
						<SelectTrigger
							aria-label="Whose agent"
							size="sm"
							className={cn(
								FIELD,
								"dark:bg-background dark:hover:bg-background",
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
									{t.name}'s agent
								</SelectItem>
							))}
						</SelectContent>
					</Select>
					<textarea
						required
						rows={3}
						maxLength={3500}
						dir="auto"
						aria-label="What do you want to know?"
						placeholder="What do you want to know?"
						value={about}
						onChange={(e) => setAbout(e.target.value)}
						className={cn(FIELD, "resize-none py-2")}
					/>
					<Btn
						look="primary"
						type="submit"
						disabled={!about.trim() || askMyself.isPending || connect.isPending}
					>
						Ask
					</Btn>
				</form>
			</PopoverContent>
		</Popover>
	);
}

/** Odin watches for something, and tells you when it happened. */
function Ping({ row, actions }: { row: SimpleRow; actions: RowActions }) {
	const watches = useReplyWatch((s) => s.watches);
	const conditions = row.pane ? watchConditions(watches, row.pane.id) : [];
	const isOn = conditions.length > 0;
	return (
		<Btn
			look={isOn ? "selected" : "secondary"}
			aria-pressed={isOn}
			title={
				isOn
					? `Stop watching for: ${conditions.join("; ")}`
					: "A deploy, a reply, anything Odin can check"
			}
			onClick={() => (isOn ? actions.stopPing(row) : actions.pingWhen(row))}
		>
			<LuBellPlus className="size-3" aria-hidden />
			{isOn ? "Watching" : "Ping me when…"}
		</Btn>
	);
}

/** Review, for this one task: is it already dealt with where it came from? */
function StillNeeded({ row }: { row: SimpleRow }) {
	const one = useCheckOne(row.key);
	const [answer, setAnswer] = useState<string | null>(null);
	if (!one) return null;
	const check = async () => {
		try {
			const { verdict, evidence } = await one.check();
			setAnswer(
				verdict === "DROP"
					? "Looks done, see above"
					: `Still open: ${evidence}`,
			);
		} catch (error) {
			toast.error(error instanceof Error ? error.message : String(error));
		}
	};
	return (
		<Tile
			Icon={LuScale}
			name="Is it still needed?"
			says={answer ?? "Odin checks if somebody already dealt with it"}
			end={
				<Btn disabled={one.checking} onClick={() => void check()}>
					{one.checking ? "Checking..." : "Check"}
				</Btn>
			}
		/>
	);
}

function Toggle({
	on,
	onChange,
	...tile
}: {
	Icon: IconType;
	name: string;
	says: string;
	on: boolean;
	onChange: (on: boolean) => void;
}) {
	const id = useId();
	return (
		<Tile
			{...tile}
			on={on}
			htmlFor={id}
			end={<Switch id={id} checked={on} onCheckedChange={onChange} />}
		/>
	);
}

function Tile({
	Icon,
	name,
	says,
	on,
	htmlFor,
	end,
}: {
	Icon: IconType;
	name: string;
	says: string;
	on?: boolean;
	htmlFor?: string;
	end?: ReactNode;
}) {
	const words = (
		<>
			<span className="block text-[12px] font-semibold">{name}</span>
			<span className="line-clamp-2 text-[12px] leading-snug text-muted-foreground">
				{says}
			</span>
		</>
	);
	return (
		<div
			title={says}
			className={cn(
				"flex items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2",
				on && "border-primary/40 bg-primary/10",
			)}
		>
			<Icon
				aria-hidden
				className={cn(
					"size-3.5 shrink-0 text-muted-foreground",
					on && "text-primary-ink",
				)}
			/>
			{htmlFor ? (
				<label htmlFor={htmlFor} className="min-w-0 flex-1 cursor-pointer">
					{words}
				</label>
			) : (
				<div className="min-w-0 flex-1">{words}</div>
			)}
			{end}
		</div>
	);
}
