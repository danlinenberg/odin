import { cn } from "@odin/ui/utils";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import type { SimpleStatus } from "./simple-rows";

/** The colour of each status, on its dot, its bar and its label. */
export const STATUS_COLOR: Record<SimpleStatus | "done" | "archived", string> =
	{
		needs: "#ffc25c",
		review: "#5fdcc8",
		progress: "#74b6ff",
		todo: "#d2d2d2",
		done: "#5fdca4",
		archived: "#a5a5a5",
	};

export const CONTROL =
	"inline-flex h-[38px] shrink-0 items-center gap-2 rounded-[9px] px-3 text-[13.5px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50";

/** A switch that is on is green, with a light knob. */
export const SWITCH = "data-[state=checked]:bg-[#3f9d74] [&>span]:bg-white!";

export const FIELD =
	"w-full rounded-[9px] border border-input bg-card px-3 text-[15px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-ring";

export function Btn({
	primary,
	className,
	...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { primary?: boolean }) {
	return (
		<button
			type="button"
			className={cn(
				CONTROL,
				primary
					? "bg-primary text-primary-foreground hover:bg-white"
					: "bg-secondary text-foreground hover:bg-accent",
				className,
			)}
			{...props}
		/>
	);
}

/** One choice of a few, side by side. */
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
			className="flex min-w-0 flex-wrap items-center gap-0.5 rounded-[9px] bg-tertiary p-1"
		>
			{options.map((option) => (
				<button
					key={option.id}
					type="button"
					aria-pressed={value === option.id}
					onClick={() => onChange(option.id)}
					className={cn(
						"flex h-[30px] items-center gap-1 rounded-[7px] px-2 text-[13.5px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
						value === option.id
							? "bg-[#444] text-foreground"
							: "text-muted-foreground hover:text-foreground",
					)}
				>
					{option.label}
					{option.count !== undefined && (
						<span className="tabular-nums opacity-80">{option.count}</span>
					)}
				</button>
			))}
		</fieldset>
	);
}

/** A page's own column: its title, the button beside it, then what it holds. */
export function Page({
	title,
	action,
	wide,
	children,
}: {
	title: string;
	action?: ReactNode;
	wide?: boolean;
	children: ReactNode;
}) {
	return (
		<div className="h-full overflow-y-auto">
			<div
				className={cn(
					"mx-auto flex flex-col gap-6 px-6 py-7",
					wide ? "max-w-[1080px]" : "max-w-[960px]",
				)}
			>
				<header className="flex min-h-[38px] items-center justify-between gap-4">
					<h1 className="text-[23px] font-bold">{title}</h1>
					{action}
				</header>
				{children}
			</div>
		</div>
	);
}

export function Card({
	title,
	className,
	children,
}: {
	title?: string;
	className?: string;
	children: ReactNode;
}) {
	return (
		<section
			className={cn(
				"rounded-[12px] border border-border bg-card p-5",
				className,
			)}
		>
			{title && <h2 className="mb-3 text-[15px] font-bold">{title}</h2>}
			{children}
		</section>
	);
}

export function Empty({ children }: { children: ReactNode }) {
	return (
		<p className="px-2 py-10 text-center text-[15px] text-muted-foreground">
			{children}
		</p>
	);
}
