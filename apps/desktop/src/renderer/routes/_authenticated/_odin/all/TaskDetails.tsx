import { cn } from "@odin/ui/utils";
import type { ReactNode } from "react";
import { MarkdownRenderer } from "renderer/components/MarkdownRenderer";
import { emojify } from "renderer/lib/emoji";
import { openUrl } from "renderer/stores/in-app-browser";
import { FEED_TABS } from "../components/feed-counts";
import { COMPACT_MARKDOWN } from "../components/TranscriptView";
import type { AllItem } from "./all-items";

export function cleanTitle(title: string): string {
	return title.replace(/[*~]/g, "").replace(/\s+/g, " ").trim();
}

const URL_RE = /https?:\/\/[^\s<>"']+[^\s<>"'.,;:!?)\]]/g;

/** Text with every URL in it a link that opens where links open in Odin. */
export function Linked({ text }: { text: string }) {
	const parts: ReactNode[] = [];
	let last = 0;
	for (const match of text.matchAll(URL_RE)) {
		const url = match[0];
		parts.push(emojify(text.slice(last, match.index)));
		parts.push(
			<a
				key={match.index}
				href={url}
				onClick={(e) => {
					e.preventDefault();
					e.stopPropagation();
					openUrl(url);
				}}
				className="break-all text-link hover:underline"
			>
				{url}
			</a>,
		);
		last = match.index + url.length;
	}
	parts.push(emojify(text.slice(last)));
	return <>{parts}</>;
}

/** The sources that write in markdown. The rest send plain text, where a parser would eat tags and asterisks. */
const MARKDOWN_SOURCES = new Set(["GitHub", "Tasks"]);

const ICON = Object.fromEntries(FEED_TABS.map(({ to, Icon }) => [to, Icon]));

/**
 * A task in full - the whole Slack message, not the line it was cut to - and
 * everything its row had to leave out: every field the source sent, the
 * comment that put it here, and the link itself. Next in line's hover card and
 * the Tasks page's side panel both draw it, so a row reads the same in each.
 */
export function TaskDetails({
	item,
	extraRows = [],
	onRename,
	description,
	children,
}: {
	item: AllItem;
	/** Makes the title editable - the Tasks side panel is the one place to rename. */
	onRename?: (key: string, title: string) => void;
	/** Drawn in place of the body - my own tasks' editable brief. */
	description?: ReactNode;
	/** Fields only the caller knows - Next in line's due date and AI rank. */
	extraRows?: [string, string][];
	/** Drawn after the fields - Next in line's Review sweep verdict. */
	children?: ReactNode;
}) {
	const Icon = ICON[item.to];
	const rows: [string, string][] = [...item.details];
	for (const row of extraRows) {
		if (!rows.some(([label]) => label === row[0])) rows.push(row);
	}
	const body = item.body?.trim();
	const shownTitle = emojify(cleanTitle(item.title));
	return (
		<div className="space-y-2.5 text-[12px] leading-[1.5]">
			<div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
				{Icon && <Icon className="size-3 shrink-0" aria-hidden />}
				<span className="font-medium text-muted-foreground">{item.source}</span>
				{item.priority && <span>· {item.priority}</span>}
				{item.status && <span>· {item.status}</span>}
			</div>
			{onRename ? (
				<textarea
					// Remount on a new row or a saved name, so the box always shows
					// the name in force - clearing it brings the original back here too.
					key={`${item.key}:${item.title}`}
					dir="auto"
					rows={1}
					title="Rename - Enter saves, Esc cancels, empty restores the original"
					defaultValue={shownTitle}
					onKeyDown={(e) => {
						if (e.key === "Enter") {
							e.preventDefault();
							e.currentTarget.blur();
						} else if (e.key === "Escape") {
							e.currentTarget.value = shownTitle;
							e.currentTarget.blur();
						}
					}}
					onBlur={(e) => {
						const title = e.currentTarget.value.trim();
						if (title !== shownTitle) onRename(item.key, title);
					}}
					className="-mx-1 block w-[calc(100%+0.5rem)] resize-none rounded-[5px] bg-transparent px-1 font-semibold text-foreground outline-none [field-sizing:content] hover:bg-secondary focus:bg-secondary focus:ring-1 focus:ring-primary/50"
				/>
			) : (
				<p
					dir="auto"
					className="break-words text-left font-semibold text-foreground"
				>
					{shownTitle}
				</p>
			)}
			{item.image && (
				<img
					src={item.image}
					alt={item.title}
					className="max-h-[320px] max-w-full rounded-[6px] object-contain"
				/>
			)}
			{description ??
				(body &&
					body !== item.title.trim() &&
					(MARKDOWN_SOURCES.has(item.source) ? (
						<div
							// Links open where links open in Odin, as Linked's do.
							onClickCapture={(event) => {
								const anchor = (event.target as HTMLElement).closest("a");
								if (!anchor || !/^http/.test(anchor.href)) return;
								event.preventDefault();
								openUrl(anchor.href);
							}}
							className="max-h-[220px] cursor-text overflow-y-auto"
						>
							<MarkdownRenderer
								content={body.slice(0, 3000)}
								style="default"
								allowHtml={false}
								className={cn(
									COMPACT_MARKDOWN,
									"break-words text-[12px] leading-[1.5] text-soft-foreground! [&_article>:first-child]:mt-0! [&_h1]:text-[13px]! [&_h2]:text-[13px]! [&_h2]:mt-3! [&_h3]:text-[12px]! [&_li]:whitespace-pre-wrap [&_p]:whitespace-pre-wrap",
								)}
							/>
						</div>
					) : (
						<p
							dir="auto"
							className="max-h-[220px] cursor-text select-text overflow-y-auto whitespace-pre-wrap break-words text-left text-soft-foreground"
						>
							<Linked text={body.slice(0, 3000)} />
						</p>
					)))}
			{item.mention && (
				<div className="rounded-md border-l-2 border-primary bg-primary/8 px-2 py-1.5 text-soft-foreground">
					{item.mention.author && (
						<div className="text-[11px] font-medium text-primary">
							{item.mention.author}
						</div>
					)}
					<div
						dir="auto"
						className="line-clamp-6 whitespace-pre-wrap break-words"
					>
						<Linked text={item.mention.text} />
					</div>
				</div>
			)}
			{rows.length > 0 && (
				<dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[12px]">
					{rows.map(([label, value]) => (
						<div key={label} className="contents">
							<dt className="text-muted-foreground">{label}</dt>
							<dd
								dir="auto"
								className="min-w-0 break-words text-soft-foreground"
							>
								<Linked text={value} />
							</dd>
						</div>
					))}
				</dl>
			)}
			{children}
			{item.url && (
				<div className="truncate text-[11px]">
					<Linked text={item.url} />
				</div>
			)}
		</div>
	);
}
