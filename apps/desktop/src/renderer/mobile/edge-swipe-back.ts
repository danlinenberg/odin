const EDGE_ZONE_PX = 24;
const DECIDE_DIRECTION_AFTER_PX = 10;
const GO_BACK_PAST_SCREEN_FRACTION = 0.35;
const FLICK_PX_PER_MS = 0.5;
const SLIDE_MS = 220;

type Drag = {
	startX: number;
	startY: number;
	isHorizontal: boolean | null;
	dx: number;
	lastX: number;
	lastTime: number;
	speed: number;
};

let drag: Drag | null = null;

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

function slideScreen(dx: number, animate: boolean) {
	const screen = document.getElementById("root");
	if (!screen) return;
	screen.style.transition = animate ? `transform ${SLIDE_MS}ms ease-out` : "";
	screen.style.transform = `translateX(${dx}px)`;
	screen.style.boxShadow = "-8px 0 24px rgb(0 0 0 / 0.35)";
}

function settleScreen() {
	const screen = document.getElementById("root");
	if (!screen) return;
	screen.style.transition = "";
	screen.style.transform = "";
	screen.style.boxShadow = "";
}

function onTouchStart(event: TouchEvent) {
	const touch = event.touches[0];
	const startsAtLeftEdge =
		event.touches.length === 1 && touch && touch.clientX <= EDGE_ZONE_PX;
	if (!startsAtLeftEdge || onBoard()) return;
	if (inFixedLayer(event.target as Element | null)) return;
	drag = {
		startX: touch.clientX,
		startY: touch.clientY,
		isHorizontal: null,
		dx: 0,
		lastX: touch.clientX,
		lastTime: event.timeStamp,
		speed: 0,
	};
}

function onTouchMove(event: TouchEvent) {
	const touch = event.touches[0];
	if (!drag || !touch) return;
	const dx = touch.clientX - drag.startX;
	const dy = touch.clientY - drag.startY;
	if (drag.isHorizontal === null) {
		if (Math.hypot(dx, dy) < DECIDE_DIRECTION_AFTER_PX) return;
		drag.isHorizontal = dx > Math.abs(dy);
		if (!drag.isHorizontal) {
			drag = null;
			return;
		}
	}
	event.preventDefault();
	const elapsed = event.timeStamp - drag.lastTime;
	if (elapsed > 0) drag.speed = (touch.clientX - drag.lastX) / elapsed;
	drag.lastX = touch.clientX;
	drag.lastTime = event.timeStamp;
	drag.dx = Math.max(0, dx);
	slideScreen(drag.dx, false);
}

function onTouchEnd() {
	const ended = drag;
	drag = null;
	if (!ended?.isHorizontal) return;
	const goesBack =
		ended.dx > innerWidth * GO_BACK_PAST_SCREEN_FRACTION ||
		ended.speed > FLICK_PX_PER_MS;
	slideScreen(goesBack ? innerWidth : 0, true);
	setTimeout(() => {
		if (goesBack) location.hash = "#/";
		requestAnimationFrame(settleScreen);
	}, SLIDE_MS);
}

export function startEdgeSwipeBack() {
	if (!inNativeApp()) return;
	document.addEventListener("touchstart", onTouchStart, { passive: true });
	document.addEventListener("touchmove", onTouchMove, { passive: false });
	document.addEventListener("touchend", onTouchEnd);
	document.addEventListener("touchcancel", onTouchEnd);
}
