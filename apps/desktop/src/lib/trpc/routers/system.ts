import { type ChildProcess, spawn } from "node:child_process";
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { buildKind } from "main/lib/build-channel";
import { findOnPath } from "main/lib/git-check";
import {
	type ClaudeSignInPrompt,
	newestRun,
	signInPrompt,
} from "main/lib/remote-host/claude-login-output";
import { resolveFeatureFlags } from "shared/feature-flags";
import type { ComputerFacts } from "shared/first-run";
import { z } from "zod";
import { publicProcedure, router } from "..";
import {
	execWithShellEnv,
	getProcessEnvWithShellPath,
} from "./workspaces/utils/shell-env";

interface GhDetectResult {
	installed: boolean;
	authenticated: boolean;
	version: string | null;
	path: string | null;
}

async function detectGhCli(): Promise<GhDetectResult> {
	// Resolve `gh` via the user's login-shell PATH (execWithShellEnv retries with
	// the derived shell env on ENOENT), so we find it wherever it's installed -
	// homebrew, MacPorts, nix, asdf, etc. - not just a hardcoded path list.
	let version: string | null = null;
	try {
		const { stdout } = await execWithShellEnv("gh", ["--version"], {
			timeout: 5000,
		});
		const firstLine = stdout.split("\n")[0]?.trim() ?? "";
		version = firstLine.match(/gh version (\S+)/)?.[1] ?? null;
	} catch {
		return {
			installed: false,
			authenticated: false,
			version: null,
			path: null,
		};
	}

	let authenticated = false;
	try {
		await execWithShellEnv(
			"gh",
			["auth", "status", "--active", "--hostname", "github.com"],
			{ timeout: 5000 },
		);
		authenticated = true;
	} catch {
		// `--active` requires gh >= 2.40; retry without it for older installs.
		// Both variants exit non-zero when not logged in.
		try {
			await execWithShellEnv(
				"gh",
				["auth", "status", "--hostname", "github.com"],
				{ timeout: 5000 },
			);
			authenticated = true;
		} catch {}
	}

	return { installed: true, authenticated, version, path: "gh" };
}

interface BrewDetectResult {
	installed: boolean;
	version: string | null;
}

async function detectBrew(): Promise<BrewDetectResult> {
	try {
		const { stdout } = await execWithShellEnv("brew", ["--version"], {
			timeout: 5000,
		});
		const version = stdout.match(/Homebrew (\S+)/)?.[1] ?? null;
		return { installed: true, version };
	} catch {
		return { installed: false, version: null };
	}
}

/**
 * Whether `claude` can start a session on this Mac: `claude auth status`.
 * `signedIn: null` means we couldn't tell (an old CLI, a Bedrock or custom
 * setup, a timeout) - the sign-in banner only ever shows on an explicit
 * `false`, so a setup we don't understand is never nagged.
 */
export async function claudeAuthStatus(): Promise<{
	signedIn: boolean | null;
	identity?: string;
}> {
	// Same lookup as Sign in: a bare "claude" misses Odin's fallback dir (the
	// bundled binary, or ~\.local\bin on Windows), and no Claude Code at all
	// still needs the strip - its button says how to install it.
	const bin = findClaude((await getProcessEnvWithShellPath()).PATH ?? "");
	if (!bin) return { signedIn: false };
	try {
		const { stdout } = await execWithShellEnv(
			bin,
			["auth", "status", "--json"],
			{ timeout: 15_000 },
		);
		const status = JSON.parse(stdout) as {
			loggedIn?: unknown;
			email?: unknown;
			orgName?: unknown;
			authMethod?: unknown;
		};
		// A claude.ai login names its account; an API key only says it's one.
		const who = [status.email, status.orgName].filter(
			(part): part is string => typeof part === "string" && part !== "",
		);
		return {
			signedIn: typeof status.loggedIn === "boolean" ? status.loggedIn : null,
			identity:
				who.join(" · ") ||
				(status.authMethod === "api_key" ? "API key" : undefined),
		};
	} catch (error) {
		// Not signed in exits 1 with the same JSON on stdout.
		const stdout = (error as { stdout?: string }).stdout;
		try {
			const status = JSON.parse(stdout ?? "") as { loggedIn?: unknown };
			if (status.loggedIn === false) return { signedIn: false };
		} catch {}
		return { signedIn: null };
	}
}

