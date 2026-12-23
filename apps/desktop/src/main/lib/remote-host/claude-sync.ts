import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, relative, sep } from "node:path";
import type { Readable } from "node:stream";
import type { Client } from "ssh2";
import type { Host } from "./host-base";
import { sh } from "./session";
import { runOnHost } from "./ssh";

/**
 * Parts of the user's Claude Code setup (~/.claude) they can copy to the
 * remote host, so sessions there work as they do here. Never the login or
 * accounts (.credentials.json, ~/.claude.json), conversations or history.
 */
export const CLAUDE_SETUP_PARTS = [
	"instructions",
	"skills",
	"commands",
	"plugins",
	"settings",
] as const;
export type ClaudeSetupPart = (typeof CLAUDE_SETUP_PARTS)[number];

/**
 * The sync under way, kept here rather than in the Settings page, so it goes
 * on when the page is left and shows again when it is opened: the parts
 * being copied, and the parts asked for meanwhile, which go out as one more
 * sync when this one lands (the latest set asked for).
 */
let syncing: {
	parts: readonly ClaudeSetupPart[];
	next: readonly ClaudeSetupPart[] | null;
	done: Promise<void>;
} | null = null;
/** Why the last sync failed; cleared when the next one starts. */
let syncError: string | null = null;

export function claudeSyncStatus(): {
	parts: readonly ClaudeSetupPart[] | null;
	next: readonly ClaudeSetupPart[] | null;
	error: string | null;
} {
	return {
		parts: syncing?.parts ?? null,
		next: syncing?.next ?? null,
		error: syncError,
	};
}

/**
 * Has `copy` run with `parts` now, or after the sync under way when there is
 * one (a set asked for meanwhile replaces an earlier one). Settles once every
 * sync asked for has landed; a failed one is kept in the status, never thrown.
 */
export function requestClaudeSync(
	parts: readonly ClaudeSetupPart[],
	copy: (parts: readonly ClaudeSetupPart[]) => Promise<void>,
): Promise<void> {
	if (syncing) {
		syncing.next = parts;
		return syncing.done;
	}
	const state = { parts, next: null, done: Promise.resolve() };
	syncing = state;
	state.done = (async () => {
		let todo: readonly ClaudeSetupPart[] | null = parts;
		while (todo) {
			state.parts = todo;
			state.next = null;
			syncError = null;
			try {
				await copy(todo);
			} catch (err) {
				syncError = err instanceof Error ? err.message : String(err);
			}
			todo = state.next;
		}
		syncing = null;
	})();
	return state.done;
}

/**
 * After a sync, on the host: a hook (settings.json's and plugins') or the
 * status line whose command names a file the host doesn't have is pointed at
 * the same file in a clone under the host's repo folder (ODIN_REPOS, ~/repos
 * by default) when there is one: ~/dev/acme/tools/x.sh here is
 * ~/repos/tools/x.sh there. Else it is dropped from the host's copy - a Mac
 * app, a repo not cloned there, a program installed only here (`tool hook`
 * with no `tool` on the host) - so it doesn't fail on every tool call. A plugin whose MCP server is also one of the
 * account's claude.ai connectors is turned off there, so the connector loads.
 * Prints what it dropped, as JSON.
 */
/**
 * What a sync adds to the name of a file PRUNE_HOOKS_PY must clean before the
 * host's sessions read it: unpacked under this name, renamed once pruned.
 */
export const STAGED_SUFFIX = ".odin-new";

/**
 * Unpacks a sync's tar stream into ~/.claude on the host (GNU tar), with
 * settings.json and each plugin's hooks.json under their staged names.
 */
export const UNPACK_STAGED = `tar -xzf - -C ~/.claude --transform ${sh(`s#^settings\\.json$#&${STAGED_SUFFIX}#`)} --transform ${sh(`s#^plugins/.*/hooks/hooks\\.json$#&${STAGED_SUFFIX}#`)}`;

