import { workspaces, worktrees } from "@odin/local-db";
import { TRPCError } from "@trpc/server";
import { observable } from "@trpc/server/observable";
import { eq } from "drizzle-orm";
import { appState } from "main/lib/app-state";
import { claudeModelNames } from "main/lib/claude-models";
import { localDb } from "main/lib/local-db";
import { restartDaemon as restartDaemonShared } from "main/lib/terminal";
import {
	isTerminalAttachCanceledError,
	TERMINAL_ATTACH_CANCELED_MESSAGE,
	TERMINAL_SESSION_KILLED_MESSAGE,
	TerminalKilledError,
} from "main/lib/terminal/errors";
import { getTerminalHostClient } from "main/lib/terminal-host/client";
import { getWorkspaceRuntimeRegistry } from "main/lib/workspace-runtime";
import { z } from "zod";
import { publicProcedure, router } from "../..";
import { activeProfileId } from "../odin-config";
import { assertWorkspaceUsable } from "../workspaces/utils/usability";
import { awsSsoLogin } from "./aws-sso";
import { historySearch } from "./history-search";
import { localRunSize, readLocalRun, startLocalRun } from "./local-run";
import { resolveTerminalThemeType } from "./theme-type";
import { getWorkspaceTerminalContext, resolveCwd } from "./utils";

const DEBUG_TERMINAL = process.env.ODIN_TERMINAL_DEBUG === "1";
const logger = console;
let createOrAttachCallCounter = 0;

const SAFE_ID = z
	.string()
	.min(1)
	.refine(
		(value) =>
			!value.includes("/") && !value.includes("\\") && !value.includes(".."),
		{ message: "Invalid id" },
	);

/**
 * Terminal router using daemon-backed terminal runtime
 * Sessions are keyed by paneId and linked to workspaces for cwd resolution
 *
 * Environment variables set for terminal sessions:
 * - PATH: Prepends ~/.odin/bin so wrapper scripts intercept agent commands
 * - ODIN_PANE_ID: The pane ID (used by notification hooks, session key)
 * - ODIN_TAB_ID: The tab ID (parent of pane, used by notification hooks)
 * - ODIN_WORKSPACE_ID: The workspace ID (used by notification hooks)
 * - ODIN_WORKSPACE_NAME: The workspace name (used by setup/teardown scripts)
 * - ODIN_WORKSPACE_PATH: The worktree path (used by setup/teardown scripts)
 * - ODIN_ROOT_PATH: The main repo path (used by setup/teardown scripts)
 * - ODIN_PORT: The hooks server port for agent completion notifications
 */
