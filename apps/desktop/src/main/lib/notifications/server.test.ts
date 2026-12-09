import { describe, expect, it } from "bun:test";
import type { AddressInfo } from "node:net";
import { NOTIFICATION_EVENTS } from "shared/constants";
import { mapEventType } from "./map-event-type";
import { resolvePaneId } from "./resolve-pane-id";
import {
	notificationsApp,
	notificationsEmitter,
	replyToOdinAction,
} from "./server";

describe("notifications/server", () => {
	describe("resolvePaneId", () => {
		it("returns an explicit paneId even when app state is not initialized", () => {
			expect(resolvePaneId("pane-1", "tab-1", "ws-1", "session-1")).toBe(
				"pane-1",
			);
		});
	});

	describe("mapEventType", () => {
		it("should map 'Start' to 'Start'", () => {
			expect(mapEventType("Start")).toBe("Start");
		});

		it("ignores 'SessionStart': a resumed agent waits for input", () => {
			expect(mapEventType("SessionStart")).toBeNull();
			expect(mapEventType("sessionStart")).toBeNull();
			expect(mapEventType("session_start")).toBeNull();
		});

		it("should map 'UserPromptSubmit' to 'Start'", () => {
			expect(mapEventType("UserPromptSubmit")).toBe("Start");
		});

		it("should map Codex snake_case start events to 'Start'", () => {
			expect(mapEventType("user_prompt_submit")).toBe("Start");
			expect(mapEventType("post_tool_use")).toBe("Start");
			expect(mapEventType("task_started")).toBe("Start");
		});

		it("should map 'Stop' to 'Stop'", () => {
			expect(mapEventType("Stop")).toBe("Stop");
		});

		it("should map 'agent-turn-complete' to 'Stop'", () => {
			expect(mapEventType("agent-turn-complete")).toBe("Stop");
		});

		it("should map Codex native stop events to 'Stop'", () => {
			expect(mapEventType("stop")).toBe("Stop");
			expect(mapEventType("task_complete")).toBe("Stop");
		});

		it("should map 'PostToolUse' to 'Start'", () => {
			expect(mapEventType("PostToolUse")).toBe("Start");
		});

		it("should map 'PostToolUseFailure' to 'Start'", () => {
			expect(mapEventType("PostToolUseFailure")).toBe("Start");
		});

		it("should map Gemini 'BeforeAgent' to 'Start'", () => {
			expect(mapEventType("BeforeAgent")).toBe("Start");
		});

		it("should map Gemini 'AfterAgent' to 'Stop'", () => {
			expect(mapEventType("AfterAgent")).toBe("Stop");
		});

		it("should map Gemini 'AfterTool' to 'Start'", () => {
			expect(mapEventType("AfterTool")).toBe("Start");
		});

		it("should map 'PermissionRequest' to 'PermissionRequest'", () => {
			expect(mapEventType("PermissionRequest")).toBe("PermissionRequest");
		});

		it("should map Codex tool approval events to 'PermissionRequest'", () => {
			expect(mapEventType("PreToolUse")).toBe("PermissionRequest");
			expect(mapEventType("pre_tool_use")).toBe("PermissionRequest");
			expect(mapEventType("exec_approval_request")).toBe("PermissionRequest");
			expect(mapEventType("apply_patch_approval_request")).toBe(
				"PermissionRequest",
			);
			expect(mapEventType("request_user_input")).toBe("PermissionRequest");
		});

		it("should map Factory Droid 'Notification' to 'PermissionRequest'", () => {
			expect(mapEventType("Notification")).toBe("PermissionRequest");
		});

		it("should return null for unknown event types (forward compatibility)", () => {
			expect(mapEventType("UnknownEvent")).toBeNull();
			expect(mapEventType("FutureEvent")).toBeNull();
			expect(mapEventType("SomeNewHook")).toBeNull();
		});

		it("should return null for undefined eventType (not default to Stop)", () => {
			expect(mapEventType(undefined)).toBeNull();
		});

		it("should return null for empty string eventType", () => {
			expect(mapEventType("")).toBeNull();
		});
	});

	// It runs commands on a port any web page can reach, so a browser is refused.
	describe("POST /shell/run", () => {
		const post = async (
			headers: Record<string, string> = {},
			body = "paneId=pane-1&command=cd+%2Ftmp+%26%26+bun+run+dev",
		) => {
			const server = notificationsApp.listen(0, "127.0.0.1");
			await new Promise((resolve) => server.once("listening", resolve));
			const seen: unknown[] = [];
			const listener = (request: unknown) => seen.push(request);
			notificationsEmitter.on(NOTIFICATION_EVENTS.RUN_IN_SHELL, listener);
			try {
				const { port } = server.address() as AddressInfo;
				const response = await fetch(`http://127.0.0.1:${port}/shell/run`, {
					method: "POST",
					headers: {
						"content-type": "application/x-www-form-urlencoded",
						...headers,
					},
					body,
				});
				return { status: response.status, seen };
			} finally {
				notificationsEmitter.off(NOTIFICATION_EVENTS.RUN_IN_SHELL, listener);
				server.close();
			}
		};

		it("hands an agent's command to the window", async () => {
			const { status, seen } = await post();
			expect(status).toBe(200);
			expect(seen).toEqual([
				{ paneId: "pane-1", command: "cd /tmp && bun run dev" },
			]);
		});

		it("passes a Shell's name on, and refuses a name that isn't a plain label", async () => {
			const named = await post(
				{},
				"paneId=pane-1&command=ngrok+http+8001&name=ngrok",
			);
			expect(named.seen).toEqual([
				{ paneId: "pane-1", command: "ngrok http 8001", name: "ngrok" },
			]);
			const bad = await post({}, "paneId=pane-1&command=ls&name=a%20b%3B");
			expect(bad.status).toBe(400);
			expect(bad.seen).toEqual([]);
		});

		it("refuses anything a browser sent", async () => {
			const { status, seen } = await post({ origin: "https://evil.example" });
			expect(status).toBe(403);
			expect(seen).toEqual([]);
		});
	});

	// A session's hidden page: only from a session, and only an http(s) address.
	describe("POST /browser/open, /browser/screenshot", () => {
		const post = async (
			path: string,
			body: string,
			headers: Record<string, string> = {},
		) => {
			const server = notificationsApp.listen(0, "127.0.0.1");
			await new Promise((resolve) => server.once("listening", resolve));
			try {
				const { port } = server.address() as AddressInfo;
				const response = await fetch(`http://127.0.0.1:${port}${path}`, {
					method: "POST",
					headers: {
						"content-type": "application/x-www-form-urlencoded",
						...headers,
					},
					body,
				});
				return response.status;
			} finally {
				server.close();
			}
		};

		it("refuses anything a browser sent", async () => {
			expect(
				await post("/browser/open", "pane=p1&url=https%3A%2F%2Fa.example", {
					origin: "https://evil.example",
				}),
			).toBe(403);
		});

		it("needs the session's pane", async () => {
			expect(await post("/browser/open", "url=https%3A%2F%2Fa.example")).toBe(
				400,
			);
		});

		it("refuses an address that is not http(s)", async () => {
			expect(
				await post("/browser/open", "pane=p1&url=file%3A%2F%2F%2Fetc"),
			).toBe(400);
		});

		it("has no screenshot or page to run code in before a page is open", async () => {
			expect(await post("/browser/screenshot", "pane=p1")).toBe(404);
			expect(await post("/browser/eval", "pane=p1&code=1")).toBe(404);
		});
	});

	// It acts as me on a site I'm logged in to, so a browser is refused.
	describe("POST /browser/eval", () => {
		const post = async (headers: Record<string, string>, body: string) => {
			const server = notificationsApp.listen(0, "127.0.0.1");
			await new Promise((resolve) => server.once("listening", resolve));
			try {
				const { port } = server.address() as AddressInfo;
				const response = await fetch(`http://127.0.0.1:${port}/browser/eval`, {
					method: "POST",
					headers: {
						"content-type": "application/x-www-form-urlencoded",
						...headers,
					},
					body,
				});
				return response.status;
			} finally {
				server.close();
			}
		};

		it("refuses anything a browser sent", async () => {
			expect(
				await post(
					{ origin: "https://evil.example" },
					"origin=https%3A%2F%2Fa.example&code=1",
				),
			).toBe(403);
		});

		it("needs both origin and code", async () => {
			expect(await post({}, "origin=https%3A%2F%2Fa.example")).toBe(400);
			expect(await post({}, "code=1")).toBe(400);
		});
	});

	describe("POST /github/attach", () => {
		const post = async (headers: Record<string, string>, body: unknown) => {
			const server = notificationsApp.listen(0, "127.0.0.1");
			await new Promise((resolve) => server.once("listening", resolve));
			try {
				const { port } = server.address() as AddressInfo;
				const response = await fetch(`http://127.0.0.1:${port}/github/attach`, {
					method: "POST",
					headers: { "content-type": "application/json", ...headers },
					body: JSON.stringify(body),
				});
				return { status: response.status, text: await response.text() };
			} finally {
				server.close();
			}
		};
		const image = {
			name: "home.png",
			data: Buffer.from("png").toString("base64"),
		};

		it("refuses anything a browser sent", async () => {
			const { status } = await post(
				{ origin: "https://evil.example" },
				{ repo: "a/b", number: 1, files: [image] },
			);
			expect(status).toBe(403);
		});

		it("says what is wrong with a request it can't do, before opening anything", async () => {
			expect(await post({}, { repo: "a/b", number: 1, files: [] })).toEqual({
				status: 400,
				text: "files must list at least one image\n",
			});
			expect(
				(
					await post(
						{},
						{ repo: "a/b", number: 1, files: [{ ...image, name: "x.svg" }] },
					)
				).status,
			).toBe(400);
		});

		it("takes a screenshot-sized request: the app-wide 100kb parser leaves it alone", async () => {
			const big = {
				name: "x.svg",
				data: Buffer.alloc(400 * 1024).toString("base64"),
			};
			expect(await post({}, { repo: "a/b", number: 1, files: [big] })).toEqual({
				status: 400,
				text: "x.svg: only png, jpg and gif images, or mp4, mov and webm videos\n",
			});
		});
	});

	// The crow's Odin actions: the window answers, and that answer is the response.
	describe("POST /odin", () => {
		it("answers with the window's reply", async () => {
			const server = notificationsApp.listen(0, "127.0.0.1");
			await new Promise((resolve) => server.once("listening", resolve));
			const listener = (request: { id: string; action: string }) =>
				replyToOdinAction(request.id, `did ${request.action}`);
			notificationsEmitter.on(NOTIFICATION_EVENTS.ODIN_ACTION, listener);
			try {
				const { port } = server.address() as AddressInfo;
				const response = await fetch(`http://127.0.0.1:${port}/odin`, {
					method: "POST",
					body: new URLSearchParams({ action: "tasks" }),
				});
				expect(response.status).toBe(200);
				expect(await response.text()).toBe("did tasks\n");
			} finally {
				notificationsEmitter.off(NOTIFICATION_EVENTS.ODIN_ACTION, listener);
				server.close();
			}
		});

		// A session that tried GET read the 404 as "Odin can't do that".
		it("answers a GET with how to call it", async () => {
			const server = notificationsApp.listen(0, "127.0.0.1");
			await new Promise((resolve) => server.once("listening", resolve));
			try {
				const { port } = server.address() as AddressInfo;
				const response = await fetch(`http://127.0.0.1:${port}/odin`);
				expect(response.status).toBe(200);
				const text = await response.text();
				expect(text).toContain("action=guide");
				expect(text).toContain("start");
			} finally {
				server.close();
			}
		});
	});
	// A page with no ids in its URL has nothing to match, not every session
	// that ever mentioned a link.
	describe("GET /sessions/for-url", () => {
		it("lists nothing for a URL with no ids", async () => {
			const server = notificationsApp.listen(0, "127.0.0.1");
			await new Promise((resolve) => server.once("listening", resolve));
			try {
				const { port } = server.address() as AddressInfo;
				const response = await fetch(
					`http://127.0.0.1:${port}/sessions/for-url?url=${encodeURIComponent("https://example.com/")}`,
				);
				expect(await response.json()).toEqual({ sessions: [] });
			} finally {
				server.close();
			}
		});
	});

	describe("POST /sessions/open", () => {
		it("refuses a web page", async () => {
			const server = notificationsApp.listen(0, "127.0.0.1");
			await new Promise((resolve) => server.once("listening", resolve));
			try {
				const { port } = server.address() as AddressInfo;
				const response = await fetch(`http://127.0.0.1:${port}/sessions/open`, {
					method: "POST",
					headers: { Origin: "https://example.com" },
					body: new URLSearchParams({ id: "abc" }),
				});
				expect(response.status).toBe(403);
			} finally {
				server.close();
			}
		});
	});
});
