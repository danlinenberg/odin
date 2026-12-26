import { spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync } from "node:fs";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { app, dialog, Notification, powerMonitor, webContents } from "electron";
import log from "electron-log/main";
import { readOdinConfig, updateOdinConfig } from "lib/trpc/routers/odin-config";
import { setSkipQuitConfirmation } from "main/index";
import { gt, valid } from "semver";
import {
	AUTO_UPDATE_STATUS,
	type AutoUpdateProgress,
	type AutoUpdateStatus,
	type AutoUpdateStatusEvent,
} from "shared/auto-update";
import { PLATFORM } from "shared/constants";
import { appState } from "./app-state";
import { downloadFile } from "./download-file";
import { isFullyIdle } from "./idle-update";
import { phoneUsedAt } from "./phone/server";
import { newestTagFromFeed, tagFromLocation } from "./release-tags";
import { swapScript } from "./update-swap-script";
import { getWorkspaceRuntimeRegistry } from "./workspace-runtime";

/**
 * In-app updates, so a release can be installed without going back to a
 * terminal for `brew upgrade --cask odin`.
 *
 * NOT electron-updater/Squirrel.Mac, which is what used to sit here (disabled
 * behind an early `return`), for two reasons that both have to be fixed before
 * it could work at all:
 *
 *  - Squirrel validates the downloaded bundle against the *running* app's
 *    designated requirement, which for a self-signed leaf pins the exact
 *    certificate. apps/desktop/scripts/create-signing-identity.sh finds an
 *    empty keychain on every hosted runner, so each Release run mints a fresh
 *    "Odin Local Signing" cert - every update would be rejected as signed by a
 *    stranger. Stable signing means putting a p12 in a GitHub secret.
 *  - A Squirrel feed needs latest-mac.yml plus the mac .zip; release.yml
 *    publishes only Odin-arm64.dmg.
 *
 * So this does what the Homebrew cask does, from inside the app: read the
 * latest release tag, download the DMG, mount it, and swap the bundle once the
 * UI has quit. No signature pinning, nothing to add to the release.
 *
 * Windows does the same with the NSIS installer: download it, quit, and run it
 * silently with the flags electron-updater uses, which reopen Odin after.
 */

const REPO_SLUG = "danlinenberg/odin";
// github.com, not api.github.com: see release-tags.ts for the 403s that cost.
const RELEASES_URL = `https://github.com/${REPO_SLUG}/releases`;
// release.yml keeps these asset names stable (the cask resolves the DMG's).
const ASSET_NAME = PLATFORM.IS_WINDOWS
	? "Odin-Setup-x64.exe"
	: "Odin-arm64.dmg";

const UPDATE_CHECK_INTERVAL_MS = 1000 * 60 * 60; // 1 hour
const IDLE_CHECK_INTERVAL_MS = 1000 * 60 * 5;

/** The installed bundle - usually /Applications/Odin.app, wherever it lives. */
function appBundlePath(): string {
	// .../Odin.app/Contents/MacOS/Odin -> .../Odin.app
	return dirname(dirname(dirname(app.getPath("exe"))));
}

/** Updates only make sense for a packaged build; `bun dev` has git. */
function canUpdate(): boolean {
	return app.isPackaged && (PLATFORM.IS_MAC || PLATFORM.IS_WINDOWS);
}

export type { AutoUpdateStatusEvent } from "shared/auto-update";

export const autoUpdateEmitter = new EventEmitter();

// Transient/expected failures - no error state, no dialog, just retry later.
const SILENT_ERROR_PATTERNS = [
	"ENOTFOUND",
	"ETIMEDOUT",
	"ECONNREFUSED",
	"ECONNRESET",
	"EAI_AGAIN",
	"fetch failed",
];

