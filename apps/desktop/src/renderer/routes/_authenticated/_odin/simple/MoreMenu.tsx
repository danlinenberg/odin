import { Popover, PopoverContent, PopoverTrigger } from "@odin/ui/popover";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import type { IconType } from "react-icons";
import { LuCalendarDays, LuMenu, LuPanelLeft } from "react-icons/lu";
import { RAIL_ITEMS, SETTINGS_ITEM } from "../components/rail-items";
import { Btn } from "./ui";
import { useOpenInFull } from "./use-open-in-full";

/** The pages the menu names, and what each adds to what a task already has. */
const SAYS = {
	"/projects": "Your projects, with their files",
	"/agent-talk": "Your agent and your teammates' agents",
	"/insights": "What got done, and what it cost",
} as const;

type MenuPage = keyof typeof SAYS;

const MENU_PAGES = RAIL_ITEMS.flatMap((item) =>
	item.to in SAYS
		? [
				{
					...item,
					to: item.to as MenuPage,
					label: item.to === "/agent-talk" ? "Your team" : item.label,
				},
			]
		: [],
);

/** The tabs of Schedule: the week, and the two pages of what Odin starts by itself. */
export const SCHEDULE = [
	{ id: "week", label: "Next 7 days" },
	{ id: "/automations", label: "Automations" },
	{ id: "/night-agent", label: "Night Agent" },
] as const;

/** The pages of full Odin that open in Simple mode. The board and Tasks are its own screen. */
const PAGES: { to: string; label: string }[] = [
	...MENU_PAGES,
	...SCHEDULE.map(({ id, label }) => ({ to: id, label })),
	// From a link or a search only.
	{ to: "/review", label: "Review" },
	{ to: "/sessions", label: "Past sessions" },
];

/** The page of full Odin at this address, or undefined for the tasks. */
export const simplePageAt = (pathname: string) =>
	PAGES.find(({ to }) => pathname === to || pathname.startsWith(`${to}/`));

/** In the place of a side menu: Settings, and the pages no single task owns. */
export function MoreMenu({ onWeek }: { onWeek: () => void }) {
	const navigate = useNavigate();
	const openInFull = useOpenInFull();
	const [open, setOpen] = useState(false);
	const pick = (go: () => void) => () => {
		setOpen(false);
		go();
	};
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger asChild>
				<Btn className="h-[22px] rounded-[6px] px-2 text-[11px]">
					<LuMenu className="size-3" aria-hidden />
					Menu
				</Btn>
			</PopoverTrigger>
			<PopoverContent align="end" className="w-80 p-1.5">
				<Entry
					Icon={SETTINGS_ITEM.Icon}
					label={SETTINGS_ITEM.label}
					says="Accounts, looks and shortcuts"
					onClick={pick(() => void navigate({ to: SETTINGS_ITEM.to }))}
				/>
				<Entry
					Icon={LuCalendarDays}
					label="Schedule"
					says="Your next 7 days, automations and nights"
					onClick={pick(onWeek)}
				/>
				{MENU_PAGES.map(({ to, label, Icon }) => (
					<Entry
						key={to}
						Icon={Icon}
						label={label}
						says={SAYS[to]}
						onClick={pick(() => void navigate({ to }))}
					/>
				))}
				<div className="my-1.5 border-t border-border" />
				<Entry
					Icon={LuPanelLeft}
					label="Full Odin"
					says="The Dev Board and the side menu"
					onClick={pick(() => openInFull())}
				/>
			</PopoverContent>
		</Popover>
	);
}

function Entry({
	Icon,
	label,
	says,
	onClick,
}: {
	Icon: IconType;
	label: string;
	says: string;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			aria-label={label}
			title={says}
			onClick={onClick}
			className="flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-1.5 text-left outline-none hover:bg-accent focus-visible:bg-accent"
		>
			<Icon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
			<span className="min-w-0">
				<span className="block text-[12px] font-semibold">{label}</span>
				<span className="block truncate text-[11px] text-muted-foreground">
					{says}
				</span>
			</span>
		</button>
	);
}
