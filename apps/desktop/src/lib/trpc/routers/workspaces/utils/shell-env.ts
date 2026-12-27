import {
	type ExecFileOptionsWithStringEncoding,
	execFile,
} from "node:child_process";
import { delimiter } from "node:path";
import { promisify } from "node:util";
import { shellEnv } from "shell-env";

const execFileAsync = promisify(execFile);

// Cache the shell environment to avoid repeated shell spawns
let cachedEnv: Record<string, string> | null = null;
let cacheTime = 0;
let isFallbackCache = false;
const CACHE_TTL_MS = 60_000; // 1 minute cache
const FALLBACK_CACHE_TTL_MS = 10_000; // 10 second cache for fallback (retry sooner)
const TIMEOUT_FALLBACK_CACHE_TTL_MS = 60_000; // 1 minute fallback when shell startup hangs
const SHELL_ENV_TIMEOUT_MS = 8_000;
let fallbackCacheTtlMs = FALLBACK_CACHE_TTL_MS;
// In-flight refresh, so concurrent callers share one shell spawn instead of
// racing several: a single session launch fires several git calls at once.
let refreshInFlight: Promise<Record<string, string>> | null = null;

// Track PATH fix state for macOS GUI app PATH fix
let pathFixAttempted = false;
let pathFixSucceeded = false;

class ShellEnvTimeoutError extends Error {
	constructor(timeoutMs: number) {
		super(`[shell-env] Timed out after ${timeoutMs}ms`);
	}
}

async function getShellEnvWithTimeout(): Promise<Record<string, string>> {
	let timeoutId: ReturnType<typeof setTimeout> | undefined;
	try {
		return (await Promise.race([
			shellEnv() as Promise<Record<string, string>>,
			new Promise<never>((_resolve, reject) => {
				timeoutId = setTimeout(() => {
					reject(new ShellEnvTimeoutError(SHELL_ENV_TIMEOUT_MS));
				}, SHELL_ENV_TIMEOUT_MS);
			}),
		])) as Record<string, string>;
	} finally {
		if (timeoutId !== undefined) {
			clearTimeout(timeoutId);
		}
	}
}

interface GetShellEnvironmentOptions {
	forceRefresh?: boolean;
}

/**
 * Gets the full shell environment using sindresorhus/shell-env.
 * Spawns an interactive login shell (-ilc) to capture PATH from ALL configs:
 * - .zprofile/.profile (login): homebrew, system PATH
 * - .zshrc/.bashrc (interactive): nvm, volta, fnm, pnpm, etc.
 *
 * Results are cached for 1 minute, and a stale cache is served while it
 * refreshes in the background, so only the first read of the app's life waits
 * on a shell.
 */
export async function getShellEnvironment(
	options?: GetShellEnvironmentOptions,
): Promise<Record<string, string>> {
	if (options?.forceRefresh) return refreshShellEnvironment();

	if (cachedEnv) {
		const ttl = isFallbackCache ? fallbackCacheTtlMs : CACHE_TTL_MS;
		// Stale-while-revalidate. Re-reading the environment spawns an interactive
		// login shell, which costs seconds on a heavy profile - and every git call
		// in the app waits on it, so an expired cache surfaced as a multi-second
		// freeze on whatever the user clicked next. PATH barely changes between
		// reads, so hand back the stale copy and refresh behind the caller.
		if (Date.now() - cacheTime >= ttl) {
			void refreshShellEnvironment().catch(() => {});
		}
		return { ...cachedEnv };
	}

	return refreshShellEnvironment();
}

/** Spawns the login shell and replaces the cache. At most one runs at a time. */
function refreshShellEnvironment(): Promise<Record<string, string>> {
	refreshInFlight ??= (async () => {
		try {
			const env = (await getShellEnvWithTimeout()) as Record<string, string>;
			cachedEnv = env;
			cacheTime = Date.now();
			isFallbackCache = false;
			fallbackCacheTtlMs = FALLBACK_CACHE_TTL_MS;
			return { ...env };
		} catch (error) {
			const isTimeout = error instanceof ShellEnvTimeoutError;
			console.warn(
				`[shell-env] Failed to get shell environment${isTimeout ? " (timed out)" : ""}: ${error}. Falling back to process.env`,
			);
			const fallback = copyStringEnv();
			augmentPathForMacOS(fallback);
			cachedEnv = fallback;
			cacheTime = Date.now();
			isFallbackCache = true;
			fallbackCacheTtlMs = isTimeout
				? TIMEOUT_FALLBACK_CACHE_TTL_MS
				: FALLBACK_CACHE_TTL_MS;
			return { ...fallback };
		} finally {
			refreshInFlight = null;
		}
	})();
	return refreshInFlight;
}

