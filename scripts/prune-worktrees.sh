#!/bin/bash
# Remove session worktrees whose work already landed on the default branch.
#
# Every agent session takes a worktree (session-worktree.sh), each a full
# `bun install` at ~3GB, and nobody removes them once the PR merges - fifteen
# filled the disk. This removes the ones with nothing left to lose:
#
#   - its work landed: every file the branch changed is identical on
#     origin/main, or its PR is merged or closed and HEAD is that PR's head, so
#     nothing was committed after - a closed PR's branch is still on GitHub. PRs are squash-merged, so `merge-base --is-ancestor`
#     says "not merged" for work that did land. Content alone keeps any branch
#     whose files main has touched since; the PR answer (needs `gh`: $GH_TOKEN,
#     then every signed-in account; skipped without it) covers those.
#   - nothing uncommitted: `git status --porcelain` is empty. Gitignored output (node_modules,
#     dist) doesn't count and goes with it. A landed tree left dirty for
#     $PRUNE_DIRTY_MIN_AGE_DAYS (default 7) goes too, after its files are
#     committed to refs/pruned/<name>: `git checkout refs/pruned/<name> -- .`
#     brings them back.
#   - untouched for $PRUNE_MIN_AGE_HOURS (default 24): a fresh worktree has no
#     commits yet either, and its session may be about to write. Work that
#     already landed only waits $PRUNE_LANDED_MIN_AGE_HOURS (default 1) - at a
#     dozen merges a day, a full day's grace kept ~35GB of finished worktrees
#     on disk and filled it.
#
# A worktree that stays (its work hasn't landed) but sat idle for
# $PRUNE_IDLE_SLIM_DAYS days (unset: never), no running Claude in it, loses
# only what an install or build makes again: its gitignored node_modules,
# .turbo, .next, .nuxt, .svelte-kit and .parcel-cache folders. Its commits and
# files stay. A remote host sets it: its sessions sit idle for weeks.
#
# One whose work hasn't landed and that sat idle $PRUNE_IDLE_REMOVE_DAYS days
# (unset: never) is removed outright: its branch keeps its commits, and its
# uncommitted files (or a detached HEAD) go to refs/pruned/<name> first, so
# nothing is lost. A remote host sets it too.
#
# Stale git temp files (objects/pack/tmp_*, left by a fetch or gc that was
# killed or ran out of disk) older than a day go as well.
#
# Usage: scripts/prune-worktrees.sh [--dry-run] [--only <name>] [repo]     (repo defaults to this one)
# A worktree's name is its folder under <repo>/.worktrees/, or its absolute
# path when it lives anywhere else (.wt/, a sibling folder, ~/.odin/...).
# --only checks just that one, by the same rules (Settings -> Storage).
# --only <name> --force removes it whatever it holds (Settings -> Storage, after
# a warning): its branch stays, and uncommitted files go to refs/pruned/<ref>,
# <ref> being the name with its leading / dropped, other characters git refuses
# made a dash, and a "." that starts a folder name written "_.".
# Any repo: every linked worktree, against the repo's own default branch.
# Locked ones are left alone.
set -euo pipefail
# A pass only reads: `git status` would otherwise rewrite each worktree's
# index, and the index's mtime is how this script ages a worktree, so every
# pass made every worktree look touched just now.
export GIT_OPTIONAL_LOCKS=0

dry=0
only=""
force=0
while :; do
	case "${1:-}" in
	--dry-run) dry=1; shift ;;
	--only) only="$2"; shift 2 ;;
	--force) force=1; shift ;;
	*) break ;;
	esac
done
if [ "$force" = 1 ] && [ -z "$only" ]; then
	echo "--force needs --only <name>: it never sweeps a whole repo" >&2
	exit 2
fi
root="$(git -C "${1:-$(dirname "$0")}" rev-parse --show-toplevel)"
min_age=$(( ${PRUNE_MIN_AGE_HOURS:-24} * 3600 ))
landed_min_age=$(( ${PRUNE_LANDED_MIN_AGE_HOURS:-1} * 3600 ))
dirty_min_age=$(( ${PRUNE_DIRTY_MIN_AGE_DAYS:-7} * 86400 ))
slim_age=$(( ${PRUNE_IDLE_SLIM_DAYS:-0} * 86400 ))
remove_age=$(( ${PRUNE_IDLE_REMOVE_DAYS:-0} * 86400 ))
now=$(date +%s)

