import { expect, test } from "bun:test";
import { ensureValidShape } from "./index";
import { defaultAppState } from "./schemas";

test("a new install starts with Odin Grey", () => {
	const { themeState } = ensureValidShape(defaultAppState);
	expect(themeState.activeThemeId).toBe("grey");
	expect(themeState.systemDarkThemeId).toBe("grey");
});

test("an install from before Odin Grey keeps Odin Dark", () => {
	const saved = { activeThemeId: "dark", customThemes: [] };
	expect(ensureValidShape({ themeState: saved }).themeState).toMatchObject({
		activeThemeId: "dark",
		systemDarkThemeId: "dark",
	});
	const following = { activeThemeId: "system", customThemes: [] };
	expect(
		ensureValidShape({ themeState: following }).themeState.systemDarkThemeId,
	).toBe("dark");
	expect(ensureValidShape({}).themeState.activeThemeId).toBe("dark");
});
