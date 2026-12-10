/**
 * Slack tools a session must never call: each posts a message as the user,
 * carries Odin's footer and can't be taken back. Denied in Claude's settings,
 * on this computer and on remote hosts - a deny rule holds even under
 * --dangerously-skip-permissions.
 */
export const SLACK_SEND_TOOLS = [
	"mcp__plugin_slack_slack__slack_send_message",
	"mcp__claude_ai_Slack__slack_send_message",
];

/** Scheduled sends post later as the user - blocked like a send. */
const SLACK_SCHEDULE_TOOLS = [
	"mcp__plugin_slack_slack__slack_schedule_message",
	"mcp__claude_ai_Slack__slack_schedule_message",
];

export const SLACK_DENY_RULES = [...SLACK_SEND_TOOLS, ...SLACK_SCHEDULE_TOOLS];

/** Each send tool's `_draft` twin: allowed so drafts stay prompt-free. */
export const SLACK_ALLOW_RULES = SLACK_SEND_TOOLS.map(
	(tool) => `${tool}_draft`,
);

/**
 * One session may send while the setting is off (the card's "Let this session
 * send Slack messages"). A deny rule can't tell sessions apart, so while any
 * session has that tick the deny rules are lifted and this PreToolUse hook
 * holds the block instead: it asks Odin whether the calling session
 * ($ODIN_PANE_ID) has the tick, and denies the call on any other answer - no
 * Odin, a session Odin didn't start, a host whose laptop is asleep. Inline,
 * with no script file, so a remote host's settings.json can carry it too.
 */
export const SLACK_SEND_HOOK_MARKER = "/slack/send-allowed?pane=";
/** Anchored: Claude Code reads a matcher as an unanchored regex, and a draft tool's name starts with a send tool's. */
export const SLACK_SEND_HOOK_MATCHER = `^(${SLACK_DENY_RULES.join("|")})$`;
/** The reason sits in single quotes in the hook's shell command: no apostrophes. */
export const SLACK_SEND_HOOK_DENY = JSON.stringify({
	hookSpecificOutput: {
		hookEventName: "PreToolUse",
		permissionDecision: "deny",
		permissionDecisionReason:
			"Sending Slack messages is off for this session. Write a draft for the user to send. To let this session send, the user right-clicks its card in Odin > More > Let this session send Slack messages.",
	},
});
export const SLACK_SEND_HOOK_COMMAND = `r=$([ -n "$ODIN_PORT" ] && [ -n "$ODIN_PANE_ID" ] && curl -sf -m 8 "http://127.0.0.1:$ODIN_PORT${SLACK_SEND_HOOK_MARKER}$ODIN_PANE_ID"); [ "$r" = yes ] || printf %s '${SLACK_SEND_HOOK_DENY}'`;

/**
 * Claude's permission lists with Odin's Slack rules applied: the send and
 * schedule tools denied unless `allowSend`, the draft tools always allowed.
 * Allowing takes back only Odin's own deny rules; anything else stays.
 */
export function withSlackRules(
	permissions: { deny?: unknown; allow?: unknown },
	allowSend: boolean,
): { deny: unknown[]; allow: unknown[] } {
	const list = (value: unknown) => (Array.isArray(value) ? value : []);
	const deny = list(permissions.deny).filter(
		(rule) => !SLACK_DENY_RULES.includes(rule),
	);
	return {
		deny: allowSend ? deny : [...deny, ...SLACK_DENY_RULES],
		allow: [...new Set([...list(permissions.allow), ...SLACK_ALLOW_RULES])],
	};
}

/** Odin's own Slack connection (action=service) refusing a send, here and on a remote host. */
export const SLACK_SEND_OFF =
	"Sending Slack messages is off for this session. Write a draft for the user to send. To let only this session send, the user right-clicks its card in Odin > More > Let this session send Slack messages; then call again with --data-urlencode pane=$ODIN_PANE_ID. Settings > Personalization > Let sessions send Slack messages lets every session.";
