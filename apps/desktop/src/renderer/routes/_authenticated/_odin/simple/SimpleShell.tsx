import { toast } from "@odin/ui/sonner";
import { cn } from "@odin/ui/utils";
import { Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { LuArrowLeft, LuSearch } from "react-icons/lu";
import { QUEUE_POLL } from "renderer/hooks/useTaskQueue";
import { useZoomFactor } from "renderer/hooks/useZoomFactor";
import { parseBinding, useBinding, useHotkey } from "renderer/hotkeys";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { useTabsStore } from "renderer/stores/tabs/store";
import { profileOf } from "shared/odin-profile";
import { bandOf } from "../all/all-items";
import { mostUrgent, useJudgeHandsOff } from "../all/hands-off";
import { useTaskRows } from "../all/TaskTable";
import { useTaskMeta } from "../all/task-meta";
import { GsdBackground } from "../board/GsdBackground";
import { FirstTaskStopped, Welcome } from "../board/Welcome";
import { ClaudeSignInBanner } from "../components/ClaudeSignInBanner";
import { CrowButton } from "../components/CrowButton";
import { InAppBrowser } from "../components/InAppBrowser";
import { OpenTodosDialog } from "../components/OpenTodosDialog";
import { PILL } from "../components/pill";
import { SearchAll } from "../components/SearchAll";
import { SessionContextDialog } from "../components/SessionContextDialog";
import { StatusAnnouncer } from "../components/StatusAnnouncer";
import { UpdateBanner } from "../components/UpdateBanner";
import { crowPane, useCrow, useCrowDialog } from "../hooks/useCrow";
import { FirstRunRunner, useFirstRun } from "../hooks/useFirstRun";
import { useOdinProfile } from "../hooks/useOdinProfile";
import {
	PENDING_FOCUS_TTL_MS,
	usePendingFocus,
} from "../hooks/usePendingFocus";
import { NewProjectDialog } from "../projects/NewProjectDialog";
import { MoreMenu, SCHEDULE, simplePageAt } from "./MoreMenu";
import { needsYouCount, rowWith } from "./simple-rows";
import { focusNewTask, isWide, type OpenTask, TasksPage } from "./TasksPage";
import { Btn, Segments } from "./ui";
import { useAnswersResume } from "./use-resume";
import { useRowActions } from "./use-row-actions";
import { useSimpleRows } from "./use-simple-rows";
import { useWarmBriefs } from "./use-warm-briefs";

/**
 * Odin with Simple mode on: one screen of tasks over the same stores, feeds
 * and sessions as the full shell, with every feature on the task it helps.
 * `runners` is the shell's own background work, so nothing stops running.
 */
export function SimpleShell({
	renderRunners,
}: {
	renderRunners: (profile: { id: string; isLoading: boolean }) => ReactNode;
}) {
	const navigate = useNavigate();
	const [open, setOpen] = useState<OpenTask>(null);
	// A page of full Odin, from the menu, a notice or Settings, in the tasks' place.
	const { pathname, search } = useLocation();
	const page = simplePageAt(pathname);
	const isPage = !!page;
	const showTasks = () => navigate({ to: "/all" });
	// Tasks and Back to tasks: also out of the week, which takes a task's place.
	const goToTasks = () => {
		if (open && "week" in open) setOpen(open.from ? { key: open.from } : null);
		void showTasks();
	};
	const {
		activeId,
		profiles,
		isLoading: isProfileLoading,
		switchTo,
		isSwitching,
	} = useOdinProfile();

	// The task queue starts held tasks on these readings, and the shell on
	// screen is the one that keeps them coming.
	electronTrpc.resourceMetrics.getSnapshot.useQuery(undefined, QUEUE_POLL);

	const { stage, isWelcome } = useFirstRun();
	const tasks = useTaskRows();
	const { rows, found, rowOn } = useSimpleRows(
		tasks,
		open && "key" in open ? (open.asked ?? null) : null,
	);
	const actions = useRowActions(tasks, (from) => setOpen({ week: true, from }));
	const needsYou = needsYouCount(rows);
	useAnswersResume(tasks.sessionAlive);
	useWarmBriefs(rows);
	const myNotes = useTaskMeta((s) => s.notes);
	useJudgeHandsOff(
		mostUrgent(
			rows.flatMap((row) => (row.item && !row.pane ? [row.item] : [])),
			(item) => bandOf(item, false, Date.now()),
		),
		myNotes,
	);

	// "Open this session", from a notification or a toast.
	const wanted = usePendingFocus((s) => s.paneId);
	const wantedAt = usePendingFocus((s) => s.at);
	const wantedKey = rows.find((row) => row.pane?.id === wanted)?.key;
	// A session of another profile waits for the switch to that profile.
	const isHere = useTabsStore((s) => {
		const pane = wanted ? s.panes[wanted] : undefined;
		return !!pane && profileOf(pane.odinProfile) === activeId;
	});
	useEffect(() => {
		if (!wanted) return;
		const isStale = Date.now() - wantedAt > PENDING_FOCUS_TTL_MS;
		if (!isStale && !isHere) return;
		usePendingFocus.getState().clear();
		if (isStale) return;
		setOpen(
			wantedKey
				? { key: wantedKey, reveal: true }
				: { key: `session:${wanted}`, asked: { paneId: wanted } },
		);
		if (isPage) void navigate({ to: "/all" });
	}, [wanted, wantedAt, wantedKey, isHere, isPage, navigate]);

	// A task picked in Search all, which opens it the way full Odin does.
	const picked = isPage ? undefined : (search as { open?: string }).open;
	const pickedKey = picked && rowWith(rows, picked)?.key;
	useEffect(() => {
		if (!picked) return;
		setOpen(
			pickedKey
				? { key: pickedKey, reveal: true }
				: { key: picked, asked: { key: picked } },
		);
		void navigate({ to: "/all", search: {}, replace: true });
	}, [picked, pickedKey, navigate]);
	// Its app no longer lists it. Said late: right after a start the lists load.
	const isMissing = !!open && "key" in open && !!open.asked?.key && !found;
	useEffect(() => {
		if (!isMissing) return;
		const timer = setTimeout(() => {
			setOpen(null);
			toast.info("That task is not in Odin any more.");
		}, 3_000);
		return () => clearTimeout(timer);
	}, [isMissing]);
	const [isSearching, setIsSearching] = useState(false);
	const searchKeys = useHotkey("ODIN_SEARCH_ALL", () =>
		setIsSearching(true),
	).text;

	// Schedule is the week, beside the list, and two pages of full Odin.
	const scheduleTab =
		!page && open && "week" in open
			? "week"
			: SCHEDULE.find(({ id }) => id === page?.to)?.id;
	const scheduleTabs = scheduleTab && (
		<Segments
			label="Schedule"
			value={scheduleTab}
			options={[...SCHEDULE]}
			onChange={(id) => {
				if (id !== "week") return void navigate({ to: id });
				setOpen({ week: true });
				void showTasks();
			}}
		/>
	);

	useNewTaskShortcut(() => {
		// A narrow window shows an open task in the place of the list and its box.
		if (!isWide()) flushSync(() => setOpen(null));
		if (!isPage) return focusNewTask();
		wantsNewTask.current = true;
		void showTasks();
	});
	// The box is on screen only once the page has changed.
	const wantsNewTask = useRef(false);
	useEffect(() => {
		if (isPage || !wantsNewTask.current) return;
		wantsNewTask.current = false;
		focusNewTask();
	}, [isPage]);
	useHotkey("OPEN_SETTINGS", () => void navigate({ to: "/settings" }));

	const needsYouPill = needsYou > 0 && (
		<span
			title={`${needsYou} ${needsYou === 1 ? "needs" : "need"} you`}
			className={cn(
				"rounded-full px-1.5 text-[11px] tabular-nums",
				PILL.attention,
			)}
		>
			{needsYou}
		</span>
	);

	return (
		<div
			data-simple-mode
			className="flex h-full w-full flex-col bg-background bg-[radial-gradient(1200px_420px_at_18%_-160px,color-mix(in_oklab,var(--page-light)_13%,transparent),transparent_70%)] text-foreground"
		>
			{renderRunners({ id: activeId, isLoading: isProfileLoading })}
			<TopBar>
				{profiles.length > 1 && (
					<select
						aria-label="Profile"
						value={activeId}
						disabled={isSwitching}
						onChange={(e) => switchTo(e.target.value)}
						className="cursor-pointer rounded-[6px] bg-secondary px-1.5 py-[3px] text-[11px] font-semibold text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring disabled:opacity-50"
					>
						{profiles.map((profile) => (
							<option key={profile.id} value={profile.id}>
								{profile.name}
							</option>
						))}
					</select>
				)}
				{page ? (
					<Btn
						className="h-[22px] rounded-[6px] px-2 text-[11px]"
						onClick={goToTasks}
					>
						<LuArrowLeft className="size-3" aria-hidden />
						Back to tasks
						{needsYouPill}
					</Btn>
				) : (
					<div className="shrink-0 [&_button]:py-0">
						<Segments
							label="Page"
							value="tasks"
							onChange={goToTasks}
							options={[{ id: "tasks", label: <>Tasks{needsYouPill}</> }]}
						/>
					</div>
				)}
				{scheduleTab ? (
					<div className="max-md:hidden [&_button]:py-0">{scheduleTabs}</div>
				) : (
					page && (
						<span className="text-[12px] font-semibold">{page.label}</span>
					)
				)}
				<div className="h-full min-w-0 flex-1 [-webkit-app-region:drag]" />
				<Raven />
				<Btn
					className="h-[22px] rounded-[6px] px-2 text-[11px] max-sm:hidden"
					aria-label="Search all"
					title="Search every task, conversation and page"
					onClick={() => setIsSearching(true)}
				>
					<LuSearch className="size-3" aria-hidden />
					<span className="max-md:hidden">{searchKeys}</span>
				</Btn>
				<MoreMenu
					onWeek={() => {
						setOpen({ week: true });
						if (page) void showTasks();
					}}
				/>
			</TopBar>
			{/* A narrow window has no room for them in the top bar. */}
			{scheduleTabs && (
				<div className="shrink-0 border-b border-border px-3 py-1.5 md:hidden">
					{scheduleTabs}
				</div>
			)}
			<UpdateBanner />
			{/* The welcome screen asks for the sign-in itself, with the task. */}
			{!isWelcome && <ClaudeSignInBanner />}
			<FirstRunRunner />

			<div className="relative min-h-0 flex-1 overflow-hidden">
				{page ? (
					<Outlet />
				) : stage === "checking" ? null : isWelcome ? (
					<Welcome />
				) : (
					<div className="flex h-full flex-col">
						<FirstTaskStopped />
						<div className="min-h-0 flex-1">
							<TasksPage
								rows={rows}
								found={found}
								rowOn={rowOn}
								tasks={tasks}
								actions={actions}
								open={open}
								onOpen={setOpen}
							/>
						</div>
					</div>
				)}
				<InAppBrowser />
				<StatusAnnouncer />
				<GsdBackground />
			</div>

			{actions.dialog}
			<SessionContextDialog />
			<OpenTodosDialog />
			<NewProjectDialog />
			{isSearching && <SearchAll onClose={() => setIsSearching(false)} />}
		</div>
	);
}

/** The full shell's top bar: room for the Mac's window buttons, the name, then what it is given. */
function TopBar({ children }: { children: ReactNode }) {
	const zoomFactor = useZoomFactor();
	const { data: platform } = electronTrpc.window.getPlatform.useQuery();
	const isMac = platform === undefined || platform === "darwin";
	return (
		<header
			className="flex shrink-0 items-center gap-3 border-b border-border bg-tertiary/70 grey:bg-tertiary pr-3"
			style={{ height: isMac ? `${36 / zoomFactor}px` : "30px" }}
		>
			<div
				className="h-full shrink-0 [-webkit-app-region:drag]"
				style={{ width: isMac ? `${84 / zoomFactor}px` : "16px" }}
			/>
			<span className="bg-gradient-to-r from-primary-ink to-primary grey:to-working bg-clip-text text-xs font-bold text-transparent">
				Odin
			</span>
			{children}
		</header>
	);
}

/** Odin's raven, with its panel - the same one as in full Odin. */
function Raven() {
	const navigate = useNavigate();
	const { ask, listenIn, resume } = useCrow();
	const isOpen = useCrowDialog((s) => s.isOpen);
	const setOpen = useCrowDialog((s) => s.setOpen);
	const conversation = useTabsStore((s) => crowPane(s.panes));
	const keys = useHotkey("ODIN_ASK_CROW", () => setOpen(true));
	return (
		<CrowButton
			compact
			open={isOpen}
			onOpen={() => setOpen(true)}
			onClose={() => setOpen(false)}
			onAsk={ask}
			listenIn={listenIn}
			onResume={resume}
			keys={keys.text}
			conversation={conversation}
			onShowOnBoard={(paneId, stay) => {
				if (!stay) setOpen(false);
				usePendingFocus.getState().focus(paneId);
				void navigate({ to: "/board" });
			}}
		/>
	);
}

/** New task from Odin's own shortcut, and from the same one in any other app. */
function useNewTaskShortcut(onNew: () => void) {
	useHotkey("ODIN_NEW_TASK", onNew);
	const binding = useBinding("ODIN_NEW_TASK");
	const chord = binding ? parseBinding(binding).chord : null;
	const setChord = electronTrpc.menu.setNewTaskChord.useMutation();
	// biome-ignore lint/correctness/useExhaustiveDependencies: mutate is stable
	useEffect(() => {
		setChord.mutate({ chord });
	}, [chord]);
	electronTrpc.menu.subscribe.useSubscription(undefined, {
		onData: (event) => {
			if (event.type === "new-task") onNew();
		},
	});
}
