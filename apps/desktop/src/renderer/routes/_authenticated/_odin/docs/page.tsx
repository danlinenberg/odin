import { toast } from "@odin/ui/sonner";
import { cn } from "@odin/ui/utils";
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { type DoneRow, sessionIdOfDocKey } from "renderer/stores/done";
import { openUrl } from "renderer/stores/in-app-browser";
import { linkKind, linkLabel } from "../board/brief";
import { FeedDivider, FeedHeader, FeedSearch } from "../components/FeedChrome";
import { BUTTON } from "../components/pill";
import { TranscriptView } from "../components/TranscriptView";
import { useDone } from "../hooks/useDone";
import { useResumeSession } from "../hooks/useResumeSession";

export const Route = createFileRoute("/_authenticated/_odin/docs/")({
	component: DocsPage,
});

/** A session moved here off the board - a Read later row keyed by its conversation. */
type SessionRow = DoneRow & { key: string; sessionId: string };

type Source = "doc" | "slack" | "artifact" | "notion";

/** One Library row, whatever it came from. */
interface Item {
	key: string;
	source: Source;
	title: string;
	/** Where it came from: a channel, a folder, the session that published it. */
	from: string;
	at: number;
	open: () => void;
	/** The row's own buttons, right of the title. */
	actions?: { label: string; title?: string; run: () => void }[];
}

const SOURCES: { id: Source | "all"; label: string }[] = [
	{ id: "all", label: "All" },
	{ id: "doc", label: "Docs" },
	{ id: "slack", label: "Slack" },
	{ id: "artifact", label: "Artifacts" },
	{ id: "notion", label: "Notion" },
];

const BADGE: Record<Source, string> = {
	doc: "Doc",
	slack: "Slack",
	artifact: "Artifact",
	notion: "Notion",
};

const when = (at: number) =>
	new Date(at).toLocaleDateString(undefined, {
		month: "short",
		day: "numeric",
	});

/** A link you added: a Read later row under this key prefix, so it needs no store of its own. */
const LINK_KEY = "link:";

/** Which chip a pasted link lists under. */
function sourceOfUrl(url: string): Source {
	const kind = linkKind(url);
	return kind === "artifact" || kind === "notion" || kind === "slack"
		? kind
		: "doc";
}

/** An http(s) url, trimmed; null for anything else. */
function cleanUrl(input: string): string | null {
	const text = input.trim();
	try {
		const url = new URL(text);
		return url.protocol === "https:" || url.protocol === "http:" ? text : null;
	} catch {
		return null;
	}
}

/** + Add link: a url and an optional name; Enter adds it. */
function AddLinkForm({
	onAdd,
	onCancel,
}: {
	onAdd: (url: string, name: string) => void;
	onCancel: () => void;
}) {
	const [url, setUrl] = useState("");
	const [name, setName] = useState("");
	const valid = cleanUrl(url);
	const field =
		"rounded-[7px] border border-border bg-secondary px-2.5 py-1.5 text-[13px] text-foreground outline-none focus:border-primary";
	return (
		<form
			className="flex flex-wrap items-center gap-2 border-b border-border px-[18px] py-2.5"
			onSubmit={(event) => {
				event.preventDefault();
				if (valid) onAdd(valid, name.trim());
			}}
			onKeyDown={(event) => event.key === "Escape" && onCancel()}
		>
			<input
				// biome-ignore lint/a11y/noAutofocus: the form opens on purpose to type a link
				autoFocus
				aria-label="Link"
				placeholder="Paste a link"
				value={url}
				onChange={(event) => setUrl(event.target.value)}
				className={cn(field, "min-w-[280px] flex-[2]")}
			/>
			<input
				aria-label="Name"
				placeholder="Name (optional)"
				value={name}
				onChange={(event) => setName(event.target.value)}
				className={cn(field, "min-w-[180px] flex-1")}
			/>
			<button
				type="submit"
				disabled={!valid}
				className={cn(
					"rounded-[7px] px-3 py-1.5 text-xs font-semibold disabled:opacity-50",
					BUTTON.primary,
				)}
			>
				Add
			</button>
			<button
				type="button"
				onClick={onCancel}
				className="rounded-[7px] bg-secondary px-3 py-1.5 text-xs font-semibold text-muted-foreground"
			>
				Cancel
			</button>
		</form>
	);
}

/** "-Users-me-dev-app" (a Claude project folder) as "app". */
const projectName = (project: string) => project.split("-").pop() || project;

/**
 * Library - what you keep to read or hand to a task, from wherever it lives.
 * Not a task: no status, no due date. Each source is read where it already
 * is, nothing is copied:
 * - Docs: ~/.odin/docs (a session's Save as doc), sessions moved here off the
 *   board (right-click → Move to Library) and Read later rows from Tasks.
 * - Slack: messages you reacted :bookmark: on.
 * - Artifacts: your claude.ai artifacts (yours and shared with you) and every
 *   one a session published.
 * - Notion: every Notion page a session named.
 * - Links you add with + Add link, listed under the chip their url fits.
 */
