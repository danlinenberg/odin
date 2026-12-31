import { toast } from "@odin/ui/sonner";
import { electronTrpcClient } from "renderer/lib/trpc-client";
import {
	isClaudeArtifact,
	type LinkSiteId,
	linkSite,
} from "shared/in-odin-links";
import { create } from "zustand";
import { persist } from "zustand/middleware";

/**
 * The page the in-app browser is showing, or null while it's closed; whether
 * links skip it for your own browser (Settings → Appearance, or "Always" on
 * the browser's "Open in browser" button); the sites whose links skip it
 * (Settings → Appearance); and the panel's width as a share of
 * the window, once you've dragged its edge (null = the default width); and
 * whether Slack shows its own sidebars (off: just the conversation); and the
 * sign-in a session waits for, while the browser is open for it.
 */
interface InAppBrowserState {
	url: string | null;
	external: boolean;
	browserSites: LinkSiteId[];
	widthFraction: number | null;
	slackSidebar: boolean;
	signIn: SignIn | null;
}

interface SignIn {
	url: string;
	/** The page went to another site: the one that signs you in. */
	away: boolean;
	onDone: () => void;
}

/** Bumps on every open, so a slow Slack check can't replace a newer link. */
let opens = 0;

export const useInAppBrowser = create<InAppBrowserState>()(
	persist(
		(): InAppBrowserState => ({
			url: null,
			external: false,
			browserSites: [],
			widthFraction: null,
			slackSidebar: false,
			signIn: null,
		}),
		{
			name: "odin-in-app-browser",
			partialize: ({
				external,
				browserSites,
				widthFraction,
				slackSidebar,
			}) => ({
				external,
				browserSites,
				widthFraction,
				slackSidebar,
			}),
		},
	),
);

/**
 * Opens the page a session needs you signed in to, in Odin's browser whatever
 * the links setting says: that is the one the session's own page shares its
 * sign-ins with. `onDone` runs once you are in; closing the panel calls it off.
 */
export function startSignIn(url: string, onDone: () => void): void {
	opens++;
	useInAppBrowser.setState({
		url: slackWebClientUrl(url),
		signIn: { url, away: false, onDone },
	});
}

/** Opens any web link in Odin's browser, whatever its site and the links setting say. */
export function openInOdin(url: string): void {
	opens++;
	useInAppBrowser.setState({ url: slackWebClientUrl(url), signIn: null });
}

/** You are signed in: the panel closes and the session hears it. */
export function finishSignIn(): void {
	const { signIn } = useInAppBrowser.getState();
	if (!signIn) return;
	useInAppBrowser.setState({ url: null, signIn: null });
	signIn.onDone();
}

/**
 * The panel went to `page` during a sign-in. True when it is back on the site
 * you needed after a trip to the one that signs you in (Google, an SSO). A
 * site with a login page of its own never leaves, so it has the button.
 */
export function backFromSignIn(page: string): boolean {
	const { signIn } = useInAppBrowser.getState();
	if (!signIn || !URL.canParse(page)) return false;
	const away = new URL(page).hostname !== new URL(signIn.url).hostname;
	if (away && !signIn.away)
		useInAppBrowser.setState({ signIn: { ...signIn, away } });
	return !away && signIn.away;
}

/**
 * Slack's `/archives/` link is a "Launching Slack" page that hands off to the
 * desktop app; `/messages/` is the same link in Slack's web client, which is
 * where that page's own "open this link in your browser" goes.
 */
export function slackWebClientUrl(url: string): string {
	return url.replace(
		/^(https:\/\/[\w.-]+\.slack\.com)\/archives\//i,
		"$1/messages/",
	);
}

export interface SlackThread {
	workspace: string;
	channel: string;
	threadTs: string;
	replyTs: string;
}

/**
 * The thread a Slack message link points into: the message itself
 * (`/archives/C123/p1700000000123456`) heads its own thread, and a reply's
 * link names its thread in `thread_ts`. Null for any other link.
 */
