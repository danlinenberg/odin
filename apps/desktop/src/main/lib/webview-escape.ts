let guestEscape = false;

/**
 * Electron's Esc handling hangs the whole app when a <webview> is leaving full
 * screen: the key-up of the Esc that left it lands while macOS still animates
 * the window, and Electron offers it to the host page over and over until
 * something takes it (electron/electron#53637, fixed only in later majors).
 * The host page sees a webview's Esc only inside that loop, in the same tick as
 * the webview, so taking it there ends the loop and leaves every other Esc alone.
 */
export function stopWebviewEscapeLoop(contents: Electron.WebContents): void {
	contents.on("before-input-event", (event, input) => {
		if (input.key !== "Escape") return;
		if (contents.getType() === "webview") {
			guestEscape = true;
			setImmediate(() => {
				guestEscape = false;
			});
		} else if (guestEscape) event.preventDefault();
	});
}
