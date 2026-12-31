import { cn } from "@odin/ui/utils";
import { type ReactNode, useEffect, useState } from "react";
import { electronTrpc } from "renderer/lib/electron-trpc";
import { useSimpleMode } from "renderer/stores/simple-mode";
import { useTabsStore } from "renderer/stores/tabs/store";
import { type FirstOffer, shortPath } from "shared/first-run";
import {
	announceClaudeSignedIn,
	useClaudeSignIn,
} from "../components/ClaudeSignInBanner";
import { FixCard } from "../components/FixCard";
import { BUTTON } from "../components/pill";
import { TaskBox } from "../components/TaskBox";
import { useFirstRun, useFirstTask } from "../hooks/useFirstRun";
import { parseTask, useOdinTasks } from "../hooks/useOdinTasks";
import { usePendingFocus } from "../hooks/usePendingFocus";
import { ConnectStep } from "./ConnectStep";

const ACTION =
	"h-9 rounded-[9px] px-4 text-[13px] font-semibold disabled:opacity-50";
const LINK =
	"text-[12px] text-muted-foreground underline underline-offset-2 hover:text-foreground";
const HEADING = "text-[26px] font-semibold leading-tight";
const INSTALL_GIT = navigator.platform.toUpperCase().startsWith("MAC")
	? "Apple's installer opens. It takes a few minutes, and your task starts after it."
	: "Git's download page opens. Your task starts once Git is installed.";

/**
 * A new user's first screen, in place of the empty board: pick a task, and be
 * asked only for what that task needs. plan() (shared/first-run.ts) works out
 * what to show; this draws it.
 */
