import { listProfiles, readProfileConfig } from "lib/trpc/routers/odin-config";
import { type FoundEmail, searchGmail } from "./gmail-imap";

/** The Gmail row's error, and a profile's in `service=gmail`, when Gmail refuses the app password. */
export const GMAIL_SIGNED_OUT = "signed out - Reconnect";

/** Gmail's own words for a revoked or wrong app password, over IMAP. */
export const isGmailAuthFailure = (error: unknown) =>
	/AUTHENTICATIONFAILED|Invalid credentials/i.test(
		error instanceof Error ? error.message : String(error),
	);

export interface GmailProfile {
	profile: string;
	address: string;
	password: string;
}

/** Every profile that has Gmail connected, in the profiles' own order. */
export function gmailProfiles(): GmailProfile[] {
	return listProfiles().flatMap(({ id, name }) => {
		const { gmailAddress, gmailAppPassword } = readProfileConfig(id);
		return gmailAddress && gmailAppPassword
			? [{ profile: name, address: gmailAddress, password: gmailAppPassword }]
			: [];
	});
}

/** The profiles a call reads: all of them, or the one named by profile name or Gmail address. */
export function pickGmailProfiles(
	all: GmailProfile[],
	wanted?: string,
): GmailProfile[] {
	const name = wanted?.trim().toLowerCase();
	if (!name) return all;
	return all.filter(
		(p) => p.profile.toLowerCase() === name || p.address.toLowerCase() === name,
	);
}

/** All the bodies of one answer together; odin-api's clip cuts a reply at 30,000. */
const BODY_BUDGET = 24_000;

export const plainText = (body: string) =>
	/<(html|body|div|p|table|br)\b/i.test(body)
		? body
				.replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, " ")
				.replace(/<[^>]+>/g, " ")
				.replace(/&nbsp;/g, " ")
				.replace(/\s+/g, " ")
				.trim()
		: body.trim();

/**
 * `action=service service=gmail`: a Gmail search (`path`, Gmail's own search
 * words) over every profile's Gmail, or one (`profile`). Read-only, and the
 * answer never carries a password. A profile whose app password Gmail refuses
 * answers `error` instead of `emails`, so the caller knows it is signed out
 * rather than empty.
 */
export async function gmailService(
	query: string,
	wanted?: string,
	limit = 10,
	all: GmailProfile[] = gmailProfiles(),
	search: typeof searchGmail = searchGmail,
): Promise<string> {
	if (!query.trim())
		return 'Need path: a Gmail search, e.g. path="from:alex@example.com newer_than:7d". Add profile=<profile name or Gmail address> for one profile, limit=<1-50> for more than 10 emails each.';
	if (all.length === 0)
		return "Gmail isn't connected in any profile - add it in Settings > Connections.";
	const picked = pickGmailProfiles(all, wanted);
	if (picked.length === 0)
		return `No profile "${wanted}" with Gmail - use ${all.map((p) => `${p.profile} (${p.address})`).join(" or ")}.`;
	const max = Math.min(Math.max(Math.trunc(limit) || 10, 1), 50);
	const found = await Promise.all(
		picked.map(async ({ profile, address, password }) => {
			try {
				const emails = await search({ address, password }, query, max);
				return { profile, address, emails };
			} catch (error) {
				return {
					profile,
					address,
					error: isGmailAuthFailure(error)
						? `${GMAIL_SIGNED_OUT} Gmail for the ${profile} profile in Settings > Connections`
						: error instanceof Error
							? error.message
							: String(error),
				};
			}
		}),
	);
	const count = found.reduce((n, p) => n + (p.emails?.length ?? 0), 0);
	const each = Math.floor(BODY_BUDGET / Math.max(count, 1));
	return JSON.stringify(
		found.map((p) =>
			p.emails
				? {
						...p,
						emails: p.emails.map((email: FoundEmail) => {
							const body = plainText(email.body);
							return {
								...email,
								body:
									body.length > each
										? `${body.slice(0, each)}... cut: narrow the search to read all of it`
										: body,
							};
						}),
					}
				: p,
		),
		null,
		1,
	);
}
