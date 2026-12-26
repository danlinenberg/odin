import fs from "node:fs";
import nodePath from "node:path";
import { fileURLToPath } from "node:url";
import {
	EXTERNAL_APPS,
	NON_EDITOR_APPS,
	projects,
	settings,
} from "@odin/local-db";
import { TRPCError } from "@trpc/server";
import { eq } from "drizzle-orm";
import { app, clipboard, session, shell } from "electron";
import { openLocalFile } from "lib/electron-app/factories/windows/create";
import { localDb } from "main/lib/local-db";
import { externalUrlLogLabel, isSafeExternalUrl } from "main/lib/safe-url";
import { IN_APP_BROWSER_PARTITION } from "shared/constants";
import { z } from "zod";
import { publicProcedure, router } from "../..";
import { getWorkspace } from "../workspaces/utils/db-helpers";
import { getWorkspacePath } from "../workspaces/utils/worktree";
import {
	type ExternalApp,
	getAppCommand,
	RelativePathWithoutCwdError,
	resolvePath,
	spawnAsync,
} from "./helpers";
import {
	changedFiles,
	claudeCodeSessionUrl,
	hasClaudeCodeExtension,
	vscodeFolderUrl,
	vscodeWindowReady,
} from "./vscode";

/**
 * Wraps a tRPC handler so a `RelativePathWithoutCwdError` (thrown by
 * `resolvePath` when a relative path arrives without a `worktreePath`)
 * surfaces as a clear BAD_REQUEST with the root-cause message instead
 * of a generic 500.
 */
async function withResolveGuard<T>(fn: () => Promise<T> | T): Promise<T> {
	try {
		return await fn();
	} catch (err) {
		if (err instanceof RelativePathWithoutCwdError) {
			throw new TRPCError({ code: "BAD_REQUEST", message: err.message });
		}
		throw err;
	}
}

const ExternalAppSchema = z.enum(EXTERNAL_APPS);

const nonEditorSet = new Set<ExternalApp>(NON_EDITOR_APPS);

/** Sets the global default editor if one hasn't been set yet. Skips non-editor apps. */
function ensureGlobalDefaultEditor(app: ExternalApp) {
	if (nonEditorSet.has(app)) return;

	const row = localDb.select().from(settings).get();
	if (!row?.defaultEditor) {
		localDb
			.insert(settings)
			.values({ id: 1, defaultEditor: app })
			.onConflictDoUpdate({
				target: settings.id,
				set: { defaultEditor: app },
			})
			.run();
	}
}

/** Resolves the default editor from project setting, then global setting. */
export function resolveDefaultEditor(projectId?: string): ExternalApp | null {
	if (projectId) {
		const project = localDb
			.select()
			.from(projects)
			.where(eq(projects.id, projectId))
			.get();
		if (project?.defaultApp) return project.defaultApp;
	}
	const row = localDb.select().from(settings).get();
	return row?.defaultEditor ?? null;
}

async function openPathInApp(
	filePath: string,
	app: ExternalApp,
): Promise<void> {
	if (app === "finder") {
		shell.showItemInFolder(filePath);
		return;
	}

	const candidates = getAppCommand(app, filePath);
	if (candidates) {
		let lastError: Error | undefined;
		for (const cmd of candidates) {
			try {
				await spawnAsync(cmd.command, cmd.args);
				return;
			} catch (error) {
				lastError = error instanceof Error ? error : new Error(String(error));
				if (candidates.length > 1) {
					console.warn(
						`[external/openInApp] ${cmd.args[1]} not found, trying next candidate`,
					);
				}
			}
		}
		throw lastError;
	}

	await shell.openPath(filePath);
}

/**
 * External operations router.
 * Handles opening URLs and files in external applications.
 */
