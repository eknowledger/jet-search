<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/eknowledger/jet-search/main/docs/assets/jet-header-dark.png">
  <img alt="Jet" src="https://raw.githubusercontent.com/eknowledger/jet-search/main/docs/assets/jet-header-light.png" width="300">
</picture>

### Find it before you finish typing.

**Modern, instant search for Obsidian.** Names match in the same keystroke, every word of every note is searched in the background, and a question gets the line that answers it. Turn on Files and your PDFs, Office files, ebooks and scans are searched too. Tap Shift twice and start typing.

[![Release](https://img.shields.io/github/v/release/eknowledger/jet-search?color=8b7cf8&label=release)](https://github.com/eknowledger/jet-search/releases)
[![CI](https://img.shields.io/github/actions/workflow/status/eknowledger/jet-search/ci.yml?label=CI)](https://github.com/eknowledger/jet-search/actions)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/eknowledger/jet-search/blob/main/LICENSE)
[![Downloads](https://img.shields.io/github/downloads/eknowledger/jet-search/total?color=8b7cf8)](https://github.com/eknowledger/jet-search/releases)
[![Stars](https://img.shields.io/github/stars/eknowledger/jet-search?style=flat&color=8b7cf8)](https://github.com/eknowledger/jet-search/stargazers)
[![Issues](https://img.shields.io/github/issues/eknowledger/jet-search)](https://github.com/eknowledger/jet-search/issues)
[![Last commit](https://img.shields.io/github/last-commit/eknowledger/jet-search)](https://github.com/eknowledger/jet-search/commits/main)

![Obsidian 1.8.0+](https://img.shields.io/badge/Obsidian-1.8.0%2B-7c3aed)
![Desktop and mobile](https://img.shields.io/badge/platform-desktop%20%7C%20mobile-lightgrey)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6)
![Telemetry](https://img.shields.io/badge/telemetry-none-brightgreen)
![Offline](https://img.shields.io/badge/works-offline-brightgreen)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-8b7cf8)](https://github.com/eknowledger/jet-search/blob/main/CONTRIBUTING.md)

[Install](#install) · [Tour](#a-quick-tour) · [Files](#inside-your-files-optional) · [Support](#when-something-is-wrong) · [Speed](#how-fast) · [Demo vault](#try-it-on-the-demo-vault) · [Privacy](#privacy-network-use-and-storage) · [FAQ](#faq) · [Docs](#documentation)

</div>

<br>

![Jet Search in motion: Shift twice, names with typos, did you mean, full text, filters as chips, dates, a scope, search by meaning, answers, a PDF page, scans in Japanese and Arabic, the bar on the row, the actions, opening in the background, Explain, the settings, and the numbers](https://raw.githubusercontent.com/eknowledger/jet-search/main/docs/media/tour.webp)

## Why Jet

Search is the thing you do a hundred times a day, so a hundred small waits add up. Jet is built so there is no wait.

| Measured | What it means |
|---|---|
| **16 ms** | median time until the results settle in a 10,000-note vault, with the first results on screen in **4 ms**. Omnisearch: 212 ms. Obsidian's own search: 96 ms, and up to 2.2 s. |
| **98%** | of 175 test searches had the right note in the top 3: exact and misspelled names, name starts, single words, words with a typo, two words and phrases. Omnisearch: 93%. Smart Connections: 62%. Obsidian's search: 53%. |
| **50 MB** | about all Jet adds to Obsidian's memory at 10,000 and 15,000 notes, its index and worker included. Fast Find 10K adds 400 to 550 MB. Jet builds its index once, in the background, and keeps it. |
| **0.18 ms** | the engine's typical keystroke at 10,000 notes, **0.8 ms** at 50,000. The slowest of 1,122 keystrokes at 50,000 notes took 21 ms. |
| **0 bytes** | sent anywhere. No telemetry, no accounts, works offline. The plugin is a single small file. |

Every number comes from public data, a fixed seed and a runner you can run yourself. The [benchmark notes](https://github.com/eknowledger/jet-search/blob/main/docs/benchmarks.md) give the method, the versions tested and the caveats.

And it finds what you meant, not only what you typed:

- **Forgiving.** Typos, word forms (`planted` finds *planting*), initials (`jtrip` finds *Japan Trip 2027*), aliases, accents and case.
- **Any language.** Word forms in 19 languages, from English, French and German to Russian, Greek, Turkish, Polish, Hebrew, Arabic and Hindi, each counted only in notes written in it. Chinese and Japanese without spaces. Arabic and Hebrew right to left.
- **Inside your files.** An option: PDFs, Word, Excel and PowerPoint files, OpenDocument, ebooks, web pages and mail, searched like notes, with the page that holds your words shown in the preview. Scanned pages and photos too, read on your device.
- **Focused.** Scopes limit a search to a project, an area, a folder, a tag or a property. Filters become chips you can see and remove.
- **Your order.** Pin the notes you reach for to the top of the results, and rank an archive or your templates lower, listed after everything else, from the note's actions or the icons on the row under the pointer.
- **Understands questions.** An optional model that runs on your device finds notes that say the same thing in other words, and points at the line that answers "how much was...?" or "when is...?".
- **Tested.** Automated tests run on every change.

## A quick tour

Each clip below is recorded in the [demo vault](https://github.com/eknowledger/jet-search/tree/main/demo-vault). The [guide](https://github.com/eknowledger/jet-search/blob/main/docs/guide.md) shows every feature in motion.

### Names as you type, typos forgiven

Names, aliases and paths match in the same keystroke, before the full text arrives.

![Names matching as you type, with typos](https://raw.githubusercontent.com/eknowledger/jet-search/main/docs/media/readme/name-typo.webp)

### Every word of every note

Results are ranked, each with the line that matched, and the preview shows the note around the hit with every hit marked and ticked on the scroll bar.

![Full text results with a live preview](https://raw.githubusercontent.com/eknowledger/jet-search/main/docs/media/readme/full-text.webp)

### Filters become chips

Type `#recipe/french`, `type:book`, `edited:past 2 weeks`, `path:Journal` or `links:[[Note]]` and a space: it becomes a chip right where you typed it. Join filters with `and` or `or` and group them with brackets (`(#garden or #home) compost`); a line under the box says how Jet reads the whole search. Jet suggests keys and values as you type, and offers a fix when a key or a date is misspelt. Tap **Ctrl** on its own in the window for help with all of it, beside your results; a tip under the list says what the piece at the caret does when you pause.

![Filters becoming chips, with autocomplete](https://raw.githubusercontent.com/eknowledger/jet-search/main/docs/media/readme/autocomplete.webp)

### Inside your files (optional)

With Files on, the words inside PDFs, Office files, ebooks, web pages and mail are searched with your notes, and the preview shows the page itself with your words marked. With scan and image search on, Jet also reads the text in scanned pages and photos, on your device, in more than 30 languages.

![A word found in a scanned invoice, then Japanese in a scanned letter](https://raw.githubusercontent.com/eknowledger/jet-search/main/docs/media/readme/files.webp)

### Scopes

Type a scope's name with other words and press Tab: `in:Name` takes its place, a chip in the text, and the rest searches inside it (Ctrl / ⌘ + Z gives the name back). `in:cooking` and `@cooking` work straight away, and a scope set to Auto is the scope as soon as you type its name. Scopes join as filters do: side by side, the notes in any of them; `and` between them, only the notes in all of them; `or` and brackets as you write them. Jet can generate scopes from your folders, links and tags.

![A scope's name offered while you type, Tab writes it as a chip](https://raw.githubusercontent.com/eknowledger/jet-search/main/docs/media/readme/scope-tab.webp)

### Search by meaning (optional)

A question goes by meaning: `how do I stop my basil dying` finds the note about watering and cold nights.

![A question finding notes by meaning](https://raw.githubusercontent.com/eknowledger/jet-search/main/docs/media/readme/meaning-question.webp)

### The line that answers

Ask for a price, a name, a date or a reason, and Jet lists the notes by the line that answers, with the figures coloured and the line outlined in the preview.

![A fact question answered with the line that holds the answer](https://raw.githubusercontent.com/eknowledger/jet-search/main/docs/media/readme/answers.webp)

### Every language, left to right and right to left

![Several languages](https://raw.githubusercontent.com/eknowledger/jet-search/main/docs/media/readme/languages.webp)

![Arabic, right to left](https://raw.githubusercontent.com/eknowledger/jet-search/main/docs/media/readme/rtl-ar.webp)

## When something is wrong

Jet can say why a note is or is not found, and it makes a report you can send in two clicks. All of it is on demand, and Jet sends nothing: you read the report and press Submit yourself.

### Why is a note not found?

**Ctrl / ⌘ + Shift + E** in Jet's window turns the preview into an explanation: how each word was read, where the selected note holds it, why a note you expected is missing. [More](https://github.com/eknowledger/jet-search/blob/main/docs/guide.md#explain-a-search).

![Explaining a search, then sending the explanation with Report issue](https://raw.githubusercontent.com/eknowledger/jet-search/main/docs/media/readme/explain.webp)

### Report an issue

Run *Report issue* from the command palette. Jet shows the report: versions, vault size, timings, and no note names or search text unless you tick them. **Open on GitHub** opens a new bug report with the form already filled in. [More](https://github.com/eknowledger/jet-search/blob/main/docs/guide.md#report-an-issue).

![Report issue from the command palette, then Open on GitHub](https://raw.githubusercontent.com/eknowledger/jet-search/main/docs/media/readme/report-issue.webp)

### Record a trace

For a problem that comes and goes, record a few minutes of what Jet does: timings and events, in memory, never a word of a search or a note name. The trace goes into the report, with a timeline to the millisecond. [More](https://github.com/eknowledger/jet-search/blob/main/docs/guide.md#record-a-trace).

![Recording a trace, then reading its timeline in the report](https://raw.githubusercontent.com/eknowledger/jet-search/main/docs/media/readme/trace.webp)

## Install

**From Obsidian**: open **Settings > Community plugins > Browse**, search for **Jet Search**, then install and enable it. The listing is at [community.obsidian.md/plugins/jet-search](https://community.obsidian.md/plugins/jet-search).

Or install it another way:

**By hand**

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/eknowledger/jet-search/releases/latest).
2. Put them in `<your vault>/.obsidian/plugins/jet-search/`.
3. In Obsidian, open **Settings > Community plugins**, reload the list and turn on **Jet Search**.

**With [BRAT](https://github.com/TfTHacker/obsidian42-brat)**: add the repository `eknowledger/jet-search`.

**From source**: `npm ci && npm run build`, then copy the three files as above.

Requires Obsidian 1.8.0 or newer, on desktop or mobile.

## Use it

Tap **Shift** twice, or run **Jet Search: Search notes** and give it any hotkey in Obsidian's Hotkeys. **Jet Search: Search in this note** lists every hit in the open note. The double-tap key (Shift, Control, Option / Alt, Command / Windows key, or off) is a setting.

The first time, Jet builds its index in the background (seconds for a few hundred notes). It is useful before it finishes, because names match straight away.

**Jet Search: What's new** shows each release's changes in a window of their own, the installed release first, one page at a time with Previous and Next (a change with something to show has its own; a release's other changes share one) and a map of every release, with their recordings close up and screenshots whose numbered parts say what they are when you point at them, downloaded when you open it, and each change's section of the guide where it has one. It is also on the Version card in Settings → Advanced. After an update or a new install, Jet's list starts with a row naming the version and its first changes, until you open What's new or hide the row; *Tell me what's new after an update* there turns it off.

| Key | Does |
|---|---|
| Enter | open the note, or switch to the tab it is already open in |
| Ctrl/Cmd + Enter | open in a new tab |
| Ctrl/Cmd + Alt + Enter | open to the right |
| Ctrl/Cmd + Shift + Enter | open in the background, and Jet stays open |
| Ctrl/Cmd + Alt + Shift + Enter | open in a new window (desktop) |
| Ctrl, Cmd or Alt + 1–9 | open the result at that place in view (off until you choose the key) |
| Alt + Enter | insert a link where you are writing |
| Ctrl/Cmd + F | filters bar, title-only search |
| Ctrl/Cmd + J | words, meaning or both |
| Ctrl/Cmd + Shift + ↓ | jump to the files found |
| Ctrl/Cmd + L | files in their own block, or in one list with the notes |
| Ctrl/Cmd + G | next hit in the preview |
| Tab | write the scope names in the text as scopes, take a fix, or write the brackets for `a or b` |
| a tap of Ctrl | help for the search syntax, beside the results |
| Esc | clear the text, its filters and scopes with it, then close; after a result opened in the background, close |

Every key inside Jet's window can be changed in the settings. The [guide](https://github.com/eknowledger/jet-search/blob/main/docs/guide.md#keys-and-actions) has the full list.

## How fast

Jet was timed against Obsidian's own search and quick switcher, and the most-installed search plugins: Omnisearch, Quick Switcher++, Another Quick Switcher and Smart Connections. Each ran alone in a fresh Obsidian, on the same notes and the same typed searches, with real key events. The clock runs from the last key to the last change of the result list on screen, so it includes drawing.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/eknowledger/jet-search/main/docs/assets/compare-speed-dark.png">
  <img alt="Time until results settle at 10,000 notes, Obsidian 1.15.1, November 2026: Jet 0.9.0 16 ms, Another Quick Switcher 21 ms, Obsidian Quick Switcher 27 ms, Quick Switcher++ 28 ms, Obsidian Search 96 ms, Omnisearch 212 ms" src="https://raw.githubusercontent.com/eknowledger/jet-search/main/docs/assets/compare-speed-light.png">
</picture>

| 10,000 notes | First results | Settled, median | Settled, slowest | First search after launch |
|---|---:|---:|---:|---:|
| **Jet** | **4 ms** | **16 ms** | **26 ms** | 31 ms |
| Another Quick Switcher | 21 ms | 21 ms | 28 ms | 10 ms |
| Obsidian Quick Switcher | 27 ms | 27 ms | 37 ms | 13 ms |
| Quick Switcher++ | 28 ms | 28 ms | 33 ms | 14 ms |
| Obsidian Search | 14 ms | 96 ms | 2.2 s | 4.1 s |
| Omnisearch | 208 ms | 212 ms | 334 ms | 328 ms |

Two things to keep in mind. The three quick switchers match note names only, so they do less work than Jet, which searches every word. And in a small vault everything is fast: at 1,000 notes the switchers settle in 8 to 11 ms, Jet in 14 ms, and Omnisearch still takes 203 ms. Both runs, 1,000 notes and the method are in [docs/benchmarks.md](https://github.com/eknowledger/jet-search/blob/main/docs/benchmarks.md).

These are Jet 0.9.0 and the other tools measured together in November 2026, on Obsidian 1.15.1. Jet 0.10.2 was measured in January 2027 on Obsidian 1.16.2, beside Fast Find 10K: at 10,000 notes it settles in a median 17 ms, with the first results in 6 ms and no freeze. That comparison, the index build, a restart and memory are in [docs/benchmarks.md](https://github.com/eknowledger/jet-search/blob/main/docs/benchmarks.md).

Speed means little if the right note is not there, so the same tools were also given 175 searches on the demo vault, generated from its notes with a fixed seed. A search counts as found when the right note is in the top 3.

| Found in the top 3 | Exact name | Name with a typo | Start of a name | One word | Word with a typo | Two words | A phrase | All 175 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Jet** | 25 | **25** | 25 | 25 | 21 | 25 | 25 | **171 (98%)** |
| Omnisearch | 25 | 14 | 25 | 25 | 23 | 25 | 25 | 162 (93%) |
| Smart Connections | 24 | 20 | 25 | 10 | 7 | 14 | 9 | 109 (62%) |
| Obsidian Search | 9 | 0 | 10 | 24 | 0 | 25 | 25 | 93 (53%) |
| Obsidian Quick Switcher | 25 | 25 | 25 | n/a | n/a | n/a | n/a | names only |
| Quick Switcher++ | 25 | 25 | 25 | n/a | n/a | n/a | n/a | names only |
| Another Quick Switcher | 25 | 23 | 25 | n/a | n/a | n/a | n/a | names only |

Jet is the only tool at 96% or better on both names and the words inside notes. The switchers are perfect on names, but they cannot see inside a note. Omnisearch is level with Jet on the words inside notes (98 of 100, against 96) and loses on misspelled names (14 of 25, against 25). Jet missed 4 searches, all a word with a typo. Questions asked in other words are what the optional search by meaning is for: on a separate set of 3 questions, Jet with the model on found 3, Smart Connections 3, Jet without it 2, Omnisearch 1 and Obsidian's search 0.

The searches are generated, not hand-picked, but they run on a small, invented vault and they favour tools that forgive typos, so read this as a demonstration, not a ranking of every vault. Every search and every result is listed in [docs/benchmarks.md](https://github.com/eknowledger/jet-search/blob/main/docs/benchmarks.md). These comparisons are on notes only. Omnisearch reads PDFs and images through the Text Extractor plugin; Jet reads them itself, with Files on.

Jet's engine on its own, on notes recombined from the demo vault with a fixed seed (per keystroke, every prefix of the typed queries):

| Notes | Typical | 95th percentile | Slowest | Index time | Saved index | Load |
|---:|---:|---:|---:|---:|---:|---:|
| 1,000 | 0.051 ms | 0.26 ms | 2.0 ms | 0.5 s | 1.7 MB | 0.3 ms |
| 10,000 | 0.18 ms | 1.6 ms | 2.5 ms | 5.0 s | 15 MB | 2.2 ms |
| 50,000 | 0.81 ms | 8.2 ms | 21 ms | 28 s | 72 MB | 11 ms |

Names match on a separate, smaller index: 0.035 ms at 1,000 notes, 0.26 ms at 10,000, 1.6 ms at 50,000. Measured on an Apple M3 Pro; on a Windows PC (Ryzen 7 7840HS) a keystroke takes about 1.7 times as long. Both machines are in [docs/benchmarks.md](https://github.com/eknowledger/jet-search/blob/main/docs/benchmarks.md).

## Try it on the demo vault

[`demo-vault/`](https://github.com/eknowledger/jet-search/tree/main/demo-vault) holds 239 notes written for a fictional person: projects, areas, recipes in several languages and a journal, and 20 files that go with them: PDFs and scans, Office files, an ebook, an email, photos and a screenshot. Open it as a vault in Obsidian, turn on Jet, and try:

- `kitchn renovaton` (typos in a name)
- `ladybird larva` (full text with a preview)
- `#recipe/french` (a tag as a chip)
- `japan hotel`, then Tab (a scope's name offered, written as a chip)
- `شوربة` (Arabic, right to left)
- `how much was the quartz countertop?` (a question, once Search by meaning is on)
- `Calacatta` (a word on a scanned invoice, once Files and scan search are on)
- `kind:sheet Okayama` (only spreadsheets)

## Privacy, network use and storage

- **No telemetry, no ads, no accounts, no payments.** Jet is free and open source.
- **Network.** Jet works fully offline. It downloads only in three cases:
  - turning on **Search by meaning** downloads its model (about 31 MB, once) from Hugging Face (`minishlab/potion-base-8M`, a pinned revision), after you confirm. To avoid the network, choose **Use files...** in the settings and give Jet the two model files yourself.
  - turning on **Search text in scans and images** downloads the OCR engines, models and the language files you choose (about 24 MB for English, 38 MB where the GPU cannot compute in half precision) from [jet-search-packs](https://github.com/eknowledger/jet-search-packs), after you confirm.
  - opening **What's new** downloads the installed release's recordings, their stills and screenshots from Jet's own repository on GitHub, as it is at the installed version, in the background, a few at a time; when GitHub stays too busy to send a file, from [jsDelivr](https://www.jsdelivr.com/)'s public copy of the same repository at the same version. An earlier release's are downloaded when you open it in the window's map or come to one of its changes: up to about 5 MB a release (0.10.0's), 17 MB for all of them. Nothing is downloaded when Obsidian starts, while you search, or unless What's new is opened.

  The model, OCR and What's new files are each checked against a SHA-256 in Jet's code, so a file that differs in any way is not used. jsDelivr is asked only after GitHub has failed. Your notes and files are never sent anywhere.
- **Reporting.** Jet makes no request when you report a problem. *Open on GitHub* only opens your browser at a new issue page with the form filled in, and you press Submit. The report holds no note names or search text unless you tick them.
- **Files outside your vault.** Jet reads none. **Use files...** reads only the two model files you pick. On macOS, a file stored online only (in iCloud Drive, for example) is never downloaded by Jet: it waits until it is on the device. On Windows, online-only files have not been tested.
- **Storage.** The notes index, the files index and the vectors live in your browser's IndexedDB on your device, one database per vault, outside the vault. What's new keeps the recordings and screenshots it downloaded there too, and removes them at the next update. The packed model (about 8 MB) and the OCR packs are kept in Jet's plugin folder. You can clear the indexes or remove the model from Jet's settings.

## Platforms

- **Desktop:** developed on macOS and tested on macOS and Windows 11. Linux runs the same code; reports are welcome.
- **Mobile:** works on phones and tablets, on iOS 15.4 and newer and on Android with WebView 98 or newer. [Details](https://github.com/eknowledger/jet-search/blob/main/docs/guide.md#mobile).

## FAQ

**Does it replace Obsidian's search?** No. It sits beside it. Obsidian's own operators (`line:`, `section:`, `block:`, `task:` and `/regex/`) are handed off to Obsidian's search with one key.

**Does it change my notes?** Only when you ask. `Shift + Enter` creates a note named after your text, and `Alt + Enter` inserts a link where you are writing. Searching never writes to a note.

**Does it send my notes anywhere?** No. See [Privacy](#privacy-network-use-and-storage).

**Is it AI?** The optional meaning search uses a small embedding model (8 MB) that runs on your device. It does not generate text and never calls a service. Reading scans and photos uses OCR models that also run on your device.

**Does it search PDFs and Office files?** Yes, with Files on (Settings → Files). It is off until you turn it on, and Jet says first what it will read, how long it takes and the space it needs. Scans and photos are a second option, with its own download.

**How big a vault can it handle?** The benchmarks above go to 50,000 notes. Index time grows with the vault, but the index is built once, in the background, and then kept up to date a note at a time.

**Where does the index live?** In your browser's IndexedDB, outside the vault, so it is never synced or committed. Remove it from Jet's settings at any time.

**Does it change my files?** No. Files are only read.

## Documentation

| Read | For |
|---|---|
| [Guide](https://github.com/eknowledger/jet-search/blob/main/docs/guide.md) | Every feature in motion, recorded in the demo vault |
| [Reference](https://github.com/eknowledger/jet-search/blob/main/docs/reference.md) | Every part of the window and every setting, numbered and explained |
| [Benchmarks](https://github.com/eknowledger/jet-search/blob/main/docs/benchmarks.md) | The method behind the numbers, and how to run it |
| [Architecture](https://github.com/eknowledger/jet-search/blob/main/docs/architecture.md) | How Jet is built, in a 30 minute read |
| [Architecture reference](https://github.com/eknowledger/jet-search/blob/main/docs/architecture-reference.md) | The long version: every part, message, number and failure path |
| [Contributing](https://github.com/eknowledger/jet-search/blob/main/CONTRIBUTING.md) | Set up, test, and send a change |
| [Security](https://github.com/eknowledger/jet-search/blob/main/SECURITY.md) | Reporting a vulnerability |
| [Changelog](https://github.com/eknowledger/jet-search/blob/main/CHANGELOG.md) | What changed in each version |

## Contributing

Bug reports, ideas and pull requests are welcome. Start with [CONTRIBUTING.md](https://github.com/eknowledger/jet-search/blob/main/CONTRIBUTING.md). To work on Jet:

```
npm ci
npm run check   # format, lint, types and all tests
npm run build   # main.js, manifest.json and styles.css
```

## Status

Jet Search is under active development, by one maintainer. Please open an [issue](https://github.com/eknowledger/jet-search/issues) for bugs, ideas and questions.

**Something wrong?** Run *Report issue* in the command palette. [How it works](https://github.com/eknowledger/jet-search/blob/main/docs/guide.md#report-an-issue).

## Licence

Jet Search is released under the [MIT licence](https://github.com/eknowledger/jet-search/blob/main/LICENSE). The meaning model, potion-base-8M by Minish Lab, is MIT-licensed. Code and data from pdf.js, Adobe, Unicode and Tatoeba are under their own licences: see [THIRD_PARTY_NOTICES.md](https://github.com/eknowledger/jet-search/blob/main/THIRD_PARTY_NOTICES.md). The OCR packs (Tesseract, PaddleOCR, ONNX Runtime) are downloaded only on request, each with its licence, from [jet-search-packs](https://github.com/eknowledger/jet-search-packs).
