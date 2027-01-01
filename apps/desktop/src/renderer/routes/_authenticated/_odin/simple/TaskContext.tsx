import { cn } from "@odin/ui/utils";
import { useEffect, useState } from "react";
import { LuChevronRight, LuPaperclip } from "react-icons/lu";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { formatRelativeTime } from "renderer/lib/formatRelativeTime";
import { openUrl } from "renderer/stores/in-app-browser";
import type { AllItem } from "../all/all-items";
import { Linked } from "../all/TaskDetails";
import { useTaskMeta } from "../all/task-meta";
import { useTeammate } from "../components/PersonChip";
import { Face } from "../components/TeammateFaces";
import { Pictures } from "./Pictures";
import { Part } from "./TaskBrief";
import { contextText, shownFacts, worthBrief } from "./task-context";
import type { SimpleRow } from "./use-simple-rows";

/** On screen this long before Slack and Claude are asked: clicking through the list asks for nothing. */
const DWELL_MS = 700;
const KEEP = {
	retry: false,
	staleTime: 10 * 60_000,
	gcTime: 6 * 60 * 60_000,
	refetchOnWindowFocus: false,
} as const;

export type TaskContext = ReturnType<typeof useTaskContext>;

/**
 * What a task is about beyond its own line: the Slack conversation around it
 * and, until a session has a brief of its own, one written from what is known.
 */
export function useTaskContext(row: SimpleRow) {
	const { item, key } = row;
	const fresh = !row.pane && !row.closed;
	const [settled, setSettled] = useState<string | null>(null);
	useEffect(() => {
		const timer = setTimeout(() => setSettled(key), DWELL_MS);
		return () => clearTimeout(timer);
	}, [key]);
	// A started task has its session to read; its conversation waits for a click.
	const [asked, setAsked] = useState<string | null>(null);
	const open = fresh || asked === key;

	const slackId = item?.source === "Slack" ? item.launch.pageId : undefined;
	const conversation = electronTrpc.slack.conversation.useQuery(
		{ id: slackId ?? "" },
		{ ...KEEP, enabled: !!slackId && open && settled === key },
	);
	const notes = useTaskMeta((s) => s.notes[key]);
	const messages = conversation.data?.messages ?? [];
	const text = item ? contextText(item, messages, notes) : "";
	const brief = fresh && !!item && worthBrief(text, messages.length);
	const about = electronTrpc.backlogReview.about.useQuery(
		{ title: item?.title ?? "", source: item?.source ?? "", text },
		{
			...KEEP,
			enabled: brief && settled === key && (!slackId || conversation.isFetched),
		},
	);
	return {
		slackId,
		open,
		ask: () => setAsked(key),
		conversation,
		notes,
		/** Null when the task's own words already say it all. */
		about: brief ? about : null,
	};
}

/** The task's brief, in the place its session's Brief takes once it starts. */
export function AboutTask({
	context: { about, notes },
}: {
	context: TaskContext;
}) {
	if (!about && !notes) return null;
	const { data, error } = about ?? {};
	return (
		<section
			aria-label="Brief"
			className="max-h-48 min-w-0 basis-full cursor-text select-text space-y-3 overflow-y-auto leading-relaxed @min-[1060px]:max-h-none @min-[1060px]:basis-auto @min-[1060px]:border-t @min-[1060px]:border-border @min-[1060px]:pt-3"
		>
			{about && !data && (
				<p className="text-muted-foreground">
					{error ? "No brief could be written." : "Writing the brief…"}
				</p>
			)}
			{data?.about && <Part name="What it is about" text={data.about} />}
			{data?.ask && <Part name="What is asked of you" text={data.ask} />}
			{data?.status && <Part name="Where it stands" text={data.status} />}
			{notes && <Part name="Your notes" text={notes} />}
		</section>
	);
}

