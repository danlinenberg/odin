/**
 * Huginn's voice: what he says of a reply, and saying it with the renderer's
 * own speech synthesis (built into macOS, nothing to install).
 */

/**
 * Markdown as words to say: code blocks dropped (they are for the eye), inline
 * code and emphasis marks gone, a link read as its text, headings, bullets and
 * quote marks off the line starts, a table's cells read in turn.
 */
export function spokenWords(markdown: string): string {
	return (
		markdown
			.replace(/```[\s\S]*?(?:```|$)/g, " ")
			.replace(/`([^`\n]*)`/g, "$1")
			.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
			.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
			.replace(/<\/?[a-z][^<>\n]*>/gi, " ")
			.replace(/^[ \t]*#{1,6}[ \t]+/gm, "")
			.replace(/^[ \t]*[-*+][ \t]+/gm, "")
			.replace(/^[ \t]*>[ \t]?/gm, "")
			.replace(/^[ \t]*(?:[-*_][ \t]*){3,}$/gm, "")
			.replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, "$2")
			.replace(/(^|[^\w*])[*_](?=\S)([^*_\n]*?\S)[*_](?![\w*])/g, "$1$2")
			.replace(/~~(?=\S)([\s\S]*?\S)~~/g, "$1")
			// A table: its separator row says nothing, its pipes become pauses.
			.replace(
				/^[ \t]*\|?[ \t]*:?-{2,}:?[ \t]*(?:\|[ \t]*:?-{2,}:?[ \t]*)*\|?[ \t]*$/gm,
				"",
			)
			.replace(/[ \t]*\|[ \t]*/g, ", ")
			.replace(/[ \t]+/g, " ")
			.replace(/^[ ,]+|[ ,]+$/gm, "")
			.replace(/\n{2,}/g, "\n")
			.trim()
	);
}

type Message = { role: "user" | "assistant"; text: string; at: string | null };

/** His answer to a question asked at `since`: the newest reply written after it. */
export function replySince(messages: Message[], since: number): string | null {
	const reply = messages.findLast(
		({ role, text, at }) =>
			role === "assistant" && text.trim() && at && Date.parse(at) >= since,
	);
	return reply?.text ?? null;
}

/** Added to the hidden note of a question asked out loud. */
export const SPOKEN_NOTE =
	"I asked this out loud and your reply is read to me. This replaces how your replies usually look: answer in one to three short sentences, the way you would say it, with no lists, headings, code or bare URLs. Still name each session as its link: only the title is read. My words are a transcript, so a word can be misheard: go by what makes sense.";

// macOS's joke voices and its old robotic ones (MacinTalk, Eloquence).
const POOR_VOICES =
	/^(albert|bad news|bahh|bells|boing|bubbles|cellos|good news|jester|organ|superstar|trinoids|whisper|wobble|zarvox|fred|junior|kathy|ralph|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;

/**
 * The best English voice installed: a Premium download, then an Enhanced one,
 * then any natural voice, US English first. Null leaves the system default.
 */
export function bestVoice(
	voices: readonly SpeechSynthesisVoice[],
): SpeechSynthesisVoice | null {
	const score = (v: SpeechSynthesisVoice) =>
		(/\(premium\)/i.test(v.name) ? 4 : /\(enhanced\)/i.test(v.name) ? 2 : 0) +
		(v.lang.replace("_", "-").toLowerCase() === "en-us" ? 1 : 0);
	let best: SpeechSynthesisVoice | null = null;
	for (const v of voices) {
		if (!/^en/i.test(v.lang) || POOR_VOICES.test(v.name)) continue;
		if (!best || score(v) > score(best)) best = v;
	}
	return best;
}

// Held so its end is ours to hear: Chromium lets go of an utterance nobody
// references mid-sentence, and its onend never fires.
let current: SpeechSynthesisUtterance | null = null;

/** Say `text`, in place of whatever was being said. `onDone` is not called once cut. */
export function speak(text: string, onDone: () => void): void {
	stopSpeaking();
	const voices = globalThis.speechSynthesis?.getVoices() ?? [];
	// No voice installed: nothing would play, and no end would come.
	if (!text || voices.length === 0) {
		onDone();
		return;
	}
	const utterance = new SpeechSynthesisUtterance(text);
	utterance.voice = bestVoice(voices);
	const done = () => {
		if (current !== utterance) return;
		current = null;
		onDone();
	};
	utterance.onend = done;
	utterance.onerror = done;
	current = utterance;
	speechSynthesis.speak(utterance);
}

export function stopSpeaking(): void {
	current = null;
	globalThis.speechSynthesis?.cancel();
}