function DocsPage() {
	const { data: docs = [] } = electronTrpc.system.listDocs.useQuery();
	const { data: bookmarks } = electronTrpc.slack.bookmarks.useQuery(undefined, {
		staleTime: 60_000,
	});
	const { data: links = [], isLoading: readingSessions } =
		electronTrpc.terminal.libraryLinks.useQuery(undefined, {
			staleTime: 60_000,
		});
	const open = electronTrpc.external.openFileInEditor.useMutation({
		onError: (error) => toast.error(`Couldn't open the doc: ${error.message}`),
	});
	const reveal = electronTrpc.external.openInFinder.useMutation();
	const { data: account } = electronTrpc.terminal.accountArtifacts.useQuery(
		undefined,
		{ staleTime: 10 * 60_000 },
	);
	const { reading, undo, set: keep } = useDone();
	const [adding, setAdding] = useState(false);
	const { resume, isLaunching } = useResumeSession();
	const [openSession, setOpenSession] = useState<SessionRow | null>(null);
	const [source, setSource] = useState<Source | "all">("all");
	const [query, setQuery] = useState("");

	/** Back on the board as a live session; off this list once it is. */
	const backToBoard = async (row: SessionRow) => {
		const ok = await resume({
			sessionId: row.sessionId,
			cwd: row.cwd ?? null,
			title: row.title,
		});
		if (!ok) return;
		undo(row);
		setOpenSession(null);
	};

	// Rebuilt each render: a few hundred rows at most, and the open and undo
	// handlers it closes over are new each render too.
	const all: Item[] = [];
	for (const doc of docs)
		all.push({
			key: doc.path,
			source: "doc",
			title: doc.title,
			from: doc.path.split("/").pop() ?? doc.path,
			at: doc.at,
			open: () => open.mutate({ path: doc.path }),
			actions: [
				{ label: "Show in Finder", run: () => reveal.mutate(doc.path) },
			],
		});
	for (const row of reading) {
		const sessionId = sessionIdOfDocKey(row.key);
		if (sessionId) {
			const session = { ...row, sessionId };
			all.push({
				key: row.key,
				source: "doc",
				title: row.title,
				from: `session${row.cwd ? ` in ${row.cwd.split("/").pop()}` : ""}`,
				at: row.at,
				open: () => setOpenSession(session),
				actions: [
					{
						label: "Back to board",
						title: "Back to board - resume this conversation there",
						run: () => void backToBoard(session),
					},
					{
						label: "Forget",
						title: "Take it off Library - Session History still has it",
						run: () => undo(row),
					},
				],
			});
		} else if (row.key.startsWith(LINK_KEY))
			all.push({
				key: row.key,
				source: sourceOfUrl(row.url ?? ""),
				title: row.title,
				from: "added by you",
				at: row.at,
				open: () => row.url && openUrl(row.url),
				actions: [{ label: "Remove", run: () => undo(row) }],
			});
		else
			all.push({
				key: row.key,
				source: "doc",
				title: row.title,
				from: `read later · ${row.source}`,
				at: row.at,
				open: () => row.url && openUrl(row.url),
				actions: [{ label: "Back to Tasks", run: () => undo(row) }],
			});
	}
	for (const row of bookmarks?.rows ?? [])
		all.push({
			key: `slack:${row.id}`,
			source: "slack",
			title: row.text.split("\n")[0] || "(no text)",
			from: [row.channelName && `#${row.channelName}`, row.authorName]
				.filter(Boolean)
				.join(" · "),
			at: row.at,
			open: () => row.permalink && openUrl(row.permalink),
		});
	for (const artifact of account?.artifacts ?? [])
		all.push({
			key: artifact.url,
			source: "artifact",
			title: artifact.title,
			from: "on claude.ai",
			at: artifact.at,
			open: () => openUrl(artifact.url),
		});
	for (const link of links)
		all.push({
			key: link.url,
			source: link.kind,
			title: link.title,
			from: `from a session in ${projectName(link.project)}`,
			at: link.at,
			open: () => openUrl(link.url),
		});
	// One row per link: one you added keeps its Remove, then claude.ai's title
	// over the line a session wrote about it.
	const seenUrls = new Set<string>();
	const items = all
		.filter((item) => {
			const url = /^https?:/.test(item.key)
				? item.key
				: item.key.startsWith(LINK_KEY)
					? item.key.slice(LINK_KEY.length)
					: null;
			if (!url) return true;
			if (seenUrls.has(url)) return false;
			seenUrls.add(url);
			return true;
		})
		.sort((a, b) => b.at - a.at);
	const counts: Record<string, number> = { all: items.length };
	for (const item of items)
		counts[item.source] = (counts[item.source] ?? 0) + 1;

	const words = query.trim().toLowerCase();
	const shown = items.filter(
		(item) =>
			(source === "all" || item.source === source) &&
			(!words || `${item.title} ${item.from}`.toLowerCase().includes(words)),
	);

	return (
		<div className="flex h-full flex-col">
			<FeedHeader>
				<FeedDivider />
				<div className="flex shrink-0 gap-1">
					{SOURCES.map((option) => (
						<button
							key={option.id}
							type="button"
							aria-pressed={source === option.id}
							onClick={() => setSource(option.id)}
							className={cn(
								"rounded-full px-2.5 py-0.5 text-[12px]",
								source === option.id
									? "bg-secondary text-foreground"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							{option.label}{" "}
							<span className="opacity-70">{counts[option.id] ?? 0}</span>
						</button>
					))}
				</div>
				<div className="ml-auto flex items-center gap-2">
					<button
						type="button"
						onClick={() => setAdding((on) => !on)}
						className={cn(
							"shrink-0 rounded-[7px] px-2.5 py-1 text-[12px] font-semibold",
							BUTTON.primary,
						)}
					>
						+ Add link
					</button>
					<FeedSearch
						value={query}
						onChange={setQuery}
						placeholder="Search Library"
					/>
				</div>
			</FeedHeader>
			{adding && (
				<AddLinkForm
					onCancel={() => setAdding(false)}
					onAdd={(url, name) => {
						keep(
							{
								key: `${LINK_KEY}${url}`,
								title: name || linkLabel(url),
								source: "Link",
								url,
							},
							true,
							true,
						);
						setAdding(false);
					}}
				/>
			)}
			<div className="min-h-0 flex-1 overflow-y-auto">
				{bookmarks?.error && (
					<div className="select-text cursor-text px-[18px] pt-2 text-[12px] text-muted-foreground">
						Couldn't read Slack bookmarks: {bookmarks.error}
					</div>
				)}
				{shown.length === 0 ? (
					<div className="px-[18px] py-10 text-center text-[13px] text-muted-foreground">
						{readingSessions && items.length === 0
							? "Reading sessions for artifacts and Notion pages…"
							: items.length === 0
								? "Nothing kept yet. Right-click a session → Save as doc, react :bookmark: on a Slack message, or publish an artifact from a session."
								: "Nothing matches."}
					</div>
				) : (
					<ul className="px-[18px] py-2">
						{shown.map((item) => (
							<li
								key={item.key}
								className="flex items-center gap-3 border-b border-border py-2"
							>
								<span className="w-[60px] shrink-0 rounded bg-secondary px-1.5 text-center text-[11px] font-semibold text-muted-foreground">
									{BADGE[item.source]}
								</span>
								<button
									type="button"
									onClick={item.open}
									className="min-w-0 truncate text-left text-[13px] font-semibold text-foreground hover:text-primary"
								>
									{item.title}
								</button>
								<span className="min-w-0 truncate text-[12px] text-muted-foreground">
									{item.from}
								</span>
								<span className="ml-auto shrink-0 text-[11px] text-muted-foreground">
									{when(item.at)}
								</span>
								{item.actions?.map((action) => (
									<button
										key={action.label}
										type="button"
										title={action.title}
										disabled={isLaunching && action.label === "Back to board"}
										onClick={action.run}
										className="shrink-0 text-[11px] text-muted-foreground hover:text-foreground disabled:opacity-50"
									>
										{action.label}
									</button>
								))}
							</li>
						))}
					</ul>
				)}
			</div>

			{openSession && (
				<>
					<button
						type="button"
						aria-label="Close transcript"
						className="absolute inset-0 z-40 cursor-default bg-black/35 bg-none"
						onClick={() => setOpenSession(null)}
					/>
					{/* absolute: stays inside the content area, clear of the traffic lights */}
					<div className="absolute right-0 top-0 z-50 flex h-full w-[min(900px,90vw)] flex-col border-l border-border bg-tertiary">
						<div className="border-b border-border px-4 py-3.5">
							<div className="truncate text-sm font-semibold">
								{openSession.title}
							</div>
							<div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
								{openSession.cwd && (
									<span className="select-text cursor-text rounded-[5px] bg-secondary px-[7px] text-primary">
										{openSession.cwd}
									</span>
								)}
								<span className="select-text cursor-text text-muted-foreground">
									{openSession.sessionId}
								</span>
							</div>
						</div>
						<TranscriptView sessionId={openSession.sessionId} />
						<div className="flex gap-2 border-t border-border px-4 py-3">
							<button
								type="button"
								disabled={isLaunching}
								onClick={() => void backToBoard(openSession)}
								className={cn(
									"rounded-[7px] px-3 py-1.5 text-xs font-semibold disabled:opacity-50",
									BUTTON.primary,
								)}
							>
								↻ Back to board
							</button>
							<button
								type="button"
								onClick={() => setOpenSession(null)}
								className="ml-auto rounded-[7px] bg-secondary px-3 py-1.5 text-xs font-semibold text-muted-foreground"
							>
								Close
							</button>
						</div>
					</div>
				</>
			)}
		</div>
	);
}
