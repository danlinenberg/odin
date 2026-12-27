# The Android app in Google Play

Everything Play Console asks for, ready to paste, with the facts behind each
answer. The app is `apps/mobile/android` (screens in
`apps/desktop/src/renderer/mobile`). The iPhone side of the same app is in
`docs/app-store.md`; most answers are the same.

## What each release already makes

`release.yml`'s `android` job builds, from the same key
(`ODIN_ANDROID_KEYSTORE`, alias `odin`):

- `Odin.apk`, on the GitHub release, for people who install it directly
  (Settings > Remote > Phone links it).
- `Odin.aab`, on the same release, the file Play takes.
- With the `ODIN_PLAY_SERVICE_ACCOUNT_JSON` secret set (in the `release`
  environment), it also uploads `Odin.aab` to Play's internal testing track.
  Without it, the step is skipped and nothing else changes.

The version code comes from the tag (1.4.12 is 10412), so it goes up with
every release, as Play requires.

## Which path: testing tracks, or production

| Path | Review | Who can install | What it needs |
|---|---|---|---|
| (a) Internal testing | None | Up to 100 people on an email list | The app in Play Console, one build |
| (b) Closed testing | Yes | People on an email list or Google Group | (a), plus the store listing and App content below |
| (c) Production | Yes | Everyone | (b); a personal developer account made after November 13, 2023 must first run a closed test with at least 12 testers opted in for 14 days in a row |

Google writes the 12-tester rule only for personal accounts made after
November 13, 2023. With an older account, do (a), then go to (c). The app's
Dashboard says whether production access has to be applied for: if it does,
start (b) with 12 or more testers right away, so the 14 days run while the
listing is reviewed.

## Signing

Play re-signs what it hands out with an app signing key. Give it the key Odin
already signs `Odin.apk` with, so an Odin installed from GitHub updates from
Play and the other way round. If Play makes its own key instead, the two
can't replace each other: a user has to uninstall one to install the other.

A new app starts with a key Google makes, so this has to be changed by hand,
before the first build goes to testers: someone who installed a build signed
with Google's key has to uninstall it after the change. In Play Console > the
app > Protected with Play > App signing: Change key > Change app signing key >
"Provide a copy of your app signing key". Download Google's encryption key and
the PEPK tool there, and run the command it shows on the same PKCS12 file that
is in `ODIN_ANDROID_KEYSTORE`, alias `odin` (RSA 4096; Play asks for 2048 or
more). Upload the zip it makes, and save.
Then the same key is both the app signing key and the upload key, so
`Odin.aab` from `release.yml` uploads as it is. The key can't be changed once
a release is in open testing or production.

GitHub never shows a secret again, so this needs the original file. To check
that a file is the right key, its certificate's SHA-256 must be the one
`Odin.apk` is signed with:

`21:0E:4A:44:0D:B1:BF:B7:9C:47:82:85:A9:7C:F2:31:F8:D6:BC:11:01:DE:EF:D3:66:77:22:28:03:32:FD:81`

It also covers Android's developer verification: certified Android devices
will only install apps registered by a verified developer, sideloaded ones
included. An app whose signing key is in Play Console is registered by
itself, so `Odin.apk` from GitHub keeps installing too.

## Store listing

| Field | Value | Limit |
|---|---|---|
| App name | Odin: Agent Board | 30 |
| Short description | Your coding agents, anywhere. See what needs you and answer it. | 80 |
| Package name | `com.danlinenberg.odin` (as in `apps/mobile/capacitor.config.ts`) | |
| App or game | App | |
| Free or paid | Free | |
| Category | Productivity | |
| Tags | Developer tools, Productivity | |
| Website | https://danlinenberg.github.io/odin/ | |
| Privacy policy | https://danlinenberg.github.io/odin/privacy.html | |
| Contact email | Dan's, filled in Play Console (shown on the listing) | |

### Full description (4000)

> Odin runs many coding agents in parallel on your own Mac, and keeps them on one board: what needs you, what is working, what is ready for a final review. The Android app puts that board in your pocket.
>
> See the board
> Every session from your Odin, in the same columns as on the Mac: Needs you, Working, Final review and Idle, with your backlog and the work you finished. Each card says which repository it is in, who it is for, and whether it runs on your Mac or on a remote host. Starred sessions stay at the top.
>
> Answer from anywhere
> Open a session to read it as a chat, and watch it move while the agent works. Odin folds the steps in between and shows a short TL;DR first. When an agent asks a question, its action items appear as buttons: tap to approve, pick an option, or type your own answer. Attach a photo or a file.
>
> Pick work back up
> Each session has a brief: the goal, what was done, where it stands and what comes next, with its pull requests, CI status, Jira issue and Slack thread.
>
> Start new work
> Write a task, choose the repository and priority, and save it to the backlog or start it at once.
>
> End to end encrypted
> The phone and Odin talk over a Noise protocol channel (the framework WireGuard is built on). On your Wi-Fi the phone connects to your Mac directly. Away from it, the connection goes through a relay that forwards encrypted bytes it cannot read. Pairing happens once, by scanning a QR code on your Mac. The app has no account and no ads.
>
> Requirements
> Odin on a Mac. Odin is free and source-available: https://github.com/danlinenberg/odin

### Graphics

All in `apps/mobile/store`, none with an alpha channel:

| Asset | File | Play's rule |
|---|---|---|
| App icon | `play/icon-512.png` | 512 x 512 PNG |
| Feature graphic | `play/feature-graphic.png` | 1024 x 500 |
| Phone screenshots | `screenshots/android-phone/01-board.png` to `05-pair.png`, in that order | 2 to 8. The form says 9:16, but it takes these (1080 x 2160) |

