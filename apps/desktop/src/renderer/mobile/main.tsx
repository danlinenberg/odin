import { Toaster, toast } from "@odin/ui/sonner";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, httpLink, splitLink } from "@trpc/client";
import { createTRPCReact } from "@trpc/react-query";
import type { PhoneRouter } from "main/lib/phone/router";
import {
	type ReactNode,
	type TextareaHTMLAttributes,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import ReactDom from "react-dom/client";
import {
	LuArrowDown,
	LuArrowUp,
	LuCamera,
	LuCheck,
	LuChevronDown,
	LuChevronLeft,
	LuChevronRight,
	LuCornerDownLeft,
	LuFileText,
	LuLaptop,
	LuListTodo,
	LuLoaderCircle,
	LuMonitor,
	LuMoon,
	LuPaperclip,
	LuPlus,
	LuQrCode,
	LuRefreshCw,
	LuScanQrCode,
	LuStar,
	LuTerminal,
	LuUser,
	LuX,
} from "react-icons/lu";
import { emojify } from "renderer/lib/emoji";
import { startAnimationSync } from "renderer/lib/sync-animations";
import { LIMIT_HIT_RE } from "shared/limit-hit";
import { odinActivity, odinScreenStatus } from "shared/odin-screen-status";
import { recentlyEnded } from "shared/recently-ended";
import type { PaneStatus } from "shared/tabs-types";
import superjson from "superjson";
import { launchRequest } from "../routes/_authenticated/_odin/board/launch-request";
import { type Move, moveButton } from "./action-card";
import {
	AttachButton,
	appendWords,
	MicButton,
	SendButton,
	SpeechStatus,
	UploadChips,
	useUploads,
} from "./attach";
import {
	awayClusterLinks,
	awayLink,
	awayLinkOf,
	awayProfileId,
	forgetAwayLink,
	forgetProfiles,
	HOST_PAIRING_KEY,
	knownProfiles,
	pickAwayProfile,
	rememberProfiles,
} from "./away-profiles";
import { BriefCard, PrStrip } from "./brief-card";
import {
	boardSections,
	Chips,
	type Details,
	DoneShelf,
	Dot,
	GroupHeading,
	LaunchNotes,
	SessionCard,
	sectionItems,
	statusLine,
} from "./cards";
import { useConnectStep } from "./connect-step";
import { demoAnswer } from "./demo";
import { startEdgeSwipeBack } from "./edge-swipe-back";
import { SaveVoice } from "./markdown";
import { NATIVE_API } from "./native-api";
import { NightPage } from "./night";
import {
	channelFetch,
	clusterFetch,
	hostOnlyFetch,
	type OdinFetch,
	routedFetch,
} from "./odin-fetch";
import { type Pairing, parsePairLink } from "./pair-link";
import { onAndroid, scanPairCode } from "./platform";
import { MenuCard, PlanCard, QuestionCard } from "./prompt-cards";
import {
	markStarted,
	showCrash,
	useScreensUpdate,
	useUnsaved,
} from "./screens-update";
import {
	mergeHits,
	SearchBox,
	SearchResults,
	titleMatches,
	useSettled,
} from "./search";
import { NEW_TASK_EVENT, SharePicker, useSharedFiles } from "./share";
import {
	boardWords,
	setVocabulary,
	speechAvailable,
	useActionButton,
	useSpeech,
} from "./speech";
import {
	dueText,
	macTaskId,
	type PhoneTask,
	type TaskDone,
	taskSections,
	withoutDoneTasks,
} from "./tasks";
import { Thumbnails, Transcript } from "./transcript";
import { registerPush, updateWidget } from "./widget";
import { WorkingCard } from "./working";
import "../globals.css";
import "./mobile.css";

/**
 * The iPhone app's screens (apps/mobile; the Mac side is main/lib/phone): the
 * board as one list, and a session as a chat. Bundled into the app, so it
 * needs Odin's key and addresses: Settings' QR code, odin://pair?k=..., saves
 * them, and every call goes through the encrypted channel (odin-fetch.ts).
 */

/** The Capacitor bridge, when this runs inside the iOS app. */
type AppPlugin = {
	addListener: (
		event: "appUrlOpen",
		listener: (data: { url: string }) => void,
	) => unknown;
	getLaunchUrl: () => Promise<{ url?: string } | undefined>;
};
const native = (window as { Capacitor?: { Plugins?: { App?: AppPlugin } } })
	.Capacitor;

const PAIRING_KEY = "odin-phone-pairing";

/**
 * Dev only: a token in the page's URL (`bun run dev`, or sim.sh --live) talks
 * plain HTTP to `bun run fake-odin` through the dev server.
 */
const devToken = new URLSearchParams(location.search).get("t");

/** The saved link, read again: a pairing from an older app is no pairing. */
const savedPairing = (): Pairing | null =>
	parsePairLink(localStorage.getItem(PAIRING_KEY) ?? "");

const savedHostPairing = (): Pairing | null =>
	parsePairLink(localStorage.getItem(HOST_PAIRING_KEY) ?? "");

function pairWith(link: string): boolean {
	const pairing = parsePairLink(link);
	if (!pairing) return false;
	localStorage.setItem(
		pairing.remoteHost ? HOST_PAIRING_KEY : PAIRING_KEY,
		pairing.link,
	);
	location.reload();
	return true;
}

/**
 * Forgets both pairings, the Mac's and the remote host's, and goes back to
 * the Pair screen: the way out of a pairing that no longer connects. The
 * phone's key stays, so the next scan pairs the same phone again.
 */
function resetPairing() {
	localStorage.removeItem(PAIRING_KEY);
	localStorage.removeItem(HOST_PAIRING_KEY);
	forgetProfiles(localStorage);
	location.reload();
}

/** The remote host refused this phone: forget its link; the Mac sends it again once it's back. */
const forgetHostPairing = () => forgetAwayLink(localStorage);

const hostFetches = new Map<string, OdinFetch>();
/** One remote host's channel, by its link; null for a link that doesn't parse. */
function hostFetch(link: string): OdinFetch | null {
	let fetch = hostFetches.get(link);
	if (!fetch) {
		const pairing = parsePairLink(link);
		if (!pairing) return null;
		fetch = channelFetch(pairing);
		hostFetches.set(link, fetch);
	}
	return fetch;
}

/** The sessions the board says live on a remote host, with that host's name. */
const paneHosts = new Map<string, string>();
/** That host's channel; undefined for one this phone has no link to. */
function hostOfPane(paneId: string): OdinFetch | undefined {
	const name = paneHosts.get(paneId);
	if (!name) return undefined;
	const link = [awayLink(localStorage), ...awayClusterLinks(localStorage)].find(
		(each) => each && parsePairLink(each)?.remoteHost === name,
	);
	return (link && hostFetch(link)) || undefined;
}

const clusterFetches = new Map<string, OdinFetch>();
/**
 * The remote host that answers with the Mac away: the one of the profile
 * picked on the phone, else of the profile the Mac was last in, with the
 * other hosts of its cluster beside it (clusterFetch). Null with no host to ask.
 */
function awayHost(): OdinFetch | null {
	const link = awayLink(localStorage);
	const main = link ? hostFetch(link) : null;
	if (!link || !main) return null;
	const others = awayClusterLinks(localStorage).filter((l) => l !== link);
	const key = [link, ...others].join(" ");
	let fetch = clusterFetches.get(key);
	if (!fetch) {
		fetch = clusterFetch(
			main,
			others.flatMap((l) => hostFetch(l) ?? []),
			hostOfPane,
		);
		clusterFetches.set(key, fetch);
	}
	return fetch;
}

/** "Try the demo": sample sessions inside the app, no Odin behind it. */
const DEMO = "demo";
const demo = !devToken && localStorage.getItem(PAIRING_KEY) === DEMO;
const startDemo = () => {
	localStorage.setItem(PAIRING_KEY, DEMO);
	location.reload();
};
const leaveDemo = () => {
	localStorage.removeItem(PAIRING_KEY);
	location.reload();
};
const demoFetch: OdinFetch = async (input, init) => {
	const url = new URL(
		input instanceof Request ? input.url : String(input),
		"http://demo",
	);
	return demoAnswer(
		url.pathname,
		url.search,
		typeof init?.body === "string" ? init.body : "",
	);
};

const pairing = devToken || demo ? null : savedPairing();
const hostPairing = devToken || demo ? null : savedHostPairing();
/** A GET about a session on a host this phone reaches skips the Mac. */
const isPaneOnHost = (paneId: string) => !!hostOfPane(paneId);
/**
 * Odin's API: through the channel (the Mac's, with the remote host's for its
 * sessions while the Mac is away), the demo's samples, or fake-odin in dev.
 */
const odinFetch: OdinFetch = pairing
	? routedFetch(
			channelFetch(pairing),
			awayHost,
			forgetHostPairing,
			isPaneOnHost,
		)
	: hostPairing
		? hostOnlyFetch(channelFetch(hostPairing))
		: demo
			? demoFetch
			: (input, init) =>
					fetch(input, {
						...init,
						headers: { ...init?.headers, authorization: `Bearer ${devToken}` },
					});
/** The board sections you folded, kept on this phone. */
const FOLDED_KEY = "odin.folded-sections";
/** The session groups you folded on the board, kept on this phone. */
const FOLDED_GROUPS_KEY = "odin.folded-groups";

function useFolded(): [string[], (key: string) => void] {
	const [folded, setFolded] = useState<string[]>(() => {
		try {
			return JSON.parse(localStorage.getItem(FOLDED_KEY) ?? "[]");
		} catch {
			return [];
		}
	});
	const fold = (key: string) =>
		setFolded((now) => {
			const next = now.includes(key)
				? now.filter((k) => k !== key)
				: [...now, key];
			try {
				localStorage.setItem(FOLDED_KEY, JSON.stringify(next));
			} catch {}
			return next;
		});
	return [folded, fold];
}

function useFoldedGroups(): [string[], (name: string) => void] {
	const [folded, setFolded] = useState<string[]>(() => {
		try {
			return JSON.parse(localStorage.getItem(FOLDED_GROUPS_KEY) ?? "[]");
		} catch {
			return [];
		}
	});
	const fold = (name: string) =>
		setFolded((now) => {
			const next = now.includes(name)
				? now.filter((k) => k !== name)
				: [...now, name];
			try {
				localStorage.setItem(FOLDED_GROUPS_KEY, JSON.stringify(next));
			} catch {}
			return next;
		});
	return [folded, fold];
}

const SLOW_QUERIES = new Set([
	"brief",
	"links",
	"screens",
	"search",
	// The Mac's window answers it, in seconds when it is busy: batched with
	// `session`, it held the conversation back as the screen opened.
	"dismissed",
]);
const phone = createTRPCReact<PhoneRouter>();
const client = phone.createClient({
	links: [
		// A slow call (the brief's `claude -p`, a reply that copies files to a
		// remote host) goes on its own, so the polls batched beside it don't
		// wait for it.
		splitLink({
			condition: (op) => op.type === "mutation" || SLOW_QUERIES.has(op.path),
			true: httpLink({
				url: "/trpc",
				transformer: superjson,
				fetch: odinFetch,
			}),
			false: httpBatchLink({
				url: "/trpc",
				transformer: superjson,
				fetch: odinFetch,
			}),
		}),
	],
});
const queryClient = new QueryClient({
	defaultOptions: { queries: { retry: 1 } },
});

// No ^ v ✓ bar over the keyboard: one box per screen, nothing to step through.
void (
	window as {
		Capacitor?: {
			nativePromise?: (
				plugin: string,
				method: string,
				options: object,
			) => Promise<unknown>;
		};
	}
).Capacitor?.nativePromise?.("Keyboard", "setAccessoryBarVisible", {
	isVisible: false,
})?.catch(() => {});

/** The lock screen widget's tap: its Recently ended list. */
const ENDED_LINK = "odin://ended";

/**
 * An odin:// link that opened the app: the widget's Recently ended, or a pair
 * link, saved unless it's the one already saved. Android can hand the same
 * link over twice (launch and appUrlOpen), and saving it again would reload
 * the board a second time.
 */
function openLink(link: string | undefined) {
	if (!link) return;
	if (link.startsWith(ENDED_LINK)) {
		location.hash = "#/ended";
		return;
	}
	const next = parsePairLink(link);
	if (next && next.link !== pairing?.link && next.link !== hostPairing?.link)
		pairWith(link);
}

if (native?.Plugins?.App) {
	const app = native.Plugins.App;
	app.addListener("appUrlOpen", ({ url }) => openLink(url));
	void app.getLaunchUrl().then((launch) => openLink(launch?.url));
}

const POLL = 3_000;

/** The screen the hash names: a session (#/s/<paneId>), the Night Agent, Recently ended, Tasks, or the board. */
const screenInHash = () => {
	const paneId = location.hash.match(/^#\/s\/(.+)$/)?.[1] ?? null;
	return {
		paneId,
		night: location.hash === "#/night",
		ended: location.hash === "#/ended",
		tasks: location.hash === "#/tasks",
	};
};

const useScreenFromHash = () => {
	const [screen, setScreen] = useState(screenInHash);
	useEffect(() => {
		const onHash = () => setScreen(screenInHash());
		addEventListener("hashchange", onHash);
		return () => removeEventListener("hashchange", onHash);
	}, []);
	return screen;
};

/** A plain message as the error line's input. */
const textError = (message: string | null) => (message ? { message } : null);

/** The server answers a missing or old token with a bare 401. */
const unpaired = (error: unknown) =>
	(error as { meta?: { response?: { status?: number } } }).meta?.response
		?.status === 401;

function ErrorLine({ error }: { error: { message: string } | null }) {
	if (!error) return null;
	return (
		<div className="mx-3 my-2 rounded-lg bg-secondary px-3 py-2 text-sm text-danger select-text">
			{unpaired(error) ? (
				<>
					This phone is no longer paired. Scan the QR code in Odin again.
					{native && (
						<button
							type="button"
							onClick={resetPairing}
							className="ml-2 font-semibold text-primary"
						>
							Pair again
						</button>
					)}
				</>
			) : (
				<>
					{error.message}
					{native && pairing && (
						<button
							type="button"
							onClick={() => {
								if (
									confirm(
										"Reset pairing? This phone forgets Odin, and you scan the QR code in Odin (Settings, Remote, Phone) again.",
									)
								)
									resetPairing();
							}}
							className="ml-2 font-semibold text-primary"
						>
							Reset pairing
						</button>
					)}
				</>
			)}
		</div>
	);
}

/**
 * Sessions marked Done: the card leaves on tap and stays off through the Undo
 * window, then for 10 seconds after Odin is told, so a poll that lands before
 * the Mac's board drops it can't bring it back.
 */
const pendingDone = new Map<string, number>();
const DONE_HOLD_MS = 10_000;
/** How long the Done toast offers Undo before Odin is told. */
const UNDO_MS = 5_000;

/** Takes the card off now: held against polls, and out of the cached board. */
function holdDone(utils: ReturnType<typeof phone.useUtils>, paneId: string) {
	pendingDone.set(paneId, Date.now());
	void utils.board.cancel();
	utils.board.setData(undefined, (data) =>
		data
			? {
					...data,
					sessions: data.sessions.filter(
						(session) => session.paneId !== paneId,
					),
				}
			: data,
	);
}

/**
 * Done with Undo, as the desktop's: the card goes at once, a toast offers
 * Undo, and Odin is told only once the toast is gone. Told through the
 * client, not a mutation hook, so leaving the screen doesn't drop it. A
 * session still Working gets a native confirm first - Done cuts its turn off.
 */
function usePutAway() {
	const utils = phone.useUtils();
	return (paneId: string, title?: string, working?: boolean) => {
		if (
			working &&
			!confirm(
				`${title ? `"${title.slice(0, 60)}" is` : "This session is"} still working. Done anyway?`,
			)
		)
			return;
		holdDone(utils, paneId);
		const timer = setTimeout(() => {
			pendingDone.set(paneId, Date.now());
			utils.client.done.mutate({ paneId }).then(
				() => {
					void utils.board.invalidate();
					// A search hit's Done: the hit shows it left the board.
					void utils.search.invalidate();
				},
				(error: unknown) => {
					pendingDone.delete(paneId);
					void utils.board.invalidate();
					toast.error(error instanceof Error ? error.message : String(error));
				},
			);
		}, UNDO_MS);
		toast.success(title ? `Done - ${title.slice(0, 60)}` : "Done", {
			duration: UNDO_MS,
			action: {
				label: "Undo",
				onClick: () => {
					clearTimeout(timer);
					pendingDone.delete(paneId);
					void utils.board.invalidate();
				},
			},
		});
	};
}

function withoutHeldDone<T extends { paneId: string }>(sessions: T[]): T[] {
	const now = Date.now();
	// Expired by time only: holdDone takes the card out of the cached board
	// itself, so "the board no longer lists it" is true at once and would drop
	// the hold before the Mac had done it, letting the next poll bring it back.
	for (const [paneId, at] of pendingDone)
		if (now - at > DONE_HOLD_MS + UNDO_MS) pendingDone.delete(paneId);
	return pendingDone.size
		? sessions.filter((session) => !pendingDone.has(session.paneId))
		: sessions;
}

/** Tasks marked Done here, by the Mac's id (tasks.ts): held on every screen, not one's own state. */
const taskDones = new Map<string, TaskDone>();

const answeredByHost = (answer: unknown) =>
	!!(answer as { via?: unknown } | undefined)?.via;

/**
 * Tells Odin a task is done, and who took it. NOT_FOUND from the Mac is a
 * task it already put away (it took the host's Done in first): done too.
 */
function tellTaskDone(utils: ReturnType<typeof phone.useUtils>, id: string) {
	const key = macTaskId(id);
	return utils.client.drop.mutate({ id }).then(
		(answer) => {
			taskDones.set(key, {
				at: Date.now(),
				told: answeredByHost(answer) ? "host" : "mac",
			});
		},
		(error: unknown) => {
			taskDones.delete(key);
			throw error;
		},
	);
}

/**
 * The Mac is back: a Done the remote host took goes to the Mac now. It reads
 * the host's list only every five minutes, and its board brought the task back.
 */
function tellMacHostDones(utils: ReturnType<typeof phone.useUtils>) {
	for (const [id, done] of taskDones) {
		if (done.told !== "host") continue;
		taskDones.set(id, { at: Date.now(), told: "mac" });
		utils.client.drop.mutate({ id }).then(
			(answer) => {
				// The Mac left again and the host answered: still the host's.
				if (answeredByHost(answer)) taskDones.set(id, done);
			},
			() => {},
		);
	}
}

/** The board as the phone shows it: held stars and Dones applied, sessions and tasks. */
function heldBoard<
	T extends {
		sessions: { paneId: string; starred?: boolean }[];
		backlog: { id: string }[];
	},
>(data: T): T {
	return {
		...data,
		sessions: withHeldStars(withoutHeldDone(data.sessions)),
		backlog: withoutDoneTasks(data.backlog, taskDones, Date.now()),
	};
}

/**
 * Stars tapped in the last 10 seconds, by session. The window saves a star
 * to main a beat after it sets it, so a poll in between would flip it back;
 * until then the tap wins over what the Mac reports.
 */
const pendingStars = new Map<string, { starred: boolean; at: number }>();
const STAR_HOLD_MS = 10_000;

function holdStar(paneId: string, starred: boolean) {
	pendingStars.set(paneId, { starred, at: Date.now() });
}

function withHeldStars<T extends { paneId: string; starred?: boolean }>(
	sessions: T[],
): T[] {
	const now = Date.now();
	return sessions.map((session) => {
		const held = pendingStars.get(session.paneId);
		if (!held) return session;
		if (now - held.at > STAR_HOLD_MS || held.starred === session.starred) {
			pendingStars.delete(session.paneId);
			return session;
		}
		return { ...session, starred: held.starred };
	});
}

/**
 * Odin's profile, and a switch to another: the iPhone's own picker over a
 * pill. Hidden with one profile. Switching moves the Mac's Odin too, as its
 * profile menu does - one Odin, one profile at a time.
 *
 * With the Mac away the remote host lists no profiles: the picker shows the
 * ones the Mac last listed (away-profiles.ts). Picking one asks that
 * profile's own user on the host, on this phone only; a profile with
 * nothing on a host is greyed out. The Mac's profile stands again once it
 * answers.
 */
function ProfilePicker({ macAway }: { macAway: boolean }) {
	const utils = phone.useUtils();
	const profiles = phone.profiles.useQuery();
	const refetch = profiles.refetch;
	// The Mac left or came back: the list is the other one's now.
	// biome-ignore lint/correctness/useExhaustiveDependencies: asked again when the Mac leaves or comes back
	useEffect(() => void refetch(), [macAway, refetch]);
	const [awayId, setAwayId] = useState(() => awayProfileId(localStorage));
	const fromMac = profiles.data?.profiles.length ? profiles.data : null;
	useEffect(() => {
		if (!fromMac || !pairing) return;
		rememberProfiles(localStorage, fromMac);
		setAwayId(fromMac.activeId);
	}, [fromMac]);
	const pickAway = (id: string) => {
		pickAwayProfile(localStorage, id);
		setAwayId(id);
		// Spinner, not the other profile's board, until its host answers.
		void utils.invalidate();
		void utils.board.reset();
	};
	const switchTo = phone.setProfile.useMutation({
		onSuccess: async () => {
			await profiles.refetch();
			// New task's Where picker offers the new profile's host, or none.
			void utils.host.invalidate();
			// Spinner, not the old profile's board, until the new one lands.
			await utils.board.reset();
		},
	});
	// The remote host answered, with its empty list.
	const away = !!pairing && !!profiles.data && !fromMac;
	const list = away
		? knownProfiles(localStorage).profiles
		: (profiles.data?.profiles ?? []);
	if (list.length < 2) return null;
	const activeId = away
		? awayId
		: (switchTo.variables?.id ?? profiles.data?.activeId);
	const name = list.find((p) => p.id === activeId)?.name ?? "Profile";
	return (
		<label className="relative flex min-w-0 items-center gap-1.5 rounded-full bg-secondary px-3 py-1.5 text-sm font-medium">
			{switchTo.isPending ? (
				<LuLoaderCircle className="size-4 shrink-0 animate-spin text-primary" />
			) : (
				<LuUser className="size-4 shrink-0 text-primary" />
			)}
			<span className="truncate">{name}</span>
			<LuChevronDown className="size-4 shrink-0 text-muted-foreground" />
			<select
				aria-label="Profile"
				value={activeId}
				disabled={switchTo.isPending}
				onChange={(event) =>
					away
						? pickAway(event.target.value)
						: switchTo.mutate({ id: event.target.value })
				}
				className="absolute inset-0 opacity-0"
			>
				{list.map((profile) => {
					const needsMac = away && !awayLinkOf(localStorage, profile.id);
					return (
						<option key={profile.id} value={profile.id} disabled={needsMac}>
							{needsMac ? `${profile.name} - needs your Mac` : profile.name}
						</option>
					);
				})}
			</select>
		</label>
	);
}

/** Under the board's spinner: the step it waits on, and for how long so far. */
function BoardStep() {
	const step = useConnectStep();
	if (!step) return null;
	return <span className="text-xs text-muted-foreground/80">{step}</span>;
}

/** The board's sessions as the Mac last answered: shown as unavailable while the host answers. */
let lastMacSessions: {
	paneId: string;
	title: string;
	remote?: string | null;
}[] = [];

/** Sessions the phone knows by name only: what they run on can't be reached now. */
function Unavailable({
	where,
	rows,
}: {
	where: string;
	rows: { paneId: string; title: string }[];
}) {
	if (!rows.length) return null;
	return (
		<section>
			<h2 className="px-4 pt-4 pb-1 text-[11px] font-semibold uppercase tracking-wide text-faint-foreground">
				On {where}, unavailable · {rows.length}
			</h2>
			{rows.map((row) => (
				<div
					key={row.paneId}
					className="mx-3 my-1.5 truncate rounded-[10px] border border-dashed border-border px-3 py-2.5 text-[15px] text-muted-foreground"
				>
					{row.title}
				</div>
			))}
		</section>
	);
}

/** Where the board was scrolled when a session opened, for the way back. */
let boardScrollY = 0;

function Home() {
	const board = phone.board.useQuery(undefined, {
		refetchInterval: POLL,
		select: heldBoard,
	});
	// Back from a session: the board opens where you left it, once its cards are drawn.
	const hasCards = !!board.data;
	useLayoutEffect(() => {
		if (hasCards && boardScrollY) scrollTo(0, boardScrollY);
	}, [hasCards]);
	useLayoutEffect(
		() => () => {
			boardScrollY = scrollY;
		},
		[],
	);
	// Dictation hears the board's names and terms right (speech.ts).
	useEffect(() => {
		if (!board.data) return;
		const { sessions, backlog } = board.data;
		setVocabulary(
			boardWords(
				[...sessions, ...backlog].map((row) => row.title),
				[
					...sessions.flatMap((s) => [s.repo ?? "", s.contact ?? ""]),
					...backlog.map((task) => task.repo ?? ""),
				],
			),
		);
	}, [board.data]);
	// Start opens the new session, as Start now does.
	const start = phone.start.useMutation({
		onSuccess: ({ paneId }) => {
			void board.refetch();
			if (paneId) location.hash = `#/s/${paneId}`;
		},
	});
	const utils = phone.useUtils();
	// The star moves on tap; the Mac's answer only confirms it (or undoes it).
	const star = phone.star.useMutation({
		onMutate: async ({ paneId, starred }) => {
			holdStar(paneId, starred);
			await utils.board.cancel();
			const before = utils.board.getData();
			utils.board.setData(undefined, (data) =>
				data
					? {
							...data,
							sessions: data.sessions.map((session) =>
								session.paneId === paneId ? { ...session, starred } : session,
							),
						}
					: data,
			);
			return { before };
		},
		onError: (_error, input, context) => {
			pendingStars.delete(input.paneId);
			utils.board.setData(undefined, context?.before);
		},
	});
	// Done leaves the board on tap, with Undo on its toast.
	const putAway = usePutAway();
	// A card's other swipe actions; the board reads again once Odin did them.
	const remindCard = phone.remind.useMutation({
		onSuccess: () => void board.refetch(),
	});
	const stopCard = phone.interrupt.useMutation({
		onSuccess: () => void board.refetch(),
	});
	// Resume on a session off the board: back on it, and open.
	const resume = phone.resume.useMutation({
		onSuccess: ({ paneId }) => {
			void board.refetch();
			location.hash = `#/s/${paneId}`;
		},
	});
	const [adding, setAdding] = useState(false);
	useEffect(() => {
		const open = () => setAdding(true);
		addEventListener(NEW_TASK_EVENT, open);
		return () => removeEventListener(NEW_TASK_EVENT, open);
	}, []);
	// Answered by the remote host: the Mac is away.
	const away =
		(board.data as { via?: { host: string } } | undefined)?.via ?? null;
	// The host lists every profile's sessions: the phone shows the picked
	// profile's, and the ones started on the host since, which have none.
	const awayProfile = away && awayProfileId(localStorage);
	const sessions = (board.data?.sessions ?? []).filter((row) => {
		const profile = (row as { profile?: string | null }).profile;
		return !awayProfile || !profile || profile === awayProfile;
	});
	if (board.data && !away) lastMacSessions = board.data.sessions;
	// Which sessions live on the host: routedFetch sends a GET about one
	// straight there, so the Mac's ssh to the host is one round trip saved.
	useEffect(() => {
		if (!board.data) return;
		paneHosts.clear();
		for (const row of board.data.sessions) {
			const { remote } = row as { remote?: string | null };
			if (remote) paneHosts.set(row.paneId, remote);
		}
	}, [board.data]);
	// The Mac's last board is its own profile's: not another one picked here.
	const onMacOnly =
		away && awayProfileId(localStorage) === knownProfiles(localStorage).activeId
			? lastMacSessions.filter(
					(row) =>
						!row.remote && !sessions.some((s) => s.paneId === row.paneId),
				)
			: [];
	// The sessions on remote hosts that didn't answer, under each host's name.
	const unreachable = new Map<string, { paneId: string; title: string }[]>();
	const elsewhere =
		(
			board.data as
				| {
						elsewhere?: {
							paneId: string;
							title: string;
							remote: string;
							profile?: string;
						}[];
				  }
				| undefined
		)?.elsewhere ?? [];
	for (const row of elsewhere)
		if (!row.profile || row.profile === awayProfile)
			unreachable.set(row.remote, [
				...(unreachable.get(row.remote) ?? []),
				row,
			]);
	// Every session's conversation, searched on the Mac as the desktop's ⌘F does.
	const [query, setQuery] = useState("");
	const [folded, fold] = useFolded();
	const [foldedGroups, foldGroup] = useFoldedGroups();
	const typed = query.trim();
	const settled = useSettled(typed);
	const searching = typed.length >= 2;
	const search = phone.search.useQuery(
		{ query: settled },
		{ enabled: settled.length >= 2, retry: false, staleTime: 30_000 },
	);
	// The board's titles at once; the Mac's answer joins them once it's for
	// what's typed.
	const onBoard = titleMatches(sessions, typed);
	const hits =
		settled === typed && search.data
			? mergeHits(search.data, onBoard)
			: onBoard;
	return (
		<div className="min-h-dvh pb-24">
			<header className="sticky top-0 z-10 border-b border-border bg-background/95 px-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-2 backdrop-blur">
				<div className="flex items-center justify-between gap-3">
					<div className="flex min-w-0 items-center gap-2">
						<h1 className="text-2xl leading-none font-bold">Board</h1>
						{board.data && !demo && (
							<span
								className={`flex shrink-0 items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ${away ? "bg-secondary text-muted-foreground" : "bg-success/15 text-success-ink"}`}
							>
								<span
									className={`size-1.5 rounded-full ${away ? "bg-muted-foreground" : "bg-success"}`}
								/>
								{away ? "Mac Offline" : "Mac Online"}
							</span>
						)}
					</div>
					<div className="flex min-w-0 items-center gap-2">
						<ProfilePicker macAway={!!away} />
						<a
							href="#/night"
							aria-label="Night Agent"
							className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary text-primary"
						>
							<LuMoon className="size-[18px]" />
						</a>
					</div>
				</div>
				<SearchBox value={query} onChange={setQuery} />
			</header>
			{demo && (
				<div className="mx-3 mt-3 flex items-center gap-3 rounded-[10px] border border-primary/40 bg-primary/10 px-3 py-2 text-sm">
					<span className="min-w-0 flex-1">
						Demo: sample sessions, no Odin connected.
					</span>
					<button
						type="button"
						onClick={leaveDemo}
						className="shrink-0 font-semibold text-primary"
					>
						Pair with Odin
					</button>
				</div>
			)}
			<ErrorLine error={board.error ?? start.error} />
			{away && (
				<div className="mx-3 mt-3 rounded-[10px] border border-border bg-secondary px-3 py-2 text-sm text-muted-foreground">
					Your Mac is away. These are the sessions on {away.host}, answered
					without it.
				</div>
			)}
			{board.isLoading && (
				<div className="pointer-events-none fixed inset-0 flex flex-col items-center justify-center gap-4">
					<LuLoaderCircle className="size-14 animate-spin text-primary" />
					<span className="text-sm text-muted-foreground">
						Loading your board
					</span>
					<BoardStep />
				</div>
			)}
			{searching && (
				<SearchResults
					hits={hits}
					loading={settled !== typed || search.isFetching}
					onResume={(hit) =>
						resume.mutate({ sessionId: hit.sessionId, title: hit.title })
					}
					resuming={
						resume.isPending ? (resume.variables?.sessionId ?? null) : null
					}
					onDone={(paneId) => {
						const hit = hits.find((h) => h.paneId === paneId);
						putAway(paneId, hit?.title, hit?.status === "working");
					}}
					finishing={null}
				/>
			)}
			<ErrorLine
				error={
					search.error ?? resume.error ?? remindCard.error ?? stopCard.error
				}
			/>
			{(board.data && !searching ? boardSections(sessions) : []).map(
				(section) => (
					<section key={section.key}>
						<h2>
							<button
								type="button"
								aria-expanded={!folded.includes(section.key)}
								onClick={() => fold(section.key)}
								className="flex w-full items-center gap-1 px-4 pt-4 pb-1 text-left text-[11px] font-semibold uppercase tracking-wide text-faint-foreground"
							>
								{folded.includes(section.key) ? (
									<LuChevronRight className="size-3.5" />
								) : (
									<LuChevronDown className="size-3.5" />
								)}
								{section.label} · {section.rows.length}
							</button>
						</h2>
						{folded.includes(section.key) ? null : section.rows.length === 0 ? (
							<div className="mx-3 my-1.5 rounded-[10px] border border-dashed border-border px-3 py-2 text-sm text-muted-foreground">
								{section.empty}
							</div>
						) : (
							sectionItems(section.rows, foldedGroups).map((item) =>
								item.kind === "heading" ? (
									<GroupHeading
										key={`group:${section.key}:${item.group.name}`}
										group={item.group}
										count={item.count}
										folded={item.folded}
										onToggle={() => foldGroup(item.group.name)}
									/>
								) : (
									<SessionCard
										key={item.session.paneId}
										session={item.session}
										onStar={(starred) =>
											star.mutate({ paneId: item.session.paneId, starred })
										}
										onRemind={(day, at) =>
											remindCard.mutate({
												paneId: item.session.paneId,
												day,
												at,
											})
										}
										onDone={() =>
											putAway(
												item.session.paneId,
												item.session.title,
												item.session.column === "working",
											)
										}
										onStop={() =>
											stopCard.mutate({ paneId: item.session.paneId })
										}
									/>
								),
							)
						)}
					</section>
				),
			)}
			{!searching &&
				[...unreachable, ["your Mac", onMacOnly] as const].map(
					([where, rows]) => (
						<Unavailable key={where} where={where} rows={rows} />
					),
				)}
			{!!board.data?.backlog.length && !searching && (
				<a
					href="#/tasks"
					className="mx-3 mt-4 flex items-center gap-2 rounded-[10px] border border-border bg-card px-3 py-2.5 text-[15px]"
				>
					<LuListTodo className="size-[18px] text-primary" />
					<span className="flex-1">Tasks</span>
					<span className="text-muted-foreground">
						{board.data.backlog.length}
					</span>
					<LuChevronRight className="size-4 text-muted-foreground" />
				</a>
			)}
			<DoneShelf rows={board.data?.done ?? []} />
			<button
				type="button"
				aria-label="New task"
				onClick={() => setAdding(true)}
				className="fixed right-5 flex size-14 items-center justify-center rounded-full bg-(--brand) text-primary-foreground shadow-lg"
				style={{ bottom: "calc(env(safe-area-inset-bottom) + 20px)" }}
			>
				<LuPlus className="size-7" />
			</button>
			{adding && (
				<NewTask
					onClose={() => {
						setAdding(false);
						void board.refetch();
					}}
				/>
			)}
		</div>
	);
}

/** The board's priorities, as the marks the task store reads on the first line. */
const PRIORITIES = [
	{ label: "Low", mark: "!" },
	{ label: "Medium", mark: "" },
	{ label: "High", mark: "!!!" },
] as const;

const withPriority = (text: string, mark: string) =>
	mark ? `${mark} ${text.trimStart()}` : text;

/**
 * New task, as the desktop's: what to do, files, the repo it runs in, its
 * priority, and Save (to the backlog) or Start now.
 */
function NewTask({ onClose }: { onClose: () => void }) {
	const [text, setText] = useState("");
	const [repo, setRepo] = useState("");
	const [mark, setMark] = useState("");
	// This Mac or the remote host, for the session Start now opens. Undefined
	// until picked: the picker shows Settings' host switch till then.
	const [onHost, setOnHost] = useState<boolean>();
	// Null while no remote host is set up; an older Odin on the Mac has no
	// such call, and the picker just doesn't show.
	const host = phone.host.useQuery(undefined, { retry: false });
	// Start now opens the new session; Save stays on the board.
	const add = phone.add.useMutation({
		onSuccess: ({ paneId }) => {
			onClose();
			if (paneId) location.hash = `#/s/${paneId}`;
		},
	});
	// An older Odin on the Mac has no repo list: the picker just doesn't show.
	const repos = phone.repos.useQuery(undefined, { retry: false });
	const uploads = useUploads(odinFetch);
	useSharedFiles(uploads.add);
	const speech = useSpeech((words) =>
		setText((typed) => appendWords(typed, words)),
	);
	// The Action Button starts and stops the mic, as a tap on it does.
	useActionButton(() => void speech.toggle());
	// Recording counts as text: Save or Start mid-dictation takes the words too.
	const ready =
		(text.trim() || uploads.paths.length || speech.listening) &&
		!uploads.uploading &&
		!speech.transcribing &&
		!add.isPending;
	useUnsaved(
		!!(text.trim() || uploads.paths.length || speech.listening) ||
			uploads.uploading ||
			speech.transcribing ||
			add.isPending,
	);
	const save = async (start: boolean) => {
		const words = await speech.finish();
		const full = words ? appendWords(text, words) : text;
		if (!full.trim() && !uploads.paths.length) return;
		add.mutate({
			text: withPriority(full, mark),
			paths: uploads.paths,
			...(repo && { repo }),
			start,
			// What the picker shows is where it runs, as the desktop's Where.
			...(start && host.data && { onHost: onHost ?? host.data.on }),
		});
	};
	return (
		<div className="fixed inset-0 z-10 flex flex-col gap-2.5 bg-background p-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-[calc(env(safe-area-inset-bottom)+12px)]">
			<div className="flex items-center justify-between">
				<button
					type="button"
					onClick={onClose}
					className="py-1 text-[15px] text-primary"
				>
					Cancel
				</button>
				<span className="font-semibold">New task</span>
				<span className="w-12" />
			</div>
			{/* Grows with the text, not with the screen: a box that fills the
			    screen jumps smaller when the keyboard opens and the view shrinks. */}
			<GrowingTextarea
				autoFocus
				value={text}
				onChange={(event) => setText(event.target.value)}
				placeholder="What should Odin do? First line is the title."
				className="min-h-40 resize-none rounded-[10px] border border-input bg-secondary p-3 text-base outline-none"
			/>
			<SpeechStatus speech={speech} />
			<UploadChips uploads={uploads} />
			{!!repos.data?.length && (
				<select
					value={repo}
					onChange={(event) => setRepo(event.target.value)}
					aria-label="Repo"
					className="h-10 rounded-[10px] border border-input bg-secondary px-3 text-[15px] outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
				>
					<option value="">Default repo</option>
					{repos.data.map((path) => (
						<option key={path} value={path}>
							{path.split("/").filter(Boolean).pop()}
						</option>
					))}
				</select>
			)}
			{host.data && (
				<StartOn
					name={host.data.name}
					onHost={onHost ?? host.data.on}
					onPick={setOnHost}
				/>
			)}
			<fieldset className="flex rounded-[10px] border border-input bg-secondary p-0.5">
				<legend className="sr-only">Priority</legend>
				{PRIORITIES.map((priority) => (
					<button
						key={priority.label}
						type="button"
						aria-pressed={mark === priority.mark}
						onClick={() => setMark(priority.mark)}
						className={`h-9 flex-1 rounded-lg text-sm font-medium ${mark === priority.mark ? "bg-accent text-foreground" : "text-muted-foreground"}`}
					>
						{priority.label}
					</button>
				))}
			</fieldset>
			<ErrorLine error={add.error ?? textError(speech.error)} />
			<div className="flex items-center gap-2">
				<AttachButton uploads={uploads} />
				<MicButton speech={speech} />
				<button
					type="button"
					disabled={!ready}
					onClick={() => void save(false)}
					className="ml-auto h-10 rounded-full border border-border bg-secondary px-4 text-sm font-semibold disabled:opacity-40"
				>
					Save
				</button>
				<button
					type="button"
					disabled={!ready}
					onClick={() => void save(true)}
					className="h-10 rounded-full bg-(--brand) px-4 text-sm font-semibold text-primary-foreground disabled:opacity-40"
				>
					Start now
				</button>
			</div>
		</div>
	);
}

/** Where a session starts: this Mac or the remote host. */
function StartOn({
	name,
	onHost,
	onPick,
}: {
	name: string;
	onHost: boolean;
	onPick: (onHost: boolean) => void;
}) {
	return (
		<select
			value={onHost ? "host" : "local"}
			onChange={(event) => onPick(event.target.value === "host")}
			aria-label="Where the session starts"
			className="h-10 rounded-[10px] border border-input bg-secondary px-3 text-[15px] outline-none focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring"
		>
			<option value="local">Start on: this Mac</option>
			<option value="host">Start on: remote ({name})</option>
		</select>
	);
}

/** Start on a task, as the desktop's dialog: optional context, and where it runs. */
function StartTask({
	task,
	onClose,
}: {
	task: PhoneTask;
	onClose: () => void;
}) {
	const [context, setContext] = useState("");
	const [onHost, setOnHost] = useState(task.onHost);
	const host = phone.host.useQuery(undefined, { retry: false });
	const utils = phone.useUtils();
	const start = phone.start.useMutation({
		onSuccess: ({ paneId }) => {
			void utils.board.invalidate();
			onClose();
			if (paneId) location.hash = `#/s/${paneId}`;
		},
	});
	const speech = useSpeech((words) =>
		setContext((typed) => appendWords(typed, words)),
	);
	useUnsaved(
		!!context.trim() ||
			speech.listening ||
			speech.transcribing ||
			start.isPending,
	);
	const go = async () => {
		const words = await speech.finish();
		const full = (words ? appendWords(context, words) : context).trim();
		start.mutate({
			id: task.id,
			...(full && { context: full }),
			// What the picker shows is where it runs.
			...(host.data && { onHost: onHost ?? host.data.on }),
		});
	};
	return (
		<div className="fixed inset-0 z-20 flex flex-col gap-2.5 bg-background p-4 pt-[calc(env(safe-area-inset-top)+12px)] pb-[calc(env(safe-area-inset-bottom)+12px)]">
			<div className="flex items-center justify-between">
				<button
					type="button"
					onClick={onClose}
					className="py-1 text-[15px] text-primary"
				>
					Cancel
				</button>
				<span className="font-semibold">Start task</span>
				<span className="w-12" />
			</div>
			<div className="line-clamp-3 text-[15px]">{task.title}</div>
			<GrowingTextarea
				value={context}
				onChange={(event) => setContext(event.target.value)}
				aria-label="Context"
				placeholder="Add context or guidelines (optional)"
				className="min-h-28 resize-none rounded-[10px] border border-input bg-secondary p-3 text-base outline-none"
			/>
			<SpeechStatus speech={speech} />
			{host.data && (
				<StartOn
					name={host.data.name}
					onHost={onHost ?? host.data.on}
					onPick={setOnHost}
				/>
			)}
			<ErrorLine error={start.error ?? textError(speech.error)} />
			<div className="flex items-center justify-between">
				<MicButton speech={speech} />
				<button
					type="button"
					disabled={speech.transcribing || start.isPending}
					onClick={() => void go()}
					className="h-10 rounded-full bg-(--brand) px-6 text-sm font-semibold text-primary-foreground disabled:opacity-40"
				>
					Start
				</button>
			</div>
		</div>
	);
}

/**
 * A text box that grows with what's in it - typed or dictated - up to its
 * max-height, then scrolls. Safari has no `field-sizing: content` yet.
 */
function GrowingTextarea(
	props: TextareaHTMLAttributes<HTMLTextAreaElement> & { value: string },
) {
	const box = useRef<HTMLTextAreaElement>(null);
	// biome-ignore lint/correctness/useExhaustiveDependencies: measure when the text changes
	useLayoutEffect(() => {
		const el = box.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${el.scrollHeight + 2}px`;
	}, [props.value]);
	return <textarea ref={box} rows={1} {...props} />;
}

/** A reply sent from here that Claude hasn't put in its transcript yet. */
type Sent = {
	text: string;
	files: number;
	at: number;
	previews?: string[];
	/** The remote host typed it in, with the Mac away: its name. */
	deliveredBy?: string;
	/** Odin typed it into the session; Claude reads it after its current step. */
	typed?: boolean;
};

/**
 * Claude writes a message to its transcript when it reads it, so a reply sent
 * while it works stays out of the chat for minutes. These show it until then;
 * kept per session across screens.
 */
const sentByPane = new Map<string, Sent[]>();

/** What you typed and didn't send, per session: kept when you go back to the board. */
const draftByPane = new Map<string, string>();
const hasDrafts = () => draftByPane.size > 0;

const squash = (text: string) => text.replace(/\s+/g, " ").trim();

/** Drops the replies the transcript shows now - matched on their text. */
function stillWaiting(
	sent: Sent[],
	messages: { role: string; text: string }[],
): Sent[] {
	const said = messages
		.filter((message) => message.role === "user")
		.slice(-20)
		.map((message) => squash(message.text));
	return sent.filter((item) =>
		!item.text
			? Date.now() - item.at < 120_000
			: !said.some((text) => text.includes(squash(item.text).slice(0, 60))),
	);
}

/** The key row: a prompt's own keys, and the Terminal view's fuller set. */
const PROMPT_KEYS = ["1", "2", "3", "enter", "esc"] as const;
const TERMINAL_KEYS = [
	"esc",
	"up",
	"down",
	"1",
	"2",
	"3",
	"enter",
	"ctrl-c",
] as const;
const KEY_LABEL: Record<(typeof TERMINAL_KEYS)[number], string> = {
	esc: "Esc",
	up: "Arrow up",
	down: "Arrow down",
	"1": "1",
	"2": "2",
	"3": "3",
	enter: "Enter",
	"ctrl-c": "Ctrl+C",
};

function Session({ paneId }: { paneId: string }) {
	// Faster than the board: this is the session you're watching.
	const session = phone.session.useQuery(
		{ paneId },
		{ refetchInterval: 1_500 },
	);
	// The brief Odin on the Mac already wrote: it keeps it current.
	const brief = phone.brief.useQuery({ paneId }, { refetchInterval: 15_000 });
	const [briefOpen, setBriefOpen] = useState(false);
	// The Terminal view: the session's terminal screen as text, read again
	// with the chat's poll while it is open.
	const [terminalOpen, setTerminalOpen] = useState(false);
	const terminalScreen = phone.terminal.useQuery(
		{ paneId },
		{ enabled: terminalOpen, refetchInterval: 1_500, retry: false },
	);
	const terminalBox = useRef<HTMLPreElement>(null);
	const terminalRead = terminalScreen.data !== undefined;
	// Opens at the screen's last rows, where Claude's prompt and input box are.
	useEffect(() => {
		const el = terminalBox.current;
		if (terminalOpen && terminalRead && el) el.scrollTop = el.scrollHeight;
	}, [terminalOpen, terminalRead]);
	// Its PRs' state, under the title and in the brief. Once a minute: every
	// PR is a `gh pr view` on the Mac.
	const links = phone.links.useQuery(
		{ paneId },
		{ retry: false, staleTime: 30_000, refetchInterval: 60_000 },
	);
	const refetch = () => void session.refetch();
	const reply = phone.reply.useMutation({ onSuccess: refetch });
	const [sent, setSent] = useState<Sent[]>(() => sentByPane.get(paneId) ?? []);
	/** Shows a reply as Sent until the transcript has it, and follows it down. */
	// Shown on tap, not when Odin answers: Odin answers only once the text is
	// typed into the session and drawn, a few seconds later.
	const remember = (text: string, files: number, previews?: string[]) => {
		const item = { text, files, at: Date.now(), previews };
		setSent((all) => [...all, item]);
		sentByPane.set(paneId, [...sent, item]);
		following.current = true;
		return item;
	};
	/** Takes back a reply Odin couldn't type in; the error line says why. */
	const forget = (item: Sent) => {
		setSent((all) => all.filter((each) => each !== item));
		sentByPane.set(
			paneId,
			(sentByPane.get(paneId) ?? []).filter((each) => each !== item),
		);
	};
	/**
	 * The remote host typed it into the session (the Mac is away): the bubble
	 * says so, instead of waiting on the Mac, until the transcript has it.
	 */
	const delivered = (item: Sent, answer: unknown) => {
		const host = (answer as { via?: { host?: string } } | undefined)?.via?.host;
		const mark = (all: Sent[]) =>
			all.map((each) =>
				each === item
					? { ...each, typed: true, ...(host && { deliveredBy: host }) }
					: each,
			);
		setSent(mark);
		sentByPane.set(paneId, mark(sentByPane.get(paneId) ?? []));
	};
	/** A reply with no files - what an action item's button sends. */
	const sendText = (text: string) => {
		const item = remember(text, 0);
		reply.mutate(
			{ paneId, text, paths: [] },
			{
				onError: () => forget(item),
				onSuccess: (answer) => delivered(item, answer),
			},
		);
	};
	const key = phone.key.useMutation({
		onSuccess: () => {
			refetch();
			if (terminalOpen) void terminalScreen.refetch();
		},
	});
	const interrupt = phone.interrupt.useMutation({ onSuccess: refetch });
	const startQueued = phone.startQueued.useMutation({ onSettled: refetch });
	// Move to my Mac: the board's cloud goes with it.
	const moveHere = phone.moveHere.useMutation({
		onSettled: () => {
			refetch();
			void utils.board.invalidate();
		},
	});
	const runCommand = phone.run.useMutation({ onSuccess: refetch });
	// The board's dismissals too: an item closed there is gone here.
	const dismissed = phone.dismissed.useQuery(
		{ paneId },
		{ refetchInterval: 15_000, retry: false },
	);
	const dismiss = phone.dismiss.useMutation({
		onMutate: ({ item }) =>
			utils.dismissed.setData({ paneId }, (items) => [...(items ?? []), item]),
		onSettled: () => void dismissed.refetch(),
	});
	// The brief's hide / show: the Mac keeps the list, shared with its brief.
	const setLinkHidden = phone.setHidden.useMutation({
		onMutate: ({ url, hidden }) =>
			utils.links.setData({ paneId }, (data) =>
				data
					? {
							...data,
							hidden: [
								...(data.hidden ?? []).filter((each) => each !== url),
								...(hidden ? [url] : []),
							],
						}
					: data,
			),
		onSettled: () => void links.refetch(),
	});
	const keys = phone.keys.useMutation({ onSuccess: refetch });
	const sendKeys = (sequence: string[]) =>
		keys.mutate({ paneId, keys: sequence });
	const utils = phone.useUtils();
	// The star moves on tap; the Mac's answer only confirms it (or undoes it).
	const star = phone.star.useMutation({
		onMutate: async ({ starred }) => {
			holdStar(paneId, starred);
			await utils.session.cancel({ paneId });
			const before = utils.session.getData({ paneId });
			utils.session.setData({ paneId }, (data) =>
				data ? { ...data, starred } : data,
			);
			// The board shows it too when you go back.
			utils.board.setData(undefined, (data) =>
				data
					? {
							...data,
							sessions: data.sessions.map((session) =>
								session.paneId === paneId ? { ...session, starred } : session,
							),
						}
					: data,
			);
			return { before };
		},
		onError: (_error, _input, context) => {
			pendingStars.delete(paneId);
			utils.session.setData({ paneId }, context?.before);
			void utils.board.invalidate();
		},
	});
	// Back to the board on tap, the card already gone, with Undo on its toast.
	const putAway = usePutAway();
	const [text, setTextState] = useState(() => draftByPane.get(paneId) ?? "");
	const setText = (next: string | ((typed: string) => string)) =>
		setTextState((typed) => {
			const value = typeof next === "function" ? next(typed) : next;
			if (value) draftByPane.set(paneId, value);
			else draftByPane.delete(paneId);
			return value;
		});
	const uploads = useUploads(odinFetch, paneId);
	useSharedFiles(uploads.add);
	const speech = useSpeech((words) =>
		setText((typed) => appendWords(typed, words)),
	);
	// The Action Button starts and stops the mic, as a tap on it does.
	useActionButton(() => void speech.toggle());
	// Recording counts as text: Send mid-dictation stops it and sends the words.
	const ready =
		(text.trim() || uploads.paths.length || speech.listening) &&
		!uploads.uploading &&
		!speech.transcribing &&
		!reply.isPending;
	useUnsaved(
		!!(text.trim() || uploads.paths.length || speech.listening) ||
			uploads.uploading ||
			speech.transcribing ||
			reply.isPending,
	);
	/** Sends the box: `now` lands it mid-turn, as the board's Send now. */
	const submit = async (now: boolean) => {
		if (!ready) return;
		const words = await speech.finish();
		const full = words ? appendWords(text, words) : text;
		if (!full.trim() && !uploads.paths.length) return;
		const item = remember(
			full.trim(),
			uploads.paths.length,
			uploads.files.flatMap((f) => (f.path && f.preview ? [f.preview] : [])),
		);
		// Off the box at once, as the text: it shows in the Sent bubble now.
		const files = uploads.files;
		const paths = uploads.paths;
		// Your own reply brings the view back to the newest message.
		following.current = true;
		setText("");
		uploads.clear();
		reply.mutate(
			{ paneId, text: full, paths, now },
			{
				onSuccess: (answer) => delivered(item, answer),
				onError: () => {
					forget(item);
					setText(full);
					uploads.restore(files);
				},
			},
		);
	};
	const bottom = useRef<HTMLDivElement>(null);
	const scroller = useRef<HTMLElement>(null);
	// The messages: its last child is the newest one.
	const thread = useRef<HTMLDivElement>(null);
	const [atBottom, setAtBottom] = useState(true);
	// Follow new messages until you scroll away; back at the bottom, or a
	// reply of your own, starts it again.
	const following = useRef(true);
	// The newest message's top is held at the top of the screen.
	const pinned = useRef(false);
	const newest = useRef<Element | null>(null);
	// Where stick last put the view: a scroll to anywhere else is yours.
	const put = useRef(0);
	// A finger on the chat: the 1.5s refresh must not move it.
	const touching = useRef(false);
	// A new message goes to the top of the screen and stays there while it
	// grows, so you read it from its start. Once you have read down to the
	// bottom, what comes under it is followed there until the next message.
	// After every refresh, and when an image finishes loading.
	const stick = () => {
		const el = scroller.current;
		const last = thread.current?.lastElementChild;
		if (!el || touching.current) return;
		if (last && last !== newest.current) {
			newest.current = last;
			if (following.current) pinned.current = true;
		}
		if (pinned.current && last instanceof HTMLElement)
			el.scrollTop = last.offsetTop - 8;
		else if (following.current) el.scrollTop = el.scrollHeight;
		else return;
		put.current = el.scrollTop;
	};
	// Every render: no deps on purpose.
	useEffect(stick);
	const data = session.data;
	// Until this visit's first answer, `data` is the last visit's: its Working
	// row span on a session that had long answered. The board's card is newer.
	const caughtUp = session.isFetchedAfterMount;
	const row = caughtUp
		? undefined
		: utils.board.getData()?.sessions.find((each) => each.paneId === paneId);
	const status = (row?.column ?? data?.status ?? "idle") as PaneStatus;
	// The last poll failed: what's on screen is the last answer, not now.
	const offline = session.isError && !!data;
	const line = statusLine(status, offline);
	// Needs you is often a question asked in prose. The screen box and its keys
	// are for a prompt drawn on the screen - a numbered menu, Enter to confirm -
	// read the way the desktop board reads it.
	// Claude's question or plan, else a menu the terminal draws: answered
	// with buttons, as the board's chat does. An older Odin sends neither.
	const prompt = data && "prompt" in data ? data.prompt : null;
	const menu = data && "menu" in data ? data.menu : null;
	const card = prompt ? (
		prompt.name === "AskUserQuestion" ? (
			<QuestionCard key={prompt.id} input={prompt.input} onKeys={sendKeys} />
		) : (
			<PlanCard key={prompt.id} input={prompt.input} onKeys={sendKeys} />
		)
	) : menu ? (
		<MenuCard
			key={`${menu.title}\n${menu.options.join("\n")}`}
			menu={menu}
			onKeys={sendKeys}
		/>
	) : null;
	// No card: the screen box and its keys, for a prompt we couldn't read.
	const asking =
		!card &&
		status === "permission" &&
		!!data?.screen &&
		odinScreenStatus(data.screen) === "permission";
	// An older Odin on the Mac doesn't send it: no star until it does.
	const held = pendingStars.get(paneId);
	const starred =
		held && Date.now() - held.at < STAR_HOLD_MS
			? held.starred
			: !!(data as { starred?: boolean } | undefined)?.starred;
	const waiting = stillWaiting(sent, data?.messages ?? []);
	const details = data && "details" in data ? (data.details as Details) : null;
	// A started session on the remote host can move to the Mac; once moved it
	// reads Local, and the button stays to say so.
	const move: Move | undefined =
		(details?.remote && !details.queued) || moveHere.isSuccess
			? {
					run: () => moveHere.mutate({ paneId }),
					state: moveHere.isSuccess
						? "moved"
						: moveHere.isPending
							? "moving"
							: // Answered by the remote host: the Mac is away, and only it can.
								answeredByHost(data)
								? "needsMac"
								: "idle",
					error: moveHere.error?.message,
				}
			: undefined;
	// The board's button: Claude's last word is that a limit stopped it.
	const lastSaid = data?.messages?.at(-1);
	const limitHit =
		lastSaid?.role === "assistant" && LIMIT_HIT_RE.test(lastSaid.text);
	// biome-ignore lint/correctness/useExhaustiveDependencies: forget what the transcript shows now
	useEffect(() => {
		sentByPane.set(paneId, waiting);
		if (waiting.length !== sent.length) setSent(waiting);
	}, [data?.messages]);
	return (
		<div className="relative flex h-dvh flex-col">
			<header className="border-b border-border bg-card px-3.5 pt-[calc(env(safe-area-inset-top)+10px)] pb-2">
				<div className="flex items-center justify-between">
					<a
						href="#/"
						className="-ml-1.5 flex items-center px-1 py-1.5 text-[15px] text-primary"
					>
						<LuChevronLeft className="size-5" />
						Board
					</a>
					<div className="flex items-center gap-3.5">
						<button
							type="button"
							aria-pressed={terminalOpen}
							aria-label={
								terminalOpen ? "Back to the chat" : "Open the terminal view"
							}
							onClick={() => setTerminalOpen((shown) => !shown)}
							className={`flex items-center gap-1 py-1.5 text-[15px] ${terminalOpen ? "text-primary" : "text-muted-foreground"}`}
						>
							<LuTerminal className="size-4" />
							Terminal
						</button>
						<button
							type="button"
							aria-label={briefOpen ? "Close the brief" : "Open the brief"}
							onClick={() => setBriefOpen((shown) => !shown)}
							className={`flex items-center gap-1 py-1.5 text-[15px] ${briefOpen ? "text-primary" : "text-muted-foreground"}`}
						>
							<LuFileText className="size-4" />
							Brief
						</button>
						<button
							type="button"
							aria-label={starred ? "Unstar" : "Star"}
							onClick={() => star.mutate({ paneId, starred: !starred })}
							className={`flex size-9 items-center justify-center ${starred ? "text-attention" : "text-muted-foreground"}`}
						>
							<LuStar
								className={`size-[18px] ${starred ? "fill-current" : ""}`}
							/>
						</button>
						<button
							type="button"
							onClick={() => {
								putAway(paneId, session.data?.title, status === "working");
								location.hash = "";
							}}
							className="-mr-1 flex items-center gap-1 px-1 py-1.5 text-[15px] text-muted-foreground"
						>
							<LuCheck className="size-4" />
							Done
						</button>
					</div>
				</div>
				<div className="mt-1 truncate text-[17px] font-semibold">
					{data?.title ?? row?.title ?? "…"}
				</div>
				{/* The status, with the card's chips beside it on the same row. */}
				<div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
					<div
						className="flex shrink-0 items-center gap-1.5 text-[11px] font-semibold uppercase"
						style={{ color: line.color }}
					>
						<Dot status={offline ? "idle" : status} />
						{line.label}
					</div>
					{data && "details" in data && (
						<Chips details={data.details as Details} />
					)}
				</div>
				{data && "details" in data && (
					<LaunchNotes
						details={data.details as Details}
						onStart={() => startQueued.mutate({ paneId })}
						starting={startQueued.isPending}
					/>
				)}
				{move && (
					<div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
						<button
							type="button"
							disabled={moveButton(move.state).disabled}
							onClick={() => {
								if (
									confirm(
										"Move this session to your Mac? Its conversation and code come from the remote host, and it continues on your Mac.",
									)
								)
									move.run();
							}}
							className="flex items-center gap-1.5 rounded-full border border-border px-3 py-1 text-[13px] font-medium text-soft-foreground disabled:opacity-50"
						>
							<LuLaptop className="size-3.5 shrink-0" />
							{moveButton(move.state).label}
						</button>
						{move.error && move.state === "idle" && (
							<span className="select-text text-[12px] text-danger">
								{move.error}
							</span>
						)}
					</div>
				)}
				<PrStrip links={links.data} />
			</header>
			<main
				ref={scroller}
				onLoadCapture={stick}
				className={
					terminalOpen
						? "hidden"
						: "relative flex-1 overflow-y-auto px-2.5 py-2 [overflow-anchor:none]"
				}
				onTouchStart={() => {
					touching.current = true;
				}}
				onTouchEnd={() => {
					touching.current = false;
				}}
				onTouchCancel={() => {
					touching.current = false;
				}}
				onScroll={(event) => {
					const el = event.currentTarget;
					const left = el.scrollHeight - el.scrollTop - el.clientHeight;
					setAtBottom(left < 4);
					// Not where stick put it: you scrolled, so it lets go.
					// Only reaching the bottom again starts the following.
					if (Math.abs(el.scrollTop - put.current) > 1) {
						pinned.current = false;
						following.current = left < 4;
					}
				}}
			>
				<ErrorLine error={session.error ?? startQueued.error} />
				<div ref={thread}>
					<Transcript
						messages={data?.messages ?? []}
						brief={
							brief.data && typeof brief.data === "object" ? brief.data : null
						}
						send={sendText}
						run={(command) => runCommand.mutateAsync({ paneId, command })}
						dismissed={dismissed.data ?? []}
						onDismiss={(item) => dismiss.mutate({ paneId, item })}
						move={move}
					/>
					{waiting.map((item) => (
						<div
							key={item.at}
							className="my-2 ml-10 select-text whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-(--brand)/70 px-3 py-2 text-[15px] leading-snug text-primary-foreground"
						>
							<Thumbnails images={item.previews} />
							{item.text}
							{item.files > (item.previews?.length ?? 0) && (
								<div className="flex items-center gap-1 text-sm">
									<LuPaperclip className="size-3.5" />
									{item.files} file{item.files === 1 ? "" : "s"}
								</div>
							)}
							<div className="mt-1 text-right text-[11px] opacity-70">
								{item.deliveredBy
									? `Delivered on ${item.deliveredBy}`
									: item.typed
										? "Delivered · Odin reads it after its current step"
										: "Sending..."}
							</div>
						</div>
					))}
				</div>
				{!caughtUp && (
					<div className="my-3 flex items-center gap-2 px-1 text-sm text-muted-foreground">
						<LuLoaderCircle className="size-4 shrink-0 animate-spin" />
						{data ? "Getting the latest…" : "Opening the conversation…"}
					</div>
				)}
				{caughtUp && status === "working" && !offline && (
					<WorkingCard
						activity={odinActivity(data?.screen ?? "")}
						turn={data && "turn" in data ? data.turn : null}
						onStop={() => interrupt.mutate({ paneId })}
						stopping={interrupt.isPending}
					/>
				)}
				{limitHit && status !== "working" && (
					<button
						type="button"
						onClick={() => sendText("/rate-limit-options")}
						className="my-2 rounded-lg border border-attention/40 px-3 py-1.5 text-sm font-medium text-attention"
					>
						Show usage limit options
					</button>
				)}
				{card}
				<ErrorLine error={keys.error} />
				{asking && data?.screen && (
					<pre className="mt-2 overflow-x-auto rounded-[10px] border border-attention/35 bg-attention/10 p-2.5 font-mono text-[11px] leading-snug text-attention-ink">
						{data.screen}
					</pre>
				)}
				<div ref={bottom} />
			</main>
			{/* The Terminal view: Claude Code's own screen in place of the chat,
			    scrolled both ways. The key row and the reply box type into it. */}
			{terminalOpen && (
				<div className="flex min-h-0 flex-1 flex-col">
					<ErrorLine error={terminalScreen.error ?? key.error} />
					<pre
						ref={terminalBox}
						className="min-h-0 flex-1 select-text overflow-auto whitespace-pre bg-card px-2.5 py-2 font-mono text-[11px] leading-snug"
					>
						{terminalScreen.data?.screen ||
							(terminalScreen.isLoading
								? "Reading the terminal…"
								: terminalScreen.error
									? ""
									: "The terminal's screen is empty.")}
					</pre>
				</div>
			)}
			{/* The brief beside the chat, as the board's drawer has it: the
			    conversation stays where you were reading. */}
			{briefOpen && (
				<>
					<button
						type="button"
						aria-label="Close the brief"
						onClick={() => setBriefOpen(false)}
						className="fixed inset-0 z-40 bg-black/50"
					/>
					<aside className="fixed inset-y-0 right-0 z-50 flex w-[88%] max-w-md flex-col border-l border-border bg-background shadow-2xl animate-in slide-in-from-right duration-200">
						<div className="flex items-center justify-between border-b border-border px-3.5 pt-[calc(env(safe-area-inset-top)+10px)] pb-2">
							<span className="text-[17px] font-semibold">Brief</span>
							<button
								type="button"
								aria-label="Close the brief"
								onClick={() => setBriefOpen(false)}
								className="-mr-1.5 flex size-9 items-center justify-center text-muted-foreground"
							>
								<LuX className="size-5" />
							</button>
						</div>
						<div className="flex-1 overflow-y-auto px-2.5 pt-2.5 pb-[calc(env(safe-area-inset-bottom)+12px)]">
							<BriefCard
								brief={brief.data}
								loading={brief.isLoading}
								open
								links={links.data}
								linksLoading={links.isLoading}
								onHide={(url, hidden) =>
									setLinkHidden.mutate({ paneId, url, hidden })
								}
							/>
						</div>
					</aside>
				</>
			)}
			{!atBottom && !terminalOpen && (
				<button
					type="button"
					aria-label="Scroll to the latest message"
					onClick={() => bottom.current?.scrollIntoView({ behavior: "smooth" })}
					className="absolute right-4 z-10 flex size-10 items-center justify-center rounded-full border border-border bg-card text-lg shadow-lg"
					style={{ bottom: "calc(env(safe-area-inset-bottom) + 76px)" }}
				>
					<LuArrowDown className="size-5" />
				</button>
			)}
			{(terminalOpen || asking) && (
				<div
					className={`flex overflow-x-auto px-2.5 pt-2 ${terminalOpen ? "gap-1.5" : "gap-2"}`}
				>
					{(terminalOpen ? TERMINAL_KEYS : PROMPT_KEYS).map((k) => (
						<button
							key={k}
							type="button"
							aria-label={KEY_LABEL[k]}
							disabled={key.isPending}
							onClick={() => key.mutate({ paneId, key: k })}
							className={
								terminalOpen
									? "h-9 min-w-9 shrink-0 rounded-full border border-border bg-secondary px-2.5 text-sm font-semibold"
									: k === "1"
										? "h-9 min-w-11 rounded-full bg-(--brand) px-3 text-sm font-semibold text-primary-foreground"
										: "h-9 min-w-11 rounded-full border border-border bg-secondary px-3 text-sm font-semibold"
							}
						>
							{k === "enter" ? (
								<LuCornerDownLeft className="mx-auto size-4" />
							) : k === "up" ? (
								<LuArrowUp className="mx-auto size-4" />
							) : k === "down" ? (
								<LuArrowDown className="mx-auto size-4" />
							) : k === "esc" ? (
								"Esc"
							) : k === "ctrl-c" ? (
								"^C"
							) : (
								k
							)}
						</button>
					))}
				</div>
			)}
			{/* By the box: you tap 🎤 or Send down here, not at the top. */}
			<ErrorLine error={reply.error ?? textError(speech.error)} />
			<SpeechStatus speech={speech} />
			<UploadChips uploads={uploads} />
			{status === "working" && text.trim() && (
				<div className="flex justify-end px-3 pt-1.5">
					<button
						type="button"
						disabled={!ready}
						onClick={() => void submit(true)}
						className="text-[13px] font-medium text-primary disabled:opacity-50"
					>
						Send now, mid-turn
					</button>
				</div>
			)}
			<form
				className="flex items-end gap-2 px-2.5 pt-1.5 pb-[calc(env(safe-area-inset-bottom)+10px)]"
				onSubmit={(event) => {
					event.preventDefault();
					void submit(false);
				}}
			>
				<AttachButton uploads={uploads} />
				<GrowingTextarea
					value={text}
					onChange={(event) => setText(event.target.value)}
					placeholder="Reply to Odin…"
					className="max-h-[40dvh] min-h-10 flex-1 resize-none overflow-y-auto rounded-[20px] border border-input bg-secondary px-4 py-2 text-base outline-none"
				/>
				{/* The mic while there's no text (a file attached or not), Send
				    once there's something to send. */}
				{(!text.trim() || speech.listening) && <MicButton speech={speech} />}
				{(text.trim() || uploads.files.length || !speechAvailable) &&
					!speech.listening && <SendButton disabled={!ready} />}
			</form>
		</div>
	);
}

const PAIR_STEPS = [
	{
		icon: LuMonitor,
		text: "On your Mac, open Odin, then Settings, Remote, Phone.",
	},
	{ icon: LuQrCode, text: "Turn on Phone access. A QR code appears." },
	{
		icon: LuCamera,
		text: "Open the iPhone Camera and point it at the QR code.",
	},
	{
		icon: LuScanQrCode,
		text: "Tap the Open in Odin banner. The app pairs and shows your board.",
	},
];

/** Android camera apps don't reliably open the pair link: the app scans it. */
const ANDROID_PAIR_STEPS = [
	...PAIR_STEPS.slice(0, 2),
	{
		icon: LuScanQrCode,
		text: "Tap Scan QR code below and point the phone at the QR code. The app pairs and shows your board.",
	},
];

async function scanAndPair() {
	try {
		const text = await scanPairCode();
		if (text && !pairWith(text))
			alert(
				"That QR code isn't Odin's. Scan the one in Settings, Remote, Phone.",
			);
	} catch (failure) {
		// The bridge rejects with the plugin's { message }, not an Error.
		alert((failure as { message?: string } | null)?.message ?? String(failure));
	}
}

function Pair() {
	return (
		<div className="flex min-h-dvh flex-col gap-6 p-6 pt-[calc(env(safe-area-inset-top)+24px)]">
			<h1 className="text-2xl font-bold">Pair with Odin</h1>
			<ol className="flex flex-col gap-4">
				{(onAndroid ? ANDROID_PAIR_STEPS : PAIR_STEPS).map(
					({ icon: Icon, text }, index) => (
						<li key={text} className="flex items-start gap-3">
							<span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary text-primary">
								<Icon className="size-[18px]" />
							</span>
							<span className="pt-1.5 text-[15px] leading-snug">
								<span className="font-semibold">{index + 1}.</span> {text}
							</span>
						</li>
					),
				)}
			</ol>
			{onAndroid && (
				<button
					type="button"
					onClick={() => void scanAndPair()}
					className="flex items-center justify-center gap-2 rounded-[10px] bg-primary px-4 py-3 font-semibold text-primary-foreground"
				>
					<LuScanQrCode className="size-5" />
					Scan QR code
				</button>
			)}
			<div className="mt-2 flex flex-col gap-2 border-t border-border pt-6">
				<span className="text-sm text-muted-foreground">
					No Odin on a Mac yet?
				</span>
				<button
					type="button"
					onClick={startDemo}
					className="self-start rounded-[10px] bg-secondary px-4 py-2.5 font-semibold text-primary"
				>
					Try the demo
				</button>
			</div>
		</div>
	);
}

/** The Night Agent's page: read from the Mac, with its switch. */
function NightAgent() {
	// No retry: with the Mac away a second try only holds the page blank longer.
	const night = phone.night.useQuery(undefined, {
		refetchInterval: 15_000,
		retry: false,
	});
	const toggle = phone.setNight.useMutation({
		onSuccess: () => void night.refetch(),
	});
	// A session the night started that's off the board: back on it, and open.
	const resume = phone.resume.useMutation({
		onSuccess: ({ paneId }) => {
			location.hash = `#/s/${paneId}`;
		},
	});
	return (
		<NightPage
			data={night.data}
			loading={night.isLoading}
			error={<ErrorLine error={night.error ?? toggle.error ?? resume.error} />}
			onToggle={(enabled) => toggle.mutate({ enabled })}
			toggling={toggle.isPending}
			onResume={(sessionId, title) => resume.mutate({ sessionId, title })}
		/>
	);
}

/**
 * The lock screen widget's tap: the sessions whose turn ended in the last
 * hour and still wait on you, newest first - what the widget counts.
 */
const PRIORITY_DOT: Record<number, string> = {
	1: "bg-muted-foreground/50",
	2: "bg-primary",
	3: "bg-danger",
};

/** Your tasks no session was started on yet: Up next in its order, then by priority. */
function Tasks() {
	const board = phone.board.useQuery(undefined, {
		refetchInterval: POLL,
		select: heldBoard,
	});
	const start = phone.start.useMutation({
		onSuccess: ({ paneId }) => {
			void board.refetch();
			if (paneId) location.hash = `#/s/${paneId}`;
		},
	});
	const utils = phone.useUtils();
	// The header's refresh: Odin fetches Slack, Jira, GitHub and Notion now,
	// then the list is read again.
	const refresh = phone.refresh.useMutation({
		onSettled: () => board.refetch(),
	});
	const [open, setOpen] = useState<string | null>(null);
	const [adding, setAdding] = useState(false);
	const [starting, setStarting] = useState<PhoneTask | null>(null);
	const away = !!(board.data as { via?: unknown } | undefined)?.via;
	// Done with Undo, as a session card's: the row goes at once, Odin is told
	// once the toast is gone, and the hold outlives this screen and the polls.
	const markDone = (task: PhoneTask) => {
		const key = macTaskId(task.id);
		taskDones.set(key, { at: Date.now() });
		void utils.board.cancel();
		utils.board.setData(undefined, (data) =>
			data
				? { ...data, backlog: data.backlog.filter((row) => row.id !== task.id) }
				: data,
		);
		const timer = setTimeout(() => {
			tellTaskDone(utils, task.id)
				.catch((error: unknown) =>
					toast.error(error instanceof Error ? error.message : String(error)),
				)
				.finally(() => void utils.board.invalidate());
		}, UNDO_MS);
		toast.success(`Done - ${emojify(task.title).slice(0, 60)}`, {
			duration: UNDO_MS,
			action: {
				label: "Undo",
				onClick: () => {
					clearTimeout(timer);
					taskDones.delete(key);
					void utils.board.invalidate();
				},
			},
		});
	};
	const rows = (board.data?.backlog ?? []) as PhoneTask[];
	const now = Date.now();
	return (
		<div className="min-h-dvh pb-24">
			<header className="sticky top-0 z-10 border-b border-border bg-background/95 px-3.5 pt-[calc(env(safe-area-inset-top)+10px)] pb-2 backdrop-blur">
				<a
					href="#/"
					className="-ml-1.5 flex w-fit items-center px-1 py-1.5 text-[15px] text-primary"
				>
					<LuChevronLeft className="size-5" />
					Board
				</a>
				<div className="mt-1 flex items-center justify-between">
					<h1 className="text-2xl font-bold">Tasks</h1>
					<button
						type="button"
						aria-label="Refresh"
						disabled={refresh.isPending}
						onClick={() => refresh.mutate()}
						className="flex size-9 items-center justify-center rounded-full bg-secondary text-primary"
					>
						<LuRefreshCw
							className={`size-[18px] ${refresh.isPending ? "animate-spin" : ""}`}
						/>
					</button>
				</div>
				<div className="text-[13px] text-muted-foreground">
					Not started yet. Tap one to read all of it, ✓ to mark it done.
				</div>
			</header>
			<ErrorLine error={board.error ?? start.error ?? refresh.error} />
			{board.isLoading && (
				<div className="flex justify-center py-10">
					<LuLoaderCircle className="size-8 animate-spin text-primary" />
				</div>
			)}
			{board.data && rows.length === 0 && (
				<div className="mx-3 my-3 rounded-[10px] border border-dashed border-border px-3 py-2 text-sm text-muted-foreground">
					No tasks waiting.
				</div>
			)}
			{taskSections(rows).map((section) => (
				<section key={section.key}>
					<h2 className="px-4 pt-4 pb-1 text-[11px] font-semibold uppercase tracking-wide text-faint-foreground">
						{section.label} · {section.rows.length}
					</h2>
					{section.rows.map((task) => {
						const due = task.due ? dueText(task.due, now) : null;
						const expanded = open === task.id;
						const notes =
							task.notes && (launchRequest(task.notes) ?? task.notes);
						return (
							<div
								key={task.id}
								className="mx-3 my-1.5 rounded-[10px] border border-border bg-card px-3 py-2.5"
							>
								<div className="flex items-center gap-3">
									<button
										type="button"
										aria-expanded={expanded}
										onClick={() => setOpen(expanded ? null : task.id)}
										className="min-w-0 flex-1 text-left"
									>
										<div className="flex items-center gap-2">
											{task.priority !== undefined && (
												<span
													className={`size-2 shrink-0 rounded-full ${PRIORITY_DOT[task.priority] ?? PRIORITY_DOT[2]}`}
												/>
											)}
											<span
												className={`min-w-0 text-[15px] ${expanded ? "" : "truncate"}`}
											>
												{task.title}
											</span>
										</div>
										{(due || task.repo || task.source) && (
											<div className="mt-0.5 flex gap-2 text-xs text-muted-foreground">
												{task.source && <span>{task.source}</span>}
												{due && (
													<span className={due.late ? "text-danger" : ""}>
														{due.text}
													</span>
												)}
												{task.repo && (
													<span className="truncate">{task.repo}</span>
												)}
											</div>
										)}
									</button>
									<button
										type="button"
										aria-label="Done"
										onClick={() => markDone(task)}
										className="flex size-9 shrink-0 items-center justify-center rounded-full bg-secondary text-success"
									>
										<LuCheck className="size-5" />
									</button>
									<button
										type="button"
										disabled={start.isPending}
										onClick={() =>
											// With the Mac away its prompt is already written, and
											// the host is the only place: nothing to ask.
											away ? start.mutate({ id: task.id }) : setStarting(task)
										}
										className="h-9 shrink-0 rounded-full bg-secondary px-4 text-sm font-semibold text-primary"
									>
										Start
									</button>
								</div>
								{/* Two lines of what it's about; a tap opens the rest, without Odin's prompt. */}
								{notes &&
									(expanded ? (
										<div className="mt-2 text-sm whitespace-pre-wrap text-muted-foreground select-text">
											{notes}
										</div>
									) : (
										<button
											type="button"
											onClick={() => setOpen(task.id)}
											className="mt-2 block w-full text-left text-sm whitespace-pre-wrap text-muted-foreground"
										>
											{/* The clamp is on a span: iOS Safari doesn't clamp a button. */}
											<span className="line-clamp-2">{notes}</span>
										</button>
									))}
							</div>
						);
					})}
				</section>
			))}
			<button
				type="button"
				aria-label="New task"
				onClick={() => setAdding(true)}
				className="fixed right-5 flex size-14 items-center justify-center rounded-full bg-(--brand) text-primary-foreground shadow-lg"
				style={{ bottom: "calc(env(safe-area-inset-bottom) + 20px)" }}
			>
				<LuPlus className="size-7" />
			</button>
			{starting && (
				<StartTask task={starting} onClose={() => setStarting(null)} />
			)}
			{adding && (
				<NewTask
					onClose={() => {
						setAdding(false);
						void board.refetch();
					}}
				/>
			)}
		</div>
	);
}

function RecentlyEnded() {
	const board = phone.board.useQuery(undefined, {
		refetchInterval: POLL,
		select: heldBoard,
	});
	const utils = phone.useUtils();
	const star = phone.star.useMutation({
		onSuccess: () => void utils.board.invalidate(),
	});
	const putAway = usePutAway();
	const rows = recentlyEnded(board.data?.sessions ?? []);
	return (
		<div className="min-h-dvh pb-12">
			<header className="sticky top-0 z-10 border-b border-border bg-background/95 px-3.5 pt-[calc(env(safe-area-inset-top)+10px)] pb-2 backdrop-blur">
				<a
					href="#/"
					className="-ml-1.5 flex w-fit items-center px-1 py-1.5 text-[15px] text-primary"
				>
					<LuChevronLeft className="size-5" />
					Board
				</a>
				<h1 className="mt-1 text-2xl font-bold">Recently ended</h1>
				<div className="text-[13px] text-muted-foreground">
					Ended in the last hour, waiting on you
				</div>
			</header>
			<ErrorLine error={board.error ?? star.error} />
			{board.isLoading && (
				<div className="flex justify-center py-10">
					<LuLoaderCircle className="size-8 animate-spin text-primary" />
				</div>
			)}
			{board.data && rows.length === 0 && (
				<div className="mx-3 my-3 rounded-[10px] border border-dashed border-border px-3 py-2 text-sm text-muted-foreground">
					No session ended in the last hour.
				</div>
			)}
			{rows.map((session) => (
				<SessionCard
					key={session.paneId}
					session={session}
					onStar={(starred) => star.mutate({ paneId: session.paneId, starred })}
					onDone={() => putAway(session.paneId, session.title)}
				/>
			))}
		</div>
	);
}

/** Keeps the lock screen widget's count in step with the board, and gives Odin the push token. */
function WidgetSync() {
	const board = phone.board.useQuery();
	useEffect(() => void registerPush(odinFetch), []);
	useEffect(() => {
		if (board.data)
			updateWidget(recentlyEnded(board.data.sessions).map((s) => s.statusAt));
	}, [board.data]);
	const utils = phone.useUtils();
	useEffect(() => {
		if (board.data && !answeredByHost(board.data)) tellMacHostDones(utils);
	}, [board.data, utils]);
	return null;
}

/**
 * The remote host's link, from the Mac (phone router's hostLink): saved as
 * the host pairing when it's new, so pairing with the Mac covers the host
 * too, with no second QR code. The reload puts it to use.
 */
function HostLinkSync() {
	const link = phone.hostLink.useQuery(undefined, {
		retry: false,
		refetchInterval: 5 * 60_000,
	});
	useEffect(() => {
		const next = link.data ? parsePairLink(link.data) : null;
		if (!next?.remoteHost || next.link === hostPairing?.link) return;
		localStorage.setItem(HOST_PAIRING_KEY, next.link);
		location.reload();
	}, [link.data]);
	return null;
}

function App() {
	const { paneId, night, ended, tasks } = useScreenFromHash();
	// Drawn: screens Odin sent this phone worked, so boot.ts keeps them.
	useEffect(markStarted, []);
	if (!pairing && !hostPairing && !devToken && !demo)
		return native ? (
			<Pair />
		) : (
			<div className="p-6 text-sm text-muted-foreground">
				Open this from the QR code in Odin: Settings, Remote, Phone.
			</div>
		);
	return (
		<>
			{paneId ? (
				<Session key={paneId} paneId={paneId} />
			) : night ? (
				<NightAgent />
			) : ended ? (
				<RecentlyEnded />
			) : tasks ? (
				<Tasks />
			) : (
				<Home />
			)}
			<ShareTargets />
			{native && pairing && <WidgetSync />}
			{native && pairing && <ScreensUpdate />}
			{native && pairing && <AppUpdate />}
			{pairing && <HostLinkSync />}
			<Toaster
				position="bottom-center"
				mobileOffset={{ bottom: "calc(env(safe-area-inset-bottom) + 88px)" }}
			/>
		</>
	);
}

/**
 * Newer screens from Odin: the app reloads into them by itself, once nothing
 * unsent is on screen. The app's native side stays; only these screens
 * update without Xcode.
 */
function ScreensUpdate() {
	const utils = phone.useUtils();
	const check = useCallback(
		(input: { have: string; native: number }) =>
			utils.client.screens.query(input),
		[utils],
	);
	useScreensUpdate(check, true, hasDrafts);
	return null;
}

/**
 * The app itself is older than Odin's screens: they wait for a newer build
 * (native-api.ts), which only Xcode or the store installs. Said once per
 * launch, and a tap hides it.
 */
function AppUpdate() {
	const [hidden, setHidden] = useState(false);
	const outdated = phone.appOutdated.useQuery(
		{ native: NATIVE_API },
		{ retry: false, staleTime: Number.POSITIVE_INFINITY },
	);
	if (!outdated.data || hidden) return null;
	return (
		<div className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+12px)] z-50 flex justify-center px-4">
			<button
				type="button"
				onClick={() => setHidden(true)}
				className="pointer-events-auto rounded-[10px] border border-border bg-card px-4 py-2.5 text-left text-[13px] shadow-lg"
			>
				<span className="font-semibold">Update the Odin app.</span> Your Odin on
				the Mac is newer, and its latest screens need the new app. Tap to hide.
			</button>
		</div>
	);
}

