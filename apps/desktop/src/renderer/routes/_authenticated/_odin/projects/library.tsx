import { toast } from "@odin/ui/sonner";
import { cn } from "@odin/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import { type ComponentType, useMemo, useState } from "react";
import {
	LuFileText,
	LuLayers,
	LuLink,
	LuStar,
	LuTerminal,
} from "react-icons/lu";
import { SiClaude, SiNotion, SiSlack } from "react-icons/si";
import { useLaunchTaskSession } from "renderer/hooks/useLaunchTaskSession";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { sessionIdOfDocKey } from "renderer/stores/done";
import { openUrl } from "renderer/stores/in-app-browser";
import { useTabsStore } from "renderer/stores/tabs/store";
import { rowOfPane } from "../all/all-items";
import { useMetaOptions } from "../all/MetaOptionSelect";
import { useTaskMeta } from "../all/task-meta";
import { useTitleOverrides } from "../all/title-overrides";
import { linkKind, linkLabel } from "../board/brief";
import { FeedSearch } from "../components/FeedChrome";
import { BUTTON } from "../components/pill";
import { useDone } from "../hooks/useDone";
import { useOdinWorkspace } from "../hooks/useOdinWorkspace";
import { usePendingFocus } from "../hooks/usePendingFocus";
import { useResumeSession } from "../hooks/useResumeSession";
import { artifactId, findLibraryItems, isJunk } from "./library-search";
import { readLaterLink } from "./read-later";
import { useProjectItems } from "./use-project-items";

/**
 * A link added with + Add link: kept as a Read later row under this key
 * prefix, so it needs no store of its own. Docs leaves these rows out.
 */
export const LIBRARY_LINK_KEY = "library-link:";

export type LibrarySource =
	| "doc"
	| "session"
	| "slack"
	| "artifact"
	| "notion"
	| "link";

/** One Library row, whatever it came from. */
export interface LibraryItem {
	/** Also its key in the project map, so it can be filed under a project. */
	key: string;
	source: LibrarySource;
	title: string;
	/** Where it came from: a channel, a file, the session that published it. */
	from: string;
	at: number;
	/** The page it opens, for the site column and the row's tooltip. */
	url?: string;
	/** The session that published or named it: a project's sessions bring theirs. */
	sessionId?: string;
	/** A session came across it: nobody chose to keep it. */
	found?: boolean;
	open: () => void;
	/** Takes a link you added off Library. */
	remove?: () => void;
}

const ICON: Record<
	LibrarySource | "all",
	ComponentType<{ className?: string }>
> = {
	all: LuLayers,
	artifact: SiClaude,
	notion: SiNotion,
	slack: SiSlack,
	doc: LuFileText,
	session: LuTerminal,
	link: LuLink,
};

export function SourceIcon({ id }: { id: LibrarySource | "all" }) {
	const Icon = ICON[id];
	return <Icon className="size-3 shrink-0" aria-hidden />;
}

const SOURCES: { id: LibrarySource | "all"; label: string }[] = [
	{ id: "all", label: "All" },
	{ id: "artifact", label: "Artifacts" },
	{ id: "notion", label: "Notion" },
	{ id: "slack", label: "Slack" },
	{ id: "doc", label: "Docs" },
	{ id: "session", label: "Sessions" },
	{ id: "link", label: "Links" },
];

export const LIBRARY_BADGE: Record<LibrarySource, string> = {
	doc: "Doc",
	session: "Session",
	slack: "Slack",
	artifact: "Artifact",
	notion: "Notion",
	link: "Link",
};

/** Which chip a pasted link lists under. */
function sourceOfUrl(url: string): LibrarySource {
	const kind = linkKind(url);
	return kind === "artifact" || kind === "notion" || kind === "slack"
		? kind
		: "link";
}

/** An http(s) url, trimmed; null for anything else. */
export function cleanUrl(input: string): string | null {
	const text = input.trim();
	try {
		const url = new URL(text);
		return url.protocol === "https:" || url.protocol === "http:" ? text : null;
	} catch {
		return null;
	}
}

/** "-Users-me-dev-app" (a Claude project folder) as "app". */
const projectName = (project: string) => project.split("-").pop() || project;

/** "https://www.notion.so/x" as "notion.so"; empty for no url. */
export function siteOf(url: string | undefined): string {
	if (!url) return "";
	try {
		return new URL(url).hostname.replace(/^www\./, "");
	} catch {
		return "";
	}
}

