import { type ChildProcess, fork } from "node:child_process";
import { createHash } from "node:crypto";
import { createWriteStream, existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { ODIN_HOME_DIR } from "./app-environment";

/**
 * Huginn's voice: Kokoro (Apache 2.0) and its pronunciation dictionaries,
 * downloaded once, the first time you talk with him. Every file is pinned to
 * one version and checked against its hash. src/main/huginn-voice runs it.
 */
const KOKORO =
	"https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231";
const MISAKI =
	"https://raw.githubusercontent.com/hexgrad/misaki/fba1236595f2d2bf21d414ba6e57d25256afada3/misaki/data";
const FILES = [
	{
		name: "tokenizer.json",
		url: `${KOKORO}/tokenizer.json`,
		sha256: "77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34",
	},
	{
		name: "george.bin",
		url: `${KOKORO}/voices/bm_george.bin`,
		sha256: "c4b235a4c1f2cd3b939fed08b899ce9385638b763f7b73a59616c4fc9bd6c9bc",
	},
	{
		name: "gold.json",
		url: `${MISAKI}/gb_gold.json`,
		sha256: "29e62f4b60261c88f7f3c2c7811ca3825978948090b72d2b27d565b729282f71",
	},
	{
		name: "silver.json",
		url: `${MISAKI}/gb_silver.json`,
		sha256: "48131e2d92ccc41655f4543e87e0f938e71463eb5a54be7f0693bb712ebb6bce",
	},
	{
		name: "model.onnx",
		url: `${KOKORO}/onnx/model_quantized.onnx`,
		sha256: "fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478",
	},
];

/** The model leaves memory this long after he last spoke. */
const IDLE_MS = 5 * 60_000;
/** Longer than this for one sentence: the computer's own voice says it. */
const SAY_MS = 20_000;

const dir = join(ODIN_HOME_DIR, "huginn-voice");

/** Download one file; it gets its name only once its hash is right. */
export async function fetchFile(
	{ name, url, sha256 }: (typeof FILES)[number],
	into: string,
): Promise<void> {
	const path = join(into, name);
	if (existsSync(path)) return;
	const partial = `${path}.partial`;
	try {
		const response = await fetch(url);
		if (!response.ok || !response.body)
			throw new Error(`${url} answered ${response.status}`);
		const hash = createHash("sha256");
		const chunks = response.body as unknown as AsyncIterable<Uint8Array>;
		await pipeline(async function* () {
			for await (const chunk of chunks) {
				hash.update(chunk);
				yield chunk;
			}
		}, createWriteStream(partial));
		if (hash.digest("hex") !== sha256)
			throw new Error(`${name} is not the file Odin expects`);
		await rename(partial, path);
	} catch (error) {
		await rm(partial, { force: true });
		throw error;
	}
}

let downloading = false;

async function fetchAll(): Promise<void> {
	await mkdir(dir, { recursive: true });
	for (const file of FILES) await fetchFile(file, dir);
}

let child: ChildProcess | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;
let lastId = 0;
const waiting = new Map<number, (wav: string | null) => void>();

function voiceProcess(): ChildProcess {
	clearTimeout(idle);
	idle = setTimeout(() => child?.kill(), IDLE_MS);
	idle.unref();
	if (child) return child;
	// fork() runs Electron's binary as plain Node.
	const started = fork(join(__dirname, "huginn-voice.js"), [dir]);
	child = started;
	started.on(
		"message",
		({
			id,
			wav,
			error,
		}: {
			id: number;
			wav: string | null;
			error?: string;
		}) => {
			if (error) console.warn("[huginn-voice]", error);
			waiting.get(id)?.(wav);
		},
	);
	const gone = (why: unknown) => {
		if (child !== started) return;
		child = null;
		if (waiting.size) console.warn("[huginn-voice] ended:", why);
		for (const answer of [...waiting.values()]) answer(null);
	};
	started.on("error", gone);
	started.on("exit", gone);
	return started;
}

const downloaded = () => FILES.every(({ name }) => existsSync(join(dir, name)));

/** Talk was pressed: load his voice, or start its download. */
export function prepareHuginnVoice(): "ready" | "downloading" | "off" {
	// The smoke test must not pull 100 MB, and checks the computer's own voice.
	if (process.env.ODIN_SMOKE) return "off";
	if (downloaded()) {
		voiceProcess();
		return "ready";
	}
	if (!downloading) {
		downloading = true;
		void fetchAll()
			.catch((error) => console.warn("[huginn-voice] download failed:", error))
			.finally(() => {
				downloading = false;
			});
	}
	return "downloading";
}

/** One sentence as a WAV file in base64; null when his voice can't say it. */
export async function huginnSays(text: string): Promise<string | null> {
	if (process.env.ODIN_SMOKE || !downloaded()) return null;
	const id = ++lastId;
	const voice = voiceProcess();
	return new Promise((resolve) => {
		const answer = (wav: string | null) => {
			clearTimeout(timer);
			waiting.delete(id);
			resolve(wav);
		};
		const timer = setTimeout(() => answer(null), SAY_MS);
		waiting.set(id, answer);
		voice.send({ id, text }, (error) => {
			if (error) answer(null);
		});
	});
}
