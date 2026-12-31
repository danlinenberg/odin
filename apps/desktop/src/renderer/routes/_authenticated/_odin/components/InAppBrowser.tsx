import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@odin/ui/dropdown-menu";
import { toast } from "@odin/ui/sonner";
import { cn } from "@odin/ui/utils";
import type { WebviewTag } from "electron";
import { useEffect, useRef, useState } from "react";
import {
	LuArrowLeft,
	LuArrowRight,
	LuChevronDown,
	LuChevronUp,
	LuColumns3,
	LuDownload,
	LuExternalLink,
	LuLink,
	LuRefreshCw,
	LuX,
} from "react-icons/lu";
import { SiSlack } from "react-icons/si";
import { useZoomFactor } from "renderer/hooks/useZoomFactor";
import {
	getDispatchChord,
	matchesChord,
	useHotkeyDisplay,
} from "renderer/hotkeys";
import { electronTrpc } from "renderer/lib/electron-trpc";
import {
	addressToUrl,
	backFromSignIn,
	finishSignIn,
	type SlackThread,
	slackAppUrl,
	slackThread,
	slackWebClientUrl,
	useInAppBrowser,
} from "renderer/stores/in-app-browser";
import { IN_APP_BROWSER_PARTITION } from "shared/constants";
import { browserZoomFor } from "shared/text-size";
import { OnePasswordButton } from "./OnePasswordButton";
import { BUTTON } from "./pill";

const close = () => useInAppBrowser.setState({ url: null, signIn: null });

/** How long the site stays put after its sign-in before the panel closes: it may still redirect. */
const SIGN_IN_SETTLE_MS = 2_000;

/** From now on links skip this panel; Undo, or Settings → Appearance, brings it back. */
const alwaysExternal = () => {
	useInAppBrowser.setState({ external: true });
	toast("Links now open in your browser", {
		description: "Switch back in Settings → Appearance.",
		action: {
			label: "Undo",
			onClick: () => useInAppBrowser.setState({ external: false }),
		},
	});
};

const copyLink = (webview: WebviewTag, copyText: (text: string) => void) => {
	copyText(webview.getURL());
	toast("Link copied");
};

/** What a page in the panel logs when Esc goes unhandled there. */
const ESCAPE_SIGNAL = "odin:in-app-browser:escape";
/** What it logs, followed by the key as JSON, for a key pressed with ⌘, Ctrl or ⌥. */
const KEY_SIGNAL = "odin:in-app-browser:key:";

/** The Copy Link shortcut (⌘L unless Settings → Keyboard says otherwise). */
const isCopyLink = (event: KeyboardEvent) => {
	const chord = getDispatchChord("ODIN_COPY_LINK");
	return !!chord && matchesChord(event, chord);
};

/** Search (⌘F unless Settings → Keyboard says otherwise) finds in the page. */
const isFind = (event: KeyboardEvent) => {
	const chord = getDispatchChord("ODIN_BOARD_SEARCH");
	return !!chord && matchesChord(event, chord);
};

/**
 * A page in the panel is its own document, so its keys never reach Odin's
 * window. It reports an Esc it didn't use itself (a Jira modal closing takes
 * it) through its console instead. Slack's web client prevents every Esc,
 * open menu or not, and keeps some dialogs on screen for good (a banner), so
 * an Esc only counts as the page's when one of the menus or dialogs open as
 * it was pressed is gone once its closing animation is done. Checked in the
 * capture phase, before the page's own handlers close whatever was open. A
 * Slack preview that opened without taking focus (focus stays on <body>)
 * never sees the Esc, so it gets the Esc passed on and closes, instead of
 * the panel closing under it. It reports
 * every modifier chord too, and Odin matches it against the Copy Link and
 * Search shortcuts, so a rebind applies to a page that's already open.
 */
const REPORT_KEYS = `addEventListener("keydown", (event) => {
	if (event.metaKey || event.ctrlKey || event.altKey) {
		const { code, metaKey, ctrlKey, altKey, shiftKey } = event;
		console.debug(${JSON.stringify(KEY_SIGNAL)} + JSON.stringify({ code, metaKey, ctrlKey, altKey, shiftKey }));
	}
	if (event.key !== "Escape") return;
	const shown = (el) => el.isConnected && el.getClientRects().length > 0;
	const open = [...document.querySelectorAll("[role=dialog],[role=menu],[role=listbox],[aria-modal=true]")].filter(shown);
	const signal = () => console.debug(${JSON.stringify(ESCAPE_SIGNAL)});
	setTimeout(() => {
		if (!open.length) return signal();
		const modal = open.findLast((el) => el.matches(".ReactModal__Content"));
		if (modal && !modal.contains(event.target)) {
			modal.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true }));
		}
		setTimeout(() => {
			if (!open.some((el) => !shown(el))) signal();
		}, 400);
	});
}, true);`;

