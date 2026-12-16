import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readOdinConfig } from "lib/trpc/routers/odin-config";
import {
	GSD_BRIEF_HOOK_COMMAND,
	GSD_GUARD_HOOK_COMMAND,
} from "shared/gsd-guard";
import { SECRETS_HINT_HOOK_COMMAND } from "../session-secrets/scrub";
import { anySessionMaySendSlack } from "../slack-send-panes";
import {
	buildWrapperScript,
	createWrapper,
	getManagedNotifyHookCommand,
	isOdinManagedHookCommand,
	MANAGED_NOTIFY_RELATIVE_PATH,
	writeFileIfChanged,
} from "./agent-wrappers-common";
import { bundledClaudePath } from "./bundled-claude";
import {
	getNotifyScriptPath,
	NOTIFY_SCRIPT_NAME,
	SHELL_RULE_SCRIPT_NAME,
	SUBAGENT_CAP_SCRIPT_NAME,
} from "./notify-hook";
import { OPENCODE_CONFIG_DIR, OPENCODE_PLUGIN_DIR } from "./paths";
import {
	SLACK_SEND_HOOK_COMMAND,
	SLACK_SEND_HOOK_MARKER,
	SLACK_SEND_HOOK_MATCHER,
	withSlackRules,
} from "./slack-tools";

export const OPENCODE_PLUGIN_FILE = "odin-notify.js";

const OPENCODE_PLUGIN_SIGNATURE = "// Odin opencode plugin";
const OPENCODE_PLUGIN_VERSION = "v8";
export const OPENCODE_PLUGIN_MARKER = `${OPENCODE_PLUGIN_SIGNATURE} ${OPENCODE_PLUGIN_VERSION}`;

const OPENCODE_PLUGIN_TEMPLATE_PATH = path.join(
	__dirname,
	"templates",
	"opencode-plugin.template.js",
);
const CODEX_WRAPPER_EXEC_TEMPLATE_PATH = path.join(
	__dirname,
	"templates",
	"codex-wrapper-exec.template.sh",
);

/**
 * Returns the environment-scoped OpenCode plugin path under Odin home.
 */
export function getOpenCodePluginPath(): string {
	return path.join(OPENCODE_PLUGIN_DIR, OPENCODE_PLUGIN_FILE);
}

/** @see https://opencode.ai/docs/plugins */
export function getOpenCodeGlobalPluginPath(): string {
	const xdgConfigHome = process.env.XDG_CONFIG_HOME?.trim();
	const configHome = xdgConfigHome?.length
		? xdgConfigHome
		: path.join(os.homedir(), ".config");
	return path.join(configHome, "opencode", "plugin", OPENCODE_PLUGIN_FILE);
}

// ---------------------------------------------------------------------------
// Claude ~/.claude/settings.json direct merge (no wrapper needed)
// ---------------------------------------------------------------------------

interface ClaudeHookConfig {
	type: "command";
	command: string;
	timeout?: number;
	[key: string]: unknown;
}

interface ClaudeHookDefinition {
	matcher?: string;
	hooks?: ClaudeHookConfig[];
	[key: string]: unknown;
}

interface ClaudeSettingsJson {
	hooks?: Record<string, ClaudeHookDefinition[]>;
	[key: string]: unknown;
}

const CLAUDE_DYNAMIC_NOTIFY_PATH_MARKER = `$ODIN_HOME_DIR/${MANAGED_NOTIFY_RELATIVE_PATH}`;

