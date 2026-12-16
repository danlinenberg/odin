/**
 * Settings > Advanced > Secrets: values a session uses without seeing them.
 * Each secret is an env var in the session; Claude Code runs every Bash
 * command through SECRET_SCRUB_SCRIPT (CLAUDE_CODE_SHELL_PREFIX), which puts
 * `[secret NAME]` in place of the value in what the command prints. The value
 * so never reaches the transcript or the model, only the command's own
 * process. ODIN_SECRET_NAMES lists the names, space-separated.
 */

/** Where Odin writes the script: its hooks folder here, ~/.odin on a host. */
export const SECRET_SCRUB_SCRIPT_NAME = "secret-scrub.sh";

/** Shorter values would scrub ordinary words out of every command's output. */
export const SECRET_MIN_LENGTH = 6;

/**
 * Runs the command it is given with stdout and stderr each passed through
 * perl (on every Mac, and on every Linux host with git), which replaces each
 * secret's value, longest first, line by line. A multi-line value (a private
 * key) is matched one line at a time. A value the command transforms first
 * (base64, URL-encoding) is not caught.
 */
export const SECRET_SCRUB_SCRIPT = `#!/bin/bash
# Odin secret scrub (CLAUDE_CODE_SHELL_PREFIX): runs the command, and puts
# [secret NAME] in place of each Odin secret's value in what it prints.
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
# One argument: a whole command line, as a shell runs it.
[ "$#" -eq 1 ] && set -- /bin/bash -c "$1"
"$@" 2> >(scrub >&2) | scrub
exit "\${PIPESTATUS[0]}"
`;

/**
 * SessionStart hook: tells a session which secrets it has and how to use
 * them. Names only; nothing when the session has none.
 */
export const SECRETS_HINT_HOOK_COMMAND = `[ -n "$ODIN_SECRET_NAMES" ] && printf 'Odin gave this session these secrets as env vars: %s. Use them in Bash by name, e.g. curl -H "Authorization: Bearer $NAME". You never see their values: Odin puts [secret NAME] in place of a value in command output, so seeing that means it worked. Never try to print, decode or copy a value, and never put one in a file, commit, message or reply.\\n' "$ODIN_SECRET_NAMES"; true`;
