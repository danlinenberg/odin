import { cn } from "@odin/ui/utils";
import { useState } from "react";
import { LuChevronRight, LuLink } from "react-icons/lu";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { openUrl } from "renderer/stores/in-app-browser";
import type { Pane } from "shared/tabs-types";
import { Inline } from "../board/AnswerItem";
import { claimOpened, jiraKey, linkKind, prPollMs } from "../board/brief";
import { ChecksChip, StateChip } from "../board/PrChips";
import { JiraChip, PrMenu } from "../board/SessionBrief";
import { usePaneMeta } from "../hooks/usePaneMeta";
import { taskLinks } from "./brief-links";

/**
 * What a started task is about, where it stands and its links, open until you
 * fold it. The words are written by Claude, so they are asked for only while
 * it is open.
 */
export function TaskBrief({
	pane,
	source,
}: {
	pane: Pane;
	source: string | null;
}) {
	const [open, setOpen] = useState(true);
	const sessionId =
		usePaneMeta((s) => s.sessionIdByPane[pane.id]) ?? pane.claudeSessionId;
	const added = usePaneMeta((s) => s.linksByPane[pane.id]);
	const hidden = usePaneMeta((s) => s.hiddenByPane[pane.id]);
	const names = usePaneMeta((s) => s.namesByPane[pane.id]);
	const { data: transcript } =
		electronTrpc.terminal.readClaudeTranscript.useQuery(
			{ sessionId: sessionId ?? "" },
			{ enabled: !!sessionId, retry: false, staleTime: 10_000 },
		);
	const {
		data: written,
		isLoading,
		error,
	} = electronTrpc.terminal.summarizeClaudeSession.useQuery(
		{ sessionId: sessionId ?? "" },
		{
			enabled: open && !!sessionId,
			retry: false,
			staleTime: 30_000,
			// It stays open while Claude works, so what it says has to keep up.
			refetchInterval: pane.status === "working" ? 60_000 : false,
		},
	);
	const messages = transcript?.links ?? transcript?.messages ?? [];
	const links = taskLinks({
		messages,
		launch: pane.odinBrief,
		added: added ?? [],
		names,
		skip: [source, ...(hidden ?? [])],
	});
	// Where each pull request and ticket stands, asked as the board's Brief does.
	const prUrls = links
		.filter(({ url }) => linkKind(url) === "pr")
		.map(({ url }) => url);
	const { data: prStates } = electronTrpc.terminal.pullRequestStates.useQuery(
		{ urls: prUrls },
		{
			enabled: open && prUrls.length > 0,
			retry: false,
			placeholderData: (previous) => previous,
			staleTime: 30_000,
			refetchOnWindowFocus: "always",
			refetchInterval: (query) =>
				prPollMs(claimOpened(messages, query.state.data)),
		},
	);
	const jiraKeys = links
		.map(({ url }) => jiraKey(url))
		.filter((key) => key !== null);
	const { data: jiraStates } = electronTrpc.work.jiraIssueStates.useQuery(
		{ keys: jiraKeys },
		{
			enabled: open && jiraKeys.length > 0,
			retry: false,
			staleTime: 30_000,
			refetchInterval: 60_000,
		},
	);
	if (!sessionId) return null;
	return (
		<>
			<button
				type="button"
				aria-expanded={open}
				onClick={() => setOpen(!open)}
				className="-mx-1.5 flex items-center gap-1.5 rounded-[6px] px-1.5 py-0.5 font-semibold outline-none hover:bg-secondary focus-visible:ring-2 focus-visible:ring-ring"
			>
				<LuChevronRight
					className={cn("size-3.5 transition-transform", open && "rotate-90")}
					aria-hidden
				/>
				Brief
				{links.length > 0 && (
					<span className="font-normal text-muted-foreground">
						{links.length === 1 ? "1 link" : `${links.length} links`}
					</span>
				)}
			</button>
			{open && (
				<section
					aria-label="Brief"
					className="max-h-48 min-w-0 basis-full cursor-text select-text space-y-3 overflow-y-auto leading-relaxed @min-[1060px]:max-h-none @min-[1060px]:basis-auto"
				>
					{isLoading ? (
						<p className="text-muted-foreground">Writing the brief…</p>
					) : (
						(error || !(written?.goal || written?.status)) && (
							<p className="text-muted-foreground">
								No brief could be written yet.
							</p>
						)
					)}
					{written?.goal && <Part name="Goal" text={written.goal} />}
					{written?.status && (
						<Part name="Where it stands" text={written.status} />
					)}
					{links.length > 0 && (
						<div>
							<h4 className={HEADING}>Links</h4>
							<ul className="space-y-1">
								{links.map(({ url, label }) => {
									const pr = prStates?.[url];
									const row = (
										<div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
											<button
												type="button"
												title={url}
												onClick={() => openUrl(url)}
												className="flex max-w-full items-center gap-1.5 text-left text-link outline-none hover:underline focus-visible:underline"
											>
												<LuLink className="size-3 shrink-0" aria-hidden />
												<span className="truncate">{label}</span>
											</button>
											<StateChip status={pr} />
											<ChecksChip status={pr ?? null} />
											<JiraChip status={jiraStates?.[jiraKey(url) ?? ""]} />
										</div>
									);
									return (
										<li key={url}>
											{linkKind(url) === "pr" ? (
												<PrMenu url={url} paneId={pane.id} status={pr}>
													{row}
												</PrMenu>
											) : (
												row
											)}
										</li>
									);
								})}
							</ul>
						</div>
					)}
				</section>
			)}
		</>
	);
}

export const HEADING = "mb-0.5 text-muted-foreground";

export const Part = ({ name, text }: { name: string; text: string }) => (
	<div>
		<h4 className={HEADING}>{name}</h4>
		<p dir="auto" className="break-words">
			<Inline text={text} />
		</p>
	</div>
);
