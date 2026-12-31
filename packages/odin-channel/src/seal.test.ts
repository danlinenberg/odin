import { expect, test } from "bun:test";
import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { openText, sealText } from "./seal";

const key = new Uint8Array(32).fill(7);

test("only the key opens a sealed text, and a changed byte fails", () => {
	const text = "Fix the login - שלום 🎉";
	const sealed = sealText(key, text);
	expect(openText(key, sealed)).toBe(text);
	expect(sealText(key, text)).not.toBe(sealed);
	expect(() => openText(new Uint8Array(32), sealed)).toThrow();
	const bytes = Buffer.from(sealed, "base64");
	bytes[20] ^= 1;
	expect(() => openText(key, bytes.toString("base64"))).toThrow();
});

test("the layout is CryptoKit's combined one: 12-byte nonce, ciphertext, 16-byte tag", () => {
	const bytes = new Uint8Array(Buffer.from(sealText(key, "hi"), "base64"));
	expect(bytes).toHaveLength(12 + 2 + 16);
	expect(
		chacha20poly1305(key, bytes.subarray(0, 12)).decrypt(bytes.subarray(12)),
	).toEqual(new TextEncoder().encode("hi"));
});