export function slackThread(url: string): SlackThread | null {
	const match = url.match(
		/^https:\/\/([\w-]+)\.slack\.com\/(?:archives|messages)\/(\w+)\/p(\d+)(\d{6})(?:[/?#]|$)/i,
	);
	if (!match) return null;
	const [, workspace = "", channel = "", seconds, micros] = match;
	const replyTs = `${seconds}.${micros}`;
	const threadTs = new URL(url).searchParams.get("thread_ts") ?? replyTs;
	return { workspace, channel, threadTs, replyTs };
}

/**
 * The Slack app's own link to the conversation the browser shows, or null when
 * the page is no Slack conversation. The web client keeps an open thread out
 * of its address, so the message comes from `link`, the link you opened, while
 * the page is still on that link's channel.
 */
export function slackAppUrl(page: string, link: string): string | null {
	const match = page.match(
		/^https:\/\/app\.slack\.com\/client\/(\w+)\/([CDG]\w+)(?:[/?#]|$)/,
	);
	if (!match) return null;
	const [, team, channel] = match;
	const thread = slackThread(link);
	const message =
		thread?.channel === channel
			? `&message=${thread.replyTs}&thread_ts=${thread.threadTs}`
			: "";
	return `slack://channel?team=${team}&id=${channel}${message}`;
}

/**
 * What the browser's address bar loads for what you typed: a web address as
 * is, a bare host (`github.com/x`, `localhost:3000`) over https (http for
 * localhost), and anything else as a Google search. Null for blank input.
 */
export function addressToUrl(text: string): string | null {
	const input = text.trim();
	if (!input) return null;
	if (/^https?:\/\//i.test(input)) return input;
	if (!/\s/.test(input)) {
		if (/^(localhost|127\.0\.0\.1)(:\d+)?([/?#]|$)/i.test(input)) {
			return `http://${input}`;
		}
		if (/^[\w-]+(\.[\w-]+)+(:\d+)?([/?#]|$)/.test(input)) {
			return `https://${input}`;
		}
	}
	return `https://www.google.com/search?q=${encodeURIComponent(input)}`;
}

/**
 * Opens a task source's link (a Slack thread, a Jira ticket) inside Odin, in
 * the slide-over browser, so it doesn't throw you out to another app - unless
 * you chose your own browser, for all links or that site's. Any other link, and anything that isn't a web
 * page (mailto:, a file), goes to the system.
 */
export function openUrl(url: string): void {
	if (url.startsWith("file:///")) {
		openFile(url);
		return;
	}
	const open = ++opens;
	const site = linkSite(url);
	const { external, browserSites } = useInAppBrowser.getState();
	if (!external && isClaudeArtifact(url)) {
		useInAppBrowser.setState({ url, signIn: null });
		return;
	}
	if (site && !external && !browserSites.includes(site)) {
		if (site !== "slack") {
			useInAppBrowser.setState({ url, signIn: null });
			return;
		}
		// Not signed in to Slack in here: your own browser is, and it hands
		// the link to the Slack app - better than Slack's login page.
		void electronTrpcClient.external.hasSlackSession
			.query()
			.catch(() => true)
			.then((signedIn) => {
				if (open !== opens) return;
				if (signedIn)
					useInAppBrowser.setState({
						url: slackWebClientUrl(url),
						signIn: null,
					});
				else openExternally(url);
			});
		return;
	}
	openExternally(url);
}

/** Opens a local file like a double-click in Finder, and says so when it can't. */
function openFile(url: string): void {
	electronTrpcClient.external.openFile.mutate(url).catch((error: Error) => {
		toast.error("Couldn't open that file", { description: error.message });
	});
}

/** Opens a link in your own browser, whatever the links setting says. */
export function openExternally(url: string): void {
	electronTrpcClient.external.openUrl.mutate(url).catch((error) => {
		console.error("[openUrl] Failed to open URL:", url, error);
	});
}