main="$(git -C "$root" symbolic-ref --quiet --short refs/remotes/origin/HEAD 2>/dev/null || echo origin/main)"
main="${main#origin/}"
# --only comes from Settings → Storage, whose list fetched a moment ago: one
# fetch per deleted worktree made deleting 78 of them take minutes.
if [ -z "$only" ]; then
	# As gh's credential helper's token ($GH_TOKEN), then as each signed-in
	# account: a personal private repo is "not found" to the work token.
	git -C "$root" fetch --quiet origin "$main" 2>/dev/null || {
		fetched=0
		for account in $(gh auth status 2>&1 | sed -n 's/.*Logged in to [^ ]* account \([^ ]*\).*/\1/p'); do
			GH_TOKEN="$(gh auth token --user "$account")" git -C "$root" fetch --quiet origin "$main" 2>/dev/null && { fetched=1; break; }
		done
		[ "$fetched" = 1 ] || git -C "$root" fetch --quiet origin "$main"
	}
fi
repo="$(git -C "$root" remote get-url origin | sed -E 's#^(git@|https://)github.com[:/]##; s#\.git$##')"

# Did this branch's PR merge or close with exactly this commit as its head?
# One GraphQL query per run for every worktree branch, not one `gh pr list`
# per worktree: a repo with 17 worktrees took 35s, and every 10 minutes the
# calls ate the account's GraphQL limit. Tried as $GH_TOKEN, then as each
# signed-in account: a work repo 404s for the personal one.
closed_heads=""
closed_heads_read=0
read_closed_heads() {
	local query="" i=0 branch account
	while read -r branch; do
		query+="b$i: pullRequests(headRefName: \"$branch\", states: [MERGED, CLOSED], first: 20) { nodes { headRefName headRefOid } } "
		i=$((i + 1))
	done < <(git -C "$root" worktree list --porcelain | sed -n 's#^branch refs/heads/##p')
	[ "$i" = 0 ] && return 0
	local args=(api graphql -f owner="${repo%%/*}" -f name="${repo#*/}" -f query="query(\$owner: String!, \$name: String!) { repository(owner: \$owner, name: \$name) { $query } }" -q '.data.repository[].nodes[] | .headRefName + " " + .headRefOid')
	# A failed call still prints its error JSON, so only a success is echoed.
	local out
	out="$(gh "${args[@]}" 2>/dev/null)" && { echo "$out"; return; }
	for account in $(gh auth status 2>&1 | sed -n 's/.*Logged in to [^ ]* account \([^ ]*\).*/\1/p'); do
		out="$(GH_TOKEN="$(gh auth token --user "$account")" gh "${args[@]}" 2>/dev/null)" && { echo "$out"; return; }
	done
}
ended_at_head() { # ended_at_head <branch> <sha>
	command -v gh >/dev/null || return 1
	if [ "$closed_heads_read" = 0 ]; then
		closed_heads_read=1
		closed_heads="$(read_closed_heads)"
	fi
	grep -qxF "$1 $2" <<<"$closed_heads"
}

# stat's flags differ: -f on macOS, -c on Linux, where -f reads the file
# system instead and prints its whole report.
if stat -c %Y / >/dev/null 2>&1; then
	mtime=(stat -c %Y) device=(stat -c %d)
else
	mtime=(stat -f %m) device=(stat -f %d)
fi

# Folders a running Claude works in (Linux, from /proc; none elsewhere). A
# remote host's sessions live for days in tmux, and one asked a follow-up
# after its PR merged must not lose its folder mid-turn.
busy="$(for pid in $(pgrep -x claude 2>/dev/null); do readlink "/proc/$pid/cwd" 2>/dev/null; done || true)"
in_use() { # in_use <worktree>
	awk -v w="$1" '$0 == w || index($0, w "/") == 1 { found = 1 } END { exit !found }' <<<"$busy"
}

# The newest mtime of a worktree's edited and untracked files: editing a file
# touches no git state. A deleted file has none: stat fails on it, and
# pipefail must not end the run.
edited_at() { # edited_at <worktree>
	git -C "$1" ls-files -z --modified --others --exclude-standard |
		(cd "$1" && xargs -0 "${mtime[@]}" 2>/dev/null || true) | sort -n | tail -1
}