/** Screenshots shared to Odin: the sheet that asks which session they're for. */
function ShareTargets() {
	const board = phone.board.useQuery();
	return <SharePicker sessions={board.data?.sessions ?? []} />;
}

// Dev only (apps/mobile/vite.config.ts, remote): run what the dev server
// sends and answer with the result, so the Simulator can be driven headless.
if (import.meta.hot)
	import.meta.hot.on("odin:eval", async ({ id, code }) => {
		let value: unknown;
		try {
			// biome-ignore lint/security/noGlobalEval: dev-only remote control
			value = await globalThis.eval(code);
		} catch (error) {
			value = `Error: ${error}`;
		}
		import.meta.hot?.send("odin:result", {
			id,
			value: JSON.parse(JSON.stringify(value ?? null)),
		});
	});

/** Tune voice under any draft saves to Your voice on the Mac. */
function VoiceSaver({ children }: { children: ReactNode }) {
	const save = phone.voice.useMutation().mutateAsync;
	return <SaveVoice.Provider value={save}>{children}</SaveVoice.Provider>;
}

startEdgeSwipeBack();
startAnimationSync();

ReactDom.createRoot(document.getElementById("root") as HTMLElement, {
	onUncaughtError: showCrash,
}).render(
	<phone.Provider client={client} queryClient={queryClient}>
		<QueryClientProvider client={queryClient}>
			<VoiceSaver>
				<App />
			</VoiceSaver>
		</QueryClientProvider>
	</phone.Provider>,
);
