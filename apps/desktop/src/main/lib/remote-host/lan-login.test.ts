import { expect, test } from "bun:test";
import { isLanHost, lanConnectConfig, lanHostId } from "./lan-login";

test("a host with an address is a direct host", () => {
	expect(isLanHost({ address: "192.168.1.20" })).toBe(true);
	expect(isLanHost({ address: null })).toBe(false);
	expect(isLanHost({})).toBe(false);
});

test("the login uses the address, the port and the user", () => {
	const config = lanConnectConfig({
		address: "192.168.1.20",
		port: 2222,
		user: "riley",
	});
	expect(config).toMatchObject({
		host: "192.168.1.20",
		port: 2222,
		username: "riley",
	});
	expect(lanConnectConfig({ address: "h", user: "u" }).port).toBe(22);
});

test("a host id is stable and differs by port", () => {
	expect(lanHostId("h")).toBe(lanHostId("h", 22));
	expect(lanHostId("h", 2222)).not.toBe(lanHostId("h"));
});
