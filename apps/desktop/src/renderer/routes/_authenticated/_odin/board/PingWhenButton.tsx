import { Popover, PopoverContent, PopoverTrigger } from "@odin/ui/popover";
import { cn } from "@odin/ui/utils";
import { useState } from "react";
import { LuBellOff, LuBellPlus, LuBellRing } from "react-icons/lu";
import { BUTTON } from "../components/pill";

export const PING_WHEN_TITLE =
	"Odin asks the agent to watch for something with its own tools - a Datadog log, a deploy, an edit finishing - and pings you when it says it happened";

export interface PingOptions {
	/** Whether the session's thread or PR pings you now. */
	watching: boolean;
	/** What it would watch: "replies", "approval" or both; empty when neither. */
	watchWhat: string;
	onWatch: () => void;
	/** The conditions a running "Ping me when..." watches for; empty when none. */
	watchingForWhat: string[];
	/** Stops the session's "Ping me when..." watches; unset when it has none. */
	onStopWatchFor?: () => void;
}

/** One-click pings, shared by the session menu and the drawer's button. */
export function PingItems({
	ping,
	onPicked,
	asButtons,
}: {
	ping: PingOptions;
	onPicked: () => void;
	/** Full buttons, for the drawer's popover: a bare menu row there reads as a disabled heading. */
	asButtons?: boolean;
}) {
	const { watching, watchWhat, onWatch, watchingForWhat, onStopWatchFor } =
		ping;
	const button =
		"flex w-full items-center justify-center gap-1.5 rounded-[7px] px-3 py-1.5 text-xs font-semibold";
	return (
		<>
			{(watching || !!watchWhat) && (
				<button
					type="button"
					title="A notification whenever someone else replies in this session's Slack thread or Jira ticket, or its PR gets approved. Until then the card waits in Idle under Waiting on others"
					onClick={() => {
						onWatch();
						onPicked();
					}}
					className={
						asButtons
							? cn(
									button,
									watching
										? BUTTON.selected
										: [
												BUTTON.secondary,
												"bg-accent text-foreground ring-primary/50 hover:ring-primary",
											],
								)
							: cn(
									"flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] transition-colors hover:text-primary",
									watching ? "text-primary" : "text-muted-foreground",
								)
					}
				>
					<LuBellRing
						className={cn("size-3", asButtons && "text-primary")}
						aria-hidden
					/>
					{watching ? "Stop pinging me" : `Ping me on ${watchWhat}`}
				</button>
			)}
			{onStopWatchFor && (
				<button
					type="button"
					title={
						watchingForWhat.length
							? `Odin stops pinging you and asks the agent to cancel its checks. Watching for: ${watchingForWhat.join("; ")}`
							: "Clears the Happened ping and ends the watch"
					}
					onClick={() => {
						onStopWatchFor();
						onPicked();
					}}
					className={
						asButtons
							? cn(button, BUTTON.selected)
							: "flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left text-[12px] text-primary transition-colors hover:text-attention"
					}
				>
					<LuBellOff className="size-3" aria-hidden />
					Stop watching
				</button>
			)}
		</>
	);
}

/** What to watch for: the session menu and the drawer's button both open it. */
export function PingWhenForm({
	onWatch,
	className,
}: {
	onWatch: (condition: string) => void;
	className?: string;
}) {
	const [condition, setCondition] = useState("");
	return (
		<form
			onSubmit={(event) => {
				event.preventDefault();
				const text = condition.trim();
				if (text) onWatch(text);
			}}
			className={cn("flex flex-col gap-1.5", className)}
		>
			<span className="flex items-center gap-1.5 text-[11px] font-semibold text-foreground">
				<LuBellPlus className="size-3 text-primary" aria-hidden />
				Ping me when…
			</span>
			<textarea
				// biome-ignore lint/a11y/noAutofocus: the field is what the click asked for
				autoFocus
				rows={3}
				value={condition}
				aria-label="What to watch for"
				placeholder="the deploy of web-server to prod is done"
				onChange={(event) => setCondition(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && !event.shiftKey) {
						event.preventDefault();
						event.currentTarget.form?.requestSubmit();
					}
				}}
				className="w-full resize-none rounded-[5px] border border-input bg-card px-1.5 py-1 text-[12px] text-foreground outline-none placeholder:text-muted-foreground focus:border-primary"
			/>
			<span className="text-[11px] leading-snug text-muted-foreground">
				The agent checks it with its own tools until it happens. For replies it
				pings on each new one, until you stop it.
			</span>
			<button
				type="submit"
				disabled={!condition.trim()}
				className={cn(
					"self-end rounded-md px-2 py-0.5 text-[11px] font-semibold disabled:opacity-50",
					BUTTON.primary,
				)}
			>
				Watch
			</button>
		</form>
	);
}

/** "Ping me when…" in the session drawer's footer, beside Remind me. */
export function PingWhenButton({
	ping,
	onWatch,
	className,
}: {
	ping: PingOptions;
	onWatch: (condition: string) => void;
	className: string;
}) {
	const [open, setOpen] = useState(false);
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<button
					type="button"
					aria-label="Ping me when…"
					title={PING_WHEN_TITLE}
					className={className}
				>
					<LuBellPlus className="inline size-3 align-[-2px]" aria-hidden /> Ping
					me when…
				</button>
			</PopoverTrigger>
			<PopoverContent className="z-[70] w-[260px] p-3">
				{(ping.watching || ping.watchWhat || ping.onStopWatchFor) && (
					<div className="mb-3 flex flex-col gap-1.5 border-b border-border pb-3">
						<PingItems ping={ping} onPicked={() => setOpen(false)} asButtons />
					</div>
				)}
				<PingWhenForm
					onWatch={(condition) => {
						setOpen(false);
						onWatch(condition);
					}}
				/>
			</PopoverContent>
		</Popover>
	);
}
