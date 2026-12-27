import { toast } from "@odin/ui/sonner";
import { useNavigate } from "@tanstack/react-router";
import { useSimpleMode } from "renderer/stores/simple-mode";
import { usePendingFocus } from "../hooks/usePendingFocus";

/** Leaves Simple mode: on a session (its terminal, code and diff), or a page. */
export function useOpenInFull() {
	const navigate = useNavigate();
	return (paneId?: string, page: "/all" | "/agent-talk" = "/all") => {
		useSimpleMode.getState().setOn(false);
		if (paneId) usePendingFocus.getState().focus(paneId);
		void navigate({ to: paneId ? "/board" : page });
		toast("This is the full Odin", {
			action: {
				label: "Back to Simple mode",
				onClick: () => useSimpleMode.getState().setOn(true),
			},
		});
	};
}
