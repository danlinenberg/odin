import { cn } from "@odin/ui/utils";
import { BUTTON } from "./pill";

const SHAPE = "h-8 rounded-[8px] px-3 text-[12px] font-semibold";

/** What stops the first task: the cause, one button that fixes it, one way around. */
export function FixCard({
	title,
	body,
	fix,
	around,
}: {
	title: string;
	body: string;
	fix: { label: string; onClick: () => void; disabled?: boolean };
	around: { label: string; onClick: () => void };
}) {
	return (
		<div
			role="alert"
			className="grid gap-2 rounded-[11px] border border-attention/60 bg-attention/10 px-3.5 py-3"
		>
			<b className="text-[13px] text-attention-ink">{title}</b>
			<p className="cursor-text select-text text-[12px] text-soft-foreground">
				{body}
			</p>
			<div className="flex flex-wrap items-center gap-2">
				<button
					type="button"
					onClick={fix.onClick}
					disabled={fix.disabled}
					className={cn(SHAPE, BUTTON.primary, "disabled:opacity-50")}
				>
					{fix.label}
				</button>
				<button
					type="button"
					onClick={around.onClick}
					className={cn(SHAPE, BUTTON.secondary)}
				>
					{around.label}
				</button>
			</div>
		</div>
	);
}
