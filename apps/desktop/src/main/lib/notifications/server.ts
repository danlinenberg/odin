import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import express from "express";
import { readOdinConfig } from "lib/trpc/routers/odin-config";
import { awsSsoLogin } from "lib/trpc/routers/terminal/aws-sso";
import { NOTIFICATION_EVENTS, PROTOCOL_SCHEME } from "shared/constants";
import { env } from "shared/env.shared";
import { parseHostLoad } from "shared/host-load";
import type {
	AgentLifecycleEvent,
	OdinActionRequest,
	RunInShellRequest,
} from "shared/notification-types";
import { sessionStartOutput } from "../agent-setup/notify-hook";
import { callProcedure, clip, listProcedures } from "../odin-api";
import { callService, fetchFile, readLink } from "../read-link";
import { recordHostLoad } from "../remote-host/host-load";
import type { HostConnector } from "../remote-host/host-service";
import { hostTokens, hostTunnelSecret } from "../remote-host/host-tokens";
import { redeemTicket } from "../remote-host/session";
import { createSessionWorktree, whyNoWorktree } from "../session-worktree";
import { HOOK_PROTOCOL_VERSION } from "../terminal/env";
import { mapEventType } from "./map-event-type";
import { resolvePaneId } from "./resolve-pane-id";
import { TUNNEL_HEADER, tunnelSecretMatches } from "./tunnel-secret";

// Re-export types for backwards compatibility
export type {
	AgentLifecycleEvent,
	NotificationIds,
} from "shared/notification-types";
export { resolvePaneId } from "./resolve-pane-id";

/**
 * The environment this server is running in.
 * Used to validate incoming hook requests and detect cross-environment issues.
 */
const SERVER_ENV =
	env.NODE_ENV === "development" ? "development" : "production";
const debugHooksOverride = process.env.ODIN_DEBUG_HOOKS?.trim();
const DEBUG_HOOKS_ENABLED =
	debugHooksOverride === undefined
		? SERVER_ENV === "development"
		: !/^(0|false)$/i.test(debugHooksOverride);

/**
 * Broadcasts normalized agent lifecycle events from the local hook server.
 */
export const notificationsEmitter = new EventEmitter();

const app = express();

// Parse JSON request bodies. /github/attach parses its own, with room for
// screenshots: this one's 100kb default would refuse them first.
const json = express.json();
app.use((req, res, next) =>
	req.path === "/github/attach" || req.path === "/gsd/guard"
		? next()
		: json(req, res, next),
);

// CORS
app.use((req, res, next) => {
	res.setHeader("Access-Control-Allow-Origin", "*");
	res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
	if (req.method === "OPTIONS") {
		return res.status(200).end();
	}
	next();
});

