import { createElement } from "react";
import { CrowIcon } from "./CrowIcon";

type ToastClassNames = Partial<
	Record<
		| "toast"
		| "content"
		| "title"
		| "description"
		| "cancelButton"
		| "actionButton",
		string
	>
>;

/**
 * How a time-sensitive toast looks - a question waiting for you, Autopilot's
 * own notes, a teammate match: Huginn's raven and a purple outline, so it
 * stands out from plain toasts.
 */
export function huginnToast(classNames: ToastClassNames = {}) {
	return {
		icon: createElement(CrowIcon, { className: "size-5" }),
		classNames: {
			...classNames,
			toast: `border-violet-400/70! ring-1 ring-violet-500/40 shadow-lg! shadow-violet-500/25! ${classNames.toast ?? ""}`,
		},
	};
}
