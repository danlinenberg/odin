import { toast } from "@odin/ui/sonner";
import { Switch } from "@odin/ui/switch";
import { cn } from "@odin/ui/utils";
import type { AgentSkill } from "lib/trpc/routers/skills";
import type { OdinDoc } from "lib/trpc/routers/system";
import {
	type ReactNode,
	type RefObject,
	useCallback,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { LuChevronRight, LuClock, LuSparkles, LuX } from "react-icons/lu";
import { isHotkey, useHotkeyDisplay } from "renderer/hotkeys";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { usePersistedDraft } from "renderer/stores/chat-drafts";
import {
	CLAUDE_MODELS,
	useClaudeCommand,
} from "renderer/stores/claude-command";
import { describeCron, nextRun } from "shared/cron";
import { getImageMimeType, isVideoFile } from "shared/file-types";
import { MetaOptionSelect } from "../all/MetaOptionSelect";
import {
	applyNewTaskFields,
	type NewTaskFields,
	NO_NEW_TASK_FIELDS,
} from "../all/new-task-fields";
import {
	ATTACHMENT_URL,
	PRIORITY_LABELS,
	parseTask,
	priorityOf,
	useMyTasks,
	useOdinTasks,
	withPriority,
	withSkill,
} from "../hooks/useOdinTasks";
import { useStartTask } from "../hooks/useStartTask";
import { ROW_PRIMARY_BUTTON } from "./FeedChrome";
import { readFile } from "./OdinPromptDialog";
import { BUTTON, PILL } from "./pill";
import { matchRepos, repoLabel } from "./repo-picker";
import {
	completeTaskSkill,
	enterPicks,
	matchSkills,
	taskSkillToken,
} from "./skill-picker";
import { WherePicker } from "./WherePicker";

/** Adds lines under the task, as their own paragraph when it has only a title. */
const appendLines = (text: string, lines: string[]) =>
	[text.includes("\n") ? text : `${text}\n`, ...lines].join("\n");

/**
 * One field under the box: its name inside the outline, then the control.
 * Skill, Doc, Repo and Priority all share it, so the row reads as a set of
 * matching pills - and when the dialog is narrow it wraps as one set, left to
 * right, instead of stranding one field alone at the far side of a second line.
 */
export const FIELD =
	"inline-flex h-6 shrink-0 items-center rounded-[6px] bg-secondary ring-1 ring-inset ring-border transition-[box-shadow] focus-within:ring-primary/60";
/** The field's name, inside the outline. */
const FIELD_LABEL = "select-none pl-2 pr-1.5 text-[11px] text-muted-foreground";
/** The typed part of a field: Skill's search, Repo's search. */
const FIELD_INPUT =
	"h-full min-w-0 bg-transparent pr-2 text-[11px] font-semibold outline-none placeholder:font-normal placeholder:text-muted-foreground";
/** The picked part of a field: Priority. */
export const FIELD_SELECT =
	"h-full cursor-pointer bg-transparent pr-1 text-[11px] font-semibold outline-none [color-scheme:inherit]";
/** A field that is one menu and nothing else: Doc, and the dialog's Where. */
const FIELD_MENU =
	"h-6 shrink-0 cursor-pointer rounded-[6px] bg-secondary px-1.5 text-[11px] font-semibold outline-none ring-1 ring-inset ring-border transition-[color,box-shadow] [color-scheme:inherit] focus:ring-primary/60";

/** Advanced's fields: each one stretched to its column, inputs filling it. */
const TWO_EVEN_COLUMNS =
	"grid grid-cols-2 [&>*]:min-w-0 [&>*>input]:grow [&>*>select]:min-w-0 [&>*>select]:grow";

/** What the box takes on a drop or paste: photos, videos and markdown docs. */
const isAttachable = (file: File) =>
	/^(image|video)\//.test(file.type) || /\.(md|pdf)$/i.test(file.name);

/**
 * Dropped or pasted photos, videos and PDFs, as paths the session can open. A task
 * is one string in localStorage, so it holds paths, never bytes: a file from
 * Finder is cited where it lies, a pasted screenshot is saved to disk first.
 * Imported on use so the box still renders without Electron (the tests).
 */
export async function attachmentPaths(files: File[]): Promise<string[]> {
	const [{ electronTrpcClient }, { parseDataUrl }] = await Promise.all([
		import("renderer/lib/trpc-client"),
		import("renderer/hooks/useLaunchTaskSession"),
	]);
	return Promise.all(
		files.map(async (file) => {
			const path = window.webUtils.getPathForFile(file);
			if (path) return path;
			const { dataUrl = "" } = await readFile(file);
			return electronTrpcClient.system.saveAttachment.mutate(
				parseDataUrl(dataUrl),
			);
		}),
	);
}

/**
 * A line that is nothing but an attachment's path: absolute (or under ~), to
 * a photo, video, markdown doc or PDF. The box shows such a line as a chip under
 * the text, never as text. The chat view reads the same lines as previews.
 */
export const isAttachmentLine = (line: string): boolean => {
	const text = line.trim();
	return (
		/^(\/|~\/|[A-Za-z]:[\\/])/.test(text) &&
		(!!getImageMimeType(text) || isVideoFile(text) || /\.(md|pdf)$/i.test(text))
	);
};

/**
 * A task string apart: the text you typed, and the attachment paths on lines
 * of their own. The blank line `joinAttachments` puts before the paths comes
 * off the text too, so the two round-trip and the textbox never grows a line.
 */
export function splitAttachments(value: string): {
	text: string;
	paths: string[];
} {
	const lines = value.split("\n");
	// Once each: the same file pasted twice is one attachment, and one chip.
	const paths = [
		...new Set(lines.filter(isAttachmentLine).map((line) => line.trim())),
	];
	if (paths.length === 0) return { text: value, paths };
	const text = lines.filter((line) => !isAttachmentLine(line)).join("\n");
	return { text: text.endsWith("\n") ? text.slice(0, -1) : text, paths };
}

/**
 * The task string back: the text, then the paths as their own paragraph at
 * the end, where the session's prompt picks them up like any other text.
 */
export const joinAttachments = (text: string, paths: string[]): string =>
	paths.length === 0 ? text : `${text}\n\n${paths.join("\n")}`;

const baseName = (path: string) => path.split(/[\\/]/).pop() || path;

/**
 * Where the renderer loads an attached image from: a pasted screenshot lives
 * in ~/.odin/attachments, served by name; any other image by its path.
 */
export const attachmentSrc = (path: string): string =>
	/[\\/]\.odin[\\/]attachments[\\/][^\\/]+$/.test(path)
		? ATTACHMENT_URL + encodeURIComponent(baseName(path))
		: `odin-attachment://local${path.startsWith("/") ? "" : "/"}${encodeURI(path)}`;

/**
 * One attachment under the text: a photo as its thumbnail, a video or doc by
 * name. Clicking it takes it off the task, like the New Task dialog's.
 */
function AttachmentChip({
	path,
	onRemove,
}: {
	path: string;
	onRemove: () => void;
}) {
	const name = baseName(path);
	// An image the protocol can't serve (a format Chromium doesn't draw, a
	// path it can't reach) falls back to its name.
	const [broken, setBroken] = useState(false);
	const image = !broken && !!getImageMimeType(path);
	return (
		<button
			type="button"
			title={`Remove ${name}`}
			onClick={onRemove}
			className={cn(
				"group relative h-14 shrink-0 overflow-hidden rounded-[6px] border border-border bg-card",
				image ? "w-14" : "max-w-[160px] px-2",
			)}
		>
			{image ? (
				<img
					src={attachmentSrc(path)}
					alt={name}
					onError={() => setBroken(true)}
					className="size-full object-cover"
				/>
			) : (
				<span className="flex size-full flex-col items-center justify-center gap-0.5 text-[10px] leading-tight text-muted-foreground">
					<span className="text-[14px]">{isVideoFile(path) ? "🎬" : "📄"}</span>
					<span className="w-full truncate text-center">{name}</span>
				</span>
			)}
			<span className="absolute inset-0 hidden items-center justify-center bg-black/60 text-[11px] font-semibold text-danger group-hover:flex">
				remove
			</span>
		</button>
	);
}

/**
 * Photos, videos and docs pasted or dropped on a box a task is written in:
 * its text without their paths, and their chips to show under it.
 */
export function useAttachments({
	value,
	onChange,
	onSubmit,
}: {
	value: string;
	onChange: (text: string) => void;
	onSubmit: () => void;
}) {
	// What the textbox shows is the text alone; the paths ride along as chips.
	const { text, paths } = splitAttachments(value);
	// Every edit of the text puts the attachments back on the end of it.
	const change = (next: string) => onChange(joinAttachments(next, paths));
	// Attaching is async (a pasted screenshot is written to disk first), and
	// you may have typed more by the time it lands - append to what's there then.
	const latest = useRef(value);
	latest.current = value;
	// Screenshots still being saved, shown at once from their bytes. Saving a
	// big one (read, sent to the main process, written) takes a visible while.
	const [pending, setPending] = useState<{ file: File; url: string }[]>([]);
	// Send pressed while one was saving: it goes once the paths are in.
	const submitWhenSaved = useRef(false);
	useEffect(() => {
		if (pending.length > 0 || !submitWhenSaved.current) return;
		submitWhenSaved.current = false;
		onSubmit();
	}, [pending.length, onSubmit]);
	const submit = () => {
		if (pending.length > 0) submitWhenSaved.current = true;
		else onSubmit();
	};
	const attach = (list: FileList, event: React.SyntheticEvent) => {
		const files = [...list].filter(isAttachable);
		if (files.length === 0) return;
		event.preventDefault();
		// A file from Finder already has a path; only a pasted one waits.
		const saving = files
			.filter((file) => !window.webUtils.getPathForFile(file))
			.map((file) => ({ file, url: URL.createObjectURL(file) }));
		setPending((list) => [...list, ...saving]);
		const done = () => {
			setPending((list) => list.filter((item) => !saving.includes(item)));
			for (const { url } of saving) URL.revokeObjectURL(url);
		};
		attachmentPaths(files)
			.then((added) => {
				const current = splitAttachments(latest.current);
				onChange(joinAttachments(current.text, [...current.paths, ...added]));
				done();
			})
			.catch(() => {
				submitWhenSaved.current = false;
				done();
				toast.error("Couldn't attach that file");
			});
	};

	const chips = (paths.length > 0 || pending.length > 0) && (
		<div className="flex flex-wrap gap-1.5">
			{paths.map((path) => (
				<AttachmentChip
					key={path}
					path={path}
					onRemove={() =>
						onChange(
							joinAttachments(
								text,
								paths.filter((other) => other !== path),
							),
						)
					}
				/>
			))}
			{pending.map(({ file, url }) => (
				<span
					key={url}
					title={`Saving ${file.name || "pasted image"}`}
					className="h-14 w-14 shrink-0 overflow-hidden rounded-[6px] border border-border bg-card opacity-60"
				>
					{file.type.startsWith("image/") && (
						<img src={url} alt="" className="size-full object-cover" />
					)}
				</span>
			))}
		</div>
	);
	return {
		text,
		paths,
		change,
		submit,
		attach,
		saving: pending.length > 0,
		chips,
	};
}

/**
 * The skill menu of a box a task is written in: typing "/" at the head of the
 * title lists the skills. Call `onType` on each edit, and `onKeyDown` before
 * the box's own keys - a key the menu took has its default prevented.
 */
export function useSkillMenu({
	textbox,
	text,
	skills,
	onChange,
}: {
	textbox: RefObject<HTMLTextAreaElement | null>;
	text: string;
	skills?: AgentSkill[];
	onChange: (text: string) => void;
}) {
	// Typing "/" at the head of the title opens the skill menu, like the
	// session composer's. Opened by an edit, not by the text: an edit box that
	// already reads "/gdpr" mustn't open on a menu.
	const [menuAt, setMenuAt] = useState<{ left: number; top: number } | null>(
		null,
	);
	const [selectedSkill, setSelectedSkill] = useState(0);
	const token = menuAt && skills ? taskSkillToken(text) : undefined;
	const skillHits =
		token === undefined || !skills ? [] : matchSkills(skills, token, 7);
	const activeSkill = Math.min(
		selectedSkill,
		Math.max(skillHits.length - 1, 0),
	);
	const pickSkill = (name: string) => {
		const next = completeTaskSkill(text, name);
		onChange(next);
		setMenuAt(null);
		// The caret goes after the skill, where the title is typed next.
		const end = next.split("\n")[0]?.length ?? 0;
		requestAnimationFrame(() => textbox.current?.setSelectionRange(end, end));
	};
	const onKeyDown = (event: React.KeyboardEvent) => {
		if (skillHits.length === 0) return;
		// While the menu is open it owns these keys - Escape closes the menu,
		// not the box, and Enter picks rather than starting a new line.
		if (event.key === "Escape") {
			event.preventDefault();
			event.stopPropagation();
			setMenuAt(null);
			return;
		}
		if (event.key === "ArrowDown" || event.key === "ArrowUp") {
			event.preventDefault();
			const step = event.key === "ArrowDown" ? 1 : skillHits.length - 1;
			setSelectedSkill((index) => (index + step) % skillHits.length);
			return;
		}
		const match = skillHits[activeSkill];
		if (!match) return;
		// Enter picks only a name you were typing, so "/foo" + Enter on a
		// description-only hit is still a newline.
		const pick =
			event.key === "Tab" ||
			(event.key === "Enter" &&
				!isHotkey("SUBMIT", event.nativeEvent) &&
				enterPicks(match.name, token ?? ""));
		if (pick) {
			event.preventDefault();
			event.stopPropagation();
			pickSkill(match.name);
		}
	};
	const onType = () => {
		// Fixed, measured here: the compose rows sit in a scroll
		// container that would clip a menu positioned inside it.
		const rect = textbox.current?.getBoundingClientRect();
		if (rect) setMenuAt({ left: rect.left + 8, top: rect.top + 30 });
		setSelectedSkill(0);
	};
	const menu = menuAt && skillHits.length > 0 && (
		<SkillMenu
			at={menuAt}
			skills={skillHits}
			active={activeSkill}
			onHover={setSelectedSkill}
			onPick={pickSkill}
		/>
	);
	return { menu, onType, onKeyDown, onBlur: () => setMenuAt(null) };
}

/**
 * The box you write a task in - compose row, edit row and the hotkey's quick
 * capture all use this one, so priority works the same in all three.
 *
 * One textbox: the first line names the card, the rest is the brief. A pasted
 * or dropped file is a chip under it, not a line in it - the task string
 * still carries the path, the box just never shows it as text.
 *
 * Ctrl/⌘+Enter adds/saves, plain Enter is a newline, Escape
 * cancels. Plain Enter never submits - it fired half-written tasks.
 */
export function TaskBox({
	value,
	placeholder,
	autoFocus,
	hidePriority,
	compact,
	skills,
	docs,
	repos,
	repo,
	onRepoChange,
	recentRepos,
	onChange,
	onSubmit,
	onCancel,
	submitLabel,
	extraFields,
	advanced,
	hostName,
	onHostNameChange,
}: {
	value: string;
	placeholder?: string;
	autoFocus?: boolean;
	/** Automations are scheduled, not ranked - the picker means nothing there. */
	hidePriority?: boolean;
	/**
	 * Folded to its title line until it's focused or holds text. For a box
	 * that sits above a list you came to read; ⌘N opens the full one anyway.
	 */
	compact?: boolean;
	/**
	 * The skills this box can offer. Passed in rather than fetched so the box
	 * stays a plain component - nothing here needs a tRPC context. Without it
	 * there's no Skill menu, and a skill typed into the title still works.
	 */
	skills?: AgentSkill[];
	/** Saved knowledge docs (system.listDocs). Passed in like `skills`. */
	docs?: OdinDoc[];
	/**
	 * The checkouts a session could run in. Passed with `onRepoChange`, the box
	 * shows a Repo field; `repo` is the current pick ("" / absent = none). Held
	 * apart from the text, unlike skill and priority - a path has no typed form
	 * worth teaching.
	 */
	repos?: string[];
	repo?: string;
	onRepoChange?: (repo: string) => void;
	/** One-click picks under the fields, newest first - like New Task's Recent row. */
	recentRepos?: string[];
	onChange: (text: string) => void;
	onSubmit: () => void;
	onCancel?: () => void;
	/** Shows a button that does what Ctrl/⌘+Enter does. */
	submitLabel?: string;
	/** More fields after Priority - the new task's Up next, due date and the rest. */
	extraFields?: ReactNode;
	/**
	 * The fields fold under an "Advanced" toggle, in two columns, so the box is
	 * the text and the footer until you need more. The New Task dialog's.
	 */
	advanced?: boolean;
	/**
	 * Passed with `onHostNameChange`, the box shows a Host field under Advanced
	 * that pins the launch to a named cluster host. "" or absent: let the
	 * cluster pick the freest host, the way the Remote switch does on its own.
	 */
	hostName?: string;
	onHostNameChange?: (name: string) => void;
}) {
	const { text, change, submit, attach, saving, chips } = useAttachments({
		value,
		onChange,
		onSubmit,
	});
	// From the whole string: a screenshot pasted with nothing typed is a task
	// too - its path names it, and Start sends it to the agent on its own.
	const title = parseTask(value).title;
	const [focused, setFocused] = useState(false);
	const [advancedOpen, setAdvancedOpen] = useState(false);
	const showFields = !advanced || advancedOpen;
	const folded = !!compact && !focused && !value.trim() && !saving;
	const textbox = useRef<HTMLTextAreaElement>(null);
	const skillMenu = useSkillMenu({ textbox, text, skills, onChange: change });
	// Send (⌘Enter unless rebound) submits from anywhere in the box - Skill,
	// Repo and Priority too, since they are where you finish a task.
	const keys = (event: React.KeyboardEvent) => {
		if (isHotkey("SUBMIT", event.nativeEvent)) {
			event.preventDefault();
			submit();
		}
		if (event.key === "Escape") onCancel?.();
	};

	return (
		// Focus is tracked here, not on the fieldset: Skill, Repo and Priority sit
		// below it, and moving into one of them must not fold the box away.
		// biome-ignore lint/a11y/noStaticElementInteractions: focus and keys bubble up from the fields, nothing here is clickable
		<div
			className="flex h-full min-h-0 flex-col gap-2"
			onFocus={() => setFocused(true)}
			onKeyDown={keys}
			onBlur={(event) => {
				if (!event.currentTarget.contains(event.relatedTarget))
					setFocused(false);
			}}
		>
			{/* grow, not flex-1: the basis stays the rows=2 height, so inline use is
			    unchanged and only a resized dialog hands it extra room. */}
			<fieldset
				aria-label="Task"
				onDragOver={(event) => {
					if (event.dataTransfer.types.includes("Files"))
						event.preventDefault();
				}}
				onDrop={(event) => attach(event.dataTransfer.files, event)}
				onPaste={(event) => attach(event.clipboardData.files, event)}
				// A floor of about two lines: in a dialog of fixed height the text
				// is the only part that gives, and a pasted screenshot's chip row
				// once squeezed it to nothing.
				className={cn(
					"flex min-w-0 grow flex-col overflow-hidden rounded-[10px] border bg-card transition-[border-color,box-shadow] focus-within:border-primary/70 focus-within:shadow-[0_0_0_3px_color-mix(in_oklab,var(--primary)_18%,transparent)]",
					folded
						? "min-h-0 border-dashed border-border"
						: "min-h-[60px] border-border",
				)}
			>
				<textarea
					ref={textbox}
					value={text}
					placeholder={placeholder ?? "What needs doing?"}
					// biome-ignore lint/a11y/noAutofocus: the edit box replaces the row you clicked
					autoFocus={autoFocus}
					rows={folded ? 1 : 3}
					aria-label="Task"
					onChange={(event) => {
						change(event.target.value);
						skillMenu.onType();
					}}
					onKeyDown={skillMenu.onKeyDown}
					onBlur={skillMenu.onBlur}
					className="w-full min-h-0 grow resize-none bg-transparent px-3 py-2 text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
				/>
			</fieldset>
			{skillMenu.menu}
			{chips}
			{/* The picker doesn't hold a value of its own: it rewrites the "!"s in
			    the text, which is what the store reads either way. Typing "!" and
			    picking Low are the same edit, so neither can go stale. Medium is
			    the no-"!"s case, so the box you just typed into already reads as it. */}
			{/* Inline: left to right, wrapping as a set - nothing is pushed to the
			    far edge, so a narrow box never leaves one field alone on a second
			    line, and nothing in it grows as you type. Advanced: two columns. */}
			{!folded && advanced && (
				<button
					type="button"
					aria-expanded={advancedOpen}
					onClick={() => setAdvancedOpen((open) => !open)}
					className="flex items-center gap-1 self-start text-[11px] font-semibold text-muted-foreground transition-colors hover:text-foreground"
				>
					<LuChevronRight
						className={cn(
							"size-3 transition-transform",
							advancedOpen && "rotate-90",
						)}
					/>
					Advanced
					{/* Folded, the repo still says where the session will run. */}
					{!advancedOpen && repo && (
						<span className="font-normal">· {repoLabel(repo)}</span>
					)}
				</button>
			)}
			{!folded && showFields && (
				<div
					className={cn(
						"gap-1.5",
						advanced ? TWO_EVEN_COLUMNS : "flex flex-wrap items-center",
					)}
				>
					{skills && skills.length > 0 && (
						<SkillSelect skills={skills} value={text} onChange={change} />
					)}
					{docs && docs.length > 0 && (
						// An action, not a value - picking adds a line to the brief and the
						// menu resets - so it reads "+ Doc", not as a field holding a doc.
						<select
							aria-label="Doc"
							title="Add a saved doc to the brief - the session reads it for context"
							value=""
							onChange={(event) =>
								change(
									appendLines(text, [`Context doc: ${event.target.value}`]),
								)
							}
							// Fixed width: it always shows "+ Doc", so sizing it to the
							// longest title only pushed the fields after it onto a second line.
							className={cn(
								FIELD_MENU,
								advanced ? "w-full" : "w-[66px]",
								"text-muted-foreground hover:text-foreground",
							)}
						>
							<option value="" disabled>
								+ Doc
							</option>
							{docs.map((doc) => (
								<option key={doc.path} value={doc.path}>
									{doc.title}
								</option>
							))}
						</select>
					)}
					{repos && repos.length > 0 && onRepoChange && (
						<RepoSelect
							repos={repos}
							value={repo ?? ""}
							onChange={onRepoChange}
						/>
					)}
					{!hidePriority && (
						<label className={FIELD}>
							<span className={FIELD_LABEL}>Priority</span>
							<select
								aria-label="Priority"
								title="Or lead the title with ! (Low) or !!! (High) - no ! is Medium"
								value={parseTask(text).priority}
								onChange={(event) =>
									change(withPriority(text, Number(event.target.value)))
								}
								className={cn(FIELD_SELECT, "text-foreground")}
							>
								{/* Levels only - slot 0 ("None") is legacy storage, not a choice. */}
								{PRIORITY_LABELS.slice(1).map((label, index) => (
									<option key={label} value={index + 1}>
										{label}
									</option>
								))}
							</select>
						</label>
					)}
					{onHostNameChange && (
						<HostSelect value={hostName ?? ""} onChange={onHostNameChange} />
					)}
					{extraFields}
					{submitLabel && (
						<button
							type="button"
							disabled={!title.trim() && !saving}
							onClick={submit}
							className={cn(ROW_PRIMARY_BUTTON, "ml-auto")}
						>
							{submitLabel}
						</button>
					)}
				</div>
			)}
			{!folded &&
				showFields &&
				onRepoChange &&
				recentRepos &&
				recentRepos.length > 0 && (
					<div className="flex flex-wrap items-center gap-1.5">
						<span className="select-none text-[11px] text-muted-foreground">
							Recent
						</span>
						{recentRepos.map((path) => (
							<button
								key={path}
								type="button"
								title={path}
								aria-pressed={repo === path}
								onClick={() => onRepoChange(repo === path ? "" : path)}
								className={cn(
									"h-6 max-w-[160px] truncate rounded-[6px] px-2 text-[11px] font-semibold transition-colors",
									repo === path ? BUTTON.selected : BUTTON.secondary,
								)}
							>
								{repoLabel(path)}
							</button>
						))}
					</div>
				)}
		</div>
	);
}

/**
 * Which skill the session opens with - the agent's own list, read off disk in
 * the main process.
 *
 * It writes a leading `/name` into the text rather than holding a value of its
 * own, exactly like the priority picker writes "!"s: typing `/gdpr` and
 * picking it from here are the same edit, so the menu and the box can't
 * disagree, and the edit box round-trips through one string.
 */
/**
 * Which skill the session opens with - the agent's own list, read off disk in
 * the main process.
 *
 * Picking writes a leading `/name` into the text rather than holding a value
 * of its own, exactly like the priority picker writes "!"s: typing `/gdpr`
 * into the title and choosing it here are the same edit, so the two can't
 * disagree and the edit box round-trips through one string.
 *
 *
 * It's `fixed` and measured on open because the rows it appears in live in a
 * scroll container, which would clip an absolutely-positioned menu.
 */
function SkillSelect({
	skills,
	value,
	onChange,
}: {
	skills: AgentSkill[];
	value: string;
	onChange: (text: string) => void;
}) {
	const current = parseTask(value).skill;
	const known = skills.some((skill) => skill.name === current);
	// null = not searching, so the box shows the skill that's set.
	const [query, setQuery] = useState<string | null>(null);
	const [selected, setSelected] = useState(0);
	const [at, setAt] = useState<{ left: number; top: number } | null>(null);
	const box = useRef<HTMLInputElement>(null);
	// Escape has to abandon the search, but blurring the box is what dismisses
	// it - and the blur handler would then commit the half-typed query. A ref,
	// not state: it is read inside the blur that Escape itself triggers, before
	// React has re-rendered.
	const abandoned = useRef(false);

	const matches = query === null ? [] : matchSkills(skills, query, 7);
	const active = Math.min(selected, Math.max(matches.length - 1, 0));

	const open = () => {
		const rect = box.current?.getBoundingClientRect();
		if (rect) setAt({ left: rect.left, top: rect.bottom + 4 });
		setQuery(current);
		setSelected(0);
	};
	const close = () => {
		setQuery(null);
		setAt(null);
	};
	const commit = (name: string) => {
		// A pasted "/gdpr" is the obvious move, and a space would split the token
		// in two, so both are cleaned off before it's written.
		onChange(
			withSkill(value, name.trim().replace(/^\/+/, "").split(/\s/)[0] ?? ""),
		);
		close();
	};

	return (
		<>
			<label className={FIELD}>
				<span className={FIELD_LABEL}>Skill</span>
				<input
					ref={box}
					aria-label="Skill"
					placeholder="search…"
					spellCheck={false}
					autoComplete="off"
					title="Open the session by running this skill, with the title as its argument. Type to search - by name or by what it does."
					value={query ?? current}
					onFocus={open}
					onChange={(event) => {
						setQuery(event.target.value);
						setSelected(0);
					}}
					onBlur={() => {
						if (abandoned.current) {
							abandoned.current = false;
							return close();
						}
						commit(query ?? current);
					}}
					onKeyDown={(event) => {
						if (event.key === "Escape") {
							// Only this box: Escape in the compose row would otherwise
							// throw away the task you were writing too.
							event.preventDefault();
							event.stopPropagation();
							abandoned.current = true;
							box.current?.blur();
							return;
						}
						if (matches.length === 0) return;
						if (event.key === "ArrowDown" || event.key === "ArrowUp") {
							event.preventDefault();
							const step = event.key === "ArrowDown" ? 1 : matches.length - 1;
							setSelected((index) => (index + step) % matches.length);
							return;
						}
						// Tab only completes a search you typed: tabbing past the box
						// must not fill in the top of the list.
						const searched = query !== null && query !== current;
						// ⌘Enter is Send, so it carries on up to the box.
						const pick =
							(event.key === "Enter" &&
								!isHotkey("SUBMIT", event.nativeEvent)) ||
							(event.key === "Tab" && searched);
						if (pick) {
							event.preventDefault();
							// Enter here picks a skill; it must not also submit the task.
							event.stopPropagation();
							const match = matches[active];
							if (match) commit(match.name);
						}
					}}
					className={cn(
						FIELD_INPUT,
						"w-[112px]",
						// Amber, not red: a name the list doesn't know is usually a skill
						// installed on another machine, not a typo.
						current && !known ? "text-attention" : "text-foreground",
					)}
				/>
			</label>
			{current && !known && query === null && (
				// col-span-2: in Advanced's grid it takes its own row, so the fields after it stay paired.
				<span className="col-span-2 text-[11px] text-muted-foreground">
					not installed
				</span>
			)}
			{at && matches.length > 0 && (
				<SkillMenu
					at={at}
					skills={matches}
					active={active}
					onHover={setSelected}
					onPick={commit}
				/>
			)}
		</>
	);
}

/**
 * The list of skill matches - under the Skill field, and under the title when
 * you type "/" there. `fixed`, in viewport coordinates, so a scroll container
 * around the box can't clip it.
 */
function SkillMenu({
	at,
	skills,
	active,
	onHover,
	onPick,
}: {
	at: { left: number; top: number };
	skills: AgentSkill[];
	active: number;
	onHover: (index: number) => void;
	onPick: (name: string) => void;
}) {
	return (
		<div
			style={{ left: at.left, top: at.top }}
			className="fixed z-50 w-[340px] overflow-hidden rounded-[7px] border border-border bg-card shadow-[0_12px_40px_rgba(0,0,0,0.6)]"
		>
			{skills.map((skill, index) => (
				<button
					key={skill.name}
					type="button"
					onMouseMove={() => onHover(index)}
					// The box keeps focus: mousedown fires before blur, so the pick
					// lands instead of the blur closing or committing the search.
					onMouseDown={(event) => {
						event.preventDefault();
						onPick(skill.name);
					}}
					className={cn(
						"flex w-full items-baseline gap-2 px-2.5 py-1 text-left",
						index === active &&
							"bg-primary/15 shadow-[inset_2px_0_0_var(--primary)]",
					)}
				>
					<span className="shrink-0 font-mono text-[11px] font-semibold text-foreground">
						/{skill.name}
					</span>
					<span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
						{skill.description}
					</span>
				</button>
			))}
		</div>
	);
}

/**
 * Which checkout the session starts in - the New Task dialog's search.
 *
 * Resolved on every keystroke: exactly one hit is the pick, anything else is
 * none. Leaving the field rewrites a pick as its short `parent/name`, so the
 * box shows which repo it landed on instead of the head of a long path. The
 * state is the text colour - green picked, red not - with the why in the
 * tooltip, so the row never grows a note and wraps.
 */
function RepoSelect({
	repos,
	value,
	onChange,
}: {
	repos: string[];
	value: string;
	onChange: (repo: string) => void;
}) {
	// A label first: "private/odin" must not go ambiguous over the worktrees
	// that live under that checkout.
	const resolve = (text: string): { repo: string; hits: number } => {
		const labelled = repos.find((path) => repoLabel(path) === text.trim());
		if (labelled) return { repo: labelled, hits: 1 };
		const hits = matchRepos(repos, text);
		return {
			repo: hits.length === 1 ? (hits[0] as string) : "",
			hits: hits.length,
		};
	};
	const [query, setQuery] = useState(value ? repoLabel(value) : "");
	const { hits } = resolve(query);
	// Set from outside (the compose row clearing after Enter): follow it. Typing
	// can't trip this - every keystroke writes back what the text resolves to.
	// Only when the text would change: a repo the list doesn't have, or one
	// that shares its label with another, never resolves back to itself, and
	// setting the same text again on every render is an endless loop.
	const label = value ? repoLabel(value) : "";
	if (resolve(query).repo !== value && query !== label) setQuery(label);
	const unresolved = query.trim() !== "" && !value;
	return (
		<>
			<label className={FIELD}>
				<span className={FIELD_LABEL}>Repo</span>
				<input
					list="odin-task-repos"
					aria-label="Repo"
					value={query}
					spellCheck={false}
					autoComplete="off"
					placeholder="agent picks"
					title={
						value
							? value
							: unresolved
								? hits > 1
									? `${hits} repos match - type more of the name`
									: "No repo matches - the session will start without one"
								: "The checkout the session starts in. Type to search."
					}
					onChange={(event) => {
						setQuery(event.target.value);
						onChange(resolve(event.target.value).repo);
					}}
					onBlur={() => value && setQuery(repoLabel(value))}
					// Same :autofill override as the New Task dialog - a picked option
					// otherwise paints white-on-black over any bg-*.
					className={cn(
						FIELD_INPUT,
						"w-[124px] [color-scheme:inherit] autofill:shadow-[inset_0_0_0_1000px_var(--secondary)] autofill:[-webkit-text-fill-color:var(--foreground)]",
						value
							? "text-foreground"
							: unresolved
								? "text-danger"
								: "text-muted-foreground",
					)}
				/>
			</label>
			<datalist id="odin-task-repos">
				{repos.map((path) => (
					<option key={path} value={path}>
						{repoLabel(path)}
					</option>
				))}
			</datalist>
		</>
	);
}

/**
 * Which cluster host the session runs on - the New Task dialog's Advanced.
 *
 * The list shows the main host first, then every cluster extra; "(auto)" means
 * let hostFor pick the one with the most free memory, as a Remote launch does
 * on its own. Nothing shows when no remote host is set up, or when the cluster
 * has only one host (there is nothing to pick between).
 */
function HostSelect({
	value,
	onChange,
}: {
	value: string;
	onChange: (name: string) => void;
}) {
	const { data } = electronTrpc.remoteHost.get.useQuery();
	const host = data?.host;
	if (!host) return null;
	const hosts = [host, ...(data?.cluster ?? [])].map(
		({ name, instanceId }) => name || instanceId,
	);
	if (hosts.length < 2) return null;
	return (
		<label className={FIELD}>
			<span className={FIELD_LABEL}>Host</span>
			<select
				aria-label="Host"
				title="The cluster host to run on. (auto) picks the host with the most free memory."
				value={value}
				onChange={(event) => onChange(event.target.value)}
				className={cn(
					FIELD_SELECT,
					value ? "text-foreground" : "text-muted-foreground",
				)}
			>
				<option value="">(auto)</option>
				{hosts.map((name) => (
					<option key={name} value={name}>
						{name}
					</option>
				))}
			</select>
		</label>
	);
}

/** The checkout a task's session runs in, on its row. */
export function RepoChip({ repo }: { repo: string }) {
	return (
		<span
			title={`Runs in ${repo}`}
			className="rounded-[5px] bg-secondary px-[7px] py-[1px] font-semibold text-muted-foreground"
		>
			{repoLabel(repo)}
		</span>
	);
}

/** The skill a task runs, on its row. Green, matching the composer's menu. */
export function SkillChip({ skill }: { skill: string }) {
	return (
		<span
			title={`Runs /${skill}`}
			className={cn(
				"rounded-[5px] px-[7px] py-[1px] font-mono font-medium",
				PILL.neutral,
			)}
		>
			/{skill}
		</span>
	);
}

/**
 * One Odin wrote, not you.
 *
 * Its own colour rather than a quiet grey note: on a list you scan, the
 * question a built-in raises is "where did THAT come from?", and an answer
 * pitched at the same weight as "last ran never" doesn't get read. Violet is
 * free - amber already means scheduled, green means skill, red means urgent -
 * and the row keeps the amber edge, because a built-in is still an automation.
 */
export function BuiltinChip() {
	return (
		<span
			title="Odin ships with this one. Edit it, retime it, pause it or delete it like any other - deleting is final, it won't come back."
			className={cn(
				"inline-flex items-center gap-1 rounded-[5px] px-[7px] py-[1px] font-semibold",
				PILL.brand,
			)}
		>
			<LuSparkles className="size-3" />
			Built-in
		</span>
	);
}

/**
 * Quieter the lower it is - High has to be the one that catches the eye, and
 * Medium is on most rows now that it's the default, so it can't shout.
 */
const PRIORITY_CHIP = [
	"",
	"bg-card text-faint-foreground",
	"bg-secondary text-muted-foreground",
	PILL.danger,
];

/** A task's priority on its row. Every task has one - no "!"s means Medium. */
export function PriorityChip({ priority }: { priority?: number }) {
	const level = priorityOf({ priority });
	return (
		<span
			className={cn(
				"rounded-[5px] px-[7px] py-[1px] font-semibold",
				PRIORITY_CHIP[level],
			)}
		>
			{PRIORITY_LABELS[level]}
		</span>
	);
}

/**
 * How a next run is written, everywhere it's written. Weekday AND date: "next
 * Fri 04:00" reads as this week, and a schedule three months out would be
 * saying something false.
 */
export const NEXT_RUN_FORMAT: Intl.DateTimeFormatOptions = {
	weekday: "short",
	day: "numeric",
	month: "short",
	hour: "2-digit",
	minute: "2-digit",
};

/**
 * What marks an automation out from the tasks around it: violet (Odin runs
 * it, like Night Agent and auto-started sessions), a clock, and
 * the schedule itself rather than a priority - an automation isn't urgent or
 * not, it's due or it isn't. Paused says so in place of the next run, because
 * "every day at 9" on a row that will never fire is a lie.
 */
export function AutomationChip({
	cron,
	paused,
}: {
	cron: string;
	paused?: boolean;
}) {
	const next = paused ? null : nextRun(cron);
	return (
		<span
			title={
				paused
					? `Paused - schedule "${cron}" is not running`
					: `Runs on "${cron}"`
			}
			className={cn(
				"inline-flex items-center gap-1 rounded-[5px] px-[7px] py-[1px] font-semibold",
				paused ? "bg-card text-faint-foreground" : PILL.brand,
			)}
		>
			<LuClock className="size-3" />
			{/* In words, not in cron: this row is being scanned, not edited, and
			    "0 9 * * 1-5" is something you decode. The panel is where the
			    expression itself is worth seeing, and the tooltip has it here. */}
			<span>{describeCron(cron)}</span>
			<span className="font-normal opacity-70">
				{paused
					? "paused"
					: next
						? `· next ${next.toLocaleString(undefined, NEXT_RUN_FORMAT)}`
						: "· never fires"}
			</span>
		</span>
	);
}

/**
 * The side panel's fields, set while you write the task: Up next (start or
 * end of the queue), Due, Status and Type. Priority stays in the text ("!"s).
 */
export function NewTaskFieldsPicker({
	value,
	onChange,
}: {
	value: NewTaskFields;
	onChange: (value: NewTaskFields) => void;
}) {
	return (
		<>
			<label className={FIELD}>
				<span className={FIELD_LABEL}>Up next</span>
				<select
					aria-label="Up next"
					title="Line it up on Up next, at the start or the end of the queue"
					value={value.upNext}
					onChange={(event) =>
						onChange({
							...value,
							upNext: event.target.value as NewTaskFields["upNext"],
						})
					}
					className={cn(FIELD_SELECT, "text-foreground")}
				>
					<option value="">No</option>
					<option value="top">Start of queue</option>
					<option value="end">End of queue</option>
				</select>
			</label>
			<label className={FIELD}>
				<span className={FIELD_LABEL}>Due</span>
				<input
					type="date"
					aria-label="Due"
					value={value.due}
					onChange={(event) => onChange({ ...value, due: event.target.value })}
					// Chromium draws the calendar popup in the element's own colour
					// scheme, and the app is dark whatever the OS is set to.
					style={{ colorScheme: "dark" }}
					className={cn(FIELD_SELECT, "text-foreground")}
				/>
			</label>
			<div className={FIELD}>
				<span className={FIELD_LABEL}>Status</span>
				<MetaOptionSelect
					kind="status"
					value={value.status}
					onChange={(status) => onChange({ ...value, status })}
					empty={<option value="">Waiting on you</option>}
					inputClassName={cn(FIELD_INPUT, "w-[140px] text-foreground")}
					select={(current, pick, options) => (
						<select
							aria-label="Status"
							value={current}
							onChange={(event) => pick(event.target.value)}
							className={cn(FIELD_SELECT, "text-foreground")}
						>
							{options}
						</select>
					)}
				/>
			</div>
			<div className={FIELD}>
				<span className={FIELD_LABEL}>Type</span>
				<MetaOptionSelect
					kind="type"
					value={value.type}
					onChange={(type) => onChange({ ...value, type })}
					empty={<option value="">No type</option>}
					inputClassName={cn(FIELD_INPUT, "w-[140px] text-foreground")}
					select={(current, pick, options) => (
						<select
							aria-label="Type"
							value={current}
							onChange={(event) => pick(event.target.value)}
							className={cn(FIELD_SELECT, "text-foreground")}
						>
							{options}
						</select>
					)}
				/>
			</div>
			<div className={FIELD}>
				<span className={FIELD_LABEL}>Project</span>
				<MetaOptionSelect
					kind="project"
					value={value.project}
					onChange={(project) => onChange({ ...value, project })}
					empty={<option value="">No project</option>}
					inputClassName={cn(FIELD_INPUT, "w-[140px] text-foreground")}
					select={(current, pick, options) => (
						<select
							aria-label="Project"
							value={current}
							onChange={(event) => pick(event.target.value)}
							className={cn(FIELD_SELECT, "text-foreground")}
						>
							{options}
						</select>
					)}
				/>
			</div>
		</>
	);
}

/** Where the dragged-out size lives between opens. */
const SIZE_KEY = "odin.quick-add-size";

/** A stored "620px,300px" back into the two inline styles, or null for the
    class defaults - an unset, half-written or hand-edited entry is not a size. */
export function parseSize(stored: string | null): [string, string] | null {
	const [width = "", height = ""] = (stored ?? "").split(",");
	return width.endsWith("px") && height.endsWith("px") ? [width, height] : null;
}

/**
 * Quick capture - the hotkey's box, over whatever you were looking at. The
 * task lands on My Tasks and you go back to what you were doing; walking to
 * the list to write it down is how a task gets lost on the way.
 */
export function QuickAddTask({
	onClose,
	defaultRepo = "",
}: {
	onClose: () => void;
	/** The repo to start from - the session you were in. It may arrive after
	    the box opens, and only fills a repo you haven't picked yet. */
	defaultRepo?: string;
}) {
	const {
		add,
		setOnHost: setTaskOnHost,
		setOnHostName: setTaskOnHostName,
	} = useMyTasks();
	const { startTask } = useStartTask();
	const startNow = useClaudeCommand((state) => state.startNow);
	const setStartNow = useClaudeCommand((state) => state.setStartNow);
	const { data: skills } = electronTrpc.skills.list.useQuery();
	const { data: docs } = electronTrpc.system.listDocs.useQuery();
	const { data: repos = [] } = electronTrpc.repos.list.useQuery();
	const recentRepos = useClaudeCommand((state) => state.recentRepos);
	const addRecentRepo = useClaudeCommand((state) => state.addRecentRepo);
	// Kept until the task is added: closing the box, a reload or a restart
	// brings it back the next time it opens.
	const [draft, setDraft, markSent] = usePersistedDraft("quick-add-task");
	const [repo, setRepo] = useState(defaultRepo);
	const pickedRepo = useRef(false);
	useEffect(() => {
		if (defaultRepo && !pickedRepo.current) setRepo(defaultRepo);
	}, [defaultRepo]);
	const model = useClaudeCommand((state) => state.model);
	const setModel = useClaudeCommand((state) => state.setModel);
	const [fields, setFields] = useState(NO_NEW_TASK_FIELDS);
	// This computer or the remote host, for the session Start now opens.
	// Undefined until picked, so the launch keeps Settings' rule.
	const [onHost, setOnHost] = useState<boolean>();
	// Picked under Advanced > Host; "" means let the cluster pick.
	const [onHostName, setOnHostName] = useState("");
	const dialog = useRef<HTMLDivElement>(null);
	const body = useRef<HTMLDivElement>(null);
	const { keys: submitKeys } = useHotkeyDisplay("SUBMIT");
	const startNowId = useId();

	// The height you picked - the class default, the stored size or a drag -
	// and the height the box last grew itself to. A style height that isn't the
	// grown one is a drag, and becomes the new floor.
	const picked = useRef(0);
	const grown = useRef("");

	// The size you last dragged it to. Chromium writes the drag straight into the
	// element's inline style, so the element is the only source worth reading:
	// restore it on open, write back the picked height on close, not the grown one.
	// A layout effect, so the grow below starts from the restored size.
	useLayoutEffect(() => {
		const box = dialog.current;
		if (!box) return;
		const size = parseSize(localStorage.getItem(SIZE_KEY));
		if (size) [box.style.width, box.style.height] = size;
		return () => {
			const height =
				box.style.height === grown.current
					? `${picked.current}px`
					: box.style.height;
			localStorage.setItem(SIZE_KEY, `${box.style.width},${height}`);
		};
	}, []);

	// A long brief, or a row of attachment chips under it, grows the box
	// instead of squeezing the text: back to the picked height, measure what
	// the text and the fields under it overflow by, add that. Up to max-h,
	// where the text scrolls. Before paint, so the box never jumps.
	const grow = useCallback(() => {
		const box = dialog.current;
		const content = body.current?.firstElementChild;
		const text = box?.querySelector("textarea");
		if (!box || !content || !text) return;
		// No stored size yet: both heights are "", so read the class default.
		if (!picked.current || box.style.height !== grown.current)
			picked.current = box.offsetHeight;
		box.style.height = `${picked.current}px`;
		const overflow =
			Math.max(0, text.scrollHeight - text.clientHeight) +
			Math.max(0, content.scrollHeight - content.clientHeight);
		box.style.height = `${picked.current + overflow}px`;
		grown.current = box.style.height;
	}, []);
	// biome-ignore lint/correctness/useExhaustiveDependencies: measure when the text changes
	useLayoutEffect(grow, [draft]);
	// A screenshot still saving shows its chip before the draft holds its
	// path, so a row coming or going is watched too, not only the text.
	useLayoutEffect(() => {
		const content = body.current?.firstElementChild;
		if (!content) return;
		const watch = new MutationObserver(grow);
		watch.observe(content, { childList: true });
		return () => watch.disconnect();
	}, [grow]);

	// Escape closes the box wherever the focus is - a menu, the Start now
	// switch, or nothing at all after a click on the box itself. On the
	// document, so a Skill menu that stops its own Escape still keeps it.
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape" && !event.defaultPrevented) onClose();
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [onClose]);

	const save = () => {
		// Same rule the store uses - no title, no task, so don't claim one. A
		// pasted screenshot on its own counts: its path is the title.
		if (!parseTask(draft).title) return onClose();
		const id = add(draft, undefined, repo);
		if (id) applyNewTaskFields(`task:${id}`, parseTask(draft).title, fields);
		// Kept on the task: its Start dialog opens on this pick later.
		if (id && !startNow && onHost !== undefined) setTaskOnHost(id, onHost);
		if (id && !startNow && onHostName) setTaskOnHostName(id, onHostName);
		markSent();
		if (repo) addRecentRepo(repo);
		onClose();
		if (!startNow) return void toast.success("Added to My Tasks");
		// The store puts a new task first, so that's the one just added.
		const task = useOdinTasks.getState().tasks[0];
		if (task)
			void startTask(task, {
				guidelines: "",
				images: [],
				onHost,
				onHostName: onHostName || undefined,
			});
	};

	return (
		<>
			<button
				type="button"
				aria-label="Cancel"
				className="fixed inset-0 z-40 cursor-default bg-black/50 bg-none"
				onClick={onClose}
			/>
			{/* Centred by auto margins, not a translate: a transformed box is the
			    containing block of every `fixed` descendant, and the Skill menu
			    places itself in viewport coordinates - inside a translated dialog
			    it landed off to the side and under this overflow clip, so it
			    never showed. min-h: a size dragged small before the footer
			    existed, read back from localStorage, must not squeeze the box
			    under three lines. */}
			<div
				ref={dialog}
				role="dialog"
				aria-modal="true"
				aria-label="New task"
				className="fixed inset-x-0 top-[12vh] z-50 mx-auto flex h-[300px] max-h-[80vh] min-h-[260px] w-[600px] min-w-[320px] max-w-[92vw] resize flex-col overflow-hidden rounded-[14px] border border-border bg-popover shadow-[0_24px_80px_rgba(0,0,0,0.6),inset_0_1px_0_rgb(255_255_255/0.04)]"
			>
				<div className="flex shrink-0 items-center px-4 pt-3 pb-2.5">
					<span className="text-[13px] font-semibold text-foreground">
						New task
					</span>
					<button
						type="button"
						aria-label="Close"
						onClick={onClose}
						className="-mr-1 ml-auto rounded-[6px] p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
					>
						<LuX className="size-4" />
					</button>
				</div>
				{/* At max-h on a short window this scrolls; visible, the fields slid under the footer. */}
				<div
					ref={body}
					className="flex min-h-0 grow flex-col overflow-y-auto px-4"
				>
					<TaskBox
						value={draft}
						autoFocus
						skills={skills}
						docs={docs}
						repos={repos}
						repo={repo}
						onRepoChange={(picked) => {
							pickedRepo.current = true;
							setRepo(picked);
						}}
						recentRepos={recentRepos.filter((path) => repos.includes(path))}
						placeholder="What needs doing?"
						onChange={setDraft}
						onSubmit={save}
						extraFields={
							<NewTaskFieldsPicker value={fields} onChange={setFields} />
						}
						advanced
						hostName={onHostName}
						onHostNameChange={(name) => {
							setOnHostName(name);
							// A pinned host means Remote: the launch sends it there,
							// so the footer switch follows along.
							if (name && onHost !== true) setOnHost(true);
						}}
					/>
				</div>
				{/* The footer is what a resize can't squeeze: TaskBox's brief takes
				    the slack, so the button never slides out of view. */}
				<div className="mt-3 flex shrink-0 items-center gap-3 border-t border-border bg-card/50 px-4 py-2.5">
					{/* A switch, not a checkbox: it's a mode the dialog remembers,
					    and the button says what it does. One line, never squeezed. */}
					<label
						htmlFor={startNowId}
						title="Start a session on it right away, not just add it to My Tasks"
						className="flex shrink-0 cursor-pointer select-none items-center gap-2 whitespace-nowrap text-[11px] font-semibold text-soft-foreground"
					>
						<Switch
							id={startNowId}
							checked={startNow}
							onCheckedChange={setStartNow}
						/>
						Start now
					</label>
					{/* With Start now it's where the session starts; without, the
					    task keeps it and its Start dialog opens on it. */}
					<WherePicker value={onHost} onChange={setOnHost} />
					{/* The pick sticks for every later launch. */}
					{startNow && (
						<select
							aria-label="Model"
							value={model}
							onChange={(event) => setModel(event.target.value)}
							className={cn(
								FIELD_MENU,
								// Gives way first when the footer is tight, never the button.
								"min-w-0 max-w-[120px]",
								model ? "text-foreground" : "text-muted-foreground",
							)}
						>
							{CLAUDE_MODELS.map((option) => (
								<option key={option.value} value={option.value}>
									{option.label}
								</option>
							))}
						</select>
					)}
					<span className="ml-auto min-w-0 truncate whitespace-nowrap text-[11px] text-faint-foreground">
						esc to cancel
					</span>
					<button
						type="button"
						onClick={save}
						disabled={!parseTask(draft).title}
						// The name without the shortcut glyphs beside it.
						aria-label={startNow ? "Start task" : "Add task"}
						className={cn(
							"flex h-7 shrink-0 items-center gap-2 whitespace-nowrap rounded-[7px] px-3 text-xs font-semibold disabled:cursor-default disabled:opacity-40 disabled:shadow-none",
							BUTTON.primary,
						)}
					>
						{startNow ? "Start task" : "Add task"}
						{submitKeys[0] !== "Unassigned" && (
							<span className="font-medium opacity-70">
								{submitKeys.join("")}
							</span>
						)}
					</button>
				</div>
			</div>
		</>
	);
}