/** What the task's own app knows about it, and the other apps it is in. */
export function SourceFacts({ item }: { item: AllItem }) {
	return (
		<>
			{shownFacts(item).map(([name, value]) => (
				<div
					key={name}
					className="flex min-w-0 items-baseline gap-1.5 @min-[1060px]:justify-between @min-[1060px]:gap-4"
				>
					<dt className="shrink-0 text-muted-foreground">{name}</dt>
					<dd
						dir="auto"
						className="line-clamp-3 min-w-0 cursor-text select-text break-words font-medium @min-[1060px]:text-right"
					>
						<Linked text={value} />
					</dd>
				</div>
			))}
			{item.also?.map((copy) => (
				<div
					key={copy.key}
					className="flex min-w-0 items-baseline gap-1.5 @min-[1060px]:justify-between @min-[1060px]:gap-4"
				>
					<dt className="shrink-0 text-muted-foreground">
						Also in {copy.source}
					</dt>
					<dd className="min-w-0 font-medium">
						{copy.url ? (
							<button
								type="button"
								title={copy.title}
								onClick={() => copy.url && openUrl(copy.url)}
								className="block max-w-full truncate text-link outline-none hover:underline focus-visible:underline"
							>
								{copy.title}
							</button>
						) : (
							<span className="block truncate">{copy.title}</span>
						)}
					</dd>
				</div>
			))}
		</>
	);
}

/** The messages around the one the task was made from. */
export function Conversation({
	context: { slackId, open, ask, conversation },
	url,
}: {
	context: TaskContext;
	url: string | null;
}) {
	const [folded, setFolded] = useState(false);
	if (!slackId) return null;
	const { data, isFetching, isFetched, refetch } = conversation;
	const messages = data?.messages ?? [];
	const shown = open && !folded;
	// Only the message above.
	if (data && messages.length <= 1) return null;
	return (
		<div className="mt-3">
			<button
				type="button"
				data-unfolds
				aria-expanded={shown}
				onClick={() => {
					if (!open) ask();
					else setFolded(!folded);
				}}
				className="-mx-1.5 flex items-center gap-1.5 rounded-[6px] px-1.5 py-0.5 text-[12px] font-semibold outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring"
			>
				<LuChevronRight
					className={cn("size-3.5 transition-transform", shown && "rotate-90")}
					aria-hidden
				/>
				The conversation
				{messages.length > 0 && (
					<span className="font-normal text-muted-foreground">
						{messages.length + (data?.skipped ?? 0)} messages
					</span>
				)}
			</button>
			{shown && !data && (
				<p className="mt-1 text-[12px] text-muted-foreground">
					{isFetching || !isFetched ? (
						"Reading it from Slack…"
					) : (
						<>
							Slack did not show it.{" "}
							<button
								type="button"
								onClick={() => void refetch()}
								className="font-semibold outline-none hover:text-foreground focus-visible:underline"
							>
								Try again
							</button>
						</>
					)}
				</p>
			)}
			{shown && messages.length > 0 && (
				<div className="mt-1 max-h-[420px] overflow-y-auto rounded-lg bg-background p-1.5">
					<ol>
						{messages.map((message) => (
							<Message key={message.ts} {...message} />
						))}
					</ol>
					{!!data?.skipped && (
						<button
							type="button"
							onClick={() => url && openUrl(url)}
							className="px-1.5 py-1 text-[12px] text-muted-foreground outline-none hover:text-foreground focus-visible:underline"
						>
							{data.skipped} more in Slack
						</button>
					)}
				</div>
			)}
		</div>
	);
}

type ShownMessage = NonNullable<
	TaskContext["conversation"]["data"]
>["messages"][number];

function Message({ ts, who, me, queued, text, files, images }: ShownMessage) {
	const photo = useTeammate(who)?.photo;
	return (
		<li
			className={cn(
				"flex gap-2 rounded-[6px] px-1.5 py-1.5 text-[13px] leading-relaxed",
				queued && "bg-secondary",
			)}
		>
			<Face name={who} photo={photo} className="mt-0.5 size-5" />
			<div className="min-w-0 flex-1">
				<p className="flex flex-wrap items-baseline gap-x-2 text-[12px]">
					<span className="font-medium">{me ? "You" : who}</span>
					<span className="text-muted-foreground">
						{formatRelativeTime(Number(ts) * 1000)}
						{queued && ", this task"}
					</span>
				</p>
				{text && (
					<p
						dir="auto"
						className="cursor-text select-text whitespace-pre-wrap break-words"
					>
						<Linked text={text} />
					</p>
				)}
				<Pictures images={images} />
				{files.length > 0 && (
					<p className="mb-0.5 flex items-center gap-1 text-[12px] text-muted-foreground">
						<LuPaperclip className="size-3 shrink-0" aria-hidden />
						{files.join(", ")}
					</p>
				)}
			</div>
		</li>
	);
}