/**
 * Odin's own Claude Code (Resources/resources/bin), kept LAST on the app's
 * PATH so the `claude -p` calls in main find it on a Mac with no `claude` -
 * and never shadow one you installed. Set once at startup by bundled-claude.ts.
 */
let fallbackBinDir: string | null = null;

/** `path` with the fallback dir appended, once. */
export function withFallbackBinDir(path: string): string {
	if (!fallbackBinDir || path.split(delimiter).includes(fallbackBinDir))
		return path;
	return [path, fallbackBinDir].filter(Boolean).join(delimiter);
}

export function setFallbackBinDir(dir: string | null): void {
	fallbackBinDir = dir;
	process.env.PATH = withFallbackBinDir(process.env.PATH ?? "");
}

const COMMON_MACOS_PATHS = [
	"/opt/homebrew/bin",
	"/opt/homebrew/sbin",
	"/usr/local/bin",
	"/usr/local/sbin",
];

/**
 * On macOS, Electron GUI apps get a minimal PATH that may exclude
 * Homebrew and other user-installed tool directories. Augment with
 * well-known locations so git and similar binaries can be found.
 */
export function augmentPathForMacOS(
	env: Record<string, string>,
	platform: NodeJS.Platform = process.platform,
): void {
	if (platform !== "darwin") return;
	const currentPath = env.PATH ?? "";
	const currentEntries = currentPath.split(":").filter(Boolean);
	const pathEntries = new Set(currentEntries);
	const missingPaths = COMMON_MACOS_PATHS.filter(
		(path) => !pathEntries.has(path),
	);
	env.PATH = [...missingPaths, currentPath].filter(Boolean).join(":");
}

/**
 * Clears the cached shell environment.
 * Useful for testing or when environment changes are expected.
 */
export function clearShellEnvCache(): void {
	cachedEnv = null;
	cacheTime = 0;
	refreshInFlight = null;
	isFallbackCache = false;
	fallbackCacheTtlMs = FALLBACK_CACHE_TTL_MS;
	pathFixAttempted = false;
	pathFixSucceeded = false;
}

/**
 * Ages the cached environment out without discarding it, so the next read
 * serves the stale copy and revalidates behind it. What the TTL does on its
 * own - exposed so the behaviour is testable without waiting a minute.
 */
export function expireShellEnvCache(): void {
	cacheTime = 0;
}

function copyStringEnv(
	baseEnv: NodeJS.ProcessEnv = process.env,
): Record<string, string> {
	const env: Record<string, string> = {};

	for (const [key, value] of Object.entries(baseEnv)) {
		if (typeof value === "string") {
			env[key] = value;
		}
	}

	return env;
}

/**
 * Returns process env merged with missing variables from the user's shell.
 * Existing values always win so Electron/app-managed vars remain intact.
 */
export async function getProcessEnvWithShellEnv(
	baseEnv: NodeJS.ProcessEnv = process.env,
	shellEnvResult?: Record<string, string>,
): Promise<Record<string, string>> {
	const env = copyStringEnv(baseEnv);
	const resolvedShellEnv = shellEnvResult ?? (await getShellEnvironment());

	for (const [key, value] of Object.entries(resolvedShellEnv)) {
		if (!(key in env)) {
			env[key] = value;
		}
	}

	return env;
}

/**
 * Returns process env merged with login-shell PATH.
 * Use this for child processes that should resolve binaries exactly
 * as they do in an interactive terminal.
 */
