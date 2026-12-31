import { electronTrpc } from "renderer/lib/electron-trpc";
import { PILL } from "../components/pill";
import { prPollMs } from "./brief";

/** GitHub's own colours, so merged/open/closed read without a legend. */
const STATE_CHIP: Record<string, { label: string; className: string }> = {
	MERGED: { label: "merged", className: PILL.brand },
	OPEN: { label: "open", className: PILL.success },
	APPROVED: { label: "approved", className: PILL.success },
	DRAFT: { label: "draft", className: "bg-secondary text-muted-foreground" },
	CLOSED: { label: "closed", className: PILL.danger },
};

export function Chip({
	label,
	className,
	title,
}: {
	label: string;
	className: string;
	title?: string;
}) {
	return (
		<span
			title={title}
			className={`inline-block max-w-[130px] shrink-0 truncate rounded-[4px] px-[5px] align-bottom text-[10px] font-medium ${className}`}
		>
			{label}
		</span>
	);
}

export function StateChip({
	status,
}: {
	status:
		| {
				state: string | null;
				isDraft?: boolean;
				approved?: boolean;
				conflicting?: boolean;
				base?: string | null;
		  }
		| null
		| undefined;
}) {
	// An open PR that can't merge says so on its own row: right-click fixes it.
	if (status?.state === "OPEN" && status.conflicting)
		return (
			<Chip
				title={`Conflicts with ${status.base ?? "its base"} - right-click to have the session fix them`}
				label="conflicts"
				className={PILL.danger}
			/>
		);
	// No chip while the lookup is in flight, or when gh couldn't answer.
	// isDraft is optional: a main process older than the renderer won't send it.
	const state =
		status?.state !== "OPEN"
			? status?.state
			: status.isDraft
				? "DRAFT"
				: status.approved
					? "APPROVED"
					: "OPEN";
	const chip = state ? STATE_CHIP[state] : undefined;
	if (!chip) return null;
	return <Chip label={chip.label} className={chip.className} />;
}

/**
 * CI in one word, so "did Bugbot finish?" stops being a trip to the browser.
 * While something is running it names the check rather than counting them -
 * one pending check is the whole answer, and it's usually the bot.
 */
export function ChecksChip({
	status,
}: {
	status: {
		state: string | null;
		pending: string[];
		awaiting?: string[];
		failed: string[];
		passed: number;
	} | null;
}) {
	// CI only matters while the PR can still change - merged/closed is final.
	if (!status || status.state !== "OPEN") return null;
	const { pending, awaiting = [], failed, passed } = status;
	if (pending.length > 0) {
		return (
			<Chip
				title={pending.join("\n")}
				label={
					pending.length === 1 ? `${pending[0]}…` : `${pending.length} running…`
				}
				className={PILL.attention}
			/>
		);
	}
	if (failed.length > 0) {
		return (
			<Chip
				title={failed.join("\n")}
				label={failed.length === 1 ? `✗ ${failed[0]}` : `✗ ${failed.length}`}
				className={PILL.danger}
			/>
		);
	}
	if (awaiting.length > 0) {
		return (
			<Chip
				title={awaiting.join("\n")}
				label="awaiting apply"
				className={PILL.attention}
			/>
		);
	}
	// Nothing ran (no CI on this repo) is not the same as everything passed.
	if (passed === 0) return null;
	return <Chip label={`✓ ${passed}`} className={PILL.success} />;
}

/** The state and checks of a PR linked inside the brief's text. */
export function PrLinkChips({ url }: { url: string }) {
	const { data } = electronTrpc.terminal.pullRequestStates.useQuery(
		{ urls: [url] },
		{
			retry: false,
			staleTime: 30_000,
			refetchOnWindowFocus: "always",
			refetchInterval: (query) => prPollMs(query.state.data),
		},
	);
	const status = data?.[url];
	if (!status) return null;
	return (
		<span className="ml-1 inline-flex gap-1 align-bottom">
			<StateChip status={status} />
			<ChecksChip status={status} />
		</span>
	);
}
