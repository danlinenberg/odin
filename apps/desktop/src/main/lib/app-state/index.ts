import { writeFileSync } from "node:fs";
import { JSONFilePreset } from "lowdb/node";
import { APP_STATE_PATH } from "../app-environment";
import type { AppState } from "./schemas";
import { defaultAppState } from "./schemas";

type AppStateDB = Awaited<ReturnType<typeof JSONFilePreset<AppState>>>;

let _appState: AppStateDB | null = null;

/**
 * Ensures loaded data has the correct shape by merging with defaults.
 * Handles legacy app-state.json files that may have a different structure
 * (e.g., from old electron-store format with keys like "tabs-storage").
 */
export function ensureValidShape(data: Partial<AppState>): AppState {
	return {
		tabsState: {
			...defaultAppState.tabsState,
			...(data.tabsState ?? {}),
		},
		themeState: {
			...defaultAppState.themeState,
			// A file from before Odin Grey that lacks these ran with Odin Dark.
			activeThemeId: "dark",
			systemDarkThemeId: "dark",
			...(data.themeState ?? {}),
		},
		hotkeysState: {
			...defaultAppState.hotkeysState,
			...(data.hotkeysState ?? {}),
			byPlatform: {
				...defaultAppState.hotkeysState.byPlatform,
				...(data.hotkeysState?.byPlatform ?? {}),
			},
		},
		lastRunVersion: data.lastRunVersion,
	};
}

export async function initAppState(): Promise<void> {
	if (_appState) return;

	_appState = await JSONFilePreset<AppState>(APP_STATE_PATH, defaultAppState);

	// Reshape data to ensure it has the correct structure (handles legacy formats)
	_appState.data = ensureValidShape(_appState.data);

	console.log(`App state initialized at: ${APP_STATE_PATH}`);
}

/**
 * Persist the current state to disk synchronously. lowdb's `write()` is async
 * and won't complete before `app.exit()` on quit / SIGTERM, which drops the
 * most recent tab (session) state - this writes it in one blocking call so
 * exit handlers can guarantee it lands.
 */
export function flushAppStateSync(): void {
	if (!_appState) return;
	try {
		writeFileSync(APP_STATE_PATH, JSON.stringify(_appState.data, null, 2));
	} catch (error) {
		console.error("[app-state] synchronous flush failed:", error);
	}
}

export const appState = new Proxy({} as AppStateDB, {
	get(_target, prop) {
		if (!_appState) {
			throw new Error("App state not initialized. Call initAppState() first.");
		}
		const value = _appState[prop as keyof AppStateDB];
		// Bind methods to the real instance to preserve correct `this` context
		if (typeof value === "function") {
			return value.bind(_appState);
		}
		return value;
	},
});
