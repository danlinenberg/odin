/**
 * Google's "Complete sign-in using your passkey" step. The in-app browser has
 * WebAuthn off (Electron can't show the Touch ID prompt), so this page waits
 * until you click "Try another way".
 */
export function isGooglePasskeyPage(url: string): boolean {
	return /^https:\/\/accounts\.google\.com\/[^?#]*\/challenge\/pk(?:[/?#]|$)/.test(
		url,
	);
}
