import { expect, test } from "bun:test";
import { isSshHost, parseSshG } from "./ssh-login";

test("a host with an address is an SSH host", () => {
	expect(isSshHost({ address: "192.168.1.20" })).toBe(true);
	expect(isSshHost({ address: null })).toBe(false);
	expect(isSshHost({})).toBe(false);
});

test("ssh -G output gives the alias's name, user, port and keys", () => {
	const output = [
		"host build-box",
		"user riley",
		"hostname 192.168.1.20",
		"port 2222",
		"identityfile /keys/one",
		"identityfile /keys/two",
		"proxyjump none",
	].join("\n");
	expect(parseSshG(output)).toEqual({
		hostname: "192.168.1.20",
		user: "riley",
		port: 2222,
		identityFiles: ["/keys/one", "/keys/two"],
		proxied: false,
	});
});

test("a ProxyJump is flagged", () => {
	expect(parseSshG("proxyjump bastion\n").proxied).toBe(true);
});