// Agent lifecycle hook
app.get("/hook/complete", (req, res) => {
	const {
		paneId,
		tabId,
		workspaceId,
		sessionId,
		terminalId,
		hookSessionId,
		resourceId,
		eventType,
		env: clientEnv,
		version,
	} = req.query;

	// Environment validation: detect dev/prod cross-talk
	// We still return success to not block the agent, but log a warning
	if (clientEnv && clientEnv !== SERVER_ENV) {
		console.warn(
			`[notifications] Environment mismatch: received ${clientEnv} request on ${SERVER_ENV} server. ` +
				`This may indicate a stale hook or misconfigured terminal. Ignoring request.`,
		);
		return res.json({ success: true, ignored: true, reason: "env_mismatch" });
	}

	// Log version for debugging (helpful when troubleshooting hook issues)
	if (version && version !== HOOK_PROTOCOL_VERSION) {
		console.log(
			`[notifications] Received hook v${version} request (server expects v${HOOK_PROTOCOL_VERSION})`,
		);
	}

	const mappedEventType = mapEventType(eventType as string | undefined);

	// Unknown or missing eventType: return success but don't process
	// This ensures forward compatibility and doesn't block the agent
	if (!mappedEventType) {
		if (eventType) {
			console.log("[notifications] Ignoring unknown eventType:", eventType);
		}
		return res.json({ success: true, ignored: true });
	}

	const resolvedPaneId = resolvePaneId(
		paneId as string | undefined,
		tabId as string | undefined,
		workspaceId as string | undefined,
		sessionId as string | undefined,
	);

	const event: AgentLifecycleEvent = {
		paneId: resolvedPaneId,
		tabId: tabId as string | undefined,
		workspaceId: workspaceId as string | undefined,
		terminalId: terminalId as string | undefined,
		eventType: mappedEventType,
	};

	if (DEBUG_HOOKS_ENABLED) {
		console.log("[notifications] hook event received", {
			eventType,
			mappedEventType,
			paneId: paneId as string | undefined,
			tabId: tabId as string | undefined,
			workspaceId: workspaceId as string | undefined,
			sessionId: sessionId as string | undefined,
			terminalId: terminalId as string | undefined,
			hookSessionId: hookSessionId as string | undefined,
			resourceId: resourceId as string | undefined,
			resolvedPaneId,
		});
	}

	notificationsEmitter.emit(NOTIFICATION_EVENTS.AGENT_LIFECYCLE, event);

	res.json({ success: true, paneId: resolvedPaneId, tabId });
});

/**
 * An agent hands Odin something to run where you can watch it - the app from
 * a worktree, a dev server - and it runs in that session's Shell pane, not in
 * a subagent or background Bash you never see.
 *
 * `curl -sf http://127.0.0.1:$ODIN_PORT/shell/run --data-urlencode paneId=$ODIN_PANE_ID --data-urlencode "command=…"`
 *
 * This runs commands, and the CORS above lets any web page reach this port, so
 * it takes POST only and refuses anything a browser sent: browsers stamp an
 * Origin on every cross-site POST, curl never does.
 */
/** A named Shell's tab label: short and plain. */
const SHELL_NAME = /^[\w.-]{1,32}$/;

app.post("/shell/run", express.urlencoded({ extended: false }), (req, res) => {
	if (req.headers.origin) {
		return res.status(403).send("Not from a browser.\n");
	}
	const { paneId, command, name } = req.body ?? {};
	if (
		typeof paneId !== "string" ||
		!paneId ||
		typeof command !== "string" ||
		!command.trim()
	) {
		return res.status(400).send("Need paneId and command.\n");
	}
	if (name !== undefined && !SHELL_NAME.test(String(name))) {
		return res
			.status(400)
			.send("A name is 1-32 letters, digits, dots, dashes or underscores.\n");
	}
	const request: RunInShellRequest = name
		? { paneId, command, name: String(name) }
		: { paneId, command };
	if (!notificationsEmitter.emit(NOTIFICATION_EVENTS.RUN_IN_SHELL, request)) {
		return res.status(503).send("Odin's window isn't open.\n");
	}
	res.send("Running in this session's Shell in Odin.\n");
});

/** `/odin` requests waiting on the renderer's answer, by request id. */
const pendingOdinActions = new Map<string, (text: string) => void>();

/** The renderer's answer to an `/odin` request (notifications.odinReply). */
export function replyToOdinAction(id: string, text: string): void {
	pendingOdinActions.get(id)?.(text);
	pendingOdinActions.delete(id);
}

/**
 * The crow drives Odin: list the backlog, start tasks, add one, list the
 * board (crowRule in shared/constants has the calls). The renderer owns that
 * state, so the request goes to it and the response waits for its reply.
 * Changes the board, so browsers are refused like /shell/run.
 */
const ODIN_ACTIONS =
	"Need action: guide, tasks, items, projects, project, start, add, schedule, schedules, sessions, history, tell-parent, tell, night, settings, setting, state, set, run, open, view, done, api, call, service, talk or worktree.\n";

