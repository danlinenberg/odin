import { Popover, PopoverContent, PopoverTrigger } from "@odin/ui/popover";
import { cn } from "@odin/ui/utils";
import { useState } from "react";
import { LuBellPlus } from "react-icons/lu";
import { BUTTON } from "../components/pill";

export const PING_WHEN_TITLE =
	"Odin asks the agent to watch for something with its own tools - a Datadog log, a deploy, an edit finishing - and pings you when it says it happened";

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
				The agent checks it with its own tools until it happens.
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
	onWatch,
	className,
}: {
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
