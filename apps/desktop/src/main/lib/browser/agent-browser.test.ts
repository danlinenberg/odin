import { expect, mock, test } from "bun:test";

mock.module("electron", () => ({ BrowserWindow: class {} }));

const { agentPage, agentUrl, closeAgentPage } = await import("./agent-browser");

test("agentUrl takes http(s) addresses only", () => {
	expect(agentUrl("https://example.com/a?b=1")).toBe(
		"https://example.com/a?b=1",
	);
	expect(agentUrl("http://localhost:3000")).toBe("http://localhost:3000/");
	expect(agentUrl("file:///etc/passwd")).toBeNull();
	expect(agentUrl("javascript:alert(1)")).toBeNull();
	expect(agentUrl("example.com")).toBeNull();
	expect(agentUrl(undefined)).toBeNull();
});

test("a session with no page has none to use or close", () => {
	expect(agentPage("pane-1")).toBeNull();
	expect(closeAgentPage("pane-1")).toBe(false);
});