// Autopilot's guard: the PreToolUse hook (GSD_GUARD_HOOK_COMMAND) posts each
// Bash, WebFetch and MCP call here and prints the answer. An empty answer
// lets the call run; a session not in Autopilot always gets one.
// Its own parser: a large MCP call refused at 100kb would fail the hook open.
app.post("/gsd/guard", express.json({ limit: "10mb" }), async (req, res) => {
	if (req.headers.origin) return res.status(403).send("Not from a browser.\n");
	const paneId = typeof req.query.pane === "string" ? req.query.pane : "";
	const body = (req.body ?? {}) as Record<string, unknown>;
	if (!paneId || typeof body.tool_name !== "string") return res.send("");
	// A session that started before the Slack send hook was in Claude's
	// settings still passes here: hold its sends the same way.
	const { SLACK_DENY_RULES, SLACK_SEND_HOOK_DENY } = await import(
		"../agent-setup/slack-tools"
	);
	if (SLACK_DENY_RULES.includes(body.tool_name)) {
		const { sessionMaySendSlack } = await import("../slack-send-panes");
		if (!sessionMaySendSlack(paneId)) return res.send(SLACK_SEND_HOOK_DENY);
	}
	const { guardToolCall } = await import("../gsd-guard");
	res.send(
		await guardToolCall(paneId, {
			tool_name: body.tool_name,
			tool_input: body.tool_input,
			cwd: typeof body.cwd === "string" ? body.cwd : undefined,
		}),
	);
});

// Autopilot's brief: the UserPromptSubmit hook (GSD_BRIEF_HOOK_COMMAND) asks
// for it with each prompt, so it never shows as a message in the chat. A session
// connected with a teammate's agent also reads when to tell it a decision.
app.get("/gsd/brief", async (req, res) => {
	if (req.headers.origin) return res.status(403).send("Not from a browser.\n");
	const paneId = typeof req.query.pane === "string" ? req.query.pane : "";
	if (!paneId) return res.send("");
	const { briefForPrompt } = await import("../gsd-guard");
	const note = await import("main/lib/agent-talk")
		.then(({ decisionNotes }) => decisionNotes(paneId))
		.catch((error) => {
			console.warn("[agent-talk] decision note", error?.message ?? error);
			return "";
		});
	// The raven's: what was on screen when you asked him.
	const { crowNote } = await import("../crow-note");
	res.send(
		briefForPrompt(
			paneId,
			[crowNote(paneId), note].filter(Boolean).join("\n\n"),
		),
	);
});

// The per-session Slack send hook (SLACK_SEND_HOOK_COMMAND) asks whether the
// calling session may send: "yes" lets the call run, anything else blocks it.
app.get("/slack/send-allowed", async (req, res) => {
	if (req.headers.origin) return res.status(403).send("Not from a browser.\n");
	const paneId = typeof req.query.pane === "string" ? req.query.pane : "";
	const { sessionMaySendSlack } = await import("../slack-send-panes");
	res.send(paneId && sessionMaySendSlack(paneId) ? "yes" : "no");
});

// A GET used to 404, and a session read that as "Odin has no such API".
app.get("/odin", (_req, res) => {
	res.send(
		`POST it: curl -sf http://127.0.0.1:$ODIN_PORT/odin --data-urlencode action=guide\n${ODIN_ACTIONS}`,
	);
});

