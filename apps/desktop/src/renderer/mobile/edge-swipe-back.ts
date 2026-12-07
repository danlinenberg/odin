const EDGE_ZONE_PX = 24;
const DECIDE_DIRECTION_AFTER_PX = 10;
const LONG_PRESS_MS = 300;
const GO_BACK_PAST_SCREEN_FRACTION = 0.35;
const FLICK_PX_PER_MS = 0.5;
const FLICK_WINDOW_MS = 80;
const SLIDE_MS = 220;

type Sample = { x: number; time: number };

type Drag = {
	startX: number;
	startY: number;
	startTime: number;
	isHorizontal: boolean | null;
	dx: number;
	samples: Sample[];
};

let drag: Drag | null = null;
let sliding = false;

const onBoard = () =>
	location.hash === "" || location.hash === "#" || location.hash === "#/";

const inNativeApp = () =>
	!!(
		window as { Capacitor?: { isNativePlatform?: () => boolean } }
	).Capacitor?.isNativePlatform?.();

function inFixedLayer(element: Element | null) {
	for (let node = element; node && node !== document.body; ) {
		if (getComputedStyle(node).position === "fixed") return true;
		node = node.parentElement;
	}
	return false;
}

const hasTextSelected = () => !!getSelection()?.toString();

export function flickSpeed(samples: Sample[], releasedAt: number): number {
	const recent = samples.filter(
		(sample) => releasedAt - sample.time <= FLICK_WINDOW_MS,
	);
	const first = recent[0];
	const last = recent.at(-1);
	if (!first || !last || last.time === first.time) return 0;
	return (last.x - first.x) / (last.time - first.time);
}

export function releaseGoesBack(
	dx: number,
	screenWidth: number,
	speed: number,
): boolean {
	const flickedBackToCancel = speed < -FLICK_PX_PER_MS;
	if (flickedBackToCancel) return false;
	return (
		dx > screenWidth * GO_BACK_PAST_SCREEN_FRACTION || speed > FLICK_PX_PER_MS
	);
}

const screen = () => document.getElementById("root");

function moveScreen(dx: number, animate: boolean) {
	const root = screen();
	if (!root) return;
	for (const page of [document.documentElement, document.body]) {
		page.style.overflowX = "hidden";
		page.style.overflowX = "clip";
	}
	root.style.position = "relative";
	root.style.transition = animate ? `left ${SLIDE_MS}ms ease-out` : "";
	root.style.left = `${dx}px`;
	root.style.boxShadow = "-8px 0 24px rgb(0 0 0 / 0.35)";
}

function settleScreen() {
	const root = screen();
	if (!root) return;
	document.documentElement.style.overflowX = "";
	document.body.style.overflowX = "";
	root.style.position = "";
	root.style.transition = "";
	root.style.left = "";
	root.style.boxShadow = "";
}

const afterNextPaint = (run: () => void) =>
	requestAnimationFrame(() => requestAnimationFrame(run));

function slideTo(dx: number, then: () => void) {
	sliding = true;
	moveScreen(dx, true);
	setTimeout(then, SLIDE_MS);
}

function springBack() {
	slideTo(0, () => {
		settleScreen();
		sliding = false;
	});
}

function goToBoard() {
	const leavingHash = location.hash;
	slideTo(innerWidth, () => {
		const nothingElseOpenedMeanwhile = location.hash === leavingHash;
		if (nothingElseOpenedMeanwhile) location.hash = "#/";
		afterNextPaint(() => {
			settleScreen();
			sliding = false;
		});
	});
}

function onTouchStart(event: TouchEvent) {
	if (drag) {
		onTouchCancel();
		return;
	}
	const touch = event.touches[0];
	if (sliding || !touch || event.touches.length !== 1) return;
	if (touch.clientX > EDGE_ZONE_PX || onBoard() || hasTextSelected()) return;
	if (inFixedLayer(event.target as Element | null)) return;
	drag = {
		startX: touch.clientX,
		startY: touch.clientY,
		startTime: event.timeStamp,
		isHorizontal: null,
		dx: 0,
		samples: [{ x: touch.clientX, time: event.timeStamp }],
	};
}

function onTouchMove(event: TouchEvent) {
	const touch = event.touches[0];
	if (!drag || !touch) return;
	const dx = touch.clientX - drag.startX;
	const dy = touch.clientY - drag.startY;
	if (drag.isHorizontal === null) {
		const tooLongForASwipe = event.timeStamp - drag.startTime > LONG_PRESS_MS;
		if (tooLongForASwipe) {
			drag = null;
			return;
		}
		if (Math.hypot(dx, dy) < DECIDE_DIRECTION_AFTER_PX) return;
		drag.isHorizontal = dx > Math.abs(dy);
		if (!drag.isHorizontal) {
			drag = null;
			return;
		}
	}
	event.preventDefault();
	drag.samples.push({ x: touch.clientX, time: event.timeStamp });
	drag.dx = Math.max(0, dx);
	moveScreen(drag.dx, false);
}

function onTouchEnd(event: TouchEvent) {
	const ended = drag;
	drag = null;
	if (!ended?.isHorizontal) return;
	const speed = flickSpeed(ended.samples, event.timeStamp);
	if (releaseGoesBack(ended.dx, innerWidth, speed)) goToBoard();
	else springBack();
}

function onTouchCancel() {
	const cancelled = drag;
	drag = null;
	if (cancelled?.isHorizontal) springBack();
}

function listenToMovesOffTheBoard() {
	if (onBoard()) document.removeEventListener("touchmove", onTouchMove);
	else document.addEventListener("touchmove", onTouchMove, { passive: false });
}

function onHashChange() {
	listenToMovesOffTheBoard();
	if (!drag) return;
	drag = null;
	settleScreen();
}

export function startEdgeSwipeBack() {
	if (!inNativeApp()) return;
	document.addEventListener("touchstart", onTouchStart, { passive: true });
	listenToMovesOffTheBoard();
	document.addEventListener("touchend", onTouchEnd);
	document.addEventListener("touchcancel", onTouchCancel);
	window.addEventListener("hashchange", onHashChange);
}
