import {
	ContextMenuItem,
	ContextMenuLabel,
	ContextMenuSeparator,
	ContextMenuSub,
	ContextMenuSubContent,
	ContextMenuSubTrigger,
} from "@odin/ui/context-menu";
import type { ReactNode } from "react";
import { openUrl } from "renderer/stores/in-app-browser";
import { DropRuleMenu } from "../all/DropRuleMenu";
import { useManualMerges } from "../all/manual-merges";
import type { TaskRows } from "../all/TaskTable";
import { useReplyWatch, watchConditions } from "../components/ReplyWatch";
import { ProjectMenuItems } from "../projects/ProjectMenuItems";
import { startTask } from "./start-task";
import { canMerge, type RowActions, WAIT_DAYS } from "./use-row-actions";
import type { SimpleRow } from "./use-simple-rows";

const ITEM = "text-[12px]";

/** For a pick that opens something: once the closing menu has given the focus back, which would close it. */
const afterClose = (open: () => void) => () => void setTimeout(open, 200);

/** Right-click a task: what its page can do, without opening it. */
export function RowMenu({
	row,
	tasks,
	actions,
	picked,
	onOpen,
	onWhen,
	onPicked,
	children,
}: {
	row: SimpleRow;
	tasks: TaskRows;
	actions: RowActions;
	/** The ticked rows, when this is one of several. */
	picked: SimpleRow[] | null;
	onOpen: () => void;
	/** Opens the row's own When menu. */
	onWhen: () => void;
	/** Acts on the ticked rows, and unticks them. */
	onPicked: (act: (rows: SimpleRow[]) => void) => () => void;
	children: ReactNode;
}) {
	return (
		<DropRuleMenu
			// "Tasks like this from now on" is for what other apps send.
			item={picked || row.source === "Tasks" ? undefined : row.item}
			foldDrops
			actions={
				picked ? (
					<PickedItems rows={picked} actions={actions} onPicked={onPicked} />
				) : (
					<RowItems
						row={row}
						tasks={tasks}
						actions={actions}
						onOpen={onOpen}
						onWhen={onWhen}
					/>
				)
			}
		>
			{children}
		</DropRuleMenu>
	);
}

function RowItems({
	row,
	tasks,
	actions,
	onOpen,
	onWhen,
}: {
	row: SimpleRow;
	tasks: TaskRows;
	actions: RowActions;
	onOpen: () => void;
	onWhen: () => void;
}) {
	const { item, pane, url } = row;
	const isWatching = useReplyWatch(
		(s) => !!pane && watchConditions(s.watches, pane.id).length > 0,
	);
	return (
		<>
			{item && !pane && (
				<ContextMenuItem
					disabled={tasks.isLaunching}
					onSelect={() => {
						onOpen();
						void startTask(row, tasks, {
							autopilot: false,
							onHost: undefined,
						});
					}}
					className={ITEM}
				>
					Start task
				</ContextMenuItem>
			)}
			<ContextMenuItem onSelect={() => actions.done([row])} className={ITEM}>
				Mark as done
			</ContextMenuItem>
			<ContextMenuItem
				onSelect={() => actions.star([row], !row.starred)}
				className={ITEM}
			>
				{row.starred ? "Unstar" : "Star"}
			</ContextMenuItem>
			{url && (
				<ContextMenuItem onSelect={() => openUrl(url)} className={ITEM}>
					Open in {row.source}
				</ContextMenuItem>
			)}
			<ContextMenuSeparator />
			<ContextMenuItem onSelect={afterClose(onWhen)} className={ITEM}>
				When...
			</ContextMenuItem>
			{item && (
				<ContextMenuSub>
					<ContextMenuSubTrigger className={ITEM}>
						{row.waitingOn
							? `Waiting on ${row.waitingOn}`
							: "Waiting on someone else"}
					</ContextMenuSubTrigger>
					<ContextMenuSubContent>
						{WAIT_DAYS.map(({ days, label }) => (
							<ContextMenuItem
								key={days}
								onSelect={() => actions.wait([row], days)}
								className={ITEM}
							>
								Back to me {label}
							</ContextMenuItem>
						))}
						{row.waitingOn && (
							<ContextMenuItem
								onSelect={() => actions.setWhen([row], "today")}
								className={ITEM}
							>
								Stop waiting
							</ContextMenuItem>
						)}
					</ContextMenuSubContent>
				</ContextMenuSub>
			)}
			{pane && (
				<ContextMenuItem
					onSelect={afterClose(() =>
						isWatching ? actions.stopPing(row) : actions.pingWhen(row),
					)}
					className={ITEM}
				>
					{isWatching ? "Stop watching" : "Ping me when..."}
				</ContextMenuItem>
			)}
			{item && <ProjectMenuItems keys={[row.key]} />}
			<ContextMenuSeparator />
			{item?.merged && (
				<ContextMenuItem
					onSelect={() => useManualMerges.getState().split(row.key)}
					className={ITEM}
				>
					Split merged tasks
				</ContextMenuItem>
			)}
			<ContextMenuItem
				onSelect={() => actions.notNeeded([row])}
				className={ITEM}
			>
				Not needed
			</ContextMenuItem>
		</>
	);
}

/** The bar under the list, for the ticked rows. */
function PickedItems({
	rows,
	actions,
	onPicked,
}: {
	rows: SimpleRow[];
	actions: RowActions;
	onPicked: (act: (rows: SimpleRow[]) => void) => () => void;
}) {
	return (
		<>
			<ContextMenuLabel className="text-[11px] text-muted-foreground">
				{rows.length} picked
			</ContextMenuLabel>
			<ContextMenuItem onSelect={onPicked(actions.done)} className={ITEM}>
				Mark as done
			</ContextMenuItem>
			<ContextMenuItem
				onSelect={onPicked((list) => actions.setWhen(list, "later"))}
				className={ITEM}
			>
				Later
			</ContextMenuItem>
			{canMerge(rows) && (
				<ContextMenuItem onSelect={onPicked(actions.merge)} className={ITEM}>
					Merge into one
				</ContextMenuItem>
			)}
			<ContextMenuItem onSelect={onPicked(actions.notNeeded)} className={ITEM}>
				Not needed
			</ContextMenuItem>
		</>
	);
}