const when = (at: number) =>
	at
		? new Date(at).toLocaleDateString(undefined, {
				month: "short",
				day: "numeric",
			})
		: "";

/**
 * Everything Library lists, newest first, one row per link: saved docs
 * (~/.odin/docs), Slack messages you reacted :bookmark: on, the artifacts
 * and Notion pages your sessions published or named, the links in what
 * their connectors showed them (a Slack message, a ticket, an email),
 * and links you added. Each source is read where it already lives.
 */
export function useLibraryItems(): { items: LibraryItem[]; loading: boolean } {
	const { data: docs = [] } = electronTrpc.system.listDocs.useQuery();
	const { data: bookmarks } = electronTrpc.slack.bookmarks.useQuery(undefined, {
		staleTime: 60_000,
	});
	const { data: links = [], isLoading } =
		electronTrpc.terminal.libraryLinks.useQuery(undefined, {
			staleTime: 60_000,
			// Page names are looked up in the background: the next read shows them.
			refetchInterval: 60_000,
		});
	const openFile = electronTrpc.external.openFileInEditor.useMutation({
		onError: (error) => toast.error(`Couldn't open the doc: ${error.message}`),
	});
	const { data: account } = electronTrpc.terminal.accountArtifacts.useQuery(
		undefined,
		// The file changes when a refresh session writes it: a cheap local read.
		{ refetchInterval: 30_000, refetchIntervalInBackground: true },
	);
	const { reading, undo } = useDone();
	const { resume } = useResumeSession();
	const navigate = useNavigate();

	const all: LibraryItem[] = [];
	// Order matters for the dedupe below: a link you added keeps its Remove,
	// and claude.ai's title wins over the line a session wrote about it.
	for (const row of reading) {
		if (!row.key.startsWith(LIBRARY_LINK_KEY) || !row.url) continue;
		const url = row.url;
		all.push({
			key: row.key,
			url,
			source: sourceOfUrl(url),
			title: row.title,
			from: "added by you",
			at: row.at,
			open: () => openUrl(url),
			remove: () => undo(row),
		});
	}
	// The rest of Read later, as the Docs tab lists it: sessions moved off the
	// board, and rows from Tasks kept to read.
	for (const row of reading) {
		if (row.key.startsWith(LIBRARY_LINK_KEY)) continue;
		const sessionId = sessionIdOfDocKey(row.key);
		if (sessionId) {
			all.push({
				key: row.key,
				source: "session",
				title: row.title,
				from: row.cwd ? `session in ${row.cwd.split("/").pop()}` : "session",
				at: row.at,
				sessionId,
				// Back on the board, and off Read later, the way Docs does it.
				open: async () => {
					if (
						await resume({ sessionId, cwd: row.cwd ?? null, title: row.title })
					)
						undo(row);
				},
			});
			continue;
		}
		const link = readLaterLink(row.title, row.url ?? undefined);
		const target = link.url;
		all.push({
			key: row.key,
			url: target,
			source: link.kind,
			title: link.title,
			from: `${row.source}, read later`,
			at: row.at,
			// No link to open: Docs lists it, with Back to Tasks.
			open: () => (target ? openUrl(target) : navigate({ to: "/docs" })),
		});
	}
	const claudeTitles = new Map<string, string>();
	for (const artifact of account?.artifacts ?? []) {
		const id = artifactId(artifact.url);
		if (id && artifact.title !== "Artifact")
			claudeTitles.set(id, artifact.title);
		all.push({
			key: artifact.url,
			url: artifact.url,
			source: "artifact",
			title: artifact.title,
			from: "on claude.ai",
			at: artifact.at,
			open: () => openUrl(artifact.url),
		});
	}
	for (const link of links)
		all.push({
			key: link.url,
			url: link.url,
			source: link.kind,
			title:
				claudeTitles.get(artifactId(link.url) ?? "") ||
				link.title ||
				linkLabel(link.url),
			from: `${link.via ? `in ${link.via}, ` : ""}${
				link.session
					? `from "${link.session}"`
					: `from a session in ${projectName(link.project)}`
			}`,
			at: link.at,
			sessionId: link.sessionId,
			found: true,
			open: () => openUrl(link.url),
		});
	for (const row of bookmarks?.rows ?? [])
		all.push({
			key: `bookmark:${row.id}`,
			url: row.permalink || undefined,
			source: "slack",
			title: row.text.split("\n")[0] || "(no text)",
			from: [row.channelName && `#${row.channelName}`, row.authorName]
				.filter(Boolean)
				.join(" · "),
			at: row.at,
			open: () => row.permalink && openUrl(row.permalink),
		});
	for (const doc of docs)
		all.push({
			key: doc.path,
			source: "doc",
			title: doc.title,
			from: doc.path.split("/").pop() ?? doc.path,
			at: doc.at,
			open: () => openFile.mutate({ path: doc.path }),
		});

	const seen = new Map<string, LibraryItem>();
	for (const item of all) {
		const id = item.url ?? item.key;
		const first = seen.get(id);
		if (!first) seen.set(id, item);
		// Keep the first row, but the session that named it still counts for its project.
		else if (!first.sessionId && item.sessionId)
			first.sessionId = item.sessionId;
	}
	const items = [...seen.values()].sort((a, b) => b.at - a.at);
	return { items, loading: isLoading && items.length === 0 };
}

