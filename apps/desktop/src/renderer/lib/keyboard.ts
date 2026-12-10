/**
 * Is someone already typing somewhere? A terminal re-asserts DOM focus at
 * several unprompted moments - when its xterm is (re)created, when a cold
 * restore lands, when the board's drawer re-runs on its 5s poll - and none of
 * those are the user asking for it. If a box is open over the pane (quick add,
 * rename, a dialog's fields, an open menu), taking the keyboard off it mid-word sends the
 * rest of the sentence to the session.
 *
 * xterm's own input is a textarea, so it can't count as "someone else".
 */
export const isTypingElsewhere = (active: Element | null) =>
	!!active &&
	!active.classList.contains("xterm-helper-textarea") &&
	((active as HTMLElement).isContentEditable ||
		/^(?:INPUT|TEXTAREA|SELECT)$/.test(active.tagName) ||
		// An open dropdown holds focus on its menu, not a field; taking it closes
		// the menu out from under a hovering pointer.
		!!active.closest('[role="menu"],[role="listbox"],[role="dialog"]'));

/**
 * The unprompted-refocus guard, at the call sites that just want to ask.
 *
 * An open modal (New task, a prompt dialog) also holds the keyboard when focus
 * has slipped to <body>: a click on its header, padding or resize corner blurs
 * the field, and the drawer's next poll would hand the keys to the session.
 */
export const canClaimKeyboard = () =>
	!isTypingElsewhere(document.activeElement) &&
	!document.querySelector('[aria-modal="true"]');

/** A pause this long after the last keystroke and a bare key is a shortcut again. */
export const TYPING_GRACE_MS = 5_000;

/**
 * Is a bare key the rest of a sentence? A text field can go away mid-word
 * with nobody leaving it: the reply box makes way for a question from Claude,
 * a session ends or restarts, a terminal is re-created. Focus falls to the
 * page, and the next letters would each run a single-key shortcut ("t" opens
 * Tasks). So a bare key that lands on nothing right after one typed into a
 * field is still typing. Enter, Esc, Tab and a click are how you leave a
 * field yourself: after those, keys are shortcuts again at once.
 */
export function typingTracker(graceMs = TYPING_GRACE_MS) {
	let typedAt = Number.NEGATIVE_INFINITY;
	return {
		/** Every keydown, with where it landed. True when it is stranded typing. */
		keydown(
			key: string,
			where: "field" | "nowhere" | "elsewhere",
			at: number,
		): boolean {
			if (key === "Enter" || key === "Escape" || key === "Tab") {
				typedAt = Number.NEGATIVE_INFINITY;
				return false;
			}
			if (where === "field") typedAt = at;
			if (where !== "nowhere" || at - typedAt >= graceMs) return false;
			typedAt = at;
			return true;
		},
		pointerdown() {
			typedAt = Number.NEGATIVE_INFINITY;
		},
	};
}

const typing = typingTracker();
let strandedKey: Event | null = null;
if (typeof window !== "undefined") {
	window.addEventListener(
		"keydown",
		(event) => {
			const target = event.target as HTMLElement | null;
			const active = document.activeElement;
			const stranded = typing.keydown(
				event.key,
				target?.isContentEditable ||
					/^(?:INPUT|TEXTAREA)$/.test(target?.tagName ?? "")
					? "field"
					: !active || active === document.body
						? "nowhere"
						: "elsewhere",
				event.timeStamp,
			);
			strandedKey = stranded ? event : null;
		},
		true,
	);
	window.addEventListener("pointerdown", typing.pointerdown, true);
}

/** True for a key typed after its text field went away: bare, it is no shortcut. */
export const isStrandedTyping = (event: KeyboardEvent) => event === strandedKey;
