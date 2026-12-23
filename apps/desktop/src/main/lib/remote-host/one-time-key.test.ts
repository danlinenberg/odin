import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { oneTimeKeyScript } from "./ssm";

test("the SSM login key lasts until its expiry and refuses odd input", () => {
	const script = oneTimeKeyScript(
		"odin-meirav",
		"ssh-ed25519 AAAAC3Nza+/= odin@laptop",
		new Date("2026-10-22T14:03:00Z"),
	);
	expect(script).toContain(
		`echo 'expiry-time="202610221403Z" ssh-ed25519 AAAAC3Nza+/= odin-once'`,
	);
	// By the host's own clock: an sshd before 9.1 refuses a time that ends in Z.
	const local = oneTimeKeyScript("riley", "ssh-ed25519 AAAA");
	const line = local.split("\n").find((each) => each.startsWith("echo")) ?? "";
	expect(
		execFileSync("bash", [
			"-c",
			`date() { echo 202601011200; }\n${line.replace(/ >> .*/, "")}`,
		]).toString(),
	).toBe('expiry-time="202601011200" ssh-ed25519 AAAA odin-once\n');
	expect(() =>
		oneTimeKeyScript("x; rm -rf /", "ssh-ed25519 AAAA", new Date()),
	).toThrow();
	expect(() =>
		oneTimeKeyScript("ubuntu", "ssh-ed25519 AA'AA", new Date()),
	).toThrow();
});