/**
 * `claude auth login`, with no terminal: the CLI opens the browser on
 * claude.ai, you approve, and it stores the login itself - Odin never sees a
 * token. If the browser can't hand the login back, claude.ai shows a code,
 * which claudeLoginCode types into the waiting CLI.
 */
let login: ChildProcess | null = null;
let loginOutput = "";
let loginFailed = false;

/** What the sign-in under way waits on; null when there is none. */
const claudeLoginPrompt = (): ClaudeSignInPrompt | null =>
	login && signInPrompt(loginOutput);

/** The sign-in under way, or how the last one ended, for the first screen. */
export const claudeSignInState = (): ComputerFacts["signIn"] => ({
	state: login ? "waiting" : loginFailed ? "failed" : "idle",
	awaitingCode: !!claudeLoginPrompt()?.awaitingCode,
});

/** The first runnable `claude` on PATH. */
export const findClaude = (path: string, platform?: NodeJS.Platform) =>
	findOnPath("claude", path, platform);

const claudeLogin = newestRun(runClaudeLogin);

async function runClaudeLogin(): Promise<{ ok: boolean; error?: string }> {
	const env = await getProcessEnvWithShellPath();
	const bin = findClaude(env.PATH ?? "");
	if (!bin) return { ok: false, error: "Claude Code was not found." };
	login?.kill();
	let child: ChildProcess;
	try {
		child = spawn(bin, ["auth", "login", "--claudeai"], {
			env,
			stdio: ["pipe", "pipe", "pipe"],
		});
	} catch (error) {
		return { ok: false, error: (error as Error).message };
	}
	login = child;
	loginOutput = "";
	loginFailed = false;
	let output = "";
	const read = (chunk: Buffer) => {
		output += chunk;
		if (login === child) loginOutput = output;
	};
	child.stdout?.on("data", read);
	child.stderr?.on("data", read);
	let timedOut = false;
	const timer = setTimeout(() => {
		timedOut = true;
		child.kill();
	}, 10 * 60_000);
	return new Promise((resolve) => {
		child.on("error", (error) => {
			clearTimeout(timer);
			resolve({ ok: false, error: error.message });
		});
		child.on("exit", async (code) => {
			clearTimeout(timer);
			if (login === child) {
				login = null;
				loginFailed = code !== 0;
			}
			if (code === 0) await markClaudeOnboarded().catch(() => {});
			resolve(
				code === 0
					? { ok: true }
					: {
							ok: false,
							error: timedOut
								? "No approval in the browser within 10 minutes."
								: output.trim().split("\n").pop()?.slice(0, 300) ||
									`claude auth login exited ${code}`,
						},
			);
		});
	});
}

/**
 * Claude Code's first-run answers that aren't safety decisions - "onboarding
 * done" and a text style - so the first session after Sign in starts at
 * Claude's prompt instead of its setup screens. Only adds what's missing, and
 * leaves a config it can't parse alone. The bypass-permissions warning is not
 * touched: that one stays the user's to accept.
 */
export async function markClaudeOnboarded(
	file = join(homedir(), ".claude.json"),
): Promise<void> {
	let config: Record<string, unknown> = {};
	try {
		config = JSON.parse(await readFile(file, "utf8"));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") return;
	}
	if (config.hasCompletedOnboarding && config.theme) return;
	await writeFile(
		file,
		JSON.stringify(
			{ theme: "dark", ...config, hasCompletedOnboarding: true },
			null,
			2,
		),
	);
}