/**
 * Refresh from claude.ai: a session that lists your claude.ai artifacts with
 * Claude Code's artifacts tool and writes them where Library reads them.
 */
function RefreshArtifacts() {
	const { data: account } = electronTrpc.terminal.accountArtifacts.useQuery();
	const { ensureWorkspace } = useOdinWorkspace();
	const { launch, isLaunching } = useLaunchTaskSession();
	const navigate = useNavigate();
	if (!account) return null;
	const refresh = async () => {
		const ensured = await ensureWorkspace();
		if (!ensured.ok) return void toast.error(ensured.error);
		const result = await launch({
			workspaceId: ensured.workspace.id,
			title: "List my claude.ai artifacts for Library",
			description: `Use your list_artifacts tool (claude-artifacts) to list every artifact on my claude.ai account, my own and the ones shared with me, paging until there are no more. Write them to ${account.path} as a JSON array and nothing else, one object per artifact: {"title": string, "url": string, "updated": ISO time or null}. Then reply with how many you wrote. If you have no list_artifacts tool, say so and write nothing.`,
			now: true,
		});
		if (!result.ok) return void toast.error(result.error);
		toast.success("Odin is listing them - Library fills in when it finishes", {
			action: {
				label: "Open",
				onClick: () => {
					usePendingFocus.getState().focus(result.paneId);
					void navigate({ to: "/board" });
				},
			},
		});
	};
	return (
		<button
			type="button"
			disabled={isLaunching}
			onClick={() => void refresh()}
			title={
				account.at
					? `Last listed ${new Date(account.at).toLocaleString()}`
					: "Your claude.ai artifacts, also the ones from outside Odin"
			}
			className={cn(
				"shrink-0 rounded-[7px] px-2.5 py-1 text-[12px] font-semibold disabled:opacity-50",
				BUTTON.secondary,
			)}
		>
			{isLaunching ? "Starting…" : "Refresh from claude.ai"}
		</button>
	);
}

/**
 * + Add link: a url and an optional name; Enter adds it. Given a `pool`
 * (a project's Resources), typing words instead of a url searches it, and
 * Add on a match files that item here.
 */
function AddLinkForm({
	onAdd,
	onCancel,
	pool,
	titleOf,
	onPick,
}: {
	onAdd: (url: string, name: string) => void;
	onCancel: () => void;
	pool?: LibraryItem[];
	titleOf: (item: LibraryItem) => string;
	onPick: (item: LibraryItem) => void;
}) {
	const [url, setUrl] = useState("");
	const [name, setName] = useState("");
	const valid = cleanUrl(url);
	const matches =
		pool && !valid
			? findLibraryItems(
					pool,
					url,
					(item) =>
						`${titleOf(item)} ${item.title} ${item.from} ${siteOf(item.url)}`,
				)
			: [];
	const field =
		"rounded-[7px] border border-border bg-secondary px-2.5 py-1.5 text-[13px] text-foreground outline-none focus:border-primary";
	return (
		<form
			className="py-2"
			onSubmit={(event) => {
				event.preventDefault();
				if (valid) onAdd(valid, name.trim());
				else if (matches[0]) onPick(matches[0]);
			}}
			onKeyDown={(event) => event.key === "Escape" && onCancel()}
		>
			<div className="flex flex-wrap items-center gap-2">
				<input
					// biome-ignore lint/a11y/noAutofocus: the form opens on purpose to type a link
					autoFocus
					aria-label="Link"
					placeholder={pool ? "Paste a link or search Library" : "Paste a link"}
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
			</div>
			{pool && url.trim() && !valid && (
				<ul aria-label="Library matches" className="mt-1">
					{matches.length === 0 ? (
						<li className="py-2 text-[12px] text-muted-foreground">
							Nothing in Library matches.
						</li>
					) : (
						matches.map((item) => (
							<li
								key={item.key}
								className="-mx-2 flex items-center gap-3 rounded-sm px-2 py-1 hover:bg-accent/60"
							>
								<span className="inline-flex w-[76px] shrink-0 items-center gap-1 rounded bg-secondary px-1.5 text-[11px] font-semibold text-muted-foreground">
									<SourceIcon id={item.source} />
									{LIBRARY_BADGE[item.source]}
								</span>
								<span className="min-w-0 flex-1 truncate text-[13px] text-foreground">
									{titleOf(item)}
								</span>
								<span className="min-w-0 max-w-[30%] truncate text-[12px] text-muted-foreground">
									{item.from}
								</span>
								<button
									type="button"
									onClick={() => onPick(item)}
									className={cn(
										"shrink-0 rounded-[7px] px-2.5 py-0.5 text-[12px] font-semibold",
										BUTTON.primary,
									)}
								>
									Add
								</button>
							</li>
						))
					)}
				</ul>
			)}
		</form>
	);
}

