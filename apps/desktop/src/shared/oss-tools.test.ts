import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { OSS_TOOLS, toolInstallScript, toolRemoveScript } from "./oss-tools";

const place = { root: '"$HOME/.odin/tools"', bin: "'/Users/me/.odin/bin'" };

test("every tool is a pinned https release with a sha256 and a command", () => {
	expect(new Set(OSS_TOOLS.map((tool) => tool.id)).size).toBe(OSS_TOOLS.length);
	for (const tool of OSS_TOOLS) {
		expect(tool.url).toStartWith("https://");
		expect(tool.url).toContain(tool.version);
		expect(tool.url).not.toContain("/latest/");
		expect(tool.sha256).toMatch(/^[0-9a-f]{64}$/);
		expect(tool.bins.length).toBeGreaterThan(0);
	}
});

test("the scripts are valid sh, check each download, and mark the version last", () => {
	for (const tool of OSS_TOOLS) {
		const install = toolInstallScript(tool, place);
		const remove = toolRemoveScript(tool, place);
		for (const script of [install, remove]) {
			const check = spawnSync("/bin/sh", ["-n"], { input: script });
			expect(check.stderr.toString()).toBe("");
			expect(check.status).toBe(0);
		}
		expect(install).toContain(`'${tool.url}' ${tool.sha256} `);
		expect(install).toContain('"$uvsum" "$root/dl/uv.tar.gz"');
		expect(install.trimEnd().split("\n").at(-1)).toContain(
			`'${tool.id}.version'`,
		);
		// The command a session runs keeps its own "$@" and PATH for run time.
		expect(install).toContain(`exec "$root/libexec/${tool.bins[0]}" "\\$@"`);
		expect(remove).toContain(`tool uninstall -q '${tool.id}'`);
	}
});