export const createExternalRouter = () => {
	return router({
		/**
		 * Whether the in-app browser holds a Slack sign-in (Slack's `d` cookie).
		 * Without one a Slack link there only shows Slack's login page - and on
		 * Windows the cookie import can't bring one over.
		 */
		hasSlackSession: publicProcedure.query(async () => {
			const cookies = await session
				.fromPartition(IN_APP_BROWSER_PARTITION)
				.cookies.get({ domain: "slack.com", name: "d" });
			return cookies.length > 0;
		}),

		openUrl: publicProcedure.input(z.string()).mutation(async ({ input }) => {
			if (!isSafeExternalUrl(input)) {
				console.warn(
					"[external/openUrl] Blocked unsafe URL scheme:",
					externalUrlLogLabel(input),
				);
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "URL scheme not allowed",
				});
			}
			try {
				await shell.openExternal(input);
			} catch (error) {
				const errorMessage =
					error instanceof Error ? error.message : "Unknown error";
				console.error(
					"[external/openUrl] Failed to open URL:",
					externalUrlLogLabel(input),
					error,
				);
				throw new TRPCError({
					code: "INTERNAL_SERVER_ERROR",
					message: errorMessage,
				});
			}
		}),

		/**
		 * A conversation in the Slack app. Its own procedure, so openUrl still
		 * refuses every scheme but the web's and mail's.
		 */
		openSlackApp: publicProcedure
			.input(z.string().regex(/^slack:\/\/channel\?[\w=&.]+$/))
			.mutation(({ input }) => shell.openExternal(input)),

		/**
		 * A file:/// link. Not window.open: Chromium blocks file:/// from a page
		 * served over http, which the renderer is when Odin runs from source.
		 */
		openFile: publicProcedure
			.input(z.string().startsWith("file:///"))
			.mutation(({ input }) => openLocalFile(fileURLToPath(input))),

		openInFinder: publicProcedure
			.input(z.string())
			.mutation(async ({ input }) => {
				shell.showItemInFolder(input);
			}),

		/** Settings > Sessions: write the Chrome extension's folder and show it. */
		getChromeExtension: publicProcedure.mutation(async () => {
			const { writeChromeExtension } = await import(
				"main/lib/chrome-extension"
			);
			const dir = writeChromeExtension();
			shell.showItemInFolder(dir);
			return dir;
		}),

		saveToDownloads: publicProcedure
			.input(
				z.object({
					filename: z.string().min(1),
					// ~10MB attachment cap → ~14M base64 chars; reject anything wilder.
					dataBase64: z.string().max(20_000_000),
				}),
			)
			.mutation(async ({ input }) => {
				const safeName = nodePath.basename(input.filename) || "download";
				const downloadsDir = app.getPath("downloads");
				const { name, ext } = nodePath.parse(safeName);
				let target = nodePath.join(downloadsDir, safeName);
				for (let i = 1; fs.existsSync(target); i++) {
					target = nodePath.join(downloadsDir, `${name} (${i})${ext}`);
				}
				await fs.promises.writeFile(
					target,
					Buffer.from(input.dataBase64, "base64"),
				);
				return { path: target };
			}),

		openInApp: publicProcedure
			.input(
				z.object({
					path: z.string(),
					app: ExternalAppSchema,
					projectId: z.string().optional(),
				}),
			)
			.mutation(async ({ input }) => {
				// openInApp hands `path` directly to the editor CLI / shell; with no
				// cwd input there's no safe way to interpret a relative path, so we
				// reject them loudly instead of silently resolving against Electron's
				// working directory.
				if (!nodePath.isAbsolute(input.path)) {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: `openInApp requires an absolute path (got ${JSON.stringify(input.path)}).`,
					});
				}
				await openPathInApp(input.path, input.app);

				// Persist defaults only after successful launch
				if (input.projectId) {
					localDb
						.update(projects)
						.set({ defaultApp: input.app })
						.where(eq(projects.id, input.projectId))
						.run();
				}

				// Auto-set global default editor on first successful use (best-effort)
				try {
					ensureGlobalDefaultEditor(input.app);
				} catch (err) {
					console.warn(
						"[external/openInApp] Failed to persist global default editor:",
						err,
					);
				}
			}),

		/**
		 * A session's folder in VS Code, with the files its branch changed open
		 * for review. On macOS through the `code` CLI inside VS Code.app, so
		 * nothing is installed on PATH; `open -a` next, then VS Code's own
		 * `vscode://` handler (folder only). Throws when VS Code isn't installed.
		 */
		openFolderInVsCode: publicProcedure
			.input(z.object({ path: z.string() }))
			.mutation(async ({ input }) => {
				if (!nodePath.isAbsolute(input.path)) {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: `VS Code needs an absolute path (got ${JSON.stringify(input.path)}).`,
					});
				}
				const vscode = await app
					.getApplicationInfoForProtocol("vscode://")
					.catch(() => null);
				if (!vscode && process.platform !== "linux") {
					throw new TRPCError({
						code: "PRECONDITION_FAILED",
						message:
							"VS Code isn't installed - get it from code.visualstudio.com",
					});
				}
				const files = await changedFiles(input.path).catch(() => []);
				const cli =
					process.platform === "darwin" && vscode
						? nodePath.join(vscode.path, "Contents/Resources/app/bin/code")
						: null;
				const opened =
					!!cli &&
					(await spawnAsync(cli, [input.path, ...files]).then(
						() => true,
						() => false,
					));
				if (!opened) {
					try {
						await openPathInApp(input.path, "vscode");
					} catch {
						await shell.openExternal(vscodeFolderUrl(input.path));
					}
				}
			}),

		/**
		 * A conversation in VS Code's Claude Code panel, in the window already
		 * open on `path`. Returns false without that extension.
		 */
		sendSessionToVsCode: publicProcedure
			.input(z.object({ path: z.string(), sessionId: z.string().uuid() }))
			.mutation(async ({ input }) => {
				if (!hasClaudeCodeExtension()) return false;
				// The URL goes to VS Code's focused window, and is dropped until that
				// window's Claude extension runs: wait for it (a cold start ~5s).
				for (let waited = 0; waited < 20_000; waited += 250) {
					if (vscodeWindowReady(input.path)) break;
					await new Promise((resolve) => setTimeout(resolve, 250));
				}
				await new Promise((resolve) => setTimeout(resolve, 500));
				await shell.openExternal(claudeCodeSessionUrl(input.sessionId));
				return true;
			}),

		copyPath: publicProcedure.input(z.string()).mutation(async ({ input }) => {
			clipboard.writeText(input);
		}),

		copyText: publicProcedure.input(z.string()).mutation(async ({ input }) => {
			clipboard.writeText(input);
		}),

		resolvePath: publicProcedure
			.input(
				z.object({
					path: z.string(),
					/** Absolute workspace worktree path - relative `path`s are resolved against this. */
					worktreePath: z.string().optional(),
				}),
			)
			.query(({ input }) =>
				withResolveGuard(() => resolvePath(input.path, input.worktreePath)),
			),

		statPath: publicProcedure
			.input(
				z.object({
					path: z.string(),
					workspaceId: z.string().optional(),
				}),
			)
			.mutation(({ input }) =>
				withResolveGuard(async () => {
					const workspace = input.workspaceId
						? getWorkspace(input.workspaceId)
						: null;
					const cwd = workspace
						? (getWorkspacePath(workspace) ?? undefined)
						: undefined;
					const resolved = resolvePath(input.path, cwd);
					try {
						const stats = await fs.promises.stat(resolved);
						return {
							isDirectory: stats.isDirectory(),
							resolvedPath: resolved,
						};
					} catch {
						return null;
					}
				}),
			),

		openFileInEditor: publicProcedure
			.input(
				z.object({
					path: z.string(),
					line: z.number().optional(),
					column: z.number().optional(),
					/**
					 * Absolute workspace worktree path. Required when `path` is
					 * relative; ignored when `path` is already absolute. Using the
					 * workspace's worktreePath (rather than an arbitrary cwd) means
					 * relative diff/tree paths always resolve against the workspace
					 * the user is in, never Electron's process cwd.
					 */
					worktreePath: z.string().optional(),
					projectId: z.string().optional(),
					/**
					 * Explicit app override from the caller (e.g. the v2 CMD+O
					 * choice stored client-side in tanstack-db). When provided,
					 * bypasses the server-side `resolveDefaultEditor` lookup -
					 * which only knows about v1 localDb tables and would
					 * otherwise return a stale global default for v2 projects.
					 */
					app: ExternalAppSchema.optional(),
				}),
			)
			.mutation(({ input }) =>
				withResolveGuard(async () => {
					const filePath = resolvePath(input.path, input.worktreePath);
					const app = input.app ?? resolveDefaultEditor(input.projectId);

					if (!app) {
						// No preferred editor configured yet.
						// Fall back to OS default file handler so Cmd/Ctrl+click still works
						// even when Cursor (or any specific editor) isn't installed.
						await shell.openPath(filePath);
						return;
					}

					await openPathInApp(filePath, app);
				}),
			),
	});
};

export type ExternalRouter = ReturnType<typeof createExternalRouter>;
