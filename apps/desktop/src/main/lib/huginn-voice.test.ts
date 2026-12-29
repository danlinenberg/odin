import { afterEach, expect, mock, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { trimSilence, wavOf } from "../huginn-voice/wav";
import { fetchFile } from "./huginn-voice";

const realFetch = globalThis.fetch;
afterEach(() => {
	globalThis.fetch = realFetch;
});

test("a file is kept only when its hash is right, and fetched once", async () => {
	const dir = mkdtempSync(join(tmpdir(), "huginn-voice-"));
	const fetched = mock(async () => new Response("voice"));
	globalThis.fetch = fetched as unknown as typeof fetch;
	const url = "https://example.com/model";
	await expect(
		fetchFile({ name: "model", url, sha256: "0".repeat(64) }, dir),
	).rejects.toThrow("not the file");
	expect(readdirSync(dir)).toEqual([]);

	const sha256 = createHash("sha256").update("voice").digest("hex");
	await fetchFile({ name: "model", url, sha256 }, dir);
	await fetchFile({ name: "model", url, sha256 }, dir);
	expect(readFileSync(join(dir, "model"), "utf8")).toBe("voice");
	expect(fetched).toHaveBeenCalledTimes(2);
});

test("samples become a 16-bit WAV", () => {
	const wav = wavOf(new Float32Array([0, 1, -2]));
	expect(wav.length).toBe(50);
	expect(wav.toString("latin1", 0, 4)).toBe("RIFF");
	expect(wav.readUInt32LE(40)).toBe(6);
	expect([44, 46, 48].map((at) => wav.readInt16LE(at))).toEqual([
		0, 32767, -32767,
	]);
});

test("the silence around a sentence is cut to a breath", () => {
	const samples = new Float32Array(48_000);
	samples.fill(0.5, 20_000, 30_000);
	expect(trimSilence(samples).length).toBe(1_200 + 10_000 + 4_800);
	expect(trimSilence(new Float32Array(10)).length).toBe(10);
});