export function Welcome() {
	const {
		stage,
		computer,
		first,
		blockers,
		offers: allOffers,
		own,
		refetch,
		error,
	} = useFirstRun();
	const rule = electronTrpc.remoteHost.cloudOnly.useQuery();
	const offers = allOffers.filter(
		(offer) => rule.data !== "yes" || !offer.onlyHere,
	);
	const task = useFirstTask();
	const isSimple = useSimpleMode((s) => s.on);
	const signIn = useClaudeSignIn(false, () => {
		announceClaudeSignedIn({ remote: false });
		void refetch();
	});
	const installGit = electronTrpc.system.installGit.useMutation();
	const [picked, setPicked] = useState<FirstOffer["id"] | null>(null);
	const [draft, setDraft] = useState("");

	// A sign-in just started or ended: show it now, not at the next check.
	const isSigningIn = signIn.login.isPending;
	// biome-ignore lint/correctness/useExhaustiveDependencies: the sign-in is the trigger
	useEffect(() => {
		void refetch();
	}, [isSigningIn]);

	const remote = electronTrpc.remoteHost.get.useQuery();
	const host = remote.data?.host?.on ? remote.data.host : null;

	if (!computer) return null;

	if (stage === "connect")
		return (
			<Page>
				<ConnectStep onDone={task.connected} />
			</Page>
		);

	if (first) {
		const around = {
			label: "Pick another task",
			onClick: () => task.drop(first),
		};
		if (error)
			return (
				<Page>
					<FixCard
						title="Your task did not start"
						body={error}
						fix={{ label: "Try again", onClick: () => void task.start(first) }}
						around={around}
					/>
				</Page>
			);
		if (blockers.includes("git-missing"))
			return (
				<Page>
					<FixCard
						title="This task needs Git"
						body={`${INSTALL_GIT} Odin checks for it every few seconds.`}
						fix={{ label: "Install Git", onClick: () => installGit.mutate() }}
						around={around}
					/>
				</Page>
			);
		if (blockers.length > 0)
			return (
				<Page>
					<SignIn
						taskId={first.taskId}
						isWaiting={isSigningIn || computer.signIn.state === "waiting"}
						awaitingCode={computer.signIn.awaitingCode}
						hasFailed={blockers.includes("sign-in-failed") || !!signIn.failed}
						failure={signIn.failed}
						onSignIn={() => signIn.login.mutate()}
						onCheck={async () =>
							(await refetch()).data?.claude !== "signed-out"
						}
						around={around}
					/>
				</Page>
			);
		return (
			<Page>
				<output className="block text-[13px] text-muted-foreground">
					Starting your task...
				</output>
			</Page>
		);
	}

	if (!own) return null;
	const offer =
		picked === "own"
			? own
			: // The box is for notes only once that offer is picked, so never by default.
				(offers.find(({ id }) => (picked ? id === picked : id !== "notes")) ??
				own);
	const runsHere = !host || !!offer.onlyHere;
	const needsGit =
		runsHere && blockers.includes("git-missing") && offer.needsGit;
	const isSignedOut =
		runsHere &&
		(blockers.includes("signed-out") || blockers.includes("sign-in-failed"));
	const canStart = offer.id !== "own" || !!parseTask(draft).title;
	const go = async () => {
		if (!canStart || !(await task.keep(offer, draft, computer.odinFolder)))
			return;
		if (needsGit) installGit.mutate();
		else if (isSignedOut) signIn.login.mutate();
	};
	return (
		<Page>
			<div className="grid gap-1.5">
				<h1 className={HEADING}>What should Odin do first?</h1>
				<p className="text-[13px] text-muted-foreground">
					Pick one, or write your own. You can start more later.
				</p>
			</div>
			<div className="grid grid-cols-[minmax(0,1fr)] gap-2">
				{offers.map(({ id, title, detail }) => (
					<button
						key={id}
						type="button"
						aria-pressed={id === offer.id}
						onClick={() => setPicked(id === offer.id ? "own" : id)}
						className={cn(
							"rounded-[10px] border px-3.5 py-2.5 text-left transition-colors",
							id === offer.id
								? "border-primary bg-primary/10"
								: "border-border bg-card hover:border-primary/50",
						)}
					>
						<span className="block truncate text-[14px] font-semibold">
							{title}
						</span>
						<span className="block truncate text-[12px] text-muted-foreground">
							{detail}
						</span>
					</button>
				))}
				<TaskBox
					value={draft}
					hidePriority
					placeholder={
						offer.id === "notes"
							? "Paste your notes, or drop a file here"
							: "Or write your own task"
					}
					onChange={(text) => {
						setDraft(text);
						// Typed with the notes offer picked, it is the notes.
						if (offer.id !== "notes") setPicked(text.trim() ? "own" : null);
					}}
					onSubmit={() => void go()}
				/>
			</div>
			{needsGit ? (
				<FixCard
					title="This task needs Git"
					body={INSTALL_GIT}
					fix={{
						label: "Install Git",
						onClick: () => void go(),
						disabled: !canStart,
					}}
					around={{
						label: "Pick a task without Git",
						onClick: () => setPicked("notes"),
					}}
				/>
			) : (
				<div className="flex items-center gap-4">
					<button
						type="button"
						disabled={!canStart}
						onClick={() => void go()}
						className={cn(ACTION, BUTTON.primary)}
					>
						{isSignedOut ? "Sign in to Claude and start" : "Start"}
					</button>
					<button type="button" onClick={task.skip} className={LINK}>
						{isSimple ? "Go to the empty list" : "Go to the empty board"}
					</button>
				</div>
			)}
			<p className="text-[12px] text-muted-foreground">
				{host && !offer.onlyHere ? "Runs on " : "Works in "}
				<b className="text-soft-foreground">
					{host && !offer.onlyHere
						? host.name || host.instanceId
						: shortPath(offer.repo ?? offer.base, computer.home)}
				</b>
				. Odin reads and changes files there without asking at each step.
			</p>
		</Page>
	);
}

function Page({ children }: { children: ReactNode }) {
	return (
		<div className="flex h-full overflow-y-auto">
			<div className="m-auto grid w-full max-w-[620px] grid-cols-[minmax(0,1fr)] gap-4 px-5 py-6">
				{children}
			</div>
		</div>
	);
}

