import { Popover, PopoverContent, PopoverTrigger } from "@odin/ui/popover";
import { toast } from "@odin/ui/sonner";
import { Switch } from "@odin/ui/switch";
import { cn } from "@odin/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useId, useState } from "react";
import type { IconType } from "react-icons";
import {
	LuBot,
	LuCloud,
	LuCode,
	LuMoon,
	LuRepeat,
	LuScale,
	LuShip,
} from "react-icons/lu";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { useDangerMode } from "renderer/stores/danger-mode";
import { useNextInLinePrompt } from "renderer/stores/next-in-line-prompt";
import { useSimpleMode } from "renderer/stores/simple-mode";
import { cronOf, DEFAULT_SCHEDULE, describeCron } from "shared/cron";
import { useTalkWithTeammate } from "../board/AgentTalkPanel";
import { SECTION_LABEL } from "../components/FeedChrome";
import { useCheckOne } from "../hooks/useBacklogReview";
import { useMyTasks } from "../hooks/useOdinTasks";
import { Btn, FIELD } from "./ui";
import { useOpenInFull } from "./use-open-in-full";
import { canRunTonight, type RowActions } from "./use-row-actions";
import type { SimpleRow } from "./use-simple-rows";

/** How a task will start: what its switches say before there is a session. */
export interface StartWith {
	autopilot: boolean;
	onHost: boolean | undefined;
}

/**
 * Everything Odin can do for one task, in one place: each of Odin's features
 * as a switch or a button on the task, saying what it does to this one.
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
	const navigate = useNavigate();
	const openInFull = useOpenInFull();
	const nightStart = useNextInLinePrompt((s) => s.offHours.start);
	const { data: remote } = electronTrpc.remoteHost.get.useQuery();
	const running = useDangerMode((s) => !!pane && !!s.on[pane.id]);
	const toggleAutopilot = useDangerMode((s) => s.toggle);
	const onHost = startWith.onHost ?? remote?.host?.on ?? false;

	return (
		<section
			aria-label="What Odin can do here"
			data-compact={pane ? "" : undefined}
			className="group/helpers @container shrink-0"
		>
			<h3
				className={cn(SECTION_LABEL, "pt-0 group-data-compact/helpers:sr-only")}
			>
				What Odin can do here
			</h3>
			<div className="grid grid-cols-1 gap-2 @md:grid-cols-2 group-data-compact/helpers:flex group-data-compact/helpers:flex-wrap group-data-compact/helpers:gap-1.5">
				<Toggle
					Icon={LuShip}
					name="Autopilot"
					says="Goes on without asking you at every step"
					on={pane ? running : startWith.autopilot}
					onChange={(on) =>
						pane
							? toggleAutopilot(pane.id, on)
							: onStartWith({ ...startWith, autopilot: on })
					}
				/>
				{(row.tonight || canRunTonight(row)) && (
					<Toggle
						Icon={LuMoon}
						name="Run tonight"
						says={`Starts by itself at ${nightStart}, the result waits here in the morning`}
						on={row.tonight}
						onChange={(on) => actions.setTonight(row, on)}
					/>
				)}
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
								<Small onClick={() => navigate({ to: "/settings/remote" })}>
									Set up
								</Small>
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
				<AskTeammate row={row} />
				{/* One you typed yourself has no source to check it against. */}
				{row.url && <StillNeeded row={row} />}
				{row.item && <Repeat row={row} />}
				{pane && (
					<Tile
						Icon={LuCode}
						name="Code and terminal"
						says="The session itself, on the Dev Board"
						end={<Small onClick={() => openInFull(pane.id)}>Open</Small>}
					/>
				)}
			</div>
		</section>
	);
}

/** Your agent asks a teammate's agent; the answer comes to this task. */
function AskTeammate({ row }: { row: SimpleRow }) {
	const openInFull = useOpenInFull();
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
					<Small onClick={() => openInFull(undefined, "/agent-talk")}>
						Set up
					</Small>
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
						<Small>Ask</Small>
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
				<Small disabled={one.checking} onClick={() => void check()}>
					{one.checking ? "Checking..." : "Check"}
				</Small>
			}
		/>
	);
}

const TIMES = [
	cronOf({ ...DEFAULT_SCHEDULE, repeat: "daily" }),
	cronOf({ ...DEFAULT_SCHEDULE, repeat: "days", weekdays: [1, 2, 3, 4, 5] }),
	cronOf({ ...DEFAULT_SCHEDULE, repeat: "days", weekdays: [0] }),
	cronOf({ ...DEFAULT_SCHEDULE, repeat: "days", weekdays: [1] }),
	cronOf({ ...DEFAULT_SCHEDULE, repeat: "monthly", day: 1 }),
];

/** An automation out of this task. */
function Repeat({ row }: { row: SimpleRow }) {
	const { add } = useMyTasks();
	const [open, setOpen] = useState(false);
	return (
		<Tile
			Icon={LuRepeat}
			name="Repeat it"
			says="Odin does it again on the days you pick"
			end={
				<Popover open={open} onOpenChange={setOpen}>
					<PopoverTrigger asChild>
						<Small>Pick days</Small>
					</PopoverTrigger>
					<PopoverContent align="end" className="flex w-64 flex-col p-1.5">
						{TIMES.map((cron) => (
							<button
								key={cron}
								type="button"
								onClick={() => {
									add(
										[row.title, row.item?.launch.description]
											.filter(Boolean)
											.join("\n"),
										cron,
									);
									setOpen(false);
									toast.success("Odin will repeat it", {
										description: `It runs ${describeCron(cron)}, and is under Repeats in the list.`,
									});
								}}
								className="rounded-[7px] px-2.5 py-1.5 text-left text-[12px] outline-none first-letter:uppercase hover:bg-secondary focus-visible:bg-secondary"
							>
								{describeCron(cron)}
							</button>
						))}
					</PopoverContent>
				</Popover>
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
			<span className="line-clamp-2 text-[12px] leading-snug text-muted-foreground group-data-compact/helpers:hidden">
				{says}
			</span>
		</>
	);
	return (
		<div
			title={says}
			className={cn(
				"flex items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2 group-data-compact/helpers:h-7 group-data-compact/helpers:gap-1.5 group-data-compact/helpers:rounded-[7px] group-data-compact/helpers:px-2 group-data-compact/helpers:py-0",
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

const Small = (props: React.ComponentProps<typeof Btn>) => (
	<Btn
		{...props}
		className="group-data-compact/helpers:bg-transparent group-data-compact/helpers:px-1 group-data-compact/helpers:py-0 group-data-compact/helpers:text-primary-ink group-data-compact/helpers:shadow-none group-data-compact/helpers:ring-0"
	/>
);