function isPlainObject(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Shell command written into Claude's global hook config. */
export function getClaudeManagedHookCommand(): string {
	return getManagedNotifyHookCommand("claude");
}

function isManagedClaudeHookCommand(
	command: string | undefined,
	notifyScriptPath: string,
): boolean {
	return (
		command?.includes(notifyScriptPath) ||
		command?.includes(CLAUDE_DYNAMIC_NOTIFY_PATH_MARKER) ||
		isOdinManagedHookCommand(command, NOTIFY_SCRIPT_NAME) ||
		!!command?.includes(`/hooks/${SUBAGENT_CAP_SCRIPT_NAME}`) ||
		!!command?.includes(`/hooks/${SHELL_RULE_SCRIPT_NAME}`) ||
		!!command?.includes("/gsd/guard?pane=") ||
		!!command?.includes("/gsd/brief?pane=") ||
		!!command?.includes(SLACK_SEND_HOOK_MARKER) ||
		command === SECRETS_HINT_HOOK_COMMAND
	);
}

const SUBAGENT_CAP_HOOK_COMMAND = `[ -n "$ODIN_HOME_DIR" ] && [ -x "$ODIN_HOME_DIR/hooks/${SUBAGENT_CAP_SCRIPT_NAME}" ] && "$ODIN_HOME_DIR/hooks/${SUBAGENT_CAP_SCRIPT_NAME}" || true`;
const SHELL_RULE_HOOK_COMMAND = `[ -n "$ODIN_HOME_DIR" ] && [ -x "$ODIN_HOME_DIR/hooks/${SHELL_RULE_SCRIPT_NAME}" ] && "$ODIN_HOME_DIR/hooks/${SHELL_RULE_SCRIPT_NAME}" || true`;

function readExistingClaudeSettings(
	globalPath: string,
): ClaudeSettingsJson | null {
	if (!fs.existsSync(globalPath)) {
		return {};
	}

	try {
		const parsed = JSON.parse(fs.readFileSync(globalPath, "utf-8"));
		if (!isPlainObject(parsed)) {
			console.warn(
				"[agent-setup] Expected ~/.claude/settings.json to contain a JSON object; skipping Claude hook merge",
			);
			return null;
		}
		return parsed;
	} catch (error) {
		console.warn(
			"[agent-setup] Could not parse existing ~/.claude/settings.json; skipping Claude hook merge:",
			error,
		);
		return null;
	}
}

function removeManagedHooksFromDefinition(
	definition: ClaudeHookDefinition,
	isManagedCommand: (command: string | undefined) => boolean,
): ClaudeHookDefinition | null {
	if (!Array.isArray(definition.hooks)) {
		return definition;
	}

	const filteredHooks = definition.hooks.filter(
		(hook) => !isManagedCommand(hook.command),
	);

	if (filteredHooks.length === definition.hooks.length) {
		return definition;
	}

	if (filteredHooks.length === 0) {
		return null;
	}

	return {
		...definition,
		hooks: filteredHooks,
	};
}

/**
 * Returns the global Claude settings path used for native hook registration.
 */
export function getClaudeGlobalSettingsJsonPath(): string {
	return path.join(os.homedir(), ".claude", "settings.json");
}

/**
 * Reads existing ~/.claude/settings.json, merges our hook definitions
 * (identified by notify script path), and preserves any user-defined hooks
 * and all non-hook settings.
 *
 * Claude Code uses the same nested hook structure as Droid:
 *   { hooks: { EventName: [{ matcher?, hooks: [{ type, command }] }] } }
 */
export function getClaudeGlobalSettingsJsonContent(
	notifyScriptPath: string,
	allowSlackSend = readOdinConfig().slackSendAllowed === true,
	// Some session's card says "Let this session send Slack messages".
	someSessionSends = anySessionMaySendSlack(),
): string | null {
	const globalPath = getClaudeGlobalSettingsJsonPath();
	const existing = readExistingClaudeSettings(globalPath);
	if (!existing) return null;
	const managedHookCommand = getClaudeManagedHookCommand();

	if (!existing.hooks || typeof existing.hooks !== "object") {
		existing.hooks = {};
	}

	const managedEvents: Array<{
		eventName:
			| "SessionStart"
			| "SessionEnd"
			| "UserPromptSubmit"
			| "Stop"
			| "StopFailure"
			| "PreToolUse"
			| "PostToolUse"
			| "PostToolUseFailure"
			| "PermissionRequest"
			| "PreCompact";
		definition: ClaudeHookDefinition;
	}> = [
		{
			eventName: "SessionStart",
			definition: { hooks: [{ type: "command", command: managedHookCommand }] },
		},
		// Every session, not only task launches, runs what you'll watch in its
		// Shell (templates/shell-rule.template.sh).
		{
			eventName: "SessionStart",
			definition: {
				hooks: [{ type: "command", command: SHELL_RULE_HOOK_COMMAND }],
			},
		},
		// The secrets a session has (Settings > Advanced > Secrets), by name.
		{
			eventName: "SessionStart",
			definition: {
				hooks: [{ type: "command", command: SECRETS_HINT_HOOK_COMMAND }],
			},
		},
		{
			eventName: "SessionEnd",
			definition: { hooks: [{ type: "command", command: managedHookCommand }] },
		},
		{
			eventName: "UserPromptSubmit",
			definition: { hooks: [{ type: "command", command: managedHookCommand }] },
		},
		{
			eventName: "Stop",
			definition: { hooks: [{ type: "command", command: managedHookCommand }] },
		},
		{
			// API-error hook; fires while the session stays alive, unlike Stop.
			eventName: "StopFailure",
			definition: { hooks: [{ type: "command", command: managedHookCommand }] },
		},
		{
			eventName: "PostToolUse",
			definition: {
				matcher: "*",
				hooks: [{ type: "command", command: managedHookCommand }],
			},
		},
		{
			eventName: "PostToolUseFailure",
			definition: {
				matcher: "*",
				hooks: [{ type: "command", command: managedHookCommand }],
			},
		},
		{
			eventName: "PermissionRequest",
			definition: {
				matcher: "*",
				hooks: [{ type: "command", command: managedHookCommand }],
			},
		},
		{
			// The only two tools that block on you, and the only reason Needs you
			// has anything in it: Odin launches Claude with
			// --dangerously-skip-permissions, so PermissionRequest above never
			// fires, and a turn that ends by asking a question in prose is a Stop
			// like any other. Every card landed in Done and Needs you sat at zero.
			//
			eventName: "PreToolUse",
			definition: {
				matcher: "AskUserQuestion|ExitPlanMode",
				hooks: [{ type: "command", command: managedHookCommand }],
			},
		},
		{
			// The chat view says "Compacting" while it runs - the transcript stays
			// silent until the summary lands.
			eventName: "PreCompact",
			definition: { hooks: [{ type: "command", command: managedHookCommand }] },
		},
		// Autopilot's brief: Odin hands a session in Autopilot what that means
		// with each prompt, instead of typing it into the chat. Nothing for a
		// session not in Autopilot.
		{
			eventName: "UserPromptSubmit",
			definition: {
				hooks: [
					{ type: "command", command: GSD_BRIEF_HOOK_COMMAND, timeout: 10 },
				],
			},
		},
		// Autopilot's guard on a session's own tool calls (shared/gsd-guard.ts):
		// Odin answers at once for a session not in Autopilot. The reviewer can
		// take a minute, so the hook gets two.
		{
			eventName: "PreToolUse",
			definition: {
				matcher: "Bash|WebFetch|mcp__.*",
				hooks: [
					{ type: "command", command: GSD_GUARD_HOOK_COMMAND, timeout: 120 },
				],
			},
		},
		// Machine-wide cap on concurrent subagents (templates/subagent-cap.template.sh).
		{
			eventName: "PreToolUse",
			definition: {
				matcher: "Agent|Task",
				hooks: [{ type: "command", command: SUBAGENT_CAP_HOOK_COMMAND }],
			},
		},
	];
	// While sending is off, the per-session hook is always there, so a tick
	// only has to lift the deny rules (slack-tools.ts).
	if (!allowSlackSend)
		managedEvents.push({
			eventName: "PreToolUse",
			definition: {
				matcher: SLACK_SEND_HOOK_MATCHER,
				hooks: [
					{ type: "command", command: SLACK_SEND_HOOK_COMMAND, timeout: 15 },
				],
			},
		});

	// Strip every managed hook first, then append: an event can carry more
	// than one managed definition (PreToolUse). SubagentStop is in the sweep
	// only to reap the cap hook's earlier registration there.
	for (const eventName of new Set([
		...managedEvents.map((e) => e.eventName),
		"SubagentStop",
	])) {
		const current = existing.hooks[eventName];
		existing.hooks[eventName] = Array.isArray(current)
			? current.flatMap((def: ClaudeHookDefinition) => {
					const cleaned = removeManagedHooksFromDefinition(def, (command) =>
						isManagedClaudeHookCommand(command, notifyScriptPath),
					);
					return cleaned ? [cleaned] : [];
				})
			: [];
	}
	for (const { eventName, definition } of managedEvents) {
		existing.hooks[eventName].push(definition);
	}
	if (existing.hooks.SubagentStop.length === 0) {
		delete existing.hooks.SubagentStop;
	}
	// Odin launches Claude with --dangerously-skip-permissions. Without this
	// key the CLI opens its one-time "Bypass Permissions mode" warning, which
	// defaults to "No, exit" and leaves a task session stuck on it.
	existing.skipDangerousModePermissionPrompt = true;
	// Slack messages go out as drafts you send yourself, unless Settings >
	// Personalization allows sending: a sent one carries Odin's footer and
	// can't be taken back. A deny rule holds even under
	// --dangerously-skip-permissions; the allow keeps drafts prompt-free.
	// A session ticked to send lifts the deny rules too: the hook above then
	// blocks every session but the ticked ones.
	const permissions = {
		...(existing.permissions ?? {}),
		...withSlackRules(
			existing.permissions ?? {},
			allowSlackSend || someSessionSends,
		),
	};
	existing.permissions = permissions;

	return JSON.stringify(existing, null, 2);
}

/**
 * Writes Odin hook definitions directly into ~/.claude/settings.json.
 * This ensures hooks work regardless of whether the binary wrapper is in PATH,
 * matching the approach used for Cursor, Gemini, Droid, and Mastra.
 */
export function createClaudeSettingsJson(): void {
	const notifyScriptPath = getNotifyScriptPath();
	const globalPath = getClaudeGlobalSettingsJsonPath();
	const content = getClaudeGlobalSettingsJsonContent(notifyScriptPath);
	if (content === null) return;

	const dir = path.dirname(globalPath);
	fs.mkdirSync(dir, { recursive: true });
	const changed = writeFileIfChanged(globalPath, content, 0o644);
	console.log(
		`[agent-setup] ${changed ? "Updated" : "Verified"} Claude settings.json`,
	);
}

/**
 * Renders the OpenCode plugin file content with the current notify script path.
 */
export function getOpenCodePluginContent(notifyPath: string): string {
	const template = fs.readFileSync(OPENCODE_PLUGIN_TEMPLATE_PATH, "utf-8");
	return template
		.replace("{{MARKER}}", OPENCODE_PLUGIN_MARKER)
		.replace("{{NOTIFY_PATH}}", notifyPath);
}

/**
 * Pass-through wrapper for Claude. Hooks live in ~/.claude/settings.json
 * (createClaudeSettingsJson); the wrapper exists only to forward ODIN_*
 * env vars into the agent process tree.
 */
export function createClaudeWrapper(): void {
	const script = buildWrapperScript("claude", `exec "$REAL_BIN" "$@"`, {
		agentId: "claude",
		fallbackBin: bundledClaudePath(),
	});
	createWrapper("claude", script);
}

/**
 * Creates the Codex wrapper that injects Odin's notify/session-log logic.
 */
export function createCodexWrapper(): void {
	const notifyPath = getNotifyScriptPath();
	const script = buildWrapperScript(
		"codex",
		buildCodexWrapperExecLine(notifyPath),
		{ agentId: "codex" },
	);
	createWrapper("codex", script);
}

/**
 * Builds the Codex wrapper exec block from the shell template.
 */
export function buildCodexWrapperExecLine(notifyPath: string): string {
	const template = fs.readFileSync(CODEX_WRAPPER_EXEC_TEMPLATE_PATH, "utf-8");
	return template.replaceAll("{{NOTIFY_PATH}}", notifyPath);
}

function isManagedCodexHookCommand(
	command: string | undefined,
	notifyScriptPath: string,
): boolean {
	return (
		command?.includes(notifyScriptPath) ||
		isOdinManagedHookCommand(command, NOTIFY_SCRIPT_NAME)
	);
}

// ---------------------------------------------------------------------------
// Codex ~/.codex/hooks.json direct merge
// ---------------------------------------------------------------------------

/** Codex hooks.json uses the same nested structure as Claude/Droid settings.json */
type CodexHooksJson = ClaudeSettingsJson;

function readExistingCodexHooks(globalPath: string): CodexHooksJson | null {
	if (!fs.existsSync(globalPath)) {
		return {};
	}

	try {
		const parsed = JSON.parse(fs.readFileSync(globalPath, "utf-8"));
		if (!isPlainObject(parsed)) {
			console.warn(
				"[agent-setup] Expected ~/.codex/hooks.json to contain a JSON object; skipping Codex hook merge",
			);
			return null;
		}
		return parsed;
	} catch (error) {
		console.warn(
			"[agent-setup] Could not parse existing ~/.codex/hooks.json; skipping Codex hook merge:",
			error,
		);
		return null;
	}
}

/**
 * Returns the global Codex hooks.json path used for fallback hook registration.
 */
export function getCodexGlobalHooksJsonPath(): string {
	return path.join(os.homedir(), ".codex", "hooks.json");
}

/**
 * Reads existing ~/.codex/hooks.json, merges our hook definitions
 * (identified by notify script path), and preserves any user-defined hooks.
 *
 * Codex hooks.json uses the same nested structure as Claude/Droid:
 *   { hooks: { EventName: [{ matcher?, hooks: [{ type, command }] }] } }
 *
 * Odin uses native Codex hooks as the durable lifecycle integration path.
 * Recent Codex builds no longer emit the older session-log shapes our wrapper
 * watcher depended on, so we register prompt/tool lifecycle hooks directly in
 * ~/.codex/hooks.json and treat the wrapper session-log watcher as best-effort
 * compatibility for older releases.
 */
export function getCodexGlobalHooksJsonContent(
	notifyScriptPath: string,
): string | null {
	const globalPath = getCodexGlobalHooksJsonPath();
	const existing = readExistingCodexHooks(globalPath);
	if (!existing) return null;

	if (!existing.hooks || typeof existing.hooks !== "object") {
		existing.hooks = {};
	}

	// Remove all stale Odin-managed Codex hook commands, including events we
	// no longer manage natively (for example UserPromptSubmit from older builds).
	for (const [eventName, current] of Object.entries(existing.hooks)) {
		if (!Array.isArray(current)) continue;
		const filtered = current.flatMap((def: ClaudeHookDefinition) => {
			const cleaned = removeManagedHooksFromDefinition(def, (command) =>
				isManagedCodexHookCommand(command, notifyScriptPath),
			);
			return cleaned ? [cleaned] : [];
		});

		if (filtered.length === 0) {
			delete existing.hooks[eventName];
			continue;
		}

		existing.hooks[eventName] = filtered;
	}

	// Inline ODIN_AGENT_ID like getClaudeManagedHookCommand so the v2
	// payload carries identity even when codex is launched outside the wrapper.
	// Quote the path: codex executes via /bin/sh -lc, so a space in $HOME
	// (e.g. "/Users/Some User/...") would otherwise word-split.
	const codexCommand = `ODIN_AGENT_ID=codex "${notifyScriptPath}"`;

	const managedEvents: Array<{
		eventName: "SessionStart" | "UserPromptSubmit" | "Stop";
		definition: ClaudeHookDefinition;
	}> = [
		{
			eventName: "SessionStart",
			definition: { hooks: [{ type: "command", command: codexCommand }] },
		},
		{
			eventName: "UserPromptSubmit",
			definition: { hooks: [{ type: "command", command: codexCommand }] },
		},
		{
			eventName: "Stop",
			definition: { hooks: [{ type: "command", command: codexCommand }] },
		},
	];

	for (const { eventName, definition } of managedEvents) {
		const current = existing.hooks[eventName];
		if (Array.isArray(current)) {
			current.push(definition);
			existing.hooks[eventName] = current;
		} else {
			existing.hooks[eventName] = [definition];
		}
	}

	return JSON.stringify(existing, null, 2);
}

/**
 * Writes Odin hook definitions directly into ~/.codex/hooks.json.
 * This provides a fallback notification path that works even when the
 * binary wrapper is not in PATH (e.g. user runs codex from outside
 * a Odin terminal).
 *
 * The wrapper still injects Codex's native notify callback and keeps the
 * session-log watcher as a best-effort bridge for older releases, but the
 * native hooks.json registration is now the primary source for prompt/tool
 * lifecycle events.
 */
export function createCodexHooksJson(): void {
	const notifyScriptPath = getNotifyScriptPath();
	const globalPath = getCodexGlobalHooksJsonPath();
	const content = getCodexGlobalHooksJsonContent(notifyScriptPath);
	if (content === null) return;

	const dir = path.dirname(globalPath);
	fs.mkdirSync(dir, { recursive: true });
	const changed = writeFileIfChanged(globalPath, content, 0o644);
	console.log(
		`[agent-setup] ${changed ? "Updated" : "Verified"} Codex hooks.json`,
	);
}

/**
 * Writes to environment-specific path only, NOT the global path.
 * Global path causes dev/prod conflicts when both are running.
 */
export function createOpenCodePlugin(): void {
	const pluginPath = getOpenCodePluginPath();
	const notifyPath = getNotifyScriptPath();
	const content = getOpenCodePluginContent(notifyPath);
	const changed = writeFileIfChanged(pluginPath, content, 0o644);
	console.log(
		`[agent-setup] ${changed ? "Updated" : "Verified"} OpenCode plugin`,
	);
}

/**
 * Removes stale global plugin written by older versions.
 * Only removes if the file contains our signature to avoid deleting user plugins.
 */
export function cleanupGlobalOpenCodePlugin(): void {
	try {
		const globalPluginPath = getOpenCodeGlobalPluginPath();
		if (!fs.existsSync(globalPluginPath)) return;

		const content = fs.readFileSync(globalPluginPath, "utf-8");
		if (content.includes(OPENCODE_PLUGIN_SIGNATURE)) {
			fs.unlinkSync(globalPluginPath);
			console.log(
				"[agent-setup] Removed stale global OpenCode plugin to prevent dev/prod conflicts",
			);
		}
	} catch (error) {
		console.warn(
			"[agent-setup] Failed to cleanup global OpenCode plugin:",
			error,
		);
	}
}

/**
 * Creates the OpenCode wrapper with an environment-scoped config directory.
 */
export function createOpenCodeWrapper(): void {
	const script = buildWrapperScript(
		"opencode",
		`export OPENCODE_CONFIG_DIR="${OPENCODE_CONFIG_DIR}"\nexec "$REAL_BIN" "$@"`,
		{ agentId: "opencode" },
	);
	createWrapper("opencode", script);
}