/**
 * Runs in Slack's web client: opens a thread the way Slack's own Back button
 * does, in the client that's already running, instead of booting it again
 * (~2s, a dozen API round trips before the thread's own). Slack renders the
 * view a popstate's state names, as long as its id is an entry Slack made, so
 * the current entry is rewritten to name the thread. True once the thread is
 * on screen; false when this isn't that workspace's client, or Slack didn't
 * take it, and the link should load instead.
 */
async function openSlackThread({
	workspace,
	channel,
	threadTs,
	replyTs,
}: SlackThread): Promise<boolean> {
	const current = history.state;
	if (!current?.isIA4 || !current.state?.home) return false;
	const config = JSON.parse(localStorage.getItem("localConfig_v2") ?? "{}");
	if (config.teams?.[current.teamId]?.domain !== workspace) return false;
	const threadId = `${channel}-${threadTs}`;
	const next = structuredClone(current);
	next.activeTab = "home";
	next.state.home.primary = {
		id: channel,
		viewType: "Channel",
		params: {
			teamOrEnterpriseId: current.teamId,
			entityId: channel,
			threadId,
			replyTs,
			parentTab: channel,
			tabId: "channel",
		},
		uiState: { [channel]: {} },
	};
	next.state.home.secondary = {
		id: "thread",
		viewType: "Thread",
		params: { threadId, replyTs, parentTab: channel },
	};
	// The channel's own URL, as Slack writes it, so Copy Link and Open in
	// browser name this channel rather than the one before.
	history.replaceState(next, "", `/client/${current.teamId}/${channel}`);
	dispatchEvent(new PopStateEvent("popstate", { state: next }));
	// A long thread opens scrolled to the reply, its first message unrendered.
	// A slow one is still worth the wait: giving up starts the load over.
	const shown = `[data-msg-ts="${threadTs}"], [data-msg-ts="${replyTs}"]`;
	for (let i = 0; i < 160; i++) {
		await new Promise((resolve) => setTimeout(resolve, 50));
		const pane = document.querySelector('[data-qa="threads_flexpane"]');
		if (pane?.querySelector(shown)) {
			// The cursor goes to the reply box, as Slack's own thread click does.
			pane
				.querySelector<HTMLElement>('.ql-editor[contenteditable="true"]')
				?.focus();
			return true;
		}
	}
	return false;
}

/**
 * Runs in Slack's web client: hides its workspace rail and channel list, so
 * the panel shows just the conversation, or brings them back. Slack's grid
 * can't be resized from outside (its columns kept their room, empty), so the
 * part of the page under the top bar slides left until the conversation
 * starts at the edge, and is widened by as much: the rail and the list sit
 * off-screen, the conversation and thread keep their full width. An open
 * thread's columns are sized from the window, not that wider area, so they
 * stop short of the edge: the right-most pane takes up the rest. The rail's
 * own buttons (+, theme) don't move with it, so they're hidden. Measured
 * again whenever Slack redraws, so a thread opening or a channel switch
 * keeps it lined up.
 */