function isNetworkError(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return SILENT_ERROR_PATTERNS.some((pattern) => message.includes(pattern));
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

let currentStatus: AutoUpdateStatus = AUTO_UPDATE_STATUS.IDLE;
let currentVersion: string | undefined;
let currentError: string | undefined;
let currentProgress: AutoUpdateProgress | undefined;
let isDismissed = false;
let isInstalling = false;
let isChecking = false;
/** The newest release's download for this platform, once a check found it. */
let availableUrl: string | undefined;
/**
 * A download waiting for the restart that installs it. path is the mounted
 * DMG on macOS and the installer .exe on Windows.
 */
let staged: { version: string; workDir: string; path: string } | undefined;

function emitStatus(
	status: AutoUpdateStatus,
	version?: string,
	error?: string,
	progress?: AutoUpdateProgress,
): void {
	currentStatus = status;
	currentVersion = version;
	currentError = error;
	currentProgress = progress;

	if (isDismissed && isOffer(status)) {
		return;
	}

	const event: AutoUpdateStatusEvent = { status, version, error, progress };
	autoUpdateEmitter.emit("status-changed", event);
}

/** The states that ask the user to update - the ones "Later" hides. */
function isOffer(status: AutoUpdateStatus): boolean {
	return (
		status === AUTO_UPDATE_STATUS.AVAILABLE ||
		status === AUTO_UPDATE_STATUS.READY
	);
}

export function getUpdateStatus(): AutoUpdateStatusEvent {
	if (isDismissed && isOffer(currentStatus)) {
		return { status: AUTO_UPDATE_STATUS.IDLE };
	}
	return {
		status: currentStatus,
		version: currentVersion,
		error: currentError,
		progress: currentProgress,
	};
}

export function isUpdateReadyToInstall(): boolean {
	return isInstalling || currentStatus === AUTO_UPDATE_STATUS.READY;
}

export function dismissUpdate(): void {
	isDismissed = true;
	autoUpdateEmitter.emit("status-changed", { status: AUTO_UPDATE_STATUS.IDLE });
}

/**
 * The latest release (the banner's) or, when `newest`, the newest one - silent
 * releases included - and this platform's download, or null when
 * the tag isn't a version or the asset isn't uploaded yet (release.yml adds
 * the Windows installer some minutes after it publishes the release).
 */
async function fetchLatestRelease(newest = false): Promise<{
	version: string;
	url: string;
} | null> {
	const headers = { "User-Agent": `Odin/${app.getVersion()}` };
	const get = async (url: string, init?: RequestInit) => {
		const response = await fetch(url, { ...init, headers });
		// redirect: "manual" hands back the 302 itself.
		if (!response.ok && response.status !== 302)
			throw new Error(`GitHub returned ${response.status} for ${url}`);
		return response;
	};
	// The newest release, latest or not: a silent release (scripts/release.sh
	// --silent) is not latest, so only someone who asks gets it.
	const tag = newest
		? newestTagFromFeed(await (await get(`${RELEASES_URL}.atom`)).text())
		: tagFromLocation(
				(
					await get(`${RELEASES_URL}/latest`, {
						method: "HEAD",
						redirect: "manual",
					})
				).headers.get("location"),
			);
	const version = tag?.replace(/^v/, "");
	if (!tag || !version || !valid(version)) return null;
	const url = `${RELEASES_URL}/download/${tag}/${ASSET_NAME}`;
	const asset = await fetch(url, {
		method: "HEAD",
		redirect: "manual",
		headers,
	});
	return asset.status === 302 || asset.ok ? { version, url } : null;
}

const PROGRESS_EMIT_INTERVAL_MS = 500;

/**
 * Download the release asset. On macOS mount the DMG and return the mounted
 * Odin.app's dir; on Windows return the installer's path.
 */
async function downloadRelease(
	version: string,
	url: string,
): Promise<{ path: string; workDir: string }> {
	const workDir = await mkdtemp(join(tmpdir(), "odin-update-"));
	const filePath = join(workDir, ASSET_NAME);
	const mountPoint = join(workDir, "mnt");

	let transferredBytes = 0;
	let lastProgressEmitAt = 0;
	await downloadFile(url, filePath, {
		headers: { "User-Agent": `Odin/${app.getVersion()}` },
		onProgress: (transferred, totalBytes) => {
			transferredBytes = transferred;
			const now = Date.now();
			if (now - lastProgressEmitAt < PROGRESS_EMIT_INTERVAL_MS) return;
			lastProgressEmitAt = now;
			emitStatus(AUTO_UPDATE_STATUS.DOWNLOADING, version, undefined, {
				percent: totalBytes ? (transferred / totalBytes) * 100 : 0,
				transferredBytes: transferred,
				totalBytes,
			});
		},
	});
	log.info(
		`[auto-updater] Downloaded ${transferredBytes} bytes to ${filePath}`,
	);
	if (PLATFORM.IS_WINDOWS) return { path: filePath, workDir };

	await new Promise<void>((resolve, reject) => {
		const child = spawn(
			"/usr/bin/hdiutil",
			["attach", filePath, "-nobrowse", "-readonly", "-mountpoint", mountPoint],
			{ stdio: "ignore" },
		);
		child.on("error", reject);
		child.on("exit", (code) =>
			code === 0
				? resolve()
				: reject(new Error(`hdiutil attach exited ${code}`)),
		);
	});

	if (!existsSync(join(mountPoint, "Odin.app"))) {
		throw new Error("The downloaded disk image has no Odin.app in it");
	}
	return { path: mountPoint, workDir };
}

/**
 * Download (unless already staged), then quit and swap. A click calls this, or
 * `whenIdle` the idle check: then it installs only if Odin is still idle after
 * the download, and reopens behind the other apps.
 */
export async function installUpdate({ whenIdle = false } = {}): Promise<void> {
	if (isInstalling || isChecking) {
		log.info("[auto-updater] Install already in progress");
		return;
	}
	if (!staged) {
		if (
			currentStatus !== AUTO_UPDATE_STATUS.AVAILABLE ||
			!currentVersion ||
			!availableUrl
		) {
			log.warn(
				`[auto-updater] Install ignored: nothing available (${currentStatus})`,
			);
			return;
		}
		const version = currentVersion;
		const url = availableUrl;
		isChecking = true;
		try {
			emitStatus(AUTO_UPDATE_STATUS.DOWNLOADING, version);
			staged = { version, ...(await downloadRelease(version, url)) };
			emitStatus(AUTO_UPDATE_STATUS.READY, version);
		} catch (error) {
			log.error("[auto-updater] Download failed:", error);
			// Back to the offer, so the banner's button can try again.
			emitStatus(AUTO_UPDATE_STATUS.AVAILABLE, version, errorMessage(error));
			return;
		} finally {
			isChecking = false;
		}
	}
	if (whenIdle) {
		if (!(await odinIsIdle())) {
			// Back to the offer: its button installs what is already downloaded.
			emitStatus(AUTO_UPDATE_STATUS.AVAILABLE, staged.version);
			return;
		}
		// A click landed while the sessions were being listed.
		if (isInstalling) return;
		// Written before the try: a swap that fails reopens the old version,
		// which would restart into the same failure every hour.
		updateOdinConfig({ idleUpdateTried: staged.version });
		// Stays in Notification Center: the reason, for when you're back.
		new Notification({
			title: `Odin is updating to ${staged.version}`,
			body: "You were away and nothing was running. Open sessions stay live.",
		}).show();
	}
	isInstalling = true;
	log.info(
		`[auto-updater] Installing ${staged.version} and relaunching${whenIdle ? " (idle)" : ""}`,
	);
	// The NSIS installer waits for Odin to exit (and closes it if it lingers).
	// These are electron-updater's flags: --updated keeps the user's shortcuts,
	// /S runs it silently, --force-run reopens Odin when it's done.
	const child = PLATFORM.IS_WINDOWS
		? spawn(staged.path, ["--updated", "/S", "--force-run"], {
				detached: true,
				stdio: "ignore",
			})
		: spawn(
				"/bin/bash",
				[
					"-c",
					swapScript({
						appBundle: appBundlePath(),
						workDir: staged.workDir,
						mountPoint: staged.path,
						background: whenIdle,
					}),
				],
				{ detached: true, stdio: "ignore" },
			);
	child.unref();
	setSkipQuitConfirmation();
	app.quit();
}

async function runCheck({ userAsked }: { userAsked: boolean }): Promise<void> {
	if (!canUpdate()) {
		if (userAsked) {
			await dialog.showMessageBox({
				type: "info",
				title: "Updates",
				message: app.isPackaged
					? "In-app updates are only available on macOS and Windows."
					: "This is a development build - update it with scripts/odin-update.sh.",
			});
		}
		return;
	}
	if (isChecking || isInstalling) return;

	// Already downloaded and mounted: offer the restart again instead of
	// pulling another 280 MB. AVAILABLE, as READY says it is restarting.
	if (staged) {
		isDismissed = false;
		emitStatus(AUTO_UPDATE_STATUS.AVAILABLE, staged.version);
		if (userAsked) await offerUpdate(staged.version);
		return;
	}

	isChecking = true;
	isDismissed = false;
	emitStatus(AUTO_UPDATE_STATUS.CHECKING);
	try {
		// Check for Updates also finds a silent release; the hourly check, the banner's, doesn't.
		const release = await fetchLatestRelease(userAsked);
		const latest = release?.version;
		if (!release || !latest || !gt(latest, app.getVersion())) {
			emitStatus(AUTO_UPDATE_STATUS.IDLE);
			log.info(
				`[auto-updater] Up to date (current=${app.getVersion()}, latest=${latest ?? "unknown"})`,
			);
			if (userAsked) {
				await dialog.showMessageBox({
					type: "info",
					title: "No Updates",
					message: "You're up to date!",
					detail: `Version ${app.getVersion()} is the latest version.`,
				});
			}
			return;
		}

		log.info(
			`[auto-updater] Update available: ${app.getVersion()} → ${latest}`,
		);
		// Announce only: a click on the renderer's banner installs it, or the
		// idle check does once nobody is using Odin.
		availableUrl = release.url;
		emitStatus(AUTO_UPDATE_STATUS.AVAILABLE, latest);
		if (userAsked) await offerUpdate(latest);
	} catch (error) {
		if (isNetworkError(error)) {
			log.info("[auto-updater] Network unavailable, will retry later");
			emitStatus(AUTO_UPDATE_STATUS.IDLE);
			if (userAsked) {
				await dialog.showMessageBox({
					type: "info",
					title: "No Internet Connection",
					message: "Unable to check for updates.",
				});
			}
			return;
		}
		log.error("[auto-updater] Update failed:", error);
		emitStatus(AUTO_UPDATE_STATUS.ERROR, undefined, errorMessage(error));
		if (userAsked) {
			await dialog.showMessageBox({
				type: "error",
				title: "Update Error",
				message: "The update failed.",
				detail: errorMessage(error),
			});
		}
	} finally {
		isChecking = false;
	}
}

/** Menu/tray "Check for Updates" asked, so answer with a choice. */
async function offerUpdate(version: string): Promise<void> {
	const { response } = await dialog.showMessageBox({
		type: "info",
		title: "Update Available",
		message: `Odin ${version} is available.`,
		detail: PLATFORM.IS_WINDOWS
			? "Odin will download it, quit, install it and reopen. Open terminal sessions and unsent messages survive."
			: "Odin will download it, quit, swap itself out and reopen. Open terminal sessions and unsent messages survive.",
		buttons: ["Update Now", "Later"],
		defaultId: 0,
		cancelId: 1,
	});
	if (response === 0) await installUpdate();
}

export function checkForUpdates(): void {
	void runCheck({ userAsked: false });
}

export function checkForUpdatesInteractive(): void {
	void runCheck({ userAsked: true });
}

/** Settings > Advanced > Update Odin when idle. Unset = on. */
export const updatesWhenIdle = () => readOdinConfig().updateWhenIdle !== false;

async function odinIsIdle(): Promise<boolean> {
	try {
		const { sessions } = await getWorkspaceRuntimeRegistry()
			.getDefault()
			.terminal.management.listSessions();
		const { tabs = [], panes = {} } = appState.data.tabsState;
		const tabIds = new Set(tabs.map((tab) => tab.id));
		return isFullyIdle({
			now: Date.now(),
			inputIdleMs: powerMonitor.getSystemIdleTime() * 1000,
			phoneUsedAt: phoneUsedAt(),
			playingSound: webContents
				.getAllWebContents()
				.some((contents) => contents.isCurrentlyAudible()),
			panes: Object.values(panes).filter((pane) => tabIds.has(pane.tabId)),
			alive: new Set(sessions.filter((s) => s.isAlive).map((s) => s.sessionId)),
		});
	} catch (error) {
		// Not known to be idle: leave it to the banner.
		log.warn("[auto-updater] Could not tell whether Odin is idle:", error);
		return false;
	}
}

async function updateIfIdle(): Promise<void> {
	if (
		currentStatus !== AUTO_UPDATE_STATUS.AVAILABLE ||
		// A failed download waits for the next hourly check, which clears this.
		currentError ||
		!updatesWhenIdle() ||
		readOdinConfig().idleUpdateTried === currentVersion ||
		!(await odinIsIdle())
	)
		return;
	await installUpdate({ whenIdle: true });
}

export function setupAutoUpdater(): void {
	if (!canUpdate()) return;

	log.transports.file.level = "info";
	log.info(
		`[auto-updater] Initialized: version=${app.getVersion()}, exe=${app.getPath("exe")}`,
	);

	// The hourly check only announces: UpdateBanner in the renderer shows the
	// offer, and the idle check takes it up when nobody is using Odin.
	const interval = setInterval(checkForUpdates, UPDATE_CHECK_INTERVAL_MS);
	interval.unref();
	setInterval(
		() =>
			void updateIfIdle().catch((error) =>
				log.error("[auto-updater] Idle update failed:", error),
			),
		IDLE_CHECK_INTERVAL_MS,
	).unref();
	app
		.whenReady()
		.then(() => checkForUpdates())
		.catch((error) => {
			log.error("[auto-updater] Failed to start update checks:", error);
		});
}