The icon and feature graphic come from `apps/desktop/scripts/render-icons.py`.
The screenshots come from `bun run screenshots android` in `apps/mobile`, from
fake-odin's sample sessions, with the screens set to Android (no dictation,
the Scan QR code pairing). Regenerate them after any change to the phone
screens. On Linux, point `CHROME` at a Chrome or Chromium binary.

No tablet screenshots: the app is for phones, and Play lists it for tablets
only when tablet screenshots are added.

## App content (Policy > App content)

| Section | Answer |
|---|---|
| Privacy policy | https://danlinenberg.github.io/odin/privacy.html (it names the Android app) |
| Ads | No, the app contains no ads |
| Sign in details | Yes, part of the app is restricted: see the instructions below |
| Content rating | Category "All other app types". Yes to "Online content" (Google counts generated AI content, and Odin shows agents' replies). No to every other question (ratings-relevant content in the download, user content sharing, violence, sexuality, language, controlled substances, age-restricted sales, location sharing, digital purchases, cash rewards, browser, news). Result: Everyone / PEGI 3 / 3+ |
| Target audience | 18 and over. Not designed for children; no appeal to children |
| Advertising ID | No (the bundle has no `AD_ID` permission) |
| Data safety | See below |
| Government app | No |
| Financial features | None |
| Health | None |

### Sign in details

Name: Demo mode (no login needed). No username or password. "Any other
information" (500 characters at most):

> No account or login. Odin pairs with the user's own Mac by QR code. To review it without a Mac: on the Pair screen, tap "Try the demo". It opens a sample board with sessions that need attention, are working and are ready for review. Open "Fix HDR grouping test" to see a session as a chat, tap its action items and read its brief. Replies and new tasks in the demo stay on the device. "Pair with Odin" in the banner at the top leaves the demo.

### Data safety

Google counts what an SDK in the app sends as collected by the app. The Google
code scanner sends Google diagnostics about itself, so the answer is **not**
"no data collected".

| Question | Answer |
|---|---|
| Does your app collect or share any of the required user data types? | Yes |
| Is all of the user data collected by your app encrypted in transit? | Yes |
| Do you provide a way for users to request that their data is deleted? | No |
| Data types | App info and performance > Diagnostics; Device or other IDs |
| For both: collected or shared | Collected, not shared |
| For both: processed ephemerally | No |
| For both: required or optional | Required (there is no switch for it) |
| For both: purpose | Analytics |

Google's [ML Kit disclosure](https://developers.google.com/ml-kit/android-data-disclosure)
lists what `play-services-code-scanner` sends: device model and OS version,
the app's package name and version, a per-installation identifier, and
performance and error data, over HTTPS and not passed to third parties. It
doesn't name Play's data types; the two above are our reading of that list.

Why there is nothing else:

- Odin adds no analytics, advertising or crash-reporting SDK. Its
  native dependencies are Capacitor, AndroidX and the Google code scanner
  (`play-services-code-scanner`), which reads the QR code on the phone and
  gives the app only its text. The app holds no camera permission.
- It asks for `INTERNET` (`AndroidManifest.xml`); the scanner's libraries add
  `ACCESS_NETWORK_STATE`. Neither shows the user a prompt.
- Everything the app sends (replies, photos, tasks, the board) goes end to
  end encrypted to the user's own Odin. The developer receives none of it.
- Away from the Wi-Fi, traffic passes through the Odin relay, which forwards
  encrypted bytes and keeps no logs (`packages/odin-relay`). Google counts
  data as "collected" when it leaves the device to the developer or a third
  party; data sent end to end encrypted so that no one but the user can read
  it is not collected under Google's definitions.
- The phone's private key is sealed with a key in the Android Keystore
  (`OdinKeychainPlugin.java`) and backups are off (`allowBackup="false"`).

If the relay ever starts storing logs, this answer changes.

### Cleartext traffic

The manifest allows cleartext (`usesCleartextTraffic="true"`) because the app
reaches Odin on the local Wi-Fi over `ws://`. Every byte on that socket is
already Noise-encrypted. Play doesn't ask about it; this is the answer if a
reviewer does.

## Uploads after the first one

The Play API can't upload an app's very first build, so that one is by hand.
After it, set up the upload once, and every release lands on the internal
track by itself:

1. In Google Cloud Console, in any project: enable "Google Play Android
   Developer API", create a service account, and make a JSON key for it.
2. In Play Console > Users and permissions > Invite new users: the service
   account's email, with access to the Odin app and the permission "Release
   apps to testing tracks".
3. In GitHub > the repo > Settings > Environments > `release`: add the JSON
   key's whole text as the secret `ODIN_PLAY_SERVICE_ACCOUNT_JSON`.

To promote a build from internal testing to closed testing or production,
use Play Console > Test and release > the track > Promote release.

## What Dan does in Play Console, in order

1. Have a Google Play developer account (play.google.com/console, one-time
   US$25) with every check on its Home page done: identity, then the contact
   phone number. Until then nothing can be published.
2. Create app: the name above, English (United States), App, Free, accept the
   declarations.
3. Change the app signing key to Odin's own (see Signing). Then Test and
   release > Testing > Internal testing > Create new release: upload
   `Odin.aab` from the latest GitHub release, add testers' emails, roll out.
4. Fill the store listing, graphics and App content from this page.
5. Promote the build to production. If the Dashboard asks for a closed test
   first: create a closed track, add at least 12 testers, promote the same
   build there, send the opt-in link, and apply for production after 14 days
   with 12 opted in.
6. Set up automatic uploads (above).