function slackSidebar(show: boolean) {
	const SHIFT = "odin-slack-shift";
	const STRETCH = "odin-slack-stretch";
	const state = window as unknown as { odinSlackSidebar?: MutationObserver };
	state.odinSlackSidebar?.disconnect();
	document.getElementById(SHIFT)?.remove();
	for (const element of document.querySelectorAll(`.${SHIFT}, .${STRETCH}`)) {
		element.classList.remove(SHIFT, STRETCH);
	}
	if (show) return;
	const style = document.createElement("style");
	style.id = SHIFT;
	document.head.append(style);
	let shift = 0;
	let stretch = 0;
	let stretched: Element | null = null;
	const fit = () => {
		const primary = document.querySelector(".p-view_contents--primary");
		if (!primary) return;
		// The highest box around the conversation that leaves the top bar
		// (history, search) where it is.
		let area = primary as Element;
		while (
			area.parentElement &&
			area.parentElement !== document.body &&
			!area.parentElement.querySelector(".p-ia4_top_nav")
		) {
			area = area.parentElement;
		}
		area.classList.add(SHIFT);
		const parent = area.parentElement;
		if (!parent) return;
		const css = getComputedStyle(parent);
		const box = parent.getBoundingClientRect();
		const left =
			box.left + parseFloat(css.borderLeftWidth) + parseFloat(css.paddingLeft);
		const right =
			box.right -
			parseFloat(css.borderRightWidth) -
			parseFloat(css.paddingRight);
		const nextShift = Math.max(
			0,
			Math.round(shift + primary.getBoundingClientRect().left - left),
		);
		const panes = [
			primary,
			...document.querySelectorAll(".p-view_contents--secondary"),
		].filter((pane) => pane.getClientRects().length > 0);
		// By where it starts: a stretched pane ends at the edge either way.
		const last = panes.reduce((a, b) =>
			b.getBoundingClientRect().left > a.getBoundingClientRect().left ? b : a,
		);
		if (last !== stretched) {
			stretched?.classList.remove(STRETCH);
			last.classList.add(STRETCH);
			stretched = last;
			stretch = 0;
		}
		// The gap is what the shift added, so never more: a pane that won't
		// widen can't grow it every frame.
		const nextStretch = Math.min(
			nextShift,
			Math.max(
				0,
				Math.round(stretch + right - last.getBoundingClientRect().right),
			),
		);
		if (nextShift === shift && nextStretch === stretch && style.textContent) {
			return;
		}
		shift = nextShift;
		stretch = nextStretch;
		const stretchRule = stretch
			? `.${STRETCH} { width: calc(100% + ${stretch}px) !important; max-width: none !important; }`
			: "";
		style.textContent = `.${SHIFT} { position: relative !important; left: -${shift}px !important; width: calc(100% + ${shift}px) !important; max-width: none !important; }
${stretchRule}
.p-control_strip { display: none !important; }`;
		// A new shift moves the panes too, so look again once it's drawn.
		requestAnimationFrame(fit);
	};
	let queued = false;
	const observer = new MutationObserver(() => {
		if (queued) return;
		queued = true;
		requestAnimationFrame(() => {
			queued = false;
			fit();
		});
	});
	observer.observe(document.body, { childList: true, subtree: true });
	state.odinSlackSidebar = observer;
	fit();
}

/** Takes a page that's already open to a new link. */
async function show(webview: WebviewTag, url: string) {
	try {
		const thread = slackThread(url);
		if (
			thread &&
			(await webview.executeJavaScript(
				`(${openSlackThread})(${JSON.stringify(thread)})`,
			))
		) {
			return;
		}
		// Another link took over while Slack had a go at this one.
		if (useInAppBrowser.getState().url !== url) return;
		webview.loadURL(url).catch(() => {});
	} catch {
		// Its first page isn't far enough along to take a script or a load.
		webview.src = url;
	}
}

/**
 * Slack keeps a page of its own, so its client stays booted while a Jira
 * ticket or a PR opens in between.
 */
type Site = "slack" | "web";
const SITES: Site[] = ["slack", "web"];
const siteOf = (url: string): Site =>
	/^https:\/\/([\w-]+\.)*slack\.com\//i.test(url) ? "slack" : "web";

/** Narrow enough to keep a board column in view, wide enough for Jira's sidebar. */
const MIN_WIDTH = 480;

/**
 * Drag the panel's left edge. Its width is kept as a share of the area it
 * opens over, like the session drawer's, so it still fits a smaller window.
 */
const startResize = (
	event: React.PointerEvent<HTMLDivElement>,
	setResizing: (resizing: boolean) => void,
) => {
	event.preventDefault();
	const area = event.currentTarget.parentElement?.parentElement;
	if (!area) return;
	setResizing(true);
	const onMove = (move: PointerEvent) => {
		const { right, width } = area.getBoundingClientRect();
		useInAppBrowser.setState({
			widthFraction: Math.min(Math.max((right - move.clientX) / width, 0), 1),
		});
	};
	const onUp = () => {
		setResizing(false);
		window.removeEventListener("pointermove", onMove);
		window.removeEventListener("pointerup", onUp);
	};
	window.addEventListener("pointermove", onMove);
	window.addEventListener("pointerup", onUp);
};

