#!/usr/bin/env bash
# Run Odin from source with hot reload - edits to the views apply instantly, no
# rebuild. Use this while changing Odin; use the packaged /Applications/Odin.app
# (built by odin-update.sh) for normal work.
#
#   scripts/odin-dev.sh
#
# Only one Odin can run at a time: both use ~/.odin (same terminal-host socket
# and app-state), and Electron's single-instance lock would kill the second.
# So this quits the packaged app first - but only its UI. The terminal-host
# daemon is left running and the dev app adopts it, so open sessions stay live
# through the hot-reload loop, and through leaving dev mode: the dev daemon is
# spawned detached and is no longer torn down on quit either.
#
# A daemon running a stale terminal-host.js is still restarted, but only when
# that bundle's contents actually changed (client.ts hashes it), not on every
# rebuild - which is what used to kill every session on every restart.
set -uo pipefail

# A GUI launcher gives us PATH=/usr/bin:/bin:/usr/sbin:/sbin - no Homebrew - so
# the `bun dev` at the bottom died with "env: bun: No such file or directory"
# and the Raycast hotkey looked like it did nothing at all.
export PATH="/opt/homebrew/bin:$PATH"

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

if ! command -v bun >/dev/null 2>&1; then
  echo "odin-dev: bun not found in PATH=$PATH" >&2
  exit 1
fi

# Also when the launcher's icon is not the repo's: banners for "Odin Dev" draw
# the launcher's icon, and it kept the one it was installed with.
if [[ ! -d "/Applications/Odin Dev.app" ]] ||
  ! cmp -s "$REPO/apps/desktop/src/resources/build/icons/icon.icns" \
    "/Applications/Odin Dev.app/Contents/Resources/applet.icns"; then
  "$REPO/scripts/odin-dev-install-launcher.sh" || true
fi

# shellcheck source=scripts/odin-procs.sh
source "$REPO/scripts/odin-procs.sh"
LOG="${ODIN_HOME_DIR:-$HOME/.odin}/dev.log"
mkdir -p "$(dirname "$LOG")"

# Keep the run that just died. `tee` truncates, so the restart that follows a
# crash wiped the only copy of its stack trace - every crash here was diagnosed
# from a log the restart had already deleted. The dying run lands in dev.log.prev.
[[ -s "$LOG" ]] && mv -f "$LOG" "$LOG.prev"

# Say who asked for this start. A window that vanishes and comes back is only
# explainable if the run that replaced it records what replaced it - and every
# echo below goes to the caller's stdout, which Raycast and `nohup` discard.
# So the answer to "why did Odin just restart?" was never written down anywhere.
{
  echo "=== odin-dev start $(date '+%F %T') pid=$$ ==="
  if [[ -n "${ODIN_QUIT_PID:-}" ]]; then
    echo "    trigger: in-app Restart Odin, quitting pid $ODIN_QUIT_PID"
  else
    echo "    trigger: fresh launch (hotkey, shell, or login)"
  fi
  # comm=, not command=: a parent shell's argv carries exported secrets here
  # (CLAUDE_* tokens), and this log is world-readable plain text. Name only.
  echo "    invoked by: $(ps -o comm= -p "$PPID" 2>/dev/null | cut -c1-120) (ppid $PPID)"
} >>"$LOG"

if [[ -n "$(ui_pids)" ]]; then
  echo "quitting the packaged Odin (its sessions stay live)…"
  quit_packaged_ui
fi

# Also quit a dev stack that's already up, so re-running this script is a
# restart - what the "Restart Odin" button does.
#
# Only the runners are matched by pattern. Every OTHER Electron process under
# this checkout is unsafe to pattern-match: the terminal-host daemon and every
# live session (pty-subprocess.js) run the same `Odin Dev.app` binary from the
# same node_modules, so killing by path closes real sessions. The dev UI is
# killed by pid instead - the app passes its own in ODIN_QUIT_PID when it
# triggers the restart.
if [[ -n "${ODIN_QUIT_PID:-}" ]]; then
  echo "quitting the running dev Odin, pid $ODIN_QUIT_PID (its sessions stay live)…"
  kill "$ODIN_QUIT_PID" 2>/dev/null
