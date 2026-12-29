import { Popover, PopoverContent, PopoverTrigger } from "@odin/ui/popover";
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
	LuCloud,
	LuCode,
	LuEllipsis,
	LuFolder,
	LuScale,
	LuShip,
} from "react-icons/lu";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { useDangerMode } from "renderer/stores/danger-mode";
import { useSimpleMode } from "renderer/stores/simple-mode";
import { MetaOptionSelect } from "../all/MetaOptionSelect";
import { useTaskMeta } from "../all/task-meta";
import { useTalkWithTeammate } from "../board/AgentTalkPanel";
import { FeedSelect } from "../components/FeedChrome";
import { BUTTON } from "../components/pill";
import {
	hasWatchFor,
	useReplyWatch,
	watchConditions,
} from "../components/ReplyWatch";
import { useCheckOne } from "../hooks/useBacklogReview";
import { Btn, FIELD } from "./ui";
import { useOpenInFull } from "./use-open-in-full";
import type { RowActions } from "./use-row-actions";
import type { SimpleRow } from "./use-simple-rows";
import { WhenMenu } from "./WhenMenu";

/** How a task will start: what its switches say before there is a session. */
export interface StartWith {
	autopilot: boolean;
	onHost: boolean | undefined;
}

/**
 * What you can change about a task: when, on Autopilot or not, and under More
 * each of Odin's other features, saying what it does to this one.
 */
export function TaskHelpers({
	row,
	actions,
	startWith,
	onStartWith,
}: {
	row: SimpleRow;
	actions: RowActions;
	startWith: StartWith;
	onStartWith: (next: StartWith) => void;
}) {
	const { pane } = row;
	const id = useId();
	const running = useDangerMode((s) => !!pane && !!s.on[pane.id]);
	const toggleAutopilot = useDangerMode((s) => s.toggle);
	const autopilot = pane ? running : startWith.autopilot;
	return (
		<div className="flex flex-wrap items-center gap-2">
			<WhenMenu row={row} actions={actions} />
			<label
				htmlFor={id}
				title="Odin goes on without asking you at every step"
				className={cn(
					"flex h-6 cursor-pointer items-center gap-1.5 rounded-[7px] px-2.5 text-xs font-semibold",
					autopilot ? BUTTON.selected : BUTTON.secondary,
				)}
			>
				<LuShip className="size-3" aria-hidden />
				Autopilot
				<Switch
					id={id}
					checked={autopilot}
					onCheckedChange={(on) =>
						pane
							? toggleAutopilot(pane.id, on)
							: onStartWith({ ...startWith, autopilot: on })
					}
				/>
			</label>
			<Popover>
				<PopoverTrigger asChild>
					<Btn>
						<LuEllipsis className="size-3" aria-hidden />
						More
					</Btn>
				</PopoverTrigger>
				<PopoverContent align="start" className="w-[340px] p-2">
					<More
						row={row}
						actions={actions}
						startWith={startWith}
						onStartWith={onStartWith}
					/>
				</PopoverContent>
			</Popover>
		</div>
	);
}

