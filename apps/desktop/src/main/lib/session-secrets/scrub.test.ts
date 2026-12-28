import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { giveSecret, secretEnvLines } from ".";
import {
	SECRET_RULE,
	SECRET_RULE_HOOK_COMMAND,
	SECRET_SCRUB_SCRIPT,
	SECRET_SCRUB_SCRIPT_NAME,
} from "./scrub";

const dir = mkdtempSync(join(tmpdir(), "scrub-"));
const script = join(dir, "scrub.sh");
writeFileSync(script, SECRET_SCRUB_SCRIPT, { mode: 0o755 });

// Odin's answer to the wrapper, from the real store.
let fetches = 0;
let asleep = false;
const odin = Bun.serve({
	port: 0,
	hostname: "127.0.0.1",
	fetch(req) {
		fetches++;
		if (asleep) return new Response("asleep\n", { status: 503 });
		const pane = new URL(req.url).searchParams.get("pane") ?? "";
		return new Response(secretEnvLines(pane));
	},
});
afterAll(() => odin.stop(true));

giveSecret("pane/1", "API_TOKEN", "tok-abc.123$x'q");
giveSecret(
	"pane/1",
	"KEY_PEM",
	"-----BEGIN KEY-----\nAAAAbbbbCCCC\n-----END KEY-----",
);

const run = async (pane: string, home: string, ...args: string[]) => {
	const child = Bun.spawn([script, ...args], {
		env: {
			PATH: process.env.PATH ?? "/usr/bin:/bin",
			HOME: home,
			ODIN_PORT: String(odin.port),
			...(pane ? { ODIN_PANE_ID: pane } : {}),
		},
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, status] = await Promise.all([
		new Response(child.stdout).text(),
		new Response(child.stderr).text(),
		child.exited,
	]);
	return { stdout, stderr, status };
};

describe("secret scrub", () => {
	it("only runs the command until the session asks for a secret", async () => {
		const home = mkdtempSync(join(dir, "home-"));
		const before = fetches;
		const r = await run(
			"pane/1",
			home,
			"/bin/bash",
			"-c",
			'echo "t=$API_TOKEN"; exit 4',
		);
		expect(r).toEqual({ stdout: "t=\n", stderr: "", status: 4 });
		expect(fetches).toBe(before);
		const outside = await run("", home, "/bin/echo", "plain");
		expect(outside.stdout).toBe("plain\n");
	});

	it("after the request, gives commands the values and hides them in the output", async () => {
		const home = mkdtempSync(join(dir, "home-"));
		await run("pane/1", home, "echo asked action=secret");
		expect(existsSync(join(home, ".odin/secret-asked/pane_1"))).toBe(true);
		const r = await run(
			"pane/1",
			home,
			"/bin/bash",
			"-c",
			'echo "t=$API_TOKEN"; printf "%s\\n" "$KEY_PEM"; echo "e=$API_TOKEN" >&2; echo plain; exit 3',
		);
		expect(r.status).toBe(3);
		expect(r.stdout).toBe(
			"t=[secret API_TOKEN]\n[secret KEY_PEM]\n[secret KEY_PEM]\n[secret KEY_PEM]\nplain\n",
		);
		expect(r.stderr).toContain("e=[secret API_TOKEN]");
		expect(r.stderr).not.toContain("tok-abc");
		// A whole command line as one argument; a transformed value isn't caught.
		const line = await run(
			"pane/1",
			home,
			'echo "$API_TOKEN" | tr a-z A-Z; echo "$API_TOKEN"',
		);
		expect(line.stdout).toBe("TOK-ABC.123$X'Q\n[secret API_TOKEN]\n");
	});

	it("another session gets none of them", async () => {
		const home = mkdtempSync(join(dir, "home-"));
		await run("pane/2", home, "true action=secret");
		const r = await run(
			"pane/2",
			home,
			"/bin/bash",
			"-c",
			'echo "t=$API_TOKEN"',
		);
		expect(r.stdout).toBe("t=\n");
	});

	it("says so when Odin doesn't answer, and still runs the command", async () => {
		const home = mkdtempSync(join(dir, "home-"));
		await run("pane/1", home, "true action=secret");
		asleep = true;
		const r = await run("pane/1", home, 'echo "t=$API_TOKEN"; exit 5');
		asleep = false;
		expect(r.stdout).toBe("t=\n");
		expect(r.stderr).toContain("Odin didn't answer");
		expect(r.status).toBe(5);
	});

	it("doesn't take the hook that states the rule for a request", async () => {
		const home = mkdtempSync(join(dir, "home-"));
		await run("pane/1", home, SECRET_RULE_HOOK_COMMAND);
		expect(existsSync(join(home, ".odin/secret-asked"))).toBe(false);
	});

	it("tells a session in Odin how to ask, word for word", () => {
		const inOdin = { ODIN_PANE_ID: "p", ODIN_PORT: "1" };
		const said = Bun.spawnSync(["/bin/bash", "-c", SECRET_RULE_HOOK_COMMAND], {
			env: {
				...inOdin,
				CLAUDE_CODE_SHELL_PREFIX: `/x/${SECRET_SCRUB_SCRIPT_NAME}`,
			},
		});
		expect(said.stdout.toString()).toBe(`${SECRET_RULE}\n`);
		const ownPrefix = Bun.spawnSync(
			["/bin/bash", "-c", SECRET_RULE_HOOK_COMMAND],
			{ env: { ...inOdin, CLAUDE_CODE_SHELL_PREFIX: "/x/mine.sh" } },
		);
		expect(ownPrefix.stdout.toString()).toBe("");
		const outside = Bun.spawnSync(
			["/bin/bash", "-c", SECRET_RULE_HOOK_COMMAND],
			{ env: {} },
		);
		expect(outside.stdout.toString()).toBe("");
		expect(outside.exitCode).toBe(0);
	});
});