# Delete an idle kept worktree's rebuildable folders ($PRUNE_IDLE_SLIM_DAYS).
slim_idle() { # slim_idle <worktree> <name> <age>
	[ "$slim_age" -gt 0 ] && [ "$3" -ge "$slim_age" ] || return 0
	local edited dir dirs=()
	edited=$(edited_at "$1")
	[ $(( now - ${edited:-0} )) -ge "$slim_age" ] || return 0
	while IFS= read -r -d '' dir; do
		case "$(basename "$dir")" in
		node_modules | .turbo | .next | .nuxt | .svelte-kit | .parcel-cache) dirs+=("${dir%/}") ;;
		esac
	done < <(git -C "$1" ls-files -z --others --ignored --exclude-standard --directory)
	[ ${#dirs[@]} -gt 0 ] || return 0
	if [ "$dry" = 1 ]; then
		echo "slim   $2 (dry run, ${#dirs[@]} folders)"
	else
		(cd "$1" && rm -rf -- "${dirs[@]}")
		echo "slim   $2 (idle, removed ${#dirs[@]} rebuildable folders)"
	fi
}

# Remove a worktree whose work hasn't landed once idle $PRUNE_IDLE_REMOVE_DAYS:
# true when it went (or would, on a dry run).
remove_idle() { # remove_idle <worktree> <name> <age>
	[ "$remove_age" -gt 0 ] && [ "$3" -ge "$remove_age" ] || return 1
	local edited ref
	edited=$(edited_at "$1")
	[ $(( now - ${edited:-0} )) -ge "$remove_age" ] || return 1
	ref=$(pruned_ref "$2")
	if [ "$dry" = 1 ]; then
		echo "remove $2 (dry run, idle; branch kept)"
		return 0
	fi
	if [ -n "$(git -C "$1" status --porcelain)" ]; then
		save_files "$1" "$2"
		echo "remove $2 (idle; branch kept, files saved to $ref)"
	elif ! git -C "$1" symbolic-ref -q HEAD >/dev/null; then
		# A detached HEAD's commits are on no branch: the ref keeps them.
		git -C "$root" update-ref "$ref" "$(git -C "$1" rev-parse HEAD)"
		echo "remove $2 (idle; commits saved to $ref)"
	else
		echo "remove $2 (idle; branch kept)"
	fi
	fast_remove "$1" "$2"
}

# Commit a worktree's uncommitted files to refs/pruned/<name>, so removing it
# loses nothing: `git checkout refs/pruned/<name> -- .` brings them back.
pruned_ref() { # pruned_ref <name> - a path keeps its slashes, so two paths never share a ref
	echo "refs/pruned/$(sed -E 's#^/+##; s#[^A-Za-z0-9._/-]#-#g; s#(^|/)\.#\1_.#g' <<<"$1")"
}
save_files() { # save_files <worktree> <name>
	# A throwaway index, so the worktree's own staging is left as it was.
	local index snapshot
	index="$(mktemp)"
	GIT_INDEX_FILE="$index" git -C "$1" read-tree HEAD
	GIT_INDEX_FILE="$index" git -C "$1" add -A
	snapshot="$(git -C "$1" -c user.name=odin -c user.email=odin@localhost commit-tree "$(GIT_INDEX_FILE="$index" git -C "$1" write-tree)" -p HEAD -m "pruned worktree $2")"
	rm -f "$index"
	git -C "$root" update-ref "$(pruned_ref "$2")" "$snapshot"
}

# Move the worktree aside and delete it in the background: git removes a 3 GB
# install file by file, and Storage waited on each one. Same disk, so the move
# is instant; git forgets the worktree at once, the space frees a little later.
fast_remove() { # fast_remove <worktree> <name>
	# In .git/, where the leftover sweep below looks and git status never does,
	# unless that is another disk: there mv would copy, so it goes beside the worktree.
	local trash="$root/.git/odin-trash-$(basename "$1")-$$"
	[ "$("${device[@]}" "$1")" = "$("${device[@]}" "$root/.git")" ] ||
		trash="$(dirname "$1")/.trash-$(basename "$1")-$$"
	mv "$1" "$trash"
	git -C "$root" worktree prune
	nohup rm -rf "$trash" >/dev/null 2>&1 &
}
# Leftovers from a run that was killed before its rm finished.
for leftover in "$root"/.git/odin-trash-* "$root"/.worktrees/.trash-*; do
	[ -e "$leftover" ] && [ "$dry" = 0 ] && { nohup rm -rf "$leftover" >/dev/null 2>&1 & }
done
[ "$dry" = 1 ] || find "$(git -C "$root" rev-parse --path-format=absolute --git-path objects/pack)" -maxdepth 1 -name 'tmp_*' -mmin +1440 -delete 2>/dev/null || true

# "<path>\t<locked>" per linked worktree; the first entry is the repo itself.
git -C "$root" worktree list --porcelain |
	awk '/^worktree /{if (p) print p "\t" l; p = substr($0, 10); l = 0} /^locked/{l = 1} END{if (p) print p "\t" l}' |
	tail -n +2 | while IFS=$'\t' read -r wt locked; do
	[ -d "$wt" ] || continue
	case "$wt" in "$root/.worktrees/"*) name="${wt#"$root/.worktrees/"}" ;; *) name="$wt" ;; esac
	[ -n "$only" ] && [ "$name" != "$only" ] && continue
	if [ "$locked" = 1 ]; then
		echo "keep   $name (locked)"
		continue
	fi

	if [ "$force" = 1 ]; then
		if [ "$dry" = 1 ]; then
			echo "remove $name (dry run, forced)"
		else
			[ -z "$(git -C "$wt" status --porcelain)" ] || save_files "$wt" "$name"
			fast_remove "$wt" "$name"
			echo "remove $name (forced; branch kept)"
		fi
		continue
	fi

	if in_use "$wt"; then
		echo "keep   $name (a running Claude works in it)"
		continue
	fi

	# The newest of: last commit or checkout here, last write to its index.
	# The reflog's own timestamp, not its mtime: gc's `reflog expire` rewrites
	# every worktree's reflog at once, so the mtime kept all of them "fresh".
	gitdir="$(git -C "$wt" rev-parse --absolute-git-dir)"
	touched=$( {
		"${mtime[@]}" "$gitdir/index" "$gitdir/HEAD" 2>/dev/null
		tail -1 "$gitdir/logs/HEAD" 2>/dev/null | cut -f1 | awk '{print $(NF-1)}'
	} | sort -n | tail -1)
	age=$(( now - ${touched:-$now} ))
	if [ "$age" -lt "$landed_min_age" ]; then
		echo "keep   $name (touched in the last $(( landed_min_age / 3600 ))h)"
		continue
	fi

	base="$(git -C "$wt" merge-base HEAD "origin/$main")"
	files=()
	while IFS= read -r file; do files+=("$file"); done < <(git -C "$wt" diff --name-only "$base" HEAD)
	# Any error from diff (not just "differs") keeps the worktree.
	if [ ${#files[@]} -gt 0 ] &&
		! git -C "$wt" diff --quiet "origin/$main" HEAD -- "${files[@]}" &&
		! ended_at_head "$(git -C "$wt" branch --show-current)" "$(git -C "$wt" rev-parse HEAD)"; then
		remove_idle "$wt" "$name" "$age" && continue
		echo "keep   $name (has changes not on origin/$main)"
		slim_idle "$wt" "$name" "$age"
		continue
	fi
	# No commits of its own yet is not "landed" - that's a session just starting.
	if [ ${#files[@]} -eq 0 ] && [ "$age" -lt "$min_age" ]; then
		echo "keep   $name (touched in the last $(( min_age / 3600 ))h)"
		continue
	fi

	# Checked up front too, so --dry-run reports what a real run would do.
	if [ -n "$(git -C "$wt" status --porcelain)" ]; then
		edited=$(edited_at "$wt")
		if [ "$age" -lt "$dirty_min_age" ] || [ $(( now - ${edited:-0} )) -lt "$dirty_min_age" ]; then
			echo "keep   $name (uncommitted or untracked files)"
			slim_idle "$wt" "$name" "$age"
		elif [ "$dry" = 1 ]; then
			echo "remove $name (dry run, files saved to $(pruned_ref "$name"))"
		else
			save_files "$wt" "$name"
			fast_remove "$wt" "$name"
			echo "remove $name (files saved to $(pruned_ref "$name"))"
		fi
		continue
	fi

	if [ "$dry" = 1 ]; then
		echo "remove $name (dry run)"
	elif [ -z "$(git -C "$wt" status --porcelain)" ]; then
		fast_remove "$wt" "$name"
		echo "remove $name"
	else
		echo "keep   $name (uncommitted or untracked files)"
	fi
done

[ "$dry" = 1 ] || git -C "$root" worktree prune
