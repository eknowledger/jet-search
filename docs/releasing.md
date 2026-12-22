# Releasing

How a version of Jet Search gets from `main` to the people who install it. Only the maintainer does this. It is written down so a release is the same every time, and so contributors can see where their change goes.

## What a release is

A release is a git tag plus a GitHub release holding three files: `main.js`, `manifest.json` and `styles.css`. Obsidian installs the plugin from those files. The release also holds that version's recordings and screenshots for What's new, which Jet downloads only when someone opens What's new (see [What's new's media](#whats-news-media)).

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
4. **Make What's new's media.** In `docs/media/whats-new/whats-new.json`, under the version, name each change that has a guide section or a recording: `"Added/Name": { "guide": "<anchor in docs/guide.md>", "media": [{ "from": "<file in docs/media>" }] }`. Then run `node scripts/whats-new-media.mjs make 0.8.0` and commit the files it writes to `docs/media/whats-new/` and the manifest. A recording becomes a 560 px MP4 and a screenshot a 1120 px WebP. A file an older release already has is reused, never made again. It needs `ffmpeg`, `ffprobe`, `dwebp` and `cwebp` (Homebrew: `ffmpeg` and `webp`). A change with neither is left out.
5. **Run the checks:** `npm run check` and `npm run build`. A test fails on a named change the changelog does not have, a guide anchor the guide does not have, or a file missing or of another size than the manifest says.
6. **Open a pull request** titled `chore(release): 0.8.0`. Once the check passes, push the release branch and run **Review branch** on the plugin directory's listing page (see [the plugin directory](#the-obsidian-plugin-directory)); fix what it reports. Then squash merge the pull request.
7. **Tag the merge commit** and push the tag:

   ```
   git switch main && git pull
   git log -1 --oneline   # must be the release commit
   git tag -a 0.8.0 -m "0.8.0"
   git push origin 0.8.0
   ```

8. **The workflow does the rest.** It checks the tag against the manifest, runs `npm run check`, builds, attests the build and publishes the release with the three files, the version's What's new files from `docs/media/whats-new/`, and the release notes.
9. **Check the result.** The release page lists exactly `main.js`, `manifest.json`, `styles.css` and the files `node scripts/whats-new-media.mjs files 0.8.0` prints; `node scripts/whats-new-media.mjs check 0.8.0` compares them by name and size. Install the three plugin files in a fresh vault, open the search window once, and open What's new once.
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

What's new shows each change's recording or screenshots. They are not in `main.js`: the plugin carries their names and sizes (from `docs/media/whats-new/whats-new.json`), and downloads them from the version's GitHub release, `https://github.com/eknowledger/jet-search/releases/download/<version>/<file>`, when What's new is opened, or an earlier release in it. A file of another size than the manifest says counts as not loaded.

- They are made from the guide's own files by `node scripts/whats-new-media.mjs make <version>` and committed, because the same encode is not the same bytes on another machine.
- The release workflow attaches exactly the committed files of the version it publishes.
- A release published before What's new existed gets its files with `node scripts/whats-new-media.mjs upload <version>` (or `--all`). It prints the `gh release upload` command for each file the release lacks, and runs them only with `--apply`. It never replaces a file: a file already attached at another size is left as it is, named, and the command ends with an error. `node scripts/whats-new-media.mjs check --all` then compares every release with the manifest.

## If something is wrong

- **Tags are never moved or deleted** once they are pushed. A published version is a promise to the people who installed it.
- A bad release is fixed by a new patch release. Mark the bad release as a pre-release on GitHub only if it stops Obsidian from loading the plugin.
- A failed workflow run is re-run from the Actions tab. It publishes nothing until every step passes.

## The Obsidian plugin directory

Jet is listed at [community.obsidian.md/plugins/jet-search](https://community.obsidian.md/plugins/jet-search). The listing is kept on that site, under the maintainer's account (Plugins, then Jet Search), not in a pull request to a list. It points at this repository and picks up each GitHub release by its tag, which is why the tag, the manifest version and the release must agree.

### After each release

1. Open the listing page and choose **Check for new releases**.
2. Read the review when it completes. Fix anything marked Warning or Failed in a patch release.

To see what a review would say before a release, push the release branch and choose **Review branch** on the listing page.

### What the review checks

| Check | What Jet does to pass |
|---|---|
| Release assets | The workflow attests `main.js` and `styles.css`, so the release is built by the workflow and never uploaded by hand. What's new's recordings and screenshots are attached beside them; they are media, not code, and Obsidian does not install them. |
| Build verification | The review rebuilds `main.js` from the tagged commit and compares it byte for byte. Keep the build reproducible: no timestamps or random values in the bundle. `npm run check` has a test that builds twice and compares. |
| Source code | Obsidian's own lint rules run on every `.ts` file in the repository, ignoring the repository's lint settings, and they reject `eslint-disable` comments. The benchmark scripts are named `*.spec.ts`, which the review skips, and Vitest runs only `test/**/*.test.ts`. |
| Network, dependencies, obfuscation | No suspicious requests, no vulnerable dependencies, no obfuscation. |

Two notes in the source-code section stay on purpose, because the settings page is drawn by hand. Vault enumeration and clipboard access are reported as recommendations: Jet lists your notes to search them and has a Copy link action.

### The listing

The text, the gallery, the icon and the categories are edited on the listing page (**Edit listing**).

- The short description is 200 characters or fewer and the long one 1,000 or fewer.
- Screenshots are up to five, 1200 by 800, in English. The mobile screenshots stay empty while mobile is not officially supported.
- The icon is the name of an icon from the Lucide set (`radar`).
- The Overview tab shows `README.md` from `main`, so a README change goes live when its pull request merges, with no release. Images and links in the README are full addresses for that reason, and a test checks it.