const ICON_BUTTON =
	"flex size-7 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground";

/**
 * Where Odin's links open: a panel over the page, instead of another app. A
 * <webview>, not an iframe, because Slack, Jira, GitHub and Notion all refuse
 * to be framed. It keeps its own persistent session, so you sign in to each
 * site once and stay signed in, and none of their cookies reach Odin's.
 */
export function InAppBrowser() {
	const url = useInAppBrowser((state) => state.url);
	const widthFraction = useInAppBrowser((state) => state.widthFraction);
	const showSlackSidebar = useInAppBrowser((state) => state.slackSidebar);
	const signIn = useInAppBrowser((state) => state.signIn);
	const signInSettle = useRef<ReturnType<typeof setTimeout> | undefined>(
		undefined,
	);
	// Closed or answered: a landing still settling must not end the next sign-in.
	useEffect(() => {
		if (!signIn) clearTimeout(signInSettle.current);
	}, [signIn]);
	const [resizing, setResizing] = useState(false);
	const openExternal = electronTrpc.external.openUrl.useMutation();
	const openSlackApp = electronTrpc.external.openSlackApp.useMutation({
		onSuccess: close,
		onError: (error) =>
			toast.error("Couldn't open the Slack app", {
				description: error.message,
			}),
	});
	const { mutate: copyText } = electronTrpc.external.copyText.useMutation();
	const copyLinkKeys = useHotkeyDisplay("ODIN_COPY_LINK").text;
	const importCookies = electronTrpc.browser.importCookies.useMutation();
	const { mutate: importOnLaunch } =
		electronTrpc.browser.importCookiesOnLaunch.useMutation();
	const askedToImport = useRef(false);
	// Each site's first link. Its page stays loaded while the panel is
	// closed, so the next link doesn't start the site over.
	const [sites, setSites] = useState<Partial<Record<Site, string>>>({});
	const views = useRef<Partial<Record<Site, WebviewTag>>>({});
	// Webviews already handed the cursor once. The ref below is inline, so React
	// calls it with null and then the same element on every render - keyed on
	// `views` alone, each re-render looked like a new site and took the keyboard
	// back from whatever you were typing in (the chat box, beside the panel).
	const focusedViews = useRef(new WeakSet<Element>());
	const reloadAll = () => {
		for (const webview of Object.values(views.current)) {
			try {
				webview?.reload();
			} catch {
				// Not attached yet; it loads with the new cookies anyway.
			}
		}
	};
	// The menu item, and the offer below. Only this one shows macOS's Keychain
	// prompt, and only the first time per browser.
	const importSignIns = () =>
		importCookies.mutate(undefined, {
			onSuccess: (result) => {
				if (!result) return;
				toast(`Signed in like ${result.browser}`, {
					description: `${result.imported} cookies for your connected sites, from ${result.profile}.${result.skippedGoogle ? " Google isn't copied: sign in to it here once." : ""}`,
				});
				reloadAll();
			},
			onError: (error) => toast(error.message),
		});
	// The first time the panel opens each launch, Odin clears cookies of sites
	// it doesn't keep (keptDomains), and offers the import once ever.
	// biome-ignore lint/correctness/useExhaustiveDependencies: importSignIns and reloadAll only read refs and a stable mutation.
	useEffect(() => {
		if (!url || askedToImport.current) return;
		askedToImport.current = true;
		importOnLaunch(undefined, {
			onSuccess: (result) => {
				if (result === "offer") {
					toast("Open sites signed in?", {
						description:
							"Odin can copy the sign-ins from your browser. macOS asks once for Keychain access - choose Always Allow.",
						duration: 30_000,
						action: { label: "Import", onClick: importSignIns },
					});
				}
			},
		});
	}, [url, importOnLaunch]);
	const [pages, setPages] = useState<
		Partial<Record<Site, { title: string; url: string }>>
	>({});
	// The window's zoom without Settings → Appearance → Text size: that one
	// is for Odin's own text, not the pages in here.
	const windowZoom = useZoomFactor();
	const { data: textSize = 1 } = electronTrpc.window.getTextSize.useQuery();
	const zoomFactor = browserZoomFor(windowZoom, textSize);
	const site = url ? siteOf(url) : null;
	const page = (site && pages[site]) || { title: "", url: "" };
	const slackApp = url && slackAppUrl(page.url || url, url);
	// What you're typing in the address bar; null while it shows the page's URL.
	const [address, setAddress] = useState<string | null>(null);
	// The find bar's text; null while it's hidden.
	const [find, setFind] = useState<string | null>(null);
	const [matches, setMatches] = useState({ active: 0, total: 0 });
	const findInput = useRef<HTMLInputElement>(null);
	const openFind = () => {
		setFind((prev) => prev ?? "");
		// It may not be rendered yet.
		requestAnimationFrame(() => findInput.current?.select());
	};
	const closeFind = (refocus: boolean) => {
		setFind(null);
		setMatches({ active: 0, total: 0 });
		const webview = site ? views.current[site] : undefined;
		try {
			webview?.stopFindInPage("clearSelection");
		} catch {
			// Not attached.
		}
		if (refocus) webview?.focus();
	};
	const findNext = (forward: boolean) => {
		const webview = site ? views.current[site] : undefined;
		if (webview && find) webview.findInPage(find, { forward, findNext: false });
	};

	// biome-ignore lint/correctness/useExhaustiveDependencies: sites re-reads views when a site's page mounts
	useEffect(() => {
		const detach = Object.entries(views.current).map(([key, webview]) => {
			const site = key as Site;
			// A <webview> keeps its own zoom: it starts at 100% whatever Odin's
			// zoom is, and Chromium resets it per site. So it takes Odin's on
			// every navigation, and again whenever Odin's changes.
			const applyZoom = () => webview.setZoomFactor(zoomFactor);
			try {
				applyZoom();
			} catch {
				// Not attached yet; its first did-navigate applies it.
			}
			const setPage = (patch: { title?: string; url?: string }) =>
				setPages((prev) => ({
					...prev,
					[site]: { title: "", url: "", ...prev[site], ...patch },
				}));
			const onNavigate = (event: Event) => {
				const { url } = event as { url?: string };
				if (url) setPage({ url });
			};
			const onSignInStep = (event: Event) => {
				const { signIn } = useInAppBrowser.getState();
				if (!signIn || site !== siteOf(signIn.url)) return;
				clearTimeout(signInSettle.current);
				if (backFromSignIn((event as { url?: string }).url ?? ""))
					signInSettle.current = setTimeout(finishSignIn, SIGN_IN_SETTLE_MS);
			};
			const onTitle = (event: Event) =>
				setPage({ title: (event as { title?: string }).title ?? "" });
			const onReady = () => {
				webview.executeJavaScript(REPORT_KEYS).catch(() => {});
				if (site === "slack") {
					webview
						.executeJavaScript(`(${slackSidebar})(${showSlackSidebar})`)
						.catch(() => {});
				}
			};
			const onConsole = (event: Event) => {
				const message = (event as { message?: string }).message;
				if (message === ESCAPE_SIGNAL) close();
				if (
					message?.startsWith(KEY_SIGNAL) &&
					isCopyLink(
						new KeyboardEvent(
							"keydown",
							JSON.parse(message.slice(KEY_SIGNAL.length)),
						),
					)
				) {
					copyLink(webview, copyText);
				}
				if (
					message?.startsWith(KEY_SIGNAL) &&
					isFind(
						new KeyboardEvent(
							"keydown",
							JSON.parse(message.slice(KEY_SIGNAL.length)),
						),
					)
				) {
					openFind();
				}
			};
			const onFound = (event: Event) => {
				const { result } = event as unknown as {
					result: { activeMatchOrdinal: number; matches: number };
				};
				setMatches({
					active: result.activeMatchOrdinal,
					total: result.matches,
				});
			};
			// A Slack link followed inside the panel (from a Jira ticket, a Notion
			// page, a sign-in redirect) goes to Slack's web client before Slack's
			// desktop hand-off page can load, as openUrl does for Odin's own links.
			const toSlackWebClient = (event: {
				url: string;
				isMainFrame: boolean;
				isInPlace: boolean;
			}) => {
				const web = slackWebClientUrl(event.url);
				if (event.isMainFrame && !event.isInPlace && web !== event.url) {
					webview.loadURL(web).catch(() => {});
				}
			};
			webview.addEventListener("did-navigate", applyZoom);
			webview.addEventListener("did-navigate", onNavigate);
			webview.addEventListener("did-navigate", onSignInStep);
			webview.addEventListener("did-navigate-in-page", onNavigate);
			webview.addEventListener("page-title-updated", onTitle);
			webview.addEventListener("dom-ready", onReady);
			webview.addEventListener("console-message", onConsole);
			webview.addEventListener("found-in-page", onFound);
			webview.addEventListener("did-start-navigation", toSlackWebClient);
			webview.addEventListener("did-redirect-navigation", toSlackWebClient);
			return () => {
				webview.removeEventListener("did-navigate", applyZoom);
				webview.removeEventListener("did-navigate", onNavigate);
				webview.removeEventListener("did-navigate", onSignInStep);
				webview.removeEventListener("did-navigate-in-page", onNavigate);
				webview.removeEventListener("page-title-updated", onTitle);
				webview.removeEventListener("dom-ready", onReady);
				webview.removeEventListener("console-message", onConsole);
				webview.removeEventListener("found-in-page", onFound);
				webview.removeEventListener("did-start-navigation", toSlackWebClient);
				webview.removeEventListener(
					"did-redirect-navigation",
					toSlackWebClient,
				);
			};
		});
		return () => {
			for (const listener of detach) listener();
		};
	}, [sites, zoomFactor, copyText, showSlackSidebar]);

	// The Slack page that's already loaded takes the toggle at once.
	useEffect(() => {
		views.current.slack
			?.executeJavaScript(`(${slackSidebar})(${showSlackSidebar})`)
			.catch(() => {});
	}, [showSlackSidebar]);

	// A new link, or the panel closing, ends the find.
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs on url only
	useEffect(() => () => closeFind(false), [url]);

	// Left on under a closed panel, a page's full screen keeps every click from
	// the rest of Odin. The page leaves it, not Odin's document: on macOS that
	// one can only leave once the window has (see "leave-full-screen" in main.ts).
	useEffect(() => {
		if (url) return;
		(document.fullscreenElement as WebviewTag | null)
			?.executeJavaScript("document.exitFullscreen()")
			.catch(() => {});
	}, [url]);

	useEffect(() => {
		if (!url) return;
		const site = siteOf(url);
		const webview = views.current[site];
		if (webview) {
			setPages((prev) => ({ ...prev, [site]: { title: "", url } }));
			void show(webview, url);
		} else {
			// Its <webview>'s src loads it.
			setSites((prev) => ({ ...prev, [site]: url }));
		}
	}, [url]);

	// biome-ignore lint/correctness/useExhaustiveDependencies: openFind only sets state and a ref
	useEffect(() => {
		if (!url) return;
		const site = siteOf(url);
		// Whatever had focus when the link opened - the session's terminal -
		// gets it back on close, instead of it falling to <body>.
		const opener = document.activeElement;
		// Typing goes to the link, not the terminal under the panel. A site's
		// first link has no page yet; its <webview> takes focus as it mounts.
		views.current[site]?.focus();
		// Captured and stopped at the window: Esc closes the panel and nothing
		// under it - not the session drawer, not the terminal.
		const onKey = (event: KeyboardEvent) => {
			// The toolbar, or whatever kept focus under the panel.
			if (isCopyLink(event)) {
				event.preventDefault();
				event.stopImmediatePropagation();
				const webview = views.current[site];
				if (webview) copyLink(webview, copyText);
				return;
			}
			if (isFind(event)) {
				event.preventDefault();
				event.stopImmediatePropagation();
				openFind();
				return;
			}
			if (event.key !== "Escape") return;
			// The "Open in browser" menu, the find bar and the address bar
			// close themselves first.
			if (
				(event.target as HTMLElement | null)?.closest(
					"[role=menu],[data-find],[data-address]",
				)
			)
				return;
			event.preventDefault();
			event.stopImmediatePropagation();
			close();
		};
		window.addEventListener("keydown", onKey, { capture: true });
		return () => {
			window.removeEventListener("keydown", onKey, { capture: true });
			if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
		};
	}, [url, copyText]);

	if (!url && !sites.slack && !sites.web) return null;
	const view = () => (site ? views.current[site] : undefined);
	const leaveAddress = () => {
		setAddress(null);
		view()?.focus();
	};
	// Through the store, like any other link, so a Slack link goes to Slack's
	// own page; the same link again reloads it in place.
	const go = () => {
		const target = addressToUrl(address ?? page.url);
		leaveAddress();
		if (!target) return;
		if (target === url)
			view()
				?.loadURL(target)
				.catch(() => {});
		else useInAppBrowser.setState({ url: target });
	};

	return (
		<>
			{url && (
				<button
					type="button"
					aria-label="Close browser"
					className="absolute inset-0 z-[60] cursor-default bg-black/35"
					onClick={close}
				/>
			)}
			<div
				className={cn(
					"absolute inset-y-0 right-0 z-[60] flex max-w-full flex-col border-l border-border bg-background shadow-2xl",
					widthFraction === null && "w-[min(1200px,92%)]",
					// Closed, it stays loaded, out of sight.
					!url && "invisible",
				)}
				style={
					widthFraction === null
						? undefined
						: { width: `max(${MIN_WIDTH}px, ${widthFraction * 100}%)` }
				}
			>
				<div
					onPointerDown={(event) => startResize(event, setResizing)}
					className="absolute left-0 top-0 z-10 h-full w-1.5 cursor-col-resize hover:bg-primary/40"
				/>
				<div className="flex h-10 shrink-0 items-center gap-1 border-b border-border px-2">
					<button
						type="button"
						title="Back"
						className={ICON_BUTTON}
						onClick={() => view()?.goBack()}
					>
						<LuArrowLeft className="size-4" />
					</button>
					<button
						type="button"
						title="Forward"
						className={ICON_BUTTON}
						onClick={() => view()?.goForward()}
					>
						<LuArrowRight className="size-4" />
					</button>
					<button
						type="button"
						title="Reload"
						className={ICON_BUTTON}
						onClick={() => view()?.reload()}
					>
						<LuRefreshCw className="size-4" />
					</button>
					<OnePasswordButton className={ICON_BUTTON} webview={view} />
					{site === "slack" && (
						<button
							type="button"
							title={
								showSlackSidebar
									? "Hide Slack's sidebar"
									: "Show Slack's sidebar"
							}
							aria-pressed={showSlackSidebar}
							className={cn(ICON_BUTTON, showSlackSidebar && "text-foreground")}
							onClick={() =>
								useInAppBrowser.setState({ slackSidebar: !showSlackSidebar })
							}
						>
							<LuColumns3 className="size-4" />
						</button>
					)}
					<input
						data-address
						aria-label="Address"
						title={page.title}
						value={address ?? (url ? page.url || url : "")}
						spellCheck={false}
						className="min-w-0 flex-1 truncate rounded-md bg-transparent px-2 py-1 text-[13px] text-muted-foreground outline-none hover:bg-accent/50 focus:bg-accent focus:text-foreground"
						onFocus={(event) => event.currentTarget.select()}
						onChange={(event) => setAddress(event.target.value)}
						onBlur={() => setAddress(null)}
						onKeyDown={(event) => {
							if (event.key === "Enter") go();
							if (event.key === "Escape") leaveAddress();
						}}
					/>
					{find !== null && (
						<div
							data-find
							className="flex items-center gap-0.5 rounded-md border border-border px-1.5"
						>
							<input
								ref={findInput}
								value={find}
								placeholder="Find in page"
								className="w-40 bg-transparent py-1 text-xs outline-none"
								onChange={(event) => {
									const text = event.target.value;
									setFind(text);
									const webview = view();
									if (!webview) return;
									if (text) webview.findInPage(text, { findNext: true });
									else {
										webview.stopFindInPage("clearSelection");
										setMatches({ active: 0, total: 0 });
									}
								}}
								onKeyDown={(event) => {
									if (event.key === "Enter") findNext(!event.shiftKey);
									if (event.key === "Escape") closeFind(true);
								}}
							/>
							<span className="min-w-10 text-right text-xs tabular-nums text-muted-foreground">
								{find && `${matches.active}/${matches.total}`}
							</span>
							<button
								type="button"
								title="Previous (⇧↩)"
								className={ICON_BUTTON}
								onClick={() => findNext(false)}
							>
								<LuChevronUp className="size-3.5" />
							</button>
							<button
								type="button"
								title="Next (↩)"
								className={ICON_BUTTON}
								onClick={() => findNext(true)}
							>
								<LuChevronDown className="size-3.5" />
							</button>
							<button
								type="button"
								title="Close find (Esc)"
								className={ICON_BUTTON}
								onClick={() => closeFind(true)}
							>
								<LuX className="size-3.5" />
							</button>
						</div>
					)}
					<button
						type="button"
						title={
							copyLinkKeys === "Unassigned"
								? "Copy link"
								: `Copy link (${copyLinkKeys})`
						}
						className={ICON_BUTTON}
						onClick={() => {
							const webview = view();
							if (webview) copyLink(webview, copyText);
						}}
					>
						<LuLink className="size-4" />
					</button>
					{slackApp && (
						<button
							type="button"
							title="Open this conversation in the Slack app"
							onClick={() => openSlackApp.mutate(slackApp)}
							className={cn(
								"flex items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium",
								BUTTON.secondary,
							)}
						>
							<SiSlack className="size-3.5" />
							Open in Slack
						</button>
					)}
					<div className="flex">
						<button
							type="button"
							title="Open in your browser"
							onClick={() => {
								if (url) openExternal.mutate(page.url || url);
								close();
							}}
							className={cn(
								"flex items-center gap-1.5 rounded-l-md px-2.5 py-1 text-xs font-medium",
								BUTTON.secondary,
							)}
						>
							<LuExternalLink className="size-3.5" />
							Open in browser
						</button>
						<DropdownMenu>
							<DropdownMenuTrigger asChild>
								<button
									type="button"
									aria-label="More ways to open"
									className={cn(
										"-ml-px flex items-center rounded-r-md px-1.5",
										BUTTON.secondary,
									)}
								>
									<LuChevronDown className="size-3.5" />
								</button>
							</DropdownMenuTrigger>
							{/* Above the panel's z-[60]. */}
							<DropdownMenuContent align="end" className="z-[70]">
								<DropdownMenuItem
									onSelect={() => {
										if (url) openExternal.mutate(page.url || url);
										close();
										alwaysExternal();
									}}
								>
									<LuExternalLink className="size-3.5" />
									Always open links in your browser
								</DropdownMenuItem>
								{/* Chrome and Edge on Windows lock their cookies to themselves
								    (app-bound encryption): the import works on macOS only. */}
								{navigator.platform.toLowerCase().includes("mac") && (
									<DropdownMenuItem onSelect={importSignIns}>
										<LuDownload className="size-3.5" />
										Import sign-ins from your browser
									</DropdownMenuItem>
								)}
							</DropdownMenuContent>
						</DropdownMenu>
					</div>
					<button
						type="button"
						title="Close (Esc)"
						className={ICON_BUTTON}
						onClick={close}
					>
						<LuX className="size-4" />
					</button>
				</div>
				{signIn && (
					<div className="flex shrink-0 items-center gap-3 border-b border-attention/35 bg-attention/[0.07] px-3 py-1.5 text-[13px]">
						<span className="min-w-0 flex-1">
							A session needs you signed in to{" "}
							<b className="font-semibold">{new URL(signIn.url).hostname}</b>.
							It goes on by itself once you are.
						</span>
						<button
							type="button"
							title="Tell the session to go on"
							onClick={finishSignIn}
							className={cn(
								"shrink-0 rounded-md px-2.5 py-1 text-xs font-medium",
								BUTTON.secondary,
							)}
						>
							I'm signed in
						</button>
					</div>
				)}
				<div className="relative min-h-0 flex-1">
					{SITES.map(
						(key) =>
							sites[key] && (
								<webview
									key={key}
									ref={(element) => {
										if (!element) {
											delete views.current[key];
										} else {
											views.current[key] = element as WebviewTag;
											// A site's first link takes the cursor too - once.
											if (!focusedViews.current.has(element)) {
												focusedViews.current.add(element);
												element.focus();
											}
										}
									}}
									src={sites[key]}
									partition={IN_APP_BROWSER_PARTITION}
									// No passkeys: Electron can't show the Touch ID prompt, so a
									// site asking for one (Google does) waits forever. Without
									// WebAuthn it offers your phone or password instead.
									disableblinkfeatures="WebAuth"
									// Opaque guest: a page with no background of its own (Slack's
									// app settings) otherwise shows Odin's dark panel behind its
									// dark text. Chromium paints the canvas from the page's color-scheme.
									webpreferences="transparent=false"
									// Only read as present or absent; React drops a boolean
									// `true` on an attribute it doesn't know, so it has to be a
									// string.
									allowpopups={"true" as unknown as boolean}
									// A page under the pointer swallows its moves, which ends a
									// drag of the edge the moment it crosses into the page.
									className={cn(
										"absolute inset-0",
										key !== site && "invisible",
										resizing && "pointer-events-none",
									)}
								/>
							),
					)}
				</div>
			</div>
		</>
	);
}
