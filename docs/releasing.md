# Releasing

How a version of Jet Search gets from `main` to the people who install it. Only the maintainer does this. It is written down so a release is the same every time, and so contributors can see where their change goes.

## What a release is

A release is a git tag plus a GitHub release holding three files: `main.js`, `manifest.json` and `styles.css`. Obsidian installs the plugin from those files, and the release holds nothing else. What's new's recordings and screenshots are files in the repository, which the tag holds, and Jet downloads them from there only when someone opens What's new (see [What's new's media](#whats-news-media)).

| File | What it holds |
|---|---|
| `manifest.json` | `version` is the number of the release. `minAppVersion` is the oldest Obsidian that can run it. |
| `package.json` and `package-lock.json` | The same version. |
| `versions.json` | One line per release: the plugin version and the `minAppVersion` it needs. |
| `CHANGELOG.md` | What changed, in words a user can act on. What's new shows it, built into `main.js`. |
| `docs/media/whats-new/whats-new.json` | Each change's guide section, and its recordings and screenshots, with their sizes. |

The tag is the version with no `v`, for example `0.7.0`. It must equal `manifest.json`, and `versions.json` must have a line for it. The release workflow stops if either is wrong.

## Choosing the number

The project is on 0.x, so the middle number is the one that means "something to know about".

| Change | Bump |
|---|---|
| A new feature, or a change to how something behaves | Minor: 0.7.0 to 0.8.0 |
| Fixes only | Patch: 0.7.0 to 0.7.1 |
| A raised `minAppVersion`, or a raised minimum for iOS or Android | Minor, and say so in the changelog |

## Cutting a release

1. **Branch** from an up to date `main`: `release/0.8.0`.
2. **Set the version** in `manifest.json`, `package.json`, `package-lock.json` and `versions.json`.
3. **Write the changelog.** Add a section `## 0.8.0 - 2026-12-01` with Added, Changed and Fixed. Every entry is `- **Name**: one sentence.`, with the sentence under 120 characters and ending in a full stop. It says what a user can now do, or what stopped being broken. Detail goes on indented lines below the entry. Every number must be measured. A test fails on an entry in any other shape, and on a version with no section.
4. **Make What's new's media.** Record each change that shows something with the maintainers' recording tools: one scene file per change, captured in the demo vault at twice the pixels, then cut into a 1280 × 800 H.264 MP4 of 6 to 9 seconds (the camera on what changed, the rest dimmed, the keys pressed shown) with a WebP poster of its key moment. Where nothing moves, shoot a still instead, or after the recording: the scene of the change's annotated image in the reference, shot again without its numbers by the maintainers' screenshot tool, which also measures where each numbered part is. Write the change's page text, and up to five parts for the still: `"Added/Name": { "guide": "<anchor in docs/guide.md>", "lead": "One sentence on what it does.", "points": ["**A part:** what it does, with an example.", "**Another:** …"], "media": [{ "file": "name.mp4", "poster": "name.poster.webp" }, { "file": "name.still.webp", "ref": "ref-name.webp", "parts": [{ "row": 2, "box": [0.1, 0.2, 0.3, 0.1] }] }] }`. A part's `row` is a row of the table under the reference image, whose words it shows (or its own `text`); its `box` (left, top, width, height, as shares of the still) comes from the tool. A lead is one sentence; a new or changed change has 2 to 4 points and a fix 1 or 2, each starting with its bold name. Put the files in `docs/media/whats-new/`. Then run `node scripts/whats-new-media.mjs measure 0.8.0`, which fills in each file's kind, size, bytes and SHA-256, and commit the files and the manifest. It needs `ffprobe` (Homebrew: `ffmpeg`). A change with no guide section and nothing to show is left out.
5. **Run the checks:** `npm run check` and `npm run build`. A test fails on a named change the changelog does not have, a guide anchor the guide does not have, a file missing or of another size or SHA-256 than the manifest says, a page's lead or points in another shape, a page with media and no text, a still with no parts, more than five, a box outside it or a row its table does not have, or a still whose image has no numbered table under it in the reference, or whose table has another length than the one `measure` counted with the still: shoot the still again, then measure (the build stops on all of these too).
6. **Open a pull request** titled `chore(release): 0.8.0`. Once the check passes, push the release branch and run **Review branch** on the plugin directory's listing page (see [the plugin directory](#the-obsidian-plugin-directory)); fix what it reports. Then squash merge the pull request.
7. **Tag the merge commit** and push the tag:

   ```
   git switch main && git pull
   git log -1 --oneline   # must be the release commit
   git tag -a 0.8.0 -m "0.8.0"
   git push origin 0.8.0
   ```

