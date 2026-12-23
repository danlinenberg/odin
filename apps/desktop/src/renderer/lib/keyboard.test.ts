import { afterEach, describe, expect, it } from "bun:test";
import { canClaimKeyboard, isTypingElsewhere, typingTracker } from "./keyboard";

/** No DOM in bun:test - the predicate reads four properties, so a stand-in
    carrying those four exercises every branch. */
const element = (
	tagName: string,
	className = "",
	isContentEditable = false,
	inMenu = false,
) =>
	({
		tagName,
		isContentEditable,
		classList: { contains: (name: string) => className === name },
		closest: () => (inMenu ? {} : null),
	}) as unknown as Element;

describe("isTypingElsewhere", () => {
	it("yields to a field the user is typing in", () => {
		expect(isTypingElsewhere(element("INPUT"))).toBe(true);
		expect(isTypingElsewhere(element("TEXTAREA"))).toBe(true);
		expect(isTypingElsewhere(element("SELECT"))).toBe(true);
		expect(isTypingElsewhere(element("DIV", "", true))).toBe(true);
	});

	it("yields to an open menu, which holds focus on a plain div", () => {
		expect(isTypingElsewhere(element("DIV", "", false, true))).toBe(true);
	});

	it("does not count the terminal's own input or an idle page", () => {
		expect(
			isTypingElsewhere(element("TEXTAREA", "xterm-helper-textarea")),
		).toBe(false);
		expect(isTypingElsewhere(element("BODY"))).toBe(false);
		expect(isTypingElsewhere(null)).toBe(false);
	});
});

describe("canClaimKeyboard", () => {
	const realDocument = globalThis.document;
	afterEach(() => {
		globalThis.document = realDocument;
	});
	const withDocument = (activeElement: Element | null, modalOpen: boolean) => {
		globalThis.document = {
			activeElement,
			querySelector: () => (modalOpen ? {} : null),
		} as unknown as Document;
	};

	it("claims an idle page", () => {
		withDocument(element("BODY"), false);
		expect(canClaimKeyboard()).toBe(true);
	});

	it("leaves the keyboard alone while a modal is open, even with focus on body", () => {
		withDocument(element("BODY"), true);
		expect(canClaimKeyboard()).toBe(false);
	});
});

describe("typingTracker", () => {
	it("keeps bare keys as typing when the field goes away mid-word", () => {
		const typing = typingTracker(5_000);
		expect(typing.keydown("h", "field", 0)).toBe(false);
		// The reply box is gone: "t" would open Tasks, "h" Session History.
		expect(typing.keydown("t", "nowhere", 300)).toBe(true);
		expect(typing.keydown("h", "nowhere", 4_000)).toBe(true);
		// Each one counts as a keystroke, so a long sentence stays typing.
		expect(typing.keydown("e", "nowhere", 8_000)).toBe(true);
	});

	it("gives shortcuts back after a pause, a click, Enter, Esc or Tab", () => {
		const typing = typingTracker(5_000);
		typing.keydown("h", "field", 0);
		expect(typing.keydown("t", "nowhere", 5_000)).toBe(false);
		typing.keydown("h", "field", 6_000);
		typing.pointerdown();
		expect(typing.keydown("t", "nowhere", 6_100)).toBe(false);
		for (const leave of ["Enter", "Escape", "Tab"]) {
			typing.keydown("h", "field", 7_000);
			expect(typing.keydown(leave, "field", 7_100)).toBe(false);
			expect(typing.keydown("t", "nowhere", 7_200)).toBe(false);
		}
	});

	it("leaves focused controls and a page nobody typed on alone", () => {
		const typing = typingTracker(5_000);
		expect(typing.keydown("t", "nowhere", 0)).toBe(false);
		typing.keydown("h", "field", 1_000);
		expect(typing.keydown("t", "elsewhere", 1_200)).toBe(false);
	});
});
