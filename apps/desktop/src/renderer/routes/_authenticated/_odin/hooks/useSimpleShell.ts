import { useEffect } from "react";
import { useSimpleMode } from "renderer/stores/simple-mode";
import { useFirstRun } from "./useFirstRun";

/**
 * Whether the active profile is in Simple mode. One never used before starts
 * in it; one that already has work keeps full Odin until you switch.
 */
export function useSimpleShell(): boolean {
	const { activeId, isLoading, stage } = useFirstRun();
	const last = useSimpleMode((s) => s.on);
	const saved = useSimpleMode((s) => s.profiles[activeId]);
	const enter = useSimpleMode((s) => s.enter);
	const isKnown = !isLoading && stage !== "checking";
	const isNew = stage !== "board";
	useEffect(() => {
		if (isKnown) enter(activeId, isNew);
	}, [isKnown, activeId, isNew, enter]);
	// Until the profile is known: as the window was last.
	return isLoading && !isNew ? last : (saved ?? isNew);
}