export const PRUNE_HOOKS_PY = `import glob, json, os, re, shlex, shutil, subprocess
home = os.path.expanduser("~")
repos = os.path.expanduser(os.environ.get("ODIN_REPOS") or "~/repos")


def in_repos(path):
    """The same file in a clone under the repo folder: the path's tail after
    each of its folders, tried longest first. None when no clone has it."""
    if not path.startswith(home + "/"):
        return None
    parts = path[len(home) + 1:].split("/")
    for i in range(len(parts) - 1):
        found = os.path.join(repos, *parts[i:])
        if os.path.exists(found):
            return found
    return None


def relocate(command):
    """The command with each missing file swapped for its copy in the repo
    folder, or None while one is missing everywhere (its path then)."""
    while True:
        gone = missing(command)
        if not gone:
            return command, None
        found = in_repos(gone)
        # Not written as such in the command ($HOME/...): nothing to swap.
        if not found or gone not in command:
            return None, gone
        command = command.replace(gone, found)


def on_path(program):
    """Whether the host runs this program: on PATH here, or on the login
    shell's PATH (a tool in ~/.cargo/bin), or a shell builtin."""
    if shutil.which(program):
        return True
    shell = os.environ.get("SHELL") or "/bin/sh"
    try:
        return subprocess.run([shell, "-lc", 'command -v "$1"', "_", program],
                              stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                              stdin=subprocess.DEVNULL, timeout=10).returncode == 0
    except Exception:
        return True


def missing(command):
    try:
        tokens = shlex.split(command)
    except ValueError:
        return None
    # The program itself, past any VAR=value: a bare name the host doesn't
    # have ("tool hook", installed only on this computer) fails every call.
    program = next((t for t in tokens if not re.match(r"^[A-Za-z_][A-Za-z0-9_]*=", t)), "")
    if program and "/" not in program and "$" not in program and not on_path(program):
        return program
    for token in tokens:
        if token.startswith("$HOME/"):
            token = home + token[5:]
        elif token.startswith("~/"):
            token = os.path.expanduser(token)
        elif "$" in token:
            continue
        if token.startswith("/") and not os.path.exists(token):
            return token
    return None


dropped = []


def prune(path):
    try:
        with open(path) as f:
            data = json.load(f)
    except Exception:
        return
    changed = False
    line = data.get("statusLine")
    if isinstance(line, dict) and missing(line.get("command", "")):
        fixed, gone = relocate(line["command"])
        if fixed:
            line["command"] = fixed
        else:
            dropped.append("statusLine: " + gone)
            del data["statusLine"]
        changed = True
    hooks = data.get("hooks")
    if isinstance(hooks, dict):
        for event in list(hooks):
            groups = hooks[event] if isinstance(hooks[event], list) else []
            for group in groups:
                kept = []
                for hook in group.get("hooks", []):
                    command = hook.get("command", "") if hook.get("type") == "command" else ""
                    if not missing(command):
                        kept.append(hook)
                        continue
                    changed = True
                    fixed, gone = relocate(command)
                    if fixed:
                        hook["command"] = fixed
                        kept.append(hook)
                    else:
                        dropped.append(event + ": " + gone)
                group["hooks"] = kept
            hooks[event] = [g for g in groups if g.get("hooks")]
            if not hooks[event]:
                del hooks[event]
    if changed:
        with open(path, "w") as f:
            json.dump(data, f, indent=2)


root = os.path.expanduser("~/.claude")
for path in [root + "/settings.json"] + glob.glob(root + "/plugins/**/hooks/hooks.json", recursive=True):
    prune(path)


def connectors():
    """The account's claude.ai connectors this host has loaded, lowercased: {"slack", ...}."""
    try:
        with open(os.path.join(home, ".claude.json")) as f:
            names = json.load(f).get("claudeAiMcpEverConnected") or []
    except Exception:
        return set()
    return {n[len("claude.ai "):].lower() for n in names if isinstance(n, str) and n.startswith("claude.ai ")}


def plugin_servers(plugin):
    """The MCP server names a plugin ("name@marketplace") declares in its .mcp.json."""
    name, _, market = plugin.partition("@")
    servers = set()
    for path in glob.glob(root + "/plugins/cache/" + market + "/" + name + "/*/.mcp.json"):
        try:
            with open(path) as f:
                servers |= {s.lower() for s in (json.load(f).get("mcpServers") or {})}
        except Exception:
            pass
    return servers


def dedupe_plugins(path):
    """A plugin whose MCP server is also a claude.ai connector is turned off on the host:
    Claude Code keeps one of the two, and the plugin's copy needs a sign-in on this
    computer's localhost that a remote host can't finish, so a session sometimes
    starts with neither."""
    have = connectors()
    try:
        with open(path) as f:
            data = json.load(f)
    except Exception:
        return
    enabled = data.get("enabledPlugins")
    if not have or not isinstance(enabled, dict):
        return
    changed = False
    for plugin, on in enabled.items():
        twins = sorted(plugin_servers(plugin) & have) if on else []
        if twins:
            enabled[plugin] = False
            dropped.append("plugin " + plugin + ": the claude.ai " + ", ".join(twins) + " connector covers it")
            changed = True
    if changed:
        with open(path, "w") as f:
            json.dump(data, f, indent=2)


# A sync unpacks settings.json and the plugins' hooks.json beside the live
# files (STAGED_SUFFIX). Each replaces its live file only once pruned, so a
# session that starts while the copy runs never loads a hook the host lacks.
for new in glob.glob(root + "/settings.json${STAGED_SUFFIX}") + glob.glob(root + "/plugins/**/hooks/hooks.json${STAGED_SUFFIX}", recursive=True):
    prune(new)
    if new.startswith(root + "/settings.json"):
        dedupe_plugins(new)
    os.replace(new, new[:-len("${STAGED_SUFFIX}")])

dedupe_plugins(root + "/settings.json")

# Claude Code on the host marks a plugin version it no longer uses (.orphaned_at)
# and later empties its folder. A plugin that updates itself on the host marks
# this computer's version, and a sync names that version again: unmarked, it
# would be emptied under the sessions that load it, and they start without its
# hooks. Every version installed_plugins.json names is in use.
try:
    with open(root + "/plugins/installed_plugins.json") as f:
        installs = json.load(f).get("plugins") or {}
except Exception:
    installs = {}
for entries in installs.values():
    for entry in entries if isinstance(entries, list) else []:
        path = entry.get("installPath") if isinstance(entry, dict) else None
        if isinstance(path, str):
            try:
                os.remove(os.path.join(path, ".orphaned_at"))
            except OSError:
                pass

print(json.dumps(sorted(set(dropped))))
`;

