/**
 * Puts endless animations (spinners, pulses, the bell) on one shared clock, so
 * icons that appeared at different moments still turn together. Each keeps its
 * own animation-delay. A paused one is left alone: setting startTime resumes it.
 */
export function syncAnimations(animations: Animation[]): void {
	for (const animation of animations) {
		if (
			animation.playState === "running" &&
			animation.effect?.getTiming().iterations === Number.POSITIVE_INFINITY
		) {
			animation.startTime = 0;
		}
	}
}

export function startAnimationSync(): void {
	document.addEventListener("animationstart", (event) =>
		syncAnimations((event.target as Element).getAnimations()),
	);
}
