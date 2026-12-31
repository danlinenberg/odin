import { expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { stopWebviewEscapeLoop } from "./webview-escape";

const contents = (type: "webview" | "window") => {
	const emitter = Object.assign(new EventEmitter(), { getType: () => type });
	stopWebviewEscapeLoop(emitter as unknown as Electron.WebContents);
	/** Sends a key; true when it was taken. */
	return (key: string) => {
		let taken = false;
		const preventDefault = () => {
			taken = true;
		};
		emitter.emit("before-input-event", { preventDefault }, { key });
		return taken;
	};
};

test("the host takes an Esc only when a webview got it in the same tick", async () => {
	const host = contents("window");
	const webview = contents("webview");

	expect(host("Escape")).toBe(false);

	expect(webview("Escape")).toBe(false);
	expect(host("a")).toBe(false);
	expect(host("Escape")).toBe(true);

	await new Promise((resolve) => setImmediate(resolve));
	expect(host("Escape")).toBe(false);

	expect(webview("a")).toBe(false);
	expect(host("Escape")).toBe(false);
});
