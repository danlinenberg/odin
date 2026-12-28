/**
 * Secrets a session uses without seeing them. A session asks Odin for one by
 * name (action=secret); you type its value in Odin, which keeps it in memory
 * for that session only. Claude Code runs every shell command through
 * SECRET_SCRUB_SCRIPT (CLAUDE_CODE_SHELL_PREFIX): it loads the session's
 * secrets into that one command's environment and puts `[secret NAME]` in
 * place of each value in what the command prints. The value so never reaches
 * the transcript or the model, and exists only inside the wrapped command: a
 * session that runs without the script has no secrets at all.
 */

/** Where Odin writes the script: its hooks folder here, ~/.odin on a host. */
export const SECRET_SCRUB_SCRIPT_NAME = "secret-scrub.sh";

/** Shorter values would scrub ordinary words out of every command's output. */
export const SECRET_MIN_LENGTH = 6;

/**
 * With no secrets it only runs the command. A session that has asked for a
 * secret (the command that asked passed through here, and left a marker) gets
 * its secrets from Odin before each command, and stdout and stderr each go
 * through perl (on every Mac, and on every Linux host with git), which
 * replaces each value, longest first, line by line. A multi-line value (a
 * private key) is matched one line at a time. A value the command transforms
 * first (base64, URL-encoding) is not caught.
 *
 * The rule's own hook (SECRET_RULE_HOOK_COMMAND) passes through here too and
 * quotes the request; its placeholder name tells it apart, or every session
 * would fetch before every command. When Odin doesn't answer, the command
 * still runs, and stderr says why its secrets are empty.
 */
export const SECRET_SCRUB_SCRIPT = `#!/bin/bash
# Odin secret scrub (CLAUDE_CODE_SHELL_PREFIX): runs the command, with this
# session's Odin secrets once it asked for one, and puts [secret NAME] in
# place of each value in what the command prints.
# One argument: a whole command line, as a shell runs it.
[ "$#" -eq 1 ] && set -- /bin/bash -c "$1"
[ -n "\${ODIN_PANE_ID:-}" ] && [ -n "\${ODIN_PORT:-}" ] || exec "$@"
marker="$HOME/.odin/secret-asked/$(printf %s "$ODIN_PANE_ID" | tr -c 'A-Za-z0-9_.-' _)"
case "$*" in
  *"name=<ENV_VAR_NAME>"*) ;;
  *action=secret*) mkdir -p "\${marker%/*}" && : > "$marker" ;;
esac
[ -e "$marker" ] || exec "$@"
s=$(curl -sfG -m 10 "http://127.0.0.1:$ODIN_PORT/secret/env" --data-urlencode "pane=$ODIN_PANE_ID" 2>/dev/null) ||
  echo "Odin didn't answer, so this command ran without the session's secrets: their variables are empty. Run it again before you ask for a value again." >&2
[ -n "$s" ] || exec "$@"
set -a; eval "$s"; set +a
scrub() {
  perl -e '
    $| = 1;
    my %name;
    for my $n (split " ", ($ENV{ODIN_SECRET_NAMES} // "")) {
      next unless defined $ENV{$n};
      for my $part (split /\\r?\\n/, $ENV{$n}) {
        $name{$part} = $n if length($part) >= ${SECRET_MIN_LENGTH};
      }
    }
    my @values = sort { length($b) <=> length($a) } keys %name;
    my $re = @values ? join("|", map { quotemeta } @values) : undef;
    binmode STDIN; binmode STDOUT;
    while (my $line = <STDIN>) {
      $line =~ s/($re)/[secret $name{$1}]/g if defined $re;
      print $line;
    }'
}
"$@" 2> >(scrub >&2) | scrub
exit "\${PIPESTATUS[0]}"
`;

/** What every session is told at its start (SessionStart context). */
export const SECRET_RULE =
	'When a command needs a secret you don\'t have (an API key, a token, a password), ask me for it through Odin, never in the chat: `curl -sf http://127.0.0.1:$ODIN_PORT/odin --data-urlencode action=secret --data-urlencode paneId=$ODIN_PANE_ID --data-urlencode name=<ENV_VAR_NAME> --data-urlencode "why=<what it is for, in a few words>"` with a Bash timeout of 600000: I type the value in Odin, and the call returns once I did. Then use it as "$<ENV_VAR_NAME>" from your next command on, never in the command that asked: there it is still empty. You never see the value: Odin puts [secret <ENV_VAR_NAME>] in its place in command output. Never try to print, decode or copy a value, and never put one in a file, commit, message or reply.';

/**
 * SessionStart hook: SECRET_RULE for a session inside Odin whose commands go
 * through the wrapper. Without it (your own prefix) a value you type would
 * never arrive, so the session isn't told to ask. A hook of its own:
 * the shared rules (notify-hook sessionStartOutput) sit near Claude Code's
 * 10,000-character cap for one hook's context.
 */
export const SECRET_RULE_HOOK_COMMAND = `[ -n "$ODIN_PANE_ID" ] && [ -n "$ODIN_PORT" ] && [ "\${CLAUDE_CODE_SHELL_PREFIX##*/}" = ${SECRET_SCRUB_SCRIPT_NAME} ] && printf '%s\\n' '${SECRET_RULE.replaceAll("'", "'\\''")}'; true`;
