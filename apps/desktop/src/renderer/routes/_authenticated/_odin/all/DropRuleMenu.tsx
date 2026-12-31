import {
	ContextMenu,
	ContextMenuContent,
	ContextMenuItem,
	ContextMenuLabel,
	ContextMenuSeparator,
	ContextMenuSub,
	ContextMenuSubContent,
	ContextMenuSubTrigger,
	ContextMenuTrigger,
} from "@odin/ui/context-menu";
import { toast } from "@odin/ui/sonner";
import type { ReactNode } from "react";
import { electronTrpcClient } from "renderer/lib/trpc-client";
import { useDoneStore } from "renderer/stores/done";
import type { AllItem } from "./all-items";
import { type DropRule, ruleLabel, rulesFor, useDropRules } from "./drop-rules";
import { dayAfter, useTaskMeta } from "./task-meta";

/** The quick waits on the right-click menu; any other day is in the side panel. */
export const WAITS: { days: number; label: string }[] = [
	{ days: 1, label: "Back on Up next tomorrow" },
	{ days: 3, label: "Back on Up next in 3 days" },
	{ days: 7, label: "Back on Up next in a week" },
];

/**
 * Right-click a row: park it as waiting on someone else, or drop every task
 * like it, now and as new ones arrive.
 */
export function DropRuleMenu({
	item,
	actions,
	foldDrops = false,
	children,
}: {
	/** Unset when the row isn't in any feed any more: only `actions`, or no menu. */
	item: AllItem | undefined;
	/**
	 * A task row's own actions (TaskRowMenu), in place of the wait items:
	 * they carry the waits themselves, for one row or every ticked one.
	 */
	actions?: ReactNode;
	/** The drop choices behind one line. */
	foldDrops?: boolean;
	children: ReactNode;
}) {
	const waiting = useTaskMeta((s) => (item ? s.waiting[item.key] : undefined));
	if (!item && !actions) return children;
	const choices = item ? rulesFor(item) : [];
	// Mail: the sender's address is junk from now on, and the junk filter
	// takes the mail as an example for look-alikes from other senders.
	const ignoreLikeThis = () => {
		if (!item) return;
		const sender = item.details.find(([label]) => label === "From")?.[1];
		electronTrpcClient.work.ignoreEmail
			.mutate({
				from: item.person,
				fromEmail: sender?.includes("@") ? sender : null,
				subject: item.title,
			})
			.then(
				() =>
					toast.success("Ignoring mail like this", {
						description: "Its sender is junk now, and similar mail with it",
					}),
				(error: Error) => toast.error(`Couldn't ignore it: ${error.message}`),
			);
		useDoneStore.getState().setDone(item.key, {
			title: item.title,
			source: item.source,
			url: item.url,
		});
	};
	const pick = (rule: DropRule) => {
		const { add, remove } = useDropRules.getState();
		add(rule);
		toast.success(`Dropping ${rule.source} tasks ${ruleLabel(rule)}`, {
			description: "Remove it from Filter on Tasks",
			action: { label: "Undo", onClick: () => remove(rule) },
		});
	};
	const hasDrops = item?.source === "Email" || choices.length > 0;
	const drops = (
		<>
			{item?.source === "Email" && (
				<>
					<ContextMenuItem onSelect={ignoreLikeThis} className="text-[12px]">
						Ignore mail like this
					</ContextMenuItem>
					<ContextMenuSeparator />
				</>
			)}
			{choices.length > 0 && (
				<ContextMenuLabel className="text-[11px] text-muted-foreground">
					Drop {item?.source} tasks like this from now on
				</ContextMenuLabel>
			)}
			{choices.map((rule) => (
				<ContextMenuItem
					key={rule.field}
					onSelect={() => pick(rule)}
					className="text-[12px]"
				>
					<span className="truncate">{ruleLabel(rule)}</span>
				</ContextMenuItem>
			))}
		</>
	);
	return (
		<ContextMenu>
			<ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
			<ContextMenuContent className="w-[320px]">
				{actions ? (
					actions
				) : !item ? null : waiting ? (
					<ContextMenuItem
						onSelect={() => useTaskMeta.getState().unwait(item.key, true)}
						className="text-[12px]"
					>
						Stop waiting - back on top of Up next
					</ContextMenuItem>
				) : (
					<>
						<ContextMenuLabel className="text-[11px] text-muted-foreground">
							Waiting on someone else
						</ContextMenuLabel>
						{WAITS.map(({ days, label }) => (
							<ContextMenuItem
								key={days}
								onSelect={() =>
									useTaskMeta
										.getState()
										.wait(item.key, "", dayAfter(Date.now(), days), item.title)
								}
								className="text-[12px]"
							>
								{label}
							</ContextMenuItem>
						))}
					</>
				)}
				{hasDrops && !foldDrops && <ContextMenuSeparator />}
				{!hasDrops ? null : foldDrops ? (
					<ContextMenuSub>
						<ContextMenuSubTrigger className="text-[12px]">
							Drop tasks like this
						</ContextMenuSubTrigger>
						<ContextMenuSubContent className="w-[320px]">
							{drops}
						</ContextMenuSubContent>
					</ContextMenuSub>
				) : (
					drops
				)}
			</ContextMenuContent>
		</ContextMenu>
	);
}
