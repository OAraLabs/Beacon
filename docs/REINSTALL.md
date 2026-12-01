# Reinstalling Beacon from source (macOS)

For normal use, install the released .dmg from this repository's [Releases](https://github.com/OAraLabs/beacon/releases/latest) (it auto-updates). These steps are for installing a development build from source.

They replace `/Applications/Beacon.app` with a build of this repo, using `scripts/install-local.sh`.
Each step says what you should see, and when to stop. A step that stops leaves the installed app as
it was.

You need an Apple Silicon Mac with a **Developer ID Application** identity in your login keychain
(`security find-identity -v -p codesigning` lists it).

## 1. Start from a clean checkout of current main

```bash
scripts/new-worktree.sh reinstall
```

Run it from any checkout of this repo. It makes `.claude/worktrees/reinstall` under the main checkout
(not under the worktree you ran it from) from a freshly fetched `origin/main`, and runs `npm ci` there. A clean checkout matters: the installer refuses a build older
than the checkout's HEAD commit, and old builds left in `dist/` add to the list it chooses from.

**You should see:** `Preparing worktree (new branch 'reinstall')` and `HEAD is now at …` (the fetch
itself is quiet), `npm ci`, then
`new-worktree: ready at <path> (branch reinstall, origin/main <sha>)`.

```bash
cd <the path from that line>
```

Run the rest from there. The name is yours to pick. `new-worktree.sh` refuses one whose folder already
exists, and `git worktree add` fails if a branch of that name is left from an earlier run: delete it
(`git branch -D reinstall`) or pick another name.

## 2. Build and sign

**Sign by fingerprint.** Name the certificate by its SHA-1, not by its name: if two Developer ID
Application certificates in the keychain ever share a name (a renewed one beside the old, say),
codesign refuses the name as `ambiguous`, and `npm run pack:mac`, `npm run dist` and
`npm run install-local` fail and **leave an unsigned bundle behind**. `security find-identity -v -p codesigning`
prints the SHA-1 of each identity; use yours. (The maintainers' release certificate is
`55059EA496841EEAF7B8CA6824622D2BAE913C24`, the one `.github/workflows/release.yml` pins; it works only
on a Mac whose keychain holds it.)

```bash
BEACON_SIGN_FINGERPRINT=<your SHA-1> npm run pack:mac:fingerprint
```

**You should see:**
- the build, then electron-builder packaging `dist/mac-arm64/Beacon.app` unsigned;
- `[sign] Developer ID Application: … — fingerprint <your SHA-1>` (with a note when more than one identity shares that name);
- `[sign] signed …/dist/mac-arm64/Beacon.app`;
- `[verify] PASS — N items …`;
- a note that notarization was not checked. That is fine for installing on the Mac that built it;
  notarization is only needed for a build that leaves the Mac (`docs/RELEASE-CHECKLIST.md`).

**Stop if** you see `[sign] FAIL`, `[sign] refused`, `[verify] FAIL` or `ambiguous`, or the command exits
non-zero. Do not install that bundle: it may be unsigned, and **nothing later checks**. The installer's
audit (step 4) reads the bundle's contents and fuses, not its signature, and an unsigned bundle left by a
failed sign is newer than HEAD, so it passes the age check too.

Before installing, verify the signature yourself, every time:

```bash
npm run sign:fingerprint -- <your SHA-1> --verify-only
```

**You should see** `[verify] PASS — N items …`. Anything else: stop, and rebuild.

## 3. Dry run: what it would do, without doing it

```bash
BEACON_INSTALL_DRY_RUN=1 ./scripts/install-local.sh
```

**You should see:**
- `==> installing from: …/dist/mac-arm64/Beacon.app`, then `built:` (a minute or two ago),
  `version:` (the version in `package.json`) and `HEAD:` (the commit you built);
- for a Beacon that is running from `/Applications`:
  `==> Beacon is running from a bundle this install replaces: pid N  /Applications/Beacon.app/Contents/MacOS/Beacon`;
- for any other Beacon, such as the iOS Simulator's or a `dist/` build:
  `leaving pid M alone: it is called Beacon but is not this app  <its path>`;
- one `dry run: would quit pid N …` line, saying whether it would use the quit Apple Event or a
  SIGTERM (SIGTERM when another Beacon is running);
- `==> dry run — resolved and validated, nothing installed`.

Nothing is printed about processes when no Beacon is running.

