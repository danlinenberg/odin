import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { ConnectNotice } from "renderer/components/ConnectProvider/ConnectProvider";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { upcomingMeetings } from "../all/all-items";
import {
	TABLE_LIST,
	TaskRow,
	TaskTableHeader,
	useTaskRows,
} from "../all/TaskTable";
import { useFeedItems } from "../all/use-all-items";
import { FeedHeader, FeedSearch, SyncButton } from "../components/FeedChrome";
import { FeedError } from "../components/FeedError";
import { useDone } from "../hooks/useDone";
import { useOdinFeeds } from "../hooks/useOdinFeeds";

/** Today and tomorrow: what the feed every screen shares holds. */
const FEED_DAYS = 2;
/** How far a search looks ahead. */
const SEARCH_DAYS = 30;
/** What one Show more adds. */
const MORE_DAYS = 7;

export const Route = createFileRoute("/_authenticated/_odin/calendar/")({
	component: CalendarPage,
});

/**
 * Meetings from now to the end of tomorrow, soonest first - each one a thing
 * to prepare for. Read-only: Open joins the call, Done takes the meeting out
 * of Odin (not the calendar), and Start task preps it from the agenda.
 * Show more reaches a week further each click and the search looks through
 * the next month, by name or by who is in it. Only this tab asks for those
 * days: Today, Tasks and the tab's count keep today and tomorrow.
 */
function CalendarPage() {
	const { meetings: feed, workConfig, syncAll, syncingFeeds } = useOdinFeeds();
	const [days, setDays] = useState(FEED_DAYS);
	const [search, setSearch] = useState("");
	const needle = search.trim().toLowerCase();
	const wanted = needle ? Math.max(days, SEARCH_DAYS) : days;
	const further = electronTrpc.work.myMeetings.useQuery(
		{ days: wanted },
		{
			enabled: workConfig?.hasCalendar === true && wanted > FEED_DAYS,
			staleTime: 300_000,
			placeholderData: (prev) => prev,
		},
	);
	const meetings = wanted > FEED_DAYS ? further : feed;
	const { isDone } = useDone();
	const now = Date.now();
	const rows = upcomingMeetings(meetings.data?.meetings ?? [], now).filter(
		(meeting) =>
			!isDone({ key: `meeting:${meeting.id}`, url: meeting.joinUrl }) &&
			(!needle ||
				[meeting.title, meeting.organizer, ...meeting.attendees].some((text) =>
					text?.toLowerCase().includes(needle),
				)),
	);
	const items = useFeedItems({ meetings: rows });
	const taskRows = useTaskRows();

	return (
		<div className="flex h-full flex-col">
			<FeedHeader>
				<div className="ml-auto flex items-center gap-2.5">
					<FeedSearch
						value={search}
						onChange={setSearch}
						placeholder="Search meetings"
					/>
					<SyncButton
						syncing={
							further.isFetching ? [...syncingFeeds, "Calendar"] : syncingFeeds
						}
						onClick={() => {
							void syncAll();
							if (wanted > FEED_DAYS) void further.refetch();
						}}
					/>
				</div>
			</FeedHeader>

			<div className={TABLE_LIST}>
				{workConfig && !workConfig.hasCalendar && (
					<ConnectNotice
						provider="calendar"
						text="Your calendar isn't connected - connect it to see today's and tomorrow's meetings."
					/>
				)}
				{meetings.error?.data?.code === "UNAUTHORIZED" ? (
					<ConnectNotice
						provider="calendar"
						text="The calendar refused its address - it was reset or removed. Paste the new one."
					/>
				) : (
					<FeedError error={meetings.error} />
				)}
				{meetings.data && rows.length === 0 && (
					<div className="px-2 py-8 text-center text-xs text-muted-foreground">
						{needle
							? `No meeting in the next ${wanted} days matches your search`
							: wanted > FEED_DAYS
								? `No more meetings in the next ${wanted} days 🎉`
								: "No more meetings today or tomorrow 🎉"}
					</div>
				)}
				{rows.length > 0 && <TaskTableHeader date="When" />}
				{rows.map((meeting) => {
					const item = items.get(`meeting:${meeting.id}`);
					return (
						item && (
							<TaskRow key={item.key} item={item} rows={taskRows} now={now} />
						)
					);
				})}
				{workConfig?.hasCalendar && !needle && days + MORE_DAYS <= 90 && (
					<button
						type="button"
						disabled={further.isFetching}
						onClick={() => setDays(days + MORE_DAYS)}
						className="mx-auto my-3 block text-[12px] font-medium text-primary hover:underline disabled:opacity-50"
					>
						{further.isFetching ? "Loading…" : `Show ${MORE_DAYS} more days`}
					</button>
				)}
			</div>
		</div>
	);
}
