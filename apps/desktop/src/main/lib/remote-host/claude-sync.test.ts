import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	writeFileSync,
} from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { Client, Server, utils } from "ssh2";
import {
	type ClaudeSetupPart,
	claudeMdImports,
	claudeSyncStatus,
	installedPluginDirs,
	PRUNE_HOOKS_PY,
	partPaths,
	requestClaudeSync,
	STAGED_SUFFIX,
	statusLineFiles,
	streamToHost,
	UNPACK_STAGED,
} from "./claude-sync";

/**
 * An SSH server in this process whose exec reads its stdin to the end and then
 * exits, saying nothing on stdout - like `tar -xzf -` on the host: 0, or 2
 * with a line on stderr for the command `fail`. And a client signed in to it.
 */
async function sshHost() {
	// ssh2 now and then can't parse an ed25519 key it just generated ("Malformed
	// OpenSSH private key"), which failed unrelated PRs' CI. Take the first one
	// it reads back.
	let key = utils.generateKeyPairSync("ed25519");
	while (utils.parseKey(key.private) instanceof Error) {
		key = utils.generateKeyPairSync("ed25519");
	}
	const received: number[] = [];
	const server = new Server({ hostKeys: [key.private] }, (connection) => {
		connection.on("authentication", (context) => context.accept());
		connection.on("ready", () => {
			connection.on("session", (acceptSession) => {
				acceptSession().on("exec", (accept, _reject, info) => {
					const channel = accept();
					let bytes = 0;
					channel.on("data", (chunk: Buffer) => {
						bytes += chunk.length;
					});
					channel.on("end", () => {
						received.push(bytes);
						if (info.command === "fail") {
							channel.stderr.write("tar: no such file\n");
							channel.exit(2);
						} else channel.exit(0);
						channel.end();
					});
				});
			});
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as AddressInfo;
	const client = new Client();
	await new Promise<void>((resolve, reject) =>
		client
			.once("ready", resolve)
			.once("error", reject)
			.connect({ host: "127.0.0.1", port, username: "me", password: "x" }),
	);
	return {
		client,
		received,
		close: () => {
			client.end();
			server.close();
		},
	};
}

describe("streamToHost", () => {
	test("settles with the bytes sent once a command that prints nothing exits", async () => {
		const host = await sshHost();
		try {
			const bytes = await streamToHost(
				host.client,
				"unpack",
				Readable.from([Buffer.alloc(70_000, 1), Buffer.alloc(30_000, 2)]),
			);
			expect(bytes).toBe(100_000);
			expect(host.received).toEqual([100_000]);
		} finally {
			host.close();
		}
	});

	test("fails with the command's stderr when it exits non-zero", async () => {
		const host = await sshHost();
		try {
			await expect(
				streamToHost(host.client, "fail", Readable.from([Buffer.from("x")])),
			).rejects.toThrow("tar: no such file");
		} finally {
			host.close();
		}
	});
});

describe("Claude setup sync", () => {
	test("CLAUDE.md's @imports inside ~/.claude come along; nothing outside it", () => {
		expect(
			claudeMdImports(
				"# Me\n@acme.md\n@~/.claude/rules/x.md\n@/etc/passwd\n@../secret.md\n@~/notes.md\ntext @inline.md",
			),
		).toEqual(["acme.md", "rules/x.md"]);
	});

	test("each part names only paths that exist, never the login or accounts", () => {
		const root = mkdtempSync(join(tmpdir(), "claude-sync-"));
		writeFileSync(join(root, "CLAUDE.md"), "@acme.md\n");
		writeFileSync(join(root, "acme.md"), "x");
		writeFileSync(join(root, ".credentials.json"), "{}");
		mkdirSync(join(root, "skills"));
		expect(partPaths("instructions", root)).toEqual(["CLAUDE.md", "acme.md"]);
		expect(partPaths("skills", root)).toEqual(["skills"]);
		expect(partPaths("commands", root)).toEqual([]);
		const every = (
			["instructions", "skills", "commands", "plugins", "settings"] as const
		).flatMap((part) => partPaths(part, root));
		expect(every).not.toContain(".credentials.json");
	});

	test("plugins: only the versions in use go, never the old ones, and the list of them goes last", () => {
		const root = mkdtempSync(join(tmpdir(), "claude-sync-"));
		const cache = join(root, "plugins", "cache", "acme", "tools");
		for (const version of ["1.0.0", "2.0.0"])
			mkdirSync(join(cache, version), { recursive: true });
		mkdirSync(join(root, "plugins", "marketplaces"));
		writeFileSync(
			join(root, "plugins", "installed_plugins.json"),
			JSON.stringify({
				plugins: {
					"tools@acme": [{ installPath: join(cache, "2.0.0") }],
					// Installed in place, outside ~/.claude: nothing here to copy.
					"local@acme": [{ installPath: "/Users/me/dev/app" }],
					"gone@acme": [{ installPath: join(cache, "..", "gone", "1.0.0") }],
				},
			}),
		);
		expect(partPaths("plugins", root)).toEqual([
			"plugins/marketplaces",
			"plugins/cache/acme/tools/2.0.0",
			"plugins/installed_plugins.json",
		]);
	});

	test("plugins: the whole cache goes when the list of versions can't be read", () => {
		const root = mkdtempSync(join(tmpdir(), "claude-sync-"));
		mkdirSync(join(root, "plugins", "cache"), { recursive: true });
		expect(installedPluginDirs(root)).toEqual(["plugins/cache"]);
		writeFileSync(join(root, "plugins", "installed_plugins.json"), "{");
		expect(partPaths("plugins", root)).toEqual([
			"plugins/cache",
			"plugins/installed_plugins.json",
		]);
	});

	test("on the host, a plugin a claude.ai connector duplicates is turned off; others stay", () => {
		const home = mkdtempSync(join(tmpdir(), "claude-host-"));
		const cache = join(home, ".claude", "plugins", "cache", "mkt");
		for (const [plugin, server] of [
			["slack", "slack"],
			["tools", "other"],
		]) {
			mkdirSync(join(cache, plugin, "1.0"), { recursive: true });
			writeFileSync(
				join(cache, plugin, "1.0", ".mcp.json"),
				JSON.stringify({ mcpServers: { [server]: {} } }),
			);
		}
		const settings = join(home, ".claude", "settings.json");
		writeFileSync(
			settings,
			JSON.stringify({
				enabledPlugins: { "slack@mkt": true, "tools@mkt": true },
			}),
		);
		writeFileSync(
			join(home, ".claude.json"),
			JSON.stringify({ claudeAiMcpEverConnected: ["claude.ai Slack"] }),
		);
		const run = () =>
			JSON.parse(
				spawnSync("python3", ["-c", PRUNE_HOOKS_PY], {
					env: { PATH: process.env.PATH, HOME: home },
				}).stdout.toString(),
			);
		expect(run()).toEqual([
			"plugin slack@mkt: the claude.ai slack connector covers it",
		]);
		expect(JSON.parse(readFileSync(settings, "utf8")).enabledPlugins).toEqual({
			"slack@mkt": false,
			"tools@mkt": true,
		});
		expect(run()).toEqual([]);
	});
});

describe("a sync runs in the main process, one at a time", () => {
	const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

	test("the status shows the copy under way; parts asked for meanwhile go out as one copy after it, the latest set", async () => {
		const runs: (readonly ClaudeSetupPart[])[] = [];
		const finish: (() => void)[] = [];
		const copy = (parts: readonly ClaudeSetupPart[]) => {
			runs.push(parts);
			return new Promise<void>((resolve) => finish.push(resolve));
		};
		const done = requestClaudeSync(["skills"], copy);
		expect(claudeSyncStatus()).toEqual({
			parts: ["skills"],
			next: null,
			error: null,
		});
		expect(requestClaudeSync(["skills", "plugins"], copy)).toBe(done);
		requestClaudeSync(["plugins"], copy);
		expect(claudeSyncStatus().next).toEqual(["plugins"]);
		expect(runs).toEqual([["skills"]]);
		finish[0]?.();
		await settle();
		expect(runs).toEqual([["skills"], ["plugins"]]);
		expect(claudeSyncStatus()).toEqual({
			parts: ["plugins"],
			next: null,
			error: null,
		});
		finish[1]?.();
		await done;
		expect(claudeSyncStatus()).toEqual({
			parts: null,
			next: null,
			error: null,
		});
	});

	test("a copy that fails is reported until the next one starts, never thrown", async () => {
		await requestClaudeSync(["skills"], async () => {
			throw new Error("host unreachable");
		});
		expect(claudeSyncStatus()).toEqual({
			parts: null,
			next: null,
			error: "host unreachable",
		});
		const done = requestClaudeSync(["skills"], async () => {});
		expect(claudeSyncStatus().error).toBeNull();
		await done;
		expect(claudeSyncStatus()).toEqual({
			parts: null,
			next: null,
			error: null,
		});
	});
});

describe("hooks on the host", () => {
	test("a hook whose file is in a clone under the repo folder points there; one nowhere is dropped", () => {
		const home = mkdtempSync(join(tmpdir(), "claude-host-"));
		mkdirSync(join(home, "repos", "tools", "hooks"), { recursive: true });
		writeFileSync(join(home, "repos", "tools", "hooks", "check.py"), "");
		mkdirSync(join(home, ".claude"), { recursive: true });
		const settings = join(home, ".claude", "settings.json");
		const moved = `python3 ${home}/dev/acme/tools/hooks/check.py --fast`;
		const gone = `${home}/Library/App/cli hook`;
		writeFileSync(
			settings,
			JSON.stringify({
				hooks: {
					PreToolUse: [{ hooks: [{ type: "command", command: moved }] }],
					Stop: [{ hooks: [{ type: "command", command: gone }] }],
				},
				statusLine: {
					type: "command",
					command: `${home}/dev/acme/tools/hooks/check.py`,
				},
			}),
		);
		const out = spawnSync("python3", ["-c", PRUNE_HOOKS_PY], {
			env: { PATH: process.env.PATH, HOME: home, ODIN_REPOS: "~/repos" },
		}).stdout.toString();
		expect(JSON.parse(out)).toEqual([`Stop: ${home}/Library/App/cli`]);
		const saved = JSON.parse(readFileSync(settings, "utf8"));
		expect(saved.hooks.PreToolUse[0].hooks[0].command).toBe(
			`python3 ${home}/repos/tools/hooks/check.py --fast`,
		);
		expect(saved.hooks.Stop).toBeUndefined();
		expect(saved.statusLine.command).toBe(`${home}/repos/tools/hooks/check.py`);
	});

	test("a hook that runs a program the host doesn't have is dropped; one it has stays", () => {
		const home = mkdtempSync(join(tmpdir(), "claude-host-"));
		mkdirSync(join(home, ".claude"), { recursive: true });
		const settings = join(home, ".claude", "settings.json");
		const kept = [
			"python3 -c pass",
			"FOO=1 python3 -c pass",
			"cd /tmp && python3 -c pass",
		];
		writeFileSync(
			settings,
			JSON.stringify({
				hooks: {
					PreToolUse: [
						{
							hooks: [
								{ type: "command", command: "odin-no-such-tool hook claude" },
								...kept.map((command) => ({ type: "command", command })),
							],
						},
					],
				},
			}),
		);
		const out = spawnSync("python3", ["-c", PRUNE_HOOKS_PY], {
			env: { PATH: process.env.PATH, HOME: home, SHELL: "/bin/sh" },
		}).stdout.toString();
		expect(JSON.parse(out)).toEqual(["PreToolUse: odin-no-such-tool"]);
		const saved = JSON.parse(readFileSync(settings, "utf8"));
		expect(
			saved.hooks.PreToolUse[0].hooks.map(
				(h: { command: string }) => h.command,
			),
		).toEqual(kept);
	});

	test("a synced hooks file replaces the live one only once pruned", () => {
		const home = mkdtempSync(join(tmpdir(), "claude-host-"));
		const dir = join(home, ".claude", "plugins", "cache", "m", "p", "1");
		mkdirSync(join(dir, "hooks"), { recursive: true });
		const live = join(dir, "hooks", "hooks.json");
		const hook = (command: string) => ({
			hooks: { Stop: [{ hooks: [{ type: "command", command }] }] },
		});
		writeFileSync(live, JSON.stringify(hook("python3 -c old")));
		writeFileSync(
			live + STAGED_SUFFIX,
			JSON.stringify({
				hooks: {
					...hook("python3 -c new").hooks,
					SessionStart: hook("/Users/me/Library/App/cli hook").hooks.Stop,
				},
			}),
		);
		const out = spawnSync("python3", ["-c", PRUNE_HOOKS_PY], {
			env: { PATH: process.env.PATH, HOME: home },
		}).stdout.toString();
		expect(JSON.parse(out)).toEqual([
			"SessionStart: /Users/me/Library/App/cli",
		]);
		expect(JSON.parse(readFileSync(live, "utf8"))).toEqual(
			hook("python3 -c new"),
		);
		expect(existsSync(live + STAGED_SUFFIX)).toBe(false);
	});

	// GNU tar, as on a host: macOS's tar has no --transform.
	test.skipIf(process.platform !== "linux")(
		"unpacking leaves the live settings and plugin hooks untouched",
		() => {
			const from = mkdtempSync(join(tmpdir(), "claude-mac-"));
			const home = mkdtempSync(join(tmpdir(), "claude-host-"));
			const hooks = join("plugins", "cache", "m", "p", "1", "hooks");
			for (const root of [from, join(home, ".claude")]) {
				mkdirSync(join(root, hooks), { recursive: true });
				mkdirSync(join(root, "hooks"), { recursive: true });
				for (const file of [
					"settings.json",
					join(hooks, "hooks.json"),
					join("hooks", "hooks.json"),
				])
					writeFileSync(join(root, file), root === from ? "new" : "live");
			}
			const run = spawnSync(
				"sh",
				[
					"-c",
					`tar -czf - -C ${from} settings.json plugins hooks | ${UNPACK_STAGED}`,
				],
				{ env: { PATH: process.env.PATH, HOME: home } },
			);
			expect(run.stderr.toString()).toBe("");
			const read = (file: string) =>
				readFileSync(join(home, ".claude", file), "utf8");
			expect(read("settings.json")).toBe("live");
			expect(read(`settings.json${STAGED_SUFFIX}`)).toBe("new");
			expect(read(join(hooks, "hooks.json"))).toBe("live");
			expect(read(join(hooks, `hooks.json${STAGED_SUFFIX}`))).toBe("new");
			// The user's own hooks folder is not a plugin's: copied as it is.
			expect(read(join("hooks", "hooks.json"))).toBe("new");
		},
	);

	test("a synced plugin version loses the host's orphaned mark", () => {
		const home = mkdtempSync(join(tmpdir(), "claude-host-"));
		const plugins = join(home, ".claude", "plugins");
		const used = join(plugins, "cache", "m", "p", "1");
		const old = join(plugins, "cache", "m", "p", "0");
		for (const dir of [used, old]) {
			mkdirSync(dir, { recursive: true });
			writeFileSync(join(dir, ".orphaned_at"), "1");
		}
		writeFileSync(
			join(plugins, "installed_plugins.json"),
			JSON.stringify({ plugins: { "p@m": [{ installPath: used }] } }),
		);
		spawnSync("python3", ["-c", PRUNE_HOOKS_PY], {
			env: { PATH: process.env.PATH, HOME: home },
		});
		expect(existsSync(join(used, ".orphaned_at"))).toBe(false);
		expect(existsSync(join(old, ".orphaned_at"))).toBe(true);
	});

	test("the status line's script in ~/.claude comes along with the settings", () => {
		const root = mkdtempSync(join(tmpdir(), "claude-sync-"));
		const settings = join(root, "settings.json");
		writeFileSync(
			settings,
			JSON.stringify({
				statusLine: { command: "bash ~/.claude/statusline.sh" },
			}),
		);
		expect(statusLineFiles(settings, root)).toEqual(["statusline.sh"]);
		writeFileSync(
			settings,
			JSON.stringify({ statusLine: { command: `${root}/bin/line.sh` } }),
		);
		expect(statusLineFiles(settings, root)).toEqual(["bin/line.sh"]);
		writeFileSync(
			settings,
			JSON.stringify({ statusLine: { command: "/usr/bin/x" } }),
		);
		expect(statusLineFiles(settings, root)).toEqual([]);
	});
});
