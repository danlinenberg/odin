import { createFileRoute } from "@tanstack/react-router";
import { ConnectNotice } from "renderer/components/ConnectProvider/ConnectProvider";
import { useBulkTicks } from "../all/BulkBar";
import {
	TABLE_LIST,
	TaskRow,
	TaskTableHeader,
	useTaskRows,
} from "../all/TaskTable";
import { useFeedItems } from "../all/use-all-items";
import { FeedHeader, SyncButton } from "../components/FeedChrome";
import { FeedError } from "../components/FeedError";
import { useDone } from "../hooks/useDone";
import { useOdinFeeds } from "../hooks/useOdinFeeds";

export const Route = createFileRoute("/_authenticated/_odin/clickup/")({
	component: ClickupPage,
});

/**
 * Open ClickUp tasks assigned to me. Open takes you to the task; Done takes
 * the row out of Odin and closes the task in ClickUp (useDone).
 */
function ClickupPage() {
	const { clickup, workConfig, syncAll, syncingFeeds } = useOdinFeeds();
	const { isDone } = useDone();
	const rows = (clickup.data?.tasks ?? []).filter(
		(task) => !isDone({ key: `clickup:${task.id}`, url: task.url }),
	);
	const items = useFeedItems({ clickup: rows });
	const taskRows = useTaskRows();
	const now = Date.now();

	// Ticked rows, for acting on many at once - the same bar as All's.
	const ticks = useBulkTicks(
		rows.flatMap((task) => items.get(`clickup:${task.id}`) ?? []),
		taskRows,
	);
	return (
		<div className="flex h-full flex-col">
			<FeedHeader>
				<div className="ml-auto flex items-center gap-2.5">
					<SyncButton syncing={syncingFeeds} onClick={() => void syncAll()} />
				</div>
			</FeedHeader>

			<div className={TABLE_LIST}>
				{workConfig && !workConfig.hasClickup && (
					<ConnectNotice
						provider="clickup"
						text="ClickUp isn't connected - add a personal token to see your tasks."
					/>
				)}
				{clickup.error?.data?.code === "UNAUTHORIZED" ? (
					<ConnectNotice
						provider="clickup"
						text="ClickUp rejected the token - it was revoked or changed. Paste a new one."
					/>
				) : (
					<FeedError error={clickup.error} />
				)}
				{clickup.data && rows.length === 0 && (
					<div className="px-2 py-8 text-center text-xs text-muted-foreground">
						No open ClickUp tasks 🎉
					</div>
				)}
				{rows.length > 0 && <TaskTableHeader />}
				{ticks.bar}
				{rows.map((task) => {
					const item = items.get(`clickup:${task.id}`);
					return (
						item && (
							<TaskRow
								{...ticks.rowProps(item)}
								key={item.key}
								item={item}
								rows={taskRows}
								now={now}
							/>
						)
					);
				})}
			</div>
		</div>
	);
}
