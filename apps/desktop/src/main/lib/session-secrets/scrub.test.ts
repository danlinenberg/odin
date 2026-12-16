import { describe, expect, it } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SECRET_SCRUB_SCRIPT, SECRETS_HINT_HOOK_COMMAND } from "./scrub";

const script = join(mkdtempSync(join(tmpdir(), "scrub-")), "scrub.sh");
writeFileSync(script, SECRET_SCRUB_SCRIPT, { mode: 0o755 });

const env = {
	PATH: process.env.PATH ?? "/usr/bin:/bin",
	ODIN_SECRET_NAMES: "API_TOKEN KEY_PEM SHORT",
	API_TOKEN: "tok-abc.123$x",
	KEY_PEM: "-----BEGIN KEY-----\nAAAAbbbbCCCC\n-----END KEY-----",
	SHORT: "abc",
};

const run = (...args: string[]) =>
	spawnSync(script, args, { env, encoding: "utf8" });

describe("secret scrub", () => {
	it("hides values in stdout and stderr, keeps the exit code", () => {
		const r = run(
			"/bin/bash",
			"-c",
			'echo "t=$API_TOKEN"; printf "%s\\n" "$KEY_PEM"; echo "e=$API_TOKEN" >&2; echo abc; exit 3',
		);
		expect(r.status).toBe(3);
		expect(r.stdout).toBe(
			"t=[secret API_TOKEN]\n[secret KEY_PEM]\n[secret KEY_PEM]\n[secret KEY_PEM]\nabc\n",
		);
		expect(r.stderr).toContain("e=[secret API_TOKEN]");
		expect(r.stderr).not.toContain("tok-abc");
	});

	it("runs a whole command line given as one argument", () => {
		const r = run('echo "$API_TOKEN" | tr a-z A-Z; echo "$API_TOKEN"');
		expect(r.stdout).toBe("TOK-ABC.123$X\n[secret API_TOKEN]\n");
	});

	it("passes output through untouched with no secrets", () => {
		const r = spawnSync(script, ["/bin/echo", "plain"], {
			env: { PATH: env.PATH },
			encoding: "utf8",
		});
		expect(r.stdout).toBe("plain\n");
	});

	it("hint names the secrets, never a value, and says nothing without any", () => {
		const hint = spawnSync("/bin/bash", ["-c", SECRETS_HINT_HOOK_COMMAND], {
			env,
			encoding: "utf8",
		});
		expect(hint.stdout).toContain("API_TOKEN KEY_PEM SHORT");
		expect(hint.stdout).not.toContain("tok-abc");
		const none = spawnSync("/bin/bash", ["-c", SECRETS_HINT_HOOK_COMMAND], {
			env: { PATH: env.PATH },
			encoding: "utf8",
		});
		expect(none.status).toBe(0);
		expect(none.stdout).toBe("");
	});
});
