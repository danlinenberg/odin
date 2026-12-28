<p align="center">
  <img src="apps/desktop/src/resources/build/icons/icon.png" alt="Odin logo" width="140">
</p>
<h1 align="center">Odin</h1>

<p align="center">
  <b>Make AI work for you. Not the other way around.</b>
</p>

<p align="center">
  Running a dozen agents at once is easy now. Seeing all of them is not. Odin keeps
  every agent next to the work that drives them, on your Mac or a cloud host, and
  tells you the moment one needs you.
</p>

<p align="center">
  <a href="https://github.com/danlinenberg/odin/releases/latest/download/Odin-arm64.dmg"><b>Download for macOS (.dmg)</b></a> ·
  <a href="https://github.com/danlinenberg/odin/releases/latest/download/Odin-Setup-x64.exe"><b>Download for Windows (.exe)</b></a> ·
  <a href="https://apps.apple.com/app/odin-ade/id6827314961?platform=iphone">iPhone app</a>
</p>

<p align="center">
  <a href="LICENSE.md"><img alt="License: Elastic 2.0" src="https://img.shields.io/badge/license-Elastic%202.0-1d212c"></a>
  <a href="#install"><img alt="macOS, Apple Silicon" src="https://img.shields.io/badge/macOS-Apple%20Silicon-1d212c"></a>
  <a href="#windows-x64"><img alt="Windows x64" src="https://img.shields.io/badge/Windows-x64-1d212c"></a>
  <a href="https://github.com/danlinenberg/odin/actions/workflows/release.yml"><img alt="Release" src="https://github.com/danlinenberg/odin/actions/workflows/release.yml/badge.svg"></a>
</p>

<p align="center">
  <a href="https://danlinenberg.github.io/odin/">Website</a> ·
  <a href="#the-loop">The loop</a> ·
  <a href="#everything-in-odin">Everything in Odin</a> ·
  <a href="#odin-for-iphone">iPhone</a> ·
  <a href="#private-by-design">Privacy</a> ·
  <a href="#install">Install</a>
</p>

<p align="center">
  <a href="https://danlinenberg.github.io/odin/trailer.html"><img src="site/demo.jpg" alt="Odin's 60-second trailer: Slack, Jira and GitHub in one queue, dozens of agents on one board, pings, briefs and action items" width="800"></a>
</p>

---

## The loop

**Your queue and your agents, on one screen.** A row in the queue becomes a
running session. The session remembers the row it came from. Each step costs you
as little attention as Odin can manage.

1. **See what's on you.** Every source lands in one queue. React :eyes: to a
   Slack message and it becomes a row. Badges count what waits on you, not every
   row.
2. **Hand it to an agent.** One click starts a real terminal agent in its own git
   worktree, with a prompt built from the thread, the issue or the PR.
3. **Notice when it needs you.** The board sorts sessions by live agent state.
   Odin pings you when one asks a question, and lists its action items.
4. **Pick it back up.** Each session keeps a written brief and the row it came
   from, so an hour later you know what happened and why.

<p align="center">
  <img src="site/shots/session.png" alt="A session in Odin: the session list grouped by state, the agent's reply, and its action items with Approve and Do it buttons" width="800">
</p>

## Everything in Odin

Every part buys back a little of your attention.

- **One queue** - Slack, Jira, GitHub, Notion, Email, Calendar, ClickUp and your
  own tasks in one list. Badges count what waits on you, not every row.
- **A board by agent state** - Working, Needs you, Final review, Idle. Cards move
  by what the agent is doing, read from its own hooks.
- **Chat view** - each session reads as a conversation: replies folded to a
  TL;DR, its steps while it works, screenshots and files in, the reply read aloud.
- **Remote host** - when the laptop is full, run sessions on an EC2 host in your
  own account. Set up over SSM, no open port. Run here brings one back.
- **Ping me** - Odin watches a session's Slack thread and pull requests, and pings
  you when someone replies or a PR is approved.
- **Action items** - every reply ends with what you have to do next. A choice is
  a row of buttons, a command gets a Run button.
- **Briefs** - a written answer to "what did I walk into?" for every session, so
  coming back takes seconds, not a reread.
- **Huginn** - Odin's raven. Ask in plain words for anything Odin can do, and he
  does it. He writes standing rules for your agents too. Press Talk to have the
  conversation out loud.
- **Drafts in your voice** - Odin learns how you write from your own Slack
  messages, so the replies agents draft for you sound like you.
