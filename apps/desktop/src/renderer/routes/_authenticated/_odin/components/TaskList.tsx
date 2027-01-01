import { cn } from "@odin/ui/utils";
import type { IconType } from "react-icons";
import { LuChevronDown, LuChevronRight } from "react-icons/lu";
import { Face } from "./TeammateFaces";

/** The task list's look, shared by Simple mode's Tasks and the board's List view. */

export const CHIP = "shrink-0 rounded-[5px] px-1.5 py-px font-medium";

export type Tone = "attention" | "working" | "brand" | "success" | "neutral";

/** A group's rows: one card, with the group's colour down its left edge. */
export const STACK =
	"divide-y divide-border overflow-hidden rounded-lg border border-l-[3px] border-border bg-card";
export const EDGE: Record<Tone, string> = {
	attention: "border-l-attention",
	working: "border-l-working",
	brand: "border-l-primary",
	success: "border-l-success",
	neutral: "border-l-muted-foreground/50",
};
const INK: Record<Tone, string> = {
	attention: "text-attention-ink",
	working: "text-working-ink",
	brand: "text-primary-ink",
	success: "text-success-ink",
	neutral: "text-foreground",
};

export function GroupHeading({
	title,
	hint,
	count,
	tone = "neutral",
	folded = false,
	onFold,
	className,
}: {
	title: string;
	hint?: string;
	count: number;
	tone?: Tone;
	folded?: boolean;
	/** Left out: the group doesn't fold. */
	onFold?: () => void;
	className?: string;
}) {
	const Chevron = folded ? LuChevronRight : LuChevronDown;
	return (
		<h2 className={cn("sticky top-0 z-10 bg-background", className)}>
			<button
				type="button"
				disabled={!onFold}
				aria-expanded={!folded}
				aria-label={`${title}, ${count}`}
				onClick={onFold}
				className="flex w-full items-baseline gap-2 px-1 pt-4 pb-2 text-left text-[15px] outline-none focus-visible:underline"
			>
				<span className={cn("shrink-0 font-semibold", INK[tone])}>{title}</span>
				<span className="text-[13px] text-soft-foreground tabular-nums">
					{count}
				</span>
				<span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground">
					{hint}
				</span>
				{onFold && (
					<Chevron
						className="size-3.5 shrink-0 self-center text-muted-foreground"
						aria-hidden
					/>
				)}
			</button>
		</h2>
	);
}

/** Who a task is with, or the mark of where it came from. */
export function TaskPicture({
	name,
	photo,
	Icon,
}: {
	name: string | null;
	photo?: string;
	Icon: IconType;
}) {
	return name ? (
		<Face name={name} photo={photo} className="size-7 text-[12px]" />
	) : (
		<span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-secondary text-muted-foreground">
			<Icon aria-hidden className="size-3.5" />
		</span>
	);
}
