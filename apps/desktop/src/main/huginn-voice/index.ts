/**
 * Huginn's voice (Kokoro, on this computer's CPU), in a process of its own: the
 * model's memory goes when it ends, and a crash in its engine stays out of
 * Odin. Gets the voice's folder as its argument, then { id, text } messages;
 * answers each with { id, wav } in base64, null when there is nothing to say.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { InferenceSession, Tensor } from "onnxruntime-node";
import { pronouncer } from "./pronounce";
import { trimSilence, wavOf } from "./wav";

/** The most sounds the model takes at once. */
const MAX_SOUNDS = 510;
/** 1 is his reading pace; this is how people talk. */
const SPEED = 1.2;
/** The voice file holds one style of this size for each length of text. */
const STYLE = 256;

async function load(dir: string) {
	const json = async (name: string) =>
		JSON.parse(await readFile(join(dir, name), "utf8"));
	const [session, voice, tokenizer, gold, silver] = await Promise.all([
		InferenceSession.create(join(dir, "model.onnx")),
		readFile(join(dir, "george.bin")),
		json("tokenizer.json"),
		json("gold.json"),
		json("silver.json"),
	]);
	const styles = new Float32Array(new Uint8Array(voice).buffer);
	const ids: Record<string, number> = tokenizer.model.vocab;
	const pronounce = pronouncer(gold, silver);

	return async (text: string): Promise<string | null> => {
		const sounds = [...pronounce(text)]
			.flatMap((sound) => ids[sound] ?? [])
			.slice(0, MAX_SOUNDS);
		if (sounds.length === 0) return null;
		const from = Math.min(sounds.length, MAX_SOUNDS - 1) * STYLE;
		const { waveform } = await session.run({
			input_ids: new Tensor(
				"int64",
				BigInt64Array.from([0, ...sounds, 0], BigInt),
				[1, sounds.length + 2],
			),
			style: new Tensor("float32", styles.slice(from, from + STYLE), [
				1,
				STYLE,
			]),
			speed: new Tensor("float32", [SPEED], [1]),
		});
		return wavOf(trimSilence(waveform?.data as Float32Array)).toString(
			"base64",
		);
	};
}

const voice = load(process.argv[2] ?? "");
// Each request reports the failure; this one only keeps Node from ending first.
voice.catch(() => {});

process.on("message", async ({ id, text }: { id: number; text: string }) => {
	try {
		process.send?.({ id, wav: await (await voice)(text) });
	} catch (error) {
		process.send?.({ id, wav: null, error: String(error) });
	}
});
// Odin quit or crashed.
process.on("disconnect", () => process.exit(0));