app.post("/odin", express.urlencoded({ extended: false }), async (req, res) => {
	if (req.headers.origin) {
		return res.status(403).send("Not from a browser.\n");
	}
	const { action, ...rest } = req.body ?? {};
	if (typeof action !== "string" || !action) {
		return res.status(400).send(ODIN_ACTIONS);
	}
	// Main's own operations answer here; the board's state is the renderer's.
	if (action === "api") return res.send(`${listProcedures(rest.q ?? "")}\n`);
	if (action === "call")
		return res.send(
			`${await callProcedure(String(rest.path ?? ""), rest.input)}\n`,
		);
	if (action === "service")
		return res.send(
			`${clip(
				await callService(
					String(rest.service ?? ""),
					String(rest.path ?? ""),
					rest.method,
					rest.body,
					rest,
				).catch((error) => `Failed: ${error.message ?? error}`),
			)}\n`,
		);
	if (action === "talk")
		return res.send(
			`${await import("main/lib/agent-talk")
				.then(({ talk }) => talk(rest))
				.catch((error) => `Failed: ${error.message ?? error}`)}\n`,
		);
	if (action === "overlap")
		return res.send(
			`${await import("main/lib/agent-talk/overlap")
				.then(({ overlapAnswer }) => overlapAnswer(rest))
				.catch((error) => `Failed: ${error.message ?? error}`)}\n`,
		);
	// A secret the session needs: you type its value in Odin; the session gets
	// only the answer, its commands the value (session-secrets/scrub.ts).
	if (action === "secret") {
		const { secretNameProblem } = await import("../session-secrets");
		const name = String(rest.name ?? "");
		const pane = String(rest.paneId ?? "");
		if (!pane)
			return res.status(400).send("Need paneId: pass $ODIN_PANE_ID.\n");
		const problem = secretNameProblem(name);
		if (problem) return res.status(400).send(`${problem}\n`);
		const answer = await askRenderer(
			"secret",
			{ paneId: pane, name, why: String(rest.why ?? "") },
			SECRET_WAIT_MS,
		);
		if (answer === undefined)
			return res.status(503).send("Odin's window isn't open.\n");
		return answer === "given"
			? res.send(
					`${name} is set for this session. Use "$${name}" from your next command on (in the command that asked it is still empty); its value shows as [secret ${name}] in their output.\n`,
				)
			: res.send(
					`The user didn't give ${name}. Don't ask again in this turn: say what you need it for and continue without it.\n`,
				);
	}
	if (action === "worktree") {
		if (typeof rest.repo !== "string" || !rest.repo)
			return res.status(400).send("Need repo: the main checkout's path.\n");
		const made = await createSessionWorktree(
			rest.repo,
			String(rest.name ?? ""),
		).catch((error) => `Failed: ${error.message ?? error}`);
		if (typeof made === "string") return res.status(500).send(`${made}\n`);
		if (!made)
			return res.status(400).send(`${await whyNoWorktree(rest.repo)}\n`);
		return res.send(`${made.path}\n`);
	}
	const args = Object.fromEntries(
		Object.entries(rest).filter(
			(entry): entry is [string, string] => typeof entry[1] === "string",
		),
	);
	const text = await askRenderer(action, args);
	if (text === undefined)
		return res.status(503).send("Odin's window isn't open.\n");
	if (text === null) return res.status(504).send("Odin didn't answer.\n");
	res.send(`${text}\n`);
});

/**
 * One board action answered by the renderer, which owns that state - for
 * /odin. undefined: no window to ask; null: no answer.
 */
export async function askRenderer(
	action: string,
	args: Record<string, string>,
	/** How long to wait for the window before the answer is null. */
	waitMs = 30_000,
): Promise<string | null | undefined> {
	const request: OdinActionRequest = { id: randomUUID(), action, args };
	const reply = new Promise<string | null>((resolve) => {
		pendingOdinActions.set(request.id, resolve);
		setTimeout(() => resolve(null), waitMs);
	});
	if (!notificationsEmitter.emit(NOTIFICATION_EVENTS.ODIN_ACTION, request)) {
		pendingOdinActions.delete(request.id);
		return undefined;
	}
	const text = await reply;
	pendingOdinActions.delete(request.id);
	return text;
}

