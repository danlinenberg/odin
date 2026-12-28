import { Tooltip, TooltipContent, TooltipTrigger } from "@odin/ui/tooltip";
import { cn } from "@odin/ui/utils";
import { Outlet, useMatchRoute, useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { IconType } from "react-icons";
import { LuClipboardCheck, LuSettings } from "react-icons/lu";
import { QUEUE_POLL } from "renderer/hooks/useTaskQueue";
import { useZoomFactor } from "renderer/hooks/useZoomFactor";
import { parseBinding, useBinding, useHotkey } from "renderer/hotkeys";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { useTabsStore } from "renderer/stores/tabs/store";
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
import { BUTTON, PILL } from "../components/pill";
import { SessionContextDialog } from "../components/SessionContextDialog";
import { StatusAnnouncer } from "../components/StatusAnnouncer";
import { UpdateBanner } from "../components/UpdateBanner";
import { crowPane, useCrow, useCrowDialog } from "../hooks/useCrow";
import { FirstRunRunner, useFirstRun } from "../hooks/useFirstRun";
import { useOdinProfile } from "../hooks/useOdinProfile";
import { usePendingFocus } from "../hooks/usePendingFocus";
import { NewProjectDialog } from "../projects/NewProjectDialog";
import { needsYouCount } from "./simple-rows";
import { focusNewTask, isWide, type OpenTask, TasksPage } from "./TasksPage";
import { Btn } from "./ui";
import { useOpenInFull } from "./use-open-in-full";
import { useAnswersResume } from "./use-resume";
import { useRowActions } from "./use-row-actions";
import { useSimpleRows } from "./use-simple-rows";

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
	const openInFull = useOpenInFull();
	const [open, setOpen] = useState<OpenTask>(null);
	// The one page of full Odin shown here: Connect on a notice, and Settings, open it.
	const isAgentTalk = !!useMatchRoute()({ to: "/agent-talk" });
	const showTasks = () => navigate({ to: "/all" });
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
	const rows = useSimpleRows(tasks);
	const actions = useRowActions(tasks);
	const needsYou = needsYouCount(rows);
	useAnswersResume(tasks.sessionAlive);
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
	const wantedKey = rows.find((row) => row.pane?.id === wanted)?.key;
	useEffect(() => {
		if (!wantedKey) return;
		setOpen({ key: wantedKey });
		usePendingFocus.getState().clear();
	}, [wantedKey]);

	useNewTaskShortcut(() => {
		// A narrow window shows an open task in the place of the list and its box.
		if (!isWide()) flushSync(() => setOpen(null));
		if (!isAgentTalk) return focusNewTask();
		wantsNewTask.current = true;
		void showTasks();
	});
	// The box is on screen only once the page has changed.
	const wantsNewTask = useRef(false);
	useEffect(() => {
		if (isAgentTalk || !wantsNewTask.current) return;
		wantsNewTask.current = false;
		focusNewTask();
	}, [isAgentTalk]);
	useHotkey("OPEN_SETTINGS", () => void navigate({ to: "/settings" }));

	return (
		<div
			data-simple-mode
			className="flex h-full w-full flex-col bg-background bg-[radial-gradient(1200px_420px_at_18%_-160px,color-mix(in_oklab,var(--primary)_13%,transparent),transparent_70%)] text-foreground"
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
				{needsYou > 0 && (
					<span
						className={cn(
							"rounded-full px-2 py-[2px] text-[11px] font-semibold tabular-nums",
							PILL.attention,
						)}
					>
						{needsYou} {needsYou === 1 ? "needs" : "need"} you
					</span>
				)}
				<div className="h-full min-w-0 flex-1 [-webkit-app-region:drag]" />
				<Btn
					onClick={() => openInFull()}
					className="h-[22px] rounded-[6px] px-2 text-[11px]"
				>
					Full Odin
				</Btn>
			</TopBar>
			<UpdateBanner />
			{/* The welcome screen asks for the sign-in itself, with the task. */}
			{!isWelcome && <ClaudeSignInBanner />}
			<FirstRunRunner />

			<div className="flex min-h-0 flex-1">
				<nav
					aria-label="Odin"
					className="pointer-events-auto relative z-[55] flex w-[52px] shrink-0 flex-col items-center gap-1.5 border-r border-border bg-tertiary/70 py-2.5"
				>
					<RailButton
						label="Tasks"
						Icon={LuClipboardCheck}
						active={!isAgentTalk}
						onClick={() => (isAgentTalk ? void showTasks() : setOpen(null))}
					/>
					<div className="flex-1" />
					<RailButton
						label="Settings"
						Icon={LuSettings}
						onClick={() => void navigate({ to: "/settings" })}
					/>
					<Raven />
				</nav>
				<div className="relative min-w-0 flex-1 overflow-hidden">
					{isAgentTalk ? (
						<Outlet />
					) : stage === "checking" ? null : isWelcome ? (
						<Welcome />
					) : (
						<div className="flex h-full flex-col">
							<FirstTaskStopped />
							<div className="min-h-0 flex-1">
								<TasksPage
									rows={rows}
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
			</div>

			{actions.dialog}
			<SessionContextDialog />
			<OpenTodosDialog />
			<NewProjectDialog />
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
			className="flex shrink-0 items-center gap-3 border-b border-border bg-tertiary/70 pr-3"
			style={{ height: isMac ? `${36 / zoomFactor}px` : "30px" }}
		>
			<div
				className="h-full shrink-0 [-webkit-app-region:drag]"
				style={{ width: isMac ? `${84 / zoomFactor}px` : "16px" }}
			/>
			<span className="bg-gradient-to-r from-primary-ink to-primary bg-clip-text text-xs font-bold text-transparent">
				Odin
			</span>
			{children}
		</header>
	);
}

/** An icon on the rail, as the full shell draws it. */
function RailButton({
	label,
	Icon,
	active,
	onClick,
}: {
	label: string;
	Icon: IconType;
	active?: boolean;
	onClick: () => void;
}) {
	return (
		<Tooltip delayDuration={300}>
			<TooltipTrigger asChild>
				<button
					type="button"
					aria-label={label}
					aria-current={active ? "page" : undefined}
					onClick={onClick}
					className={cn(
						"flex size-9 shrink-0 items-center justify-center rounded-[9px] transition-colors",
						active
							? BUTTON.selected
							: "text-muted-foreground hover:text-foreground",
					)}
				>
					<Icon className="size-[17px]" />
				</button>
			</TooltipTrigger>
			<TooltipContent side="right">{label}</TooltipContent>
		</Tooltip>
	);
}

/** Odin's raven, with its panel - the same one as at the foot of the rail. */
function Raven() {
	const navigate = useNavigate();
	const { ask, listenIn, resume } = useCrow();
	const isOpen = useCrowDialog((s) => s.isOpen);
	const setOpen = useCrowDialog((s) => s.setOpen);
	const conversation = useTabsStore((s) => crowPane(s.panes));
	const keys = useHotkey("ODIN_ASK_CROW", () => setOpen(true));
	return (
		<CrowButton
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
