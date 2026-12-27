import { cn } from "@odin/ui/utils";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useState } from "react";
import { LuRefreshCw, LuSettings } from "react-icons/lu";
import odinMarkDark from "renderer/assets/odin-mark/odin-mark-dark.png";
import odinMarkLight from "renderer/assets/odin-mark/odin-mark-light.png";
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
import { ClaudeSignInBanner } from "../components/ClaudeSignInBanner";
import { CrowButton } from "../components/CrowButton";
import { InAppBrowser } from "../components/InAppBrowser";
import { OpenTodosDialog } from "../components/OpenTodosDialog";
import { SessionContextDialog } from "../components/SessionContextDialog";
import { StatusAnnouncer } from "../components/StatusAnnouncer";
import { UpdateBanner } from "../components/UpdateBanner";
import { crowPane, useCrow, useCrowDialog } from "../hooks/useCrow";
import { useOdinFeeds } from "../hooks/useOdinFeeds";
import { useOdinProfile } from "../hooks/useOdinProfile";
import { usePendingFocus } from "../hooks/usePendingFocus";
import { NewProjectDialog } from "../projects/NewProjectDialog";
import { needsYouCount } from "./simple-rows";
import { type OpenTask, TasksPage } from "./TasksPage";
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

	useNewTaskShortcut(() => setOpen("new"));
	useHotkey("OPEN_SETTINGS", () => void navigate({ to: "/settings" }));

	return (
		<div
			data-simple-mode
			className="flex h-full w-full flex-col bg-background bg-[radial-gradient(1200px_420px_at_18%_-160px,color-mix(in_oklab,var(--primary)_13%,transparent),transparent_70%)] text-[15px] text-foreground"
		>
			{renderRunners({ id: activeId, isLoading: isProfileLoading })}
			<TopBar>
				{needsYou > 0 && (
					<span className="rounded-full bg-attention px-2.5 text-[13px] font-bold leading-6 text-background tabular-nums">
						{needsYou} {needsYou === 1 ? "needs" : "need"} you
					</span>
				)}
				<div className="h-full min-w-0 flex-1 [-webkit-app-region:drag]" />
				{profiles.length > 1 && (
					<select
						aria-label="Profile"
						value={activeId}
						disabled={isSwitching}
						onChange={(e) => switchTo(e.target.value)}
						className="h-[34px] rounded-[9px] bg-secondary px-2 text-[14px] font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring"
					>
						{profiles.map((profile) => (
							<option key={profile.id} value={profile.id}>
								{profile.name}
							</option>
						))}
					</select>
				)}
				<SyncButton />
				<Raven />
				<button
					type="button"
					aria-label="Settings"
					title="Settings"
					onClick={() => void navigate({ to: "/settings" })}
					className="flex size-[34px] shrink-0 items-center justify-center rounded-[9px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
				>
					<LuSettings className="size-[18px]" aria-hidden />
				</button>
				<Btn
					title="The board and every other screen"
					onClick={() => openInFull()}
					className="h-[34px]"
				>
					Full Odin
				</Btn>
			</TopBar>
			<UpdateBanner />
			<ClaudeSignInBanner />

			<div className="relative min-h-0 flex-1 overflow-hidden">
				<TasksPage
					rows={rows}
					tasks={tasks}
					actions={actions}
					open={open}
					onOpen={setOpen}
				/>
				<InAppBrowser />
				<StatusAnnouncer />
				<GsdBackground />
			</div>

			{actions.dialog}
			<SessionContextDialog />
			<OpenTodosDialog />
			<NewProjectDialog />
		</div>
	);
}

/** Room for the Mac's window buttons, the logo, then what it is given. */
function TopBar({ children }: { children: ReactNode }) {
	const zoomFactor = useZoomFactor();
	const { data: platform } = electronTrpc.window.getPlatform.useQuery();
	const isMac = platform === undefined || platform === "darwin";
	return (
		<header className="flex h-[54px] shrink-0 items-center gap-3 border-b border-border pr-4">
			<div
				className="h-full shrink-0 [-webkit-app-region:drag]"
				style={{ width: isMac ? `${84 / zoomFactor}px` : "16px" }}
			/>
			<span className="flex shrink-0 items-center gap-2 pr-2">
				<img
					src={odinMarkLight}
					alt=""
					className="size-6 object-contain dark:hidden"
				/>
				<img
					src={odinMarkDark}
					alt=""
					className="hidden size-6 object-contain dark:block"
				/>
				<span className="bg-gradient-to-r from-primary-ink to-primary bg-clip-text text-[17px] font-bold text-transparent">
					Odin
				</span>
			</span>
			{children}
		</header>
	);
}

function SyncButton() {
	const { syncAll, syncingFeeds } = useOdinFeeds();
	const syncing = syncingFeeds.length > 0;
	return (
		<button
			type="button"
			disabled={syncing}
			title={
				syncing
					? `Getting news from ${syncingFeeds.join(", ")}`
					: "Get what is new"
			}
			onClick={() => void syncAll()}
			className="flex h-[34px] shrink-0 items-center gap-2 rounded-[9px] px-2 font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
		>
			<LuRefreshCw
				className={cn("size-4", syncing && "animate-spin")}
				aria-hidden
			/>
			<span className="max-lg:hidden">{syncing ? "Syncing" : "Sync"}</span>
		</button>
	);
}

/** Odin's raven, with its panel - the same one as at the foot of the rail. */
function Raven() {
	const { ask, resume } = useCrow();
	const isOpen = useCrowDialog((s) => s.isOpen);
	const setOpen = useCrowDialog((s) => s.setOpen);
	const conversation = useTabsStore((s) => crowPane(s.panes));
	const keys = useHotkey("ODIN_ASK_CROW", () => setOpen(true));
	return (
		<div className="flex shrink-0 items-center">
			<CrowButton
				open={isOpen}
				onOpen={() => setOpen(true)}
				onClose={() => setOpen(false)}
				onAsk={ask}
				onResume={resume}
				keys={keys.text}
				conversation={conversation}
				onShowOnBoard={(paneId) => {
					setOpen(false);
					usePendingFocus.getState().focus(paneId);
				}}
			/>
			<button
				type="button"
				data-crow
				onClick={() => setOpen(!isOpen)}
				className="h-[34px] rounded-[9px] pr-2 font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring max-lg:hidden"
			>
				Ask Raven
			</button>
		</div>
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