- **Diff review** - a session's changes since main, PR or not. Comment on lines,
  send them to the agent, tick files as reviewed.
- **Night Agent** - queue tonight's work. It runs in parallel overnight, on the
  Mac or the host, and waits for review in the morning.
- **Session History** - search every agent conversation on the machine by what
  was said in it. Read it, resume it.
- **Search all** - ⌘⇧F finds any row, board card or past conversation, through a
  typo, with its actions one key away.
- **Reminders** - bring back a row, a thread or a note of your own on the day you
  pick. Snooze it if today is not the day.
- **Insights** - how much lands on you, how much you hand over, how long things
  wait, and who asks most.
- **Paced launches** - a new session waits for room when the machine is loaded,
  instead of starting a sixth agent into a swap storm.
- **Sessions that survive** - a background daemon owns every terminal, so
  sessions live through a closed window, a restart and an update.
- **Profiles** - work and personal accounts kept apart, one click to switch, on
  the Mac and on the phone.

## Sources, first class

**Where the work comes from stays part of the work.** A Slack thread, a Jira
issue or a pull request is not a link you paste into a prompt. In Odin it is the
session's origin: the agent starts from it, the session keeps it attached, and
the board shows where every agent's job came from.

- **Slack** - react :eyes: to a message. The thread, and what was said in it,
  becomes the prompt.
- **Jira and ClickUp** - issues assigned to you, with the key and the description.
- **GitHub** - pull requests waiting on your review, with what they change. Bots
  filtered out.
- **Notion and Email** - rows from a database you pick, and mail that asks
  something of you.

## Night Agent

**Your agents keep going after you stop.** Queue the work you won't get to today.
The Night Agent runs those tasks in parallel overnight, on power, while the
computer stays awake. The morning starts with finished sessions waiting for
review, not a backlog.

## Odin for iPhone