function More({
	row,
	actions,
	startWith,
	onStartWith,
}: React.ComponentProps<typeof TaskHelpers>) {
	const { pane } = row;
	const navigate = useNavigate();
	const openInFull = useOpenInFull();
	const { data: remote } = electronTrpc.remoteHost.get.useQuery();
	const project = useTaskMeta((s) => s.projects[row.key] ?? "");
	const setProject = useTaskMeta((s) => s.setProject);
	const onHost = startWith.onHost ?? remote?.host?.on ?? false;
	return (
		<section aria-label="More for this task" className="flex flex-col gap-1.5">
			<AskTeammate row={row} />
			{/* One you typed yourself has no source to check it against. */}
			{row.url && <StillNeeded row={row} />}
			{!pane &&
				(remote?.host ? (
					<Toggle
						Icon={LuCloud}
						name="Run remotely"
						says={`On ${remote.host.name || "your remote host"}, so your computer can sleep`}
						on={onHost}
						onChange={(on) => onStartWith({ ...startWith, onHost: on })}
					/>
				) : (
					<Tile
						Icon={LuCloud}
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
					Icon={LuCloud}
					name="Runs remotely"
					says="It goes on when your computer sleeps"
				/>
			)}
			{pane && <Ping row={row} actions={actions} />}
			{pane && (
				<Tile
					Icon={LuCode}
					name="Code and terminal"
					says="The session itself, on the Dev Board"
					end={<Btn onClick={() => openInFull(pane.id)}>Open</Btn>}
				/>
			)}
			{row.item && (
				<Tile
					Icon={LuFolder}
					name="Project"
					says="Keeps related tasks together"
					end={
						<MetaOptionSelect
							kind="project"
							value={project}
							empty={<option value="">No project</option>}
							onChange={(id) => setProject(row.key, id || null)}
							inputClassName="w-[130px] rounded-full border border-primary bg-card px-2.5 py-1 text-[12px] text-foreground outline-none"
							select={(value, onChange, options) => (
								<FeedSelect value={value} onChange={onChange} title="Project">
									{options}
								</FeedSelect>
							)}
						/>
					}
				/>
			)}
			<Tile
				Icon={LuBan}
				name="Not needed"
				says="Off your list. You can put it back from Done"
				end={<Btn onClick={() => actions.notNeeded([row])}>Not needed</Btn>}
			/>
		</section>
	);
}

/** Your agent asks a teammate's agent; the answer comes to this task. */
function AskTeammate({ row }: { row: SimpleRow }) {
	const navigate = useNavigate();
	const utils = electronTrpc.useUtils();
	const { teammates, connect } = useTalkWithTeammate();
	const askMyself = electronTrpc.agentTalk.askMyself.useMutation({
		onError: (error) => toast.error(error.message),
	});
	const [open, setOpen] = useState(false);
	const [key, setKey] = useState("");
	const [about, setAbout] = useState("");
	const tile = {
		Icon: LuBot,
		name: "Ask a teammate's agent",
		says: "Odin asks theirs, and the answer comes here",
	};
	if (!teammates.length)
		return (
			<Tile
				{...tile}
				end={
					<Btn onClick={() => void navigate({ to: "/agent-talk" })}>Set up</Btn>
				}
			/>
		);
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
		<Tile
			{...tile}
			end={
				<Popover open={open} onOpenChange={setOpen}>
					<PopoverTrigger asChild>
						<Btn>Ask</Btn>
					</PopoverTrigger>
					<PopoverContent align="end" className="w-80 p-3">
						<form
							className="flex flex-col gap-2"
							onSubmit={(e) => {
								e.preventDefault();
								ask();
							}}
						>
							<select
								aria-label="Whose agent"
								value={who?.key}
								onChange={(e) => setKey(e.target.value)}
								className={cn(FIELD, "h-8 [&>option]:bg-popover")}
							>
								{teammates.map((t) => (
									<option key={t.key} value={t.key}>
										{t.name}'s agent
									</option>
								))}
							</select>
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
								disabled={
									!about.trim() || askMyself.isPending || connect.isPending
								}
							>
								Ask
							</Btn>
						</form>
					</PopoverContent>
				</Popover>
			}
		/>
	);
}

/** Odin watches for something, and tells you when it happened. */
function Ping({ row, actions }: { row: SimpleRow; actions: RowActions }) {
	const watches = useReplyWatch((s) => s.watches);
	const isOn = !!row.pane && hasWatchFor(watches, row.pane.id);
	const conditions = row.pane ? watchConditions(watches, row.pane.id) : [];
	return (
		<Tile
			Icon={LuBellPlus}
			name="Ping me when…"
			says={
				conditions.length
					? `Watching for: ${conditions.join("; ")}`
					: "A deploy, a reply, anything Odin can check"
			}
			on={isOn}
			end={
				<Btn
					onClick={() => (isOn ? actions.stopPing(row) : actions.pingWhen(row))}
				>
					{isOn ? "Stop" : "Set"}
				</Btn>
			}
		/>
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
