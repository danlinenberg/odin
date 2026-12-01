import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import {
	OSS_TOOLS,
	type OssTool,
	type ToolPlace,
	toolInstallScript,
	toolRemoveScript,
} from "shared/oss-tools";
import { BIN_DIR } from "./agent-setup/paths";
import { ODIN_HOME_DIR } from "./app-environment";

const run = promisify(execFile);

const sh = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/** One row of Settings > Advanced > Open-source tools. */
export interface OssToolStatus extends OssTool {
	/** The version on this computer, null when it is not installed. */
	installed: string | null;
	/** false where Odin has no installer for it yet (Windows). */
	supported: boolean;
}

/** Where tools live on this computer: Odin's own folder, and the bin folder every session has on its PATH. */
export interface LocalToolDirs {
	root: string;
	bin: string;
}

const LOCAL: LocalToolDirs = {
	root: join(ODIN_HOME_DIR, "tools"),
	bin: BIN_DIR,
};

/** A remote host: the same folder under the session user's home, and ~/.local/bin, on its PATH there. */
export const HOST_TOOL_PLACE: ToolPlace = {
	root: '"$HOME/.odin/tools"',
	bin: '"$HOME/.local/bin"',
};

const place = (dirs: LocalToolDirs): ToolPlace => ({
	root: sh(dirs.root),
	bin: sh(dirs.bin),
});

function installedVersion(id: string, dirs: LocalToolDirs): string | null {
	try {
		return readFileSync(join(dirs.root, `${id}.version`), "utf-8").trim();
	} catch {
		return null;
	}
}

export function listOssTools(dirs = LOCAL): OssToolStatus[] {
	return OSS_TOOLS.map((tool) => ({
		...tool,
		installed: installedVersion(tool.id, dirs),
		supported: process.platform !== "win32",
	}));
}

/** The tools installed here: what a remote host gets too when Odin sets it up. */
export function installedOssTools(dirs = LOCAL): OssTool[] {
	return OSS_TOOLS.filter((tool) => installedVersion(tool.id, dirs) !== null);
}

function tool(id: string): OssTool {
	const found = OSS_TOOLS.find((entry) => entry.id === id);
	if (!found) throw new Error(`Odin has no tool named ${id}.`);
	return found;
}

/** The script's own last words on a failure, else the error. */
function reason(error: unknown): string {
	const stderr = (error as { stderr?: unknown }).stderr;
	const text = typeof stderr === "string" ? stderr.trim() : "";
	return (
		text.split("\n").slice(-3).join("\n") ||
		(error instanceof Error ? error.message : String(error))
	);
}

// One script at a time: installs share uv, its Python and the download folder.
let queue: Promise<unknown> = Promise.resolve();

function runScript(script: string): Promise<void> {
	const next = queue.then(async () => {
		try {
			await run("/bin/sh", ["-c", script], {
				timeout: 15 * 60_000,
				maxBuffer: 8 * 1024 * 1024,
			});
		} catch (error) {
			throw new Error(reason(error));
		}
	});
	queue = next.catch(() => {});
	return next;
}

/** Installs the tool, or moves it to the version Odin pins. Minutes on a first run: uv and a Python come down too. */
export async function installOssTool(
	id: string,
	dirs = LOCAL,
): Promise<OssToolStatus[]> {
	await runScript(toolInstallScript(tool(id), place(dirs)));
	return listOssTools(dirs);
}

export async function removeOssTool(
	id: string,
	dirs = LOCAL,
): Promise<OssToolStatus[]> {
	await runScript(toolRemoveScript(tool(id), place(dirs)));
	return listOssTools(dirs);
}