/**
 * A Slack, Jira, GitHub, Notion or ClickUp link as plain text, read with Odin's own
 * connections - so a session reads its source the same way on every machine,
 * whatever MCP servers Claude has (see main/lib/read-link.ts). A thread or
 * ticket is private, so browsers are refused here too.
 *
 * `curl -sfG http://127.0.0.1:$ODIN_PORT/read --data-urlencode url=<link>`
 */
app.get("/read", async (req, res) => {
	if (req.headers.origin) {
		return res.status(403).send("Not from a browser.\n");
	}
	const { url } = req.query;
	if (typeof url !== "string" || !url) {
		return res.status(400).send("Need url.\n");
	}
	try {
		res.send(`${await readLink(url)}\n`);
	} catch (error) {
		res.status(502).send(`${error instanceof Error ? error.message : error}\n`);
	}
});

/**
 * The sessions that worked on the page a browser has open, for the Odin
 * extension for Chrome (resources/chrome-extension): the ids in its URL
 * matched against what each session's MCP calls and links named. Session
 * titles are private, so web pages are refused; only an extension (its
 * `chrome-extension://` origin) or a tool with no origin gets an answer.
 *
 * `curl -sfG http://127.0.0.1:$ODIN_PORT/sessions/for-url --data-urlencode url=<page>`
 */
let forUrlQueue: Promise<unknown> = Promise.resolve();
app.get("/sessions/for-url", async (req, res) => {
	const origin = req.headers.origin;
	if (origin && !origin.startsWith("chrome-extension://")) {
		return res.status(403).send("Not from a web page.\n");
	}
	const { url } = req.query;
	if (typeof url !== "string" || !/^https?:\/\//.test(url)) {
		return res.status(400).send("Need url: the page's http(s) address.\n");
	}
	// No ids in the URL (a home page, a search) means nothing to match, and
	// the keyword fallback would list every session that mentioned a link.
	const { idsInUrl } = await import("../claude-sessions/asset-ids");
	if (idsInUrl(url).length === 0) return res.json({ sessions: [] });
	const { historySearch } = await import(
		"lib/trpc/routers/terminal/history-search"
	);
	// One search at a time: Chrome asks for every tab it loads, and the first
	// search reads each transcript from disk. Run side by side, a burst of tabs
	// reads them all once per tab; in a line, only the first one pays.
	const search = forUrlQueue.then(() =>
		historySearch({ query: url, limit: 10 }),
	);
	forUrlQueue = search.catch(() => undefined);
	const { sessions } = await search;
	res.json({
		sessions: sessions.map((session) => ({
			sessionId: session.sessionId,
			title: session.title,
			updatedAt: session.updatedAt,
			// Task History with this URL searched and the session open.
			open: `${PROTOCOL_SCHEME}://sessions?${new URLSearchParams({
				q: url,
				open: session.sessionId,
			})}`,
		})),
	});
});

/**
 * Opens a session from the extension's list in the Odin that answered, with
 * Task History searched for the page. An `odin://` link would go to
 * whichever Odin macOS registered for it, which is never a dev build.
 */
app.post(
	"/sessions/open",
	express.urlencoded({ extended: false }),
	async (req, res) => {
		const origin = req.headers.origin;
		if (origin && !origin.startsWith("chrome-extension://")) {
			return res.status(403).send("Not from a web page.\n");
		}
		const { id, url } = req.body ?? {};
		if (typeof id !== "string" || !id) {
			return res.status(400).send("Need id: the session to open.\n");
		}
		const { BrowserWindow } = await import("electron");
		const [window] = BrowserWindow.getAllWindows();
		if (!window) return res.status(503).send("No Odin window open.\n");
		if (window.isMinimized()) window.restore();
		window.show();
		window.focus();
		const query = new URLSearchParams({
			q: typeof url === "string" ? url : "",
			open: id,
		});
		window.webContents.send("deep-link-navigate", `/sessions?${query}`);
		res.send("Opened.\n");
	},
);