/** A row's name being edited: Enter or leaving it saves, Escape cancels (null). */
function RenameField({
	title,
	onDone,
}: {
	title: string;
	onDone: (name: string | null) => void;
}) {
	const [name, setName] = useState(title);
	return (
		<input
			// biome-ignore lint/a11y/noAutofocus: Rename opens the field to type in
			autoFocus
			aria-label="New name"
			value={name}
			onChange={(event) => setName(event.target.value)}
			onFocus={(event) => event.target.select()}
			onBlur={() => onDone(name.trim())}
			onKeyDown={(event) => {
				if (event.key === "Enter") onDone(name.trim());
				if (event.key === "Escape") onDone(null);
			}}
			className="min-w-[240px] flex-1 rounded-[6px] border border-primary bg-secondary px-2 py-0.5 text-[13px] font-semibold text-foreground outline-none"
		/>
	);
}

/**
 * A Library list: source chips, search, + Add link, and one row per item.
 * Inside a project (`project`), a link added here is filed under it and a row
 * filed there by hand can be taken out; elsewhere each row picks its project.
 */
export function LibraryList({
	title,
	hint,
	items,
	loading = false,
	project,
	empty,
	pool,
}: {
	title: string;
	hint?: string;
	items: LibraryItem[];
	loading?: boolean;
	project?: { id: string; label: string };
	empty: string;
	/** Every Library item: inside a project, + Add searches it for one to file here. */
	pool?: LibraryItem[];
}) {
	const projects = useMetaOptions("project");
	const projectOf = useTaskMeta((s) => s.projects);
	const setProject = useTaskMeta((s) => s.setProject);
	const { set: keep } = useDone();
	const hiddenKeys = useTaskMeta((s) => s.hiddenLibrary);
	const hide = useTaskMeta((s) => s.hideLibrary);
	const [showHidden, setShowHidden] = useState(false);
	const keptKeys = useTaskMeta((s) => s.keptLibrary);
	const keepJunk = useTaskMeta((s) => s.keepLibrary);
	const starredKeys = useTaskMeta((s) => s.starredLibrary);
	const star = useTaskMeta((s) => s.starLibrary);
	const starred = new Set(starredKeys);
	const [source, setSource] = useState<LibrarySource | "all">("all");
	const [query, setQuery] = useState("");
	const [adding, setAdding] = useState(false);
	const titles = useTitleOverrides((s) => s.titles);
	const rename = useTitleOverrides((s) => s.rename);
	const [renaming, setRenaming] = useState<string | null>(null);
	const titleOf = (item: LibraryItem) => titles[item.key] || item.title;
	// Library hides a row that isn't a resource on its own, until you rename,
	// star or unhide it. What you filed under a project stays in its Resources.
	const kept = new Set(keptKeys);
	const junk = (item: LibraryItem) =>
		!(project && projectOf[item.key]) &&
		!titles[item.key] &&
		!starred.has(item.key) &&
		!kept.has(item.key) &&
		isJunk(item);
	const hiddenSet = new Set(hiddenKeys);
	const hidden = new Set(hiddenKeys);
	for (const item of items) if (junk(item)) hidden.add(item.key);
	const hiddenCount = items.filter((item) => hidden.has(item.key)).length;

	// Hidden rows leave the list and its counts until Show hidden.
	const listed = showHidden
		? items
		: items.filter((item) => !hidden.has(item.key));
	const counts: Record<string, number> = { all: listed.length };
	for (const item of listed)
		counts[item.source] = (counts[item.source] ?? 0) + 1;
	const words = query.trim().toLowerCase();
	// Starred rows first; the sort is stable, so each group stays newest first.
	const shown = listed
		.filter(
			(item) =>
				(source === "all" || item.source === source) &&
				(!words ||
					`${titleOf(item)} ${item.title} ${item.from} ${siteOf(item.url)}`
						.toLowerCase()
						.includes(words)),
		)
		.sort((a, b) => Number(starred.has(b.key)) - Number(starred.has(a.key)));

	const add = (url: string, name: string) => {
		const key = `${LIBRARY_LINK_KEY}${url}`;
		keep(
			{ key, title: name || linkLabel(url), source: "Link", url },
			true,
			true,
		);
		if (project) setProject(key, project.id);
		setAdding(false);
	};

	return (
		<section aria-label={title} className="px-[18px] py-3">
			<div className="flex flex-wrap items-center gap-2">
				<h2 className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
					{title}
				</h2>
				{hint && (
					<span className="text-[12px] text-muted-foreground">{hint}</span>
				)}
				<div className="ml-auto flex flex-wrap items-center gap-2">
					{items.length > 0 && (
						<FeedSearch
							value={query}
							onChange={setQuery}
							placeholder={`Search ${title}`}
						/>
					)}
					{hiddenCount > 0 && (
						<button
							type="button"
							aria-pressed={showHidden}
							onClick={() => setShowHidden((on) => !on)}
							className="shrink-0 text-[12px] text-muted-foreground hover:text-foreground"
						>
							{showHidden ? "Leave hidden out" : `Show ${hiddenCount} hidden`}
						</button>
					)}
					{!project && <RefreshArtifacts />}
					<button
						type="button"
						onClick={() => setAdding((on) => !on)}
						className={cn(
							"shrink-0 rounded-[7px] px-2.5 py-1 text-[12px] font-semibold",
							BUTTON.secondary,
						)}
					>
						{project ? "+ Add" : "+ Add link"}
					</button>
				</div>
			</div>
			{adding && (
				<AddLinkForm
					onAdd={add}
					onCancel={() => setAdding(false)}
					pool={
						project &&
						pool?.filter((item) => !items.some((own) => own.key === item.key))
					}
					titleOf={titleOf}
					onPick={(item) => {
						if (!project) return;
						setProject(item.key, project.id);
						toast.success(`Added "${titleOf(item)}" to ${project.label}`);
						setAdding(false);
					}}
				/>
			)}
			{items.length > 0 && (
				<div className="mt-2 flex flex-wrap gap-1">
					{SOURCES.filter(
						(option) => option.id === "all" || counts[option.id],
					).map((option) => (
						<button
							key={option.id}
							type="button"
							aria-pressed={source === option.id}
							onClick={() => setSource(option.id)}
							className={cn(
								"inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[12px]",
								source === option.id
									? "bg-secondary text-foreground"
									: "text-muted-foreground hover:text-foreground",
							)}
						>
							<SourceIcon id={option.id} />
							{option.label}
							<span className="opacity-70">{counts[option.id] ?? 0}</span>
						</button>
					))}
				</div>
			)}
			{shown.length === 0 ? (
				<div className="py-6 text-center text-[12px] text-muted-foreground">
					{loading
						? "Reading sessions for artifacts and Notion pages…"
						: items.length === 0
							? empty
							: "Nothing matches."}
				</div>
			) : (
				<ul className="mt-1">
					{shown.map((item) => (
						<li
							key={item.key}
							data-library-item={titleOf(item)}
							className="group -mx-2 flex items-center gap-3 rounded-sm border-b border-border px-2 py-1.5 hover:bg-accent/60"
						>
							<button
								type="button"
								aria-pressed={starred.has(item.key)}
								aria-label={
									starred.has(item.key)
										? `Unstar "${item.title}"`
										: `Star "${item.title}"`
								}
								title={starred.has(item.key) ? "Unstar" : "Star: list it first"}
								onClick={() => star(item.key, !starred.has(item.key))}
								className={cn(
									"shrink-0",
									starred.has(item.key)
										? "text-amber-400"
										: "text-muted-foreground/50 hover:text-foreground",
								)}
							>
								<LuStar
									className={cn(
										"size-3.5",
										starred.has(item.key) && "fill-current",
									)}
									aria-hidden
								/>
							</button>
							<span className="inline-flex w-[76px] shrink-0 items-center gap-1 rounded bg-secondary px-1.5 text-[11px] font-semibold text-muted-foreground">
								<SourceIcon id={item.source} />
								{LIBRARY_BADGE[item.source]}
							</span>
							{/* Fixed share of the row so the "from" column starts at the same place on every row. */}
							<span className="flex w-[45%] min-w-0 shrink-0 items-center gap-3">
								{renaming === item.key ? (
									<RenameField
										title={titleOf(item)}
										onDone={(name) => {
											// Its own name again, or nothing, clears the rename.
											if (name !== null)
												rename(item.key, name === item.title ? "" : name);
											setRenaming(null);
										}}
									/>
								) : (
									<button
										type="button"
										onClick={item.open}
										title={item.url ?? titleOf(item)}
										className="min-w-0 truncate text-left text-[13px] font-semibold text-foreground hover:text-primary"
									>
										{titleOf(item)}
									</button>
								)}
								{renaming !== item.key && (
									<button
										type="button"
										aria-label={`Rename "${titleOf(item)}"`}
										onClick={() => setRenaming(item.key)}
										className="shrink-0 text-[11px] text-muted-foreground opacity-0 hover:text-foreground focus:opacity-100 group-hover:opacity-100"
									>
										Rename
									</button>
								)}
							</span>
							<span
								title={
									titles[item.key] ? `${item.title} - ${item.from}` : item.from
								}
								className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground"
							>
								{item.from}
							</span>
							<span className="ml-auto w-[110px] shrink-0 truncate text-right text-[11px] text-muted-foreground">
								{siteOf(item.url)}
							</span>
							<span
								title={item.at ? new Date(item.at).toLocaleString() : undefined}
								className="w-[48px] shrink-0 text-right text-[11px] text-muted-foreground"
							>
								{when(item.at)}
							</span>
							{/* Fixed width so the site and time columns line up whatever actions a row has. */}
							<span className="flex w-[230px] shrink-0 items-center justify-end gap-3">
								{project
									? projectOf[item.key] === project.id && (
											<button
												type="button"
												onClick={() => setProject(item.key, null)}
												className="shrink-0 text-[11px] text-muted-foreground hover:text-foreground"
											>
												Take out
											</button>
										)
									: projects.length > 0 && (
											<select
												aria-label={`Project for "${item.title}"`}
												value={projectOf[item.key] ?? ""}
												onChange={(event) =>
													setProject(item.key, event.target.value || null)
												}
												className="max-w-[130px] shrink-0 rounded-[6px] border border-border bg-secondary px-1.5 py-0.5 text-[11px] text-muted-foreground"
											>
												<option value="">Add to project</option>
												{projects.map((option) => (
													<option key={option.id} value={option.id}>
														{option.label}
													</option>
												))}
											</select>
										)}
								<button
									type="button"
									onClick={() => {
										if (!hidden.has(item.key)) return hide(item.key);
										hide(item.key, false);
										if (junk(item)) keepJunk(item.key);
									}}
									title={
										!hiddenSet.has(item.key) && junk(item)
											? "Odin hid it: a ticket, a pull request, a call or a link with no name of its own"
											: undefined
									}
									className="shrink-0 text-[11px] text-muted-foreground hover:text-foreground"
								>
									{hidden.has(item.key) ? "Unhide" : "Hide"}
								</button>
								{item.remove && (
									<button
										type="button"
										onClick={item.remove}
										className="shrink-0 text-[11px] text-muted-foreground hover:text-foreground"
									>
										Remove
									</button>
								)}
							</span>
						</li>
					))}
				</ul>
			)}
		</section>
	);
}

/**
 * Which project each Library item belongs to: the one you filed it under,
 * else the project of the task whose session published or named it.
 */
export function useResourceProject(): (
	item: LibraryItem,
) => string | undefined {
	const projectOf = useTaskMeta((s) => s.projects);
	const panes = useTabsStore((s) => s.panes);
	const { every } = useProjectItems();
	const bySession = useMemo(() => {
		const filed = every.filter((row) => projectOf[row.key]);
		const map = new Map<string, string>();
		for (const pane of Object.values(panes)) {
			if (!pane.claudeSessionId) continue;
			const row = rowOfPane(filed, pane);
			if (row) map.set(pane.claudeSessionId, projectOf[row.key] as string);
		}
		return map;
	}, [every, panes, projectOf]);
	return (item) =>
		projectOf[item.key] ??
		(item.sessionId ? bySession.get(item.sessionId) : undefined);
}
