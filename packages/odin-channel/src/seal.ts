import { chacha20poly1305 } from "@noble/ciphers/chacha.js";
import { managedNonce } from "@noble/ciphers/utils.js";

/**
 * Seals a text for one phone outside the channel: a notification travels
 * through the relay and Apple, which must not read it. The answer is base64 of
 * nonce + ciphertext + tag, what CryptoKit's `ChaChaPoly.SealedBox(combined:)`
 * opens (apps/mobile/ios/App/OdinNotification). A fresh random nonce each time.
 */
export function sealText(key: Uint8Array, text: string): string {
	const sealed = managedNonce(chacha20poly1305)(key).encrypt(
		new TextEncoder().encode(text),
	);
	return btoa(String.fromCharCode(...sealed));
}

/** The phone's half, as the extension does it; throws on a wrong key or a changed byte. */
export function openText(key: Uint8Array, sealed: string): string {
	const bytes = Uint8Array.from(atob(sealed), (c) => c.charCodeAt(0));
	return new TextDecoder().decode(
		managedNonce(chacha20poly1305)(key).decrypt(bytes),
	);
}