8. **The workflow does the rest.** It checks the tag against the manifest, runs `npm run check` (which checks What's new's files too), builds, attests the build and publishes the release with the three files and the release notes. Then a second job asks jsDelivr for every What's new file at the tag (`node scripts/whats-new-mirror.mjs <tag>`), each checked against its SHA-256, so the copy What's new falls back to is kept there before anyone needs it. jsDelivr sometimes refuses a file for a while (403, `Package size exceeded the configured limit of 50 MB`) and keeps that answer for a minute, so the files that did not come are asked for again after 5 s, then three times more than a minute apart; each request has 30 s to answer, and the job gives up in under four minutes however many files are refused. The job fails when a file still does not come; the release is out by then, and *Re-run failed jobs* asks again without publishing it again.
9. **Check the result.** The release page lists exactly `main.js`, `manifest.json` and `styles.css`. Install the three plugin files in a fresh vault, open the search window once, and open What's new once: its recordings and screenshots load, from the repository at the new tag.
10. **Run the directory review.** On the listing page, choose **Check for new releases** and read the result (see [the plugin directory](#the-obsidian-plugin-directory)).

## The release notes

The notes on a GitHub release are the first line of every changelog entry, grouped as New, Changed and Fixed with a count, and a link to the full changelog:

```
### New (2)

- **Words in order**: words typed in order, like `garden plan`, rank above notes that only hold both words.
- **Jet on mobile**: the plugin can now be installed on Obsidian mobile, which is not officially supported yet.

### Fixed (1)

- **A misspelling finds the whole word first**: while you type, `comand` now finds `command` ahead of `commands`.

Full changelog: CHANGELOG.md
```

The workflow builds them with `scripts/release-notes.mjs`, so the release and the changelog cannot say different things. You can print a version's notes before a release with `node scripts/release-notes.mjs 0.8.0`. To write the notes of a release that already exists, or to create the page for an old tag, run `node scripts/release-notes.mjs 0.8.0 --apply` (it needs `gh` signed in).

## What's new's media

What's new shows each change's recording or screenshots. They are not in `main.js`, and not on the release: they are files in `docs/media/whats-new/`, named with their sizes and SHA-256 in `docs/media/whats-new/whats-new.json`, and the plugin carries only those names, sizes and digests. When What's new is opened, or an earlier release in it, Jet downloads them from the repository as it is at the installed version's tag, `https://raw.githubusercontent.com/eknowledger/jet-search/<version>/docs/media/whats-new/<file>`. A tag holds every release's files up to it, so one address serves them all, and what a version shows can never change after it ships. When GitHub stays too busy to send a file, Jet takes it from jsDelivr's copy of the repository at the same tag, `https://cdn.jsdelivr.net/gh/eknowledger/jet-search@<version>/docs/media/whats-new/<file>`. A file of another size or SHA-256 than the manifest says counts as not loaded.

- They are made in step 4 of [Cutting a release](#cutting-a-release), with the maintainers' recording tools, measured by `node scripts/whats-new-media.mjs measure <version>` and committed, because the same encode is not the same bytes on another machine. A recording's poster is a file of its own, downloaded just before it.
- Every release's files are in the one folder, so a name is used by one release only. `npm run check` fails on a file that is missing, of another size or SHA-256 than the manifest says, named by two releases, or not named at all.
- A file fixed after a release reaches the next version: the versions already out keep the files their tag holds.

## If something is wrong

- **Tags are never moved or deleted** once they are pushed. A published version is a promise to the people who installed it.
- A bad release is fixed by a new patch release. Mark the bad release as a pre-release on GitHub only if it stops Obsidian from loading the plugin.
- A failed release job is re-run from the Actions tab. It publishes nothing until every step before publishing passes. When only the jsDelivr job failed, the release is out: choose *Re-run failed jobs* to run that job alone.

## The Obsidian plugin directory

Jet is listed at [community.obsidian.md/plugins/jet-search](https://community.obsidian.md/plugins/jet-search). The listing is kept on that site, under the maintainer's account (Plugins, then Jet Search), not in a pull request to a list. It points at this repository and picks up each GitHub release by its tag, which is why the tag, the manifest version and the release must agree.

### After each release

1. Open the listing page and choose **Check for new releases**.
2. Read the review when it completes. Fix anything marked Warning or Failed in a patch release.

To see what a review would say before a release, push the release branch and choose **Review branch** on the listing page.

### What the review checks

| Check | What Jet does to pass |
|---|---|
| Release assets | The workflow attests `main.js` and `styles.css`, so the release is built by the workflow and never uploaded by hand. Nothing else is on a release: What's new's recordings and screenshots are files in the repository. |
| Build verification | The review rebuilds `main.js` from the tagged commit and compares it byte for byte. Keep the build reproducible: no timestamps or random values in the bundle. `npm run check` has a test that builds twice and compares. |
| Source code | Obsidian's own lint rules run on every `.ts` file in the repository, ignoring the repository's lint settings, and they reject `eslint-disable` comments. The benchmark scripts are named `*.spec.ts`, which the review skips, and Vitest runs only `test/**/*.test.ts`. The review also flags an API newer than `minAppVersion`, even behind a check that it exists, and every `createElement`: `npm run check` bans the second. |
| CSS | `styles.css` is linted against the browser of an older Obsidian, and a feature it supports only in part is a warning. `npm run check` runs the same lint. |
| Network, dependencies, obfuscation | No suspicious requests, no vulnerable dependencies, no obfuscation. |

Two notes in the source-code section stay on purpose, because the settings page is drawn by hand. Vault enumeration and clipboard access are reported as recommendations: Jet lists your notes to search them and has a Copy link action.

### The listing

The text, the gallery, the icon and the categories are edited on the listing page (**Edit listing**).

- The short description is 200 characters or fewer and the long one 1,000 or fewer.
- Screenshots are up to five, 1200 by 800, in English. The mobile screenshots stay empty while mobile is not officially supported.
- The icon is the name of an icon from the Lucide set (`radar`).
- The Overview tab shows `README.md` from `main`, so a README change goes live when its pull request merges, with no release. Images and links in the README are full addresses for that reason, and a test checks it.
