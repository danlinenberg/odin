import { toast } from "@odin/ui/sonner";
import { useNavigate } from "@tanstack/react-router";
import { useSimpleMode } from "renderer/stores/simple-mode";
import { usePendingFocus } from "../hooks/usePendingFocus";

/** Leaves Simple mode: on a session (its terminal, code and diff), or on Tasks. */
export function useOpenInFull() {
	const navigate = useNavigate();
	return (paneId?: string) => {
		useSimpleMode.getState().setOn(false);
		if (paneId) usePendingFocus.getState().focus(paneId);
		void navigate({ to: paneId ? "/board" : "/all" });
		const notice = toast("This is the full Odin", {
			action: {
				label: "Back to Simple mode",
				onClick: () => useSimpleMode.getState().setOn(true),
			},
		});
		// However you go back, the notice goes too.
		const stop = useSimpleMode.subscribe((s) => {
			if (!s.on) return;
			toast.dismiss(notice);
			stop();
		});
	};
}
