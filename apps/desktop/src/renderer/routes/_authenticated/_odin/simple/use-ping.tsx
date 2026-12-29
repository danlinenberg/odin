import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
} from "@odin/ui/dialog";
import { toast } from "@odin/ui/sonner";
import { useState } from "react";
import type { Pane } from "shared/tabs-types";
import { useSendToSession } from "../board/AnswerItem";
import { PingWhenForm } from "../board/PingWhenButton";
import {
	conditionPrompt,
	stopWatchPrompt,
	useReplyWatch,
	watchConditions,
} from "../components/ReplyWatch";
import type { SimpleRow } from "./use-simple-rows";

/** "Ping me when…" for a task's session, which opens again if it was closed. */
export function usePing() {
	const send = useSendToSession();
	const [asking, setAsking] = useState<{ pane: Pane; title: string } | null>(
		null,
	);
	const tell = (paneId: string, text: string, done: string) =>
		send(paneId, text)
			.then(() => toast.success(done))
			.catch((error) =>
				toast.error(error instanceof Error ? error.message : String(error)),
			);
	return {
		pingWhen: ({ pane, title }: SimpleRow) =>
			pane && setAsking({ pane, title }),
		stopPing: ({ pane, alive }: SimpleRow) => {
			if (!pane) return;
			const { watches, stopWatchFor } = useReplyWatch.getState();
			const conditions = watchConditions(watches, pane.id);
			stopWatchFor(pane.id);
			// A closed session has no checks left to cancel.
			if (alive && conditions.length)
				void tell(pane.id, stopWatchPrompt(conditions), "Stopped watching");
			else toast.success("Stopped watching");
		},
		pingDialog: (
			<Dialog open={!!asking} onOpenChange={(open) => !open && setAsking(null)}>
				<DialogContent className="max-w-sm">
					<DialogTitle className="text-[14px]">{asking?.title}</DialogTitle>
					<DialogDescription className="sr-only">
						Odin watches for it and tells you when it happens
					</DialogDescription>
					<PingWhenForm
						onWatch={(condition) => {
							if (!asking) return;
							const { pane, title } = asking;
							const id = useReplyWatch
								.getState()
								.watchFor(condition, title, pane.id);
							setAsking(null);
							void tell(
								pane.id,
								conditionPrompt(condition, id),
								"Odin pings you when it happens",
							);
						}}
					/>
				</DialogContent>
			</Dialog>
		),
	};
}
