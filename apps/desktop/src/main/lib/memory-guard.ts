import { execFile } from "node:child_process";
import { appendFile, readFile } from "node:fs/promises";
import { totalmem } from "node:os";
import { join } from "node:path";
import { BrowserWindow, Notification } from "electron";
import { ODIN_HOME_DIR } from "./app-environment";
import {
	captureProcessSnapshot,
	enrichWithPhysFootprint,
	getSubtreePids,
	type ProcessSnapshot,
} from "./resource-metrics/process-tree";

/**
 * Odin's process tree (main, renderer, GPU, and every agent session in the
 * terminal-host daemon) once grew to 137 GB and took the Mac down with it.
 * Once a minute, name anything past WARN in ~/.odin/memory-guard.log, and
 * SIGKILL anything past KILL before it gets there. Main and the daemon are
 * spared - killing either takes every session with it. The GPU process is
 * not: Chromium relaunches it.
 *
 * A session's build can also take a Mac down far below KILL: one 6 GB process
 * on a 24 GB Mac used up the last memory in 20 seconds, and macOS panicked
 * once swap was full too. So every few seconds, when the whole Mac is nearly
 * out of memory, kill the sessions' biggest process if it is past WARN.
 */
const EVERY_MS = 60_000;
const LOW_MEMORY_EVERY_MS = 5_000;
const GB = 1024 ** 3;
export const WARN_BYTES = 4 * GB;
export const KILL_BYTES = 16 * GB;
/**
 * A window renderer leaks over a long unattended run (Night Agent: 4 to 9 GB
 * overnight) until it draws a blank window; a reload frees all of it and
 * sessions live on in the daemon.
 */
const RELOAD_BYTES = 6 * GB;
const LOG_PATH = join(ODIN_HOME_DIR, "memory-guard.log");
const DAEMON_PID_PATH = join(ODIN_HOME_DIR, "terminal-host.pid");

export function findOffenders(
	snapshot: ProcessSnapshot,
	pids: number[],
	spared: Set<number>,
): { pid: number; memory: number; kill: boolean }[] {
	return pids
		.map((pid) => ({ pid, memory: snapshot.byPid.get(pid)?.memory ?? 0 }))
		.filter((p) => p.memory > WARN_BYTES)
		.map((p) => ({ ...p, kill: p.memory > KILL_BYTES && !spared.has(p.pid) }));
}

/** `level` is macOS's own reading: the percent of memory it can still hand out. */
export function isMemoryLow(level: number, totalBytes: number): boolean {
	return (level / 100) * totalBytes < Math.min(3 * GB, totalBytes / 8);
}

export function findBiggest(
	snapshot: ProcessSnapshot,
	pids: number[],
	spared: Set<number>,
): { pid: number; memory: number } | undefined {
	return findOffenders(snapshot, pids, spared)
		.filter(({ pid }) => !spared.has(pid))
		.sort((a, b) => b.memory - a.memory)[0];
}

async function readDaemonPid(): Promise<number> {
	return Number(
		(await readFile(DAEMON_PID_PATH, "utf8").catch(() => "")).trim(),
	);
}

function readMemoryLevel(): Promise<number> {
	return new Promise((resolve, reject) =>
		execFile(
			"/usr/sbin/sysctl",
			["-n", "kern.memorystatus_level"],
			{ timeout: LOW_MEMORY_EVERY_MS },
			(error, out) => (error ? reject(error) : resolve(Number(out))),
		),
	);
}

function stopProcess(pid: number, name: string, body: string): void {
	try {
		process.kill(pid, "SIGKILL");
	} catch {
		return;
	}
	new Notification({ title: `Odin stopped ${name}`, body }).show();
}

function commandName(pid: number): Promise<string> {
	return new Promise((resolve) =>
		execFile("ps", ["-o", "comm=", "-p", String(pid)], (_e, out) =>
			resolve(out?.trim().split("/").pop() || "?"),
		),
	);
}

async function check(): Promise<void> {
	const daemonPid = await readDaemonPid();
	const roots = [process.pid, ...(daemonPid > 0 ? [daemonPid] : [])];
	const snapshot = await captureProcessSnapshot();
	const pids = roots.flatMap((root) => getSubtreePids(snapshot, root));
	enrichWithPhysFootprint(snapshot, pids);

	for (const win of BrowserWindow.getAllWindows()) {
		if (win.isDestroyed() || win.isFocused()) continue;
		const pid = win.webContents.getOSProcessId();
		const memory = snapshot.byPid.get(pid)?.memory ?? 0;
		if (memory <= RELOAD_BYTES) continue;
		const line = `${new Date().toISOString()} pid=${pid} renderer ${(memory / GB).toFixed(1)}GB RELOADED`;
		console.warn(`[main] memory-guard: ${line}`);
		await appendFile(LOG_PATH, `${line}\n`).catch(() => {});
		win.webContents.reload();
	}

	for (const { pid, memory, kill } of findOffenders(
		snapshot,
		pids,
		new Set(roots),
	)) {
		const name = await commandName(pid);
		const gb = (memory / GB).toFixed(1);
		const line = `${new Date().toISOString()} pid=${pid} ${name} ${gb}GB${kill ? " KILLED" : ""}`;
		console.warn(`[main] memory-guard: ${line}`);
		await appendFile(LOG_PATH, `${line}\n`).catch(() => {});
		if (kill) stopProcess(pid, name, `It was using ${gb} GB.`);
	}
}

async function checkLowMemory(): Promise<void> {
	if (!isMemoryLow(await readMemoryLevel(), totalmem())) return;
	const daemonPid = await readDaemonPid();
	if (!(daemonPid > 0)) return;
	const snapshot = await captureProcessSnapshot();
	const pids = getSubtreePids(snapshot, daemonPid);
	enrichWithPhysFootprint(snapshot, pids);
	const biggest = findBiggest(snapshot, pids, new Set([daemonPid]));
	if (!biggest) return;
	const { pid, memory } = biggest;
	const name = await commandName(pid);
	const gb = (memory / GB).toFixed(1);
	stopProcess(
		pid,
		name,
		`This Mac was almost out of memory, and it was using ${gb} GB in a session.`,
	);
	const line = `${new Date().toISOString()} pid=${pid} ${name} ${gb}GB KILLED (low memory)`;
	console.warn(`[main] memory-guard: ${line}`);
	await appendFile(LOG_PATH, `${line}\n`).catch(() => {});
}

export function startMemoryGuard(): void {
	setInterval(() => {
		check().catch((error) =>
			console.warn("[main] memory-guard check failed:", error),
		);
	}, EVERY_MS).unref();

	if (process.platform !== "darwin") return;
	let checking = false;
	setInterval(() => {
		if (checking) return;
		checking = true;
		checkLowMemory()
			.catch((error) =>
				console.warn("[main] memory-guard low memory check failed:", error),
			)
			.finally(() => {
				checking = false;
			});
	}, LOW_MEMORY_EVERY_MS).unref();
}
