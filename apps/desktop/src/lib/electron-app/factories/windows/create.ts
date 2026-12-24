import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BrowserWindow, shell } from "electron";
import { registerRoute } from "lib/window-loader";
import type { WindowProps } from "shared/types";

export function createWindow({ id, ...settings }: WindowProps) {
	const window = new BrowserWindow(settings);

	// Open external URLs in the system browser instead of Electron
	window.webContents.setWindowOpenHandler(({ url }) => {
		if (url.startsWith("http://") || url.startsWith("https://")) {
			shell.openExternal(url);
			return { action: "deny" };
		}
		if (url.startsWith("file:///"))
			openLocalFile(fileURLToPath(url)).catch((error) =>
				console.error("[window] Failed to open a file link:", error),
			);
		return { action: "deny" };
	});

	registerRoute({
		id,
		browserWindow: window,
		htmlFile: join(__dirname, "../renderer/index.html"),
	});

	window.on("closed", window.destroy);

	return window;
}

/** Files a click could run rather than open: shown in Finder instead. */
const RUNNABLE = new Set([
	".app",
	".command",
	".sh",
	".zsh",
	".bash",
	".tool",
	".terminal",
	".pkg",
	".mpkg",
	".dmg",
	".scpt",
	".applescript",
	".workflow",
	".jar",
	".exe",
	".bat",
	".cmd",
	".ps1",
	".msi",
	".url",
	".webloc",
	".inetloc",
	"",
]);

/** A file link in a chat (a report an agent saved): open it like a double-click in Finder. */
export async function openLocalFile(path: string): Promise<void> {
	if (RUNNABLE.has(extname(path).toLowerCase())) {
		shell.showItemInFolder(path);
		return;
	}
	// openPath resolves to the reason when it fails; it never rejects.
	const error = await shell.openPath(path);
	if (error) throw new Error(error);
}