/**
 * How I write (main/lib/voice-profile.ts), for a session drafting a message I
 * will send. Empty until Odin has seen enough of my Slack messages. A POST
 * with `note=<correction>` records how I corrected a draft's tone.
 */
app.get("/voice", async (req, res) => {
	if (req.headers.origin) {
		return res.status(403).send("Not from a browser.\n");
	}
	const { readVoice, voiceText } = await import("../voice-profile");
	const text = voiceText(await readVoice());
	res.type("text/plain").send(text ? `${text}\n` : "");
});

/**
 * What the SessionStart hook (agent-setup/templates/shell-rule.template.sh)
 * hands a new session: the rules, with my voice guide written in.
 */
app.get("/session-start", async (req, res) => {
	if (req.headers.origin) {
		return res.status(403).send("Not from a browser.\n");
	}
	const { readVoice, voiceText } = await import("../voice-profile");
	res.json(sessionStartOutput(voiceText(await readVoice())));
});

app.post(
	"/voice",
	express.urlencoded({ extended: false }),
	async (req, res) => {
		if (req.headers.origin) {
			return res.status(403).send("Not from a browser.\n");
		}
		const note = req.body?.note ?? req.query.note;
		if (typeof note !== "string" || !note.trim()) {
			return res.status(400).send("Need note.\n");
		}
		const { addVoiceNote } = await import("../voice-profile");
		await addVoiceNote(note);
		res.send("Noted.\n");
	},
);

/** Takes back a correction POST /voice recorded by mistake: `note=<the exact correction>`. */
app.delete(
	"/voice",
	express.urlencoded({ extended: false }),
	async (req, res) => {
		if (req.headers.origin) {
			return res.status(403).send("Not from a browser.\n");
		}
		const note = req.body?.note ?? req.query.note;
		if (typeof note !== "string" || !note.trim()) {
			return res.status(400).send("Need note.\n");
		}
		const { removeVoiceNote } = await import("../voice-profile");
		if (!(await removeVoiceNote(note))) {
			return res.status(404).send("No such correction.\n");
		}
		res.send("Removed.\n");
	},
);

/** A Slack file or Jira attachment a /read lists, downloaded with Odin's token. */
app.get("/file", async (req, res) => {
	if (req.headers.origin) {
		return res.status(403).send("Not from a browser.\n");
	}
	const { url } = req.query;
	const file =
		typeof url === "string" ? await fetchFile(url).catch(() => null) : null;
	if (!file) {
		return res
			.status(502)
			.send(
				"Odin couldn't fetch that file. Reconnect that service in Odin's Settings > Connections to grant file access, then retry.\n",
			);
	}
	res.type(file.headers.get("content-type") ?? "application/octet-stream");
	res.send(Buffer.from(await file.arrayBuffer()));
});

/**
 * A video as one contact-sheet PNG (video-frames.ts), for a session that
 * can't open a video. src is a path here, a remote session's copy on its
 * host, or a Slack or Jira file link; count, from and to (seconds) zoom in.
 */
app.get("/frames", async (req, res) => {
	if (req.headers.origin) {
		return res.status(403).send("Not from a browser.\n");
	}
	const { src, count, from, to } = req.query;
	if (typeof src !== "string" || !src) {
		return res.status(400).send("Need src: a video's path or file link.\n");
	}
	const seconds = (value: unknown) =>
		typeof value === "string" && value.trim() && Number.isFinite(Number(value))
			? Number(value)
			: undefined;
	try {
		const { videoContactSheet } = await import("../video-frames");
		const png = await videoContactSheet(src, {
			count: seconds(count),
			from: seconds(from),
			to: seconds(to),
		});
		res.type("image/png").send(png);
	} catch (error) {
		res
			.status(502)
			.send(`${error instanceof Error ? error.message : String(error)}\n`);
	}
});

const NO_AGENT_PAGE =
	"This session has no page open. Open one with /browser/open first.\n";

