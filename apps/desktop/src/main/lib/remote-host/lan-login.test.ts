import { expect, test } from "bun:test";
import { isLanHost, lanHostId, parseSshG } from "./lan-login";

test("a host with an address is a direct host", () => {
	expect(isLanHost({ address: "192.168.1.20" })).toBe(true);
	expect(isLanHost({ address: null })).toBe(false);
	expect(isLanHost({})).toBe(false);
});

test("ssh -G output gives the alias's name, user, port and keys", () => {
	const output = [
		"host newserver",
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

test("a host id is stable and differs by port", () => {
	expect(lanHostId("h")).toBe(lanHostId("h", 22));
	expect(lanHostId("h", 2222)).not.toBe(lanHostId("h"));
});
