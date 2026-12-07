const isBoardHash = (hash: string) =>
	hash === "" || hash === "#" || hash === "#/";

let cameFromHash = "";

function putBoardUnderScreenOpenedDirectly() {
	const openedOnScreen = location.hash;
	if (isBoardHash(openedOnScreen)) return;
	history.replaceState(history.state, "", "#/");
	history.pushState(history.state, "", openedOnScreen);
	cameFromHash = "#/";
}

function boardLinkGoesBack(event: MouseEvent) {
	const boardLink = (event.target as Element | null)?.closest('a[href="#/"]');
	const boardIsOneStepBack =
		!isBoardHash(location.hash) && isBoardHash(cameFromHash);
	if (!boardLink || !boardIsOneStepBack) return;
	event.preventDefault();
	history.back();
}

export function startBackNavigation() {
	putBoardUnderScreenOpenedDirectly();
	window.addEventListener("hashchange", (event) => {
		cameFromHash = new URL(event.oldURL).hash;
	});
	document.addEventListener("click", boardLinkGoesBack);
}
