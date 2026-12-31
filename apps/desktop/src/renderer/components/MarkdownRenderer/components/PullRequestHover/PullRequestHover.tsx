import {
	HoverCard,
	HoverCardContent,
	HoverCardTrigger,
} from "@odin/ui/hover-card";
import { type ReactElement, useState } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { agoLabel } from "renderer/routes/_authenticated/_odin/sessions/row-labels";

/** The PR a link opens, without the tab or comment it points at. */
const PR_LINK = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+(?![\w-])/;

/** A link to a GitHub pull request says what the PR is when you hover it; any other link stays as it is. */
export function PullRequestHover({
	href,
	children,
}: {
	href: string | undefined;
	children: ReactElement;
}) {
	const [open, setOpen] = useState(false);
	const url = href && PR_LINK.exec(href)?.[0];
	if (!url) return children;
	return (
		<HoverCard
			open={open}
			onOpenChange={setOpen}
			openDelay={300}
			closeDelay={80}
		>
			<HoverCardTrigger
				asChild
				// A clicked link keeps the focus: coming back to the window would open the card with no pointer on it.
				onFocus={(event) => {
					if (!event.currentTarget.matches(":focus-visible"))
						event.preventDefault();
				}}
			>
				{children}
			</HoverCardTrigger>
			{/* Mounted while open only, so a PR is looked up when you hover it. */}
			{open && <PullRequestCard url={url} />}
		</HoverCard>
	);
}

/** Nothing until GitHub answers, and nothing when no account can see the PR. */
function PullRequestCard({ url }: { url: string }) {
	const { data } = electronTrpc.terminal.pullRequestStates.useQuery(
		{ urls: [url] },
		{ retry: false, staleTime: 30_000 },
	);
	const pr = data?.[url];
	if (!pr) return null;
	const [, repo, number] = /([\w.-]+)\/pull\/(\d+)$/.exec(url) ?? [];
	const state = pr.isDraft && pr.state === "OPEN" ? "DRAFT" : pr.state;
	return (
		<HoverCardContent
			align="start"
			className="flex w-[380px] cursor-text select-text flex-col gap-1.5 border-input bg-secondary p-3 text-[12px] leading-relaxed"
		>
			<div className="text-muted-foreground">
				{repo} #{number} ·{" "}
				<span className="font-medium text-foreground">
					{state[0] + state.slice(1).toLowerCase()}
				</span>
			</div>
			<div dir="auto" className="text-[13px] font-semibold text-foreground">
				{pr.title}
			</div>
			<div className="text-muted-foreground">
				{[
					pr.author && `by ${pr.author}`,
					pr.createdAt && `opened ${agoLabel(Date.parse(pr.createdAt))}`,
					pr.mergedAt && `merged ${agoLabel(Date.parse(pr.mergedAt))}`,
				]
					.filter(Boolean)
					.join(" · ")}
			</div>
			{pr.summary && (
				<div
					dir="auto"
					className="line-clamp-4 whitespace-pre-wrap break-words text-soft-foreground"
				>
					{pr.summary}
				</div>
			)}
		</HoverCardContent>
	);
}
