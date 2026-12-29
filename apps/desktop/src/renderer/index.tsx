import { initSentry } from "./lib/sentry";

initSentry();

import { createRouter, RouterProvider } from "@tanstack/react-router";
import { MotionConfig } from "framer-motion";
import ReactDom from "react-dom/client";
import { BootErrorBoundary } from "./components/BootErrorBoundary";
import {
	cleanupBootErrorHandling,
	initBootErrorHandling,
	isBootErrorReported,
	markBootMounted,
	reportBootError,
} from "./lib/boot-errors";
import { startFreezeReporter } from "./lib/freeze-reporter";
import { sweepDeadPersistedKeys } from "./lib/persisted-keys";
import { persistentHistory } from "./lib/persistent-hash-history";
import { posthog } from "./lib/posthog";
import { startAnimationSync, syncAnimations } from "./lib/sync-animations";
import { pruneExpiredTerminalState } from "./lib/terminal/terminal-buffer-gc";
import { electronQueryClient } from "./providers/ElectronTRPCProvider";
import { NotFound } from "./routes/not-found";
import { routeTree } from "./routeTree.gen";

import "./globals.css";
import "./styles/bundled-fonts.css";

const rootElement = document.querySelector("app");
initBootErrorHandling(rootElement);

// Before any terminal mounts: unbounded persisted scrollback wedged the
// renderer once it grew to hundreds of orphaned buffers (23.7 MB observed).
pruneExpiredTerminalState();
// Keys from removed features otherwise live on user profiles forever.
sweepDeadPersistedKeys();
startFreezeReporter();
startAnimationSync();
// React's dev build records a timing entry for every render and the window keeps
// them all: gigabytes in a day, until the system kills it.
if (import.meta.env.DEV) setInterval(() => performance.clearMeasures(), 60_000);
// Pauses CSS animations while the window is hidden (globals.css), and puts them
// back in step once it shows again.
document.addEventListener("visibilitychange", () => {
	document.documentElement.toggleAttribute("data-hidden", document.hidden);
	syncAnimations(document.getAnimations());
});

const router = createRouter({
	routeTree,
	history: persistentHistory,
	defaultPreload: "intent",
	defaultNotFoundComponent: NotFound,
	context: {
		queryClient: electronQueryClient,
	},
});

const unsubscribe = router.subscribe("onResolved", (event) => {
	posthog.capture("$pageview", {
		$current_url: event.toLocation.pathname,
		$pathname: event.toLocation.pathname,
	});
});

const handleDeepLink = (path: string) => {
	console.log("[deep-link] Navigating to:", path);
	// `href`, not `to`: a link like odin://sessions?q=...&open=... carries a query.
	router.navigate({ href: path });
};
const ipcRenderer = window.ipcRenderer as typeof window.ipcRenderer | undefined;
if (ipcRenderer) {
	ipcRenderer.on("deep-link-navigate", handleDeepLink);
} else {
	reportBootError(
		"Renderer preload not available (window.ipcRenderer missing)",
	);
}

if (import.meta.hot) {
	import.meta.hot.dispose(() => {
		unsubscribe();
		if (ipcRenderer) {
			ipcRenderer.off("deep-link-navigate", handleDeepLink);
		}
		cleanupBootErrorHandling();
	});
}

declare module "@tanstack/react-router" {
	interface Register {
		router: typeof router;
	}
}

if (!rootElement) {
	reportBootError("Missing <app> root element");
} else if (!isBootErrorReported()) {
	ReactDom.createRoot(rootElement).render(
		<BootErrorBoundary
			onError={(error) => reportBootError("Render failed", error)}
		>
			{/* framer-motion skips transform/layout animations when the OS asks for less motion. */}
			<MotionConfig reducedMotion="user">
				<RouterProvider router={router} />
			</MotionConfig>
		</BootErrorBoundary>,
	);
	markBootMounted();
}