/**
 * A session's own hidden page in Odin's browser (agent-browser), so its web
 * work stays off my screen: /browser/open loads `url` in the page of session
 * `pane` and answers `{ url, title }`; /browser/screenshot answers its PNG;
 * /browser/close ends it.
 */
app.post(
	["/browser/open", "/browser/screenshot", "/browser/close"],
	express.urlencoded({ extended: false }),
	async (req, res) => {
		if (req.headers.origin) {
			return res.status(403).send("Not from a browser.\n");
		}
		const { pane, url } = req.body ?? {};
		if (typeof pane !== "string" || !pane) {
			return res.status(400).send("Need pane.\n");
		}
		const { agentPage, agentUrl, closeAgentPage, openAgentPage } = await import(
			"../browser/agent-browser"
		);
		try {
			if (req.path === "/browser/close") {
				closeAgentPage(pane);
				return res.json({ closed: true });
			}
			if (req.path === "/browser/open") {
				const target = agentUrl(url);
				if (!target) return res.status(400).send("Need an http(s) url.\n");
				return res.json(await openAgentPage(pane, target));
			}
			const page = agentPage(pane);
			if (!page) return res.status(404).send(NO_AGENT_PAGE);
			res.type("image/png").send((await page.capturePage()).toPNG());
		} catch (error) {
			res
				.status(502)
				.send(`${error instanceof Error ? error.message : String(error)}\n`);
		}
	},
);

/**
 * Runs `code` in a page of Odin's browser, as that page, and answers
 * `{ result }` with what the code returns (awaited). With `pane`: the
 * session's own hidden page. With `origin`: the Odin browser tab open on it -
 * for a call that needs my login there, such as an admin API whose token the
 * page keeps.
 */
app.post(
	"/browser/eval",
	express.urlencoded({ extended: false }),
	async (req, res) => {
		if (req.headers.origin) {
			return res.status(403).send("Not from a browser.\n");
		}
		const { origin, pane, code } = req.body ?? {};
		const target = typeof pane === "string" && pane ? pane : origin;
		if (
			typeof target !== "string" ||
			!target ||
			typeof code !== "string" ||
			!code
		) {
			return res.status(400).send("Need code, and pane or origin.\n");
		}
		let page: Electron.WebContents | null;
		if (target === pane) {
			const { agentPage } = await import("../browser/agent-browser");
			page = agentPage(target);
			if (!page) return res.status(404).send(NO_AGENT_PAGE);
		} else {
			const { browserManager } = await import("../browser/browser-manager");
			page = browserManager.findByOrigin(target);
			if (!page) {
				return res
					.status(404)
					.send(
						`No Odin browser tab is open on ${target}. Open it in Odin's browser, log in, then retry.\n`,
					);
			}
		}
		// Code still waiting when its page goes to another address never
		// answers: give up after 30 seconds instead of holding the call open.
		let timer: ReturnType<typeof setTimeout> | undefined;
		try {
			const result = await Promise.race([
				page.executeJavaScript(code, true),
				new Promise((_, reject) => {
					timer = setTimeout(
						() =>
							reject(
								new Error(
									"The code did not answer in 30 seconds. Code that waits while its page goes to another address never answers: click, return, then read the new page in the next call.",
								),
							),
						30_000,
					);
				}),
			]);
			clearTimeout(timer);
			res.json({ result });
		} catch (error) {
			clearTimeout(timer);
			res
				.status(502)
				.send(`${error instanceof Error ? error.message : String(error)}\n`);
		}
	},
);

/**
 * Uploads screenshots to a PR's comment box as me, through Odin's browser
 * (github-attach). JSON `{ repo, number, files: [{ name, data }] }`, data
 * base64; answers `{ markdown }`, the image Markdown to post in a comment.
 */
