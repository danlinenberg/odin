import { cn } from "@odin/ui/utils";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { BUTTON, PILL } from "../components/pill";
import type { SimpleStatus } from "./simple-rows";

/** The board's colours: what a status looks like everywhere else in Odin. */
export const STATUS_PILL: Record<SimpleStatus, string> = {
	needs: PILL.attention,
	review: PILL.success,
	progress: PILL.working,
	todo: PILL.neutral,
};

const CONTROL =
	"inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-[7px] px-2.5 py-1 text-xs font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

export const FIELD =
	"w-full rounded-lg border border-border bg-background px-3 text-[13px] text-foreground outline-none placeholder:text-muted-foreground focus:border-primary/60";

export function Btn({
	look = "secondary",
	className,
	...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
	look?: "primary" | "secondary" | "done" | "selected";
}) {
	return (
		<button
			type="button"
			className={cn(CONTROL, BUTTON[look], className)}
			{...props}
		/>
	);
}

/** One choice of a few, side by side - the switch Automations has. */
export function Segments<T extends string>({
	label,
	value,
	options,
	onChange,
}: {
	label: string;
	value: T;
	options: { id: T; label: ReactNode; count?: number }[];
	onChange: (id: T) => void;
}) {
	return (
		<fieldset
			aria-label={label}
			className="flex min-w-0 flex-wrap items-center gap-[2px] rounded-[8px] border border-border bg-background p-[2px]"
		>
			{options.map((option) => (
				<button
					key={option.id}
					type="button"
					aria-pressed={value === option.id}
					onClick={() => onChange(option.id)}
					className={cn(
						"flex cursor-pointer items-center gap-1.5 rounded-[6px] px-2.5 py-[3px] text-[12px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
						value === option.id
							? BUTTON.selected
							: "text-muted-foreground hover:text-foreground",
					)}
				>
					{option.label}
					{!!option.count && (
						<span className="text-[11px] tabular-nums opacity-80">
							{option.count}
						</span>
					)}
				</button>
			))}
		</fieldset>
	);
}

export function Empty({ children }: { children: ReactNode }) {
	return (
		<p className="px-6 py-10 text-center text-[12px] text-muted-foreground">
			{children}
		</p>
	);
}