export const createTerminalRouter = () => {
	const registry = getWorkspaceRuntimeRegistry();
	const terminal = registry.getDefault().terminal;
	if (DEBUG_TERMINAL) {
		console.log(
			"[Terminal Router] Using terminal runtime, capabilities:",
			terminal.capabilities,
		);
	}

	return router({
		createOrAttach: publicProcedure
			.input(
				z.object({
					paneId: SAFE_ID,
					requestId: z.string().min(1).optional(),
					joinPending: z.boolean().optional(),
					tabId: z.string(),
					workspaceId: SAFE_ID,
					cols: z.number().optional(),
					rows: z.number().optional(),
					cwd: z.string().optional(),
					command: z.string().trim().min(1).optional(),
					skipColdRestore: z.boolean().optional(),
					allowKilled: z.boolean().optional(),
					themeType: z.enum(["dark", "light"]).optional(),
				}),
			)
			.mutation(async ({ input }) => {
				const callId = ++createOrAttachCallCounter;
				const startedAt = Date.now();
				const {
					paneId,
					requestId,
					joinPending,
					tabId,
					workspaceId,
					cols,
					rows,
					cwd: cwdOverride,
					command,
					skipColdRestore,
					allowKilled,
					themeType,
				} = input;

				const { workspace, workspacePath, rootPath } =
					getWorkspaceTerminalContext(workspaceId);
				if (workspace?.type === "worktree") {
					assertWorkspaceUsable(workspaceId, workspacePath);
				}
				const cwd = resolveCwd(cwdOverride, workspacePath);

				if (DEBUG_TERMINAL) {
					console.log("[Terminal Router] createOrAttach called:", {
						paneId,
						workspaceId,
						workspacePath,
						cwdOverride,
						resolvedCwd: cwd,
						cols,
						rows,
					});
				}

				const resolvedThemeType = resolveTerminalThemeType({
					requestedThemeType: themeType,
					persistedThemeState: appState.data.themeState,
				});

				try {
					const result = await terminal.createOrAttach({
						paneId,
						requestId,
						joinPending,
						tabId,
						workspaceId,
						workspaceName: workspace?.name,
						workspacePath,
						rootPath,
						cwd,
						cols,
						rows,
						command,
						skipColdRestore: skipColdRestore || !!command,
						allowKilled,
						themeType: resolvedThemeType,
					});

					if (DEBUG_TERMINAL) {
						console.log("[Terminal Router] createOrAttach result:", {
							callId,
							paneId,
							isNew: result.isNew,
							wasRecovered: result.wasRecovered,
							durationMs: Date.now() - startedAt,
						});
					}

					return {
						paneId,
						isNew: result.isNew,
						scrollback: result.scrollback,
						wasRecovered: result.wasRecovered,
						// Cold restore fields (for reboot recovery)
						isColdRestore: result.isColdRestore,
						previousCwd: result.previousCwd,
						// Include snapshot for daemon mode (renderer can use for rehydration)
						snapshot: result.snapshot,
					};
				} catch (error) {
					const isKilledError =
						error instanceof TerminalKilledError ||
						(error instanceof Error &&
							error.message === TERMINAL_SESSION_KILLED_MESSAGE);
					const isAttachCanceled = isTerminalAttachCanceledError(error);
					if (isKilledError) {
						if (DEBUG_TERMINAL) {
							console.warn(
								"[Terminal Router] createOrAttach blocked (killed):",
								{
									paneId,
									workspaceId,
								},
							);
						}
						throw new TRPCError({
							code: "BAD_REQUEST",
							message: TERMINAL_SESSION_KILLED_MESSAGE,
						});
					}
					if (isAttachCanceled) {
						throw new TRPCError({
							code: "BAD_REQUEST",
							message: TERMINAL_ATTACH_CANCELED_MESSAGE,
						});
					}
					if (DEBUG_TERMINAL) {
						console.warn("[Terminal Router] createOrAttach failed:", {
							callId,
							paneId,
							durationMs: Date.now() - startedAt,
							error: error instanceof Error ? error.message : String(error),
						});
					}
					console.error("[Terminal Router] createOrAttach ERROR:", error);
					throw error;
				}
			}),

		cancelCreateOrAttach: publicProcedure
			.input(
				z.object({
					paneId: SAFE_ID,
					requestId: z.string().min(1),
				}),
			)
			.mutation(({ input }) => {
				terminal.cancelCreateOrAttach(input);
				return { success: true };
			}),

		/** Refresh an expired AWS SSO token - Claude on Bedrock stops on one. */
		awsSsoLogin: publicProcedure.mutation(() => awsSsoLogin().done),

		/**
		 * Hold a key down in a session - `data` every `everyMs`, like a held
		 * key's repeat - until releaseKey. Timed in main or the daemon, never
		 * in the renderer: Claude's hold-to-talk lets go at a 100ms gap.
		 */
		holdKey: publicProcedure
			.input(
				z.object({
					paneId: z.string(),
					data: z.string().min(1).max(8),
					everyMs: z.number().int().min(10).max(500),
				}),
			)
			.mutation(({ input }) => terminal.holdKey(input)),

		releaseKey: publicProcedure
			.input(z.object({ paneId: z.string() }))
			.mutation(({ input }) => terminal.releaseKey(input)),

		write: publicProcedure
			.input(
				z.object({
					paneId: z.string(),
					data: z.string(),
					throwOnError: z.boolean().optional(),
				}),
			)
			.mutation(async ({ input }) => {
				const shouldThrow = input.throwOnError ?? false;
				try {
					terminal.write(input);
				} catch (error) {
					const message =
						error instanceof Error ? error.message : "Write failed";

					// Emit exit instead of error for deleted sessions to prevent toast floods
					if (message.includes("not found or not alive")) {
						terminal.emit(`exit:${input.paneId}`, 0, 15);
						if (shouldThrow) {
							throw new TRPCError({
								code: "BAD_REQUEST",
								message,
							});
						}
						return;
					}

					terminal.emit(`error:${input.paneId}`, {
						error: message,
						code: "WRITE_FAILED",
					});
					if (shouldThrow) {
						throw new TRPCError({
							code: "INTERNAL_SERVER_ERROR",
							message,
						});
					}
				}
			}),

		ackColdRestore: publicProcedure
			.input(z.object({ paneId: z.string() }))
			.mutation(({ input }) => {
				terminal.ackColdRestore(input.paneId);
			}),

		resize: publicProcedure
			.input(
				z.object({
					paneId: z.string(),
					cols: z.number(),
					rows: z.number(),
					seq: z.number().optional(),
				}),
			)
			.mutation(async ({ input }) => {
				terminal.resize(input);
			}),

		signal: publicProcedure
			.input(
				z.object({
					paneId: z.string(),
					signal: z.string().optional(),
				}),
			)
			.mutation(async ({ input }) => {
				terminal.signal(input);
			}),

		kill: publicProcedure
			.input(
				z.object({
					paneId: z.string(),
					// Who asked, written to ~/.odin/daemon.log with the kill.
					source: z.string().optional(),
				}),
			)
			.mutation(async ({ input }) => {
				await terminal.kill(input);
			}),

		detach: publicProcedure
			.input(
				z.object({
					paneId: z.string(),
				}),
			)
			.mutation(async ({ input }) => {
				terminal.detach(input);
			}),

		clearScrollback: publicProcedure
			.input(
				z.object({
					paneId: z.string(),
				}),
			)
			.mutation(async ({ input }) => {
				await terminal.clearScrollback(input);
			}),

		// Odin fork: what the TUI shows right now, so the chat view can mirror
		// a menu that never reaches the transcript.
		readScreen: publicProcedure
			.input(z.object({ paneId: z.string() }))
			.query(async ({ input }) => ({
				text: await terminal.readScreen(input),
			})),

		// Odin fork: "Opus 5.6" for `opus`, as Claude's own /model menu names it.
		claudeModelNames: publicProcedure.query(claudeModelNames),

		// Odin fork: a `!local` command for the session's Shell that keeps its
		// output, and that output once it ends, for the board to hand Claude.
		startLocalRun: publicProcedure
			.input(
				z.object({
					command: z.string().min(1),
					unattended: z.boolean().optional(),
				}),
			)
			.mutation(({ input }) =>
				startLocalRun(input.command, undefined, input.unattended),
			),

		// Odin fork: which sessions are in Autopilot, for the guard on their own
		// tool calls (main/lib/gsd-guard.ts). The renderer sends it on every change.
		setGsdPanes: publicProcedure
			.input(
				z.object({
					paneIds: z.array(z.string()).max(1000),
					// What Autopilot means, with the limits set in Settings.
					brief: z.string().max(10_000).optional(),
				}),
			)
			.mutation(async ({ input }) => {
				const { setGsdPanes } = await import("main/lib/gsd-guard");
				setGsdPanes(input.paneIds, input.brief);
			}),

		// Odin fork: what is on screen as you ask the raven, for his next prompt
		// (main/lib/crow-note.ts).
		setCrowNote: publicProcedure
			.input(z.object({ paneId: SAFE_ID, note: z.string().max(10_000) }))
			.mutation(async ({ input }) => {
				const { setCrowNote } = await import("main/lib/crow-note");
				setCrowNote(input.paneId, input.note);
			}),

		// Odin fork: Autopilot's reviewer - a second model says which of the
		// commands Odin is about to run by itself must wait for you instead.
		judgeGsdCommands: publicProcedure
			.input(
				z.object({
					commands: z.array(z.string().min(1).max(20_000)).min(1).max(50),
					allow: z.object({
						merge: z.boolean(),
						destructive: z.boolean(),
						sensitive: z.boolean(),
					}),
					reply: z.string(),
					// Your own latest messages: the only place an approval can come from.
					said: z.array(z.string()).max(10).default([]),
					// Why your limits hold each command, null for one they don't.
					held: z.array(z.string().nullable()).max(50).default([]),
				}),
			)
			.mutation(async ({ input }) => {
				const { judgeGsdCommands } = await import("main/lib/gsd-judge");
				return judgeGsdCommands(input.commands, input.allow, input.reply, {
					said: input.said,
					held: input.held,
				});
			}),

		localRunResult: publicProcedure
			.input(
				z.object({ id: z.string().uuid(), stopped: z.boolean().optional() }),
			)
			.query(({ input }) => readLocalRun(input.id, undefined, input.stopped)),

		localRunSize: publicProcedure
			.input(z.object({ id: z.string().uuid() }))
			.query(({ input }) => localRunSize(input.id)),

		listDaemonSessions: publicProcedure.query(async () => {
			const { sessions } = await terminal.management.listSessions();
			return { sessions };
		}),

		// Odin fork: read a pane's persisted scrollback (survives daemon death /
		// app restart) so the board can show the transcript of a session whose
		// PTY is gone - killed or from a previous run.
		readHistory: publicProcedure
			.input(
				z.object({
					paneId: z.string(),
					workspaceId: z.string(),
					// Tail only (bytes) - the board polls this to read live state.
					tailBytes: z.number().int().positive().optional(),
				}),
			)
			.query(async ({ input }) => {
				const { HistoryReader } = await import("main/lib/terminal-history");
				const reader = new HistoryReader(input.workspaceId, input.paneId);
				if (input.tailBytes) {
					const tail = await reader.readScrollbackTail(input.tailBytes);
					// `size` lets a poller tell "still writing" from "stopped".
					return { scrollback: tail?.text ?? null, size: tail?.size ?? 0 };
				}
				const scrollback = await reader.readScrollback();
				return { scrollback, size: scrollback?.length ?? 0 };
			}),

		/**
		 * Odin fork: find the Claude Code conversation id for a session we didn't
		 * launch with --session-id (i.e. any session started before that landed).
		 * Claude stores transcripts at ~/.claude/projects/<cwd-slug>/<id>.jsonl -
		 * pick the newest whose content contains `marker` (the task's prompt/
		 * title), else the newest in that directory.
		 */
		findClaudeSession: publicProcedure
			.input(
				z.object({ cwd: z.string().min(1), marker: z.string().optional() }),
			)
			.query(async ({ input }) => {
				// Async reads: this can read 40 whole transcripts, MBs each, and
				// sync calls froze every other electronTrpc call meanwhile.
				const { readdir, stat, readFile } = await import("node:fs/promises");
				const { join } = await import("node:path");
				const { homedir } = await import("node:os");
				// Claude slugifies the cwd: every "/" and "." becomes "-".
				const dir = join(
					homedir(),
					".claude",
					"projects",
					input.cwd.replace(/[/.]/g, "-"),
				);
				const names = await readdir(dir).catch(() => null);
				if (!names) return { sessionId: null };
				const idOf = (file: string) => file.replace(/\.jsonl$/, "");
				const files = (
					await Promise.all(
						names
							.filter((file) => file.endsWith(".jsonl"))
							.map(async (file) => {
								const path = join(dir, file);
								const mtime = await stat(path).then(
									(s) => s.mtimeMs,
									() => null,
								);
								return mtime === null ? [] : [{ file, path, mtime }];
							}),
					)
				)
					.flat()
					.sort((a, b) => b.mtime - a.mtime);
				if (files.length === 0) return { sessionId: null };
				if (input.marker) {
					for (const candidate of files.slice(0, 40)) {
						try {
							if (
								(await readFile(candidate.path, "utf-8")).includes(input.marker)
							) {
								return { sessionId: idOf(candidate.file) };
							}
						} catch {
							// unreadable transcript - try the next one
						}
					}
				}
				return { sessionId: idOf(files[0].file) };
			}),

		/**
		 * Odin fork: keyword search over Claude Code's own transcripts, so an old
		 * session can be found by what was said in it - the board's card titles
		 * ("Work on Odin", twenty times over) can't do that. Empty query = browse
		 * the newest sessions.
		 *
		 * Who asked is joined in from Odin's own records (see sessionPeople), so
		 * a name finds the sessions that came from that person's Slack message,
		 * ticket or PR - the name is in none of those transcripts. Only one
		 * profile's sessions are listed, so work and personal history stay apart.
		 */
		searchClaudeSessions: publicProcedure
			.input(
				z.object({
					query: z.string().default(""),
					limit: z.number().int().positive().max(100).default(40),
					cursor: z.number().int().nonnegative().nullish(),
					/** The profile whose sessions to list; the active one if unset. In
					 *  the input so a profile switch is a new query, not a cached one. */
					profileId: z.string().optional(),
				}),
			)
			.query(async ({ input }) =>
				historySearch({
					query: input.query,
					limit: input.limit,
					cursor: input.cursor ?? 0,
					profileId: input.profileId,
				}),
			),

		/**
		 * The conversation behind a session, as readable prose turns. `project` is
		 * optional: a board pane knows the conversation id it launched with but not
		 * the directory Claude filed it under, so the id alone has to be enough.
		 */
		/**
		 * Library's artifacts and Notion pages: every one a session of this
		 * profile published or named - see `libraryLinks`.
		 */
		libraryLinks: publicProcedure.query(async () => {
			const { libraryLinks } = await import("main/lib/claude-sessions");
			const { profileHistory } = await import("./session-people");
			const { linkTitles, namesOnlySite } = await import(
				"main/lib/link-titles"
			);
			const { includes } = profileHistory(activeProfileId());
			const links = await libraryLinks({ includes });
			// A link nothing named gets its page's own name, once Odin has read it.
			const titles = linkTitles(
				links
					.filter((link) => link.kind === "link" && !link.title)
					.map((link) => link.url),
			);
			return links.map((link) => {
				if (link.title) return link;
				const page = titles.get(link.url) ?? "";
				// What the message that shared it said beats a page named only by its site.
				const title =
					page && !(link.said && namesOnlySite(page, link.url))
						? page
						: (link.said ?? "");
				return { ...link, title };
			});
		}),

		/** Library's claude.ai artifacts: the list "Refresh from claude.ai" last wrote. */
		accountArtifacts: publicProcedure.query(async () => {
			const { accountArtifacts } = await import("main/lib/claude-sessions");
			return accountArtifacts();
		}),

		readClaudeTranscript: publicProcedure
			.input(
				z.object({ project: z.string().optional(), sessionId: z.string() }),
			)
			.query(async ({ input }) => {
				const { readTranscript } = await import("main/lib/claude-sessions");
				return readTranscript(input);
			}),

		/**
		 * The subagents a conversation launched (the Agent tool) and where each
		 * one stands, read off the parent's transcript - see `readSubagents`.
		 * Incremental and cached on the file's size and mtime, so the drawer can
		 * poll it every couple of seconds while an agent is out.
		 */
		claudeSubagents: publicProcedure
			.input(z.object({ sessionId: z.string() }))
			.query(async ({ input }) => {
				const { readSubagents } = await import("main/lib/claude-sessions");
				return readSubagents(input);
			}),

		/** The `/loop` still armed in a conversation, if any - see `sessionLoop`. */
		claudeLoop: publicProcedure
			.input(z.object({ sessionId: z.string() }))
			.query(async ({ input }) => {
				const { sessionLoop } = await import("main/lib/claude-sessions");
				return sessionLoop(input.sessionId);
			}),

		/**
		 * A written brief of a session - goal, status, what it wants from you -
		 * produced by `claude -p` over the transcript. Cached on the transcript's
		 * mtime in the main process, so polling an idle session is a stat.
		 */
		summarizeClaudeSession: publicProcedure
			// `settled`: the session stopped, so its final brief is written now.
			.input(
				z.object({ sessionId: z.string(), settled: z.boolean().optional() }),
			)
			.query(async ({ input }) => {
				const { writeBrief } = await import("main/lib/claude-sessions");
				return writeBrief(input);
			}),

		/** The brief as last written, however old: no model call, so no wait. */
		lastClaudeSessionBrief: publicProcedure
			.input(z.object({ sessionId: z.string() }))
			.query(async ({ input }) => {
				const { cachedBriefs } = await import("main/lib/claude-sessions");
				return (await cachedBriefs()).get(input.sessionId) ?? null;
			}),

		/**
		 * Odin fork: OPEN / MERGED / CLOSED for the PR links the brief found in a
		 * transcript. Keyed by url so the panel can look each one up.
		 */
		/** Odin fork: each live shell's real cwd, by pid (see shell-cwd.ts). */
		shellCwds: publicProcedure
			.input(z.object({ pids: z.array(z.number().int().positive()).max(500) }))
			.query(async ({ input }) => {
				const { shellCwds } = await import("./shell-cwd");
				return shellCwds(input.pids);
			}),

		pullRequestStates: publicProcedure
			.input(z.object({ urls: z.array(z.string().url()).max(200) }))
			.query(async ({ input }) => {
				const { sharedPullRequestState } = await import("./pr-state");
				const states = await Promise.all(
					input.urls.map((url) => sharedPullRequestState(url)),
				);
				return Object.fromEntries(
					input.urls.map((url, index) => [url, states[index]]),
				);
			}),

		/**
		 * Odin fork: a PR's failed checks with their logs, for the message that
		 * wakes its session when CI turns red.
		 */
		failedChecks: publicProcedure
			.input(z.object({ url: z.string().url() }))
			.query(async ({ input }) => {
				const { failedChecks } = await import("./ci-failures");
				return failedChecks(input.url);
			}),

		/**
		 * Odin fork: why a PR's checks failed, in one sentence from their logs,
		 * for Today's action item on a PR that can't merge.
		 */
		ciFailureReason: publicProcedure
			.input(z.object({ url: z.string().url(), sha: z.string().nullish() }))
			.query(async ({ input }) => {
				const { failureReason } = await import("./ci-failures");
				return failureReason(input.url, input.sha).catch(() => null);
			}),

		/**
		 * Odin fork: close a PR from the brief's right-click. Resolves to why
		 * when it couldn't; the caller refetches the states so the chip flips.
		 */
		closePullRequest: publicProcedure
			.input(z.object({ url: z.string().url() }))
			.mutation(async ({ input }) => {
				const { closePullRequest } = await import("./pr-state");
				return closePullRequest(input.url);
			}),

		/**
		 * Write briefs for the board's sessions in the background, so opening a
		 * card shows one immediately instead of starting a 15s model call. Returns
		 * at once; the queue drains one session at a time.
		 */
		warmClaudeSessionBriefs: publicProcedure
			.input(
				z.object({
					sessionIds: z.array(z.string()).max(500),
					/** The ones that stopped working - written now, unthrottled. */
					settled: z.array(z.string()).max(500).optional(),
				}),
			)
			.mutation(async ({ input }) => {
				const { warmBriefs } = await import("main/lib/claude-sessions");
				return warmBriefs(input.sessionIds, {}, input.settled);
			}),

		/**
		 * The Today overview's plain words: the open sessions grouped into tasks,
		 * each with what it is and where it stands, and a paragraph over all
		 * of it, written from the cached briefs by `claude -p`.
		 */
		todayOverviewLines: publicProcedure
			.input(
				z.object({
					items: z
						.array(
							z.object({
								key: z.string(),
								sessionId: z.string().nullable(),
								title: z.string(),
								group: z.string(),
								due: z.string().nullable(),
								priority: z.string().nullable(),
								waitingOn: z.string().nullable(),
								from: z.string().nullable().optional(),
								blocked: z.string().nullable().optional(),
							}),
						)
						.max(200),
					/** Bumped by Refresh: a new answer, not the cached one. */
					refresh: z.number().optional(),
				}),
			)
			.query(async ({ input }) => {
				const { writeTodayLines } = await import("main/lib/today-overview");
				return writeTodayLines(input.items, { fresh: !!input.refresh });
			}),

		/**
		 * A meeting's prep for Today, written by itself (no session): the kept
		 * one while fresh, else written now from the agenda, your sessions'
		 * briefs, related tasks, recent Slack and Gmail and last time's prep.
		 */
		meetingPrep: publicProcedure
			.input(
				z.object({
					id: z.string(),
					title: z.string(),
					start: z.number(),
					details: z.string(),
					people: z.array(z.string()).max(100),
					sessions: z
						.array(z.object({ sessionId: z.string(), title: z.string() }))
						.max(200),
					tasks: z.array(z.string()).max(50),
				}),
			)
			.query(async ({ input }) => {
				const { meetingPrep } = await import("main/lib/meeting-prep");
				return meetingPrep(input);
			}),

		/** Your standing instructions for a meeting's prep, kept by its title. */
		meetingPrepNote: publicProcedure
			.input(z.object({ title: z.string() }))
			.query(async ({ input }) => {
				const { prepNote } = await import("main/lib/meeting-prep");
				return prepNote(input.title);
			}),

		setMeetingPrepNote: publicProcedure
			.input(z.object({ title: z.string(), text: z.string().max(3000) }))
			.mutation(async ({ input }) => {
				const { setPrepNote } = await import("main/lib/meeting-prep");
				await setPrepNote(input.title, input.text);
			}),

		/** The last Today write-up that finished, for a page whose own ask is still out. */
		todayLatestLines: publicProcedure.query(async () => {
			const { latestTodayLines } = await import("main/lib/today-overview");
			return latestTodayLines();
		}),

		/** Each session's goal from its cached brief - Today's line on what a task is about. */
		todaySessionGoals: publicProcedure
			.input(z.object({ sessionIds: z.array(z.string()).max(200) }))
			.query(async ({ input }) => {
				const { todayGoals } = await import("main/lib/today-overview");
				return todayGoals(input.sessionIds);
			}),

		killAllDaemonSessions: publicProcedure.mutation(async () => {
			const client = getTerminalHostClient();
			const before = await terminal.management.listSessions();
			const beforeIds = before.sessions.map((s) => s.sessionId);
			console.log(
				"[killAllDaemonSessions] Before kill:",
				beforeIds.length,
				"sessions",
				beforeIds,
			);

			if (beforeIds.length > 0) {
				const results = await Promise.allSettled(
					beforeIds.map((paneId) =>
						terminal.kill({ paneId, source: "killAllDaemonSessions" }),
					),
				);
				for (const [index, result] of results.entries()) {
					if (result.status === "rejected") {
						const paneId = beforeIds[index];
						logger.error(
							`[killAllDaemonSessions] terminal.kill failed for paneId=${paneId}`,
							{
								paneId,
								reason: result.reason,
							},
						);
					}
				}
			}

			// Poll until sessions are actually dead
			const MAX_RETRIES = 10;
			const RETRY_DELAY_MS = 100;
			let remainingCount = before.sessions.length;
			let afterIds: string[] = [];

			for (let i = 0; i < MAX_RETRIES && remainingCount > 0; i++) {
				await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
				const after = await client.listSessions();
				afterIds = after.sessions
					.filter((s) => s.isAlive)
					.map((s) => s.sessionId);
				remainingCount = afterIds.length;

				if (remainingCount > 0) {
					console.log(
						`[killAllDaemonSessions] Retry ${i + 1}/${MAX_RETRIES}: ${remainingCount} sessions still alive`,
						afterIds,
					);
				}
			}

			const killedCount = before.sessions.length - remainingCount;
			console.log(
				"[killAllDaemonSessions] Complete:",
				killedCount,
				"killed,",
				remainingCount,
				"remaining",
				remainingCount > 0 ? afterIds : [],
			);

			return { killedCount, remainingCount };
		}),

		killDaemonSessionsForWorkspace: publicProcedure
			.input(z.object({ workspaceId: z.string() }))
			.mutation(async ({ input }) => {
				const { sessions } = await terminal.management.listSessions();
				const toKill = sessions.filter(
					(session) => session.workspaceId === input.workspaceId,
				);

				if (toKill.length > 0) {
					const paneIds = toKill.map((session) => session.sessionId);
					const results = await Promise.allSettled(
						paneIds.map((paneId) =>
							terminal.kill({
								paneId,
								source: "killDaemonSessionsForWorkspace",
							}),
						),
					);
					for (const [index, result] of results.entries()) {
						if (result.status === "rejected") {
							const paneId = paneIds[index];
							logger.error(
								`[killDaemonSessionsForWorkspace] terminal.kill failed for paneId=${paneId}`,
								{
									paneId,
									workspaceId: input.workspaceId,
									reason: result.reason,
								},
							);
						}
					}
				}

				return { killedCount: toKill.length };
			}),

		clearTerminalHistory: publicProcedure.mutation(async () => {
			await terminal.management.resetHistoryPersistence();
			return { success: true };
		}),

		/** Restart daemon to recover from stuck state. Kills all sessions. */
		restartDaemon: publicProcedure.mutation(async () => {
			return restartDaemonShared();
		}),

		getSession: publicProcedure
			.input(z.string())
			.query(async ({ input: paneId }) => {
				return terminal.getSession(paneId);
			}),

		getWorkspaceCwd: publicProcedure
			.input(z.string())
			.query(({ input: workspaceId }) => {
				const workspace = localDb
					.select()
					.from(workspaces)
					.where(eq(workspaces.id, workspaceId))
					.get();
				if (!workspace) {
					return null;
				}

				if (!workspace.worktreeId) {
					return null;
				}

				const worktree = localDb
					.select()
					.from(worktrees)
					.where(eq(worktrees.id, workspace.worktreeId))
					.get();
				return worktree?.path ?? null;
			}),

		stream: publicProcedure
			.input(z.string())
			.subscription(({ input: paneId }) => {
				return observable<
					| { type: "data"; data: string }
					| {
							type: "exit";
							exitCode: number;
							signal?: number;
							reason?: "killed" | "exited" | "error";
					  }
					| { type: "disconnect"; reason: string }
					| { type: "error"; error: string; code?: string }
				>((emit) => {
					if (DEBUG_TERMINAL) {
						console.log(`[Terminal Stream] Subscribe: ${paneId}`);
					}

					let firstDataReceived = false;

					const onData = (data: string) => {
						if (DEBUG_TERMINAL && !firstDataReceived) {
							firstDataReceived = true;
							console.log(
								`[Terminal Stream] First data for ${paneId}: ${data.length} bytes`,
							);
						}
						emit.next({ type: "data", data });
					};

					const onExit = (
						exitCode: number,
						signal?: number,
						reason?: "killed" | "exited" | "error",
					) => {
						// Don't emit.complete() - paneId is reused across restarts, completion would strand listeners
						emit.next({ type: "exit", exitCode, signal, reason });
					};

					const onDisconnect = (reason: string) => {
						emit.next({ type: "disconnect", reason });
					};

					const onError = (payload: { error: string; code?: string }) => {
						emit.next({
							type: "error",
							error: payload.error,
							code: payload.code,
						});
					};

					terminal.on(`data:${paneId}`, onData);
					terminal.on(`exit:${paneId}`, onExit);
					terminal.on(`disconnect:${paneId}`, onDisconnect);
					terminal.on(`error:${paneId}`, onError);

					return () => {
						if (DEBUG_TERMINAL) {
							console.log(`[Terminal Stream] Unsubscribe: ${paneId}`);
						}
						terminal.off(`data:${paneId}`, onData);
						terminal.off(`exit:${paneId}`, onExit);
						terminal.off(`disconnect:${paneId}`, onDisconnect);
						terminal.off(`error:${paneId}`, onError);
					};
				});
			}),
	});
};