**Stop if** you see:
- `the built app PREDATES the current commit`, or `no built app under …`: rebuild with step 2. Ignore
  the script's own `run: npm run dist` hint: `npm run dist` signs by name, which is what step 2 avoids;
- `MULTIPLE builds on disk` choosing anything but the build you just made: delete the others;
- `cannot place pid N (<reason>)`: a Beacon the installer cannot match to a bundle (App
  Translocation, a relative path, a path that is no longer on disk). Quit it yourself, then re-run.

## 4. Install

```bash
./scripts/install-local.sh
```

**You should see, in order:**
1. The same `installing from` block as the dry run.
2. `==> auditing the bundle`, then
   `✓ audit:bundle — …, beaconBuild release, 6 release fuses as required`.
3. Step 1, quitting the running app (only if one is running):
   - the same target and "leaving … alone" lines as the dry run;
   - then either `==> quitting it` (the quit Apple Event), or
     `another Beacon is running … quitting by pid` followed by `==> sending SIGTERM to pid N`.
     If the Apple Event has not worked within 10 s, `==> still running after 10 s` and the SIGTERM
     follow. Either way Beacon quits normally (Electron treats SIGTERM like ⌘Q).
   - The first time, macOS may ask whether Terminal may control Beacon. **Allow** quits it at once;
     **Don't Allow** means the SIGTERM after 10 s.
4. `==> installing to /Applications`.
5. `==> removing duplicate copy: …` for a full `Beacon.app` copy in `~/Desktop` or `~/Downloads`, if
   there is one (an alias or symlink there is left alone).
6. `==> creating Desktop alias`, if there is none yet (Finder may ask permission once). If Finder
   declines, `(alias skipped — Finder declined; the app is still installed)`. Leftover aliases are
   listed as `==> N leftover Desktop alias(es) — safe to drag to the Trash:`.
7. `==> refreshing LaunchServices`, with no `(lsregister exited …)` line after it.
8. The summary:
   ```
   installed: /Applications/Beacon.app
     built:   <date>  (source build, not the copy)
     bundle:  com.oaralabs.beacon
     full copies on disk: 1 (want 1)

   open it with:  open -b com.oaralabs.beacon
   ```
   **Stop and check** if `WARNING: more than one copy — LaunchServices may still pick the wrong one`
   follows it: find the other `Beacon.app` (`mdfind "kMDItemCFBundleIdentifier == 'com.oaralabs.beacon'"`)
   and remove it.

**If it stops instead:**
- `error: the built bundle failed audit:bundle — not installing it`: the bundle is not a release
  build (for example a `pack:mac:probe` build), or it carries something it must not. Nothing was
  installed.
- `error: Beacon is still running (pid N) after a quit and a SIGTERM. … Nothing was installed.`:
  the old app is untouched and still running. Quit it yourself and re-run. The installer never
  SIGKILLs it.
- `error: cannot tell which bundle pid N runs from (why, above). … Nothing was installed.`: as in
  step 3.
- `error: could not list processes …`: `ps` failed, so it cannot tell what is running. Nothing was
  installed.

## 5. Open it, and check it stays up

```bash
open -b com.oaralabs.beacon
```

```bash
readlink ~/Library/Application\ Support/beacon-desktop/SingletonLock
```

**You should see** your host name followed by the pid of
`/Applications/Beacon.app/Contents/MacOS/Beacon` (`pgrep -f /Applications/Beacon.app/Contents/MacOS/Beacon`
prints it). If the lock names another pid, something else holds your profile, usually a dev
`electron .`: the installed app hands off to it and quits. Quit that, then open Beacon again. **About
Beacon** shows the version you built.

## Notes

- **No auto-update.** A `--dir` build (`pack:mac`, `pack:mac:fingerprint`) has no update feed
  (`app-update.yml` is written only for dmg and zip targets), so a build installed this way never
  updates itself. Install the released .dmg to get updates back.
- **What step 1 stops.** Only a Beacon running from a bundle this install replaces or deletes: the
  one in `/Applications`, and full copies in `~/Desktop` and `~/Downloads`. Every other Beacon is
  named and left alone, including the iOS Simulator's app and a `dist/` build a probe is running. It
  decides by the path the process was started with (argv[0]). A running Beacon renamed or moved in
  Finder can therefore be misjudged: renamed, it is quit; moved into `/Applications` while running,
  it is left running while its bundle is replaced. beacon-desktop PR 199 lists these limits.
- `smoke:install-guard` (in `npm run verify`) tests this script against decoy processes inside a
  sandbox and installs only into a temp directory. Nothing in it touches `/Applications`.