app.post(
	"/github/attach",
	express.json({ limit: "120mb" }),
	async (req, res) => {
		if (req.headers.origin) {
			return res.status(403).send("Not from a browser.\n");
		}
		const { parseAttachRequest, attachToPr, AttachError } = await import(
			"../browser/github-attach"
		);
		const parsed = parseAttachRequest(req.body);
		if ("error" in parsed) return res.status(400).send(`${parsed.error}\n`);
		try {
			const links = await attachToPr(parsed.request, parsed.types);
			res.json({ markdown: links.join("\n\n") });
		} catch (error) {
			res
				.status(error instanceof AttachError ? error.status : 502)
				.send(`${error instanceof Error ? error.message : String(error)}\n`);
		}
	},
);

/** How long a session's secret request waits for you to type the value. */
const SECRET_WAIT_MS = 10 * 60_000;

/**
 * A session's secrets, for its own commands' wrapper (session-secrets/scrub.ts)
 * only: never to a browser. Empty when it has none.
 */
app.get("/secret/env", async (req, res) => {
	if (req.headers.origin) return res.status(403).send("");
	const { secretEnvLines } = await import("../session-secrets");
	const pane = typeof req.query.pane === "string" ? req.query.pane : "";
	res.type("text/plain").send(secretEnvLines(pane));
});

/** A remote session's tokens, for its pane's helper. Single use; never to a browser. */
app.get("/remote-host/env", (req, res) => {
	const secrets =
		!req.headers.origin && typeof req.query.ticket === "string"
			? redeemTicket(req.query.ticket)
			: null;
	if (secrets === null) return res.status(404).send("");
	res.type("text/plain").send(secrets);
});

/** A remote session's helper hit an expired AWS SSO token: sign in again for its profile. */
app.post("/remote-host/sso-login", (req, res) => {
	if (req.headers.origin) return res.status(403).send("");
	const profile =
		typeof req.query.profile === "string" ? req.query.profile : "";
	// The approval link goes out as soon as it is known and the body ends when
	// the sign-in does; a failure after the link cuts the connection instead.
	const { link, done } = awsSsoLogin(profile || null);
	link.then((url) => res.write(`${url}\n`));
	done.then(
		() => res.end(),
		(err: unknown) =>
			res.headersSent ? res.destroy() : res.status(500).send(String(err)),
	);
});

/** A remote pane's reading of its host's memory and load, taken over the connection it holds. */
app.post("/remote-host/load", (req, res) => {
	if (req.headers.origin) return res.status(403).send("");
	const { instanceId, text, at } = req.body ?? {};
	// A helper from before readings came raw sends parsed numbers, by rules
	// this Odin may have changed since: dropped, so a launch reads the host itself.
	const load = typeof text === "string" ? parseHostLoad(text) : null;
	if (
		typeof instanceId !== "string" ||
		!instanceId ||
		!load ||
		typeof at !== "number" ||
		!Number.isFinite(at)
	)
		return res.status(400).send("");
	recordHostLoad({ instanceId, ...load, at });
	res.status(204).end();
});

/**
 * This user's tokens for their host, fresh, for their host service to fetch
 * through the tunnel when its copy is older than a push: a laptop that slept
 * through its pushes, or one that just woke. Only with the tunnel secret,
 * which only that service holds - never to anything else on this computer.
 */
app.get("/remote-host/tokens", async (req, res) => {
	if (
		req.headers.origin ||
		!tunnelSecretMatches(req.headers[TUNNEL_HEADER], hostTunnelSecret())
	)
		return res.status(403).send("");
	const host = readOdinConfig().remoteHost;
	if (!host?.on) return res.status(404).send("No remote host is on.\n");
	res.json(await hostTokens((host.connectors ?? []) as HostConnector[]));
});

// Health check
app.get("/health", (_req, res) => {
	res.json({ status: "ok" });
});

// 404
app.use((_req, res) => {
	res.status(404).json({ error: "Not found" });
});

/**
 * Exposes the notifications Express app for startup and tests.
 */
export const notificationsApp = app;
