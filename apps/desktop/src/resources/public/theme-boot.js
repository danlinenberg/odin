// Apply saved theme class immediately to prevent flash of wrong colors
// This runs before React hydration to ensure correct initial appearance
(() => {
	let themeType;
	try {
		themeType = localStorage.getItem("theme-type");
		document.documentElement.classList.add(
			themeType === "light" ? "light" : "dark",
		);
		// Nothing saved yet: a new install, which starts with DEFAULT_THEME_ID.
		document.documentElement.dataset.theme =
			localStorage.getItem("theme-id") ?? "dark";
	} catch (_e) {
		document.documentElement.classList.add("dark");
	}
})();