**Your board, in your pocket.** Pair once by scanning a QR code on your Mac. Then
answer an agent from the train, or start a task from a meeting, on Wi-Fi or
mobile data. **[Download on the App Store](https://apps.apple.com/app/odin-ade/id6827314961?platform=iphone)**

- **The whole board** - every column, with stars and briefs.
- **Reply in the chat** - type, dictate with the Action Button, or attach photos.
- **Action items** - approve, run or dismiss, and swipe a card for its actions.
- **New tasks** - pick the repo and start an agent.
- **Every profile** - work and personal, one tap apart.

<p align="center">
  <img src="site/shots/phone-board.png" alt="The Odin iPhone app: the board, with sessions under Needs you, Working and Final review" width="260">
  <img src="site/shots/phone-session.png" alt="A session in the Odin iPhone app: its TL;DR, the agent's reply and its action items with Approve buttons" width="260">
</p>

## Private by design

**Your machine. Your agents. Your keys.**

- **Runs on hardware you own** - your queue, sessions and briefs stay in your home
  folder, and a remote host lives in your own cloud account. Released builds send
  no analytics and no crash reports.
- **Your agents, your accounts** - Odin drives the agent CLI you already use, with
  your own subscription. Nothing is proxied.
- **End to end encrypted phone** - only your Mac and your paired phones can read
  what passes between them. The relay sees encrypted bytes.
  [Read the design](docs/phone-encryption.md).

## Install

### macOS (Apple Silicon)

Download **[Odin-arm64.dmg](https://github.com/danlinenberg/odin/releases/latest/download/Odin-arm64.dmg)**, open it and drag Odin to Applications. Or with Homebrew:

```sh
brew trust --tap danlinenberg/odin && brew tap danlinenberg/odin && brew install --cask odin
```

### Windows (x64)

In PowerShell:

```powershell
irm https://github.com/danlinenberg/odin/releases/latest/download/Odin-Setup-x64.exe -OutFile $env:TEMP\Odin-Setup.exe; & $env:TEMP\Odin-Setup.exe /S
```

It installs silently for your user, with no admin prompt. Or download
**[Odin-Setup-x64.exe](https://github.com/danlinenberg/odin/releases/latest/download/Odin-Setup-x64.exe)**
and run it. The installer is not code-signed, so SmartScreen warns when you
open the download: click **More info**, then **Run anyway**.

Sessions need [Git for Windows](https://git-scm.com/download/win) on `PATH`;
a fresh Windows doesn't have it (`winget install Git.Git`).

### Upgrade

Odin updates itself. It checks on launch and every hour, and shows a banner when
a newer release is out; **Check for Updates…** in the menu asks right away.

- **macOS:** it downloads the DMG and swaps the bundle in place. Open terminal
  sessions survive, because the terminal-host daemon keeps running from the
  bundle the update parks aside.
- **Windows** (1.0.15 and later): it downloads the installer, runs it silently
  and reopens. From 1.0.16, open sessions survive too: the daemon runs from a
  copy under `~/.odin/runtime/<version>`, outside the folder the installer
  replaces. 1.0.14 and older have no updater - run the install command once.

### From source

Needs [Bun](https://bun.sh) at the version pinned in `.bun-version`:

```sh
git clone https://github.com/danlinenberg/odin.git
cd odin
bun install
./scripts/odin-dev.sh   # run it, with hot reload
bun run build           # or package one: apps/desktop/release/
```

Re-running `odin-dev.sh` is also the restart: it replaces the dev stack that is
already up, and live sessions survive it, because the terminal-host daemon is
adopted rather than torn down. Hot reload covers the renderer only. Edits under
`apps/desktop/src/renderer/` apply immediately; edits under `src/main/` need the
in-app **Restart Odin** button, or `ODIN_DEV_WATCH=--watch` to restart on every
save. Logs stream to `~/.odin/dev.log`, and the run that died is kept as
`dev.log.prev`.

### Windows from source

`odin-dev.sh` is macOS-only, but the dev build runs on Windows from Git Bash:

- **Node 20.11 or newer first on `PATH`.** `electron-vite` and
  `@electron/rebuild` run under it and need `import.meta.dirname`; on Node 18
  both fail with `The "path" argument must be of type string. Received undefined`.
- **Visual Studio Build Tools** with the "Desktop development with C++" workload,
  plus the Spectre-mitigated libraries for your architecture ("MSVC ... Spectre-mitigated
  libs" under Individual components; ARM64 on a Windows-on-ARM machine).
  `bun install` rebuilds the native modules for Electron, and several
  (`@parcel/watcher`, `native-keymap`) have no Windows prebuild for it; `node-pty`
  fails with `MSB8040` without the Spectre libraries.
- **A free renderer port.** The dev server insists on 5173; if another Vite app
  holds it, set `DESKTOP_VITE_PORT`.

```sh
bun install
cd apps/desktop
DESKTOP_VITE_PORT=5183 bun run dev
```

Windows on ARM can't run it from source: `mastracode` loads `@anush008/tokenizers`,
which has no `win32-arm64` binding, so the main process fails at load with
`Cannot find module '@anush008/tokenizers-win32-arm64-msvc'`. The x64 installer runs
there under emulation.

Terminal daemons listen on named pipes (`\\.\pipe\odin-*`) instead of socket
files.


## What Odin is not

These are constraints, not gaps. They are what let it be opinionated.

- **Not a team tool.** One person drives it. A shared remote host gives each
  person their own user and sessions, but there is no assignment, no shared
  board and no seats. The moment it serves a team it has to serve the average of
  a team.
- **Not a hosted service.** Odin runs on hardware you own or rent: your Mac,
  and a host in your own cloud account. Nobody else's server sees your work.
- **Not fire-and-forget.** Odin is built to put you back in the loop at the right
  moment, not to hand you finished work you never watched.
- **Not an editor.** It starts, watches and reviews. You still open your IDE.

## Who it's for

The person who is a **human router**: work arrives as pings, review requests and
tickets other people filed. Most of it could be handed to an agent. More time
goes to re-entering context than to writing code.

In one line - **an agent launcher for people whose work doesn't arrive as
tickets.**

## Where it's going

The arc is **inbox → router**.

Today Odin shows you the queue and you make most of the calls: which item, which
repo, which prompt. Rules and Huginn already take some of those off you. Most of
the rest are small judgments made dozens of times a week, and they aren't
interesting.

The direction is that Odin proposes and you approve - *this looks like the
export-retry kind of ask, repo X, here's the prompt, go?* - with rejecting a
suggestion cheap enough that a wrong guess costs one keystroke. Getting there
means recording not just what you delegated but how it turned out, and having
enough history to see the pattern.

The endpoint is not agents working unattended. It is that the routine fraction
drains itself, and **what reaches you is the work that actually needs a human.**

## Status

Pre-production. It is used daily by the person building it, which is the only
quality bar it currently has to clear.

## License

Elastic License 2.0. See [LICENSE.md](LICENSE.md).