export interface OdinDoc {
	title: string;
	path: string;
	/** Last written, ms. */
	at: number;
}

/**
 * Knowledge docs - what sessions saved with "Save as doc" (SAVE_DOC_PROMPT),
 * newest first. A doc is a markdown file, titled by its first "# " line.
 */
export async function listDocs(
	dir = join(homedir(), ".odin", "docs"),
): Promise<OdinDoc[]> {
	const names = await readdir(dir).catch(() => [] as string[]);
	const docs = await Promise.all(
		names
			.filter((name) => name.endsWith(".md"))
			.map(async (name) => {
				const path = join(dir, name);
				const [text, info] = await Promise.all([
					readFile(path, "utf8"),
					stat(path),
				]);
				const title = /^# +(.+)$/m.exec(text)?.[1]?.trim();
				return { title: title || name.slice(0, -3), path, at: info.mtimeMs };
			}),
	);
	return docs.sort((a, b) => b.at - a.at);
}

export const createSystemRouter = () => {
	return router({
		/** Which feature flags are on in this build (shared/feature-flags.ts). */
		featureFlags: publicProcedure.query(() => resolveFeatureFlags(buildKind())),
		detectGhCli: publicProcedure.query(detectGhCli),
		detectBrew: publicProcedure.query(detectBrew),
		claudeAuthStatus: publicProcedure.query(claudeAuthStatus),
		listDocs: publicProcedure.query(() => listDocs()),
		/** What a new user's computer has, for the first screen (shared/first-run.ts). */
		firstRunFacts: publicProcedure
			// Only a cache key: accounts and history are the active profile's.
			.input(z.object({ profileId: z.string() }))
			.query(async () => {
				const { readComputerFacts } = await import("main/lib/first-run");
				return readComputerFacts();
			}),
		/** ~/Odin, for a first task with no code folder to run in. */
		makeOdinFolder: publicProcedure.mutation(async () => {
			const dir = join(homedir(), "Odin");
			await mkdir(dir, { recursive: true });
			return dir;
		}),
		/** Opens Apple's installer on a Mac, Git's download page elsewhere. */
		installGit: publicProcedure.mutation(async () => {
			if (process.platform === "darwin")
				// Fails when its window is already open, which is all it is for.
				await execWithShellEnv("/usr/bin/xcode-select", ["--install"]).catch(
					() => {},
				);
			else {
				const { shell } = await import("electron");
				await shell.openExternal("https://git-scm.com/downloads");
			}
		}),
		claudeLogin: publicProcedure.mutation(claudeLogin),
		claudeLoginPrompt: publicProcedure.query(claudeLoginPrompt),
		/** Ends the sign-in under way and opens a new link; whoever waits on the first gets this one's result. */
		newClaudeLoginLink: publicProcedure.mutation(() => {
			if (login) void claudeLogin();
		}),
		claudeLoginCode: publicProcedure
			.input(z.object({ code: z.string().trim().min(1) }))
			.mutation(({ input }) => {
				if (!login?.stdin?.writable) return { sent: false };
				login.stdin.write(`${input.code}\n`);
				return { sent: true };
			}),
		/**
		 * A pasted screenshot has no file behind it, and a task is one string in
		 * localStorage - so the bytes land in ~/.odin/attachments and the task
		 * keeps the path.
		 */
		saveAttachment: publicProcedure
			.input(
				z.object({
					base64: z.string(),
					extension: z.string().regex(/^[a-z0-9]{1,8}$/i),
				}),
			)
			.mutation(async ({ input }) => {
				const dir = join(homedir(), ".odin", "attachments");
				await mkdir(dir, { recursive: true });
				const path = join(
					dir,
					`${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${input.extension}`,
				);
				await writeFile(path, Buffer.from(input.base64, "base64"));
				return path;
			}),
	});
};

export type SystemRouter = ReturnType<typeof createSystemRouter>;