fi
pkill -f "$REPO.*electron-vite dev" 2>/dev/null && sleep 2
pkill -f "$REPO.*turbo run dev" 2>/dev/null

# patch-dev-protocol.ts registers the dev bundle with Launch Services so
# odin-*:// deep links reach it. Registered but NOT running it's a trap:
# "Odin Dev" stays openable from Spotlight, and opening it launches the bare
# Electron binary with no app path - Electron's own welcome screen ("Electron
# path-to-app"), not Odin. So the entry only lives as long as the dev stack;
# predev re-registers on the next start.
DEV_BUNDLE="$REPO/apps/desktop/node_modules/electron/dist/Odin Dev.app"
LSREGISTER="/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"
trap '"$LSREGISTER" -u "$DEV_BUNDLE" >/dev/null 2>&1' EXIT

# The port is the renderer's origin, and localStorage is per origin: projects,
# tasks' notes, Done, the sweep's answers. 5173 is home and always goes first,
# whenever it is free. The others are only for a run where something else holds
# 5173, and are never remembered: remembering one kept every later restart on
# that origin, and its empty localStorage made projects look deleted.
HOME_PORT=5173
if [[ -z "${DESKTOP_VITE_PORT:-}" ]]; then
  for port in $HOME_PORT 5273 5373 5473; do
    if ! lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then
      DESKTOP_VITE_PORT="$port"
      break
    fi
  done
fi
if [[ -z "${DESKTOP_VITE_PORT:-}" ]]; then
  echo "odin-dev: no free vite port among 5173 5273 5373 5473" >&2
  exit 1
fi
if [[ "$DESKTOP_VITE_PORT" != "$HOME_PORT" ]]; then
  holder=$(lsof -nP -iTCP:"$HOME_PORT" -sTCP:LISTEN 2>/dev/null | awk 'NR==2 {print $1" (pid "$2")"}')
  warn="odin-dev: port $HOME_PORT is held by ${holder:-another process}, so Odin runs on $DESKTOP_VITE_PORT this time. Projects and other saved state live on $HOME_PORT and will look empty: stop that process and restart Odin."
  echo "$warn" >&2
  echo "$warn" >>"$LOG"
fi
export DESKTOP_VITE_PORT
# For tools that look up the running port (scripts/cdp-cpu-profile.ts); never read back here.
echo "$DESKTOP_VITE_PORT" >"$(dirname "$LOG")/dev-vite-port"

echo "    vite port: $DESKTOP_VITE_PORT" >>"$LOG"

echo "starting Odin with hot reload - logs: $LOG"
echo "  vite port: $DESKTOP_VITE_PORT"
echo "  edits under apps/desktop/src/renderer/  apply immediately"
echo "  edits under apps/desktop/src/main/      need the Restart Odin button"
echo "     (ODIN_DEV_WATCH=--watch restores restart-on-save, storm included)"
echo "  ctrl-c here to stop"

cd "$REPO"
# A pull that adds a dependency left the build dying on `Rollup failed to
# resolve import "<pkg>"`, and the launcher looked stuck at starting. So install
# whenever bun.lock is newer than the last install this script ran.
INSTALL_STAMP="node_modules/.odin-dev-installed"
if [[ ! -e "$INSTALL_STAMP" || bun.lock -nt "$INSTALL_STAMP" ]]; then
  echo "    bun.lock changed, running bun install" >>"$LOG"
  bun install >>"$LOG" 2>&1 && touch "$INSTALL_STAMP"
fi

# The phone's screens, as Odin sends them to a paired iPhone so it runs this
# checkout's screens without a rebuild in Xcode (main/lib/phone/screens.ts).
# In the background: the window doesn't wait for it, the phone asks later.
(cd apps/mobile && bun run build:screens >>"$LOG" 2>&1 ||
  echo "    phone screens build failed (see above)" >>"$LOG") &

# SKIP_ENV_VALIDATION drops the login gate; the debug port lets tooling drive
# and screenshot the window.
exec env SKIP_ENV_VALIDATION=1 ODIN_PACKAGE=1 RENDERER_REMOTE_DEBUG_PORT=19223 \
  bun dev 2>&1 | tee -a "$LOG"