/** The sign-in belongs to the task, which starts by itself once Claude is signed in. */
function SignIn({
	taskId,
	isWaiting,
	awaitingCode,
	hasFailed,
	failure,
	onSignIn,
	onCheck,
	around,
}: {
	taskId: string;
	/** `claude auth login` runs and waits for the browser. */
	isWaiting: boolean;
	awaitingCode: boolean;
	hasFailed: boolean;
	/** Why, in words the user can act on. */
	failure: string | null;
	onSignIn: () => void;
	onCheck: () => Promise<boolean>;
	around: { label: string; onClick: () => void };
}) {
	const title = useOdinTasks(
		(s) => s.tasks.find(({ id }) => id === taskId)?.title ?? "Your task",
	);
	const [code, setCode] = useState("");
	const [isStillOut, setIsStillOut] = useState(false);
	const sendCode = electronTrpc.system.claudeLoginCode.useMutation();
	const newLink = electronTrpc.system.newClaudeLoginLink.useMutation();

	if (!isWaiting)
		return hasFailed ? (
			<FixCard
				title="That sign-in did not finish"
				body={`${failure ?? "The link may have expired."} "${title}" is still here, and starts once you are signed in.`}
				fix={{ label: "Open a new link", onClick: onSignIn }}
				around={around}
			/>
		) : (
			<FixCard
				title="Claude is signed out"
				body={`Odin runs on your own Claude account. "${title}" starts by itself after you sign in.`}
				fix={{ label: "Sign in to Claude and start", onClick: onSignIn }}
				around={around}
			/>
		);
	return (
		<>
			<div className="grid gap-1.5">
				<h1 className={HEADING}>Finish signing in, in your browser</h1>
				<p className="text-[13px] text-muted-foreground">
					Pick the Claude account you want Odin to use. "{title}" starts by
					itself after that.
				</p>
			</div>
			<div className="flex flex-wrap items-center gap-2">
				<button
					type="button"
					onClick={() => void onCheck().then((ok) => setIsStillOut(!ok))}
					className={cn(ACTION, BUTTON.primary)}
				>
					I signed in
				</button>
				<button
					type="button"
					disabled={newLink.isPending}
					onClick={() => {
						sendCode.reset();
						newLink.mutate();
					}}
					className={cn(ACTION, BUTTON.secondary)}
				>
					Open a new link
				</button>
				<form
					className="flex items-center gap-2"
					onSubmit={(event) => {
						event.preventDefault();
						sendCode.mutate({ code });
						setCode("");
					}}
				>
					<input
						value={code}
						onChange={(event) => setCode(event.target.value)}
						placeholder="Paste a code"
						aria-label="Paste the code from the Claude page"
						className="h-9 w-40 rounded-[9px] border border-border bg-background px-3 text-[13px] focus:border-primary/60 focus:outline-none"
					/>
					<button
						type="submit"
						disabled={!code.trim() || !awaitingCode}
						className={cn(ACTION, BUTTON.secondary)}
					>
						Submit
					</button>
				</form>
			</div>
			<output className="block text-[12px] text-muted-foreground">
				{sendCode.isSuccess
					? "Checking the code. If nothing happens, open a new link."
					: isStillOut
						? "Claude is still signed out on this computer. Finish in the browser, or open a new link."
						: "If the Claude page shows a code, paste it here. No Claude plan yet? That page shows the plans."}
			</output>
			<button
				type="button"
				onClick={around.onClick}
				className={cn(LINK, "justify-self-start")}
			>
				{around.label}
			</button>
		</>
	);
}

/** Above the board's columns, or Simple mode's tasks: the first task's session ended with no answer. */
export function FirstTaskStopped() {
	const { first, blockers } = useFirstRun();
	const { start } = useFirstTask();
	const cause = useTabsStore((s) =>
		first?.paneId ? s.panes[first.paneId]?.odinExitCause : undefined,
	);
	const paneId = first?.paneId;
	if (!paneId || !blockers.includes("session-stopped")) return null;
	return (
		<div className="px-[18px] pb-2">
			<FixCard
				title="This session stopped"
				body={`Claude closed before it gave an answer${cause ? `: ${cause}` : ""}. Your task is still here.`}
				fix={{
					label: "Try again",
					onClick: () => {
						useTabsStore.getState().removePane(paneId);
						void start(first);
					},
				}}
				around={{
					label: "Show terminal",
					onClick: () => usePendingFocus.getState().focus(paneId),
				}}
			/>
		</div>
	);
}