export async function getProcessEnvWithShellPath(
	baseEnv: NodeJS.ProcessEnv = process.env,
	options?: GetShellEnvironmentOptions,
): Promise<Record<string, string>> {
	const shellEnvResult = await getShellEnvironment(options);
	const env = await getProcessEnvWithShellEnv(baseEnv, shellEnvResult);

	const shellPath = shellEnvResult.PATH || shellEnvResult.Path;
	if (shellPath) {
		env.PATH = withFallbackBinDir(shellPath);
		if (
			process.platform === "win32" ||
			"Path" in baseEnv ||
			"Path" in shellEnvResult
		) {
			// Windows reads Path and PATH as one: both carry Odin's own Claude.
			env.Path = env.PATH;
		}
	}

	// A truncated login-shell PATH still needs homebrew/common dirs so git resolves; matches terminal behavior.
	augmentPathForMacOS(env);

	return env;
}

/**
 * Execute a command, retrying once with shell environment if it fails with ENOENT.
 * On macOS, GUI apps launched from Finder/Dock get minimal PATH that excludes
 * homebrew and other user-installed tools. This lazily derives the user's
 * shell environment only when needed, then persists the fix to process.env.PATH.
 */
export async function execWithShellEnv(
	cmd: string,
	args: string[],
	{
		unsetEnv = [],
		input,
		...options
	}: Omit<ExecFileOptionsWithStringEncoding, "encoding"> & {
		/** Left out of the child's env even when the login shell exports them. */
		unsetEnv?: string[];
		/** Written to its stdin, which then closes. */
		input?: string;
	} = {},
): Promise<{ stdout: string; stderr: string }> {
	const baseEnv = options.env
		? { ...process.env, ...options.env }
		: process.env;
	const without = (env: Record<string, string>) => {
		for (const key of unsetEnv) delete env[key];
		return env;
	};

	try {
		const run = execFileAsync(cmd, args, {
			...options,
			encoding: "utf8",
			env: without(await getProcessEnvWithShellEnv(baseEnv)),
		});
		// Nothing can write to it from here, and an open pipe makes `claude -p`
		// wait 3s for input that never comes.
		run.child.stdin?.end(input);
		return await run;
	} catch (error) {
		// Only retry on ENOENT (command not found), only on macOS
		// Skip if we've already successfully fixed PATH, or if a fix attempt is in progress
		if (
			process.platform !== "darwin" ||
			pathFixSucceeded ||
			pathFixAttempted ||
			!(error instanceof Error) ||
			!("code" in error) ||
			error.code !== "ENOENT"
		) {
			throw error;
		}

		pathFixAttempted = true;
		console.log("[shell-env] Command not found, deriving shell environment");

		try {
			const shellEnvResult = await getShellEnvironment({ forceRefresh: true });
			const mergedShellEnv = without(
				await getProcessEnvWithShellEnv(baseEnv, shellEnvResult),
			);

			// Retry with fixed env (respect caller's other env vars, force PATH if present)
			const retryEnv = shellEnvResult.PATH
				? { ...mergedShellEnv, PATH: withFallbackBinDir(shellEnvResult.PATH) }
				: mergedShellEnv;

			const retry = execFileAsync(cmd, args, {
				...options,
				encoding: "utf8",
				env: retryEnv,
			});
			retry.child.stdin?.end(input);
			const result = await retry;

			// Persist the fix to process.env only after the retry succeeds.
			if (shellEnvResult.PATH) {
				process.env.PATH = withFallbackBinDir(shellEnvResult.PATH);
				pathFixSucceeded = true;
				console.log("[shell-env] Fixed process.env.PATH for GUI app");
			}
			pathFixAttempted = false;
			return result;
		} catch (retryError) {
			// Shell env derivation or retry failed - allow future retries
			pathFixAttempted = false;
			pathFixSucceeded = false;
			console.error("[shell-env] Retry failed:", retryError);
			throw retryError;
		}
	}
}

/**
 * Enriches the running process environment with missing values from the user's
 * interactive shell so later child processes inherit tokens and similar vars.
 */
export async function applyShellEnvToProcess(
	targetEnv: NodeJS.ProcessEnv = process.env,
	shellEnvResult?: Record<string, string>,
): Promise<void> {
	const mergedEnv = await getProcessEnvWithShellEnv(targetEnv, shellEnvResult);

	for (const [key, value] of Object.entries(mergedEnv)) {
		if (typeof targetEnv[key] !== "string") {
			targetEnv[key] = value;
		}
	}
}
