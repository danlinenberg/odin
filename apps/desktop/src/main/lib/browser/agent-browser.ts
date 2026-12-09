import { BrowserWindow } from "electron";
import { IN_APP_BROWSER_PARTITION } from "shared/constants";

/**
 * A session's own page in Odin's browser: a window that never shows, signed
 * in like the in-app browser, that the session opens, reads, drives with
 * code and screenshots through /browser/*. It keeps a session's web work off
 * my screen and out of my own browser. One page per session; it closes after
 * 15 minutes without a call.
 */

const IDLE_MS = 15 * 60_000;
const LOAD_MS = 30_000;

const pages = new Map<
	string,
	{ win: BrowserWindow; idle: ReturnType<typeof setTimeout> }
>();

/** The address as the page loads it, or null when it is not http(s). */
export function agentUrl(url: unknown): string | null {
	if (typeof url !== "string" || !URL.canParse(url)) return null;
	const parsed = new URL(url);
	return /^https?:$/.test(parsed.protocol) ? parsed.href : null;
}

export function closeAgentPage(session: string): boolean {
	const page = pages.get(session);
	if (!page) return false;
	clearTimeout(page.idle);
	pages.delete(session);
	if (!page.win.isDestroyed()) page.win.destroy();
	return true;
}

/** The session's page, if it has one open; a call keeps it open 15 more minutes. */
export function agentPage(session: string): Electron.WebContents | null {
	const page = pages.get(session);
	if (!page || page.win.isDestroyed()) {
		pages.delete(session);
		return null;
	}
	clearTimeout(page.idle);
	page.idle = setTimeout(() => closeAgentPage(session), IDLE_MS);
	return page.win.webContents;
}

/** Loads the address in the session's page (opened on first use); where it landed. */
export async function openAgentPage(
	session: string,
	url: string,
): Promise<{ url: string; title: string }> {
	if (!agentPage(session)) {
		const win = new BrowserWindow({
			show: false,
			width: 1280,
			height: 900,
			webPreferences: { partition: IN_APP_BROWSER_PARTITION },
		});
		// A hidden page has nowhere to put a popup: load it in place instead.
		win.webContents.setWindowOpenHandler(({ url: popup }) => {
			if (agentUrl(popup)) void win.loadURL(popup).catch(() => {});
			return { action: "deny" };
		});
		win.webContents.setAudioMuted(true);
		pages.set(session, {
			win,
			idle: setTimeout(() => closeAgentPage(session), IDLE_MS),
		});
	}
	const page = agentPage(session) as Electron.WebContents;
	let timer: ReturnType<typeof setTimeout> | undefined;
	try {
		await Promise.race([
			page.loadURL(url),
			new Promise((_, reject) => {
				timer = setTimeout(
					() => reject(new Error("The page took over 30 seconds to load")),
					LOAD_MS,
				);
			}),
		]);
	} catch (error) {
		// A redirect during the load rejects loadURL (ERR_ABORTED) though the
		// page it went to is fine.
		if (!/ERR_ABORTED/.test(String(error))) throw error;
	} finally {
		clearTimeout(timer);
	}
	return { url: page.getURL(), title: page.getTitle() };
}
