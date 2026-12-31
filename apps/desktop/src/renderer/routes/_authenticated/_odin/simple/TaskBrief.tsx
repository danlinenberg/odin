import { cn } from "@odin/ui/utils";
import { useState } from "react";
import { LuChevronRight } from "react-icons/lu";
import { electronTrpc } from "renderer/lib/electron-trpc";
import type { Pane } from "shared/tabs-types";
import { Inline } from "../board/AnswerItem";
import { Section, useBriefLinks } from "../board/SessionBrief";
import { usePaneMeta } from "../hooks/usePaneMeta";

/**
 * What a started task is about, where it stands and its links, open until you
 * fold it. The words are written by Claude, so they are asked for only while
 * it is open.
 */
export function TaskBrief({ pane }: { pane: Pane }) {
	const [open, setOpen] = useState(true);
	const sessionId =
		usePaneMeta((s) => s.sessionIdByPane[pane.id]) ?? pane.claudeSessionId;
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
	const { resources, conflictNote, hiddenFold, count } = useBriefLinks({
		paneId: pane.id,
		launch: pane.odinBrief,
		transcript,
		open,
	});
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
				{count > 0 && (
					<span className="font-normal text-muted-foreground">
						{count === 1 ? "1 link" : `${count} links`}
					</span>
				)}
			</button>
			{open && (
				<section
					aria-label="Brief"
					className="max-h-48 min-w-0 basis-full cursor-text select-text space-y-3 overflow-y-auto leading-relaxed @min-[1060px]:max-h-none @min-[1060px]:basis-auto"
				>
					{conflictNote}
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
					{resources}
					{hiddenFold}
				</section>
			)}
		</>
	);
}

export const Part = ({ name, text }: { name: string; text: string }) => (
	<Section label={name}>
		<p dir="auto">
			<Inline text={text} />
		</p>
	</Section>
);