/** Files CLAUDE.md pulls in with `@file` lines, when they live in ~/.claude. */
export function claudeMdImports(claudeMd: string): string[] {
	return claudeMd
		.split("\n")
		.map((line) => line.trim().match(/^@(\S+)$/)?.[1])
		.filter((path): path is string => !!path && !path.includes(".."))
		.map((path) => path.replace(/^~\/\.claude\//, ""))
		.filter((path) => !path.startsWith("/") && !path.startsWith("~"));
}

/**
 * The status line's script when it lives in ~/.claude (~/.claude/statusline.sh),
 * relative to it, so the host's status line has it too.
 */
export function statusLineFiles(settingsPath: string, root: string): string[] {
	try {
		const command: unknown = JSON.parse(readFileSync(settingsPath, "utf-8"))
			?.statusLine?.command;
		if (typeof command !== "string") return [];
		return command
			.split(/\s+/)
			.map((token) =>
				token
					.replace(/^["']|["']$/g, "")
					.replace(/^(~|\$HOME)\/\.claude\//, `${root}/`),
			)
			.filter((token) => token.startsWith(`${root}/`) && !token.includes(".."))
			.map((token) => token.slice(root.length + 1));
	} catch {
		return [];
	}
}

/**
 * Names left out of the copy, and of the change check before a session
 * (setup-autosync): .in_use and .orphaned_at are Claude Code's own notes on
 * which plugin versions this computer's sessions hold open, rewritten at
 * every session start.
 */
export const SYNC_SKIPPED = [
	".DS_Store",
	"node_modules",
	".in_use",
	".orphaned_at",
];

/**
 * The folders of the plugin versions in use, as installed_plugins.json names
 * them, relative to ~/.claude. Claude Code keeps every version a plugin ever
 * had in plugins/cache (hundreds of MB after a few months); the host needs
 * the ones sessions load, small enough to send again whenever one changes.
 * The whole cache when the list can't be read.
 */
export function installedPluginDirs(root: string): string[] {
	try {
		const { plugins } = JSON.parse(
			readFileSync(join(root, "plugins", "installed_plugins.json"), "utf-8"),
		) as { plugins?: Record<string, { installPath?: unknown }[]> };
		const dirs = Object.values(plugins ?? {})
			.flat()
			.map((entry) =>
				typeof entry?.installPath === "string"
					? relative(root, entry.installPath)
					: "",
			)
			.filter((dir) => dir.startsWith(join("plugins", "cache") + sep));
		return [...new Set(dirs)];
	} catch {
		return ["plugins/cache"];
	}
}

/** The paths under ~/.claude each part copies; ones that don't exist are skipped. */
export function partPaths(part: ClaudeSetupPart, root: string): string[] {
	const paths = {
		instructions: () => {
			const md = join(root, "CLAUDE.md");
			return existsSync(md)
				? ["CLAUDE.md", ...claudeMdImports(readFileSync(md, "utf-8"))]
				: [];
		},
		skills: () => ["skills"],
		commands: () => ["commands", "agents"],
		// The list of versions goes last, so the host never names a version
		// whose files are still on their way.
		plugins: () => [
			"plugins/marketplaces",
			...installedPluginDirs(root),
			"plugins/known_marketplaces.json",
			"plugins/blocklist.json",
			"plugins/installed_plugins.json",
		],
		settings: () => [
			"settings.json",
			"hooks",
			...statusLineFiles(join(root, "settings.json"), root),
		],
	}[part]();
	return paths.filter((path) => existsSync(join(root, path)));
}

/**
 * Runs `command` on the host with `source` streamed to its stdin. Resolves
 * with the bytes sent once the command exits 0; else rejects with its stderr.
 */
export function streamToHost(
	client: Client,
	command: string,
	source: Readable,
): Promise<number> {
	return new Promise((resolve, reject) => {
		client.exec(command, (err, stream) => {
			if (err) return reject(err);
			let errors = "";
			let bytes = 0;
			// ssh2 reports the channel closed only after its stdout has ended,
			// and a stdout nobody reads never ends: unread, this promise would
			// hang forever once the command is done.
			stream.resume();
			stream.stderr.on("data", (chunk: Buffer) => {
				errors += chunk;
			});
			stream.on("close", (code: number) =>
				code === 0
					? resolve(bytes)
					: reject(new Error(errors.trim() || `exit ${code}`)),
			);
			source.on("data", (chunk: Buffer) => {
				bytes += chunk.length;
			});
			source.on("error", reject);
			source.pipe(stream);
		});
	});
}

/**
 * Copies the chosen parts to ~/.claude on the host: one tar stream over SSH
 * stdin, unpacked there, then this computer's home path rewritten to the
 * host user's in the files that name it. Returns the bytes sent.
 */
export async function syncClaudeSetup(
	host: Host & { reposRoot?: string },
	parts: readonly ClaudeSetupPart[],
): Promise<{ bytes: number; dropped: string[] }> {
	// A host reached over SSH keeps its own ~/.claude.
	if (host.address) return { bytes: 0, dropped: [] };
	const root = join(homedir(), ".claude");
	const paths = [...new Set(parts.flatMap((part) => partPaths(part, root)))];
	if (!paths.length) return { bytes: 0, dropped: [] };
	const client = await host.connect();
	try {
		const unpack = [
			`mkdir -p ~/.claude && ${UNPACK_STAGED}`,
			// The files that carry absolute paths: this computer's home becomes the host's.
			`grep -rlF ${sh(homedir())} ~/.claude/settings.json${STAGED_SUFFIX} ~/.claude/CLAUDE.md ~/.claude/*.md ~/.claude/plugins/installed_plugins.json ~/.claude/plugins/known_marketplaces.json 2>/dev/null | xargs -r sed -i "s#${homedir()}#$HOME#g"`,
		].join(" && ");
		const tar = spawn(
			"tar",
			[
				// What a symlink points at, not the link: a skill linked to a repo
				// on this computer would land on the host pointing nowhere.
				"-h",
				"-czf",
				"-",
				...SYNC_SKIPPED.flatMap((name) => ["--exclude", name]),
				"-C",
				root,
				...paths,
			],
			{ env: { ...process.env, COPYFILE_DISABLE: "1" } },
		);
		// Read, so tar can't stall on a full stderr pipe; what it said joins the error.
		let tarErrors = "";
		tar.stderr.on("data", (chunk: Buffer) => {
			tarErrors += chunk;
		});
		const bytes = await new Promise<number>((resolve, reject) => {
			tar.once("error", reject);
			streamToHost(client, unpack, tar.stdout).then(resolve, reject);
		}).catch((error: Error) => {
			throw new Error(
				[error.message, tarErrors.trim()].filter(Boolean).join("\n"),
			);
		});
		const dropped = JSON.parse(
			(await runOnHost(
				client,
				`ODIN_REPOS=${sh(host.reposRoot ?? "~/repos")} python3 -c ${sh(PRUNE_HOOKS_PY)}`,
			)) || "[]",
		) as string[];
		return { bytes, dropped };
	} finally {
		client.end();
	}
}
