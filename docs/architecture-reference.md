# Architecture reference

How Jet Search is put together, why the boundaries sit where they do, and what you need to know to change it. This is the long version. For a map you can read in half an hour, start with [architecture.md](architecture.md); it points into this document section by section.

**Audience.** Anyone working on the plugin, reviewing a change, or deciding whether to trust it. It assumes you can read TypeScript and have seen an Obsidian plugin. It does not assume you know how an inverted index, BM25 or a Web Worker works; section 2 covers the vocabulary and section 6 explains the parts as they come up.

**How to read it.** Sections 1 to 5 are the map. Section 6 is the reference for each part. Section 7 follows the important events through those parts. Sections 8 to 10 are what to check, and how to change things safely. Sections 11 to 13 cover the build, the tests and the speed. Sections 14 and 15 are the honest record: what went wrong, and what is not solved.

**Contents**

1. [Scope](#1-scope)
2. [Terminology](#2-terminology)
3. [System overview](#3-system-overview)
4. [Repository layout](#4-repository-layout)
5. [The contracts between the parts](#5-the-contracts-between-the-parts)
6. [Components](#6-components)
7. [Control flow](#7-control-flow)
8. [Invariants, and where they are enforced](#8-invariants-and-where-they-are-enforced)
9. [Lifecycle and teardown](#9-lifecycle-and-teardown)
10. [How to change it](#10-how-to-change-it)
11. [Build pipeline](#11-build-pipeline)
12. [Testing strategy](#12-testing-strategy)
13. [Performance budget](#13-performance-budget)
14. [Defect register](#14-defect-register)
15. [Limitations](#15-limitations)
16. [Contributing](#16-contributing)
17. [Appendix](#17-appendix)

---

## 1. Scope

Jet Search does five things:

1. **Finds a note by its name, alias or path in the same frame as the key press.** This is the names tier. It runs on the main thread over a small, pre-folded index.
2. **Finds a note by any word in it, a few milliseconds later.** This is the notes index. It lives in a Web Worker, forgives typos, matches other forms of a word, and ranks by where a word sits (a name beats a heading beats the body).
3. **Finds a file by any word in it, page by page, beside the notes.** This is the files index, behind the Files setting (off by default; section 6.16). PDFs, Office and OpenDocument files, ebooks, web pages, RTF, mail, subtitles, notebooks, canvases, text and code are read in a worker of their own, and a hit names its best page. As a second option, the text in scanned pages and pictures is read by OCR on the device.
4. **Narrows a search** to a scope (a named set of notes defined by rules) or by filters (a tag, a property, a date, a kind of file).
5. **Optionally understands a question.** A small on-device model finds notes, and files, that say the same thing in other words, and an answer step shows the line that answers.

Everything else is out of scope on purpose. Jet does not edit notes or files, sync anything, or call a server (apart from two opt-in downloads: the meaning model and the OCR packs). It runs on desktop and mobile. Section 15 lists what mobile was checked on.

## 2. Terminology

Skip this if the words are familiar.

| Term | What it means here |
|---|---|
| **Vault, note, file** | Obsidian's words. A vault is a folder; a note is a Markdown file in it. "A file" in this document is any other file in the vault: a PDF, an Office file, a picture. The notes index holds notes only; the files index holds files, while Files is on. |
| **Metadata cache** | Obsidian's own parsed view of every note: headings, tags, links, frontmatter. Jet reads it instead of parsing Markdown itself. |
| **Main thread** | The one thread that runs Obsidian's interface. If it is busy for more than a few milliseconds, typing stutters. |
| **Web Worker** | A second thread with no access to the page or to Obsidian. It talks to the main thread only by messages. Jet's notes index lives in one, the **notes worker** (or just "the worker"). |
| **Doc worker** | The worker that holds the files index (`src/files/worker/`). It exists only while Files is on. Its logic is the `DocRouter`, as the notes worker's is the `Router`. |
| **Extraction pool, extraction worker** | One to three workers nested in the doc worker that read files, one file each, and can be stopped at any time (`src/files/pool/`). |
| **Reader** | A pure function from a file's bytes to its units, one per format (`src/files/readers/`). It runs only in an extraction worker. |
| **Unit, page** | What the files index counts words in: one page, slide, sheet block, chapter part or window of text of a file, numbered from 1. Unit 0 is the file's own: its name, folders and title, and apart from them its properties. "Page" is used for any unit. |
| **Job table** | The doc router's row per file: its stat, its state (`queued`, `reading`, `indexed`, `failed`, `skipped`), the reason it is not fully searchable, and what read it. Kept in IndexedDB, so it survives a crash. |
| **In-flight marker** | A flag written on a file's row before it is handed to the pool and cleared when the pool answers. A marker found at open means the read never ended. |
| **Skip reason** | One stable code for why a file is not fully searchable (`over-size`, `timeout`, `crashed`, `password`, `ocr-needed`...), shown in Skipped files (6.16). |
| **Online-only file** | A file a sync service keeps in the cloud with a placeholder on disk (iCloud Drive on macOS). Any read downloads it, so Jet never reads one. |
| **OCR, OCR pack** | Reading the text in a picture. A pack is a folder of engine and model files with a manifest of their SHA-256, downloaded on request and checked against a pin in Jet's code. |
| **Block vector** | For files by meaning: the vector of up to 256 word pieces of a page, 128 numbers kept as int8. A page has one or more. |
| **Names tier ("Tier 0")** | The part that matches note names, aliases and paths on the main thread, inside the keystroke. |
| **Field** | A part of a note that is scored on its own: name, aliases, headings (three levels), tags, folder, links, and the body. |
| **Term** | One normalized word as stored in the index: lower case, accents removed, with the other rules in 6.1. |
| **Posting** | The record that a term occurs in a note, and how often. A term's postings are the list of notes that hold it. |
| **Inverted index** | A map from each term to its postings. A search looks terms up instead of reading notes. |
| **BM25, idf** | The standard ranking formula. A word counts for more when few notes have it (idf), and repeating it in one note helps less and less (saturation). |
| **Segment** | One immutable block of index, stored as a single `ArrayBuffer`. The index is a few frozen segments plus a small, rebuilt "delta". |
| **Delta, tombstone** | The delta holds notes changed since the last freeze. A tombstone marks a note in a frozen segment as replaced or deleted. |
| **Merge** | Writing the live notes of several segments into one new segment. |
| **Expansion** | One way a typed word may match a term: the word itself, a prefix, another form, a compound, or a spelling within a typo. Each has a weight. |
| **Word form (stem)** | `meetings` and `meeting` have one stem. Jet finds other forms of a word at query time, in the languages you choose. |
| **Typo budget** | How many letters a word may be off: none under 4 letters, one for 4 to 8, two above. |
| **Hit** | One result from an engine: a path, a score, how many query words it matched. A file hit also lists its best units and the file's page count. |
| **Titles block, In text block, Files block** | The parts of a result list. Titles are name matches (from the names tier); In text are the notes worker's hits; Files are the doc worker's hits, under the notes unless the window shows one list. |
| **Excerpt** | The line of a note around the match, with the words marked. |
| **Scope** | A named set of notes defined by rules (a folder, a tag, a property). Typing its name searches inside it. |
| **Filter, chip** | A typed piece such as `#tag` or `edited:7d`. When it is finished it is drawn as a chip in its place in the box's text; the text itself stays as typed. |
| **Frecency** | How often and how recently you opened a note. A small boost for text hits. |
| **Search by meaning** | Opt-in. A static model turns a note and a question into vectors, and the nearest notes are the answer. |
| **Sequence number (`seq`)** | A counter on every query. An answer for an older number is dropped, so a slow reply never replaces a newer list. |
| **Catch-up** | At start, comparing every note's modified time with the saved index and sending only the difference. For files, listing the vault's files once per doc worker so it can compare them with its table. |
| **Coalesce** | Collapsing several events for one note into one update. Files settle instead: a path is sent once its size and date have been still for 1.5 s. |
| **Report, support info** | The "Report issue" window: what Jet knows about itself as plain lines, to read, copy or take to a bug report. It holds counts, timings and codes, and no note name or search text unless you tick a box (6.15). |
| **Flight recorder** | The last 100 searches kept as numbers (how long, where the time went, how many hits), for the report. |
| **Trace** | A recording of what Jet did over a few minutes: events with a time and a few numbers, never a word of a search or a note name. Off until you start it (6.15). |
| **Explanation** | The facts behind a list: how each typed word was read, and where one note stands in the search or why it is left out. Asked for with ⌘⇧E (6.15). |

## 3. System overview

Obsidian owns the vault and the page; the main thread decides and draws; the workers hold the indexes. That boundary is the thing to hold onto. Nothing crosses from a worker to the page except a reply to a request and a little news (the notes worker's event for an error it caught and carried on from, 6.15; the doc worker's progress and its two asks, 5.5), and nothing in a worker can see Obsidian.

There are up to four workers. The **notes worker** holds the notes index and starts on the first search. The **doc worker** holds the files index; it exists only while Files is on and starts its own **extraction workers**, nested inside it, to read files. The **OCR worker** reads pictures, only while OCR is on and has work. Each has its own messages, its own sequence numbers and its own database, and none of them waits for another.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/arch-system-dark.png">
  <img alt="The plugin's parts. Obsidian gives the workspace and the vault. The main thread holds the modal and host, search, the names tier, scopes and filters, the feeder, meaning, the files search, the files feeder and the OCR run. The notes worker holds the router, the engine and the vectors. The doc worker holds the doc router, the files engine and the extraction pool. The OCR worker holds the OCR engines. IndexedDB holds the notes index, the files index and the OCR results; the plugin folder holds the settings, the model and the OCR packs." src="assets/arch-system-light.png">
</picture>

Reading the picture:

* The **modal** asks for a list. **Search** asks the **names tier** (synchronously) and the **notes worker** (asynchronously) and merges the two answers in one function (6.6). The names always paint first.
* The **feeder** is the only part that reads notes. It turns Obsidian's events and the metadata cache into batches of plain data and sends them to the notes worker. The worker tokenizes; the main thread never does.
* The **router** is the notes worker's logic without the Worker itself, so tests drive it directly (6.3). It owns the engine, the saved index and the note vectors.
* **Meaning** and **scopes** live on the main thread but act through the worker: the model goes in once, vectors are scanned in the worker, and a scope reaches the worker as a list of allowed paths.
* With Files on, the window's search goes through the **files search** (`FilesSearch`, `src/files/ui/session.ts`) first. It sends the query to the **doc worker**, then runs the notes search, and draws both with `composeResults` (6.6).
* The **files feeder** (`DocFeeder`) hears the same vault events as the feeder and reads nothing: it sends paths with their size and date once they hold still. The **doc router** keeps a job table of every file, hands files to the **extraction pool**, and commits what the readers return to the **files engine** (6.16).
* The **OCR run** (`OcrRun`, main thread) asks the doc router which pages and pictures need OCR, passes them to the **OCR worker** while the computer is idle, and gives the text back to the doc router as pages of the file.
* **Storage** is outside the vault. IndexedDB holds the notes index and vectors (`jet-search/<vault>`), the files index with its page text and block vectors (`jet-docs/<vault>`) and the OCR results (`jet-search-ocr-<vault>`). Settings, the optional model file and the optional OCR packs are in the plugin's own folder.

### 3.1 The six rules

These hold everywhere in the code. A change that breaks one needs a very good reason. Section 8 lists each with where it is enforced.

| # | Rule | Why |
|---|---|---|
| 1 | **Nothing runs at Obsidian start.** | Every user pays for plugin load time on every launch. The first notes build begins a few seconds after the workspace is ready, in small batches, newest notes first. With Files on, only the files object is made when the layout is ready; its worker starts when the search window or the Files settings open, or when Files is turned on. |
| 2 | **The main thread only draws.** | A search over thousands of notes on the page would stutter typing. The indexes live in workers; the page sends a query and paints the answer. A file is never read on the main thread: an extraction worker fetches its bytes. |
| 3 | **Results are never stale.** | A slow answer for text you have already changed would replace the right list. Every query carries a sequence number, in each worker, and an answer that is not the latest is ignored. |
| 4 | **The indexes stay outside the vault.** | They are kept in IndexedDB, one database per vault for the notes, one for the files and one for OCR results, so they are never synced, never show in a file list, and never end up in a backup of your notes. |
| 5 | **No network.** | Notes and files stay on the device. The two exceptions are the optional meaning model (from a pinned revision) and the optional OCR packs (from a separate packs repository), downloaded only after you confirm, each file checked against a SHA-256 pinned in Jet's code. Reporting a problem opens a page in the browser when you click a link; Jet makes no request. |
| 6 | **Pure where possible.** | Analysis, ranking, filters, scopes, the double-tap detector, the readers, the files engine and the Files layout take plain values and return plain values. They run in tests with no Obsidian. |

### 3.2 Where the time goes in one keystroke

| Stage | Where | Typical cost (10,000 notes) |
|---|---|---|
| Names matched, first paint | main thread | about 0.3 ms matching; first change on screen about 4 ms after the key |
| Query to the worker and back | worker | about 0.18 ms in the engine; the round trip adds a few ms |
| Text hits and excerpts painted | main thread | the list has settled by a median 17 ms |
| Files, when on | doc worker | the files engine alone: 0.21 to 3.8 ms at the 95th percentile on 10 million words; the first paint waits at most 6 ms for a warm doc worker, never for a cold one |

These come from `docs/benchmarks.md`, measured on one machine, with Files off for the in-Obsidian figures. Section 13 has the full table.

## 4. Repository layout

```
jet-search/
├── manifest.json, versions.json    what Obsidian reads; the version and the minimum Obsidian
├── main.js                         the build output (not tracked); styles.css is hand written
├── src/
│   ├── main.ts                     the plugin: onload, commands, events, the worker's sleep timer, the trace's light, Files on and off
│   ├── host.ts                     what the modal asks the plugin for (lists, hints, open, create)
│   ├── search.ts                   Search: asks both tiers, composeHits merges them
│   ├── empty-box.ts                nothingTyped: the one rule for an empty box (pure)
│   ├── rank.ts                     quoted-phrase confirmation, and the boost for words in order
│   ├── data.ts                     saved data: shape, defaults, normalizeData, frecency
│   ├── internals.ts                every private Obsidian API Jet touches, each guarded
│   ├── innote.ts                   "search in this note", a second host for the same window
│   ├── shift.ts                    the double-tap detector (pure)
│   ├── settings-tab.ts             the settings tab; settings/ holds the pages it opens
│   ├── index-status.ts             the index's state in words, for the modal and the settings
│   ├── build-id.ts                 the build id shown in the Advanced tab
│   ├── migrate.ts                  one-time import of settings from another plugin
│   ├── engine/                     the index and the ranking (pure, no Obsidian)
│   │   ├── jet-engine.ts           segments, the query, scoring, boosts, merge
│   │   ├── segment.ts              the byte layout of a segment
│   │   ├── analyzer.ts             text to terms, one set of rules for notes and queries
│   │   ├── explain.ts              the facts behind a words search, asked for only (pure)
│   │   ├── fields.ts               a note's fields and their weights
│   │   ├── typos.ts                the typo walk over the sorted terms
│   │   ├── query.ts, varint.ts     query parsing, number coding
│   │   ├── stem/                   one stemmer per language (nine)
│   │   └── search-index.ts, text.ts  an older, simpler engine kept only as a baseline
│   ├── worker/                     the notes worker's boundary
│   │   ├── jet-worker.ts           the Worker's own side: queue, latest wins
│   │   ├── router.ts               the logic: engine, store, idle save, scopes, vectors
│   │   ├── protocol.ts             every message and reply
│   │   ├── jet-client.ts           the main thread's end of it
│   │   └── store.ts                IndexedDB: one database per vault
│   ├── index/                      getting notes in
│   │   ├── gather.ts               a note's data from Obsidian's cache
│   │   ├── feeder.ts               batches, events, catch-up, renames
│   │   ├── searched.ts             the notes searched: the folders left out are not
│   │   └── slice.ts                work in slices of 8 ms
│   ├── tier0/                      the names tier
│   │   ├── names.ts, fold.ts       NameIndex and the one-time folding
│   │   └── meta.ts                 headings, tags, properties while the first build runs
│   ├── modal/                      the window
│   │   ├── jet-modal.ts            the view, the keys, the state
│   │   ├── both.ts, format.ts      the "both" layouts, row text
│   │   ├── ranked.ts               the rows in their groups: the pinned first in each section, the ones ranked lower last
│   │   ├── hover-bar.ts            the quick actions on the row under the pointer, one element for the list
│   │   ├── quick-bar.ts            the bar's actions and menus, run through the window
│   │   ├── searched.ts             the "Searched for" line when words were searched as others
│   │   ├── empty-scope.ts          a search in scopes that hold no note: said so, with Why?
│   │   ├── explain-pane.ts         the explanation, drawn in the preview's place
│   │   ├── help-control.ts         help for the search syntax and the tip: who has the keys, made when first needed
│   │   ├── help-pane.ts            help's tabs and rows, drawn in the preview's place
│   │   ├── tip-line.ts             the tip for the syntax at the caret, above the key hints
│   │   ├── when-drawn.ts           one callback once the window has drawn and is idle, however often asked for
│   │   ├── box-read.ts             what the box's text reads as, and the piece being typed (an editor field)
│   │   ├── box-chips.ts            the chips and marks drawn over the box's text (help draws its chips with it)
│   │   ├── readout-line.ts         the line under the box: how the search reads, and what ⇥ would do
│   │   ├── tab-order.ts            what ⇥ does: one ordered table
│   │   ├── hint-strip.ts           the footer's key hints on one line that slides
│   │   ├── nth-rows.ts             the number keys: the rows in view, counted and numbered
│   │   ├── search-box.ts           the search box: a one-line CodeMirror editor
│   │   └── theme-mark.ts           the highlight colours measured from the theme
│   ├── types/worker.d.ts           the type of a `lazy-worker:` import (a worker's source, read when called)
│   ├── excerpt/, preview/          the line under a hit, and the preview pane (file-picture.ts: a PDF page or an image)
│   ├── keys/keymap.ts              every key binding, in one place
│   ├── keys/nth.ts                 the number keys' modifier, its label and its refusals
│   ├── keys/tap.ts                 one tap of a modifier alone (help's key), read by the plugin's key watch
│   ├── help/                       what help says (syntax.ts: tabs, rows, key groups) and the tip's table (tip.ts); pure
│   ├── filters/                    typed pieces, chips, completion, dates in plain words (dates.ts)
│   ├── query/                      the reader: the box's whole text to tokens, a tree, its line and its search (pure)
│   ├── scopes/                     rules, the generator, the keeper, the watcher
│   ├── pins/                       pins and lower ranks: the lists (pure), the keeper, the window's side, ⌘K's actions
│   ├── quick/pool.ts               the quick actions: the four slots and what each can hold (pure)
│   ├── tabs/                       Already open: the tab ↵ goes to (choose.ts, pure), the tabs read (leaves.ts) and watched (watch.ts)
│   ├── meaning/                    the model, its install, vectors, the question rule, explain.ts
│   ├── answers/                    the best line for a question
│   ├── diag/                       the report, the recorder and the trace (6.15)
│   │   ├── diag.ts                 counters and the last 20 problems; fail, warned, noted
│   │   ├── error-facts.ts          an error's class and place, never its message (pure, the worker uses it too)
│   │   ├── recorder.ts             the last 100 searches as numbers
│   │   ├── trace.ts                the trace: a ring of 500 events, the kinds, the lengths
│   │   ├── trace-report.ts         the Trace and Timeline lines of the report
│   │   ├── trace-ui.ts             the status bar light, the notices, the box in the window
│   │   ├── collect.ts              reads the state into a Snapshot, when a report is asked for
│   │   ├── report.ts               Snapshot to lines and text (pure)
│   │   ├── format.ts               numbers and durations as the report writes them
│   │   ├── issue.ts                the link that opens the bug report form, and its length budget
│   │   └── support-modal.ts        the Report issue window
│   ├── explain/                    why a note is found or not (6.15)
│   │   ├── explainer.ts            asks the worker once, adds what only the main thread knows
│   │   ├── view.ts                 facts to sentences and small tables (pure)
│   │   ├── recent.ts               a scope's recent note, with nothing typed: why it is listed (pure)
│   │   ├── filtered.ts             a note listed by filters alone, nothing typed: why it is listed (pure)
│   │   └── last.ts                 the explanation kept for the report
│   ├── files/                      Files: the vault's other files, only while Files is on (6.16)
│   │   ├── files.ts                JetFiles, the plugin's handle: opens the doc worker, catch-up, search, settings
│   │   ├── open.ts                 open a file at a hit's page
│   │   ├── discovery/              feeder.ts (paths and stat, the 1.5 s wait, the catch-up), online.ts (online-only files)
│   │   ├── worker/                 the doc worker: doc-worker.ts (queue), index-open.ts (its open), writer-lock.ts (Web Lock),
│   │   │                           drain.ts, router.ts, protocol.ts, doc-client.ts, store.ts (IndexedDB jet-docs),
│   │   │                           vault-store.ts (which store), textstore.ts (page text, deflated),
│   │   │                           pack85.ts and unpack.ts (how a worker's code travels in main.js)
│   │   ├── pool/                   the extraction pool: pool.ts (watchdog), extract-worker.ts, extract.ts (one job),
│   │   │                           bytes.ts and source.ts (fetching bytes), budget.ts, reasons.ts, estimate.ts
│   │   ├── readers/                registry.ts, catalog.ts, exts.ts, kinds.ts, types.ts (the reader contract), and
│   │   │   ├── pdf/                the PDF parser, fonts, text, scanned page images, JBIG2 and CCITT
│   │   │   ├── office/             docx, xlsx, pptx, odf, epub, fb2, html, rtf, mail, subtitles, ipynb, bib, text
│   │   │   ├── office/legacy/      doc, xls, ppt, msg, mobi, iWork (with their setting on)
│   │   │   ├── text/               plain text, code, CSV, JSON, canvas, Excalidraw
│   │   │   ├── image/              pictures, as units for OCR
│   │   │   └── common/, enc/       zip, XML, compound files, inflate, budgets; text encodings
│   │   ├── engine/                 the files engine (pure): segment.ts, engine.ts, input.ts
│   │   ├── ocr/                    packs, install, pins, route, langs, queue, run, client, ocr-worker, core, lanes,
│   │   │                           ppocr, cache, image decoding (TIFF, JPEG 2000), offer and estimate
│   │   ├── meaning/                files by meaning: blocks, plane (the vectors), stage, fuse, route, question
│   │   └── ui/                     session.ts (FilesSearch), layout.ts (composeResults, pure), kinds.ts, api.ts,
│   │                               families.ts, confirms.ts, skipped.ts, explain-file.ts, open.ts, undo.ts
│   ├── settings/                   settings sub-pages and their parts
│   ├── whats-new/                  What's new (6.17)
│   │   ├── notes.ts                every release's text, parsed when the window opens; dates and counts (pure)
│   │   ├── format.ts               a changelog sentence, `code` as code
│   │   ├── media-store.ts          the recordings and screenshots: download (GitHub, then jsDelivr), check the SHA-256, keep, remove
│   │   ├── queue.ts                downloads a few at a time, the page on screen's first
│   │   ├── download.ts             the one GET (requestUrl), for one of its files in Jet's repository
│   │   ├── parts.ts                a still's parts to point at: dots, the light and the label
│   │   └── dialog.ts               the What's new window
│   ├── retry.ts                    a download asked for again when the server was busy (HttpError, withRetries)
│   ├── sha256.ts                   SHA-256 as hex, for the model's, the OCR packs' and What's new's checks
│   └── open-link.ts                opens a web page in the browser (a clicked link)
├── test/                           unit, router-driven, mock-Obsidian UI and regression tests; test/files/ for Files
├── bench/                          engine benchmarks, fixture vaults, and compare/ (the in-Obsidian harness)
├── scripts/bench.mjs               bundles and runs the engine benchmarks
├── scripts/release-notes.mjs       reads CHANGELOG.md; a release's notes
├── scripts/whats-new-data.mjs      What's new's text for the build, from CHANGELOG.md
├── scripts/whats-new-mirror.mjs    after a release: every What's new file asked for on jsDelivr at the tag, checked
├── scripts/whats-new-media.mjs     What's new's media: measure it
├── demo-vault/                     a small invented vault to try Jet on
├── docs/                           this file, the guide, the reference, the benchmarks, diagrams/;
│                                   media/whats-new/: whats-new.json (each change's guide section and media) and the media
├── esbuild.config.mjs              the build, including the four lazy workers
└── .github/workflows/              ci.yml and release.yml
```

The rule that decides where code goes: **anything that can be pure is under `engine/`, `scopes/generate.ts`, `filters/`, `keys/`, `excerpt/`, `files/readers/`, `files/engine/`, `files/ui/layout.ts` or similar and imports nothing from Obsidian; anything that touches Obsidian is in a small file next to it** (`snapshot-obsidian.ts`, `gather.ts`, `host.ts`, `files/files.ts`). That is what lets the tests run without Obsidian. `src/files/` follows it inside: discovery takes a host of plain functions, readers take bytes, and the window's parts take what the worker answered.

## 5. The contracts between the parts

A handful of shapes carry the whole design. Each one is a boundary: on one side the code knows Obsidian, or holds the index, and on the other it does not. Notes and files cross by different shapes on purpose: a note crosses with its text, a file crosses as a path.

### 5.1 A note, on its way in

```ts
// src/engine/fields.ts
export type RawNote = {
  path: string; mtime: number;
  text: string;
  bodyStart: number;                              // where the body starts, after the frontmatter
  aliases: string[];
  headings: Array<{ level: number; text: string }>;
  tags: string[];                                 // without "#", nested ones whole
  links: string[];                                // names of notes this one links to
  inLinks: number;                                // how many notes link here
};
```

`RawNote` is what the main thread builds from Obsidian's cache (`gather`). It is plain data: a string and a few arrays, cheap to copy to the worker. The worker turns it into a `NoteInput` (`fieldsFromRaw`: the terms of each field) and hands that to the engine. Splitting the two is why tokenizing never runs on the main thread, and why a phone-sized machine can gather 15,000 notes without a frozen window.

### 5.2 A file, on its way in

```ts
// src/files/worker/protocol.ts: what the files feeder sends
type DocItem = { path: string; size: number; mtime: number; url?: string };   // url: the vault adapter's resource URL

// src/files/readers/types.ts: what a reader returns, in an extraction worker
type FileUnit = { n: number; label: string; text: string; extra?: string };   // n 0 is the file's own unit
type FileReadResult = {
  kind: string;                                   // the reader's id
  meta: { title?, author?, subject?, keywords?, created?, modified?, language?, count? };
  units: FileUnit[];
  flags: Array<"truncated" | "needs-ocr" | "garbled" | "encoding-detected" | "encrypted-open">;
  ocrPages?: number[];                            // units only OCR can read
};
```

A file never crosses the main thread with its bytes or its text. The files feeder sends a `DocItem`: the path, the stat and the address an extraction worker fetches the bytes from. The doc router writes it into its job table and, when the file's turn comes, hands a job (the URL, the size, the reader's id and the budgets of 6.16) to the pool. The reader's `FileReadResult` goes back to the doc router, which turns it into a `DocFileInput` (`docInputSteps` in `files/engine/input.ts`: unit 0 from the name, folders and title, a properties unit, then one list of terms per page, tokenized with the notes' analyzer) and keeps the page text in its own store. `extra` is text that belongs to a page but is not its body, such as speaker notes or comments. The doc worker asks the main thread for two things only: whether a file is stored online only, and, below 50 MB, the bytes of a file the extraction worker could not fetch.

### 5.3 A query, and its answer

```ts
// src/engine/query.ts and jet-engine.ts
type Query  = { words: string[]; excluded: string[]; groups?: string[][]; phrases: string[]; lastIsPrefix: boolean };
type Hit    = { path: string; score: number; matched: number; edits: number };
type QueryResult = { hits: Hit[]; terms: string[]; rare?: boolean };

// src/files/worker/protocol.ts: a file hit
type DocHitOut = {
  path: string; kind: string; score: number;
  matched: number; exact?: number; edits?: number;  // words found, words found as typed, typo edits
  pages: number;                                     // pages (or slides, windows) in the file
  units: Array<{ n: number; score: number; props?: true }>;   // its best units, best first, at most 3
  meaning?: { by: "words" | "meaning" | "both"; ... };
};
type DocQueryReply = { seq: number; hits: DocHitOut[]; terms: string[]; ms: number; stale?: boolean; meaning?: ... };
```

`lastIsPrefix` is true until the text ends in a space or a closing quote: while you are typing, the last word is a prefix. `matched` is how many of the query's words the note has. `edits` is the total typo distance. `terms` are the index terms that matched, for marking excerpts. `rare` says every word of the query is spelled exactly in only one or two notes; the caller uses it to decide what goes first (6.6).

Both engines read the same `Query` from `parseQuery`. A file hit adds where in the file: its best units (unit 0 when only the name, or with `props` only the properties, matched) and the file's page count, so a row can say "page 3 of 12" with no second request. `exact` says how many words the file holds as typed rather than as a form, a prefix or a near spelling; the window uses it when files and notes share one list (6.6).

The engines never check a quoted phrase. They score the words, and the caller keeps the notes whose text holds the phrase; for files, the doc router does it from the page text it keeps.

### 5.4 A name hit

```ts
// src/tier0/names.ts
type NameHit = {
  id: number; score: number;
  field: "name" | "alias" | "path";
  text: string;                       // the text that matched
  ranges: Array<[number, number]>;    // into `text` as written, for highlighting
  exact: boolean;                     // the typed text equals the name or an alias
};
```

Ranges are always into the text as the user wrote it, not into the folded form, because folding removes accents and separators. `exact` is what lets the merge keep a name that equals the typed text first (6.6).

### 5.5 The workers' messages

Every message to a worker is a request from the main thread, answered by a reply with the same id.

**The notes worker** speaks first in one case only: an event that names an error it caught and carried on from (a code, the error's class and where it was thrown, never its text), which the main thread keeps for the report (6.15). There are 25 requests; 6.3 lists them with their fields and the moment each is sent.

**The doc worker** has its own 22 requests, all named `docs:` (the table in 6.16), and none is shared with the notes worker. It speaks first in two ways. A `progress` event carries its `DocStats` at most every 400 ms while the index changes, so the window and the settings follow a build without asking; an `ended` event says it cannot go on as it is (a newer version took its database, or this window may now write the index), and the window ends it; the next use starts another. Words still on their way from a worker already ended are dropped, so they never end the one running now. An `ask` (`online` or `read`, with a path) asks the main thread whether a file is stored online only, or for a file's bytes, and the main thread always answers, even when its look fails. The extraction workers talk only to the doc worker: a `hello` with the readers they carry, then one `job` at a time, answered by beats and an outcome.

### 5.6 The window's host

`JetModal` knows nothing about the vault, the metadata cache or the workers. It talks to its surroundings through one type, `ModalHost`, and turns a feature off when the matching member is absent. `JetHost` is the real implementation; `InNoteHost` (search in this note) is a second one; tests use a small fake. That one boundary is why a view of about 3,450 lines can be tested with no Obsidian (6.7). Files reaches the window through the same host: `filesSearch`, `filesApi` and a `files` member (the layout switch, a page's text for the preview, whether Files is on). The Kind menu's counts, and those of `kind:`, `ext:` and `path:` as you type, come from `filters` (`kinds`, `exts`): the vault's files the index takes (`filesApi.listable`), kept by the same rule the list uses (`FilesSearch.keeper`).

### 5.7 What is stored where

| What | Where | Written by | Lost if |
|---|---|---|---|
| The notes index (`base`, `sidecar`, `meta`) | IndexedDB `jet-search/<vault id>` | the notes worker, after 2 quiet seconds and at the end of a build | the user clears site data, or no save reaches a vault for 90 days and another vault's save removes it |
| Note vectors | the same database, key `vectors` | the notes worker, with the index | the model changes |
| The files index: the job table (`files`), `segments`, `manifest`, the page text (`text`, deflated, in chunks of about 64,000 characters) and block vectors (`vectors`); each segment's postings in a file of the origin's private file system (folder `jet-docs/<vault id>`), else in `postings` | IndexedDB `jet-docs/<vault id>` | the writing doc worker, one transaction per commit | the user clears site data, Files' Clear, or a new `DOC_INDEX_VERSION` (the files are read again) |
| OCR results by picture | IndexedDB `jet-search-ocr-<vault id>`, store `ocr` | the OCR worker | the user clears site data; a new OCR version reads pictures again |
| The last version whose What's new was seen (`whatsNewSeen`) and the option (`settings.whatsNew`) | `data.json`, and this device's copy of the version in `localStorage` (`jet-search-whats-new-seen-<vault id>`) | `main.ts` (`markSeen`), when What's new opens or its row is hidden | never: the higher of the two counts, so a stale synced `data.json` cannot bring the row back |
| What's new's downloaded recordings and screenshots, by `<version>/<file>`, as bytes and type | IndexedDB `jet-search-whats-new-<vault id>`, store `files`; the version that kept them in `localStorage` (`jet-search-whats-new-kept-<vault id>`) | `MediaStore`, when a download lands | the first Jet window (or What's new) after the version changes deletes the database; the user clears site data |
| Settings, scopes, frecency, recent searches, the Files settings and Never index list | `data.json` in the plugin folder | `main.ts`, debounced 1 s (the model switch saves at once) | never (it syncs with the vault) |
| The packed meaning model | `meaning-potion-base-8M.bin` in the plugin folder | the install flow | the user removes it |
| The OCR packs | `ocr-packs/<pack>/` in the plugin folder, each with its `manifest.json` written last | the OCR install, after the confirm | the user removes them |
| Counters, the last 20 problems, the last 100 searches, the trace, the kept explanation | memory only | `diag`, `recorder`, `trace`, `keepExplained` | Obsidian quits or Jet is turned off (only the two trace settings are saved) |

`data.json` syncs between devices; the indexes, the model and the packs do not, so each device builds its own.

## 6. Components

The parts, in the order a keystroke meets them, then the features around them, then Files, which has a path of its own beside the notes' at each step. Each part says what it owns, what it deliberately does not, and why the boundary is there. Where a notes part has a Files counterpart, it says so and points to 6.16.

| Part | Files | One line |
|---|---|---|
| 6.1 The engine | `src/engine/` | Notes to terms, queries to a ranked list. Pure. The files engine uses its analyzer and expansion. |
| 6.2 The index file | `src/engine/segment.ts` | One `ArrayBuffer` per segment, read in place. |
| 6.3 The worker | `src/worker/` | The notes worker: the thread boundary, the messages, the sleep. |
| 6.4 Getting notes in | `src/index/`, `src/worker/store.ts` | Batches, events, catch-up, IndexedDB. |
| 6.5 The names tier | `src/tier0/` | Names, aliases and paths inside the keystroke. |
| 6.6 Merging the answers | `src/search.ts`, `src/files/ui/session.ts`, `src/files/ui/layout.ts` | One function puts the notes' two answers in one list; another places the files around them. |
| 6.7 The modal and the host | `src/modal/`, `src/host.ts` | The view, and the one type it talks through. |
| 6.8 Excerpts, preview, in-note | `src/excerpt/`, `src/preview/`, `src/innote.ts` | The words on your own text. |
| 6.9 Keys and the double tap | `src/keys/`, `src/shift.ts` | One source for every binding. |
| 6.10 Search by meaning | `src/meaning/` | An on-device model, opt in. |
| 6.11 Answers | `src/answers/` | The line that answers a question. |
| 6.12 Scopes | `src/scopes/` | Named sets of notes, generated from the vault. |
| 6.13 Query syntax and filters | `src/filters/`, `src/query/`, `src/engine/query.ts` | Typed pieces, chips, and the reader. |
| 6.14 Settings and saved data | `src/data.ts`, `src/settings*` | What is saved and how it is read back. |
| 6.15 Support: the report, Explain and the trace | `src/diag/`, `src/explain/`, `src/engine/explain.ts`, `src/meaning/explain.ts`, `src/modal/explain-pane.ts`, `src/files/ui/explain-file.ts` | What Jet can say about itself, and why a note or a file is found or not. |
| 6.16 Files | `src/files/` | The vault's other files: discovery, readers, the extraction pool, the doc worker, the files engine, OCR, meaning, the window's parts. |

### 6.1 The engine: how a note becomes terms, and how a query is scored

The engine is `JetEngine` in `src/engine/jet-engine.ts`. It is pure: it takes plain values and returns plain values, with no Obsidian and no DOM, and it reads the clock only as the `now` option (default `Date.now()`). The worker owns one instance; tests build their own.

Most of this section holds for files too. The files engine (`DocEngine`, 6.16) tokenizes with the same `tokenize` and expands a typed word with the same `expand` and typo walk (both now in `src/engine/expand.ts` and `typos.ts`), so a word reaches the same terms in a PDF as in a note. What differs is the unit it counts in (a page, not a note), its fields (a file's own unit 0 instead of a note's name, headings and tags) and its score (6.16).

Two older files stay in the folder: `src/engine/search-index.ts` and `src/engine/text.ts`. They are a simpler first engine (a JSON header and float postings) that the plugin does not import. `test/engine.test.ts` and one benchmark adapter keep it as a baseline to compare against. Do not tune them, and do not read their weights as Jet's (`text.ts` has its own `WEIGHTS`).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/arch-engine-dark.png">
  <img alt="The engine in two halves. Building: a raw note becomes fields, the analyzer makes terms, a segment is built and kept with the delta and the tombstones. Querying: stemmers and the typo walk feed expand, then score, then rank, reading postings from the segments." src="assets/arch-engine-light.png">
</picture>

#### Note to terms

The worker receives a `RawNote` (text plus what Obsidian's cache knew) and turns it into a `NoteInput` with `fieldsFromRaw` in `src/engine/fields.ts`. Tokenizing never runs on the main thread.

| Field | Source | Weight (`WEIGHTS`) | Notes |
|---|---|---:|---|
| `name` | file name without `.md` | 10 | Also stored whole, tokenized without compound parts, in the docs table for the name boosts. |
| `aliases` | frontmatter aliases | 9 | Through `parseFrontMatterAliases`. |
| `h1` | level 1 headings | 6 | A heading is cut at `MAX_HEADING_CHARS` (2,000). |
| `h2` | level 2 headings | 5 | |
| `h3` | level 3 to 6 headings | 4 | Levels 4, 5 and 6 share this field. |
| `tags` | frontmatter and inline tags | 4 | A nested tag (`project/alpha`) gives both words. |
| `folder` | the folders of the path | 3 | |
| `links` | names of notes this one links to | 1.5 | Embeds count; resolved to the target's name where Obsidian can. |
| body | the text after the frontmatter | 1 (BM25 at query time) | At most `MAX_BODY_CHARS` (2,000,000) characters. Markdown link targets, the `](url)` part, are replaced by `]`. |

Other frontmatter properties (`status: draft`) are not indexed as words. Headings are in the body too, so a heading word scores in its heading field and in the body.

##### The analyzer

`src/engine/analyzer.ts` has one function, `tokenize`, used for notes and queries alike. A word typed must match the word stored, so there is exactly one set of rules. The only difference is the `parts` option: notes ask for extra forms, queries do not.

| Step | What it does | Why |
|---|---|---|
| `normalize` | Lower case. For text that is not plain ASCII: NFKD, remove marks (Latin, Greek and Cyrillic accents, Hebrew points, Arabic short vowels, emoji variation selectors), NFC; fold Arabic letter variants and Persian yeh and kaf; `ß` to `ss`; `œ æ ø ł đ ı ð þ ħ` to plain letters; Greek final sigma. | `resume` finds `résumé`. Plain ASCII skips all of it (a fast path). |
| Joiners | Soft hyphen, zero-width joiners and the BOM are removed; the zero-width space stays a break. | An invisible character inside a word must not split it. Thai and Khmer use the zero-width space as a break. |
| Runs | A run is letters, marks and digits in any script (`RUN`). One-letter terms are dropped unless they are digits or CJK. | One letter matches half the vault and says nothing. |
| Glued runs | Pieces joined by one hyphen, dot, apostrophe or underscore (`e-mail`, `Node.js`, `COVID-19`) also give the joined form in notes. A query joins them when a piece would be dropped. | `email` finds `e-mail`, and `e-mail` finds both spellings. |
| Compound parts (`parts`) | `NebulaSDK` gives `nebulasdk`, `nebula`, `sdk`; letter and digit boundaries split too. | A name written in camel case is found by its words. Notes only, so a query stays small. |
| Arabic | Notes also get the word without its article or prefix (`المكتبة` gives `مكتبة`). The engine adds the bare form to a query word too (`arabicBare`, weight 0.95). | A word typed with or without the article finds both. |
| Chinese, Japanese, Korean | Overlapping two-character pairs (`pairs`); a lone character stands alone. | Pairs of the query always occur in a note that holds it. A word segmenter on both sides could cut them differently and miss. |
| Thai, Lao, Khmer, Burmese | `Intl.Segmenter` in word mode, only on those stretches. | No spaces, so no other way to find words. An English word run into Thai text stays a word. |

##### The nine stemmers

`src/engine/stem/` has one stemmer per language, each a pure function from a normalized word to a stem.

| Language | Code | Algorithm | File |
|---|---|---|---|
| English | `en` | Snowball English (Porter2) | `english.ts` |
| French, German, Spanish, Italian, Portuguese, Swedish | `fr de es it pt sv` | Snowball, written from the published description and adapted to unaccented input | one file each |
| Dutch | `nl` | Snowball `dutch_porter` | `dutch.ts` |
| Arabic | `ar` | A light stemmer: one prefix, then suffixes in order, never below two letters (three after `و`) | `arabic.ts` |

Three rules about them:

1. Words reach a stemmer already normalized, so the rules were adapted to accent-free input. Only the equality of two stems matters, never how a stem is spelled.
2. Nothing is stemmed when an index is built. A stem is found at query time as a root group (see below). Changing the languages in settings sends `configure` and needs no rebuild.
3. `stemmable(lang, word)` limits where a stemmer runs: Latin-letter words for the Latin languages, Arabic-script words for Arabic, never a word with a digit, a CJK pair or a word under 3 characters.

A root group is every term of a segment whose stem equals the typed word's stem, most frequent first (`rootGroup`). A stem is nearly always a prefix of its words, so only the terms starting with the stem's first letters are stemmed (two letters for a stem of three or fewer, since `try` becomes `trying`). A scan stops at 5,000 terms. The result is cached per segment in a `WeakMap`, so no table is built ahead and start-up and memory do not move. Arabic groups are also looked up under the article and the common prefixes (`AR_PREFIXES`).

Compounds work the other way round, and only when German, Dutch or Swedish is on (`COMPOUND_LANGS`). A typed word of 4 or more letters finds terms that start or end with it, when the rest is itself an index term of 3 or more letters, possibly after a linking letter (`LINKS`: none, `s`, `es`, `n`, `en`, `e`). `migration` finds `Datenbankmigration` with no dictionary. Terms that end with a word are found in a second list, the terms sorted by their reversed spelling (`reversedTerms`), built on first need or by `warm()` when the worker is idle after opening.

#### How a query is scored

The text arrives as a `Query` from `parseQuery` in `src/engine/query.ts`.

| Part of the typed text | Becomes |
|---|---|
| Plain words | `words`, tokenized, duplicates removed |
| `"a quoted phrase"` | its words go into `words` as ordinary words; the phrase text goes to `phrases` |
| `-word` | `excluded` when it is one term; `groups` (all of them must be present) when the analyzer cuts it into several, as `-covid-19` |
| `#tag`, `key:value` | the value is a word; `-key:value` excludes the value only |
| Trailing space or closing quote | `lastIsPrefix` is false. Otherwise the last word is still being typed. |

The engine never checks a phrase. Quoted words are scored as words and the caller keeps the notes whose text holds the phrase (`filterPhrases` in `src/rank.ts`: it checks at most `PHRASE_CHECK_LIMIT` = 500 hits and stops at `PHRASE_CONFIRM_LIMIT` = 50 confirmed, which is why the main thread asks for 500 hits when the text has a phrase).

```mermaid
flowchart TD
  accTitle: How JetEngine.query scores a note
  accDescr: Each query word is expanded into index terms, each term is scored, the best term per word is kept, words are summed, and boosts rank the pool.
  Q["Query: words, excluded, lastIsPrefix"] --> O["own expansions per word, per part:<br/>exact, prefix, CJK, word forms, compounds"]
  O --> G{"own matches in fewer than<br/>TYPOS_BELOW live notes?"}
  G -- yes --> T["add typos and fuzzy prefixes"]
  G -- no --> S
  T --> S["score each term:<br/>weight x idf x field score"]
  S --> B["keep the best term per word,<br/>sum over words, count words matched"]
  B --> X["drop excluded notes and notes not allowed"]
  X --> P{"some note has every word?"}
  P -- yes --> A["pool = notes with every word"]
  P -- no --> R["pool = all, score x (matched / n) squared"]
  A --> U["boosts: name, recency, inbound links"]
  R --> U
  U --> K["top k by matched, then score"]
```

The flow is the order of the code in `query`. Everything per note is a lookup in typed arrays plus a few multiplications.

##### What a word expands into

`expand(seg, word, isLast, config, typos)` returns the index terms a typed word may mean, each with a weight and an edit count. A term reached several ways keeps its highest weight (`put`).

| Kind | When | Weight | Edits | Limit |
|---|---|---:|---:|---|
| EXACT | the term is the typed word | `EXACT` = 1 | 0 | one |
| Arabic bare | the word minus its article is a term | `EXACT * 0.95` | 0 | one |
| PREFIX | the word is the last one and still being typed, 2 letters or more | `PREFIX` (0.7) x sqrt(typed length / term length) | 0 | `PREFIX_LIMIT` = 64, most frequent first |
| CJK character | a lone CJK character, stored only inside pairs: the pairs that start with it (prefix range) and end with it (reversed list). Typos are never tried for CJK or segmented scripts (`noTypos`). | `EXACT` | 0 | `PREFIX_LIMIT` each side |
| STEM | another term in the word's root group | `STEM` = 0.8 | 0 | `STEM_LIMIT` = 32 per language |
| COMPOUND | German, Dutch or Swedish on, 4 letters or more | `COMPOUND` = 0.6 | 0 | `COMPOUND_LIMIT` = 32 (64 counting the ending side) |
| TYPO1 | a whole term one edit away (a swap counts as one), typos allowed | `TYPO1` = 0.55 | 1 | `limit: 500` in the walk |
| TYPO2 | a whole term two edits away, word of 9 letters or more | `TYPO2` = 0.35 | 2 | same |
| FUZZY_PREFIX | the last word, 4 letters or more, a longer term that starts within one edit of it, and no whole term was found by TYPO1 or TYPO2 | `FUZZY_PREFIX` = 0.4 | 1 | `FUZZY_LIMIT` = 200 |

The weights order the kinds: the word as typed, then its forms, then compounds, then a corrected spelling. The typo walk (`typoMatches` in `src/engine/typos.ts`) is a Damerau edit distance (optimal string alignment) computed down the sorted term list. Neighbouring terms share the table rows of their common prefix, a row whose smallest value is over budget skips every term with that prefix, and the first letter must match. It costs no memory and no extra index. A word that then finds no live note at all, in any of these ways, is walked once more over the terms of every other first letter (`firstLetter: "other"`, from `expandFirstLetter`); see the first-letter fallback below. The budget comes from `typoBudget`:

| Word length (code points) | Edits allowed |
|---|---:|
| under 4 | 0 |
| 4 to 8 | 1 |
| 9 or more | 2 |

Two consequences to remember: a typo in the first letter is corrected only by the fallback below, and a word of three letters is only ever exact, prefix or a word form.

##### The first-letter fallback

A word of 4 letters or more that finds no live note as typed, as a prefix, as another form, as a compound part or as a typo is tried with its first letter wrong: replaced (`bitchen` → kitchen), missing (`itchen`), extra (`skitchen`) or swapped with the second (`iktchen`). It is the same walk over the terms of every other first letter, within the word's usual budget, the first letter's edit one of it. A word that finds something never runs it, so typing costs nothing more; it runs once per word and segment for each search. Not for the scripts typos skip (Chinese, Japanese, Thai, Lao, Khmer, Burmese), nor for Arabic and Hebrew, where a short root word with its first letter changed is another real word (`firstLetterTypos`).

A whole term found counts as `TYPO1` or `TYPO2`. For the word being typed, the corrected word's longer terms count as `FUZZY_PREFIX`, as typing the corrected word would find them; with no whole term near, the terms that start within one edit of it. Each term carries what it was found as (`fix`), and the query result lists the corrections the listed notes hold, each note counted once for the one it holds best, most notes first (`fixes`); each hit names the ones it holds (`Hit.fixes`). The list's first header says *Searched for* them (`src/corrected.ts`), made by the window from the rows it lists (`searchedOf` in `src/modal/searched.ts`), so a row left out later (a guess beside a word found as typed, a note beside a file that holds the word) takes its correction off the line, and with none left there is no line. The names are matched again with each correction in place of the word (a chip's choice too). Those names and the notes keep their typo: they are guesses (`near`), left out beside a row with every word as typed (a name that is also a near spelling of the corrected word, *Kitchin ideas* for `bitchen ideas`, comes after the notes that hold every word instead, 6.6), but the names stay under *Titles* otherwise, as the header names the correction. A correction inside an either-or choice is a guess beside another choice found as typed, as any typo is there, so its rows go and the line with them. A word inside an either-or choice or brackets is one of the query's words like any other, so only that word takes the fallback, and pins and lower ranks order its notes and names as they order any others (the names matched again keep their group first, `bestNames`). Explain says the word *bitchen → kitchen* and *a typo of its first letter*. The files index does not run it.

##### The typo gate: TYPOS_BELOW

Typos and fuzzy prefixes are added for a word only when the word's own matches (exact, prefix, word forms, compounds) are in fewer than `TYPOS_BELOW` = 3 live notes (`liveNotes`). A vault that has the word does not need it corrected. Without the gate, `world` in a small scope listed notes that only had `would`, `words` or `workday`.

`liveNotes` counts notes, not postings, and only live ones: a note replaced but not yet merged has a dead copy in the base and a live one in the delta, and three word forms in one note count once. It stops counting at 3.

##### The score of one note

For each part (a frozen segment or the delta), each query word `i`, and each expansion `x` (term `t`, weight `w`, edits `e`):

```
N      = live notes in the index (at least 1)
df     = df of t in this segment + df of the same spelling in the other parts
idf    = ln(1 + (N - df + 0.5) / (df + 0.5))
s      = metaScore[t, d] + body(t, d)           // either may be absent
body   = tf * (K1 + 1) / (tf + K1 * (1 - B_BODY + B_BODY * bodyLen[d] / avgBody))
if rare[i] and w >= 0.9:          s = max(s, RARE_FLOOR)
weight = (rare[i] and w < 0.9 and e == 0) ? w * RARE_OTHERS : w
c      = weight * idf * s
best[i][d] = max over the expansions of word i      // not the sum
total[d]   = sum over words of best[i][d]
matched[d] = how many words have a best
```

`K1` = 1.2, `B_BODY` = 0.75 (`src/engine/segment.ts`). Three points that decide most ranking questions:

1. **Field scores are baked in at build time.** `metaScore` is, per term and note, the sum over the short fields of `WEIGHTS[field] * sat(count, fieldLength, averageLength, B_META)`, with `B_META` = 0.5. A note named just `Cobalt`, in a vault where names average three words, scores about 10 x 1.22 = 12 for `cobalt` from the name alone. The body adds at most about `K1 + 1` = 2.2 however often the word repeats, so a body mention is worth little next to a name or a heading. That is the intended shape: a note named for the words beats a note that mentions them often.
2. **The best expansion per word, not the sum.** Forty words that start with `exp` must not add up. Per word, one term wins per note.
3. **idf is across parts.** `otherDf` adds the exact spelling's df from the other segments and the delta, so a term is not rare in the delta just because the delta is small. `N` counts live notes, but `df` counts every note a segment was built with, dead ones included, until the next merge.

A word can match in the name through any expansion. The postings carry an `inName` flag (`metaInName`), set when the term is in the note's name, and the query counts how many of its words hit the name. This replaced splitting every candidate's name on every keystroke, which took 43 percent of a keystroke at 15,000 notes.

##### Rare words: RARE_FLOOR and RARE_OTHERS

A word spelled exactly in one or two notes (`rare[i]`: the exact term's df is above 0 and below `TYPOS_BELOW`) is what the user most likely means by typing it, even if it sits once in a body. Two rules apply to it:

| Rule | Effect |
|---|---|
| `RARE_FLOOR` = 6 | The exact word (and the bare Arabic form, and a CJK pair: anything with weight 0.9 or more) scores at least 6 before idf, about what an H1 gives. A single body mention (at most 2.2) counts as a heading. |
| `RARE_OTHERS` = 0.25 | Prefixes, word forms and compounds (weight under 0.9, no edit) count a quarter. |

Typo expansions are not scaled by `RARE_OTHERS`: the code tests `x.e === 0`, so TYPO1, TYPO2 and FUZZY_PREFIX keep their own weights. The comment above the constants says one-letter-off matches count for a quarter too; the code does not do that, and the test with `waist` against `wait` and `waste` is held by the exact word's idf (the highest in the vault) and the floor, not by a quarter. If you change this, run the group of tests named "a word the vault has in only a few notes".

`QueryResult.rare` is true when every word of the query is rare. The caller (`composeHits` in `src/search.ts`) uses it to list name matches that are not exact after the notes that hold the word.

##### Every word first, then any word

After scoring, a note has `matched` words. If at least one note has all `n` words, only those are ranked (the pool). If none does, all notes with any word are ranked and the score is multiplied by `(matched / n)^2`, so two words of three keep four ninths of their score. `opts.any` skips the first step, which the answers pool uses because a question's words are rarely all in the note that answers it. `matched` is a counter, not a bit per word, so a pasted paragraph of 33 words or more keeps its all-words rule.

##### Boosts, in order

| Boost | Condition | Factor |
|---|---|---:|
| Title equals | the note's name equals the typed words joined by spaces | x2 |
| Title starts with | else, the name starts with the typed words (any prefix while typing; followed by a space when not) | x1.5 |
| All words in the name | else, every query word hit the name through some expansion | x1.4 |
| Recency | `1 + 0.2 * exp(-days / 45)`, days since the note's mtime | up to x1.2, about x1.07 after 45 days |
| Inbound links | `1 + 0.08 * log2(1 + inLinks)` | 3 links x1.16, 15 links x1.32 |

The three title boosts are an if-else chain: only one applies. `inLinks` is stored per note at index time (from Obsidian's resolved links), so it is as old as the note's last re-index.

The final order is by `matched`, then `score` (`byScore`). `editsFirst: true` ranks fewer typo edits before score (`byKey`); no code in `src/` uses it, only the benchmark engine variant and tests. The top `limit` (default 50) are kept in a small binary heap (`TopK`) so a query over 100,000 candidates does not sort them.

##### What `query` returns

| Field | Meaning |
|---|---|
| `hits[]` | `path`, `score`, `matched` (words), `edits` (typo edits summed over the words, from each word's winning term) |
| `terms` | the index terms that matched at least one note, for highlighting excerpts. They are collected before exclusions and `allow`, so a term can appear for a note that was then dropped. |
| `rare` | see above |

Beside `query` the engine answers four small questions for other parts of the plugin: `suggest` (for a query with no result, each unknown word replaced by the closest term within two edits, most used first, and how many notes that finds), `docFreq` (in how many live notes each word and its forms occur, for the answers re-rank), `mentions` (notes with every word exactly, in any field or the body) and `mtimes` (every live note's path and mtime, for the catch-up).

Exclusions match the exact term only, in any field or the body, in every part (`-draft` does not drop `drafts`). A group drops a note only when it has all of its terms. `opts.allow` (a scope or a path list) is applied to candidates after scoring and before the all-words decision, so "every word" means every word within the allowed set.

##### Why each rule exists

| Rule | Failure it prevents | History |
|---|---|---|
| Typos gated by `TYPOS_BELOW` | `world` inside a small scope listed `would`, `words` and `workday`, which were most of what matched. | Added as a fix after the first executor; `wrold` still finds `world` because the vault has no `wrold`. |
| The gate counts live notes | Saving a note again left a dead copy in the base and a live one in the delta, which turned typos off for the next query. | Fixed with a rewrite of the count (`liveNotes`). |
| Rank by words matched, then score, not edits first | A note that contains a typo literally beat the note the user meant, one edit away, however strong its name match. | `editsFirst` stayed as an option; typos now weigh in through 0.55 and 0.35. |
| `RARE_FLOOR` and `RARE_OTHERS` | `trips`, held once in a body, was buried under every note named `Trip`; `waist` was outranked by `wait` and `waste`. | Fixed after version 0.6.0 (see the changelog's unreleased section). |
| FUZZY_PREFIX only when no whole term was corrected | While typing, `comand` matched `commands` in headings ahead of the word `command`. | Fixed so a longer word that merely starts like the corrected spelling is used only when no whole word is within a typo. |
| PREFIX weight shrinks with the length ratio, below `EXACT` | A short typed word brought every long word that starts with it ahead of the word itself. | Part of the original executor; `sqrt(len / termLen)`. |
| Best expansion per word, not the sum | Forty expansions of one word added up and swamped the other words. | Original design. |
| `inName` flag in postings | The all-words-in-name boost cost 43 percent of a keystroke at 15,000 notes. | Perf fix. |
| `matched` as a counter | A pasted paragraph of 33 words lost the all-words rule (a 32-bit mask overflowed). | Fixed with the same change as the exact-name boost for camel-case names. |
| Names for the boosts are tokenized without compound parts | `JavaScript` ranked below `JavaScript tips` for `javascript`. | Fixed in the docs table (`name` is stored from `tokenize(nameOf(path))`). |

##### Changing the ranking safely

1. Write the failing test first in `test/jet-engine.test.ts`: a small vault of invented notes and one query. Copy the shape of the nearby tests (`filler(40)` plus the notes that compete).
2. Change one constant or one rule. Every number is in the appendix with its file.
3. Run `npx vitest run test/jet-engine.test.ts test/qa-search.test.ts`. The groups that guard the ranking are "Jet engine ranking", "a word the vault has in only a few notes", "a word typed with a typo, still being typed" and "the typo gate".
4. Run the quality set (`bench/compare` with `--modes quality-auto`; see `docs/benchmarks.md`). The first seed was used to tune and the second to judge; do not tune on the one you judge with.
5. A weight change in `WEIGHTS`, or any change to how a field is scored, is baked into saved indexes: bump `INDEX_VERSION` (see 6.2), or old indexes keep scoring the old way until they happen to be rebuilt.

### 6.2 The index file

A saved index is one `ArrayBuffer` per segment (layout "v4", magic `JET4`, layout version `VERSION` = 1 in `src/engine/segment.ts`). The design goal is load time: the buffer is read into IndexedDB and back as is, and queries read typed-array views onto it. Benchmarks in `docs/benchmarks.md`: 2.3 ms to load 10,000 notes, 9.9 ms for 50,000.

#### Sections

The header is 32 `Uint32` words (128 bytes). Words 0 to 8 are the magic, the layout version, the counts of notes (D), terms (T) and meta postings (M), and the byte lengths of the body postings, the term strings, the paths and the names. Words 9 to 25 are the offsets of the 17 sections, each aligned to 8 bytes (a `Float64Array` needs it). Words 26 to 31 are unused.

| # | Section | Type | Holds | Why it is shaped this way |
|--:|---|---|---|---|
| 0 | term offsets | `Uint32[T+1]` | where each term starts in the term string, in UTF-16 code units | one string per segment instead of T small ones; a term is a `slice` |
| 1 | term bytes | `Uint8` | all terms joined, UTF-8 | compact on disk; decoded once on first use |
| 2 | `df` | `Uint32[T]` | notes holding the term, in the body or any field | idf without touching postings |
| 3 | body offsets | `Uint32[T+1]` | byte range of each term's body postings | a term's postings are one contiguous slice |
| 4 | body postings | `Uint8` | per term, pairs of varints: (doc id gap minus 1, count) | every term of every note has a body posting, so they must be about one byte each |
| 5 | meta offsets | `Uint32[T+1]` | range of each term's meta postings | |
| 6 | meta docs | `Uint32[M]` | note ids of the meta postings | sparse: only terms in a short field |
| 7 | meta scores | `Float32[M]` | the precomputed field score (the sum over short fields of weight x BM25 saturation) | the per-field math is done at build, not per query |
| 8 | mtime | `Float64[D]` | modified time in ms | recency boost; the catch-up compares it |
| 9 | body length | `Uint32[D]` | body terms per note | BM25 length normalization |
| 10 | inbound links | `Uint32[D]` | how many notes link here | link boost |
| 11, 12 | path offsets, bytes | `Uint32[D+1]`, `Uint8` | the paths | decoded on first use |
| 13, 14 | name offsets, bytes | `Uint32[D+1]`, `Uint8` | the names as terms joined by spaces | exact-name and starts-with boosts |
| 15 | averages | `Float32[9]` | average length of each field (`FIELDS.length` of them), then of the body | a delta or a later batch scores against its base's averages |
| 16 | meta in-name | `Uint8[M]` | 1 when the meta posting's term is in the note's name | the all-words-in-name boost in one comparison |

Body postings are varints because they are dense and mostly small (a gap of 0 and a count of 1 are one byte each). Meta postings are plain typed arrays because they are few, and a `Float32Array` view reads a score without decoding. Terms are sorted by UTF-16 code unit (`Array.sort` default), which is the order `lowerBound` and `prefixRange` compare in; the two must agree, or every lookup is wrong.

#### Why nothing is parsed on load

`new Segment(buffer)` checks the magic and version, then creates the views. No posting is decoded until a query reads it (inline in `query`, which decodes the varints in place). Three things are decoded lazily on first use: the term list (`terms`), the paths and the names, each by one `TextDecoder` pass and a slice per string. So the first query after a load pays to build the term array; the load itself does not. A buffer with the wrong magic or version throws `not a Jet index (or another version)`, which the router treats as an unreadable index.

#### Base, delta, tombstones

The engine holds: frozen segments (typed-array views, never edited), per frozen segment a tombstone `Uint8Array` and a `renamed` map (note id to new path), a `pending` map of path to `NoteInput` (terms already made) for the notes changed since, and a delta segment built from all pending notes and rebuilt on each change.

- `upsertMany` marks the old copy dead (`kill`, which also clears it from the `ids` map), puts the new one in `pending` and rebuilds the delta once for the whole call. The delta is scored with the first segment's averages and the frozen segments' inbound counts, so its notes compare fairly.
- Once `pending` reaches `FREEZE` = 256, the pending notes are frozen into a segment of their own and `pending` is emptied. Each change then costs its own notes only. This replaced rebuilding a delta of every pending note per note, which took the worker minutes when a fresh 15,000-note vault's metadata arrived as upserts.
- A first build adds one segment per batch (`addBatch`), newest notes first, each searchable at once. Later batches use the first batch's averages. With more than `MAX_SEGMENTS` = 24 segments, `upsertMany` merges at once.
- `delete` tombstones the note. `rename` moves the path in the `ids` map and the segment's `renamed` map, or in `pending`; it does not change the note's name terms, so the caller also sends the renamed note as an upsert.
- A query visits every frozen segment and the delta, skips tombstoned notes, and combines the parts by one `idf` (see 6.1).

#### Merge policy

| Trigger | Where | What happens |
|---|---|---|
| `pending` reaches `FREEZE` (256) | `upsertMany` | freeze into a segment |
| more than `MAX_SEGMENTS` (24) segments | `upsertMany` | `merge()` now |
| `IDLE_MS` = 2 s of quiet after a change | `Router.changed` | `merge()` if `wantsMerge`, then save |
| last batch of a first build | `Router` `batch` | `merge()`, `warm()`, save |
| 20 s (`BUILD_SAVE_MS`) since the last save during a first build | `Router` `batch` | `merge()` and save, so an interrupted build resumes |
| `save()` with other than one segment | `JetEngine.save` | `merge()` first |

`wantsMerge` is true when there is more than one frozen segment, or when `pending` holds more than the larger of 20 notes and 5 percent of the index. Tombstones alone do not trigger a merge, so a vault with many deletes and few new notes keeps its dead entries until something else does.

`mergeSegments` takes each part's live notes in order, decodes their postings and writes them again under new ids with the same writer a build uses. It keeps each note's field scores as they were computed (it does not rescore), recomputes `df` as the union of body and meta notes, applies renames, and sets the averages to the parts' averages weighted by their live notes. Merging a first build therefore keeps the first batch's averages: they are not recomputed over the whole vault. This is by reading `addBatch` and `mergeSegments`; no test asserts it.

#### Version bump and rebuild

Two numbers guard a saved index.

| Number | Where | Checked by | Bump when |
|---|---|---|---|
| `INDEX_VERSION` (2) | `src/worker/router.ts`, saved in the IndexedDB `meta` record | `Router` `open` | the analyzer, the fields, the weights or the layout change |
| `VERSION` (1) and `MAGIC` | `src/engine/segment.ts`, in the buffer header | `new Segment` | the byte layout changes |

At `open`, a saved index whose version differs is ignored (`loaded: false`), and the feeder runs a first build. An index that cannot be read (wrong magic, a sidecar that is not JSON, a throw while loading) is also not fatal: the router logs a warning, resets the engine to empty (`build([])`, so nothing half-loaded stays) and reports `loaded: false`. A query that throws on a damaged posting makes the router drop the index from the device and answer `broken: true`; the feeder's `recover()` builds again. There is no migration: an old index is rebuilt from the vault. Version 2 was set when hyphen joins, more folded letters and invisible joiners changed the terms.

#### Save and load

| Step | What happens |
|---|---|
| `engine.save()` | merges unless there is exactly one segment, then returns `base` (that segment's buffer) and `sidecar` |
| sidecar | UTF-8 JSON: `dead` (ids of tombstoned notes in the base), `renamed` (pairs of id and new path), `pending` (the full `NoteInput` of each note not yet in a segment, terms already made) |
| `Router.save` | if the base buffer is the same object as the last one saved (`savedBase`), only the sidecar and meta are written |
| `store.save` | one IndexedDB transaction writes `base` (if changed), `sidecar` and `meta` (`savedAt`, `version`), so a crash leaves the old index or the new one, never a mix |
| `engine.load(base, sidecar)` | a segment over the base buffer; tombstones, renames and pending notes restored; the delta rebuilt. A dead note is removed from the `ids` map so the catch-up sees it as missing and indexes it again if it still exists. |

The sidecar is small unless many notes are pending. It carries the engine's changes since the last merge, so a quiet edit rewrites kilobytes, not the whole index.

### 6.3 The worker and its protocol

This is the notes worker. The doc worker (6.16) is built the same way, a Worker's own side (`doc-worker.ts`) around a router that tests drive directly (`DocRouter`), with a protocol of its own (`files/worker/protocol.ts`) and its own client (`DocClient`); the two share no message and no state.

#### Two files, one reason

| File | Owns | Does not touch |
|---|---|---|
| `src/worker/jet-worker.ts` | the `self` of the Worker, the request queue, the latest-wins skip, posting replies, and `tell` (the events that say what the worker caught) | the engine, storage, timers except the router's |
| `src/worker/router.ts` | the engine, the store, the idle merge and save, the scope sets, the meaning vectors; `handle(req)` returns the reply | the Worker, `self`, `postMessage` |
| `src/worker/jet-client.ts` | the main thread's end: starting, ids, sequence numbers, pending calls, stopping | the engine |

`Router` takes a store factory and a pair of timer functions, so `test/router.test.ts` runs the whole worker logic with `memoryStore()` and hand-fired timers, with no Worker, no IndexedDB and no waiting. Without the split, nothing but the worker's queue could be tested without a browser. The queue stays in `jet-worker.ts` because it is the one piece that needs to see all pending messages.

The worker code is bundled on its own by the `lazy-worker` plugin in `esbuild.config.mjs` (an IIFE with no externals, since a worker has no Obsidian), deflated and carried in `main.js` inside a comment (11.2). `JetClient.start` reads it back, makes a Blob URL from it and starts the Worker, so the plugin stays one file. In tests `test/lazy-worker-stub.ts` stands in for that import.

#### Request and response

Every call is `{ id, req }` from the client; the worker answers `{ id, result }` or `{ id, error, name, where }` (the error's stack, its class and the place it was thrown). Every reply answers a request. The one message the worker sends unasked is `{ event: { code, level, error, where } }`, posted by `tell` when the router or the store catches an error and carries on (6.15); the client hands it to `diag.workerEvent` and it answers nothing. The client keeps a `pending` map from `id` to its promise; an answer for an unknown id is ignored; `error` rejects the promise, with the class and place kept on the `Error`. `meaning:load` transfers its `ArrayBuffer`; every other request is structured-cloned, which is why the feeder sends batches of 100 notes and not the vault at once.

`Reply<R>` in `protocol.ts` maps each request to its reply type. Requests without an entry there fall to the last branch, `{ notes: number }`, the size of the index.

#### Sequence numbers and stale queries

Three independent counters live in `JetClient`: `seq` for queries, `nearSeq` for questions to the meaning model and `answerSeq` for answer re-ranks. They are separate because one search can ask for words and meaning together, and a shared count made the question cancel the words.

Two layers drop a stale answer:

1. **The worker (`pump`)** takes requests one at a time from `queue`. Before running a query with `seq` other than 0, it looks for another such query behind it; if there is one, it answers `{ seq, hits: [], terms: [], ms: 0, stale: true }` without running it. `nearest` and `answers:rank` follow the same rule among their own kind. `seq: 0` is a side count (`JetClient.count`, for how many notes lie outside a scope): it is never stale and never makes another query stale.
2. **The client** returns `null` from `query()` when the answer says `stale` or its `seq` is not the latest asked (`r.seq !== this.seq`). The caller treats `null` as "paint nothing".

Layer 2 is the guarantee; layer 1 saves work. By the event loop, layer 1 only acts when a request waits on real I/O or a timer (a save to IndexedDB, an answers pause); for handlers that run to completion at once, each message arrives as its own task and is handled before the next is delivered, so nothing is queued behind it. That reading is not covered by a test: no test imports `jet-worker.ts`. The client rule is tested in `test/qa-search.test.ts` ("a newer question still drops the older one").

#### Idle shutdown and reload

The sleep is on the main thread, in `src/main.ts` (`SLEEP_AFTER_MS` = 10 minutes). `wake()` resets a timer each time a search opens, the first build starts, Rebuild runs or a scope's mentions are counted. When the timer fires:

1. If the worker is not running, nothing.
2. If the feeder is busy (a first build or catch-up), wake again: a build longer than ten minutes is not stopped halfway.
3. Else send `save`, then, if no `wake()` arrived while it ran and the plugin is not unloaded, `client.stop()` (terminate the Worker, revoke the Blob URL, reject pending calls) and `feeder.reset()` (bump the generation, so the next `ensure()` opens afresh).

The next search calls `feeder.ensure()`, which sends `open`, loads the saved index from IndexedDB, catches up by modified time, and the worker is back. A worker error does the same through `client.onCrash`, minus the save. Unloading the plugin stops the worker without a save; changes inside the last 2 seconds are found by the catch-up at the next start.

#### Memory notes

| What | Size or rule |
|---|---|
| Engine, loaded | `docs/benchmarks.md`: 10 MB for 1,000 notes, 23 MB for 10,000, about 89 MB for 50,000 in a fresh Node process (an upper bound, buffer included) |
| Typed views | no copy of the buffer; the same `ArrayBuffer` is the engine's base and `savedBase`, so a save does not duplicate it |
| Per-query scratch | `Scratch` allocates 12 typed arrays per segment, about 40 bytes per note, and reuses them; "stamps" mark which entries belong to this query, so nothing is cleared between queries |
| Decoded strings | the term list, paths and names are arrays of strings, built on first use |
| Root groups | cached per segment in a `WeakMap`, dropped with the segment on merge, cleared past 2,000 entries |
| Reversed terms | built only when a compounding language is on |
| Scope sets | `Set` of paths per scope, kept by path because note ids change at each merge |

The worker's heap could not be read from outside in the in-Obsidian measurements, so there is no whole-worker figure.

#### Messages

All messages are requests from the main thread; the reply goes back with the same `id`.

| `op` | Fields | Reply | Sent when |
|---|---|---|---|
| `open` | `vaultId`, `stemming` | `OpenReply` (`loaded`, `notes`, and for the report `how`, `found`, `version`, `store`, `ms`) | `Feeder.open`, on every `ensure()` after a start, a sleep, a crash or a reset |
| `configure` | `stemming` | `{ notes }` | the word-form languages change in settings and the worker is running |
| `batch` | `notes: RawNote[]`, `last` | `{ notes }` | `Feeder.building_`, 100 notes at a time, newest first; `last` merges and saves |
| `upsert` | `notes` | `{ notes }` | `Feeder.flush` (coalesced changes), the catch-up, and the open note after typing pauses |
| `delete` | `paths` | `{ notes }` | `Feeder.flush`, the catch-up for notes gone, and before a rename onto a path with a delete waiting |
| `rename` | `from`, `to` | `{ notes }` | `Feeder.rename` for a markdown note moved while the index is live |
| `ranks` | `lists` (`pinned`, `notes`, `folders`) | `{ notes }` | `PinKeeper`, when the lists change and after the worker (re)opens, when there are any |
| `query` | `seq`, `text`, `limit`, `now`, `allow?`, `scope?`, `normal?` | `QueryReply` (`seq`, `hits`, `terms`, `rare?`, `ms`, `stale?`, `broken?`) | `JetClient.query` per keystroke; `count()` with `seq` 0 |
| `mtimes` | none | `[path, mtime][]` | the catch-up after loading a saved index |
| `suggest` | `text` | `{ text, notes }` | a query returned nothing (the "did you mean" recovery) |
| `save` | none | `{ notes }` | before the worker sleeps |
| `stats` | none | `Stats` (`notes`, `segments`, `pending`, `savedAt`, `bytes`) | the index card in settings and the modal's status |
| `scope:set` | `id`, `paths` | `{ notes }` | `ScopeKeeper` after the worker (re)opens |
| `scope:delta` | `id`, `add`, `remove` | `{ notes }` | a note enters or leaves a scope |
| `scope:clear` | `ids?` | `{ notes }` | scopes are resent from the start |
| `mentions` | `text`, `scope?` | `{ notes, inside }` | measuring how ambiguous a scope's name is |
| `clear` | `vaultId?` | `{ notes: 0 }` | Rebuild and Clear index; `vaultId` lets a worker that never opened still delete the saved index |
| `meaning:load` | `buf`, `model` | `{ notes, missing, vectors }` | the first question of a session, with meaning on |
| `meaning:off` | `forget?` | `{ notes }` | meaning turned off, or its saved vectors forgotten |
| `meaning:embed` | `notes` | `{ notes }` | vectors for notes the index has but lacks them |
| `meaning:missing` | none | `string[]` | which notes lack a current vector |
| `nearest` | `seq`, `text`, `k`, `allow?`, `scope?`, `normal?` | `NearReply` | a question, for search by meaning |
| `answers:pool` | `text`, `k`, `allow?`, `scope?` | `{ words, meaning }` | the first step of an answer |
| `answers:rank` | `seq`, `text`, `notes`, `meaning` | `AnswersReply` | the re-rank by best line; may return `stale` when a newer search waits |
| `explain` | `mode`, `text`, `path`, `limit`, `now`, `allow?`, `scope?`, `normal?` | `ExplainReply` (`WordsExplanation` or `MeaningExplanation`) | `Explainer.run`, when the explanation pane is open and its 120 ms rest has passed; never by a search |

The seven rows from `meaning:load` to `answers:rank` belong to search by meaning and answers; they are listed because they share the queue and the stale rule. `explain` has no stale rule and no counter of its own: the pane drops an answer that arrives after a newer question (6.15). `scope` filters by the sets the worker holds; a scope id the worker does not know allows nothing (never everything).

### 6.4 Getting notes in

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/arch-indexing-dark.png">
  <img alt="Getting notes and files in. Obsidian events reach the feeder, which reads notes through gather and sends them through the client to the router in the notes worker; the router makes fields, the engine updates and saves to IndexedDB, and at start the engine reports modified times back to the feeder for the catch-up. The same events reach the files feeder, which sends paths and their stat to the doc router; the doc router hands files to the extraction pool, which returns their units, and commits batches to the files engine, saved to the jet-docs database in one transaction." src="assets/arch-indexing-light.png">
</picture>

Notes and files come in by two lanes that hear the same vault events and share nothing else. This section is the notes lane: a note is small and cached by Obsidian, so it is read on the main thread, in 8 ms slices, and tokenized in the worker. The files lane (6.16, Discovery) reads nothing on the main thread: the files feeder sends a path and its stat once they hold still for 1.5 s, and an extraction worker fetches the bytes. The table below says which part does what for each:

| | Notes | Files |
|---|---|---|
| Hears | vault `create`, `modify`, `rename`, `delete`, the metadata cache's `changed`, `editor-change` | vault `create`, `modify`, `rename`, `delete` |
| Waits | 100 ms after the first change (`COALESCE_MS`) | 1.5 s of stillness per path (`SETTLE_MS`) |
| Reads on the main thread | the note's text (`cachedRead`) and Obsidian's cache | nothing: the path, size, mtime and resource URL |
| Catch-up | modified times from the saved index, after a load | the vault's file list in batches of 2,000, once per doc worker |
| First build | 3 s after the layout is ready, the first time Jet is enabled, once Obsidian has read the vault's metadata | when Files is turned on, after its confirm |

#### gather.ts: what it reads, what it does not parse

`gather(app, file, text, inLinks)` builds a `RawNote` from what Obsidian already knows.

| Field | From |
|---|---|
| `text` | the file's text, given by the caller (`cachedRead`, or the editor's text for the open note) |
| `bodyStart` | the end of `frontmatterPosition` in the metadata cache, or 0 |
| `aliases` | `parseFrontMatterAliases` of the cached frontmatter |
| `headings` | the cache's headings, level and text |
| `tags` | `getAllTags` (frontmatter and inline), without the `#` |
| `links` | the cache's links and embeds, each resolved with `getFirstLinkpathDest` to its target's base name, else the last part of the typed link |
| `inLinks` | given: from `inboundCounts`, the inverted `resolvedLinks` |

It parses no Markdown. Headings, tags, aliases and links are Obsidian's; the body is the raw text after the frontmatter, and the worker tokenizes it. That keeps the main-thread cost to reading text and a few cache lookups, and it keeps Jet in step with Obsidian's own idea of a heading or a link. `excluder` builds the "left out" test from Jet's excluded folders (a path prefix) and Obsidian's `userIgnoreFilters` (a `/regex/flags` entry is a regular expression, anything else a prefix; an invalid pattern is ignored, as Obsidian does). A folder rule is read as Obsidian writes paths (`folderRule`): a `\` typed on Windows is a `/`, with none at either end, so `Inbox\Drafts\` leaves out `Inbox/Drafts/`, and a rule that names no folder leaves out nothing. The settings keep rules written that way.

The same rules hold everywhere a list of notes is made on the main thread, not only in the index: `SearchedNotes` (`src/index/searched.ts`) is the vault's notes less those left out, one instance the plugin gives to every part that lists notes, a required argument of each: `Search` (the names, and the headings while the first build runs), `ScopeKeeper` (a scope's members, so its counts, its rules' counts, a scope with nothing typed and the suggested scope hold none, and a scope whose notes are all left out is said to hold no note), `FilterSets` (a filter's notes) and `JetHost` (the menus' counts and a filter's preview). The lists of a scope or filters alone are made from those sets, so they need no check of their own. It reads the rules at each ask, a few strings, and makes its test again only when they change (`test()` gives it once for many paths); `rules` names them, so the names, the headings, the scopes' members and the filter sets made under other rules are made again when next asked, with no rebuild of the index. A note made in, or moved into, a folder left out leaves the names and every scope at once (`Search.nameChanged`, `ScopeKeeper.changed`). Explain still finds such a note by name and says it is left out. The pinned notes and the recently opened ones in the empty box are your own picks and history, not a search, and still show such a note.

#### feeder.ts: keeping the index in step

The `Feeder` is the main thread's side of indexing. Reading text and gathering run in slices (`src/index/slice.ts`): at most 8 ms, then yield with `scheduler.yield` or a posted message, never a timer, because a hidden window slows timers to a second. A phone is several times slower than a desktop and the gather runs on its main thread.

| Event | What the feeder does |
|---|---|
| First `ensure()` | `open` the worker. If a saved index loaded, `catchUp`; else `build`. Then `live = true` and `onReady`. |
| `build` | wait until Obsidian's metadata cache is clean (`metadataRead`, below), then list markdown files minus the excluded, **newest first** by mtime, compute `inboundCounts` once, then for each `BATCH` = 100: drop the batch's waiting upserts from `dirty` (`current`), read the texts in parallel (`Promise.allSettled`, so a note deleted meanwhile is left out), gather in slices, send `batch`. The last batch carries `last: true`. Progress is reported after each. |
| `catchUp` | ask `mtimes`; delete what is in the index and no longer in the vault; upsert every file whose mtime differs (not "is newer": a restored older file counts), dropping each batch's waiting upserts from `dirty` as the build does. |
| Start delay | only the first time Jet is enabled (`data.indexedAt` is null): `FIRST_BUILD_DELAY_MS` = 3 s after the layout is ready, in `main.ts`, and cancelled if the plugin is turned off first. Every other start builds nothing; the index opens on the first search. |
| `touch(file, kind)` | records `upsert` or `delete` for a path in the `dirty` map (the last kind wins) and, if no flush is scheduled, schedules one in `COALESCE_MS` = 100. The window opens at the first change; it is not reset by later ones. |
| `flush` | before the index is live, or during a build: reschedule at 500 ms if busy, else drop (the catch-up will find the change). What waits is only what was reported after its note was read. Otherwise: paths now excluded become deletes; send `delete` first, then `upsert` in batches of 100. After a read, a note that has since been marked `delete`, or whose file is gone, is not sent. Then `onChanged` re-runs an open search. |
| `typing()` | each editor change resets a `TYPING_PAUSE_MS` = 300 timer and does nothing else. When it fires, `sendOpenNote` gathers the open note from the **editor's** text (unsaved edits included), sets its mtime to now, and sends `upsert` directly. |
| `rename(file, from)` | see 7.4. |
| `reset()` | bumps the generation `gen`; a build or catch-up of an older run throws `Cancelled` at its next step. Called on sleep, crash, Rebuild and Clear. |
| `recover()` | after a `broken` reply: reset, then `ensure()` builds again. |

Why newest first: recent work is searchable after the first batch, and an interrupted build leaves the notes people use most. Why batches of 100: a search typed during a build is answered between batches, and a segment per batch is searchable at once. Why events are not sent directly: both the `modify` event and the metadata cache's `changed` event call `touch`, and a map keyed by path turns them into one upsert.

Why the build waits for the metadata cache, and drops what its reads hold. On a vault Obsidian opens for the first time, or after it rebuilt its cache, Obsidian parses every note and fires `changed` for each. A build that ran meanwhile read many notes before Obsidian had parsed them (6,485 of 15,000 in one launch on a fresh profile), so they went in without headings, tags, aliases, links or the notes linking to them, and the 15,000 `changed` reports then sent every note a second time once the build ended: about 9 s of work for the worker, with searches waiting behind it. `metadataRead` waits on Obsidian's `metadataCache.onCleanCache` (the hook behind its own "Indexing complete" notice; not in the public API, so without it there is no wait) for at most `METADATA_WAIT_MS` = 60 s, and the build then reads each note once, whole. A report that arrives before a note's batch is read is held by that read, so `current` drops it: the test of "unchanged since the report" is the order of the two, which costs nothing and keeps no record per note. A report that arrives after the read (an edit, a rename, a delete, or the metadata of a note Obsidian parsed only later, past the 60 s) waits in `dirty` and is sent after the build as before. A `changed` report after the build, for a note whose text and metadata did not change, is still sent: Jet keeps no fingerprint of what it indexed.

#### store.ts: where the index is kept

`idbStore(vaultId)` keeps one IndexedDB database per vault, named `jet-search/<vaultId>`, with one object store `index` and keys `base`, `sidecar`, `meta` (`savedAt`, `version`) and `vectors`. The vault id is Obsidian's app id, or the vault name when there is none (`vaultId` in `src/internals.ts`). The index is outside the vault, so no sync service and no backup of the notes ever sees it.

| Behaviour | Detail |
|---|---|
| Atomic save | `base`, `sidecar` and `meta` are written in one transaction. `base` is skipped when the router says it did not change. |
| Load | one read-only transaction for the three keys; `null` if `base` or `meta` is missing. |
| Version check | not in the store: the router compares `meta.version` with `INDEX_VERSION` and the segment checks its magic. |
| Registry | a small database `jet-search` with a store `vaults`: vault id to its last save time. `touch` runs after every successful save, in its own transaction, and a failure only warns. |
| 90-day drop | `touch` deletes the databases of every other vault whose stamp is older than `STALE_MS` = 90 days. The stamp is written by saves, not by loads, and deletion happens when some vault saves. |
| No IndexedDB | `jet-worker.ts` uses `memoryStore()`: search works, nothing is kept. |
| Clear | `clear()` empties the `index` store of the vault, even if the worker has never opened (the `clear` request carries the vault id). |

### 6.5 The names tier

Tier 0 answers on the main thread, inside the keystroke, before the worker has been asked anything. It is two classes and one folding module:

| File | Role |
|---|---|
| `src/tier0/names.ts` | `NameIndex`: matches note names, aliases and folder paths |
| `src/tier0/fold.ts` | `fold`, `foldWord`, `bitOf`: the one-time folding that makes a keystroke cheap |
| `src/tier0/meta.ts` | `MetaIndex`: headings, tags and properties, only while the first build runs |

`src/search.ts` owns both instances (`Search.nameIndex()`, `Search.metaIndex()`). The index is built lazily, from the notes searched (`SearchedNotes.notes()`: the vault's notes less the folders left out), the first time a search runs, or one tick after the modal paints its recents (`Search.warm()`). Building it inside the first keystroke cost that keystroke about 29.5 ms in a first-build vault, and building it one tick after the recents paint brought the keystroke to 3.3 ms (the figures are from the commit that added `warm`, 6961405).

#### What is indexed

A `NameItem` has four fields: a numeric `id`, the note's `name`, its `aliases` and its `path`. `Search.nameItem` fills them from `file.basename`, `parseFrontMatterAliases` on the metadata cache's frontmatter, and `file.path`. The ids are small integers that `Search` hands out (`idOf`, `pathOf`) so that a rename keeps the id and only the path changes.

`NameIndex.build` turns one item into an `Entry` of several folded texts:

| Part | What it is | Notes |
|---|---|---|
| `name` | The basename, folded | Bias 0 |
| `aliases` | Each alias, folded | An alias that folds to the same letters as the name or another alias is dropped (`seen` set), so it cannot win a tie against itself. Bias `ALIAS_BIAS` (-5) |
| `dir` | The folder part of the path, folded once and shared by every note in that folder | Reference counted (`refs`), with a slot (`slot`) in the per-query folder score cache |
| `base` | The file name part of the path, without the extension | The very same object as `name` when the basename equals the note's name, so it is folded once |
| `pathful` | Whether the path can match where the name does not | True when the note has a folder, or its file name differs from its name |

A path match is a different field from a name match. Each query word must match inside the path, either in the folder or in the file name, and the whole match is scored with `PATH_BIAS` (-20) plus a small cost for a long path. The extension is left out (`pathEnd`).

While the first build runs, the content index cannot answer for every note yet. `MetaIndex` fills the gap from Obsidian's metadata cache, which needs no index (`Search.metaNote`):

| Field kind | Source | Weight in `KIND_WEIGHT` |
|---|---|---|
| `heading` | `cache.headings` | 3 |
| `tag` | `getAllTags(cache)`, as `#tag` | 2 |
| `property` | Frontmatter values as `key: value`, one per list item | 1 |

Properties named in `SKIP_PROPERTIES` (`aliases`, `tags`, `cssclasses`, `position` and their singular forms) are left out: aliases and tags are covered elsewhere or say nothing. `Search.metaHits` returns nothing and drops the `MetaIndex` once `indexNotReady()` is false (the feeder has no progress and `indexedAt` is set). Every typed word must start a word of the same field, in any order. All fields of all notes are joined into one string, so a keystroke is a native `indexOf` for the longest word, then a check of the few fields it lands in. The scan stops after `MAX_CANDIDATES` (400) matching fields or `MAX_VISITED` (4000) fields looked at, which keeps a word that is in nearly every note ("status" in frontmatter) cheap. That is a deliberate approximation, accepted because it only applies for the first build. A single letter returns nothing, except Chinese or Japanese characters, which are words on their own.

#### Folding, done once

`fold()` in `fold.ts` walks a string one code point at a time and produces four parallel arrays, one entry per folded UTF-16 unit:

| Array | Holds |
|---|---|
| `sq` | The folded letters and digits, separators removed: lower case, accents gone, `ß` as `ss`, Arabic variants unified. It uses the analyzer's own `normalize`, so Tier 0 and the worker agree on what a letter is |
| `flags` | `WORD` (a word starts here: string start, after a separator, a camelCase hump, a letter-digit boundary), `STRONG` (a token starts here: string start or after a space or punctuation), `PART_END` (a word ends here), `TOKEN_END` |
| `start`, `end` | The range of the original string this unit came from, past any accent that folded away |

`NameIndex.text()` then packs these into one `Uint16Array` per text (`data`: flags, then starts, then ends, then the vocabulary words of the text as four numbers each), plus two 32-bit masks: `mask` (which letters occur: one bit per a to z, one for digits, four buckets for everything else) and `starts` (which letters begin a word). The text is cut at `MAX_TEXT` (4096) characters because offsets are 16-bit.

Why this shape:

| Decision | What goes wrong without it |
|---|---|
| Fold when a note is added, never per keystroke | Every keystroke would re-lower-case, re-strip accents and re-split every name: tens of thousands of strings at 10,000 notes |
| Keep `start` and `end` per folded unit | A match found in folded letters could not be highlighted in the text as written (`Café` is four folded units but the `é` is one character with its own range) |
| Bit masks (`mask`, `starts`) | Most notes are ruled out by two integer compares before any `indexOf` or alignment runs |
| Share folders (`Dir`) and score each folder once per query (`dirStamp`, `serial`) | A folder with 2,000 notes would be matched 2,000 times for the same word |
| Word flags in the data, not recomputed | "Starts a word" and "ends a word" are the whole basis of the match tiers below |

#### Match kinds, best first

A query is split on whitespace and each word folded with `foldWord`. Every word must match the same field of a note (name, an alias, or the path). A word scores a tier base plus 0 to 99 inside it. The words are summed, plus the field bias and a cost of 0.1 per character of the text (up to 100), so shorter texts win ties.

| Kind | Base | A word matches when | Example (invented names) |
|---|---|---|---|
| Exact | `EXACT` 400 | It is contiguous and covers a whole word of the name: from a word start to a word end. A whole token scores more (+20) than a compound part (+15) | `nebula sdk` on *NebulaSDK*: each word is a whole compound part |
| Prefix | `PREFIX` 300 | Contiguous, from a word start, but the name's word goes on after the typed letters | `lant` on *Lantern festival* |
| Substring | `SUBSTRING` 200 | Contiguous, but inside a word (not at a word start) and not across a token boundary | `ern` in *Lantern* |
| Fuzzy | `FUZZY` 100 | The letters appear in order, the first at a word start (`fuzzy()`). Each later letter continues the run, starts a word, or skips at most `MAX_GAP` (3) letters. Word-start pieces earn a bonus, gaps cost `GAP_OPEN` 6 plus `GAP_EXT` 1 per letter, runs earn `RUN` 3 per letter | `jtrip` on *Japan Trip 2027* (initials) |
| Typo | `TYPO` 0 | Within `typoBudget` edits of a word of the text: none under 4 letters, 1 for 4 to 8, 2 for 9 or more. The first letter is fixed (a word the notes index finds nothing for is matched again as its first-letter correction: [the first-letter fallback](#the-first-letter-fallback)). A prefix is allowed one edit | `lanern` on *Lantern* |

Order inside the same tier comes from position: a match starting late in the text loses 0.5 per unit up to 40 units (`late`), a match that crosses a token boundary loses 4 per boundary. A final preference applies across notes (`worse`): exact beats everything, then score, then shorter text, then lower id.

Compound names work because folding removes separators and keeps the flags:

- **Split.** `nebula sdk` finds *NebulaSDK*. The camelCase hump gives `SDK` a `WORD` flag, so `sdk` is a whole part.
- **Join.** `nebulasdk` finds *Nebula SDK*. The folded string of the name is `nebulasdk`, and the query words joined (`joined`) equal it, so it counts as the exact kind (`name.sq === joined`). A query word that spans a boundary still matches contiguously, at the small cost per boundary above.
- **Short words.** A word of one or two letters (`short`) must start at a word start, and does not take part in fuzzy matching. Three letters may match inside a word and fuzzily. This is why one letter does not return every note.
- **Chinese, Japanese, Korean.** A word with these characters (`hasCjk`) matches as a plain substring and never as a typo or fuzzy match (`noTypos`).

A note is returned for the best of its fields. An exact name or alias wins over a better-scored non-exact one (`exact` is the first key of `worse`). When neither name nor alias matches, the path is tried (`pathScore`).

#### Why a keystroke allocates almost nothing

The work per keystroke is one pass over `entries`. What is allocated: the parsed `Word` objects and their strings, one `joined` string, the sort of the words (longest first, the likeliest to rule a field out), and the hits returned. What is not allocated, because it is reused:

| Reused structure | Used for |
|---|---|
| `dpPos`, `dpScore`, `dpBack`, `dpCount` (module level typed arrays, `MAX_Q` by `MAX_N` = 32 by 256) | The fuzzy alignment |
| `nameScores` (`Float64Array`) | The name's per-word scores, reused when the file name equals the name |
| `dirStamp`, `dirScore` | Folder scores, valid where the stamp equals the query's `serial`, so nothing is cleared between queries |
| `marks` (`Uint8Array` per query word) and `touched` | The vocabulary words within the typo budget; only the touched cells are reset, in `finally` |
| `hExact`, `hScore`, `hLen`, `hId`, `hEntry`, `hField` | The best `limit` hits as a heap of parallel typed arrays, worst on top (`offer`) |

Highlight ranges are the last step: `collect` re-scores only the kept hits in a recording mode and maps folded units back to the original string (`toRanges`, then `merged`). A note that did not make the top `limit` never pays for ranges.

#### What a hit says

```ts
type NameHit = {
  id: number;                       // the NameItem id
  score: number;                    // tier base plus 0..99 per word, plus biases
  field: "name" | "alias" | "path";
  text: string;                     // the text that matched: the alias, the path, or the name
  ranges: Array<[number, number]>;  // [start, end) into `text`, as written, sorted and merged
  exact: boolean;                   // the typed text equals the name or an alias, ignoring case, accents, punctuation
};
```

For a `path` hit, `text` is the path and the ranges span the folder part and the file name part. `composeHits` only uses ranges when `field === "name"` (it draws them on the title). `exact` is what the rare-word deferral in 6.6 tests.

#### Limits

| Constant | Value | Meaning |
|---|---|---|
| `DEFAULT_LIMIT` | 50 | Hits when the caller names no limit (`Search.list` passes 40) |
| `MAX_TEXT` | 4096 | Characters folded per text |
| `MAX_N`, `MAX_Q` | 256, 32 | Folded units searched and query letters for fuzzy alignment |
| `MAX_GAP` | 3 | Letters a fuzzy match may skip inside a word |
| `MAX_WORDS` | 16 | Query words whose folder scores are cached |
| `TYPO_LIMIT` | 2000 | Vocabulary words marked per query word |
| `MAX_META`, `MAX_CANDIDATES`, `MAX_VISITED` | 20, 400, 4000 | Metadata hits shown, and the scan caps in `MetaIndex` |

#### How it is kept current

`upsert(item)` builds the new entry, releases the old one and swaps it in. `remove(id)` releases the entry and moves the last entry into its slot. Releasing gives words back to a reference-counted vocabulary (`termRefs`); a word no note uses leaves the sorted list (`sorted`, kept sorted by UTF-16 code unit as `typoMatches` expects), and a folder with no notes left frees its slot and clears its cached scores. The constructor runs `upsert` in bulk mode (`bulk`) and sorts the vocabulary once.

`main.ts` listens to four events, all of which end in `Search`:

| Event | Call |
|---|---|
| vault `create` | `nameChanged(file)` |
| metadata cache `changed` | `nameChanged(file)` (picks up alias edits) |
| vault `rename` | `nameRenamed(file, from)`: the id moves to the new path, then `nameChanged` |
| vault `delete` | `nameDeleted(path)` |

`nameChanged` does nothing before the index exists, and ignores non-Markdown files. A new note is findable by name in the same frame it is created.

Measured cost, from `docs/benchmarks.md`: the names index alone takes a typical 0.03 ms per keystroke at 1,000 notes, 0.26 ms at 10,000 and 1.8 ms at 50,000. `test/names.test.ts` holds budgets of 1 ms (p95) for about 2,000 items and 8 ms (p95) for about 20,000.

### 6.6 Merging the answers

Two things answer each keystroke for the notes: Tier 0 (synchronous, names) and the worker (asynchronous, full text). `Search.list()` in `src/search.ts` starts both, paints Tier 0 at once, and paints again when the worker replies. `composeHits()` is the one function that merges them. It is pure apart from reading `app.vault` and `data` (frecency), and it is called with whatever has arrived so far: `reply` is `null` for the first paint.

```mermaid
flowchart TD
  accTitle: composeHits, the order rows are placed in
  accDescr: Name hits fill the Titles block up to eight, text hits follow sorted by matched words then boosted score, deferred name hits and metadata hits come last, and a path is shown once.
  T[Tier 0 hits, best first] --> D{reply.rare and not exact?}
  D -- yes --> L[Later list]
  D -- no --> TI[Titles block, at most MAX_TITLES]
  R[Worker hits] --> S[Sort: matched desc, then score x frecency desc]
  S --> TX[In text rows, skipping paths already shown]
  L --> TX2[Deferred name rows, after the text rows]
  M[Metadata hits, index not ready] --> TX3[Metadata rows, last]
  TI --> OUT[Header Titles, then header In text]
  TX --> OUT
  TX2 --> OUT
  TX3 --> OUT
```

The flowchart shows the order rows are placed in, and that every row goes through one `shown` set of paths.

#### The pieces, in the order the code runs them

1. **Query for the names.** `namesQuery(text)` removes `-word` (kept in an `excluded` set), drops quote characters, turns `#tag` and `key:value` into their value, as the engine reads a query. The names are matched with `limit: 40`, and an `allow` function when a scope, a filter or an exclusion applies (`named`).
2. **Titles block.** `composeHits` walks the Tier 0 hits in order. Each becomes a title row (`this.item(...)`): the title ranges are the name hit's ranges when `field === "name"`, and the badge is the alias text for an alias hit, `path` for a path hit. A path already `shown` is skipped. The walk stops at `MAX_TITLES` (8). The block is headed `Titles`.
3. **Text hits.** The worker's `reply.hits` get `score * frecency(data, path, now)` and are sorted by `matched` (how many query words the note matched) descending, then boosted score descending. Rows already shown are skipped, so a note appears once, under its name when its name matched. Each row gets its excerpt from the `excerpts` map (empty on the first paint), and the preview offset from the excerpt. The block is headed `In text`.
4. **Deferred names.** Name hits that the rare-word rule held back (below) are appended after the text rows, with the same badge and title ranges they would have had. A name that is a guess (`near`: a word in it only by a near spelling, scattered letters or inside another word) is left out beside a name that holds every word as typed (`cast`: *Cast list*, not *Cats*). Beside notes that hold every word as typed it is left out too (`cae`: not *Cabinets*), unless each word it guessed is a near spelling of one of its whole words (`spelled`, from `NameIndex`): then it comes right after those notes, before the notes that hold fewer (`Recipe ideas`: the two notes with both words, then *Recipie ideas*).
5. **Metadata rows.** While the index is not ready, notes found by a heading, tag or property are appended last, with the matching field as the row's excerpt.
6. **Headers.** With no titles the list is one `Results` block. With titles it is `Titles`, then `In text` when there are text rows. With nothing at all it returns an empty list, and `list()` turns that into the recovery screen (6.7).

The recovery screen (`recovery`) is a notice, a plain *Try instead* header and cards: with a scope on, *Search everywhere* with the count `JetClient.count` returns; the spelling the vault uses (`suggest`); creating a note named after the text, in the first scope when there is one. In a scope that holds no note (`list()`'s `inScope`, the members the `ScopeKeeper` already holds, is empty, or `holdsNote` finds none of them the vault still has: its last note just deleted, before the keeper catches up) the notice says so instead of *No results for …*: `noneHeld` in `src/scopes/where.ts`, the words Explain uses too, gives *Woodworking holds no note*, *No note is in Woodworking or Pottery*, or *No note is in both Atlas and Cobalt*. Like every nothing-found notice it has *Why?*; its line names only the cards below it (*Search everywhere, or create the note in it.*, *in Woodworking* for several, *Search everywhere.* with chips alone), and no spelling is asked for, since it would be searched in the same empty scope. Nothing more is searched for it. Title only and a search by meaning alone get the same screen without a search first (`nothingIn`: no `nearest`, and no `count`, which counts words). A scope gone meanwhile has no name to say: *The chosen scope holds no note*, with the one card there is (*Create the note.*). With nothing typed the same notice stands alone, with no line, as nothing is offered: `list()` paints it for filters alone (with Title only, by meaning, in any order) instead of `listed()`'s *No notes match these filters*, and `JetHost.scopeRecents` for the scope alone. One builder makes every one of them: `emptyScopes` in `src/modal/empty-scope.ts`, pure. Scopes joined by "and" with no note in all of them get the window's own line from it (`join-empty`, drawn as the same calm notice with *Why?*, its second line the ⌫ that makes it "or", and no card): `JetHost.list` paints it first, and `Search.list` does on a refresh (a note edited out of one of the scopes), which does not pass through the host; with Files on, `composeResults` then shows that line alone too, as the host does. That line's sentence comes from `noneHeldSaid`, `noneHeld` in pieces, so the window can set the names in bold. A scope deleted from an "and" join while its chip is on keeps its id in the `Where`, with no members and no name: `goneFrom` counts such scopes (each once, and only while a scope is left to name; by "or" or alone a scope gone is left out, as before), and the line says them after the names, *No note is in both Atlas and a deleted scope*, not *Atlas holds no note*. The host passes the same count to Explain (`scopesGone`), whose head and *Where* row say the same.

`compose()` puts one row in front of all this when the text, or a choice of an either-or chip, uses an operator only Obsidian's Search understands (`line:`, `section:`, `block:`, `task:`, `match-case:`, `ignore-case:` or a `/regex/`; `wantsCoreSearch`). That row hands the query to the core Search with the chips written in its syntax (`coreRow`).

#### The rare-word deferral

The engine marks a reply `rare` when every query word is spelled exactly in only one or two notes (`TYPOS_BELOW` is 3 in `src/engine/jet-engine.ts`: a word exactly in at least one and in fewer than 3 notes). In that case `composeHits` holds back every name hit that is not `exact` and shows it after the text rows. A name equal to what was typed stays first.

Why: a word that is rare in this vault is almost certainly what the user means, and it is held by one or two notes. Without the rule, a query like `trips`, held once in the body of a gear guide, would be buried under every note whose name is *Trip ...* (another form of the word), every near spelling, and every note inside a folder called *Trips* (a path match). Two commits grew this rule: first folder-only matches (fa74b16), then any non-exact name (d70ecc4). Both are held by tests in `test/search.test.ts`, and both include the opposite case (a word that is not rare keeps names first).

Consequence worth knowing: the first paint of a keystroke has no reply, so it shows every name hit under Titles. When a `rare` reply arrives, the non-exact names move down. This is the one place where rows are moved on purpose after the first paint; everything else only appends.

#### Quoted phrases

When the text has quoted phrases (`quotedPhrases` in `src/rank.ts`), the query asks the worker for `PHRASE_CHECK_LIMIT` (500) candidates instead of 50. `filterPhrases` then reads each note in rank order through `Search.read` (the basename, a newline, then `vault.cachedRead`, so a phrase that equals the title counts) and keeps those where `hasPhrase` finds every phrase as consecutive whole words, ignoring case, accents and punctuation. It stops at `PHRASE_CONFIRM_LIMIT` (50) confirmed notes. It reads as far as the index reads a note (`MAX_BODY_CHARS` 2,000,000 plus 64,000 for the frontmatter), not only the 256 KB that excerpts scan. After the awaits, `list()` checks that the box still holds the same text before it goes on. The Tier 0 side sees the phrase's words as ordinary name words, since quotes are dropped.

#### Words in the order they were typed

For an unquoted query of two or more typed words ("garden plan"), notes where the words sit together, in that order, are usually the ones meant. The engine cannot tell: it keeps no word positions, only counts. So the main thread checks the text, the way it does for a quoted phrase, but only for the top of the list.

After the reply, and only when the text has no quotes (`sequenceOf` in `src/rank.ts`: the typed words without `-exclusions`, at least two of them, and at least two analyzer tokens, so one run of Chinese characters does not count), `boostSequences` reads the first `SEQUENCE_CHECK_LIMIT` (20) hits through `Search.read` and asks `hasPhrase` whether the typed words appear as consecutive whole words, looking at most `SEQUENCE_SCAN` (64,000) characters into a note. A hit that has them gets its score multiplied by `SEQUENCE_BOOST` (1.5). The other hits keep their score. The whole list is then sorted by `matched`, then score, as `composeHits` does, so the boost never lifts a note above one that matched more of the words.

Why these numbers. Twenty hits keep nearly all of the gain (on the demo vault, over 20 seeds of generated searches, checking 20 hits reached the same top-3 count as checking all 50, within one search in 500), and the first 24 rows are the ones whose text is read for excerpts anyway, so Obsidian's cached read serves both. The scan limit bounds the cost of a long note: for 20 notes of 250 KB with no match, the worst case, the check took 9.3 ms in Node with the default 256 KB scan and 2.2 ms at 64 KB; for ordinary notes of 2 to 20 KB it is under 1 ms for all 20. In Obsidian, paired runs of two builds (with and without the boost) moved the settled time of two-word searches from a median 10.9 to 11.4 ms at 239 notes and 12.6 to 12.7 ms at 10,000 notes, and one-word searches, which skip the check, did not move.

Three things to know:

* The check needs whole words. While the last word is still being typed (`garden pla`), no note has it as a whole word, so nothing is lifted; the boost appears the moment the word is complete.
* It runs after the reply and before the first paint of the text rows, so the list is painted once, in its final order. It adds the time of the reads (served from Obsidian's cache after the first search) before that paint, for searches of two or more words only.
* The same `hasPhrase` and the same `read` serve quoted phrases, so a note's name counts as part of its text for both.

#### Frecency

`frecency(data, path, now)` in `src/data.ts` is `1 + 0.15 * log2(1 + decayed opens)`. Every note opened (the `file-open` event in `main.ts`, however it was opened) adds one to a score that halves every 30 days (`HALF_LIFE`), and only the 2000 most recently opened notes are kept (`MAX_OPENED`). It multiplies the score of text hits only. Titles are ordered by Tier 0 alone. Because the sort key is `matched` first, frecency only reorders notes that matched the same number of words. `now` is read once per `list()` call, so a note does not hop between two paints of the same keystroke.

#### Words, meaning, both

`list()` takes a `meaning` argument from the modal. It decides which lists are asked for:

| Mode | What `list()` does | Titles block? |
|---|---|---|
| Words | Tier 0, then the worker, as above. A question searched by words gets `offerMeaning`: the first header carries `mode: "words"`, which makes the header show the switch | Yes |
| Meaning | `byMeaning()` alone: a `By meaning` header with 0 while the model answers ("Searching by meaning..."), then up to 50 notes from `client.nearest`, each with the badge `by meaning` and `meaning: true`. The excerpt is the line with most of the question's words, else the note's first line | No |
| Both | The words list and the meaning list are painted together (`draw` paints `[...w, ...m]`), each as it arrives. The modal then regroups them with `layoutBoth` | Inside the words group, the Titles and In text headers are dropped by the regrouping |

`layoutBoth` (`src/modal/both.ts`) shows three layouts, chosen in settings: `groups` (By words, then By meaning for notes only meaning found; a note found both ways stays under words with the badge `also by meaning`), `first` (Found both ways, then words, then meaning), and `ranked` (one list, each list's best taking turns, a badge on every row). Each group shows `BOTH_SHOWN` (5) rows then a `more` row; one row more than the cap is shown rather than a "1 more" row. A path appears once.

Title only (the `title` filter) means names alone: no metadata rows, no worker, no meaning. An experimental answers re-rank (`Search.answers`) waits `ANSWER_PAUSE_MS` (250 ms), asks for a pool of `ANSWER_POOL` (50) notes by words and by meaning, and once its list is painted it stops the words list from painting over it. It is behind the `answers` setting and out of scope here.

#### How rows keep their place while results fill in

Three mechanisms keep a list from jumping under the user's hand:

| Mechanism | Where | Effect |
|---|---|---|
| Titles first, text appended | `composeHits` | The rows already on screen (the Titles block) are the same rows in the same order in the next paint. New rows go below. The first header is the only thing that can change |
| The selection is a key, not an index | `JetModal.paint`: `selectedKey` (for an item, `n:path`, plus `:line` for a line row) | Once you moved the selection, a paint selects the same row again if it is still listed, else the first result (`firstResult`: the first selectable row, a found note or file, not a fix's dimmed one, before what *Try instead* offers; *Search with Obsidian Search*, first for a search only it answers, stays first) |
| `moved` | `JetModal` | Set by the keys, the pointer, ⇥ on a file and a pin. Not set, every paint selects the first result, whichever answer came in first (the files before the notes' text, or after). Set, a later paint keeps the row and scrolls the selected row into view (`nearest`), so lines and rows that come in above it never push it out; a search not moved never scrolls. A pointer move at the place the pointer last moved to (the browser's own, as rows slide under a resting pointer) is ignored. This replaced two bugs: an answers list, and notes that came in above a file, left the selection on the old first row |

Excerpts arrive as a second paint of the same rows (`excerpts` map): the row gains its second line. The row count does not change, so nothing moves.

#### Files beside the notes

With Files on, `JetHost.list` does not call `Search.list` itself: it hands the search to `FilesSearch.run` (`src/files/ui/session.ts`) with a callback that runs the notes search. `run` works out from the filters and the scope whether this search wants files at all (`wantsOf`: `kind:note`, `ext:md`, a tag, a property, a link or a note-date filter are about notes; a scope holds files by its folder rules only). If it does, it sends the files query first, so a warm doc worker is already working, then starts the notes search with its own painter. With filters and no word (no text, and no either-or chip with a word), it sends `docs:list` instead, with what the filters and the scope keep of a file as plain data (`Wants.spec`, a `FileKeep` from `src/files/keep.ts`: kinds, extensions, `path:` prefixes, the scopes' folders, date spans and either-or chips, all read from a path and two times), the order and how many rows (`FILTERED_LIST`, 50, as many as the notes listed beside them), with `normal` and `plain` as a query has them. The router walks the files the engine holds live (`DocEngine.fileIds`), names-only ones too, keeps those `keepsFile` keeps by each row's path, `mtime` and `ctime` (the catch-up sends the creation time; a row from before it was kept uses its last change until the catch-up brings it, and that catch-up runs the open search again, see a build in progress below), and `listFiles` (`src/files/worker/list.ts`) keeps only the first rows while it reads them: pinned first and lowered last when they rank, then the order (Best match: the last changed first; `itemCompare`), then the path. Its reply is those rows (path and pages) and how many the filters keep; the main thread looks up only them in the vault, drops one gone or no longer kept since the index heard of it, and lists them in the worker's order, the count on the header. At 20,000 files the reply is about 2 KB and the main thread spends under 0.1 ms on it (`npm run bench:files-list`). Such a row has no page, no reason and no line (the preview says no name matched either), and its Explain facts say it was listed by the filters (`listed`), so Explain says what it says of a note they keep (`filteredView`; with Title only alone, what Title only says). A word typed goes back to `docs:query`, so a search with words costs what it did.

Every paint then goes through `composeResults` (`src/files/ui/layout.ts`, pure), which takes the notes' entries as `composeHits` made them and places the files:

| Layout | What the list is |
|---|---|
| `block` (the default) | the Files line, the notes unchanged, then a `Files` header with its count and the file rows. A note found only by a near spelling, or with only some of the words, is dropped when a file holds the words as typed or all of them |
| `list` (⌘L, for this window) | the Files line, one `Results` header, then notes and files taking turns by rank (`fuse`): rows that hold the words as typed first, a note first on a tie, then rows found only by a form, a prefix or a near spelling. Notes and files share no score, so ranks are all there is to compare. With filters alone and no word, both lists are in one order (the pins' groups, then the last change for Best match or the order chosen), which does compare: `byOrder` takes the earlier of the two next rows, a note first on a tie, and stops where the notes, cut short, run out (50 notes listed of 70: a file older than the 50th note would sit above notes not shown); a cut files list does not stop it, so the notes, often drawn before a cold worker answers, all stay and the files left out are counted on the Files line; the header counts every note and file the filters keep |
| files only (`kind:files`, `kind:pdf`, `ext:docx`) | one `Results` block of files, no Files line; "Searching files…" and "No files match" are said in the list |

Three timings keep the notes first and the list calm:

1. **The join.** The notes' first paint waits for the files only when the doc worker is already running, and then at most `JOIN_MS` (6 ms). A cold worker never holds the notes. A test drives all three cases ("a warm worker answering within 6 ms", "an answer later than 6 ms", "a cold worker never holds the notes"). The files never come before the notes' answer: every paint of a search says whether more of it is to come (`Paint`'s `more`), and a notes paint with no row while more is to come (*Searching…* while the names found nothing and the full text is on its way, the empty *By meaning* header) waits as any first paint does, so the notes' rows usually come in that wait and no empty list is drawn first; drawn, it shows the Files line searching, and the files wait for a paint with a row or the search's last. Drawn under it, the files would be the first rows, and the notes would then come in above them and move every row down. Title only answers with its first paint, even an empty one, as it searches the names alone, unless a scope that holds no note is said so after it. Every search ends with a last paint: a search that could not run (the index not opening, the worker failing) answers with the names and a line that says so, one whose index was cleared or rebuilt meanwhile with the names it found; a failure after the answer leaves it. A refresh of the files starts answered only if the run it refreshes had let the files in (see 3).
2. **Files arrive below.** After a search's first paint, `JetModal.paint` passes every list through `keepBelowSelection`: a file row may sit above the selected row only if it was above it already; any other moves to just below it. A row never crosses the *Ranked lower* line: with a lowered row selected, only the lowered files are moved, and the selected row, pushed down by a file above the line, is scrolled back into view (as any row you chose is, when rows come in above it). Randomised tests check that the rows above the selection never gain a file, and that no row that is not lowered lands under the line.
3. **A build in progress.** While the doc worker reads, its progress news re-runs the open search at most every 1.5 s (`REFRESH_MS`); with the box empty there is none to run. Rows the worker writes without reading anything (creation times an older index did not keep, a rename of a file found by its name only) move its `listed` count on, and that re-runs it too, so a list by creation time is right without another key; a row queued for a read leaves the count alone, as its commit is the news. A list's reply carries the count it was made at, and the window takes it as the one heard, so news of any other count (a change since, or a worker started again from 0) runs the search again. The notes are drawn again from their last paint instead of searched again once their search is over; still at work, they are searched again, and the notes drawn stay until that search answers. The file lines shown stay until new ones come, and a refresh that finds what is shown draws nothing.

A file row (`fileItem`) has its kind's icon, its name without the extension (the words marked), a badge (the extension, `Image`, or `by meaning`), the folder and age, where it matched ("page 3 of 12", or "name only"; nothing for a file listed by filters alone) and how many more pages hold the words, and one line from its best page once the doc worker's excerpt comes. The doc worker returns up to 40 hits (200 when filters or a scope will narrow them on the main thread, which drops what they leave out); 20 rows are listed and the first 12 get a line. Filters alone list 50, kept and sorted in the worker.

#### How stale replies are dropped

Four guards, each at a different layer, for the notes; the files path has its own at the same layers. None of them is the only one, so each guards a different timing:

| Layer | Guard | What it drops |
|---|---|---|
| Worker (`jet-worker.ts`) | If another `query` with a non-zero `seq` is queued, the older one is answered `stale: true` without running | Work for text that is already replaced |
| Client (`JetClient.query`) | Returns `null` when `r.stale` or `r.seq !== this.seq` | A reply for any query but the latest. `Search.list` returns on `null` |
| Search (`this.current?.text !== text`) | Checked after phrase reads, in `byMeaning`, `answers` and `recovery` | Slow side paths that finished after the user typed on |
| Modal (`listSeq`) | `refresh()` increments `listSeq` and passes `host.list` a paint that checks `seq === this.listSeq` | Any paint, from any path, belonging to an older call. Also `if (!this.shown) return` in `paint` for results arriving after close |
| Doc worker (`drainOrder`) | Of the queries that arrived together, all but the newest are answered `stale` unrun | File work for text already replaced |
| Doc client (`DocClient.query`) | Returns `null` when `r.stale` or `r.seq !== this.seq` | A files reply for any query but the latest |
| Files search (`FilesSearch.seq`) | Every paint, show and line checks the run's `seq`; `idle()` (the window closed, or the box has nothing to search for) raises it | A files answer or line for an older search, or after close |

Two side effects of the design are kept out of the main sequence. `JetClient.count` (the "search everywhere" count shown on the recovery screen) sends `seq: 0`, which the worker never treats as stale and which never makes another query stale, because a shared counter once let a recovery count cancel the next keystroke's results. Questions for the meaning search count apart from queries (`nearSeq`) for the same reason: when both are asked for one search, a shared counter made the question cancel the words.

#### Pins and lower ranks

A pinned note comes first in its section and a note ranked lower, by itself or by a folder it is in, in one section at the end of the list; neither changes what is found, and the index does not change. The lists live in the settings (`ranks`: `pinned`, `notes`, `folders`) and `PinKeeper` (`src/pins/keeper.ts`) keeps them: it follows the vault's `rename` and `delete` events, checks once a session, when the notes worker opens, for entries whose note or folder went while Obsidian was closed, and sends the lists to the notes worker (`ranks`) and the doc worker (`docs:config`) only when they change, or to a worker that opened without them. `Ranks` (`src/pins/ranks.ts`, pure) gives each path a group: 0 pinned, 1 the rest, 2 lower; one map lookup for the note, then the lowered folders by the start of its path.

The group ranks first, before each engine keeps its top results: `QueryOptions.rank` in `JetEngine.query` and `DocQueryOptions.rank` in the files engine wrap their `TopK` key, so a pinned note ranked 80th is still listed and a lowered folder of thousands pushes nothing out. Without lists the option is absent and the key is the one it always was. The names tier does the same before its own cut (`NameIndex.match`'s `rank`, folded into the heap's first key), so the rows drawn from the names do not jump when the text results arrive. By meaning, every note is near in some measure, so a pin only puts a note first among the nearest, and the notes ranked lower are kept after every other note before the nearest are cut (`Vectors.nearest`, and `fuse` for files). A search that lies wholly inside a lowered folder (a scope or `path:` filter whose notes are all in it) ranks that folder normally, since lowering everything would change nothing: `Search` works it out from the notes allowed and the files search from its folders, and sends it as `normal`.

The window puts the rows in their groups in one pass (`rankRows` in `src/modal/ranked.ts`): in each section the pinned first with a pin before the title, then the rest; the lowered rows leave their sections for one section at the end of the list, under a quiet *Ranked lower: …* line (a plain header, so the arrows and the number keys skip it) that names what lowered them, each reason once. They keep their order (by section, then by rank) and their look, and each carries the heading it came from (`under`), which Explain names. A section left with no row goes, and the others count the rows they still list. The section sits after the last section and before the rows under the list (create, Obsidian's Search, the files hint, a fix's dimmed rows). Every result lowered: no section. With nothing pinned or lowered in force the window does not call it, and with nothing in the list pinned or lowered it gives the same array back. `keepBelowSelection` keeps a late file on its side of the line: with a lowered row selected, a file that is not lowered stays above the line. Sorted by date or name, the groups stay, each in that order, unless *Pins and lower ranks apply* is *In Best match only*. With nothing typed, the pinned notes are a *Pinned* section of their own above the recent searches (`JetHost.recents`). A scope's recents, with nothing typed, are not grouped: they keep their own order, and Explain says so of a pinned or lowered one.

The quick actions on the row under the pointer are one element for the whole list (`HoverBar`, `src/modal/hover-bar.ts`), made at the first pointer move over a row (`JetModal.quickBar`), with this window's slots from `src/quick/pool.ts`, and moved by the list's own `mousemove` handler. On a hover only Pin or Unpin and the class that leaves out the actions that do not apply to the row change. Each icon runs the row's ⌘K action by its id, through the same `runNoteAction` as the panel; Rank lower opens its menu under its icon, and ⋯ opens a short menu (`QuickBar`, `src/modal/quick-bar.ts`) or, with every slot filled, the ⌘K panel. There is no bar on a phone.

The menus that carry a hint at an item's right (⋯ with its keys, a slot's menu with *notes only*) are drawn by Obsidian (`Menu.setUseNativeMenu(false)`), and shown in their button's own document (`showAtPosition`'s second argument): Obsidian builds a native menu, its default on macOS, from each title's text alone, so the hint would run into the name. Settings → Results → *Quick actions* (`quickCard`, `src/settings/pins-cards.ts`) draws a preview of the bar, then one row per slot: a handle, the number and the menu. A slot's menu offers only the actions in no other slot (`freeFor`); a pick goes through `pickSlot`, and a drag or ↑ ↓ on the handle through `moveSlot` (`src/quick/pool.ts`), saved without drawing the page again so the focus stays on the handle. The drag uses pointer events with pointer capture, so a finger works as a mouse does.

### 6.7 The modal and the host

Three objects sit between Obsidian and the pixels:

| Object | File | Owns |
|---|---|---|
| `JetModal` | `src/modal/jet-modal.ts` | The window: the DOM, the keyboard, every piece of view state |
| `JetHost` | `src/host.ts` | What the window asks the plugin for: lists, hints, opening, creating, actions, settings popover, persistence on close |
| `Search` | `src/search.ts` | The answers to a text (6.6) |

`JetModal` extends Obsidian's `Modal`, but draws its own list and does not use `SuggestModal`. The reason in the source: rows are reused across keystrokes, results are never stale, and the selection stays put, none of which a `SuggestModal` list gives. The modal talks to its surroundings only through the `ModalHost` type (declared in the same file). `JetHost` is the real implementation; `InNoteHost` (`src/innote.ts`) is a second one, for searching inside the open note. Tests drive the modal with a small fake host (`test/modal.test.ts`), which is why the boundary is a type and not a class.

The modal never touches the vault, the metadata cache or the worker. The host does not touch the DOM. `ModalHost` carries optional members (`scopes`, `filters`, `meaning`, `actions`, `act`, `background`, `create`, `insertLink`, `copyLink`, `renderSettings`, `restore`, `keys`, `sortable`, `explain`, `files`, `filesHint`, `pins`), and the modal turns a feature off when its member is absent. `files` carries the layout and its switch, a page's text for the preview, and whether Files is on (`on`), which shows the Kind button and the `ext` filter. `InNoteHost` leaves out `create`, `insertLink` and `copyLink`, and the matching keys do nothing and leave the window open. It also has no `explain`: the in-note window has no explanation pane, no key hint for it and no "Why?" link (6.15).

#### A map of jet-modal.ts, by area

The file is about 3,800 lines. It is one class, plus the entry types and the row renderer. The areas, in file order:

| Area | What it holds | Main members |
|---|---|---|
| Entry types | The union of what a row can be | `Entry`: `header`, `item`, `more`, `search`, `scopes`, `notice`, `create`, `widen`, `core`. Every `notice`, and the `join-empty` line, looks the same, calm with an info icon; one that found nothing has *Why?*, one with `status` (*Searching files…*, *No files match yet* while files are still read) has not |
| Host contract | Everything the modal may ask for | `ModalHost`, `Completion`, `NoteAction`, `FixView`, `HintState` |
| Sorting | Result order | `SORTS`, `sortEntries` (the first header keeps its place; "Titles" becomes "Results") |
| Constructor | The static DOM and its listeners | The search box (`SearchBox`, role `combobox`), the line under the box (`ReadoutLine`), the `jet-list` (role `listbox`), the preview, the footer; the box's edit, caret, chip × and keydown handlers, click and mousemove handlers, and the hover and click that open a scope chip's card |
| Open and close | Lifecycle | `onOpen`, `onClose`, `ResizeObserver` for the narrow mode |
| Painting | Turn entries into rows | `paint` (adds the scope note, the three-way switch and the sort control to the first headers, applies `layoutBoth` or `sortEntries`, restores the selection), `render` (the row pool), `fillRow` (one row per entry type) |
| Refresh | The text changed | `refresh`: the box's reading becomes the search (`planNow`, once per reading, `planOf` in `src/query/plan.ts`: the words, the filters and the either-or chips, the scopes the whole search is in, or why it is not run), meaning state is computed, `host.list` is called with a `listSeq` guarded paint (not again while only a piece being typed changed), the line under the box is drawn (`drawLine`) |
| Autocomplete and fix-it | Values for `key:` pieces, `@scope`, dates; the fix for a key two edits off, and for a date that nearly reads | `updateAC`, `drawAC`, `acceptAC`, `applyFix`, `fixDate`, `placeFix` |
| Filters | The bar, and the edits it makes in the text | `addFilter`, `removeFilters`, `toggleBar`, `drawBar` (Title only, In, Type, Tags, Edited, Filter, Clear), `bracketOffer`, `removeChosen` |
| ⇥ | One ordered table (`tab-order.ts`) | `tabFacts`, `tabRow` |
| Scopes | The scopes the text names, the edits Jet writes for them, the card, widening | `where`, `whereArg`, `joinAll` (all from the reading), `writeNames` (⇥ on names), `writeScope` (the In menu, the scopes row, "here"), `cycle` (a shared name), `widen`, `joinScopes`, `showCard`, `placeCard`; the edits themselves are pure, in `src/query/scope-keys.ts` and `src/query/edit.ts` |
| Meaning | Words, meaning, both | `meaningState`, `toggleMeaning`, `setMeaningMode` |
| Files | The Files line and its switch, file rows and their pages, the jump key, the Kind menu, the hint while Files is off | entry types `files` and `files-hint`, `FileInfo` on an item, `morePages` (⇥), `toggleFilesLayout`, `keepBelowSelection` in `paint`, `preview.showFile` |
| Footer | The hint bar; help's entry kept at its end, and help's own hints while it has the keys | `footer`, `hintState`, `lab`, `showHints` |
| Explain | The explanation pane in the preview's place (6.15) | `explainMode`, `sectionOf`, `explainSelect`, `explainNow`, `toggleExplain`, `closeExplain`, `footerExplain`; the pane itself is `ExplainPane` in `explain-pane.ts` |
| Help | Help for the search syntax in the preview's place, and the tip at the caret (6.7, below) | `help` (a `HelpControl`, made only when the host has `help`), `helpWindow`, `helpKey`, `helpHasKeys`, `tapped` |
| Selection | Move, choose | `select`, `move`, `choose` (the selected row, or row `i` for the number keys), `selectable`, `keyOf` |
| Keys | Every key binding | `keys()`: Escape, then `reg(action, fn)` for each mapped action, then fixed keys (arrows, Backspace, PageUp/PageDown, Ctrl-N/P, Alt-arrows); help's own keys (→ and 0 to 9, which act only while help has the keys) are added by `HelpControl` the first time help opens; the number keys, while set, through `nth.register` (6.9) |
| The action panel | Command-K panel | `openActions`, `closeActions`, `filterActions`, `runAction`, `drawActions` |

State is a set of fields and booleans, not a state machine: `entries`, `selected`, `selectedKey`, `moved`, `widenedFrom` (the text before ⇧⇧ and the text it left), `cardAt`, `pinnedKey`, `meaningPick`, `meaningNow`, `expanded`, `sort`, `ac`, `fix`, `actPanel`, `previewKey`, `openOnPaint`. The filters and the scopes have no state of their own: they are the box's text, read. The transitions between them are spread across the handlers. This is the file's main cost to change (see limitations).

#### What the host does

`JetHost.list` is the only entry for text. Scopes joined by "and" that no note is in at once paint a line that says so, whatever is typed. With nothing typed and no filters (`nothingTyped` in `src/empty-box.ts`: no word once the unfinished filters are left out of the text, and no filter) it paints the recents (`recents()`: the scopes row, the pinned notes under *Pinned*, up to three recent searches, then groups of recently opened notes, without the pinned ones) or a scope's recents (`scopeRecents`), then calls `search().warm()`. Neither path searches, so both first let go of the last search (`nothingToSearch`: `Search.idle()` and `FilesSearch.idle()`, as closing does): while the box is empty, a note that changes or a files index that moves on runs no search, and nothing of the last one (its text, scope, filters, or the facts Explain reads for its files) is kept. Otherwise it calls `Search.list`. The window asks the same rule about the text and filters the list last ran with: for its sort control and whether a new order asks again, for whether the pins group the rows, for whether a pin lists the recents again (their *Pinned* section) or regroups the search, and for whether Explain opens. `Search.refresh` asks it too. So an unfinished filter alone (`tag:wal`) is nothing typed: it offers no sort, follows a pin as the empty box does, and has nothing to explain without a scope. When you type one after a search, the window does not ask for the recents: it calls `JetHost.idle` (`nothingToSearch`), so the search is let go and no late answer of it is painted, and the list says in one calm row that it waits for the filter (the line under the box says a filter is being typed). Typed into an empty box, the recents shown stay. An opening with such a filter as its text lists the recents, in their own order. Every call to the `search` getter first calls the plugin's `wake()`, which keeps the worker awake and arms the ten-minute sleep (`SLEEP_AFTER_MS`).

Other host duties:

| Duty | Method |
|---|---|
| Hints for the footer, from the current state and the user's keys | `hints(text, state)`, built with `lab(action)` |
| Open a note, in the same tab, a new tab or a split, at the hit | `open(path, how, at)`: waits for `openFile`, then selects the match in the editor unless the view is in Reading mode |
| Create a note named after the text | `create(text, scope)`: strips characters a file name cannot hold, cuts at 120 characters without splitting a character, opens an existing note whose name differs only in case, uses the scope's folder, properties and tags |
| Copy a link, insert a link | `copyLink`, `insertLink` |
| The Command-K actions and their keys | `actions(path)`, `act(id, path)` (open, copy link, URL, path, reveal, move, bookmark, backlinks, search in this note) |
| Completion lists for filters and scopes | the `filters` getter, `complete()` |
| Remember on close | `closed(text, opened, filters, scopes)`: bumps the use of each scope the search names (`scopes`, their ids) once a note was opened, stores the last scopes and filters as written when Persist filters is on (`filters` is the text of what a note must have, its ranking words left out), remembers the search exactly as written in the box, calls `Search.idle()`, saves |
| Reopen with the last scopes and filters | `restore()`: `{ filters }`, the text kept, written into the box at opening |
| The box's reader | the `filters.reader()` member: a `ReaderContext` with your keys, the scopes with their modes resolved and the `scopeJoin` setting; checked against a key of the scopes' ids, names, aliases, kinds and modes and the setting, and made again only when it changed |
| Explain a search | the `explain` getter (`run`, `find`, `keep`, `support`): `run` adds the scope names and the path sets the scope and the filters keep, then calls `Explainer.run`; `find` is `findNotes`, which lists up to `SUGGESTIONS` (6) notes whose name has every word typed. The ⌘K list gains "Explain this result" only when an explainer exists |
| The trace in the settings popover | `traceRow`: how long to record, and a Record or Stop button that follows the trace |
| Files | with Files on, `list` hands a search to `FilesSearch.run` (6.6) and, for an empty box, wakes the doc worker after the recents paint; `explain.run` sends a file to its own view (6.15); `filesHint` shows, once a session with Files off, how many PDFs and Office files are not searched |

#### Rows and the result list

`render()` keeps a pool of row elements (`pool`). A list of n entries uses the first n elements and detaches the rest. `fillRow` clears and refills each element, because rows are few and small, so reusing element identity is enough and a diffing step would cost more than it saves. Every row gets `id="jet-row-N"`; the selected one gets `is-selected`, `aria-selected`, and the box's `aria-activedescendant` points at it. Focus never leaves the box: `mousedown` on the list, chips and buttons calls `preventDefault`.

A result row has up to three lines: the title (ranges drawn with `highlight`, class `jet-th`), the badge, the age; the breadcrumb and the reasons (why a note matched beyond its text: a filter value, a scope rule, a property key); and the excerpt with `mark` elements (class `jet-mark`). Title rows (from Tier 0) have no excerpt line.

#### Opening and closing

`Plugin.open()` (called by the command and the double tap) does one of three things: if the window is open with a scope on, it widens the search (`widen()`); if it is open with typed text, it leaves it alone; otherwise it closes any old modal and makes a new `JetModal`, prefilled with a short single-line selection from the editor. The double tap is 6.9. On open, `onOpen` sets the theme mark colours, gives the box what its reader knows (your property keys) and the chips' face (the readout setting), restores the last scope and filters if Persist filters is on (the filters written into the box as text, their chips pinned), calls `refresh(true)`, focuses the box and starts a `ResizeObserver` on the modal's own window (a pop-out window counts). Below `NARROW_PX` (760) the modal gets `is-narrow` and the preview hides; when it is wide again the preview follows the selection. `onClose` is in the lifecycle fragment.

Escape is replaced, not added to: the modal removes Obsidian's own Escape handler from its scope and registers one that peels one layer per press: the Command-K panel, the Explain view, help (after the autocomplete list while the box has the keys), the autocomplete list, a selected chip (a filter's or a scope's), then the text (its filters and scopes with it), then the window. Once a result was opened in the background, the press after the chip closes the window and keeps the text. The footer names the step Esc takes next (`escDoes`). A press during input method composition is left to the input method (`e.isComposing`).

#### Already open in a tab

With *Switch to opened tab* on (`settings.switchTab`, the default), Enter on a result shown in a tab brings that tab forward instead of opening it again. `chooseTab` (`src/tabs/choose.ts`, pure) picks the tab: the one you are in when it shows the note, else one in the current window before one in a pop-out, the most recently used first; sidebars never count, and ⌘↵, ⌘⌥↵ and a new window never switch, since they ask for another view. `JetHost.openTab` reads the tabs (`tabFacts`, `src/tabs/leaves.ts`) at the moment of opening, then reveals the tab and makes it the active one. For the rows, `TabWatch` (`src/tabs/watch.ts`) reads the tabs once as the window opens and again only on a layout change, a rename of a path a tab shows, or a move to another tab, so a row asks a map, never the workspace: a row shown in a tab reads *Already open*; for a tab other than the one you are in, the footer's Enter says *Switch to tab*.

#### The search box

The box is a one-line CodeMirror 6 editor (`SearchBox`, `src/modal/search-box.ts`). The plugin keeps one (`BoxKeeper`): it is made at the first opening, never at Obsidian's start, and each window takes it into its own row (`attach`) as empty as a new one: no text, the caret at the start, no undo, no row named, the window's placeholder. The box empties as its window lets go of it (`release`, off the page), so an opening only moves it into the new row; a window that closes after the next one opened takes nothing from it. It is destroyed when Jet is turned off. Kept between openings it holds about 0.02 MB of heap, 7 DOM nodes and 32 listeners (11 of them on the window and the document), measured after a full collection. The window's elements are made in the main document and moved to the window's own when it opens (a pop-out's), so `onOpen` tells the box (`shownIn`): an editor keeps to the window it was made in (its frames and listeners), so in another window's document the box makes its editor again, in its place, with the same state. `onOpen` then focuses the box before the first list is drawn: the editor reads the page's selection on its first update, and reading it on the bare window (as the input's `select()` did) keeps a layout of the whole list out of the first frame. The window reads and writes it as it did an input, and it reads its own text:

- `text`, `from` and `to` are the text and the selection; `setText(text, caret)` writes the text with its line breaks dropped, the caret at its end by default, and leaves a caret where it is when the text is the same (an opening's text, a scope taken out of it). `edit(e, caret, open)` is every other change the window makes (the bar, the value list, a fix, a chip's ×, Clear, a recent search): an undo step of its own (`isolateHistory`), with its pieces finished at once and not heard as typing; `open` leaves the piece at the caret being typed (a key whose values come next).
- **What it reads** (`box-read.ts`): an editor field holds the reader's context (your keys), the piece being typed and the reading (`read`: tokens, the tree, the first `)` that closes nothing), read again only when the text, the context or that piece changes. An edit you make at the caret (typing, a paste, ⌫, undo) leaves the piece there being typed; moving the caret, `finish()` (↵, the window losing focus) or an edit the window makes finishes it. A finished piece is searched and drawn as a chip; a filter being typed is tinted, and the list stays as it was while only it changes. A scope's name being typed (`in:cob`, an Auto scope's name before its space) is tinted too, but searched as the words it is made of (`treeOf` in `src/query/tree.ts`), as it was before scopes were read in the text: typing a scope's name never empties the list. A scope's value is never a phrase: quotes typed around it (`in:"Photography Ar`, or a finished `in:"Areas Photography"` that names no scope) are left out of the words searched, so the host's phrase check never drops notes for it. One scope of a name another scope has too shows its kind, muted, by one rule (`ScopeTable.shared`, `Term.sub`): a pill (the Icons chip, a recent search's row, `RowChip`) writes *Photography · Areas*; the Text chip, the line under the box in any style and its ⇥ hint write *Photography (Areas)* (`termWords`, the line's `jet-rl-sub`), as a screen reader hears every chip.
- **The chips** (`box-chips.ts`): a view plugin draws each finished piece as a widget in place of its text (its kind's icon or its key in words, the value, ×), marks the joiners (`jet-q-join`; dotted `jet-q-offer` for an or between words), the brackets, the piece being typed and a date that does not read; it waits while an input method composes. The chips are atomic ranges, so the editor's own motion keys (in its keymap: ← → with ⇧, ⌥ or Ctrl by word, ⌘ and Home/End to the ends) step over one as one character. Copying takes the text under them, as written. ⌫ right after a chip (or a space past it) selects it, a second ⌫ turns it back into its text being typed, ⌘⌫ or its × removes it with its joiner (`removing` in `src/query/edit.ts`): these are the modal's `Scope` keys, acting on the editor.
- An edit you make (typing, a paste, a cut, ⌫, undo or redo, an input method) calls the window's `edited` handler once the editor has drawn it, from the editor's `dispatchTransactions`, so the handler may write the box again. Text the window writes carries an annotation and is not heard, as an input's value set by a script fires no `input` event; it also starts undo again from that text, as an input does.
- A caret you move (keys or the pointer, the editor's `select` events) calls `moved` when the selection's start moved, which lists the piece the caret is in again (the old box listened to clicks and the arrow keys' key-up for the same). A click in the box (`clicked`) gives it the keys back from help. The keys that reach the box (`keydown`) and its sideways scroll (`scrolled`) come through the same events; while help has the keys, a caret move lists nothing (← → switch its tabs).
- One line: a transaction filter turns a line break inside pasted or typed text into a space and drops the ones it ends with, which is what a text input does, so ↵ writes nothing.
- The editor's own keymap holds undo and redo (from `historyKeymap`; not its selection undo) and the motion keys above. Undo is by runs, as in a text field: typing next to typing, or deleting next to deleting, within the history's half second, is one step. The page labels every change it makes as typing (`input.type`), ⌫ and ⌥⌫ too, so `joinToEvent` compares what the edit did (put text in, or took it out) with the typing or deleting before it, kept in a field (`lastEdit`); a caret move, a pause, typing over a selection or an edit of another kind starts the next, a paste is a step of its own, and an input method's composing stays one step. With a step per key, the history's hundred steps held only the last hundred keys. Edit ▸ Undo in Obsidian's menu reaches the same history (the page's `historyUndo` input). Undoing a deletion selects the text it brings back, as the input did. Every other key stays in the modal's `Scope`: Obsidian runs it before the editor sees the key, and a handler that takes a key stops it there (a key it leaves goes on to the editor, as it went on to the input).
- The editor turns a phone keyboard's autocorrect and capitals off, as code editors want; the box turns them back on, as a text input has them.
- What is placed over the text (the value list, a misspelt key's underline, a scope chip's card) is placed with `coordsAtPos` in the editor's measure (`place`), so no layout is read between edits; this replaces the canvas that measured text widths. The chips, the tints, the dotted joiners and a Suggest name's dashed outline are the editor's own decorations, in the text.

`@codemirror/state`, `@codemirror/view` and `@codemirror/commands` come from Obsidian at run time, so the version that runs is the one Obsidian ships, not the one in `package.json`. Every API the box uses is in CodeMirror 6.0, except `dispatchTransactions` (view 6.17), `domEventObservers` (6.19), the history's `joinToEvent` (commands 6.2) and the line-boundary motion commands (in the commands package Obsidian 1.8 ships, tried there); Obsidian 1.8 (`minAppVersion`) ships view 6.36.

#### Theming

The window uses Obsidian's variables (appendix) and defines two of its own, `--jet-mark-bg` and `--jet-mark-fg`. Themes style `mark` only inside rendered notes, and some pair an opaque highlight with dark text, so Jet's marks in the normal text colour were unreadable in one popular dark theme. `themeMark()` (`src/modal/theme-mark.ts`) builds a hidden `.markdown-rendered` host with a `mark` in it, reads its computed `background-color` and `color`, removes the host, and caches the answer. `onOpen` sets the two properties on the modal element (`setCssProps`). `main.ts` calls `forgetThemeMark` on the workspace `css-change` event, so the next open measures again. When nothing is measured (no styles yet) the CSS fallbacks apply: `var(--jet-mark-bg, var(--text-highlight-bg))` and `var(--jet-mark-fg, var(--text-normal))`. The preview's marks (`.jet-pmark`) use the same pair.

#### Accessibility, as far as it exists

The box (the editor's content element) is a `combobox` (`aria-controls="jet-list"`, `aria-autocomplete="list"`, `aria-expanded="true"`, `aria-activedescendant` set by `select`, `aria-label` its placeholder, so it is named as the input was), the list a `listbox`, result rows `option`s with `aria-selected`, and headers, notices and the scopes row have `role` removed. Icon buttons carry `aria-label`s; the keys appear in the labels (`Sort (⌘⇧S)` on macOS, `Sort (Ctrl+Shift+S)` elsewhere). All navigation is by keyboard. There is no `aria-live` region, so a screen reader is not told when results arrive or how many there are. See the limitations.


#### Help for the search syntax and the tip

`ModalHost.help` holds what help needs from Jet: `property()` (a property key your notes use, picked by `pickProperty` from the keys `FilterSets` already holds, `held()`, never worked out again), `known(key)` for the tip, `scopes()`, `tip()` (the setting) and `tab`, the tab last used, kept on `JetHost` while Obsidian runs. `InNoteHost` has none, so search in this note has no help, no tip and no hint for them.

| Piece | What it does |
|---|---|
| `help/syntax.ts` | The tabs (`HELP_TABS`), each tab's rows as data (what you type, what it inserts, the chip it makes, what it keeps) and the Keys tab's groups (`KEY_GROUPS`). Only syntax this version reads has a row: a later feature adds rows, not code. The property row and the scope rows are made from `HelpFacts` |
| `HelpControl` | One per window. Makes the pane, and adds help's own keys (→ and the digits) to the window's `Scope`, at help's first opening, and the tip line at the first tip, and holds who has the keys (`keys`): help on opening and on a press in it, the box again after a letter, Backspace or a click there. Tries a row (`tryExample`: the example at the caret, a space after it unless it is still open, like `status:`, written as the window writes the box, so undo does not take it back, then the search) and closes help after Try where it covers the list |
| `HelpPane` | Draws help in the preview's slot (`.is-helping` on the window), or in the list's place with *‹ Results* when the preview is off or the window narrow. Only the tab shown is drawn; a row's chip is drawn by `drawChip` (`box-chips.ts`), read from the example by Jet's own parser, so it is the chip the box makes |
| `TipLine` | One muted line inserted before the hint strip, given the piece the window read (`pieceAt`, once per keystroke, shared with the value list). The keystroke only notes the box. In a piece of syntax it sets one timer (`TIP_PAUSE_MS`, 250 ms), cleared by the next keystroke, so nothing is drawn for the tip while you type. Once typing pauses, the line is drawn when the results are on screen (`WhenDrawn`, `src/modal/when-drawn.ts`): after the frame that draws the list's last change, in the window's idle time, for the box as it is then. Each change of the list while it waits (`JetModal.paint` → `HelpControl.painted`) starts the wait over, so a search's later answers are drawn first; it waits 150 ms at most. One wait however many keystrokes come first. A plain word is told apart first (`mayTip`): there, as when the box is emptied or the tip is turned off, the timer is cleared and a tip that shows goes once the list is on screen, with no pause; while none shows, nothing is asked for. While typing goes on, a draw only takes down a tip about another piece (its piece no longer starts where the tip's does, or begins with another letter), so a tip never stays for a piece the box has left. The window's closing clears the timer and cancels any wait. Another piece is looked up (`tipAt`); its words are drawn in place (`Words`): while their kinds stay the same, as when a value is typed on, only the words that changed are written, into the same text nodes. The visible words are hidden from screen readers; a status line beside them, made empty with the first tip and never hidden, reads the tip out politely when it is new: another piece, or other words than the values in bold. It says nothing in the draw it is made in; every draw comes after a frame, so in the next one it has been drawn, and a screen reader knows it is there before it speaks. The line takes its height from the list's view, so no row moves. Its words are laid out in a box of their own (`.jet-tip-in`: contained, sized by the line, and a block in a block, as Chromium never lays a flex item out apart from its container), and the status line is placed and contained, so a change of either is laid out inside it, not with the window's column |
| `help/tip.ts` | `tipAt`: one table of what each kind of piece does (`SAYS`), for `-word`, a phrase, `or`, `and`/`or` between scopes, the filter keys, a property your notes have and `date>`/`date<`. A date (`edited:`, `created:`, `date:`, `date>`, `date<`) is read with the box's own reader (`readPieces`, over the piece and at most the eight words a date takes after it), so the tip reads it as the box does, and is said in its chip's words (`whenLabel`: *notes edited in the past 3 weeks*, *notes made since Jan 2026*); a date still being typed, or a value that is no date, keeps its key's own tip (for `date:`, the property's, or none when your notes lack the key). `mayTip` says whether a piece can have a tip at all, from its first letters; `tipAt` asks it first |

**The key.** Help is the action `help` in `KEY_ACTIONS`, a tap of Control by default (6.9). A tap is read by the plugin's existing key watch in `main.ts`, which feeds the same events to the double tap and to a `OneTap`, and calls `JetModal.tapped(key)` while the window is shown; the window's `Scope` never sees it. A tap of the double tap's key is left to the double tap. A key with modifiers (⌘/) is registered with `reg` as any other.

**Keys while help has them.** 1–4 and ← → switch tabs, ↑ ↓ (and Ctrl-N/P) move through the rows, Enter (or `open` and a plain Enter, when Open is moved off it) tries a row, Esc closes help. The Command-K panel takes the keys while it is open, and opening help closes the value list. Explain and help share the preview's slot: opening one closes the other.

**What it costs.** Nothing is made at Obsidian start. When the window opens, only the Help hint at the end of the key hints is made; help's pane, its text and its own keys wait for its first opening, the tip's status line and the tip line for a first tip. Help is drawn from fixed text and your key settings in the frame it opens; a tab switch draws that tab. The Help hint is kept from one keystroke to the next (`HelpControl.entry` gives the same hint back, `HintBar.set(keys, last)` keeps its element), and only its words change. The tip adds no reading of the text per keystroke: the window reads the piece at the caret once, for the value list and the tip. Only a date's tip, once typing pauses, reads the piece and at most the words a date takes after it, with the box's reader. The keystroke writes nothing for the tip: it notes the box and sets one timer; only once typing pauses is the tip looked up and drawn, once the results are on screen and the window is idle, so while you type the tip adds nothing at all, and it adds nothing to the frames that draw the results. Drawn in a task right after the keystroke instead, its few changes made those frames miss their moment now and then. On a plain word, the piece most typed, the tip costs a look at the piece's first letters, sets no timer and changes nothing on the page. A change of its words is laid out inside the tip's own box, and what its status line reads out inside that line, not with the window's column. It is looked up again only when the piece changes, in place or in text (a phrase is read across the whole text, a date over the words after its piece), and then only the words that changed are written; the same tip writes nothing and reads nothing out again.

### 6.8 Excerpts, preview and in-note search

All three put the typed words on the user's own text, and all three use the same matcher, `src/excerpt/excerpt.ts`.

#### One regular expression per query

`cutExcerpt(text, terms, opts)` finds the line with the most of the typed words and cuts about 160 characters (`WIDTH`) around the hit. The design is in the file header: one regular expression for all of a query's terms runs over the raw note. There is no normalized copy of the note and no expression per term.

| Decision | Reason |
|---|---|
| One expression for all terms (`termsSource` in `src/excerpt/fold.ts`) | One scan finds every hit of every word, in text order. Twenty rows is twenty scans, not twenty times the number of words |
| No normalized copy of the note | A normalized copy is an allocation the size of the note on every row, and it needs an offset map back to the raw text for highlighting. Case lives in the pattern's character classes, accents in a second pattern only when the note holds accented letters |
| Each letter of a term is a class of the raw characters that fold to it | The classes come from the analyzer's own `normalize`, so an excerpt finds what the index stored. `é` and `E` and `É` match `e`; `ß` matches `ss` |
| A pattern with accents only for a note that holds some, and shared by the rows | A class with every possible variant defeats V8's quick checks and scans 3 to 15 times slower. Most notes have none: one static scan (`LATIN_FOLDS`, or `MAY_FOLD` for other scripts) says whether a note holds variants of the terms' letters, and a note without them gets the case-only pattern. A note with them gets the term set's one pattern with accents: its classes admit every variant of the terms up to Latin Extended-B, and each further block of 128 characters once a note needs it. A class holding a letter the note lacks finds the same in it, so only what changes the pattern's shape tells two such patterns apart: whether the note holds marks, and which letter pairs its characters make one unit (`ß` for the `ss` of `press`, `ü` for a `ue`; `pairsOf`). One pattern per note's own mix of accents compiled a prefix's dozens of completions again for nearly every row: 23 patterns for 24 rows held one keystroke for 55 to 74 ms at 15,000 notes. Katakana is a variant too: the index reads it as hiragana, so `MAY_FOLD` holds it, and a note written in katakana alone is marked as one with a kanji in it |
| No `\p{...}` classes in the patterns | They take about 1 ms each to compile |
| Pattern cache | `CACHE_SIZE` (16) term sets, each with up to `VARIANT_PATTERNS` (8) variant patterns, least recently used dropped first. A query's rows share the compiled pattern |

The accent and case folding is shared with the index by construction: both call the same `normalize`. A hit must start a word (`startsWord`: the start, after a separator, a camelCase hump, a letter-digit boundary) and is marked to the end of that word part (`wordEnd`), which matches the index's idea of a word. Chinese, Japanese, Korean and the scripts without spaces match anywhere (`isFree`). Arabic matches with its article (`afterArticle`).

Steps in `cutExcerpt`:

1. If the note holds decomposed Hangul, half-width kana, ligatures, or Arabic and Hebrew presentation forms (`NEEDS_COMPOSE`), it is composed to NFKC with a way back to raw offsets (`composed`, cached per note text, so the check runs once per note for every keystroke). Most notes cost one `test`.
2. The scan is limited to `SCAN_LIMIT` (256 KB) and starts after the frontmatter (`frontmatterEnd`).
3. Hits are collected until `MORE_CAP` (99, plus one) places are found, or `HIT_LIMIT` (1000) hits. A place is what `markedRanges` marks: hits that overlap are one place, so a Chinese or Japanese word, found as overlapping pairs (インスタント: イン, ンス…), counts once, as the preview counts it. The hit limit stops a run that keeps spelling the word (哈 written thousands of times, for 哈哈), one place that grows by a pair at every character. The first `GROUPED` (64) hits are told apart by word: a word as typed counts fully, a form of it (`cat` for `category`) counts half unless it is the word still being typed.
4. The best anchor is chosen among the first `ANCHORS` (30) hits: the one whose line, within half a width of it, holds the most distinct words. Ties go to the first. (Comparing every pair of up to 100 hits was replaced by this, d0561df.)
5. A long line is only looked at `REACH` (4) widths either side of the hit, because a whole note can be one line.
6. `simplify` removes Markdown noise for display (list markers, `[[a|b]]` to `b`, emphasis marks) unless the hit sits inside the removed part. `cutWindow` picks the window without cutting a character cluster (`clusterStart`, `clusterEnd`). Marks are shifted to match.

The result is `{ text, marks, line, more, offset }`: `more`, the other places, feeds the `+N more` label, and `offset` is where the hit is in the note, which the preview and the open action use.

`Search.excerpts()` calls this for at most `EXCERPT_ROWS` (24) rows that can show one, in parallel, from `vault.cachedRead`. It blanks a first heading that only repeats the note's name (`withoutTitleLine`), so the excerpt says something. It passes the engine's expanded terms as `terms` and the words as typed as `exact`; the last word counts as being typed unless the text ends with a space. If a note has no hit in its body, the note's property values are tried and the property's key becomes a reason on the row. The excerpts arrive as a second paint of the same rows.

`markedRanges` (same file) returns the words `cutExcerpt` marks, everywhere in a text and joined where they overlap, from the same hit loop (`eachHit`): the same terms, `whole` and `typing` mark the same words. The drawn PDF page uses it. `findHits` is `markedRanges` without the word being typed, capped at 1000, for the preview and the in-note list, so the preview marks what the list's line marks. A word in a script written without spaces (Chinese, Japanese, Korean, Thai and the like) is found as overlapping pairs (`東京都` as `東京` and `京都`); joined, they are one hit over the whole word, so the preview's count and Ctrl / ⌘ + G step word by word, not pair by pair. The same word twice in a row (`東京東京`) is two hits. `hasPhrase` uses the same machinery for the phrase check.

#### The preview

`Preview` (`src/preview/preview.ts`) shows the selected note: breadcrumb, title, a few properties (`PROPS`: type, status, project, area, created, date, tags), and the section around the hit, rendered by Obsidian, with every hit marked and ticked on a rail.

A file row is shown by `Preview.showFile` instead. Nothing of the file is read for its text: its pages that hold the words are chips, and one page's text comes from the files index (`docs:excerpts` with a width of about 1,600 characters, and the row's terms), with the words marked. A PDF's page comes as a line for each line of it that holds the words, in page order, one under another in the page's box (it keeps line breaks): `cutHitLines` takes the lines `markedRanges` marks, past a frontmatter block as `cutExcerpt` skips it, and cuts each with `cutExcerpt`, at most one for each 160 characters of the width (10), about 1,600 characters in all, fewer lines each getting a longer share. So the text shows fewer places than the drawn page marks when more than 10 lines hold the words, and a long line shows only the part around its best hit. Any other file's page is the one line around its best hit. For a PDF, its page is drawn above the text by Obsidian's own PDF.js (`loadPdfJs`, `src/preview/file-picture.ts`) once the selection has rested 150 ms more, for files up to 64 MB; an image is shown as the picture. The words are marked on the drawn page from its text as PDF.js gives it (`markBoxes`). That text comes in runs, often of a letter or a few (one per kerning step), so the runs are first joined into lines, read as the index reads a page:

- runs side by side on one baseline make a line, in the direction of its first run with letters; a run without letters (a space, a quote mark, digits) stays in the line round it;
- a gap between two runs over 0.12 of the text's size is a space (0.18 in right-to-left text);
- right to left, the runs are read from the right end of the line, and digits and Latin within it from left to right;
- a run drawn twice in place (bold made that way) counts once.

The words marked are the ones the row's line marks: the page's lines go to `markedRanges` with the row's terms (the words the search found, either-or chips included), `whole`, and the word still being typed (`typingWord` in `src/engine/query.ts`, of the text the search ran with, as the files index takes it for the line). So `lava` marks *lava* and not *lavar*, but for the word being typed. Each word marked gets one box over its letters, across the runs it is in. The window's preview key holds the terms and that word, so the page is marked again when they change.

How it is driven:

1. `JetModal.select` calls `schedulePreview()`. The selection must rest for `PREVIEW_REST_MS` (80) before anything renders, so holding an arrow key renders nothing until it stops.
2. The timer builds a key from the path, the terms, the offset and the answer line (`previewKey`). If the pane already shows that note with that key, nothing happens. Typing on with the same note selected changes the terms, so the key changes and the note is drawn again with the new marks.
3. `Preview.show` increments a `token`, reads the text with `cachedRead`, and asks `sectionAround` for the part to render.
4. `sectionAround` (`src/preview/section.ts`) returns from the heading the hit sits under to the next heading of the same or a higher level, capped at `PREVIEW_CAP` (8000 characters, ending at a line end). With no hit in the text (a note found by its title, a heading or a property) it renders from the top of the body, because the section would end at the first heading, often right after the properties, and show an empty pane. Headings inside fenced code are not headings; fences are found once per note.
5. The section is rendered with `MarkdownRenderer.render` into an element that is not on the page, then swapped in with `replaceWith`. After each `await`, `token` is compared and a stale render is dropped.
6. `mark()` walks the rendered text nodes, wraps hits (50 per text node, 300 in all) in `mark.jet-pmark`, reads every mark's `offsetTop` first, and only then draws the ticks. `step(1)` selects the first.

Why rendering is off the page. Obsidian reads styles while it renders a note. Each of those reads on the live page forces a layout. Stepping through results with the preview on dropped 4 to 8 frames per run (frames over 25 ms, in a test vault with 40 plugins). Rendering in a detached element and swapping it in brought that to 0 to 1 frames. The same commit fixed the second cause, in `mark()`: drawing a tick right after reading each mark's position made the page lay out once per hit (up to 300). Reading all positions first, then writing, took that step from 353 ms to 43 ms over eight notes (33b0d07). Both fixes are held by `test/preview-ticks.test.ts`.

Why a child component per render. `MarkdownRenderer.render` takes a `Component` that owns whatever the renderer attaches while it works (embeds, event handlers, post-processors): Obsidian's contract is that unloading the component releases them. `Preview` makes a fresh `Component` for every note, calls `load()`, and calls `unload()` when the selection changes, when the pane is cleared, and on destroy. A single long-lived component would collect the leftovers of every note the user had arrowed through. If rendering throws, the pane shows the section as plain text in a `pre` (`jet-plain`), with a console warning.

`clear()` also empties the title, path and properties, so nothing of the last note is left to act on after the selection moves to a row that is not a note (no results, a "Create" row).

#### Search in this note

`InNoteHost` (`src/innote.ts`) implements the same `ModalHost`, so it uses the same window. It is opened by the command "Search in this note" or from the Command-K actions.

| Behaviour | Detail |
|---|---|
| The text comes from `view.editor.getValue()`, not from the vault | A note's unsaved edits are searched. Obsidian saves after a pause, so a read from the vault (the cached read the other lists use) could miss what was typed a second ago |
| Per line | Each line is matched with `findHits(line, words, { limit: 1000 })`. A line is ranked by how many of the typed words it holds, then by position (`matched` desc, then line). A pair of such a script counts if a hit holds it anywhere, as one hit spans a word's pairs. 20 marks are shown per line, but words are counted over all hits |
| One letter or punctuation | `tokenize` gives no words, so the text is searched as typed, case aside, because one note is small enough |
| Cap | `MAX_LINES` (100) rows, with an info notice saying "The first N of M lines" |
| No text | The note's headings, from the metadata cache |
| Rows | Each row is a line cut to about `WIDTH` (140) characters around its first hit, never inside a character (`clusterStart`, `clusterEnd`); the row carries `at: { line, ch, len }` |
| Open | In the source editor: after the modal has closed and the editor has the focus back, select the match and scroll it into view. In Reading view: `setEphemeralState({ line })` |
| Differences | `sortable = false` (no sort control: one note has one order), `previewOn()` is false and the preview key does nothing, no create or insert-link |

### 6.9 Keys and the double-tap

#### One source for every key

`src/keys/keymap.ts` is pure (it only imports a type from Obsidian). `KEY_ACTIONS` is a list of `{ id, what, key, desktop? }`: 23 actions (two of them Files', one desktop-only), each with a default combination. `keyMap(custom)` overlays the user's saved combinations on the defaults, and returns a complete `KeyMap`. Three consumers read it and nothing else decides a key:

| Consumer | How it uses the map |
|---|---|
| `JetModal.keys()` | `reg(action, fn)` registers `this.k[action]` on the modal's `Scope`, so a rebound key runs there and the default no longer does |
| Every hint in the window | `lab(action)` writes the combination as the platform does (`comboLabel`): symbols joined to the key on macOS (`⌘⇧S`), words joined by `+` elsewhere (`Ctrl+Shift+S`). The footer, the banner, the preview buttons' tooltips, the Command-K panel, the suggestion cards and the header controls all call it, so they follow the user's keys |
| `JetHost.hints` | The same `lab`, from `keyMap(settings.keys)` |

The modal reads the map once per opening (`this.k`, from `host.keys()`), so the hints cannot differ from the bindings inside one window. Moving the list (arrows, Page Up/Down, Ctrl-N and Ctrl-P), Escape, Backspace, Left and the Alt-arrows (scroll the preview) are not in the map: `FIXED` lists them and `refusal` refuses them.

Platform handling: on macOS `Mod` is Command, and `Ctrl` is a separate key. Elsewhere Obsidian maps `Mod` to Ctrl, so `norm` folds `Ctrl` into `Mod` for comparison and display (the same key is shown once). `setMac` is called once by `main.ts` from Obsidian's `Platform`, and so is `setDesktop`: on a phone or tablet `keyActions()` leaves out the desktop-only action (Open in a new window), so the settings neither list it nor check it for clashes. `window` and `background` are registered after every other key: on a key saved earlier for another action, that action runs, and `keyRuns` keeps their hint and their key label in the Command-K panel off. The default for `copyPath` is a getter for this reason: `Mod+Ctrl+C` on macOS would be plain Ctrl+C elsewhere, so it is `Mod+Alt+C` there.

#### Remapping

The settings page records a key by listening to `keydown` in capture mode on the window and turning the event into a combination with `comboOf`. It reads letters and digits by their physical place (`event.code`), so Option-L is L and not the character the layout produces. Before saving, `refusal(map, action, combo)` returns a reason or `null`. A key is refused when:

| Reason | Check |
|---|---|
| Jet keeps it | It is in `FIXED` |
| It would type text | No Mod, Ctrl, Meta or Alt, and not Enter, Tab or a function key |
| macOS types a character for it | Option with a letter (Option-L is a symbol), where the window would never see the key |
| Enter or Tab alone belongs to another action | Only `open` may take Enter alone, only `accept` may take Tab alone: the lists in the window need them |
| Another action has it | Named in the message |
| A tap of a modifier alone | Only `help` takes one, and only of Control, Alt or Shift; not of the key whose double tap opens Jet (`doubleTap`, the setting) |

Only keys that differ from the default are saved (`sameCombo` deletes the entry). `validKeys` in `src/data.ts` drops saved entries for unknown actions or with unknown modifiers when the data is loaded, so a hand-edited `data.json` cannot break the window. `clashes(map)` reports two actions on one key (an old saved key meeting a newer default), and the settings page says so. One special case, `systemCopy`: when an action is on Mod+C, the registered handler lets the system copy through while text is selected in the box or the preview.

If `open` is moved off Enter, the modal also registers a plain Enter that only runs the Command-K panel action, takes a value from the list or tries help's row.

#### A tap of one modifier

Help's key can be a tap: Control, Alt or Shift pressed and let go on its own. It is kept as a combination with no modifiers whose key is the modifier's name (`{ mods: [], key: "Control" }`; `isTap`, `tapOf`). `OneTap` (`src/keys/tap.ts`) is pure, like `DoubleTap`: a tap is the key down then up within `shiftInterval`, with no other key, no other modifier, no key repeat and no mouse press between, so ⌃1 and ⌃-click are no tap. The settings page records one with its own `OneTap` on `keyup`, for the help row only. `tapClash` reports a help tap that meets a double tap chosen since: the double tap wins, and help opens only from the hint strip until one of them changes.

#### The number keys

*Open the first nine results* is not in `KEY_ACTIONS`: it is nine keys that share one modifier, off by default. `src/keys/nth.ts` is pure. It keeps the choice with the other keys, under the id `openNth` (`NTH`), as the modifier with `1`; `validKeys` accepts that id. `nthMod(keys)` reads the modifier back, or `null`: not set, or not one Jet makes (⌃, ⌘ or ⌥ on macOS; Ctrl, which is `Mod` there, or Alt elsewhere; Shift with a digit types a character).

| Piece | What it does |
|---|---|
| `nthPress` | The settings page records the modifier with it: a modifier pressed alone stands for it with 1, a digit is read by its place |
| `nthRefusal(map, combo)` | Refuses a press that is not one of those modifiers, then runs `refusal(map, null, …)` for each of the nine, so a key Jet keeps or another action has is named |
| `nthTaken(keys, combo)` | While the number keys are set, another action moved onto one of the nine is refused, and an old saved key that meets them is reported as a clash |
| `nthNote` | With `Mod`, the setting says that Jet's window takes ⌘1–9 (Ctrl+1–9 elsewhere), which are Obsidian's tab keys, while it is open |

`JetHost.keys()` adds `nth`, the modifier or `null`; `InNoteHost` always gives `null`, so search in this note has none. With a modifier, `JetModal` makes an `NthRows` (`src/modal/nth-rows.ts`) on its list:

* **Keys.** It registers the nine on the modal's `Scope`. A press opens row `at(n)` with `choose("default", i)`, the path Enter takes, without moving the selection. It does nothing while the Command-K panel or a value list is open, or while a composition is going on, and lets the key through to the explanation's find box.
* **Counting.** The rows counted are the result rows (`item` entries) at least half in view, from the top, nine at most. The Files line at the top of the list is `pinned`: what scrolls under it is out of view. The first row in view is found by halving the range, as the rows are in order.
* **Numbers.** Each counted row's `.jet-l2` gets `data-nth` (`⌃3`); the stylesheet draws it as a keycap at the end of the line (`::after`), with `+N more` and *Already open* kept beside it. A phone shows none, as it shows no hints; the keys still work there with a keyboard.
* **When it counts.** Rows drawn again are numbered at once from the last count, with nothing read, so the numbers come in the frame that draws the rows. After that frame, when the window is idle (`requestIdleCallback`, 150 ms at the latest), it reads the rows' places in one pass and writes only the numbers that changed. A scroll is counted once it has stopped (no scroll for 90 ms), a change of size through a `ResizeObserver`, and the banner coming or going on its own. A new search starts from the top. A key press counts first, so it opens what is in view at that moment.
* **The hint.** `⌃1–9 Open 1–9`, after Open's hint (and Background's, when it shows), except while a value list is open.

#### The double-tap detector

`DoubleTap` (`src/shift.ts`) is pure: the plugin feeds it key events with their `timeStamp`, and `keyup` returns `true` when a double tap completes. The key is `settings.tapKey` (Shift, Control, Alt, Meta, or off; default Shift) and the interval is `settings.shiftInterval` (default 350 ms, valid range 150 to 1000 in `normalizeData`).

| Rule | Code |
|---|---|
| A tap is the key down then up with nothing between | `downAt` is set on a non-repeat `keydown` of the tapped key |
| A held key is not a tap | `keyup` is clean only if `now - downAt < interval` |
| Key repeat is not a tap | A repeat `keydown` of the tapped key sets `dirty` |
| Any other key cancels the pair | A `keydown` of another key sets `dirty`, clears `downAt` and `lastTapAt`, so Shift with a letter never counts |
| The pair is measured between the two key-ups | The second clean tap fires if `now - lastTapAt <= interval` |
| A mouse press between taps cancels | `cancel()`, called from a capture `mousedown` listener: Shift-click to extend a selection is not a double tap |
| Losing the window's focus forgets a half tap | `reset()`, called on the window's `blur` |

`main.ts` (`listen()`) attaches `keydown`, `keyup`, `mousedown` listeners in capture mode on the main document and on every pop-out window that has a leaf (found with `iterateAllLeaves` and refreshed on `layout-change`), plus `blur` on the window. A closed pop-out is let go of at once. When the detector fires, Jet checks that the key is not off and that no other plugin already owns the same double tap (`tapOwnedElsewhere` in `src/internals.ts`; if one does, that plugin's binding decides what the tap opens), then calls `open()`. Doubleshift owns a key only when one of its shortcuts on that key runs a command that is registered; a shortcut whose command is gone runs nothing, so the tap stays Jet's.

A second double tap while the window is open does something else. With a scope on, it widens the search to the whole vault; again, it puts the scope back (`JetModal.widen`). With nothing to widen, the search you typed stays (a bug fixed in 91f4429).

### 6.10 Search by meaning

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/arch-meaning-dark.png">
  <img alt="Search by meaning. The confirm step leads to the install, which writes the model file. On the first question the feeder loads the model into the router, which holds the vectors and the answer ranking and saves vectors to IndexedDB. Search sends nearest and answers requests to the router." src="assets/arch-meaning-light.png">
</picture>

Search by meaning is opt-in. It finds notes that say the same thing in other words ("how do I stop my basil dying" finds a note about watering and cold nights). It runs on the device, with no neural network and no WASM: the model is a table of vectors, and a text's vector is an average of table rows. `src/meaning/` holds the model, the install flow, the note vectors, the settings-side controller and the question rule. With Files on, a second switch, *Find files by meaning*, gives the same model to the doc worker for block vectors of each page (6.16).

#### The model

| Item | Value | Where |
|---|---|---|
| Id | `potion-base-8M` (Model2Vec, a static model) | `MODEL.id` in `model.ts` |
| Source | `minishlab/potion-base-8M` on Hugging Face, MIT licence | `MODEL.repo`, `MODEL.licence` |
| Revision | one pinned commit hash | `MODEL.revision` |
| Files | `model.safetensors` and `tokenizer.json`, each with a pinned SHA-256 | `MODEL.files` |
| Download | about 31 MB (`MODEL.downloadMB`), told to you before anything is fetched | `meaning-settings.ts` |
| Vector size | 256 numbers per word piece (`MODEL.dims`) | `model.ts` |
| Text read per note | 512 pieces at most (`MODEL.maxTokens`) | `embed` in `model.ts` |
| Tokenizer | BERT uncased WordPiece, 100 characters per word at most, written in `tokenizer.ts` to match Hugging Face's normalizer | `tokenizer.ts` |
| Kept as | one packed file `meaning-potion-base-8M.bin` in the plugin's own folder (`manifest.dir`) | `MODEL_FILE` in `install.ts` |

The packed file is Jet's, not Hugging Face's. `packModel` writes a 24-byte header (magic `JETM`, version 1, dims, rows, the unknown-piece id, the vocabulary's byte length), the vocabulary as newline-joined text padded to 4 bytes, one float32 scale per row, then the table as int8. Each row's scale is its largest absolute value divided by 127. `unpackModel` rejects a wrong magic or version and a truncated file ("the Jet meaning model file is incomplete") instead of throwing a raw `RangeError`. `packModel` reads F32 or F16 tables and refuses any other dtype. Measured while writing this document with `bench/meaning-memory.spec.ts`: the packed file is 7.9 MB for 29,528 pieces, and the unpacked model holds 9.6 MB in memory. A test (`test/meaning.test.ts`) asserts it stays under 8.5 MB when the model is on the machine.

#### The install flow

```mermaid
sequenceDiagram
    autonumber
    participant U as you
    participant T as settings tab
    participant C as MeaningConfirm
    participant M as Meaning controller
    participant H as Hugging Face
    participant D as plugin folder
    participant F as Feeder and worker

    U->>T: turn on Search by meaning
    T->>C: open the confirm (nothing fetched yet)
    U->>C: Download, or Use files
    C->>M: install(files?)
    alt Download
        M->>H: requestUrl GET model.safetensors at the pinned revision
        M->>H: requestUrl GET tokenizer.json at the pinned revision
    else Use files
        Note over M: the two files you picked, no network
    end
    M->>M: SHA-256 of each file against MODEL.files
    M->>M: packModel (int8)
    M->>D: writeBinary meaning-potion-base-8M.bin
    M->>M: data.meaningModel = {id, bytes}, save at once
    M->>F: meaningChanged(true)
    F->>F: model to the worker, then vectors in batches
```

The sequence shows opt-in install, from the toggle to the first vectors. Three things are worth knowing:

- **Nothing is fetched before the confirm.** `setControlValue("meaning")` opens `MeaningConfirm` when the model is not installed. The confirm names the model, the size, the source and "Checked against its SHA-256, pinned in Jet's code".
- **The hash is checked before packing.** `install` in `install.ts` hashes each file with `crypto.subtle.digest` and throws "is not the expected file (its checksum differs); nothing was installed" on a mismatch. A page of HTML served by a proxy, or a changed upstream file, never reaches `packModel`. The pinned revision in the URL means a later commit upstream cannot change what Jet fetches.
- **"Use files" is the no-network path.** The same `install` runs on files read from a file picker, with the same hash check. This is the only way to get the model on a machine that must stay offline.

`Meaning.install` saves the record immediately (`save` in `main.ts` cancels the debounce and calls `saveData`). Removal does the same. A debounced save here once let "installed" survive a quit with no file behind it (see the defects list).

#### How a note's vector is made

`docText` in `doc.ts` builds the text, and `embed` in `model.ts` turns it into a vector. The text is the title (file name without `.md`), the aliases joined by commas, the `summary:` property if there is one, the headings joined by ". ", then the first 2,000 characters (`BODY`) of the body as plain text (code fences dropped, links reduced to their shown text, HTML tags and Markdown marks removed). A static model averages its pieces, so more text would only blur the average.

`embed` tokenizes to at most 512 pieces, skips unknown pieces, sums the int8 rows times their scales, and normalizes to unit length. It returns `null` when no piece is known. `Vectors.set` then stores the unit vector as int8 (each number times 127, rounded and clamped to ±127). A note whose text has no known piece is stored as "embedded, no vector" so it is not read again at every start, and it is never returned as near.

#### Storage beside the index

Vectors live in the worker (`Vectors` in `vectors.ts`, held by `Router`). They are saved with the index, in the same per-vault IndexedDB database (`jet-search/<vaultId>`), object store `index`, under the key `vectors`. The saved shape is `{model, dim, paths[], mtimes[], data}` where `data` is one Int8Array of `paths.length * dim` bytes. `Router.save` writes them only when `Vectors.dirty` is true. On `meaning:load` the worker reads them, ignores them if the model id or dimension differs, and drops vectors of notes the index no longer has. A vector that cannot be read is logged and made again. In memory the vectors take about 1.2 MB for 1,500 notes and 8.7 MB for 15,000 (`bench/meaning-memory.spec.ts`).

#### The flat scan

`Vectors.nearest` loops over every note, takes the dot product of the question's unit vector with the stored int8 vector, divides by 127, sorts, and keeps the top `k` (50 from `Search`). `allow` is the scope or filter set. There is no approximate index. Measured while writing this document: median 0.37 ms and 95th percentile 0.84 ms at 1,500 notes; median 3.9 ms at 15,000. The question is embedded with a cap of 64 pieces (`nearest` in `router.ts`).

#### When the model loads, and when vectors are made

The model is not read at start, and not when the worker opens. The first question of a session calls `Feeder.ensureMeaning`: it reads the packed file, sends it to the worker (`meaning:load`, transferred, not copied), and starts `embedMissing` in the background. Two questions in quick succession share one load (`meaningLoading`). `embedMissing` asks the worker which notes lack a vector or hold an older one (`meaning:missing`, newest first), reads them in batches of 100, and sends `meaning:embed`. It waits while the document is hidden (`whenVisible`), and stops when `meaningGen` changes (meaning turned off or on again meanwhile). Word search never waits for vectors: a reopened index is ready before every note has one (`test/qa-meaning.test.ts`).

#### How "reads like a question" is decided

`isQuestion` in `question.ts` is pure. All of these must hold:

| Test | Detail |
|---|---|
| At least 3 words that contain a letter | `plainWords` splits on spaces and keeps tokens with a letter |
| No quote mark | A quoted phrase asks for words |
| No filter piece | `#x`, `@x`, or `key:value` with a key of letters. `10:30` and `https://...` are words, not filters |
| Ends with `?` or starts with a question word | `STARTS`: how, why, what, when, where, who, which, does, did, can, should, is, are, was, were, do. Only the leading letters of the first word count, so "what's" is "what" and "Will Smith" is a name |

`isLongSearch` is the opt-in rule: six words (`LONG_WORDS`) with letters, no quote, no filter piece. The word lists are English. A question in another language is searched by words unless it ends in `?` (see limitations).

#### How meaning results join word results

They do not share a score. Words and meaning are two lists, tied together by note path.

- **Mode.** `meaningState` in `jet-modal.ts` picks words, meaning or both for each search. A question follows the setting `questionShows` (default `both`). A long search, when `meaningLong` is on, is at least meaning. `⌘J` or the header switch overrides it for this search. A question searched by words is offered meaning in the header.
- **Both.** `Search.list` starts `byMeaning` beside the word search, and the modal paints the two together. `layoutBoth` in `modal/both.ts` shows them as `bothLayout` says: `groups` (words, then notes only meaning found, with "also by meaning" on notes in both), `first` (found both ways, then words, then meaning), or `ranked` (one list, the best of each taking turns, each note once). Groups show `BOTH_SHOWN` (5) rows before a "more" row.
- **Rank fusion exists in one place only**: `fuseOrders` in `answers.ts` (reciprocal rank fusion, k 60) mixes the answers re-rank with meaning's order for a topic question (section 6.11).
- **Meaning rows** carry `badge: "by meaning"` and, as their excerpt, the line with most of the question's content words, else the note's first line of prose (`firstLine`). No note is read by the worker.

#### What stays disabled until the model is installed

`Meaning.available()` is `settings.meaning && meaningModel !== null`. While it is false: the ⌘J switch and header switch are not drawn, `meaningState` returns words, a question is never offered meaning, the answers re-rank does not run (it needs `meaning.on`), and the settings card shows only the toggle. `getControlValue("meaning")` is also false when no model is installed, so a synced `settings.meaning: true` without a file reads as off.

#### Failure handling

| Failure | What happens | Test |
|---|---|---|
| Checksum differs | `install` throws before packing; the confirm shows the message; nothing is written | no test (`install.ts` has no unit test) |
| HTTP status other than 200 | "Downloading X failed (HTTP n)" in the confirm | none |
| Confirm closed (Esc) during a download | The install goes on; its real outcome is reported and turns meaning on | `qa-meaning.test.ts` |
| Model file gone (deleted, or `data.json` synced from another device) | `feeder.meaningModel` and `meaningCheck` set `meaningModel = null`, save, and the settings say so. Words carry on | `meaning.test.ts` ("a record whose file went..."), `qa-meaning.test.ts` |
| Model file unreadable (truncated, old format, sync conflict) | `loadMeaning` catches the worker's error, `onMeaningBroken` removes the file, sets `meaning` false, shows a Notice. The word index opens as usual | `qa-data.test.ts`, `qa-meaning.test.ts` |
| Worker stopped while loading | Not blamed on the model: the error is rethrown, nothing is deleted | no test |
| Off, then on, quickly | `meaningGen` makes a late load or embed batch drop itself | `qa-meaning.test.ts` |
| Remove while the worker sleeps | `forgetOnOpen` deletes the saved vectors when the worker next opens | `qa-meaning.test.ts` |
| Nothing near | The list shows "Nothing near ..." and a "Try instead" row that searches the same words | no test |

### 6.11 Answers

Answers re-rank the notes that words and meaning already found, by the single line that best answers a question, and show that line. Nothing is stored: no line cache, no extra model, no index. The setting is `answers` (default on, labelled "experiment" in the settings tab). The code is `src/answers/answers.ts` (pure scoring), `show.ts` (how a line is drawn), `Router.answers` and `Router.answerPool` (the worker side) and `Search.answers` (the main-thread side).

#### Step by step

1. **When it runs.** In `Search.list`: meaning is on for this search (meaning or both), the search is not "title only", `settings.answers` is on, and `isQuestion(text)` holds. A long non-question never gets answers.
2. **Wait for a pause.** `Search.answers` waits `ANSWER_PAUSE_MS` (250 ms). If the text changed meanwhile it stops. A question typed on is not re-ranked at every key.
3. **Make sure the index and model are there** (`feeder.ensure`, `feeder.ensureMeaning`).
4. **Pool** (`answers:pool`). The worker takes `ANSWER_POOL` (50) notes by the question's content words and 50 by meaning (`Vectors.nearest`). The word side joins the content words and queries with `any: true`, so a note with some of the words counts, not only notes with all. Scope or filter limits (`allow`) apply to both.
5. **Read the notes.** The main thread reads each pooled note with `cachedRead` and finds where the body starts (the end of the front matter), so properties are not lines. Each candidate is tagged `words`, `meaning` or `both`.
6. **Re-rank** (`answers:rank`, `rankAnswers`), in the worker:
   - `contentTerms` drops small words (`STOP`) and keeps the rest as the index reads them. No content words: candidates come back in their first order with score 0.
   - **Rarity.** The worker gives the index's document count and each word's document frequency (`engine.docFreq`, word forms included). A word's weight is `ln(1 + N / (1 + df))`: a word found in few notes counts for more.
   - **Lines.** `linesOf` reads list items, table rows and sentences (paragraphs over `LONG_LINE`, 400 characters, are cut at sentence ends), each with its heading and offset. Fenced code, table rule rows and lines under `MIN_LINE` (12) are skipped.
   - **Line score** (`scorer.line`). For each question word: found in the line, full weight; only in the line's heading, `TUNING.heading` (0.5) of it; only in the note's name or folders, `TUNING.context` (0.5). A line needs a word of its own or under its heading. The sum is multiplied by `0.5 + 0.5 * (found / terms)`, so lines that hold most of the question win. A line that is only links is multiplied by `TUNING.link` (0.5): it points at the answer, it is not one.
   - **Kind of answer asked.** `answerShapes` reads the question: a share or rate wants a `%`; "how long", latency or delay wants a time unit; size or memory wants bytes; "how often" wants "every" or "per"; "slower/cheaper" wants a factor or percentage; "how many" wants a number; cost, price, paid or budget wants money (`MONEY`: currency signs, euros, dollars); "won/chose/decided" wants a decision word; "who" wants an owner word or a capitalised two-word name; "when" or "deadline" wants a date. A line with the exact shape is multiplied by `TUNING.shape` (2). Otherwise `answerKind` (number, who, when, why) and a looser test multiply by `TUNING.kind` (1.15).
   - **Closeness.** The worker embeds the question (64 pieces) and each note's top `SIMILAR_LINES` (3) lines (96 pieces) in one call and takes the dot product. Each line's score is multiplied by `1 + TUNING.closeness * closeness` (closeness 0.6, floored at 0). Without a model, this step is skipped.
   - **Title as a line.** The note's title is scored as a line without shape, times `TUNING.title` (0.8). If no line beats it, the result has `line: null` and the title is the answer.
   - **Ties.** A small prior (`0.02 * (n - i) / n`) keeps the first order for ties.
   - **Slices.** After every `SLICE` (8) notes the worker pauses (`pause`), so a query typed meanwhile is answered between slices. A queued newer search ends the re-rank as stale.
7. **The order shown** (`answerOrder`). If the first result's `cover` is at least `SURE_COVER` (0.8) or the question asks for a fact (`answerKind` is not null), the order is the lines'. Otherwise it is the lines' order fused with meaning's order (`fuseOrders`), because meaning reads a topic well.
8. **Paint.** `Search.answers` builds an "Answers" list. Each row has the line as its excerpt (`answerExcerpt`: about 180 characters around the first figure, the question's counted word forms marked, the answer's figures coloured) and a meter. The meter is the line's score over the first row's: close at 0.95 or more, fair at 0.85 or more, loose below (`closeness` in `show.ts`). Once answers paint, the earlier lists stop painting.

#### What is stored

Nothing. `rankAnswers` keeps no cache between questions: a line cache held megabytes and bought no speed once lines were read by substring search. The pool, the lines and the scores live for one question. The only saved item is the setting `answers`.

### 6.12 Scopes

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/arch-scopes-dark.png">
  <img alt="Scopes. A snapshot of the vault feeds the generator, whose proposals the review step turns into scopes saved in data.json. A watcher re-runs the generator when the vault changes. The keeper holds each scope's members and sends them to the worker as allow lists; the box's reader says which scopes the search's text names." src="assets/arch-scopes-light.png">
</picture>

A scope is a named set of notes. It is defined by rules, stored in `data.json`, and held as a set of paths in memory (main thread and worker). Named in the search's text, it is a piece of the search, as a filter is.

#### Rule types and the model (`scopes/model.ts`)

| Rule | Shape | Matches (`matches` in `members.ts`) |
|---|---|---|
| `folder` | `{kind, path}` | The folder and its subfolders (`path` starts with `<path>/`) |
| `property` with `target` | `{kind, key, target}` | The frontmatter link under `key` resolves to the note `target`. `[[X]]`, `[[Folder/X]]` and `[[X\|alias]]` are the same member |
| `property` with `value` | `{kind, key, value}` | A value equal after `fold` (case, accents, emoji, `-` `_` `.` as spaces) |
| `tag` | `{kind, tag}` | The tag and its nested tags, case-insensitive |

A scope also has an id (`scopeId`, FNV-1a of the lower-cased name plus the first rule), aliases, a `kind` label, `combine` (`any` or `all`), a `mode` (`default`, `suggest`, `auto`, `in-only`) and `source` (`generated` or `manual`). Generated scopes keep `origins` (where they were found), `generated` (the rules generation gave them) and `offered` (the siblings offered beside them). Generating again uses those three to tell its own work from your edits. `normalizeScopes` drops unknown fields and bad rules, makes ids unique and fills defaults. `withModes` resolves `default` to the "every scope" setting and is not cached, because settings edit scopes in place.

#### The generator (`scopes/generate.ts`)

`generate(snapshot)` is pure and deterministic: the same snapshot gives the same proposals. The snapshot (`snapshot.ts`) is every file path, each note's facts (path, properties, resolved frontmatter links, tags) and the vault's settings that describe it. `snapshot-obsidian.ts` builds it from the metadata cache and the config folder without reading any note; `bench/vault-snapshot.spec.ts` builds it from files on disk for tests. The steps follow the code:

1. **Masks.** Excluded paths, `.trash`, the templates folder, the attachments folder, then by shape: a folder with at least 3 files, at least 80% not notes and fewer than 5 notes is attachments; a folder where at least half of its notes (and at least 2) hold `{{date}}`-style placeholders is templates.
2. **Flags.** Folders to look through: *periods* (years, `YYYY-MM`, quarters, weeks, month names from `Intl` in the vault's locales) when at least 80% of the siblings are periods; *sequences* ("Week 1", "Week 2", "A", "B", small or nearly consecutive numbers; course codes like CS 110 are topics); *repeated subfolders* (the same name under 3 siblings, or half of at least 4); Johnny.Decimal ids.
3. **Johnny.Decimal.** At least 2 areas named `10-19 Name`, with at least 70% of their categories (`11 Name`) in range: areas and categories become proposals, both ticked.
4. **Containers.** A folder with at least 2 children that each hold at least 5 notes and together at least half of the folder's notes. Each child becomes a proposal (signal `container-folder`). Children whose notes are mostly date-named never count. The inbox and the daily-notes folder are not containers, and as children they start unticked, like archive-named folders.
5. **Properties.** Link keys (80% of values are links): one proposal per target with at least 3 notes (at least 10 and at most 20 when the values are spread thin, unticked). Plain keys: few, short, repeated values (at most 50 distinct values, at most one per two notes, on average at least 3 notes per value). Not sorting keys: system keys, typed number/date/checkbox, journal fields on date-named notes, keys with several values per note, URLs, yes/no.
6. **Tag hierarchies.** A root with at least 2 children used on at least `support(N)` notes. `support(N)` is `max(10, min(ceil(0.05 N), 100))`.
7. **Flat tags** join a group of the same name; alone they never make a scope.
8. **Facet test.** Values that partition notes and recur across many topics are kinds of notes (meetings, status), not topics. It judges within one set of sibling topics at a time (breadth at least 0.3, or a median of at least 5 values per topic). Two plain values that split the notes are offered unticked ("may be a state").
9. **Merge by agreement** (union-find). A folder, a link and a tag with the same name become one scope; two link keys to one note become one; a link joins a folder when it points to the folder's own note; groups sharing at least 80% of the smaller set and a Jaccard of 0.5 merge. Never two folders, never two of one origin.
10. **Levels.** Containers can nest (Projects, then Projects/Cobalt). A container whose children agree with another signal is primary; one with agreement below it defers to that level; otherwise the shallowest container on its branch is primary, and all below a primary one are not. Folders off the chosen level are proposed but unticked ("a level below or above the main one").
11. **Name, count, tick.** The name is the folder note's, else the head group's; a note named the way many folders name theirs (like `index` or `README`) names its folder instead. Numbering, emoji, stamps and Notion ids are stripped into aliases (`stripName`). A proposal starts ticked unless `untick` has a reason: fewer than `TICK` (5) notes, an archive, the inbox, a number-only name, a name over 60 characters, a wrong level.

Proposals carry `origins` as `{signal, at, key, v}` with signals `johnny-decimal`, `container-folder`, `link-property`, `category-property`, `tag-hierarchy`, `flat-tag`. The fixture check `test/scopes-generate.test.ts` runs the generator on eight generated vault shapes and compares the ticked proposals, their rules and their member counts with each vault's `expected.json`.

#### Members and the keeper (`keeper.ts`)

`ScopeKeeper` holds each scope's member paths on the main thread.

- **First pass.** `ensure()` runs once, when the modal opens (one tick after paint) or the scopes page draws counts. It calls `members()` over the notes searched (`SearchedNotes.notes()`: a note in a folder left out is in no scope) and the metadata cache. No note is read.
- **One-note recheck.** `changed(file)` recomputes `inScope` for that note in every scope, updates the set, and sends `scope:delta {add, remove}` to the worker only when something changed. `renamed` moves the path and rechecks (a folder rule may stop matching). `deleted` drops it.
- **Worker copy.** The worker keeps its own `Map<scopeId, Set<path>>` (`scope:set`, `scope:delta`), used as the `allow` set for queries and answers. It also follows `rename` and `delete` itself. A scope id the worker does not know matches nothing, never everything. The sets are not saved: when the worker (re)opens, `Feeder.onReady` calls `scopes.resend()`, which sends `scope:clear` and every set again.
- **Nothing while asleep.** `send` does nothing if the worker is not running. `ruleCount` counts every rule of every scope in one pass and caches it.

#### The review flow (`review.ts`, `settings/generate-page.ts`)

`review(proposals, scopes, notes)` compares a generation with your scopes by origin and returns items:

| State | Meaning | Ticked |
|---|---|---|
| `new` | A proposal with no scope of yours at its origin | As proposed, unless it was offered beside a scope you added and you did not keep it |
| `changed` | A generated scope gains a rule it did not have (or its folder was renamed: `dropRules` and `addRules`) | Yes |
| `gone` | A generated scope with no source and no note in it any more | No (removing is your call) |
| `unchanged` | Same rules | Counted only |
| `covered` | A scope of yours already has the name | No |

`applyReview` adds ticked new scopes, applies ticked changes (a rule you removed is never put back: `generated` remembers what generation gave), and removes ticked gone ones. Your edits to name, aliases, mode and rules are kept. A scope is "gone" only when no note is in it (`inScope` over the snapshot), not when it is no longer proposed. A gone and a new scope from the same pattern, each with a folder rule, are one renamed folder (`renames`).

The page is a settings page on Obsidian 1.13 and later and a dialog before (section 6.14). Nothing is saved until you press Add.

#### Noticing new scopes (`watcher.ts`)

`ScopeWatcher.changed()` is called on vault create, rename, delete, and on a metadata change only when a note's frontmatter or tags changed (main.ts compares a JSON shape per path). It does nothing if `scopesWhenNew` is `nothing` or no generated scope exists. It waits `max(QUIET_MS, last + GAP_MS - now)`: 5 seconds of quiet and at most one run a minute. `run()` takes a fresh snapshot, generates, reviews, and counts `new` items that are ticked. In `tell` mode it only sets `fresh` (the settings show "N new"). In `add` mode it also adds new members of a pattern you accepted (the main origin of one of your scopes, never a flat tag) and moved folders; a brand-new pattern always waits for review. The timers are `window.setTimeout`, cleared by `stop()` at unload. A test asserts it never runs before anything was generated (`test/scopes-watcher.test.ts`).

#### Ambiguity (`auto.ts`, `mentions`)

Auto reads a scope's name as the scope once a space follows it. That is wrong if the name is an everyday word. The worker op `mentions` returns how many notes hold all the name's words exactly (`engine.mentions`) and how many of them are in the scope. `ambiguity = (notes - inside) / max(1, members)`. Above `RISKY` (1) the scope's page warns "Careful with Auto: ... is written in N notes outside it". The choice stays yours. `JetSearchPlugin.measure` runs it on demand (waking the worker and loading the index if asleep), keeps the result per scope while its name is unchanged, and redraws the settings once when all requested scopes are measured.

#### A scope in the text (`query/scopes.ts`, `query/pieces.ts`)

A scope is read by the box's reader, as a filter is (6.13). The host makes the reader's context (`filters.reader()`): the scopes with their modes resolved (`withModes`) and the `scopeJoin` setting, keyed by the scopes' ids, names, aliases, kinds and modes and the setting, so the table is made once and again only when one of them changes. `scopeTable` folds each name once: names anywhere (not in-only scopes, not a number-only alias), their starts (`starts`, and `longer`, the names each start may still become), and the forms `in:` and `@` take (name, alias, "Name Kind").

- **Anywhere**, names match folded (case, accents, `-` `_` `.` as spaces), longest first (up to `MAX_NAME_WORDS`, 8), never inside quotes, never across a bracket. The longest name starting at a word takes its words, whatever its mode: none of them starts a piece or a joiner of its own. An Auto scope's name is a scope piece; a Suggest scope's name stays words and is listed in `Read.suggest` (the dashed mark, and ⇥).
- **After `in:` and `@`**, whatever the mode: quoted, the longest run of words naming a scope, or the start of exactly one name (`@cob`); a number-only alias ("2" from "2.Projects") only here.
- **A name waits** while the words typed after it, up to the caret, may still make a longer name (`cobalt re` for Cobalt Research, `@cobalt res`): those words are its, and it is not finished, as a date waits (`nameGrows`, `explicitGrows`). After `in:`, a kind is waited for only where several scopes share the name. So a chip shown while typing is the chip the search ends with.
- **A shared name** is every scope of it: the search runs in any of them, never "the biggest", so the same text always searches the same notes. ⇥ on its chip writes each in turn as `in:"Name Kind"` (6.13).

`scopeText` (`query/scope-text.ts`) is the one form Jet writes: `in:` and the scope's own name, quoted when it holds a space, a quote, a bracket or a colon, or when the words after it would be read as part of it; `"Name Kind"` for one of a shared name. It reads back as that scope.

### 6.13 Query syntax and filters

A typed string is read in two passes.

1. **The reader, in the box** (`src/query/`, below; kept by the box's editor field, `src/modal/box-read.ts`). It reads the whole text on every edit into tokens and a tree: words, filters, dates, scopes, `and`, `or` and brackets. The window searches what it reads (`planOf` in `src/query/plan.ts`, from `hostPlan`): the ranked words as the text, the filters, an and of either-or chips, and the scopes the whole search is in. A finished piece is searched and drawn as a chip in its place; the text stays as typed. A piece being typed (the caret at its end, after an edit typed there) is left out until it is finished. A finished date that does not read is said on the line and searched as the words it is made of, as text that reads as no filter is; only a search the engine cannot hold is said instead of run.
2. **The words go to the search.** `Search.list` sends them to Tier 0 (`namesQuery` in `search.ts`) and to the worker (`parseQuery` in `engine/query.ts`).

| Piece | Becomes | Notes |
|---|---|---|
| `word` | a word; the last word is also a prefix while typing | `lastIsPrefix` is false after a space or a closing quote |
| `"two words"` | a phrase | the worker over-fetches (`PHRASE_CHECK_LIMIT`) and `filterPhrases` keeps notes whose text holds it |
| `-word` | excluded word | `-status:draft` excludes the value `draft`, not the word "status" |
| `-北京大学` | a group | an excluded piece the analyzer cuts into several terms removes a note only when it has all of them |
| `#tag`, `tag:x`, `tags:x` | tag filter | nested tags count; inline ones too |
| `key:value` | property filter | only for a key your notes use (see below) |
| `path:Folder` | folder filter | the folder and what is inside, not a sibling that starts the same |
| `edited:7d`, `created:2w` | time window | units d, w, m (30 days), y (365). `edited:0d` stays text |
| `edited:last week`, `edited:5 weeks ago`, `created:2026-01..2026-03`, `created:Jan – Mar 2026`, `edited:before 14 Mar 2026` | date by calendar day | read by the reader only (below). Saved as `{ kind, when }`, `when` one word (`last-week`, `5w`, `2026-01..2026-03`), worked out again on every search; *this week* starts on the first day of the week of Obsidian's language, for notes and files alike. What a chip says reads back as that chip: a month by name with its year, short or long, any case (`Jan 2026`, `january 2026`, `14 Mar 2026`), and a range with the chip's en dash, the year said once (`Jan – Mar 2026`). The names are the chip's own list (`MONTH_NAMES` in `filters/dates.ts`), so the two never disagree; a name with no year (`march`) or in another language stays text |
| `date>YYYY-MM-DD`, `date<...` | date filter | the `date` property, else creation day |
| `links:[[X]]`, `has:link` | link filters | resolved to the note `X` opens |
| `in:Name`, `@name`, an Auto scope's name | a scope piece | read by the reader (6.12). At the top, where the search runs (`Where`); inside a choice, a filter of the choice, `{ kind: "scope", ids, name }` (below) |
| `title:only` | "Title only" | searches names alone: no worker, no headings, no meaning; a file is kept by its name |
| `kind:pdf`, `kind:files`, `kind:note` | kind filter | with Files on: one kind of file (`pdf`, `word`, `sheet`, `slides`, `ebook`, `image`, `text`, `canvas`, `mail`), every file, or notes only. A value that is not a kind stays a property or text |
| `ext:docx`, `ext:md` | extension filter | files with that extension; `ext:md` is notes |
| `line:`, `section:`, `block:`, `task:`, `/regex/` | Obsidian Search's own operators | Jet offers a row that hands the search to core Search |

**`key:value` is a filter only for a key the vault uses.** `FilterSets.known` looks up the keys found in every note's front matter (`propertyKeys`, lower-cased, computed once and invalidated on any vault change). `10:30` and `https://...` are therefore text. The built-in keys (`tag`, `tags`, `path`, `edited`, `created`, `links`, `has`, `title`) are always filters, and so are `kind:` and `ext:` with a value they know. Without this rule, a time or a URL would turn into a chip that matches nothing.

**Filters and files.** The notes' filters reach the notes worker as `allow` paths (below). File hits are filtered on the main thread instead, by `wantsOf` in `files/ui/session.ts`: `kind:` and `ext:` keep their files, `path:` and a scope's folder rules keep files under those folders, `edited:` and `created:` read the file's stat, and a tag, property, link or `date` filter leaves files out, since a file has none of those. When a filter or a scope is on, the doc worker is asked for 200 hits instead of 40, so 20 survive. The filters bar has a Kind menu with Files on: every file, each kind, then notes, with counts inside the scope and the other filters. Several `kind:` (or `ext:`) filters keep what any keeps, for files (`keepsFile`) and for notes (`oneKindEach` in `filters/either.ts`).

**`query.ts` against `filters/`.** `parseQuery` is the engine's, simple, and runs in the worker. It still reads `#tag` and `key:value` as their value word, which is what the search sees if a piece was not read as a filter. `filters/` is the filters' model: `filterOf` (which the reader's pieces use, through `keyFilter` and `bracketFilter`) and `findFilters` (help's rows and the tip at the caret), completion, labels, round-trip back to text (`filterText`), and the test `passes` for each kind. The two are kept apart so the index format does not need a field per property.

**How filters reach the worker.** They do not. The main thread works them out. `FilterSets.notes(filter)` makes one pass over the notes searched (`SearchedNotes.notes()`, the folders left out are not) with `passes` and caches the set by the filter's JSON (time windows by the hour too; a date in words by the span it keeps, worked out again when the day or the first day of the week changes). `Search.list` intersects every filter's set with the scope's members into `narrowed`, and sends it as the query's `allow` paths (without `scope`). Tier 0 gets the same set. The worker applies `allow` as a predicate while collecting hits. Filters with no text list the 50 newest matches (`FILTERED_LIST`), sorted before the cut so "oldest first" shows the oldest. A saved filter from a newer version, or one missing fields, is dropped by `validFilter` at load.

**The reader** (`src/query/`, pure; the box reads its text with it on every edit, the recent searches' rows are drawn with it, and the tip reads a date at the caret with it). It reads the whole text in one pass into tokens in text order and the tree they join into, from a context made once when the keys, scopes or settings change, so a keystroke never builds a table.

- `tokens.ts` cuts the text into words and brackets, quotes first; a link or a bracketed filter is one word, and so is what Obsidian's own operators take (`line:(tomatoes compost)`, to the `)` that closes the operator's `(`, or to the end while it is open) and a `/regex/`, brackets and spaces in them included. `wantsCoreSearch` is built from the same two patterns (`CORE_OPERATOR`, `CORE_REGEX`), so what the reader leaves whole is what is handed to Obsidian.
- `pieces.ts` finds the filters (`keyFilter` and `bracketFilter`, the same rules as `findFilters`), the dates and the scope names among the words, longest first, never across a bracket. `dates.ts` reads a date over the words typed after its key, up to eight (`between 14 Jan 2025 and 3 Mar 2026`), with the near misses that offer the form that reads (`older than 3 months` offers *over 3 months ago*, `from Jan 2026` offers *since Jan 2026*); a value is read past its first word only when that word can start a longer date, a month's name included, after `<` or `>` too (one map lookup); `scopes.ts` looks names up in a table made from the scopes. Spaces after a key's colon are nothing (`edited:   past 3 weeks` reads as `edited:past 3 weeks`), when the word after them can be a value (not a tag, a scope, a joiner or a filter of its own). After `date`, a date's first words make it a date; after `date:`, with its colon, so do `up` and a near miss's words, and any other value is the `date` property's. A date that does not read yet is being typed while each of its words, and each word typed after it up to the caret, may still be part of a date (`dates.ts`, `datey`): `between 14 Jan ` waits for the year instead of showing a miss, and a near miss waits too (`from 3 weeks`, then `ago`), with ⇥ offering its fix (`dateFixOf`). A date's words stop at a word that starts a piece of its own (a key and its colon, a tag, a scope, a link).
- `joins.ts` says how each `and` and `or` acts: inside brackets, or beside a filter, a scope or a group, it joins at once; between plain words only it stays a word and is offered (a miss counts as words); with nothing on one side it dangles.
- `tree.ts` joins the tokens, `and` closer than `or`; scopes side by side join as the setting says. A finished miss joins as a word (its words, a key's colon beside its value). A `(` still open reads to the end, as while it is typed; a `)` that closes no `(` is marked by `joins.ts` and left out (a joiner's sides are the tokens beyond it), and `read.ts` keeps the first (`stray`) for the line to say.
- `readout.ts` says how the search reads, for the line under the box (what must hold, a left-out word among it, then the words that only rank), and gives its words alone; `host-query.ts` maps the tree to the search (`HostQuery`): the ranked words, the scopes, the filters and an and of either-or chips. It says when it cannot: more words and choices than the engine holds (`too-many`), or a left-out word or Title only as part of a choice (`unsupported`). It never runs a different search instead. A search with no `or` and no brackets maps as it did before full boolean search.
- `normal.ts` turns each `or` of the tree into chips (below); `chip-notes.ts` works out on the main thread the notes each choice keeps and what goes to the worker.
- `edit.ts` is every edit the window makes in the text, pure: `removing` takes a piece out with the joiner that joined it (past a `)` that closes nothing, which goes with it) and brackets left around nothing, `adding` writes one at the end, `replacing` writes one in place of another, and `filtersOnly` writes the search's filters and scopes back as text with the words at the top left out (those that only rank, and a left-out `-word`), each part where it was typed (what Persist filters keeps: an `and` typed between two scopes stays written, an or of words that joined beside a bracket keeps its brackets, a quote left open is closed, and then an operator's bracket left open, `line:(a b`). For scopes: `naming` (⇥: `in:Name` in place of every Suggest name, as one change), `withoutScopes` (the scopes picked taken out, each as ⌘⌫ would, read again after each, given in the places of the first text), `scopesJoined` (the scopes the whole search is in, joined by `and`, or by `or` in brackets) and `topScopes`. `scope-keys.ts` builds the window's scope keys on them: the Switch removal, a scope written at the end, a shared name's next scope, Keep as a word, widen, and what the line says of them. `SearchBox.edit` takes several edits in the old text's places as one change and one undo step; the caret moves with the text.
- `plan.ts` turns a reading into the search the window runs (`planOf`): the words, the filters with each either-or chip one of them, and `where`, the scopes the whole search is in (`{ ids, all }`). A scope inside a choice becomes a filter of its own kind, `{ kind: "scope", ids, name }`, used only inside an either-or chip: `FilterSets.notes` gives the notes in any of its scopes from the keeper, `wantsOf` keeps a file under its folders, `filterLabel` says *in Name*, and `validFilter` rejects it (it is never saved). A shared name among scopes all of which a note must be in is a chip of its own, so `{ all }` never has to hold "A1 or A2".

**What ⇥ does** is one table, `TAB_ORDER` in `src/modal/tab-order.ts`; the first row that applies wins: the value list, the explain pane, a file's other pages, a date that nearly reads (its fix), the Suggest scopes' names in the text (`names`: `in:Name` in place of every one, as one undo step; with Switch on, the scopes the search was in go in the same change, ⇧⇥ the other way), brackets for an `or` between words, a key's fix, the next scope of a shared name (`cycle`: `in:Name`, then each `in:"Name Kind"`, then `in:Name`; ⇧⇥ back), and the open note's scope with nothing typed. A name is offered wherever it reads as words, inside brackets and on one side of an `or` too: written in place, `in:Name` means there what the grammar says. The rows for text a name may hold (the pages, the brackets, the key fix) give way to it, and it comes before the brackets, so `atlas or amber studio` makes two scopes joined by or, not brackets round words. Jet's scope writes are the only ones the Switch setting acts on; a scope typed, pasted or read by Auto never takes another out. The line under the box (`ReadoutLine`, `src/modal/readout-line.ts`) says the row ⇥ would take when it fixes or joins the text or writes scopes (*⇥ in Atlas or Amber Studio*, read from the text ⇥ would write; *⇥ Only Photography (Areas)*), ⌫ on a selected Auto scope's chip (*Keep as a word*, ⌘⌫ *Remove*) and ⇧⇧ after widening (*Back to Cooking*), and on its left how the search reads (`readout`), in icons, in words, or not at all (`settings.readout`). It is drawn again only for another reading, and then in place: each part keeps its node and only the words that changed are written, so a key typed changes one text node. What does not fit ends in an ellipsis that the page lays out; nothing is measured. Saying nothing on either side, it is marked `is-blank` and takes the window's own background, its height kept.

**Full boolean search.** A choice of an either-or chip is words that must all be in the note and the notes it is kept to; a note holds the choice when it has every word and is among those notes. The notes are the intersection of the choice's filters and scopes (a scope piece that names several scopes: any of them), worked out on the main thread as the filters' notes are (`choiceNotes`, from `FilterSets.notes` and the scopes' members). The tree is normalised to an and of such chips, the shape the engine's plan runs:

- `and` binds closer than `or`. Words at the top rank as before; words inside a group, or on one side of an `or`, are a choice's words, so the note must have them.
- An and inside a choice makes one choice of its parts: `(#home and kitchen) or #cobalt` is one chip of two choices. An or of scopes alone is one scope set.
- An or inside a choice is spread over the choices around it, whichever way makes fewer choices. Into one chip, each alternative multiplied out: `x or (a (b or c))` is *x*, *a b* or *a c*. Or into a chip for each way of taking one chip from every alternative: `x or ((a or b or c) (d or e or f))` is (*x* or *a* or *b* or *c*) and (*x* or *d* or *e* or *f*). Both counts are worked out before anything is made and kept below 33, so a spread that would pass the engine's limit stops there and the search is `too-many`; forty alternatives of `((a or b) (c or d))`, which spread into a chip for each way would make 2⁴⁰ chips, are answered at once.
- A chip of filters and scopes alone never goes to the worker: the notes any of its choices keeps narrow the search on the main thread, as a chip of filters always did. A chip with words goes to the worker beside the text, each choice as `{ text?, paths? }` (`EitherWire`).
- Groups of scopes that the old shape cannot hold (`in:atlas in:cobalt and in:nebula`, two groups of any) keep the single scopes as the search's scopes and make each group of any a chip of scopes.
- A chip with a choice that reads as no word (`&`, a letter alone) and keeps no notes is left out: that choice holds for every note, as such a word asks nothing at the top.
- Not run: `(a or -b)` (a choice of left-out words alone would hold for every note the words did not touch) and Title only inside a choice. Both are `unsupported`.

In the engine (`withEither`, `eitherPlan`, `rankChoices` in `jet-engine.ts`), a choice is `{ words, phrases?, set? }`: each word a bit of a 32-bit mask, its quoted phrases for the main thread's phrase check (`filterPhrases` keeps a note held by a choice only when it holds all of that choice's phrases), and its notes by their place in the query's sets. A choice holds when `(words & mask) === mask` and, with a set, the note is in it. A choice of words alone or of notes alone runs as before. The notes of a choice with words only mark notes its words already found (`withDocs`), so they bring no note into the list; a choice of notes alone still brings its notes (`setDocs`). `EITHER_MAX` (32) bounds both the words of the chips (a chip's word that is also a ranked word takes a bit too) and the choices; `host-query.ts` checks a search against the engine's own encoding and answers `too-many` rather than send one past it.

Measured with `npm run bench:reader` on searches of about 200 characters: with no scopes 6 to 9 µs to read one, with 12 or 100 scopes 9 to 20 µs (a search of scope names the most), 11 to 22 µs with its line and query; the context for 100 scopes takes about 0.35 ms, once per change of the scopes. A search of groups costs about 30 µs with its line and its search, since its ors are made into chips (`fits` reads each choice again as the engine will).

`npm run bench:choices -- demo-vault` times the engine on each shape of choice (median per search, on vaults made from the demo vault's lines):

| Shape | 1,000 notes | 10,000 notes |
|---|---|---|
| two words | 0.074 ms | 0.42 ms |
| a word, and a word or a word | 0.13 ms | 0.73 ms |
| a word, and a filter or a word | 0.091 ms | 0.61 ms |
| a word, and (a word and a filter's notes) or a word | 0.11 ms | 0.75 ms |
| a word, and (two words in a scope) or two words | 0.13 ms | 1.2 ms |
| `x or (a (b or c))`, spread into three choices | 0.12 ms | 1.0 ms |

The shapes the engine took before, timed with `--today` against the engine before full boolean search (six runs of each, in the order old, new, new, old): at 10,000 notes within 1 % (two words 0.40 against 0.40 ms, a word or a word 0.69 against 0.69, a filter or a word 0.58 against 0.58); at 1,000 notes two words alike, and a word or a word and a filter or a word 0.005 ms slower (0.111 against 0.116 ms and 0.086 against 0.091), a difference the worker's own time for the same chips in Obsidian did not show.

**Completion and the fix-it** (`filters/complete.ts`). `pieceAt` finds the piece at the caret; `wantOf` says what to list (tags, a key's values, keys, time windows, folders, scopes). After `created:` or `edited:` the windows that begin with what is typed are listed (`t` Today, `3` Past 30 days), so ⇥ and ↵ never put one in place of a date being typed; with none and no month form begun, the list closes. Once a value begins one month form, a muted line under them names it in a chip's words (`monthExample` in `filters/dates.ts`, so that the form finds notes: a bound's first letters give it with this month a year back, `s` *since Oct 2025* in October 2026; a month's first letters give its latest month that has begun, `ma` *Mar 2026*, `dec` *Dec 2025*; in quotes, where a space keeps the value going, a bound and a month's first letters, `"since j` *since Jan 2026*, where *after* takes a month that is over). A list showing only that line has nothing to choose (`choosing` in `modal/jet-modal.ts`): ↑ ↓, ↵, ⇥, Esc, the number keys and the footer are the box's. It is worked out whenever a date's value is typed, from the word after the colon: four bounds and twelve names compared by their first letters. `findFix` offers the nearest real key for an unknown one within two edits (`editDistance`), only for keys of 4 letters or more, never for `-key:`, never for Jet's own or Obsidian Search's keys, and only when `fixKeys` is on.

### 6.14 Settings and saved data

`src/data.ts` defines what `data.json` holds, and `normalizeData` is the only door into memory: every value is read field by field, so a wrong type, a missing field, or a hand edit falls back to the default. Unknown fields are dropped.

#### Saved fields

| Field | Type | Default | Meaning |
|---|---|---|---|
| `settings.tapKey` | `Shift`, `Control`, `Alt`, `Meta`, `off` | `Shift` | Key whose double tap opens Jet. Migrates `doubleShift` (false is `off`) |
| `settings.shiftInterval` | number 150 to 1000 | 350 | Most ms between two taps |
| `settings.keys` | map action id to `{mods, key}` | `{}` | Keys you changed, and `openNth`, the number keys' modifier with `1`. Unknown actions and bad mods are dropped |
| `settings.newTab` | boolean | false | Open in a new tab by default |
| `settings.switchTab` | boolean | true | Enter on a result already open in a tab, in the main area or a pop-out, brings that tab forward |
| `settings.preview` | boolean | true | Show the preview pane |
| `settings.excerpts` | boolean | true | Excerpt under text hits |
| `settings.exclude` | string[] | `[]` | Folders left out, as path prefixes written with `/` |
| `settings.stemming` | string[] | `["en"]` | Word-form languages |
| `settings.scopesWhenNew` | `tell`, `add`, `nothing` | `tell` | What the watcher does |
| `settings.scopeMode` | `suggest`, `auto`, `in-only` | `suggest` | Mode every scope follows by default |
| `settings.scopeAnother` | `add`, `switch` | `add` | A second scope joins or replaces |
| `settings.scopeJoin` | `any`, `all` | `any` | Several scopes in one search: the notes in any of them, or only those in all of them |
| `settings.meaning` | boolean | false | Search by meaning on |
| `settings.questionShows` | `both`, `meaning`, `words` | `both` | What a question shows. Migrates `meaningQuestions` (false is `words`) |
| `settings.bothLayout` | `groups`, `first`, `ranked` | `groups` | How both lists show |
| `settings.meaningLong` | boolean | false | Long searches go by meaning |
| `settings.answers` | boolean | true | Answers re-rank |
| `settings.readout` | `icons`, `text`, `none` | `icons` | How the line under the box says what the search reads as, and the chips' look with it |
| `settings.persistFilters` | boolean | false | Reopen with the last scope and filters |
| `settings.fixKeys` | boolean | true | Offer the key a misspelt one is close to |
| `settings.syntaxTip` | boolean | true | The tip above the key hints for the piece of search syntax at the caret |
| `settings.traceMinutes` | one of `TRACE_MINUTES` (5, 10, 15, 30, 60) | 15 | How long a trace runs: for the Record button, the command and the next start |
| `settings.traceNextStart` | boolean | false | Record a trace from the next Obsidian start. `onload` clears it and saves at once, so it records once |
| `settings.files` | boolean | false | Files on |
| `settings.filesLayout` | `block`, `list` | `block` | Files in their own block under the notes, or in one list with them (⌘L changes it for one window only) |
| `settings.filesMaxMB` | one of 50, 200, 1024, 2000 (the most Jet reads); a saved 5120 or 0 (5 GB and no limit, offered before) becomes 2000 | 200 | Skip files larger than |
| `settings.filesFamilies` | family id to boolean | `{}` | The file types read, by family (`pdf`, `office`, `ebook`, `text`, `canvas`, `mail`, `legacy`); a family left out keeps its default (the older formats are off) |
| `settings.filesTextExts` | string[] or null | null | The text and code extensions, when you changed them |
| `settings.filesSpeed` | `gently`, `balanced`, `fast` | `gently` | Extraction workers: 1, 2 or 3 |
| `settings.filesMeaning` | boolean | false | Find files by meaning (with search by meaning on) |
| `settings.filesOcr` | boolean | false | Search text in scans and images; on only after its confirm |
| `settings.filesOcrLangs` | string[] | `["en"]` | The languages scans and images are read in; English always |
| `settings.filesOcrPackBase` | URL or null | null | Not in the settings: where the OCR packs are downloaded from instead, for testing; the pins still apply |
| `settings.filesNever` | `{path, at}[]` | `[]` | Never index: their text is not read, their names stay searchable; follows a rename |
| `settings.filesHintOff` | boolean | false | The hint that files are not searched, dismissed for good |
| `settings.whatsNew` | boolean | true | Tell me what's new after an update: the row at the top of Jet's list |
| `settings.ranks` | `{pinned, notes, folders}`, each string[] | all empty | Notes and files pinned first, and notes and folders ranked lower, by path |
| `settings.ranksApply` | `every`, `best` | `every` | Pins and lower ranks in every order, or in Best match only |
| `settings.quick` | 4 slots, each an action id, `none` or null | `[null, null, null, null]` | The quick actions on the row under the pointer; null is Jet's default for the slot |
| `opened` | path to `[score, at]` | `{}` | Frecency: score decays with a 30-day half-life; at most `MAX_OPENED` (2000) paths kept |
| `searches` | string[] | `[]` | Recent searches, newest first, `MAX_SEARCHES` (10), each as written in the box, its scopes and filters in it |
| `searchesWritten` | `true` | `true` | The recent searches are as written; absent, an older version wrote them (see Migrations) |
| `indexedAt` | number or null | null | When this vault's index was first built. Null makes the first build start on its own |
| `scopes` | `Scope[]` | `[]` | See section 6.12 |
| `scopeUses` | id to count | `{}` | How often each scope was searched in and a note opened, each scope the search names once (empty-state order) |
| `last` | `{filters}` or null | null | Kept when `persistFilters` is on. `filters` is text as written in the box, scopes included, the ranking words left out; reopened as the box's text |
| `imported` | string[] | `[]` | Ids of setting imports already done, once each |
| `meaningModel` | `{id, bytes}` or null | null | The installed model's record |
| `whatsNewSeen` | `x.y.z` or null | null | The last version whose What's new was opened, or whose row was hidden |

#### Migrations

There is no version number in the file. Each migration is a rule inside `normalizeData` that reads an old field when the new one is absent, and the new field wins once saved:

- `doubleShift` (boolean) to `tapKey`. Tested in `test/keys.test.ts`.
- `meaningQuestions` (boolean) to `questionShows` (true is `both`, the new default; false is `words`). Tested in `test/keys-scopes-settings.test.ts`.
- `last` with its scopes apart (`scope`, `also`, `join`) to text: the scopes go in front of `filters`, as Jet writes them (`scopeText`; one of a shared name with its kind), joined by the word typed between them; joined by `or`, in brackets, so the filters still hold in any of them. A scope deleted since is left out. An old list of filters is written as text. Tested in `test/qa-data.test.ts`.
- `searches` without `searchesWritten`: a recent search an older version wrote as `in:A or in:B words` is put in brackets once, `(in:A or in:B) words`, so it still means the words in any of them; with `and`, or with no words, it reads the same and stays. Tested in `test/qa-data.test.ts`.
- Scope modes. Before "every scope" existed (`scopeMode` absent), Suggest was the default, so a scope on `suggest` is moved to `default` (`migrateModes`). If `scopeMode` is present, a scope on `suggest` was chosen and stays. Tested in `test/scopes-every-mode.test.ts`.

Because everything goes through `normalizeData`, a hand-edited or synced file cannot crash the plugin. The price is that a field this version does not know is dropped at the next save (see limitations).

Saves: `main.ts` has `save`, a debounce of one second that restarts on each call, flushed by `save.run()` at unload. The model install, removal and meaning switch save at once instead (`Meaning`'s `save` callback).

#### The settings tab (`settings-tab.ts`, `settings/`)

`JetSettingTab` draws its own interface on every Obsidian version: a header with live numbers, a search box over Jet's own settings, seven tabs, one card per feature. All values go through `getControlValue(key)` and `setControlValue(key, value)`, one place per setting, so the tests and the search box use the same path.

| Tab | Contents |
|---|---|
| Open & keys | Double-tap key and interval, new tab, the keys in the window (click a key, press another; refused keys say why), link to Obsidian's Hotkeys |
| Results | Excerpts, preview, persist filters, the key fix |
| Scopes | "every scope" mode, "when new ones appear", Generate, the list with Edit |
| Meaning | Toggle, question shows, both layout, long searches, answers, Notes (Rebuild), Model (Remove) |
| Files | Search files (the switch, which opens *Start reading your files?*), a row per file type, the size limit, where files appear, the speed; Find files by meaning; Search text in scans and images (its confirm, languages, progress, Pause); Skipped files; the Files index (state, size, Rebuild, Pause, Clear) |
| Index | State, notes, size, Rebuild, Clear |
| Advanced | Word-form languages, folders to leave out, Report issue (button Open), Trace (length, Record or Stop recording, "Also record the next start"), "Why is a note not found?" (button "Explain a search"), version and build id |

The search box filters cards by name first, then rows, and by description only if no name matches anywhere. The Index card is drawn from what is known now (`statusNow`) and never changes afterwards: a late text change made Obsidian 1.13 and later redraw a tab forever.

#### Pages on 1.13 and later, a dialog before

Editing a scope and the Generate review are settings sub-pages on Obsidian 1.13 and later, and dialogs before. One renderer draws each (`drawScopeEditor`, `GenerateView`). `openScopeEditor` and `openGenerate` do three checks before using a page: `obsidian.SettingPage` exists (read from the module object at call time, because extending a class that is absent on older versions would break Jet at load), the host says `canOpenPages()` (the private `app.setting.openPage` exists), and `openSettingPage` returns true. Any failure falls back to the dialog (`ScopeEditModal`, `GenerateModal`). The page saves each change as you edit; the dialog edits a copy with Save, Cancel and Delete. The test app has no `setting.openPage`, so most tests use the dialog; `test/scopes-page.test.ts` fakes `openPage` to cover the page path.

#### `internals.ts`: the private Obsidian APIs

Every access goes through one typed object with optional fields and `?.`, so a missing member returns a neutral value and never throws.

| API | Used for | Why guarded |
|---|---|---|
| `app.plugins.plugins`, `enabledPlugins` | Tell whether a plugin is on (one that owns a double tap) and read its shortcuts | Not in the public typings; absent means none is |
| `app.commands.commands` | Tell whether the command a Doubleshift shortcut runs is there; when it is not, the double tap is Jet's | Unreadable: any Doubleshift shortcut on the key counts |
| `app.appId` | The vault's id, the key of its index database | Falls back to the vault name |
| `app.setting.openPage`, `closePage` | Settings sub-pages (1.13+) | Missing before 1.13; the caller falls back to a dialog |
| `app.setting.open`, `openTabById`, `modalEl`, `activeTab` | Open Jet's tab at a page, walk navigable rows to a scope, filter Obsidian's Hotkeys tab | A missing member stops the walk where it is |
| `app.hotkeyManager.printHotkeyForCommand` | Show the key Obsidian gave a command | Wrapped in `try`; returns null |

### 6.15 Support: the report, Explain and the trace

Three things let a person, and a maintainer reading their bug report, see what Jet did without Jet sending anything anywhere: the **report** (the "Report issue" window), the **explanation** (why a note is, or is not, in a list) and the **trace** (a timed recording of what Jet did). They share one rule: they keep numbers, codes and counts, and a note name or a word of a search appears only when the person ticks a box.

#### What it is, and what it keeps

| Part | What it is | Does nothing until |
|---|---|---|
| The report | A window that shows, and copies, what Jet knows about itself as plain lines | the window is opened |
| The memory | Worker counters, the last 20 problems, the last 100 searches as numbers | something rare happens (a worker starts, an error is caught) or a search shows results |
| The trace | A ring of the last 500 events over a length of time the person chose | the person starts it |
| Explain | The facts behind a list, for the search and for one note | the explanation pane is opened |

All of it is in memory. Nothing here is written to disk except two settings (`traceMinutes`, `traceNextStart`), and all of it starts empty at each launch.

| Rule | Held by |
|---|---|
| An error is kept as a code, its class name and a place (`function:line:column` of Jet's own code), never its message, because a message can hold a note's path | `errorName` and `errorWhere` in `src/diag/error-facts.ts`; `test/diag.test.ts` ("keeps a problem as a code and an error name, never the message") |
| A search is kept as durations, counts and flags, never its words | `Recorder.add`; `test/diag-report.test.ts` ("holds numbers and names of stages only: never a word of a search") |
| A trace event is a kind, a time, four numbers, flags and a label that is a code of Jet's own | `Trace.add`; `test/trace-proof.test.ts` |
| The report names no note, folder, scope or plugin unless the person ticks it. A setting that holds paths or an address (exclude rules, pins, notes and folders ranked lower, Never index, text extensions, where OCR packs come from) is told as a count or a flag | `collect` reads names only behind `ReportOptions`; `test/diag-collect.test.ts` ("names no note, folder or scope, and no text from an error", "adds scope and plugin names only after their box is ticked, and takes them out again") |
| Every setting is in the report, or left out for a stated reason. Left out: `traceMinutes` and `traceNextStart`, which set up the next trace; the Trace section says what a trace recorded | `EVERY_SETTING` in `test/diag-collect.test.ts` ("says every setting, or is told why it leaves one out"): each setting of `DEFAULT_SETTINGS` has a value that must change the report, or the reason it is left out, so a new setting fails the test until it is added |
| An explanation shows `word#1`, `note#1` and `scope#1` in the report unless "Search text and note names" is ticked | `tagNames` in `src/explain/view.ts`; `test/explain-view.test.ts` ("what a report may hold"), `test/explainer.test.ts` |
| Jet sends nothing. The one way out is a link the browser opens | `openLink` in `src/diag/support-modal.ts`; no `fetch`, `requestUrl` or `window.open` in `src/diag/` (by reading); `test/diag-collect.test.ts` ("opens a bug report on GitHub with the sentence and the report filled in, and waits for the person to submit") |

Rule 5 (no network) still holds. "Open on GitHub" makes a link and clicks it, and Obsidian hands the address to the browser. Jet makes no request, and the person reads the form and presses Submit.

#### The files

| File | Owns |
|---|---|
| `src/diag/diag.ts` | `diag`: worker counters, the problems list, how the saved index opened; `fail`, `warned` and `noted`, the three ways an error is recorded |
| `src/diag/error-facts.ts` | `errorName`, `errorWhere`. Pure, so the worker uses them too |
| `src/diag/recorder.ts` | `recorder` (the last 100 searches), `FLAG`, `SEARCH_CHARS`, `wordCount` |
| `src/diag/trace.ts` | `trace` (the ring, `start`, `stop`, `list`, `onChange`), `KIND`, `OPENED`, `TRACE_MINUTES` |
| `src/diag/trace-report.ts` | `summarize`, `traceLines`, `timelineLines`: the Trace and Timeline lines of the report |
| `src/diag/trace-ui.ts` | `TraceIndicator` (the status bar line), `TraceBox` (the box in the window), `tell` (the notices) |
| `src/diag/collect.ts` | `collect(plugin, now, opts)`: reads the state Jet holds into a `Snapshot` |
| `src/diag/report.ts` | `Snapshot`, `ReportOptions`, `buildReport`, `layout`, `formatReport`, `formatForIssue`, `formatForGithub`. Pure |
| `src/diag/format.ts` | `num`, `plural`, `msText` |
| `src/diag/issue.ts` | `issueLink`, `issueFacts`, `URL_BUDGET`, `REPO_URL` |
| `src/diag/support-modal.ts` | `SupportModal`: the window, Copy and Open on GitHub |
| `src/explain/explainer.ts` | `Explainer.run`: asks the worker once and adds what only the main thread knows |
| `src/explain/view.ts` | `searchView`, `noteView`, `viewLines`, `Namer`, `tagNames`. Pure |
| `src/explain/recent.ts` | `recentOf`, `recentNote`: a scope's recent note, listed with nothing typed. Pure |
| `src/explain/filtered.ts` | `filtersAlone`, `filteredNote`: a note listed by filters alone, nothing typed (a file so listed says the same, `filteredView`). Pure |
| `src/explain/last.ts` | `keepExplained`, `keptExplained`: the explanation held for the report |
| `src/engine/explain.ts` | `explainWords`, `Kit` and the fact types. Pure, no Obsidian |
| `src/meaning/explain.ts` | `explainMeaning` |
| `src/modal/explain-pane.ts` | `ExplainPane`: the tabs and the drawing |
| `src/files/ui/explain-file.ts` | `listedView`, `missingView`, `fileLines`: Explain for a file. Pure |

`JetEngine.explain` (in `jet-engine.ts`) builds a `Kit` of the engine's own lookups and calls `explainWords`, so the explanation reads the index the way a query does. The two are kept apart: `query` does not know `explain` exists.

#### The report window

`SupportModal` (titled "Report issue") shows one text, the report, and what the person may add to it. Its pieces:

| Piece | What it does |
|---|---|
| "What happened" card | An optional sentence for the issue |
| The report | The text, with the labels coloured. A copy puts exactly this text on the clipboard, in plain form (`formatReport`) |
| "Add to the report" ticks | "Scope names", "Names of enabled plugins", "Search text and note names (in the explanation)". All off. A ticked item appears in the text at once |
| The trace box | Length, Record or Stop, "Also record the next start", and (once a trace has run) "Include the full timeline", which is on by default in the window |
| Buttons | Copy, and Open on GitHub |

The report is built in three steps, each in its own file. `collect` reads facts into a `Snapshot` (numbers, flags, codes, and names only behind a tick). `buildReport` turns it into sections of short lines, some marked as warnings. `layout` aligns a label column. The window and the copy both come from `layout`, so they cannot differ. The sections, in order: Jet Search, Obsidian, Device, Vault, Plugins, Appearance, Index, Worker, Searches, Explain (only when an explanation was kept), Trace and Timeline (only after a trace has run), Meaning, Scopes, Settings, Open Jet, Compatibility (only when an Obsidian feature Jet uses is missing) and Problems (only when something was caught).

`collect` looks at state Jet already holds. It does not wake the worker, read a note or send anything. The index's size and age come from the worker's last answer to `stats`; when the window opens with a running worker it asks once more (`refreshStats`) and draws again, and a sleeping worker is left asleep (the report then says "size and age not known yet"). Each tick, and each start or end of a trace while the window is open, collects again and redraws.

When the window is opened from the explanation pane (`added`), a line says the explanation is in the report, and the Explain lines are marked and scrolled into view.

#### The issue link and its budget

"Open on GitHub" builds a link to the repository's bug report form and opens it in the browser, with the form filled in. `issueLink` (`src/diag/issue.ts`) builds it with `URLSearchParams`: `template=bug_report.yml`, then the fields `versions` and `size` (short, from the report), then `what` (the person's sentence), then `support` (the report). `what` goes in first, and each of `what` and `support` goes in only while the whole link stays within `URL_BUDGET` (6,000 characters). GitHub answers a link up to 6,500 characters with a redirect and one from 7,000 with an error, so the budget keeps a margin.

The link is a real `<a href target="_blank">` that is clicked and removed (`openLink`), because `window.open` does nothing on desktop Obsidian and a clicked link is what Obsidian hands to the browser. For the link, the report goes in as `formatForIssue`: the text in a `text` code block, with the trace's timeline folded under a `<details>` block so the issue stays short.

| Outcome | What Jet does |
|---|---|
| The report fits | The link carries it. Notice: "GitHub is open with the report filled in. Press Submit when ready." |
| It does not fit | The link carries what fits. The rest (`formatForGithub`) is copied, with the sentence only if the link did not hold it, and a notice says to paste it into the Support info box |
| The clipboard is refused | The report is selected in the window and a notice says to press Ctrl/Cmd+C |

Jet posts nothing. The person reads the page and presses Submit. GitHub reads an issue form from the repository's default branch, so a change to `.github/ISSUE_TEMPLATE/bug_report.yml` reaches the link only once it is merged there. The form's ids are `what` (required), `support`, `versions`, `size` and `console`; the link fills the first four and `type: Bug` sets the issue type.

#### What Jet remembers: diag and the recorder

`diag` (`src/diag/diag.ts`) holds counters (`workerStarts`, `workerCrashes`, `sleeps`, `workerSince`), how the saved index opened last (`opened`: `loaded`, `none`, `format-changed` or `error`, with the format found, where it is kept and how long the open took), and `problems`. It is written only when something rare happens, never per keystroke.

A problem is a code, a level (`error` or `warn`), the error's class name, a place and a count. The same problem again in a row only raises the count, and only the last 20 are kept (`MAX_PROBLEMS`). Three functions record one: `fail` (prints as before and records an error), `warned` (prints a warning and records it) and `noted` (records a warning and prints nothing: an error passed over on purpose). Each call site names its own code (`search.words`, `index.open`, `note.open`, `explain.run`, `files.catch-up`, and so on), and a check reads the source to make sure a call sits in a catch or a rejection handler.

The worker cannot reach `diag`, so it tells the main thread. `tell` in `jet-worker.ts` posts `{ event: { code, level, error, where } }`, with the place prefixed `worker:`, and `JetClient` hands it to `diag.workerEvent`. The codes the worker raises are `index.read`, `index.save`, `index.damaged`, `index.clear`, `vectors.read` and `registry.update`. The main thread adds `worker.error` when the Worker itself fails (the message is cut to its class, `TypeError` and the like, and a line and column in the worker).

`recorder` (`src/diag/recorder.ts`) is the flight recorder. One search is a row of seven floats (total, index wait, worker, transit, prepare, excerpts, hits) and three small integers (flags, characters, words), in two typed arrays made on the first search and wrapping at 100 rows. `FLAG` has the bits: words, meaning, scoped, cold (the worker had to start), building, broken, rare and phrase. Only searches that show results are recorded, by the full-text and the meaning paths in `search.ts`; a title-only search never reaches the worker and is not recorded. A search a newer one replaced is only counted (`superseded`). `summary()` makes the median, the 95th percentile, the slowest search, the median of each stage, the counts by kind and flag and the last ten totals, when a report is asked for and never while searching.

#### The trace: the ring and its events

`trace` (`src/diag/trace.ts`) is off until `start(minutes)`. Starting makes the storage: a `Float64Array` of times, a `Uint8Array` of kinds, a `Uint16Array` of flags, a `Float32Array` of four numbers per event and an array of labels, all of 500 slots (`KEEP`). The next event overwrites the oldest (`n % KEEP`); `n` keeps counting, so the report can say that events were dropped. A boolean, `trace.on`, is true while recording, and every caller tests it before it makes the numbers of an event: `if (trace.on) trace.add(...)`. `add` tests it again, so a stray call is harmless.

| Kind | What the numbers hold | Made by |
|---|---|---|
| `start` | a: minutes asked | `Trace.start` |
| `stop` | a: 0 by the person, 1 time up, 2 Jet turned off | `Trace.stop` |
| `workerStart`, `workerStop`, `workerCrash`, `workerSleep` | none | `diag` (called by `JetClient` and `main.ts`) |
| `indexOpen` | a: ms; flags: how it opened (`OPENED`) | `Feeder.open` |
| `buildStart`, `buildEnd` | start: a notes; end: a ms, b notes | `Feeder.building_` |
| `changes` | a: ms, b: notes added or changed, c: notes removed; flags 1: the catch-up | `Feeder.catchUp` and `Feeder.flush` |
| `search` | a: total ms, b: index wait, c: worker, d: hits; flags: the recorder's flags, with the query's length in the high byte | `Recorder.add` |
| `problem` | flags 1: a warning; label: the code | `Diag.record` |
| `mark` | label: a step of start-up ("plugin loaded", "layout ready") | `main.ts` |

The length of a query is packed in the high byte of a search's flags (`SEARCH_CHARS`, 255 at most), so the timeline can show one row per keystroke as such. It is a number; no word of the query is kept. A label is always a code of Jet's own. Events are made where the numbers already exist, behind the `trace.on` test, so a trace that is off computes nothing.

`trace.ts` declares a local `window` type for `setTimeout` and `clearTimeout`, because the Node benchmark build has no DOM types. Its one timer is made in `start()`; nothing else in the file runs at load.

#### The trace: starting, stopping and being seen

| Way to start | What it does |
|---|---|
| Command "Start recording a trace" | `checkCallback`, offered only while no trace runs |
| Record in Settings, Advanced, Trace | Uses `traceMinutes` (the dropdown beside it sets it) |
| Record in the Trace box of the report window | The same, with its own length list |
| The Trace row in the search window's settings popover (`JetHost.traceRow`) | The same; it turns into Stop and says how long is left |
| "Also record the next start" (`traceNextStart`) | `onload` clears the flag, saves at once, starts the trace and adds a `plugin loaded` mark; `listen` adds `layout ready`. It records once |

The lengths are `TRACE_MINUTES` (5, 10, 15, 30 and 60 minutes), 15 by default. A trace ends by "Stop recording" (command, settings or box), when its time is up (the timer made in `start`) or when Jet is turned off (`trace.stop("unload")` in `onunload`). What it recorded stays until the next `start`, which forgets it.

While a trace runs, `main.ts` (through a listener it registers with `trace.onChange`) shows a status bar line, `TraceIndicator`: "Jet trace 12 min", with a blinking red dot, redrawn every 15 seconds. A click opens Report issue. A phone has no status bar, so the line is made on desktop only (`Platform.isMobile`); the trace itself runs anywhere. `tell` shows a notice when a trace starts and when it ends (not when Jet is turned off). The settings tab redraws. The dot holds still when the system asks for reduced motion.

#### The trace: what the report says

`summarize` and `traceLines` turn the events still held into the Trace section: whether it is recording or how it ended, how many events (and "the last 500 kept" when the ring wrapped), the searches (count, median, 95th percentile), the three slowest with where the time went, the worker's starts, sleeps and crashes, how the index opened, builds, the catch-up, the changes sent, and the latest ten problems by code and time. The counts are of the events still held, so after the ring wraps they cover those only.

Searches run as you type, so one query makes a search per keystroke. `placeSearches` counts searches less than 2 seconds apart (`QUERY_GAP_MS`) as one query, by time only, and the summary says so: "queries about N, searches less than 2 s apart counted as one".

`timelineLines` writes the Timeline: one line per event, newest 300 (`MAX_TIMELINE`), each with the time in the trace as `m:ss.mmm` (`h:mm:ss.mmm` past an hour), and each search with its query ("query 3 (2 of 5)") and its length in characters. The window shows it by default once a trace has run; "Include the full timeline" turns it off.

#### Explain: asking, and what answers

The pane is opened with ⌘⇧E (`toggleExplain`, key action `explain`), from "Explain this result" in the ⌘K list, from "Why?" on a nothing-found notice, by the command "Explain why a note is found" (`main.explainSearch()` opens the newest remembered search, then calls `explainNow()`), or by the button "Explain a search" in Settings, Advanced, "Why is a note not found?". With nothing typed and no filter there is nothing to explain, and nothing opens. The in-note window has none of this.

`ExplainPane` takes the place of the preview. It waits 120 ms after the last change in the list or the selection (`REST_MS`; no wait when it opens, a tab or the mode changes, or a note is picked), then asks `io.explain(note, mode)`. The window adds the search as it ran (`ranText`, `ranScope`, the filters, the sort, the note and the heading it is listed under), `JetHost.explain.run` adds the scope names and the sets of paths the scope and the filters keep, and `Explainer.run` does the rest:

1. `await ensure()`: the index is open (it opens it if the worker slept). In meaning mode, `ensureMeaning()` then loads the model, as a search by meaning does.
2. `client.explain({ mode, text, path, limit: 50, allow | scope })`. The worker op `explain` goes to `Router.explain`: in words mode to `JetEngine.explain`, which calls `explainWords`; in meaning mode to `explainMeaning`.
3. Back on the main thread, the facts only it knows are added: an exclude rule from the settings (`excluder`), whether the note is in the scope, whether the filters keep it, whether it holds a quoted phrase (`filterPhrases` over one `cachedRead`), the heading the window lists it under, and whether it is one of the scope's recents (`recentOf` in `src/explain/recent.ts`: a scope, `nothingTyped`, a listed row; one you opened, or one by its last edit, the way `scopeRecents` orders them).
4. `searchView` and `noteView` make the views.

An answer that arrives after a newer question is dropped (a token in the pane). A failure draws "Jet could not explain this search" and is recorded with `noted("explain.run")`.

| Tab | Shows |
|---|---|
| This note | The selected row. Absent when no row is selected |
| The search | The search alone: how each word was read, and the rule that decided what is listed |
| A note I expected | A box that suggests notes by name as you type (`JetHost.findNotes`: names with every word typed, names that start with the first word first, then the newest; up to 6, the number the pane draws). Arrows and Enter pick one; Esc clears the typed name first, then leaves the pane |

When the window shows both words and meaning, the pane has a "By words / By meaning" switch and follows the selected row's kind.

A `View` is `{ tone, head, detail, tables, notes, setup }`: a verdict in a sentence, the figures under it, and "How this search was set" (what, where, filters, order). A scope's recent note, listed with nothing typed, says so (`recentNote`): *Listed as a recent note in Health: one you opened.*, or *…, by its last edit.*, the scopes joined as the list takes them (*Health or Half Marathon*, *… and …*), then the order the recents come in. The recents are not ranked by the pins, so a pinned or lowered one says it keeps its place there, and where a search puts it (nothing is said where a search would not move it either: a scope inside the lowered folder, or *In Best match only* with another sort); an exclude rule or a note not indexed yet is said beside it. A note listed by filters alone, with no word and no chip with a word (`filtersAlone`), says the filters keep it (`filteredNote`): *Listed: this filter keeps it.*, the scope named beside them, then the order the list uses; a pin is said as in a search, an exclude rule or a note not indexed yet beside it. Title only on beside the filters lists the same notes, so `titleOnlyView` says the same on both tabs (`emptyBox` for the search), still without asking the index. A listed note is never left out for being new to the index: one listed by its name says it is not indexed yet, with no table of where each word is. A note that is not listed gets the first true reason, in this order: an exclude rule, not indexed yet (with how far the build is), outside the scope, dropped by the filters, a word the search excludes, listed under another heading (for example Titles), missing the quoted phrase, below the cut, none of the words, some of the words while other notes hold them all. The last answer, "not one of Jet's rules", points to Report issue. `view.ts`, `recent.ts` and `filtered.ts` are pure and hold all the wording, which is English.

With nothing typed and a scope or a filter on, the search tab says what is listed and in which order (`emptyBox`). With Search files on, the host passes what the search lists (`Context.lists`, from `FilesSearch.lists`, the same `wantsOf` the list uses), so it names *the notes*, *the files* or *the notes and files* the filters keep, and Title only names whose names are searched. Several scopes are named the way the list takes them (`joinNames`, with `Context.all` from `whereAll`): *A or B* for the notes in any of them, *A and B* only when they are joined by "and"; the verdict and the Where line say the same. A scope that holds no note (`Context.scopeEmpty`: the notes the scope keeps, as joined, are none) is said to hold none, in the ok tone, whatever is typed, whatever the filters, by words or by meaning, and with Title only on too (`noneListed` over `noneHeld`, which the list's notice uses too, checked first in `searchView`): *Health holds no note*, *no note is in Health or Half Marathon*, or *no note is in both Health and Half Marathon* as the list says it. With nothing typed it adds *so nothing is listed*. With words typed (text, or a chip with a word) it drops *No word typed:* and says *so no note is listed*, since Files may still list the files a scope's folders hold; scopes joined by "and" say *so nothing is listed*, as the list paints only its line then. No table of how each word was read: nothing was searched in it.

#### Explain: the facts

For words, `explainWords` (`src/engine/explain.ts`) does two things. For each typed word it counts the live notes that each kind of match reaches (`exact`, `prefix` for the last word, `form` and `typo`), whether typos were tried (the word is in fewer notes than `TYPOS_BELOW`) and whether the word is rare. For the asked-about note it says where each word is (name, other fields, body, and how many times in the body). Then it runs the real `kit.query` once, uncut (`limit` the size of the index), so the note's rank and score are the ones a search gives, and it computes the note's multipliers: the name rule (exact, starts with, every word), recency, inbound links, and the share of words when no note had them all. These are written out again in `explain.ts` with the values the query uses (x2, x1.5, x1.4, `0.2` over 45 days, `0.08`), and a test that reads both files fails when they differ.

For meaning, `explainMeaning` (`src/meaning/explain.ts`) scores every note in the allowed set against the question's vector and reports the model, how many notes have a vector, whether the model knew any word of the question, the best and the last listed score and, for the note, whether its vector is there (`yes`), has no word the model knows (`none`) or is not made yet or older than the note (`waiting`), with its rank and closeness. With no model in the worker, `Router.explain` answers `{ kind: "meaning", on: false }` and the pane says meaning is not ready.

#### Explain, for a file

With Files on, `JetHost.explain.run` sends a row whose path is not a note to the files side. The search part is explained as for notes (`words` with no note), and the note part is a file's own view:

* **A listed file** (`listedView`) is told from what `FilesSearch` kept for it when it drew the list (`factsOf`): its rank among the rows, how many of the words it has, its best page and other pages with their labels, its score and its best page's score against the list's best (1 is the best), when it was last read (`docs:file`'s `readAt`), and, when the search went by meaning, how it was found and its closest page and block. The tab is named *This file*, and the setup table says the search looked in notes and files.
* **A file you expected** (`missingView`) asks the doc worker for the file's row (`docs:file`) and says, in this order, why it is not listed: it is under Never index (with *Search again*); the index does not know it yet; it is still being read; it is skipped or failed, with the reason in words (with *Never index* and *Retry*, or *Index anyway* for a file over the size limit; a file over 2,000 MB, the most Jet reads, or over a reading limit nothing lifts (pages, unzipped size, a sheet's cells), has *Never index* only; `remedyOf` decides, for the pane and the Skipped window alike); or it is searchable but does not hold the words, or ranks below the last row listed. The *A file I expected* tab suggests files by name as well as notes.
* It never shows page text: counts, labels and the reason only. Its buttons act through `act` (`never`, `again`, `anyway`, `retry`), and its lines go into the report with the rest of the explanation, tagged unless the names box is ticked.

**The report and Files.** The report says little about Files, on purpose. Its Vault line counts every file beside the notes. A problem the Files code catches on the main thread is recorded with `noted` under its own code (`files.catch-up`, `files.configure`, `files.meaning`, `files.ocr`), so it shows under Problems as a code and a class; an index that did not open is recorded with `fail` (`files.open`), which prints it too, once per try, and one opened at its last resort with `noted` (`files.open-last-resort`, the class of the failure that led to it). The doc worker has no `tell`: what it catches stays in its replies (a file's reason, a failed commit rejecting its request). The trace has no Files events, and the recorder does not count files searches. The doc worker's own counts (files by state, segments, size, the pool's kills and crashes, OCR's pages done) are in the Files settings tab.

#### Explain: keeping it for the report

The pane's "Report issue" button calls `io.keep(result)`, which is `keepExplained` in `src/explain/last.ts`: a module-level variable holding the `Explained`, and nothing else. Then `io.support()` opens the report window with `added` true. `collect` reads `keptExplained()?.lines(opts.explainNames)`: the lines come out with tags (`word#1`, `note#1`, `scope#1`, a filter by its kind) unless the person ticked "Search text and note names". The explanation stays kept, and goes into any later report, until a newer one replaces it or Jet is turned off (`keepExplained(null)` in `onunload`). Asking for the report window again closes the one open, and `onunload` closes it too.

#### What each costs

Nothing runs at Obsidian's start, and each part is held out of the hot paths by tests that read the source.

| Part | When off | When used |
|---|---|---|
| The memory (`diag`, `recorder`) | Nothing at load: no timer, no listener, no work. The recorder's arrays are made on the first search | A counter or a problem is written where something rare happens. The recorder adds one row per search that shows results, after the results are drawn |
| The trace | One boolean test, `trace.on`, at each call site | One event is a handful of typed-array writes and a clock read. The one timer is made in `start()` |
| The report | Nothing: `collect` runs when the window opens or a box is ticked | One pass over state held in memory, and a vault file count |
| Explain | Nothing asks the worker until the pane is opened. The pane's frame is made with the window and drawn only when the pane opens. The only change on the typing path is `explainPane?.refresh()`, which tests one boolean | One question to the worker per settled change while the pane is open: the real query once, uncut, plus lookups for the words |

Measured in paired A/B runs of the old and the new build: with the trace off, the new build equals the old one within noise; with a trace on, it adds no measurable cost. Per call, a check of `trace.on` costs about 0.9 ns, and one event about 30 ns; recording adds about 0.08 MB to the heap. `npm run bench:diag` measures the per-call costs, and `npm run bench:explain -- <vault dir>` times explaining beside the search it explains.

#### How it is tested

| What | Files |
|---|---|
| Counters, problems, the worker's events, how the index opened | `test/diag.test.ts`, `test/diag-events.test.ts` |
| The report: text, layout, what it says and leaves out | `test/diag-report.test.ts`, `test/diag-collect.test.ts` |
| The issue link and the form it fills | `test/issue-link.test.ts` (reads `bug_report.yml`) |
| The trace: ring, timer, events, feeding, summary, timeline | `test/trace.test.ts`, `test/trace-feed.test.ts`, `test/trace-report.test.ts` |
| The trace holds no name or search | `test/trace-proof.test.ts` (invented secrets in note names, scopes, plugins, errors and searches; none may appear) |
| The trace's commands, light, next start and boxes | `test/trace-ui.test.ts`, `test/host-trace.test.ts` |
| The explanation: facts, worker, explainer, views, pane, window | `test/explain-engine.test.ts`, `test/explain-worker.test.ts`, `test/explainer.test.ts`, `test/explain-view.test.ts`, `test/explain-pane.test.ts`, `test/modal-explain.test.ts` |
| Cost, by reading the source | `test/diag-cost.test.ts`, `test/explain-cost.test.ts`, and the second group of `test/trace-feed.test.ts` |

The cost tests are checks on the code, not timings: a timing check is noise on a busy machine. They fail when the search, the ranking or the names tier name the explanation; when the engine or the worker import the report's memory (apart from `error-facts`); when the search, the ranking, the names tier or the window call `diag.` or name the trace; or when an event is made without a `trace.on` in the line or the two before it.

### 6.16 Files

Files searches the vault's other files beside the notes. It is behind one setting (`settings.files`, off by default) and lives under `src/files/`. It is a second search with its own worker, index, database and window parts, built to the same rules as the notes path: nothing at start, nothing read on the main thread, never a stale answer, nothing in the vault. The notes path never waits for it. With Files off none of it exists: `plugin.files` is `null`, so there is no worker, no database and no work on vault events (the event handlers' one branch sees `null`), and the doc, extraction and OCR workers' code is never unpacked from `main.js` (11.2).

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/arch-files-dark.png">
  <img alt="Files in detail. On the main thread the files feeder sends paths and their stat to the router in the doc worker, the window sends queries, and the OCR run passes pictures to the OCR worker and its text back to the router. In the doc worker the router hands jobs to the extraction pool, whose nested workers run the readers under budgets and a watchdog, and commits pages to the files engine, which saves to the jet-docs database; the optional vector stage runs after the words and saves its vectors there too. The OCR engines load their packs from the plugin folder and keep results by content in a database of their own." src="assets/arch-files-light.png">
</picture>

#### The parts

| Part | Where | Thread | What it does |
|---|---|---|---|
| `JetFiles` | `files/files.ts` | main | The plugin's handle, made when the layout is ready with Files on, or when Files is turned on. Opens the doc worker on the first call (`ready`); a worker whose index did not open is ended, which lets go of its lock, extraction workers, database and postings files, and the next use opens the index in a new one, 5 seconds after a failure, 30 seconds after a second in a row, then every 2 minutes (`OPEN_RETRY_MS`; a use meanwhile fails at once and starts nothing). The tries after a 2-minute wait are a last resort (`lastResort` in `DocConfig`): in the window that writes, a failure of the postings files is taken for files missing, so one that never passes in this window (a lasting storage error, a file system whose answer changed) heals, at the cost of reading again the files of the segments whose postings fail; files that work are used as ever, so a failure elsewhere that outlasts the waits costs nothing. Once an open succeeds, the next worker opens as before. Runs the catch-up once per worker, passes the settings (`DocConfig`), sends queries, and looks again at files waiting for sync. |
| Files feeder | `files/discovery/feeder.ts` | main | `DocFeeder`. Reads nothing: records paths from vault events, sends them once still, and lists the vault for the catch-up. |
| Online-only check | `files/discovery/online.ts` | main, asked by the doc worker | On macOS desktop, a file whose size is above 0 and whose blocks on disk are 0 is an iCloud Drive placeholder. |
| Doc client | `files/worker/doc-client.ts` | main | `DocClient`: starts the doc worker from its packed source, sends the extraction worker's source with `docs:open`, keeps `seq` for queries, answers the worker's asks, hears its progress. |
| Doc worker | `files/worker/doc-worker.ts`, `index-open.ts`, `writer-lock.ts`, `vault-store.ts`, `drain.ts` | doc worker | The Worker's own side: its open (`indexOpener`, which tests drive with stand-in locks and stores) takes the Web Lock, picks the store and builds the pool and the router; it orders what arrives (`drainOrder`). |
| Doc router | `files/worker/router.ts` | doc worker | `DocRouter`: the job table, the batches and commits, merges, recovery, Rebuild, Pause, Never index, excerpts, the phrase check, the skipped list, OCR's to-do list and its commits. |
| Extraction pool | `files/pool/pool.ts`, `extract-worker.ts`, `extract.ts` | doc worker, nested workers | One to three workers, one file each, a watchdog outside them. |
| Readers | `files/readers/` | extraction worker | Pure functions from bytes to units. |
| Files engine | `files/engine/` | doc worker | `DocEngine`: segments of units, the two-level score, merges that copy bytes. Pure. |
| Store | `files/worker/store.ts`, `textstore.ts`, `postings-files.ts`, `opfs.ts` | doc worker | IndexedDB `jet-docs/<vault>`, one transaction per commit; postings in a file per segment where they can be read synchronously. |
| Files by meaning | `files/meaning/` | doc worker | Block vectors after the words, fused with them for a question. |
| OCR | `files/ocr/` | main, OCR worker | Packs and their install, routing, the queue, the run, the engines, the cache. |
| Window parts | `files/ui/`, `src/preview/file-picture.ts` | main | `FilesSearch` and `composeResults`, kinds and `kind:` / `ext:`, file rows and the preview of a page, the confirms, Skipped files, Explain for a file. |

#### Discovery

`DocFeeder` is the only part that learns about files, and it learns only what Obsidian's own file list says. `main.ts` calls `files.touch` on vault `create`, `modify` and `delete` and `files.rename` on `rename`, next to the notes feeder; the metadata cache's events are not used (they are about notes).

| Event | What happens |
|---|---|
| A file of a kind that is on is created or changes | `touch` records the path with its size and mtime and a due time `SETTLE_MS` (1.5 s) ahead, and arms one timer for the earliest due path. When it fires, a path whose stat moved since is given another 1.5 s; one that held still is sent (`docs:changed`). A file being written or synced is therefore sent once, when it is done. |
| A file is deleted, or moved into an excluded folder | sent as `docs:deleted` once due. |
| A rename | the path waits as a rename and is sent as `docs:renamed` (the row keeps its id; the text is kept until the file is read again under its new name). Renamed to a kind that is off: a delete. A new file renamed before it settled is sent once, under its new name. |
| The catch-up | once per doc worker (the first files search of a session starts it, after the query is sent, so listing the vault never holds the first answer). It yields first, then walks `vault.getFiles()` in slices of 8 ms, keeps files of kinds that are on and not excluded, and sends `docs:diff` batches of 2,000. The last batch is marked `done`; the router drops rows for paths it did not see. |
| A file type turned on or off | the doc worker is told (`docs:config`) and the vault is listed again (`relist`), so files of a kind turned on come in and the others leave. A change of speed makes the files object and its worker again, on the same index. |

Which extensions are read is the settings' choice (`wantedExt` in `ui/families.ts`: a family per row, the text and code list editable). Pictures are always in the index, so their names and `kind:image` find them; only OCR finds words in them, so their text comes only with OCR on. Excluded folders are Jet's and Obsidian's (`excluder`, as for notes); Never index is the doc router's, so a file under it keeps its name searchable.

**Online-only files.** When the doc worker opens with `onlineOnly`, the router asks the main thread before each read (`ask: online`). A file that is online only is given the reason `changing` and its URL is forgotten, so it is not read until its next stat comes. It is listed under *Waiting for sync*. `JetFiles.watchSync` looks at such files again after 1 minute, 10 minutes and an hour, then each hour (`SYNC_CHECKS_MS`), by touching them so the 1.5 s wait runs again. A file that changes while it is read (its bytes are longer or shorter than listed) waits the same way.

#### The readers

Every reader keeps one contract (`readers/types.ts`): bytes (or a ranged byte source) and limits in, a `FileReadResult` out (5.2), no Obsidian, no DOM, no network, no Node. A reader checks its limits as it goes and either stops with the `truncated` flag or throws a typed `ReadError` (`limit`, `timeout`, `corrupt`, `encrypted`, `unsupported`). `ReaderRegistry` maps extensions to readers; `READER_CATALOG` (`catalog.ts`) lists the same ids, versions and extensions so the doc worker knows them without loading any reader (a test holds the two equal); `exts.ts` is the main thread's list for discovery (another test holds it equal).

| Reader | Extensions | Units |
|---|---|---|
| `pdf` | pdf | one per page; Jet's own parser (`pdf/doc.ts`, `lexer.ts`, `crypt.ts` for files encrypted without a user password), fonts and CMaps for the text, page images for OCR (`scan-images.ts`), JBIG2 and CCITT decoders ported from pdf.js. Pages with no text layer, or text that is glyph soup, are flagged and listed for OCR |
| `docx`, `xlsx`, `pptx` | Word, Excel, PowerPoint and their macro, template and show variants | the document in parts, a sheet in blocks of rows, a slide each; speaker notes and comments as `extra` |
| `odf` | OpenDocument text, sheets, slides, drawings and their flat forms | as the Office readers |
| `epub`, `fb2`, `html` | ebooks and web pages | a chapter each, a long one in parts |
| `rtf`, `tex`, `bib`, `ipynb`, `subtitles` | RTF, LaTeX, BibTeX, Jupyter notebooks, `srt` and `vtt` | windows of text, cells, entries |
| `eml`, `mbox` | mail | a message each, a long one in parts |
| `text`, `code`, `csv`, `json`, `canvas`, `excalidraw` | plain text, source code, data and canvases | windows of text ("lines 40–80") |
| `doc`, `xls`, `ppt`, `msg`, `mobi`, `iwork` | the older formats (`office/legacy/`) | only with the older formats setting on; with it on, Word, Excel and PowerPoint files also read the legacy documents embedded in them, and are read again when it changes |
| `image` | png, jpg, webp, gif, bmp, tif | unit 1, empty, listed for OCR |

The shared code is in `readers/common/` (zip with an inflate budget, XML, compound files, the per-read budget) and `readers/enc/` (text encodings, detected when a file does not say). Each reader has a `version`; a row read by an older version is queued again at open (`requeueStale`), and its old entry answers until then.

#### The extraction pool and its budgets

`ExtractionPool` lives in the doc worker and runs one to three extraction workers, each a nested Worker made from the source the main thread sent with `docs:open`. The size is the Speed setting (*Gently* 1, *Balanced* 2, *Fast* 3; `poolSize`, a quarter of the cores, is used only when none is given). A worker says hello with the readers it carries, then reads one job at a time: it fetches the bytes from the resource URL (streamed into one buffer of the listed size, or read in ranges where a stream is missing, each reply checked by its length), runs the reader under the job's limits, cuts a result that overshoots them (`clampResult`), and beats every 250 ms with the units and bytes so far.

| Budget (`FILE_LIMITS`, `pool/budget.ts`) | Value |
|---|---|
| Input size | the user's "Skip files larger than" (200 MB by default; 50 MB, 1 GB or 2 GB, the most one `ArrayBuffer` holds); *Index anyway* lifts it up to that most |
| Units | 6,000 |
| Text out | 5 MB of characters |
| Bytes unzipped or inflated, in all | 512 MB |
| Wall time | 20 s, or 90 s on a Retry |

| Watchdog and recycling (`pool.ts`) | Rule |
|---|---|
| Past its time | a job running past its time budget plus 2 s of grace has its worker terminated and replaced; the file is `timeout` |
| Stopped beating | a job that began beating and then sent none for 15 s is stopped the same way |
| A worker that dies | the file it was reading is a crash |
| Recycling | a worker is replaced after 200 files, after a file over 30 MB and after any failed read, so what one hostile file left behind never meets the next |
| Cannot start | three failures in a row before a hello: workers cannot start here, and the pool gives up instead of waiting for ever |
| A crash suspect | runs alone, nothing beside it |
| Held | after a query (`hold`, 150 ms), one file at a time; then as many as the pool has workers |

A reader may also take a ranged byte source over the file instead of its bytes (`readSource`, offered for files of 8 MB and more, in blocks of 256 KB); no reader does yet, so every file is held whole while it is read.

The pool knows no format and the readers know no pool: a job names a reader, and the reader only sees its bytes and limits. That is why a reader's bug can at worst lose one file.

#### The doc worker and its router

The doc worker's own side (`doc-worker.ts`, its open in `index-open.ts`) does three things before the router sees a message:

1. **The writer lock.** At open it asks for the Web Lock `jet-docs/<vault>` with `ifAvailable` (`writer-lock.ts`). The window that gets it holds it for the worker's life and writes; any other window's doc worker opens the same database read-only (`writer: false`): it answers queries and writes nothing. That one asks for the lock again and waits its turn, so it is not a reader for good when the writer ends (its window closed, a reload or Files turned off and on while the old worker was still ending): once it holds the lock and its index is open, it posts `ended` (a turn after the open's answer, so the open is never taken for a failed one), the window ends it, and the window's next worker gets the lock and writes. Without `navigator.locks` it writes.
2. **Queries first.** Messages that arrived together are drained in one turn (`drainOrder`): every query a newer one replaces is answered `stale` unrun, the newest query is handled now, and everything else follows in a later turn in the order it came. A query also calls `router.hold()` the moment it arrives.
3. **Progress.** After a change of state it posts its `DocStats` at most every 400 ms, and the last state always goes out.

`DocRouter` does the work in short steps. Every long stretch (recording 250 rows of a catch-up, tokenizing a file a page at a time, building or merging a segment in chunks, deflating page text a chunk at a time) yields once 2 ms have passed (`pace`), so a query waits for one step at most. Writes are serialised through one chain (`locked`), so two commits never interleave.

| Step | What the router does |
|---|---|
| A file comes in (`diff`, `changed`) | a new path gets a row (`queued`) and a names-only entry, committed before any file is read, so it is searchable by name at once. A changed stat queues the row again; an unchanged one stays |
| Its turn | `next` takes queued rows in bands: files under 1 MB first, then the newest, then the smallest |
| Before the read | the online-only ask; then a rule check (no reader, Never index, over the size limit leave it out with its reason and its name); then the row is written `reading` with the in-flight marker, its attempts counted |
| The read | the pool's outcome. A fetch that failed is tried once more with the main thread's `readBinary`, below 50 MB |
| A good read | tokenized a page at a time (`docInputSteps`), at most 3,000,000 terms per file; added to the batch with its page text; a reason kept when it is only partly searchable (`over-text`, `no-text`, `ocr-needed`) |
| A failed read | `changing`: queued again for the next stat. Killed by the watchdog or a dead worker, under 2 attempts: queued again, alone. Otherwise left out with its reason (`crashed` for a second death), its name searchable |
| The batch is full | 64 files or 250,000 terms: built into a segment in steps, then committed with the manifest, the rows and the text in one transaction |
| Nothing in flight | the last batch and the waiting names are committed, then a merge if one is due |

**Recovery at open.** `load` reads the manifest, the segments and the rows. A manifest of another `DOC_INDEX_VERSION` clears the database and the files are read again. A row still `reading` with its in-flight marker was being read when the worker, the pool or the window died: with fewer than `MAX_ATTEMPTS` (2) it is queued to be read alone (`solo`), so nothing else is blamed; otherwise it is left out as `crashed`. A row `reading` without the marker was read but not committed and is simply queued. A row marked indexed whose entry is missing is read again, an entry with no row is dropped, and segments the manifest does not name are deleted. Every file not yet indexed gets its names-only entry back.

**Rebuild, Pause, Never index, Clear.** Rebuild everything queues every row again; its old entry answers until the new one lands, so results never go blank. Rebuild changed only starts the work a catch-up already queued. Pause lets what is being read finish and starts nothing new. Never index leaves a file out with its name searchable; taking the rule back reads it again; the rule follows a rename. Clear empties the database, and the next listing of the vault builds the index again.

The doc router's 22 requests:

| `op` | Fields | Reply | Sent when |
|---|---|---|---|
| `docs:open` | `vaultId`, `poolCode`, `config` | `DocStats` | the first call of a new doc worker (`JetFiles.ready`) |
| `docs:config` | `config` (`maxFileBytes`, `legacy`, `never`, `stemming`) | `{ ok }` | a Files setting or Never index changes |
| `docs:diff` | `items`, `done` | `{ ok }` | the catch-up, 2,000 files a batch |
| `docs:changed` | `items` | `{ ok }` | the files feeder, for files that held still |
| `docs:deleted` | `paths` | `{ ok }` | the files feeder |
| `docs:renamed` | `from`, `to` | `{ ok }` | the files feeder |
| `docs:query` | `seq`, `text`, `limit`, `kinds?`, `meaning?` | `DocQueryReply` | each search with Files on (`FilesSearch.run`) |
| `docs:list` | `keep`, `order`, `limit`, `normal?`, `plain?` | `DocListReply` (`files`: path and pages, `total`, `ms`) | filters with no word, Files on (`FilesSearch.run`): the first files they keep, in the order, and how many |
| `docs:excerpts` | `text`, `items` (path and unit), `terms?`, `width?` | `DocExcerpt[]` | the lines for the first file rows, and a page's text for the preview (a PDF's: a line for each place the words are, 10 at most) |
| `docs:meaning` | `model` or null | `DocMeaningStats` | Find files by meaning turned on or off, or the model changed |
| `docs:skipped` | none | `SkippedFile[]` | Skipped files, and the look at files waiting for sync |
| `docs:retry` | `paths`, `anyway?` | `{ ok }` | Retry and Index anyway |
| `docs:file` | `path` | `DocFileState` or null | Explain, for a file |
| `docs:read-at` | none | `[path, mtime][]` | the Rebuild confirm, to count what changed |
| `docs:estimate` | none | `Estimate` | `JetFiles.remaining`: the work left, by kind, calibrated on this computer (nothing in the window asks for it yet) |
| `docs:rebuild` | `mode` (`all` or `changed`) | `{ ok }` | Rebuild |
| `docs:pause` | `on` | `{ ok }` | Pause and Resume |
| `docs:ocr-todo` | `sig?` | `OcrTodo[]` | the OCR run, for what is left to read |
| `docs:ocr` | `commit` | `{ ok }` | the OCR run, with the text of some pages of a file |
| `docs:stats` | none | `DocStats` | the Files settings, the window's Files line |
| `docs:langs` | none | `FoundLang[]` | the OCR Languages window |
| `docs:idle` | none | `{ ok }` | tests: resolves when no job is left |
| `docs:clear` | none | `{ ok }` | Clear in the Files settings |

#### The files engine

`DocEngine` (`files/engine/engine.ts`) holds a list of segments, each with a tombstone per file. There is no delta: a batch is a segment, and a file read again is replaced (its old copy marked dead). It uses the notes engine's `expand` (exact, prefixes of the last word, word forms in the chosen languages, compounds, typos) on each segment, so a word reaches the same terms in a PDF as in a note.

| Rule | Detail |
|---|---|
| Units, not files | postings point at units; a file's units are contiguous in a segment, so a file's score is summed from its pages in the same pass and its best pages are known at once (`PAGES`, 3, are listed) |
| Two levels | a file's score is its BM25 over the counts summed from its pages, plus its best page's BM25 (`MU` 1), each divided by the most it could reach for the query. `B_UNIT` and `B_FILE` 0.75, `B_META` 0.5, `K1` the notes' 1.2 |
| The file's own words | unit 0 (name without extension, folders, title, the reader's unit 0) counts `META_WEIGHT` 5 times a page; the properties unit (author, subject, keywords, publisher) counts `PROPS_WEIGHT` 0.5 |
| Every word on one page | a file with every word on one page comes before one with them only spread over its pages, which counts `SPREAD` 0.3; with no file holding every word, any word, scaled by the share it has |
| Typos | only for a word held by fewer than 3 units (`TYPOS_BELOW`), towards terms held by at least 2 units (`TYPO_MIN_DF`) unless a term held once is all there is; no near spellings for a word held as typed, or for numbers |
| Short prefixes | a one- or two-letter last word expands to at most 8 terms (`SHORT_PREFIX_LIMIT`), the commonest |
| Word forms | off by default in the engine; the doc worker is given the notes' languages (`stemming` in `DocConfig`), and a form counts in full only in a file whose pages are in that language (a bit per language per file, told from the first 20,000 words of its pages, not its name) |
| Kinds | the engine can keep only files of some reader kinds (`kinds` on `docs:query`), but the window does not ask for it: `kind:` and every other filter are applied to the hits on the main thread |

The segment layout (`files/engine/segment.ts`, magic `DOC1`, `LAYOUT_VERSION` 4) has its sections at 8-byte aligned offsets after a 48-word header: the dictionary (`files/engine/dict.ts`: terms sorted by UTF-16 code unit in blocks of 16, front-coded, each with its `df` in units and its postings' length, a term held once having none, and the terms a lookup by ending finds), the units (length, file, number, kind: meta, body, ocr, props), the files (first unit, id, kind, mtime, size, page count, length, languages) and stats (sums and counts of unit and file lengths, so segments combine their averages exactly). The postings, per term per unit (`varint(gap * 2 + (tf > 1))`, then `varint(tf - 2)` only when tf is over 1), are kept apart from the buffer: the header has only their length. Nothing is decoded at open. No positions, no stemming. Segments hold file ids, never paths.

**Postings are read where they are.** Everything reads postings through a `PostingSource` (`files/engine/source.ts`): their bytes in memory, or a file read a list at a time with a synchronous handle into one buffer for all segments (grown to the longest list, let go at rest with the query scratch). A skip of a posting reads 4 KB around it, and a list inside those bytes is read from them. A merge reads each part in order through a window of its own. On an index of 1,400 files and 40.5 MiB the postings were 21.4 MiB, and a typed query read about 20 KB of them at the 95th percentile.

**Merges copy bytes.** `mergeSteps` writes the live files of several segments into one by copying each term's postings byte for byte and rewriting only the first gap of each list. A merge is identical, byte for byte, to a build of the same files, which a test checks. `wantsMerge` is true with more than 1 + `MAX_SMALL` (3) segments, or when a segment has a quarter of its files dead; a merge folds every segment but the biggest, or all of them when the biggest is a quarter dead. A file deleted or replaced while a merge runs stays dead in the new segment.

Measured on 10 million words of invented text (`npm run bench:files`, `docs/benchmarks.md`): built in 10 batches in 1.7 s and merged in 0.4 s on the Mac, 17.9 MiB, two words from one page 0.83 ms and the start of a word 3.8 ms at the 95th percentile, the right file first for every one of 300 searches by words from one page.

#### The files index on disk

`idbDocStore(vaultId)` keeps one IndexedDB database per vault, `jet-docs/<vaultId>`, apart from the notes index, so a notes rebuild never touches it.

| Store | Holds |
|---|---|
| `files` | the job table: one `FileRow` per file (id, path, size, mtime, ctime, state, reason, attempts, the signature of what read it, kind, pages, the first unit of each text chunk, OCR's pages and the ones done, when it was read) |
| `segments` | the segments' buffers, by id |
| `postings` | their postings, by id, only where there are no postings files (below) |
| `manifest` | the live segments in order, the dead files of each, the next ids, `DOC_INDEX_VERSION` (8) and when it changed |
| `text` | each file's unit text, deflated, in chunks of about 64,000 characters keyed `fileId:chunk`, so an excerpt inflates one chunk (16 are kept decoded) |
| `vectors` | block vectors by meaning, one record per group of files embedded together (only while it is on) |

A commit (`commit`) writes the new segments, the manifest, the rows and the text in one transaction, so a crash leaves the old state or the new one, never a mix. Segments the manifest does not name are deleted at open. The doc worker's connection closes as soon as a newer version of the database is opened elsewhere (a plugin update, a reload), so it never blocks that open, and the worker then tells the window, which ends it (letting go of the writer's lock) and opens the index in a new worker at the next use; an open blocked by an older connection that does not close waits 10 seconds (`BLOCKED_MS`: that window's worker closes it as its plugin unloads), then fails with a message.

**Postings files.** Where the doc worker can read the origin's private file system synchronously (`files/worker/opfs.ts`), each segment's postings are a file of their own, `<segment id>.postings` in a folder named as the database (`jet-docs/<vaultId>`: the origin is shared by every vault), and only the rest of the index is read into memory at open (`withPostingFiles`, `files/worker/postings-files.ts`). A file ends in a trailer: a mark, the postings' length and a check of its segment's buffer (FNV-1a of the header and the dictionary's block rows), checked at open with the file's size; a segment whose file is missing or fails, or whose buffer cannot be read, is left out and its files are read again. A window opens the index again while a file is missing and the stored index changed since its last try (another window's merge may have removed the file after its commit), at most three times. A file held by a handle that writes it is never taken for a missing one: it is tried again, and then the index is not opened, so its segment is never dropped for it but at the writer's last resort. A file that is there but cannot be read (refused for any other reason, as damaged storage is, or its trailer unreadable) is left out as one that fails its check, so a damaged file never keeps the index from opening; but when one cannot be read and none opens (one missing as well or not), the failure is taken for one of the storage that may pass, not for damaged files: no segment is dropped, the open fails and is tried again (after the longest wait, the writer's last resort drops them). A commit writes and flushes its segments' files before its transaction, so a crash leaves a file no commit names, never a commit naming a missing or partial file; no file a stored segment names is written over (a new segment's id goes on past every id stored, and through Clear; a segment rewritten from version 7 keeps its id but named no file before). A file held open cannot be removed, by this window until a merge lets go of it or by another window reading the index (read-only handles), so the files of segments merged away are removed after the commit, which is written with strict durability so that it is on disk first, once nothing holds them, else at a later commit or the writer's next open, which removes every file no live segment names. Clear removes the files too. Only the writer clears the index or removes files; a window that only reads leaves an index it cannot use to the writer.

Before it uses files, the doc worker opens a file read-only twice. Where the second open fails (read-only ignored, so a reading window would hold the writer's file alone, or a file opened by one handle at a time, as WebKit does), or where workers have no synchronous handles, the postings stay in IndexedDB and are read whole at open, as before. Each check opens a file of its own, so two windows checking at once never remove each other's; a check whose file another window's sweep removes, or holds as it removes it, is made again with another file, up to three times. Where the folder cannot be had or a check cannot be made, the open fails rather than turning files off (until the last resort, below). A window that cannot read files never opens an index whose postings are in files (a segment of this layout with none in the database): taken for one whose postings are all missing, its writer would drop every segment and read every file again, so its open fails and is tried again. One rule covers every failure of the files: it fails the open until the wait before the next try is at its longest; after that, the last resort, the writer takes it for files missing. The segments whose files are refused, cannot be read or stay held are left out and their files read again (`withPostingFiles` with `lastResort`), and a folder that cannot be listed has no orphans; where the folder cannot be had or its check cannot be made, the postings go to IndexedDB and the segments kept in files are left out the same way (`withoutPostingFiles`). Everything else keeps using files where they work, and moving an index of version 7 still writes its postings into files. Only the writer opens so: a window that only reads would search without those segments and never try their postings again, so its open fails and is tried again. On mobile, iOS from 16.4 and Android's WebView both have synchronous handles in workers: Android's WebView is a Chromium, which shares read-only handles, so it keeps the postings in files as the desktop does; on iOS the check fails and they stay in IndexedDB. Neither was tried on a phone.

An index of version 7 (layout 3, the postings inside the buffer) or 6 (layout 2) is rewritten at open a segment at a time (`files/engine/upgrade.ts`), marked `upgrading` with the new version so a window closed halfway carries on and an older plugin starts again; nothing is read again. A signature is `size:mtime:reader@version` (with `+legacy` for a reader that read embedded legacy documents): a file whose stat or reader changed is read again. The chaos test kills the doc router at 100 random points of a build with changes, deletes and renames, with a pool of one and of three, and with the postings in files (each file created, opened or removed a point too), and checks every time that every segment named opens with its postings, and that each file has one row and one entry.

#### OCR

| Step | What | Where |
|---|---|---|
| Offer | Turning on *Search text in scans and images* opens a confirm: what was found (scanned pages, pictures), what would be downloaded per engine, and the time as a range with and without WebGPU. Nothing is fetched before its button | `ocr/offer.ts`, `ocr/estimate.ts`, `ui/confirms.ts` |
| Packs | Engines and models in packs; each pack's `manifest.json` lists its files' SHA-256 and size, and each manifest's SHA-256 is pinned in `ocr/pins.ts`. Downloaded with `requestUrl` (GET only) from the `v2` tag of a separate packs repository (`PACK_BASE`), each manifest and file checked, then written to `<plugin folder>/ocr-packs`, the manifest last, so a pack whose manifest is on disk is complete. A file whose hash differs is never stored and never run. The PP-OCR models are adapted when the packs are built (`scripts/packs/adapt-models.py`): the detectors take the picture's 8-bit planes and normalise them themselves, and the recognisers give each step's best character and its probability, so a quarter of the bytes go up to the GPU and only those come back. Every PP-OCR pack also comes in half precision (`<id>-f16`, float16 models built from the same sources): it takes less GPU memory and is faster, but runs on WebGPU only where the GPU has `shader-f16` (elsewhere its shaders are invalid and it reads no text). This window's WebGPU check (asked once, kept once it finds an adapter; none found is asked again) picks the set offered. Each OCR worker's own check, the first thing asked of it (no adapter within 10 s: no WebGPU), picks the installed set this machine runs best; the worker reads with it, on the adapter it checked (handed to the runtime as `env.webgpu.adapter`), and keeps half precision on the processor where the GPU has no `shader-f16` | `ocr/packs.ts`, `ocr/install.ts`, `ocr/pack-set.ts` |
| To do | When the doc worker opens, `OcrRun` asks `docs:ocr-todo` for the pages and pictures still to read, by file, with the signature of what reads now (`ocrSignature`: OCR's version and the models the languages pick) | `ocr/run.ts`, `worker/router.ts` |
| Route | Scanned PDF pages go to Tesseract, or to PP-OCR when the vault's main script is Chinese, Japanese or Korean. Pictures go to a checker first ("is there text?") and, when it sees text, to PP-OCR. A picture that is a page (12 lines or more) in a script Tesseract reads better (Arabic, Greek, Tamil, Hindi and others) is read by Tesseract too, and both texts are kept. A reading under 0.6 confidence tries the other engine when there is one | `ocr/route.ts`, `ocr/langs.ts`, `ocr/lanes.ts` |
| Queue | One picture at a time, only after 2 s without a key anywhere in Obsidian or a files search (`ActivityIdle`), with pause and resume, counts and the time left | `ocr/queue.ts` |
| Read | In the OCR worker, its own Worker started by the main thread with the packs it is given (each checked again against the pin compiled into it). A PDF page is fetched by URL and page number and decoded there (JPEG, JPEG 2000 through the pack's OpenJPEG, CCITT and JBIG2 masks; TIFF pages), within caps of 64 MB and 25 million pixels; a picture's bytes are read by the vault adapter and handed over. A reading that comes out poor is tried with the picture turned (upside down; a quarter turn for a wide one) and the better kept. A page read with confidence under 0.65 counts as no text. Memory: the recogniser reads long lines a few at a time (batch size × width² under a budget), and five changes are made to the runtime's code as it loads (`ocr/runtime-code.ts`), each to the code it was written for or the runtime is refused: its pool of spare GPU buffers keeps only buffers up to 256 KB; its work goes to the GPU every 4 dispatches instead of 16, so the buffers done with are freed sooner; tensors go to and from the GPU in pieces of 2 MB; its reduce shaders are keyed by the sizes they reduce over (ONNX Runtime 1.31 writes those sizes into the shader but keys its cache by rank, so a second model with another size ran the first one's shader); and it lets go of the 29.5 MB wasm binary once instantiated. The worker also rests 1.5 s after each GPU session opens and after its first run (`GPU_SETTLE_MS`): each runs the runtime's wasm code for the first time, and the browser optimises its largest functions in the background, with up to 265 MB of compiler memory each; back to back at a worker's start they took the window to about 900 MB, spaced to about 580 MB. A rest does not count against the picture's time: the lanes count it, the core moves the picture's limit on by it, and the worker tells the client, whose wait moves on by as much | `ocr/client.ts`, `ocr-worker.ts`, `worker-open.ts`, `core.ts`, `pageimage.ts`, `tiff.ts`, `lanes.ts`, `runtime-code.ts`, `gpu-pool.ts`, `gpu-submit.ts`, `gpu-transfer.ts`, `reduce-key.ts`, `wasm-binary.ts` |
| Engines | Tesseract (tesseract-wasm) and PP-OCR models on ONNX Runtime, WebGPU first, the processor when it fails. A picture past its time (60 s, plus a grace and the worker's rests) kills the worker; the next picture starts a fresh one | `ocr/ppocr.ts`, `ocr/lanes.ts` |
| Cache | Results by the SHA-256 of the picture's bytes and the engines that read it, in IndexedDB `jet-search-ocr-<vault>`, so a copy, a renamed file or a rebuilt index is not read again | `ocr/cache.ts` |
| Back to the index | `docs:ocr`: the file is indexed again from its stored units with the read pages added (its old entry answers until then) and the pages are marked done with the signature. A file changed since its pages were listed is left alone; its new read lists them again. Pages read by another OCR version or for other languages are read again | `worker/router.ts` |

#### Files by meaning

*Find files by meaning* shows only with search by meaning on and its model installed. `JetFiles.syncMeaning` sends the packed model to the doc worker (`docs:meaning`), and null to turn it off and drop the vectors. With it off nothing of it exists in the doc worker (`MeaningRoute`).

* **Block vectors** (`meaning/blocks.ts`). After a file's words are searchable, the stage (`meaning/stage.ts`) reads its stored page text back and cuts each page's word pieces into blocks of at most 256 (`BLOCK_PIECES`), read in slices of 4,000 characters. A block's vector is the mean of its pieces' rows, as for a note, but only the first 128 numbers (`FILE_DIMS`), normalized and kept as int8: 128 bytes a block, at most 255 blocks a page. It runs in short steps, only while no word work waits. A file read again, or given OCR text, is embedded again.
* **The flat scan** (`meaning/plane.ts`) finds every live file's closest block, and the mean and spread of the whole population.
* **Fusion** (`meaning/fuse.ts`). For a question (the notes' rule, `meaning/question.ts`) or a long search when those go by meaning, each route's score is turned into how far it stands above its population (z = (score - mean) / spread), over every file, and the two are added. Ranks are not fused, so a weak meaning list cannot outvote a strong words list. A hit found by meaning alone carries the `by meaning` badge.

#### Files in the window

| Part | Where | What it does |
|---|---|---|
| `FilesSearch` | `ui/session.ts` | One search with Files on: decides from the filters and scope whether files are wanted (`wantsOf`), asks the doc worker first, runs the notes search, waits at most `JOIN_MS` (6 ms) for a warm worker before the first paint, keeps 20 file rows (`FILE_ROWS`) after the main thread's filters (filters alone: the worker's first 50, `FILTERED_LIST`), asks lines for the first 12, and follows a build with `refresh` at most every 1.5 s, drawing nothing when nothing changed |
| `composeResults` | `ui/layout.ts` (pure) | The Files line, the notes as they painted, then the Files block; or one list (`fuse`); or files alone. `keepBelowSelection` keeps a late file under the selected row |
| Kinds | `ui/kinds.ts` | A file's kind from its extension (`pdf`, `word`, `sheet`, `slides`, `ebook`, `image`, `text`, `canvas`, `mail`), its badge, icon and "page 3 of 12", with no reader on the main thread |
| Rows and keys | `modal/jet-modal.ts` | ↵ opens at the page (`files/open.ts`, `ui/open.ts`), ⇥ shows three more pages, ⌘⇧↓ jumps to the files, ⌘L switches the layout for the window, the Kind menu in the filters bar |
| Preview | `src/preview/preview.ts`, `file-picture.ts` | A file's pages that hold the words as chips and a page's text from the index; a PDF's page drawn by Obsidian's PDF.js (`loadPdfJs`) after 150 ms of rest, for files up to 64 MB, and an image as the picture |
| Confirms | `ui/confirms.ts` | *Start reading your files?* (the work by kind, the time as a range, the disk, the speed) and *Rebuild the Files index?*, and OCR's confirm and Languages window |
| Skipped files | `ui/skipped.ts` | Groups by reason in a fixed order (scans and images, password, too large, over a reading limit, damaged, not supported, too long, waiting for sync), three rows each, Retry, Index anyway and Never index with Undo, each only where it can help (`remedyOf`): *Index anyway* for the whole too-large group (files over 2,000 MB left out), no *Retry all* past a reading limit; a group's buttons act on the files the filter shows (`keptOf`). The list is virtual, so 10,000 rows cost about what 37 do |
| Settings | `settings-tab.ts` (tab Files), `ui/api.ts` | The file types, the size limit, where files appear, the speed, Find files by meaning, scans and images, Skipped files, and the index card with Rebuild, Pause and Clear. `FilesUiApi` is the one typed place the window, the settings and the dialogs ask |
| Explain | `ui/explain-file.ts` | A listed file, or a file you expected (6.15) |
| The hint | `src/host.ts` | With Files off, once a session, how many PDFs and Office files are not searched, with Set up Files… or never again |

#### How it is tested

80 test files under `test/files/`, 721 tests: the readers against invented files built in the tests (`pdf/`, `office/`, `text-readers`, `enc/`, `office/hostile` for bombs and damaged files), the engine (`engine.test.ts`: the layout, merges byte for byte, languages, ranking, save and load, and a check that single pages rank as the notes engine ranks the same text), the router with its store in `fake-indexeddb`, its pool, OCR commits and the job table (`router*.test.ts`), the pool's budgets and watchdog with stand-in workers (`pool.test.ts`), the 100 random kills (`chaos.test.ts`), discovery and the online-only check (`discovery`, `online`, `jetfiles`, `doc-client`), the drain order (`drain`), OCR's routing, packs, queue, run and lanes (`ocr/`), files by meaning (`meaning/`), and the window parts against the Obsidian mock (`ui-*.test.ts`). `npm run bench:files` measures the engine at 10 million words.

### 6.17 What's new

The changes of every release, in a window of their own: one page at a time across the window, Previous and Next in its footer from release to release (the footer's sides keep the width of their buttons, and Previous and Next give up room first, their names cut with …; under 760 px, `is-tight` from the same `ResizeObserver`, they keep only their arrows, their `aria-label` still naming the page, and the option wraps), and the map of every release (each a group, the shown page's open, its pages under New, Changed and Fixed) over the page. A change with media, or with its own text written for the window (a lead and its points), has a page of its own; a release's other changes share one page at its end. The text is the changelog's (11.2), so it is in the plugin and shows offline.

| Part | Where | What it does |
|---|---|---|
| The text | `whats-new/notes.ts` | `releases()` parses `DATA` into `Release[]` (version, date, changelog anchor, changes with kind, name, sentence, detail, guide anchor, and a page's `lead` and `points` where written), a new copy each time; `dateText` and `counts` for the window. `pagesOf(release)`, a pure function run when the window opens, gives its pages: each change with media or a lead (`type: "change"`), then one `type: "more"` page with the rest, grouped by kind, titled *More in 0.9.0*, or *What changed in 0.9.2* when it is the release's only page |
| The window | `whats-new/dialog.ts` | `WhatsNewModal`: the page shown (`shown`, `p<release>:<page>`) fills the window, a `role="region"` named after it ("Files, new in 0.9.0", or "More in 0.9.0"; that page's kinds each have their label across the page and their changes under it two to a row in a grid, read left to right, so the two of a row start level; a lone change, `is-one`, or a narrow window takes one column), its kind a label in the theme's green, blue or orange (`--color-*-rgb`); ← → and Previous / Next walk `order`, every page in the map's order, and a polite live line says each move once. **L** or *All changes* (`aria-expanded`, `aria-controls`) opens the map over it, on the change shown: a `role="tree"` with one tab stop: every release a level-1 group with its page count, an open one's pages at level 2 under New / Changed / Fixed headings (`role="presentation"`, not rows), the page of other changes last with its count. The selection (`sel`) moves with ↑ ↓ Home End over the rows only, without changing the page shown; → / Enter opens a release, ← closes it or goes back to it, Enter / Space / a click shows a page and closes the map. Esc replaces the Modal's own: it closes the map first, then the window. Closing the map gives the keys back to what had them when it opened (the page with **L**, the button with a click). The page takes the keys as the window opens: `open()` gives them back after Obsidian hands them to the first button. Enlarged, the view itself (`tabindex="-1"`) has the keys, so Space is its Pause. Under 560 px wide (a `ResizeObserver` on the window) the map takes the whole window and the buttons keep their icons. Its host is one member, `open(url)`, which `main.ts` gives `openLink` |
| Opening it | `main.ts` (`whatsNew`), `settings-tab.ts` (the Version card) | The command *What's new* and the card's button; a second open closes the first, a closed window is let go, and unload closes it |
| The media | `whats-new/media-store.ts`, `whats-new/queue.ts`, `whats-new/download.ts`, `retry.ts` | `MediaStore` per window. `fetch(version, media)` starts every file not yet loading or here: from IndexedDB when kept, at once, else, in its turn (`AT_ONCE`, three downloads at a time, in the order asked; `first(version, media)`, called for the page on screen, puts its files ahead of those still waiting, and a later page's ahead of an earlier one's), a GET of `https://raw.githubusercontent.com/eknowledger/jet-search/<installed version>/docs/media/whats-new/<file>` through `requestUrl`: the repository at the installed version's tag, which holds every release's files, so the releases carry only the plugin. `download` throws an `HttpError` with the status (null when no answer came) and the server's `Retry-After`; `withRetries` asks again on 403, 408, 429, 500, 502, 503, 504 or no answer, after about 1, 2, 4 and 8 s (each a half to one and a half times that, so files that failed together come back apart; longer when Retry-After asks, never over 30 s), and not on any other status. GitHub gets `GITHUB_TRIES` (3) tries; then the same file is asked for from jsDelivr's copy of the repository at the same tag (`mirrorUrl`, `https://cdn.jsdelivr.net/gh/eknowledger/jet-search@<installed version>/docs/media/whats-new/<file>`), five tries. A body is the file only when its length is the manifest's `bytes` and its SHA-256 (`crypto.subtle`) the manifest's `sha256`; a wrong body is not asked for again from that place, and the next place is tried (Retry when neither sent it). No answer is asked again once only (offline, both places then fail within a few seconds), and a request that has not answered in `ANSWER_MS` (30 s) counts as no answer, so a stalled connection does not hold a turn. The release workflow, in a job after the release, asks jsDelivr for every file at the new tag (`scripts/whats-new-mirror.mjs`), so its copy is kept before it is needed and does not depend on GitHub then; jsDelivr sometimes refuses a file for a while (403, `Package size exceeded the configured limit of 50 MB`) and keeps that answer for a minute, so the job asks again, in rounds and only for the files that did not come, after 5 s, then three times after 65 s (`WAITS_MS`), each request with 30 s to answer (`ANSWER_MS`). Measured while GitHub's raw server answered most requests with 503 (`Backend.max_conn reached`) in one region: asking GitHub again for the same file kept failing (90 % of tries), and the copy on jsDelivr brought nearly every file within about 20 s. Closing the window stops the queue: a file still waiting for its turn goes back to not asked for, one waiting to be asked again gives up, one on its way still lands and is kept. A landed file is kept as `{ type, bytes }` (WebKit refuses a Blob in private storage) and the version that kept it is written to `localStorage`; a database that cannot open or a full disk only means a new download next time. The store's connection closes when the database is to be deleted |
| The media in the window | `whats-new/dialog.ts`, `whats-new/parts.ts` | Opening the window fetches the installed release's files; an earlier release's are fetched when it is opened in the map or one of its changes is shown; each page shown asks for its own files first. Each recording's poster is fetched just before it (`mediaOf`, one `Media` per poster kept in a `WeakMap` so a landed one is known). A change's page is its top line (the kind, the release, *Read it in the guide*), its name, its lead and points (`appendRich`: **bold** and `code`, nothing read as HTML; the changelog's sentence and detail when it has none), then each of its files in a `figure` of its own, one under another, the page's width at the file's own shape (`--jet-wn-ratio` from the manifest's w and h, no script); the page scrolls. While a file loads its poster shows, or its place with its size; a failed one says so with Retry. A recording is a muted, looping `<video>` from an object URL that plays by itself unless the system asks for reduced motion (then its poster and a play button). An `IntersectionObserver` on the page (120 px beyond its edges) makes it a video only once its figure is in sight, its still standing for it until then, and pauses it while it is out of sight (playing again when it comes back, unless it was paused), so a page of several never decodes one nobody can see; over its corner, Pause (**Space**) and Enlarge (**F**). Space and F act on the file whose figure has the keys, else the first whose middle is in sight (the only layout read, made when the key is pressed), else the first. A still with `parts` gets `drawParts`: a numbered `button` at the corner of each box, and a light (`.jet-wn-spot`, a 9999 px shadow dimming the rest) and a label placed from the box as percentages in CSS custom properties; pointing at a dot or focusing it shows them, a click keeps them until the next click or a click on the still, and nothing is measured or runs before. The dots are named for a screen reader (number, part, what it does) and the label is `aria-hidden`. Enlarged, `.jet-wn-big` covers Obsidian's window inside the modal, the window under it inert, a still with its parts again; ← → step to the next page's first file (back to the window at a page without one), and F / Esc return at the same moment. A file that lands redraws only its own figure, so a playing recording is not restarted. Object URLs are revoked on close |
| The row in Jet's list | `modal/jet-modal.ts` (`drawWhatsNew`, `selectWhatsNew`), `whats-new/due.ts`, `main.ts` (`host.whatsNewRow`, `host.whatsNew`) | Asked once per window: due when the option is on and this version is newer than the higher of `whatsNewSeen` and this device's copy (none seen, as on a new install: due). It is one element in a column above `.jet-list` (the column is made only while the row is offered: any box around the list makes its layout dearer each time the window opens, so without the row the window is built as before), `role="option"` in a listbox of its own (the input's `aria-controls` names both), never an `Entry`: `paint`, `render`, sorting, ranking and the number keys never see it. The selection starts on the first result; `move(-1)` from the first result selects the row (`aria-activedescendant`, the footer's ↵ What's new, the preview let go), ↓ goes back to the first result and ↑ to the last. A later paint of the same search keeps it chosen; a new search, a click or the pointer on a result, a chip or a filter chosen, or Explain lets it go, and Explain keeps it out of reach. Chosen, it takes the keys from a chosen chip (`releaseChip`), so Esc and the footer are the row's. While it is chosen the footer says what Esc does there (close help, clear, close) and keeps help's own entry. Enter, a click, or any open key on it: What's new opens and Jet closes. × hides it: the version is seen |
| Telling or not | `settings-tab.ts` (the Version card), `whats-new/dialog.ts` (the footer) | *Tell me what's new after an update* (on by default); *Don't tell me after updates* turns it off from What's new. Off, the row is never offered; What's new still opens from the command and the card |
| Removing them | `main.ts` (`forgetOldMedia`) | Once a session, one tick after the first Jet window opens, or when What's new opens first: when `localStorage` names a kept version other than this one, the database is deleted and the key removed |
| Making them | the maintainers' recording tools, `scripts/whats-new-media.mjs` | Recorded per change at twice the pixels and cut to a 1280 × 800 H.264 MP4 with a WebP poster; a still is a reference image's scene shot again without its numbers by the maintainers' screenshot tool, at most 1280 px wide, named `<name>.still.webp` with `ref` naming the reference image, and each of its parts' boxes measured from the page as it is shot; `measure` fills in their kind, size, bytes and SHA-256 in `whats-new.json`, committed because the same encode is not the same bytes everywhere. Nothing is attached to a release |

Nothing of it runs at start: the command is a closure, `DATA` stays a string, and the window's DOM is made in `onOpen` and emptied in `onClose`. A sentence is drawn as text, with `code` as code (`format.ts`); nothing is read as HTML.

#### How it is tested

| What | Files |
|---|---|
| The text from the changelog: order, kinds, capitals, detail, guide anchors, a page's lead and points and the build stopped on another shape, a still's parts from the reference's rows (1 to 5, each box inside the still, the build stopped otherwise), the table's length against the `n` measured with its still, the 80 KB cap, the row's words, the guide's anchors | `test/whats-new-data.test.ts`, `test/release-notes.test.ts` |
| The text in the plugin, dates and counts; a release's pages, and their totals against the real changelog | `test/whats-new-notes.test.ts` |
| The window: header, pages, the page of other changes, kind labels, the guide button, a page's lead and points, groups, the keys, clicks, the tree and the dialog, narrow, the footer | `test/whats-new-dialog.test.ts`, `test/whats-new-format.test.ts` |
| The media in the window: when each release's files start, the page on screen's first, posters first, the place and its size, playing, pause and Space, reduced motion, files one under another and only the landed one redrawn, a still's dots, light and label (pointed at, focused, kept, let go, enlarged), Retry, Enlarge and its keys, object URLs | `test/whats-new-dialog-media.test.ts`, `test/whats-new-css.test.ts` |
| The store: once, kept, at the installed version's tag, a wrong size, Retry, listeners, no IndexedDB, removal; a busy server asked again, GitHub then the mirror, a wrong SHA-256, giving up after the last try, a missing file not asked again, three at a time, the page on screen's first, a kept file without a turn, closing | `test/whats-new-media-store.test.ts` (against `fake-indexeddb`) |
| Asking again: the waits, which answers, the last try, Retry-After; the queue's turns and order; the GET's statuses | `test/retry.test.ts`, `test/whats-new-queue.test.ts`, `test/whats-new-download.test.ts` |
| The files: committed at the size the manifest says, each in one release only, none unused; the workflow attaches none | `test/whats-new-data.test.ts`, `test/whats-new-media-script.test.ts` |
| The copy on jsDelivr after a release: every file and poster, each checked, asked again in rounds past a refusal, given up on in under four minutes, a request's time limit; its own job after the release, with read-only permissions | `test/whats-new-mirror-script.test.ts` |
| Removing them after an update, and only then; nothing at start | `test/main.test.ts` |
| The row: shown with nothing typed and while searching, the first result still selected, ↑ to it, ↓ and ↑ from it, Enter and clicks, ×, a later paint and a new search, its ARIA, not one of the list's rows | `test/modal-whats-new.test.ts` |
| When the row is due: versions compared by number, the higher of two, update, patch, new install, downgrade, off | `test/whats-new-due.test.ts`, `test/main.test.ts` ("the row after an update or a new install": a new install, and one on a device that has seen this version) |
| Only the three downloads call `requestUrl`, and What's new only for its files in Jet's repository, on GitHub or jsDelivr's copy | `test/network-guard.test.ts` |
| The command, one window, unload, the Version card | `test/main.test.ts` |

## 7. Control flow

The important events, followed through the parts of section 6. 7.1 to 7.8 follow a note's paths, with the Files steps where they join (a start, a keystroke, a failure); 7.9 to 7.13 follow a file's own: Files turned on, a file changing, a files query, OCR, and a skipped file. The failure paths are in 7.6.

### 7.1 Plugin start and the first index

```mermaid
sequenceDiagram
    autonumber
    participant O as Obsidian
    participant P as plugin main.ts
    participant F as Feeder
    participant C as JetClient
    participant W as worker
    participant I as IndexedDB

    O->>P: onload
    P->>P: loadData, normalizeData
    P->>P: make Feeder, Search, ScopeKeeper, Meaning, host (no reads)
    P->>O: addCommand x6, addSettingTab
    P->>O: onLayoutReady(listen)
    Note over O,P: nothing else has run: no worker, no vault read, no listener
    O-->>P: layout ready
    P->>O: key listeners, 9 events
    alt indexedAt is null (first run)
        P->>P: timer FIRST_BUILD_DELAY_MS (3 s)
        P->>F: wake, ensure
        F->>C: call open
        C->>W: start worker (blob URL)
        W->>I: load saved index (none)
        W-->>F: loaded false
        loop newest notes first, batches of 100
            F->>O: cachedRead x100, gather in slices of 8 ms
            F->>W: batch (last on the final one)
        end
        W->>W: every 20 s: merge and save what it has
        W->>I: final merge and save
        F->>P: onReady: indexedAt = now, resend scope sets
    else a saved index exists
        Note over P,W: nothing runs until the first search
        O->>P: first search (host calls wake)
        P->>F: ensure
        F->>W: open, load saved index
        F->>W: mtimes, then delete gone and upsert stale notes
        F->>P: onReady
    end
```

The sequence shows start-up from `onload` to "ready" in both cases. What the user sees:

| Step | What is visible |
|---|---|
| `onload` finished | Eight commands in the palette (Search notes, Search in this note, Report issue, Explain why a note is found, What's new, Review skipped files, offered only while Files is on, and the two trace commands, which are offered only when they can be used), each with an icon for the phone's navigation bar and toolbar, and Jet's settings tab. Nothing else, unless "Also record the next start" is on: then a trace has begun (6.15). `test/main.test.ts` asserts zero note reads, zero vault listeners, zero workers |
| Layout ready | Shift-Shift works. Opening Jet shows recents and names at once (Tier 0 is built one tick after the modal paints, from Obsidian's file list) |
| First run, during the 3 s wait | Names, aliases and paths already match |
| Build running | The modal's status line says "Indexing 300 of 1500...". Names match as you type; headings, tags and properties match too (`MetaIndex`, while `indexNotReady`); the worker answers over the batches it already holds, so recent notes are searchable first. The settings Index card says "Building: x of y notes" |
| Build finished | `indexedAt` saved; the status line clears; headings/tags matching from the cache stops (the index covers them) |
| Later starts | Index card says "Saved; loads on the first search". The first search loads the saved index (views over one buffer, a few ms), then catches up by modified time: only changed notes are read |
| 10 minutes without a search | `wake`'s timer saves the index, stops the worker, resets the feeder. The next search starts it again |
| Files on, layout ready | `plugin.files` is made (`newFiles`): the files feeder starts listening through the vault handlers, and nothing else runs. `test/main.test.ts` ("with Files on, waits for the first files search before starting its worker") asserts no `jet-search-files` worker yet |
| Files on, the window opens | the recents paint, then `filesApi.wake()` starts the doc worker and opens its index, so the first files answer does not wait for loading. The first files search starts the catch-up (7.9) |

Rules behind the sequence:

- **Nothing at start** (`FIRST_BUILD_DELAY_MS` and the lazy worker). The first build starts a few seconds after the layout is ready, and only the first time. After that the index loads on the first search.
- **Newest first** (`building_` sorts by `mtime` descending): recent work is searchable soonest.
- **Slices.** `read` gathers each note inside `sliced`, yielding every 8 ms, so Obsidian stays smooth. A hidden window does not slow it, because the yield is `scheduler.yield` or a `MessageChannel`, never a timer.
- **A cleared or rebuilt index stops an old run** (`gen`, `Cancelled`), so a second worker cannot start.
- **A long first build saves what it has** every `BUILD_SAVE_MS` (20 s), so an interrupted build resumes by modified time.

### 7.2 A keystroke

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/arch-keystroke-dark.png">
  <img alt="One keystroke. The key reaches refresh, then the files search, which sends the query to the doc worker first and then calls Search.list. The names index answers in the same frame and composeHits paints the first list. The query goes to the router and engine in the notes worker and the hits come back to composeHits. The doc router's file hits come back to the paint. Lines for the rows come last." src="assets/arch-keystroke-light.png">
</picture>

```mermaid
sequenceDiagram
  autonumber
  participant K as Key (the box's edit)
  participant M as JetModal
  participant S as Search
  participant N as NameIndex
  participant W as Worker
  participant C as composeHits
  participant P as Paint
  K->>M: edited
  M->>M: refresh(): chips, scope, meaning state, ++listSeq
  M->>S: host.list(text, paint, scope, filters)
  S->>N: match(namesQuery(text), limit 40)
  N-->>S: NameHit[] (same frame)
  S->>C: compose(tier0, reply = null)
  C-->>S: Titles block only
  S->>P: paint (guarded by listSeq)
  P-->>M: rows drawn, selection kept
  S->>W: query(text), seq n (after feeder.ensure)
  Note over W: a queued newer query makes this one stale
  W-->>S: hits, terms, rare
  S->>C: compose(tier0, reply)
  C-->>S: Titles, then In text
  S->>P: paint
  S->>S: excerpts for the first 24 rows (cachedRead)
  S->>C: compose(tier0, reply, excerpts)
  S->>P: paint (rows gain their excerpt line)
```

The sequence shows one keystroke with no stale cases and Files off: a synchronous paint from Tier 0, then the worker's reply, then the excerpts. With Files on the same sequence runs inside `FilesSearch.run`, which sends the files query just before step 3 and holds the first paint at most 6 ms for a warm doc worker; 7.11 follows the files side.

1. **The key.** The search box's edit (6.7, the search box) calls `JetModal.refresh()` directly, once the editor has drawn it. There is no debounce: the worker's latest-wins rule does that job. `refresh` finishes any filter pieces into chips, parses the typed scope name, works out the meaning mode, increments `listSeq`, and calls `host.list`.
2. **The host.** `JetHost.list` wakes the worker (resetting the ten-minute sleep timer) and calls `Search.list`, or, with Files on, `FilesSearch.run`, which sends `docs:query` first and then calls `Search.list` with its own painter (6.6).
3. **Names, in the same call.** `Search.list` works out the allowed set (scope and filters), strips the operators for names (`namesQuery`), and calls `NameIndex.match` with `limit: 40`. If the index is still building, `MetaIndex.match` runs too. Typical cost of the names index alone is 0.26 ms at 10,000 notes (1.8 ms at 50,000), measured in Node.
4. **First paint, synchronous.** `compose(tier0, null, ...)` builds the Titles block. `paint` runs inside the same event handler: the pooled rows are refilled and the previously selected note stays selected. In the in-Obsidian comparison (real key events, a result list watched until it settles), the first change of the list lands a median 4.0 ms after the last key at 10,000 notes (3.4 ms at 1,000), including the wait for the next painted frame. If Tier 0 has nothing yet, the status reads "Searching...".
5. **The worker.** The same call awaits `feeder.ensure()` (instant once the index is open; the first search after launch also opens it from IndexedDB, 21 ms at 10,000 notes) and sends the query with a new `seq`. If another query is already queued behind it, the worker answers it as stale without running it. The engine alone takes a typical 0.18 ms per keystroke at 10,000 notes (1.6 ms at the 95th percentile).
6. **The reply.** `JetClient.query` returns `null` unless this is the latest `seq`. `rare` and `terms` come with the hits. With quoted phrases, `filterPhrases` runs first; with two or more words and no quotes, `boostSequences` does (6.6). `compose(tier0, reply, ...)` runs again: the Titles block is rebuilt from the same Tier 0 hits (except non-exact names deferred by `rare`), and the text rows are added. If both lists are empty, the recovery screen is built instead (a spelling suggestion, widening the scope, creating the note; in a scope that holds no note, it says so and offers no spelling).
7. **Second paint.** `out(...)` paints through the modal's guard. The new rows come in below the old ones; the selected note stays selected unless the user never moved, in which case the first row is selected.
8. **Excerpts.** `Search.excerpts` reads the first 24 rows' text with `cachedRead` in parallel and cuts one line each (`cutExcerpt`, a budget of 1 ms for 20 rows of 5 to 20 KB notes in `test/excerpt.test.ts`). `compose` runs a last time with the excerpt map, and the same rows are painted with their second line.
9. **The preview.** `select` has restarted the 80 ms rest timer on each paint that changed the selection. When it fires and the key (path, terms, offset) differs, `Preview.show` renders off the page.

The overall figure is the "settled" time of the same comparison: a median 17.3 ms at 10,000 notes (16.7 ms at 1,000), 26.3 ms at the 95th percentile and 30.6 ms at worst, with no main-thread task over 50 ms during typing (Jet 0.10.2 on Obsidian 1.16.2). That figure includes the worker, the excerpts and the paints, but not the 80 ms preview rest, because the recorder watches the result list only.

### 7.3 A text query in the worker

```mermaid
sequenceDiagram
    autonumber
    participant S as Search (main)
    participant C as JetClient
    participant W as jet-worker pump
    participant R as Router
    participant E as JetEngine

    S->>C: query(text, limit, scope or allow)
    C->>C: seq = ++seq, id = ++id
    C->>W: postMessage {id, req: query}
    W->>W: queue.push, pump
    alt another query is queued behind it
        W-->>C: {id, result: stale}
    else latest
        W->>R: handle(req)
        R->>R: allowOf(req), parseQuery(text)
        R->>E: query(q, limit, now, allow)
        E-->>R: hits, terms, rare
        R-->>W: QueryReply
        W-->>C: {id, result}
    end
    C-->>S: reply, or null if stale or seq is not the latest
```

The diagram follows one query from the main thread to the painted result; the stale branch is the cheap exit.

1. `Search` first awaits `feeder.ensure()` (a no-op once live), then calls `JetClient.query(text, { limit, scope, allow })`. With a quoted phrase the limit is 500.
2. `JetClient.query` takes the next `seq` and calls `call`, which starts the Worker if it is not running, takes the next `id`, remembers the promise in `pending` and posts `{ id, req }`.
3. `scope.onmessage` in `jet-worker.ts` pushes the envelope on `queue` and calls `pump`. `pump` runs if it is idle.
4. For each request, `pump` first applies the stale rule (6.3). A skipped query is answered at once with `stale: true`.
5. Otherwise `router.handle(req)` calls `query`, which wraps `queryOnce` in a `try`.
6. `queryOnce` takes the time, builds the allowed set with `allowOf` (a scope id gives that scope's path set, an array of ids gives their union, `allow` gives a path set, nothing gives every note; an unknown scope allows nothing) and calls `parseQuery(req.text)`.
7. `JetEngine.query` does the work of 6.1: `parts()` lists the frozen segments and the delta; `expand` per word and part; `liveNotes` and the `rare` check; the scoring loop over meta and body postings; exclusions; the `allow` filter; the all-words decision; boosts; `TopK`.
8. The router returns `{ seq, hits, terms, rare, ms }`. If `query` throws (a damaged posting), the router resets the engine, deletes the saved index in the background (`store.clear()`) and returns `broken: true` with no hits.
9. `pump` posts `{ id, result }`. `JetClient`'s `onmessage` finds the pending promise and resolves it.
10. `query()` returns `null` for a stale answer or one whose `seq` is no longer the latest. Otherwise `Search` reads `reply.broken` (calls `feeder.recover()`), filters phrases or boosts words in order, composes the list (using `rare`), and asks for excerpts.

### 7.4 A note changes

```mermaid
sequenceDiagram
    autonumber
    participant O as Obsidian events
    participant F as Feeder
    participant W as Worker (Router)
    participant E as JetEngine
    participant D as IndexedDB

    O->>F: modify, create, metadata changed
    F->>F: dirty.set(path, upsert), schedule 100 ms
    F->>O: cachedRead(file), gather in 8 ms slices
    F->>W: upsert {notes}
    W->>E: upsertMany(fieldsFromRaw each)
    E->>E: kill old copy, pending.set, rebuild delta
    W->>W: changed(): restart 2 s timer
    Note over W: 2 s of quiet
    W->>E: wantsMerge? merge()
    W->>D: save: base if new, sidecar, meta
```

The diagram follows an edit from Obsidian's event to the saved index; delete and rename use the same path with other messages.

**An edit or a new note**

1. `vault` `modify`, `create` and the metadata cache's `changed` event all call `Feeder.touch(file, "upsert")` (non-markdown files are ignored). The `dirty` map holds one entry per path.
2. `schedule(100)` starts a timer if none is waiting. When it fires, `flush` runs.
3. `flush` skips work while the index is not live (the catch-up will find it) and defers while a build or catch-up runs. Otherwise it resolves the paths to files, reads their text and gathers each (`read`), in batches of 100.
4. Notes marked `delete` since, or whose file is gone, are dropped from the batch. The rest go in one `upsert` request.
5. The router maps each `RawNote` through `fieldsFromRaw` (the tokenizing), calls `engine.upsertMany`, gives the note a vector when meaning is on, and calls `changed()`.
6. `upsertMany` kills the old copy of each path, puts the new `NoteInput` in `pending`, and rebuilds the delta once (below 256 pending), or freezes the pending notes into a segment (at 256 or more).
7. `changed()` clears and restarts the `IDLE_MS` = 2 s timer. After 2 quiet seconds: `merge()` if `wantsMerge`, then `save()`. A merge makes a new base, which is written in full; otherwise only the sidecar and meta are written.
8. `onChanged` on the feeder re-runs the open search, so a result list updates as notes change. With the box empty there is no search to run: the recents are not searched.

**The note being typed in.** `editor-change` calls `feeder.typing()`, which only resets a timer. After 300 ms without keys, `sendOpenNote` gathers the note from the editor's text and sends `upsert` directly, with `mtime` set to now so that the file event that follows is not skipped by an mtime comparison. A worker that went to sleep since the key is not restarted for this: the next start's catch-up reads the file.

**A delete.** `delete` event, `touch(file, "delete")`, flush within 100 ms, `delete {paths}` before any upsert of the same flush. The router calls `engine.delete` (tombstone, or removal from `pending`), drops the note's vector, removes it from every scope set, and calls `changed()`. A note deleted while its change was still being read stays deleted: `flush` checks `dirty` again after the read.

**A rename** (`Feeder.rename`):

1. Renamed to a non-markdown extension: the old path is a delete.
2. Not live yet, or moved into an excluded folder: the old path is a delete and the new path a `touch` upsert (if not live and not busy, nothing: the start catches up).
3. Live: if a delete is waiting for the destination path (a sync's "delete B, rename A to B"), `delete [to]` goes first. Then `rename {from, to}`: the engine moves the path (`ids` map and `renamed`, or `pending`), the router also moves the vector and every scope set's entry. Both pending entries are removed from `dirty`.
4. A `touch(file, "upsert")` follows, because the note's name terms changed with its path: the full note is sent and `upsertMany` replaces the renamed copy.
5. `engine.rename` also kills a note already at the destination, so a reused path never keeps its old text. The message `rename` is posted when the delete's reply arrives, and the upsert by a 100 ms timer; if the delete took longer than the timer, the upsert could reach the worker first and `rename` would then tombstone it. No test covers this order.

**At load.** If the worker was asleep or Obsidian was closed, none of this ran; the catch-up compares every note's mtime with the index's and sends the difference.

```mermaid
stateDiagram-v2
    accTitle: The life of a note in the engine
    [*] --> Pending: upsert
    [*] --> Frozen: first build batch, or load
    Pending --> Pending: upsert again, delta rebuilt
    Pending --> Frozen: 256 pending, or a merge
    Pending --> [*]: delete
    Frozen --> Dead: delete, or upsert of the same path
    Dead --> [*]: a merge drops it
```

The diagram follows one note through the engine: a changed note waits in the delta, is frozen into a segment of its own, and a later change or delete leaves a tombstone until a merge writes the segment again without it.

### 7.5 A question

```mermaid
flowchart TD
    accTitle: A question from the box to the shown line
    Q["Typed text"] --> P["Filters and scope pieces removed"]
    P --> R{"isQuestion?"}
    R -- "no" --> W0["Words only"]
    R -- "yes, meaning available" --> M["meaningState: both, meaning or words"]
    M --> W["Word search: Tier 0 names, then worker query"]
    M --> N["byMeaning: embed question, flat scan, top 50"]
    W --> L["layoutBoth: groups, first or ranked"]
    N --> L
    M --> A{"answers on, not title only?"}
    A -- "yes" --> T["wait 250 ms, text unchanged?"]
    T --> POOL["answers:pool, 50 by words and 50 by meaning"]
    POOL --> READ["cachedRead each note, find body start"]
    READ --> RANK["answers:rank, best line per note"]
    RANK --> ORD["answerOrder: lines, or lines fused with meaning"]
    ORD --> SHOW["Answers list: line, figures coloured, meter"]
    L -. "replaced once answers paint" .-> SHOW
```

The flowchart shows a question from the box to the shown line. Words and meaning are painted first; the answers list replaces them only if it finishes for the text still in the box.

1. **Read the text.** `JetModal.refresh` pulls filter pieces out (chips) and applies scope pieces. The rest is the search text.
2. **Decide the mode.** `meaningState` calls `isQuestion` and `isLongSearch`, reads `questionShows` and the `⌘J` pick, and returns `{on, mode, offered}`. With no model, meaning is off and the question is searched as words.
3. **Show something at once.** `Search.list` paints Tier 0 names in the same frame. In "both" it also paints a "By meaning" header ("Searching by meaning...").
4. **Words.** `feeder.ensure()`, then `client.query` with the scope or the `allow` set. Each query has a `seq`; a newer query makes an older one answer as stale.
5. **Meaning.** `feeder.ensureMeaning()` loads the model on the first question of the session. `client.nearest` embeds the question (64 pieces) and scans the vectors. It has its own sequence number (`nearSeq`), so a question does not cancel the words typed for the same search.
6. **Join.** Rows from the two lists are laid out by `layoutBoth`. Excerpts are cut from Obsidian's cached text.
7. **Answers.** If the answers conditions hold (section 6.11 step 1), `Search.answers` starts in parallel. After 250 ms of rest it pools, reads, re-ranks in the worker, and orders. Every await checks `this.current?.text === text`; a changed box ends it.
8. **Replace.** When the answers reply is the latest (`answerSeq`) and non-empty, `done()` stops the earlier lists from painting and the "Answers" list is painted. The first row is selected unless you moved the selection meanwhile.
9. **Stale or empty.** If a newer search is queued, `rankAnswers` returns `null` and the reply is `stale`; the words and meaning lists stay.

### 7.6 Failure paths

What can go wrong, what the user sees, and what the code does. Most of these are held by a test (section 14 names them); a few are by design only.

| What fails | What the user sees | What happens | Where |
|---|---|---|---|
| IndexedDB is not available | Search works; the index is rebuilt at each start | The worker uses an in-memory store | `jet-worker.ts` (`memoryStore`) |
| The saved index is another version, or cannot be read | A rebuild, with the usual "Indexing" status | `open` replies `loaded: false`; a half-loaded engine is reset to empty first | `Router` `open` |
| A query hits a damaged posting | One empty result, then a rebuild | The router resets the engine, deletes the saved index and replies `broken: true`; the feeder's `recover()` builds again | `Router.query`, `Feeder.recover` |
| The worker throws or stops | The next search starts a fresh worker | `JetClient.onCrash` rejects pending calls; the feeder bumps its generation so an old run cannot refill the index | `jet-client.ts`, `Feeder.reset` |
| The worker is asleep | The first search after ten idle minutes takes a few ms longer | `ensure()` starts it, opens the saved index and runs the catch-up | `main.ts` `wake`, `Feeder.ensure` |
| An answer arrives for text you have already changed | Nothing: the list stays as it is | Dropped in four places: the worker (`stale`), the client (`seq`), `Search` (the text check) and the modal (`listSeq`) | 6.6 |
| A note is deleted while its change is being read | The note stays gone | `flush` checks the dirty map again after the read | `Feeder.flush` |
| "Delete B, rename A to B" from a sync tool | B shows A's text, not B's old text | The feeder sends the waiting delete first; the engine kills a note already at the destination | `Feeder.rename`, `JetEngine.rename` |
| Rebuild is pressed during a build | One build, not two | The older run throws `Cancelled` at its next step | `Feeder.gen` |
| The Obsidian window is hidden | Jet does no embedding work | `whenVisible` holds the meaning batches | `Feeder.embedMissing` |
| The meaning model file is missing or truncated | Word search carries on; meaning switches off with a notice | `onMeaningBroken` removes the file and sets `meaning` to false | `main.ts`, `Feeder.loadMeaning` |
| The model download is wrong (checksum, HTTP error) | A message in the confirm; nothing is installed | `install` throws before packing | `meaning/install.ts` |
| `data.json` is hand edited, synced from a newer version, or has a wrong type | The plugin starts; a bad value becomes its default | `normalizeData` reads field by field; unknown keys are dropped | `data.ts` |
| A private Obsidian API is missing | The feature falls back (a dialog instead of a settings page) | Every access is optional-chained and returns a neutral value | `internals.ts` |
| Jet is turned off while `onload` waits for data | No leftover timers or listeners | `unloaded` and `built` flags; every timer is registered for cleanup | `main.ts` |
| A quoted phrase search reads many notes | The list appears when the reads are done | After the awaits, `list()` checks the box still holds the same text | `Search.list` |
| A very large note or heading | It is indexed up to a limit | The body is cut at `MAX_BODY_CHARS`, a heading at `MAX_HEADING_CHARS` | `fields.ts` |
| The doc worker throws or stops | The notes search carries on; the Files line says none found for that search | `DocClient` rejects pending calls and stops; `JetFiles` forgets its open and catch-up, so the next call starts a new worker, opens the index and catches up | `doc-client.ts`, `files.ts`, `FilesSearch.run` |
| A file hangs, loops or eats memory in its reader | The file is listed as too long or crashed in Skipped files; other files go on | The watchdog terminates the extraction worker past its time or after its beat stops; the file is tried once more alone, then left out | `pool.ts`, `DocRouter.finish` |
| The window dies while files are read | At the next start, the files in flight are read again one at a time; the one that did it is left out as crashed | The in-flight marker on each row | `DocRouter.load` |
| A file changes while it is read, or is stored online only | It waits under *Waiting for sync* and is read once it holds still | `changing`, the 1.5 s wait, the online-only ask, looks after 1 minute, 10 minutes and an hour | `DocFeeder`, `DocRouter.dispatch`, `JetFiles.watchSync` |
| A file is encrypted, damaged or of a variant no reader handles | It is listed under its reason; its name is searchable | A typed `ReadError` becomes a reason; anything else is a reader bug | `extract.ts`, `pool/reasons.ts` |
| A files index of another layout | The files are read again; the old index is cleared | `DOC_INDEX_VERSION` checked at open | `DocRouter.load` |
| A second window on the same vault | It answers from the index; it reads and writes nothing, until the writer lets go of the lock: its worker then ends, and its next one writes | The Web Lock `jet-docs/<vault>` | `writer-lock.ts` |
| An OCR pack's manifest or file does not match its pin | The install stops; nothing of that pack is stored or run | `checkManifest`, `checkFile` before writing | `ocr/packs.ts`, `ocr/install.ts` |
| An OCR engine hangs on a picture | That picture fails; the next starts a fresh OCR worker | The client kills the worker past the picture's time | `ocr/client.ts` |
| The worker catches an error and carries on (a save, a read of the saved index, a vector read) | Nothing at the time; the report lists it under Problems | `tell` posts an event with a code, the error's class and its place; `JetClient` hands it to `diag.workerEvent` | `jet-worker.ts`, `Router.caught`, `jet-client.ts` |
| An error is caught on the main thread | The same as before; the report lists it | `fail`, `warned` or `noted` print or not, and keep a code, the class and the place, never the message | `src/diag/diag.ts` |
| The explanation cannot be made | "Jet could not explain this search. Try again, or use Report issue to report it." | The answer is dropped, the problem is recorded as `explain.run` | `ExplainPane.ask` |
| The clipboard is refused | The report is selected in the window and a notice says to press Ctrl/Cmd+C | `selectReport` | `SupportModal.copy`, `reportOnGithub` |
| The report is too long for the GitHub link | The browser opens the form with the sentence (if it fits) and the report is on the clipboard, with a notice to paste it | `issueLink` leaves out what does not fit within `URL_BUDGET` | `src/diag/issue.ts`, `SupportModal.reportOnGithub` |
| More than 500 events happen in one trace | The report says "the last 500 kept" | The ring overwrites the oldest events | `Trace.add`, `traceLines` |

Two failures are visible by design: a word the index has no match for shows the recovery screen (a spelling suggestion, widening the scope, creating the note; a scope that holds no note is said to; nothing found is never drawn as an error: every notice is calm, with an info icon, and *Why?* when it found nothing), and a broken saved index shows the build status again.

### 7.7 A report and a trace

The two are separate but share a window: a trace is started and stopped there, and its numbers end up in the report. The parts are in 6.15.

**Recording a trace**

1. **Start.** The command "Start recording a trace" (offered only while no trace runs), Record in Settings, Advanced, Trace, in the report window, or in the search window's settings popover. Each calls `trace.start(settings.traceMinutes)`. With "Also record the next start" on, `onload` does it once, right after `normalizeData`: it clears `traceNextStart`, saves at once, and adds a `plugin loaded` mark.
2. **The ring.** `trace.start` makes the typed arrays (500 events), adds a `start` event, makes its one timer for the chosen minutes, sets `trace.on` and tells its listeners.
3. **What follows.** `main.ts`, through the listener it registered with `trace.onChange`, adds the status bar line (desktop only), shows a notice ("Jet is recording a trace. It stops by itself in 15 minutes. Open Report issue to stop it or copy the report.") and redraws the settings tab.
4. **While it runs.** Callers that already hold the numbers add events behind `if (trace.on)`: `diag` for the worker's starts, stops, crashes and sleeps and for each problem, `Recorder.add` for each search that shows results, `Feeder` for the index opening, a build, the catch-up and each batch of changes, and `main.ts` for the start-up marks.
5. **The end.** "Stop recording", the timer, or `onunload`. `trace.stop` adds a `stop` event (by the person, time up, or Jet turned off), clears the timer and tells its listeners. `main.ts` removes the status line and, unless Jet is being turned off, shows "Jet stopped recording. The trace is in the report, with N events." The events stay until the next start.

**Making and sending a report**

6. **Open.** The command "Report issue", the Open button in Settings, Advanced, a click on the status bar line, or the button in the explanation pane. `JetSearchPlugin.supportInfo(added)` makes a `SupportModal`, and its constructor calls `collect` once.
7. **Collect.** `collect` reads the plugin's own state: the manifest, `Platform`, the settings, the vault's file counts, `diag`, `recorder.summary()`, `trace.state()` and `trace.list()` through `summarize`, and the kept explanation. It does not wake the worker, read a note or send anything.
8. **Draw.** `onOpen` draws the report. If the worker is running, it asks it for `stats` and draws again when the answer comes.
9. **Tick.** Each box (scope names, plugin names, search text and note names in the explanation, the full timeline) changes `ReportOptions`, and the report is collected and drawn again. A trace that starts or ends while the window is open does the same, and redraws the trace box.
10. **Copy.** `formatReport` goes on the clipboard, the same text as on screen. If the clipboard is refused, the text is selected.
11. **Open on GitHub.** `issueLink` builds the link from the sentence in "What happened" and `formatForIssue` (6.15). `openLink` clicks it. If the report fit, a notice says to press Submit. If not, `formatForGithub` is copied and a notice says to paste it into the Support info box.
12. **Submit.** The person reads the form in the browser and presses Submit. Jet has no part in it and does not know whether it was sent.
13. **Close.** `onClose` removes the window's trace listener and the box's timer. A running trace carries on.

### 7.8 Explain a search

```mermaid
sequenceDiagram
    autonumber
    participant M as JetModal
    participant P as ExplainPane
    participant X as Explainer
    participant C as JetClient
    participant R as Router
    participant E as JetEngine

    M->>P: open(selected row, mode)
    P->>P: rest 120 ms (none on opening)
    P->>X: explain(note, mode) through the host
    X->>C: ensure, then explain {mode, text, path, limit 50, allow or scope}
    C->>R: handle explain
    R->>E: explain(query, path, allow)
    E->>E: lookups per word, the real query once, uncut
    E-->>R: WordsExplanation
    R-->>C: reply
    C-->>X: reply
    X->>X: add exclude rule, scope, filters, phrase, then build the views
    X-->>P: Explained
    P->>P: draw, if no newer question was asked
```

The diagram follows one question from the pane to the drawn answer. Nothing before step 1 touches the worker, and the search itself is not involved.

1. **Open.** ⌘⇧E (`toggleExplain`), "Explain this result" in the ⌘K list, "Why?" on the nothing-found notice, the command "Explain why a note is found" (it opens Jet with the newest remembered search and calls `explainNow`), or "Explain a search" in Settings. With nothing typed and no filter, nothing opens.
2. **Choose the mode.** `explainMode` says words or meaning. When both lists are shown it says "meaning" for a selected meaning row, and the pane gets a By words / By meaning switch. The modal gets the class `is-explaining`, and the footer hints change.
3. **Rest, then ask.** `ExplainPane.open` draws the tabs and calls `ask(0)`. Later changes (a different row, a new list, a typed name) go through `ask()`, which restarts a 120 ms timer and a token. Each paint of the list calls `refresh()`, which does nothing unless the pane is open.
4. **Gather.** The modal's callback passes the search as it ran (`ranText`, `ranScope`, the filters, the sort), the note and the heading it is listed under. `JetHost.explain.run` adds the scope names and the sets of paths that the scope, and the scope with the filters, keep.
5. **Ask the worker.** `Explainer.run` awaits `ensure()`, then `client.explain` with the scope or the narrowed paths. `Router.explain` answers a words search through `JetEngine.explain` and a meaning search through `explainMeaning`. It changes nothing in the index.
6. **Add the main thread's facts.** The exclude rule, scope and filter membership, the quoted phrase (one `cachedRead` of the note), and the heading. `searchView` and `noteView` make the sentences and tables.
7. **Draw or drop.** If the pane's token is still the latest, it draws; an older answer is dropped. A failure draws a short message and records `explain.run`.
8. **Follow.** An arrow key moves the selection, `explainSelect` tells the pane, and the pane asks again once it rests. A tab switch, or a note picked under "A note I expected", asks at once.
9. **Add to the report.** "Report issue" in the pane keeps the result (`keepExplained`) and opens the report window with `added`. The explanation shows as the Explain section, marked.
10. **Close.** ⌘⇧E again, Esc (a typed note name first), "‹ Results", or closing the window. `ExplainPane.close` raises the token and clears the timer, so an answer still on its way is dropped.

### 7.9 Files turned on, and the first read

```mermaid
sequenceDiagram
    autonumber
    participant U as you
    participant T as settings tab
    participant P as plugin main.ts
    participant F as JetFiles and DocFeeder
    participant D as doc worker (DocRouter)
    participant X as extraction pool
    participant I as IndexedDB jet-docs

    U->>T: turn on Search files
    T->>T: estimate from Obsidian's file list (no read, no worker)
    T->>U: Start reading your files? (work by kind, time, disk, speed)
    U->>T: Start reading
    T->>P: settings.files = true, save, setFiles(true)
    P->>F: newFiles, catchUp
    F->>D: start the worker, docs:open (with the extraction worker's source)
    D->>D: take the Web Lock jet-docs/vault, write
    D->>I: load manifest, segments, rows (none yet)
    loop the vault in 8 ms slices
        F->>D: docs:diff, 2,000 files
        D->>I: rows queued, names-only entries
    end
    F->>D: docs:diff done
    loop small files first, then newest
        D->>I: row reading, in-flight marker
        D->>X: job (URL, reader, budgets)
        X-->>D: units, flags
        D->>D: tokenize a page at a time
        D->>I: every 64 files, segment, manifest, rows, text in one transaction
        D-->>P: progress (at most every 400 ms)
    end
```

1. **The confirm.** Turning on *Search files* never starts anything by itself. `confirmBuild("first")` asks `FilesUiApi.estimate()` for the work from Obsidian's file list (files by family and kind, their bytes, a time range for each speed and the disk the index will take), and `BuildConfirm` shows it. Nothing is read before *Start reading*.
2. **The files object.** `setFiles(true)` makes `JetFiles` (`newFiles`), with the file types, the size limit, the speed and Never index from the settings, and calls `catchUp()`.
3. **The worker.** The first call starts the doc worker from its packed source (11.2) and sends `docs:open` with the extraction worker's source. The doc worker takes the Web Lock, builds the extraction pool (no extraction worker starts before a file is to be read) and the router, and loads its database: empty the first time.
4. **The listing.** `DocFeeder.catchUp` yields a turn, then walks the vault's files in 8 ms slices and sends batches of 2,000. The router records them 250 at a time with a turn between, so a search typed now is answered between steps. Each new file gets a row and a names-only entry, committed before any file is read: names are searchable within the first commit.
5. **The reads.** The router's job loop hands queued files to the pool, small files (under 1 MB) first, then the newest. Each row is written `reading` with the in-flight marker before its job goes out. The pool reads up to its size at once, one at a time while a query has held it.
6. **Commits.** Every 64 files or 250,000 terms, the batch is built into a segment in steps and committed with the manifest, the rows and the page text in one transaction. Each commit tells the window (`progress`), whose Files line says "still reading" and how many were found so far, and the open search is run again at most every 1.5 s.
7. **The end.** When nothing is queued, the last batch and names are committed and a merge runs if one is due. With Find files by meaning on, the vector stage starts; with OCR on, the OCR run asks for its to-do list (7.12).

A later start of Obsidian with Files on reads nothing until the window opens or a files search runs: the doc worker loads the saved index, and the first files search starts a catch-up that queues only files whose size, date or reader changed.

### 7.10 A file changes

1. **The event.** `vault.on("modify")` (or `create`) calls `files.touch(f, "upsert")`, beside the notes feeder's own `touch`. `DocFeeder.touch` keeps nothing but the path, its size and mtime, and a due time 1.5 s ahead.
2. **The wait.** When the timer fires, a path whose stat moved since is given another 1.5 s. A file still being written, synced or saved in parts waits until it holds still.
3. **The send.** `docs:changed` with the path, its stat and its resource URL. The router compares the stat with the row: the same stat changes nothing; a new one queues the row again (its attempts reset, its old reason cleared). The file's old entry stays searchable meanwhile.
4. **The read.** As in 7.9, steps 5 and 6. When the new entry is committed, the old copy in its segment becomes a tombstone; once a quarter of a segment is dead, or there are too many small segments, a merge copies the live postings into a new one.
5. **A delete** is sent after the same wait as `docs:deleted`: the row, its entry and its text go in one commit. **A rename** is `docs:renamed`: the row keeps its id and its entry (segments hold ids, not paths), and the file is read again for its new name; a Never index rule follows the path. A rename onto another file's path drops that file first.

A file changed while the doc worker was not running is found by the next catch-up, by its stat. A file whose stat changes while it is being read is not indexed from those bytes: it is queued again.

### 7.11 A files query

```mermaid
sequenceDiagram
    autonumber
    participant M as JetModal
    participant S as FilesSearch
    participant C as DocClient
    participant D as doc worker
    participant N as Search (notes)
    participant L as composeResults

    M->>S: run(text, filters, scope, paint, notes)
    S->>S: wantsOf(filters, scope folders)
    S->>C: query(text, limit 40 or 200), seq n
    C->>D: docs:query
    D->>D: hold the pool 150 ms
    S->>N: notes search, with the files' painter
    N-->>S: Titles block (same frame)
    alt the doc worker is warm
        S->>S: wait at most 6 ms
    end
    S->>L: notes, files so far
    L-->>M: paint the Files line and the notes
    D-->>C: hits (or stale)
    C-->>S: reply, or null if not the latest seq
    S->>S: filters on the main thread, 20 rows
    S->>L: notes, files
    L-->>M: paint the files below, never above the selection
    S->>C: excerpts for the first 12 rows
    C->>D: docs:excerpts (one chunk each)
    D-->>S: a line per row
    S->>L: same rows, with lines
    L-->>M: paint
```

1. **Wanted or not.** `wantsOf` reads the filters and the scope. A search for notes only (`kind:note`, a tag, a property) runs the notes search alone, and nothing is asked of the doc worker.
2. **Asked first.** The query is sent before the notes search starts, with a new `seq`, and with `meaning: false` when the window shows this search by words only. `limit` is 40, or 200 when a filter or a scope will drop hits on the main thread.
3. **In the doc worker.** The message calls `router.hold()` as it arrives: no new file starts for 150 ms, and the pool reads one file at a time meanwhile. `drainOrder` answers older queries that arrived with it as stale and handles the newest at once. `DocRouter.search` runs `query` (the files engine), then, when the text asks for words as written (a quoted phrase, a run of Chinese or Japanese characters, a date or time in parts), keeps only the files with a page that holds them, reading the best pages' text first and then up to 8 MB of stored text over the first 60 files. A file name typed with its extension (`report.pdf`) searches the name's words in files with that extension. With Find files by meaning on and a question, the answer is words and meaning fused (6.16).
4. **The notes, meanwhile.** The notes search runs as in 7.2, with `FilesSearch`'s painter. Its first paint waits for the files only when the doc worker is running, and then at most 6 ms. A paint with no row while more of the notes' search is to come is not their answer: the files wait for the one that is.
5. **The reply.** `DocClient.query` returns `null` for a stale reply or an older `seq`. `FilesSearch` checks its own `seq`, drops hits the filters, the scope's folders or the file's stat leave out, and makes 20 rows with their best pages.
6. **The paint.** `composeResults` places them (6.6). `keepBelowSelection` keeps any file that would land above the selected row just below it.
7. **The lines.** `docs:excerpts` for the best page of the first 12 rows, with the reply's `terms` so the query is not run again. The router reads the one text chunk that holds each page (16 decoded chunks are kept), cuts a line with the notes' `cutExcerpt`, and returns it with its label and "of" count. The same rows are painted again with their lines.

The preview of a file row asks for a page's worth of text the same way (`width`). For a PDF the router cuts a line for each line of the page that holds the words (`cutHitLines`, 10 at most, about 1,600 characters), so the reply stays small and the main thread only lays it out. A PDF's page itself is drawn by Obsidian's PDF.js from the file, after the selection rests 150 ms.

### 7.12 OCR while the computer is idle

1. **Turned on.** *Search text in scans and images* opens its confirm: the scanned pages and pictures found, the packs each engine needs and their size from the pins, and the time as a range. After the confirm, `Ocr.install` downloads each pack's manifest, checks it against its pin, downloads each file, checks it against the manifest, and writes the pack to `ocr-packs`, the manifest last.
2. **The start.** `startOcr` runs when the doc worker has opened its index (`onOpened`), never at Obsidian start. It makes an `OcrRun` with the language plan and its signature, and listens for keys anywhere in Obsidian and for files searches, each of which pokes it.
3. **The list.** `docs:ocr-todo` returns, per indexed file, the pages only OCR can read that are not done by this signature (a picture is its unit 1).
4. **The wait.** The queue takes one picture at a time, and only after 2 seconds without a poke.
5. **The read.** A scanned PDF page goes to the OCR worker as the file's resource URL and the page number; the worker fetches and decodes it. A picture's bytes are read by the vault adapter and handed over. The cache is asked first, by the SHA-256 of the picture's bytes and the route. The engine runs; a poor reading tries the picture turned, or the other engine. A picture past its time kills the OCR worker; the next one starts a fresh worker.
6. **The commit.** The text of a file's pages goes back with `docs:ocr`. The router reads the file's stored units, replaces the read pages, tokenizes the file again a page at a time and puts it in the next batch, as a read would be; its old entry answers until the new one is committed. The pages are marked done with the signature. Pages read with no text, or with confidence under 0.65, are done with no text.
7. **Pause and progress.** Pause holds the queue after the picture in hand. The Files settings show pages and images read and the time left, redrawn at most once a second.

Turning OCR off, or Files off, stops the run, the queue and the OCR worker. A new OCR version or other languages change the signature, so pages read before are listed again and read again (the cache serves those it still knows).

### 7.13 A skipped file and Retry

1. **Left out.** A file that cannot be read gets one reason (`pool/reasons.ts`): from a rule before the read (`no-reader`, `never`, `over-size`), from a reader's typed error (`over-limit`, `timeout`, `corrupt`, `password`, `unsupported`), from the pool (`crashed` after a second death, `reader-bug` for an untyped throw, `unreadable` for a failed fetch), or from what the read found (`no-text`, `ocr-needed`, `over-text` for a file indexed in part). A rule or a limit leaves the row `skipped`, a fault of the file `failed`; a file indexed in part stays `indexed` with its reason. Its name stays searchable.
2. **Listed.** *Skipped files* (`SkippedModal`) asks `docs:skipped` and groups the files by reason in a fixed order (scans and images, password, too large, over a reading limit, damaged, not supported, too long, waiting for sync), three each and then "Show N more". Only the rows in view are in the page.
3. **Retry.** `docs:retry` queues the files again with the longer time budget (90 s instead of 20 s). *Index anyway* (for files over the size limit, up to 2,000 MB) also lifts the size limit for those files. A file waiting for sync is looked at again at once.
4. **Never index.** Acts at once, with Undo in a notice for ten seconds. The rule goes to `settings.filesNever` and to the doc worker (`docs:config`); the file's text leaves the index and its name stays.
5. **Again by itself.** A skipped or failed file is read again when its size, date or reader version changes, or when the limit that stopped it is raised.

## 8. Invariants, and where they are enforced

A rule is only a rule if something fails when it is broken. Each row names the code or the test that holds it. Where the only enforcement is a comment, the row says so.

### 8.1 The engine, the index and the worker

| Rule | Why | Enforced by |
|---|---|---|
| Notes and queries go through the one `tokenize`; only the `parts` option differs | A word typed must match the word stored | `src/engine/analyzer.ts`; `test/analyzer.test.ts` ("adds compound parts for notes, not for queries"), `test/qa2-text.test.ts` |
| Nothing is stemmed at build time; word forms are found at query time by root group | Changing languages in settings must not need a rebuild, and start-up must not grow | `buildSegment` never calls `STEMMERS`; `rootGroup` in `expand`; `test/jet-engine.test.ts` ("finds other forms of a word below the exact word, in the chosen languages only") |
| Terms are sorted by UTF-16 code unit and searched with `lowerBound` | A different sort order than the comparison makes every lookup miss | `writeSegment` (`.sort()`), `src/engine/typos.ts`; `test/typos.test.ts` ("prefix range") |
| Typos and fuzzy prefixes are added only for a word whose own matches are in fewer than `TYPOS_BELOW` live notes | `world` must not bring `would` and `words` | `liveNotes`; `test/jet-engine.test.ts` ("leaves typos out for a word the vault has") |
| The typo gate counts live notes, not postings | A dead copy or three word forms in one note must not turn typos off | `liveNotes`; `test/qa-search.test.ts` ("the typo gate (TYPOS_BELOW) counts notes, not postings") |
| Results rank by words matched, then score | A note with a literal typo must not beat the note meant; a note with more of the words must come first | `byScore`; `test/jet-engine.test.ts` ("needs every word when some note has them all, else any"), `test/qa-search.test.ts` (33 words) |
| A rare exact word ranks above its forms and near spellings | One mention of `trips` must not sit under every note named `Trip` | `RARE_FLOOR`, `RARE_OTHERS`; `test/jet-engine.test.ts` ("a word the vault has in only a few notes") |
| A delta or later batch is scored with the first segment's averages, and idf counts every part | Notes from different segments must compare fairly | `addBatch`, `rebuildDelta`, `otherDf`; `test/jet-engine.test.ts` ("merges batches into the same results as one build") |
| A tombstoned note is never returned, counted or listed | A deleted note must not reappear, and `mtimes()` must not hide it from the catch-up | `dead` checks in `query`, `mentions`, `docFreq`, `load`; `test/qa-search.test.ts` ("a note deleted before a sidecar save is not listed as indexed after load") |
| A saved index of another version, or one that cannot be read, is rebuilt, never fatal | A crash loop at start is worse than a rebuild | `Router.handle` `open`; `test/router.test.ts` ("rebuilds an index of another version or one that cannot be read"), `test/qa2-index.test.ts` (sidecar, damaged posting) |
| Base, sidecar and meta are written in one transaction | A crash must leave the old index or the new one, never a mix | `idbStore.save` in `src/worker/store.ts` (no test uses real IndexedDB; the in-memory store is used) |
| Tokenizing never runs on the main thread | A phone gathering 15,000 notes must keep typing smooth | `RawNote` is text and cache data only (`gather.ts`); `fieldsFromRaw` runs in the router; `test/router.test.ts` ("reads fields from what Obsidian gathered") |
| A body is cut at `MAX_BODY_CHARS` and a heading at `MAX_HEADING_CHARS` | A huge note or a pasted blob as a heading must not stall or fail a build | `fieldsFromRaw`; `test/qa2-index.test.ts` ("one note with a huge heading line") |
| The worker starts on the first call, never at Obsidian start, and the first build waits 3 s | Obsidian's start must pay for nothing | `JetClient.start` (called from `call`); `FIRST_BUILD_DELAY_MS` in `src/main.ts`; `test/qa2-index.test.ts` ("a first build longer than the worker's 10-minute sleep") |
| An older run of a build or catch-up stops when the index is reset | A cleared index must not be refilled by the run that started before | `Feeder.gen`, `alive`, `Cancelled`; `test/qa2-index.test.ts` ("Rebuild while the worker is asleep") |
| A note deleted while its change is being read stays deleted | A late read must not bring it back | `Feeder.flush` re-checks `dirty`; `test/qa2-index.test.ts` ("a note deleted while its change is being read") |
| A client answer older than the latest query is dropped | A slow answer must never overwrite a newer list | `JetClient.query` (`r.seq !== this.seq`); `test/qa-search.test.ts` |
| The engine and the worker keep no support state: they import only `diag/error-facts`, and the worker reports what it caught as an event | The index and its thread must not depend on the report, and an error's text must not leave the worker | `jet-worker.ts` `tell`, `JetClient` `diag.workerEvent`; `test/diag-cost.test.ts` ("the engine and the worker do not use its memory ...", "the engine does not even tell the worker's router about errors ..."), `test/diag-events.test.ts` ("an event from the worker is kept as a problem, and is no answer to any request") |
| `JetEngine.query` does not know `explain` exists, and the explanation reads the index the way a query does | Explaining must never change a search | `JetEngine.explain` builds a `Kit` from the query's own lookups; `test/explain-engine.test.ts` ("the query code never mentions it", "reads the same index as a search: nothing it does changes the next search"), `test/explain-worker.test.ts` ("changes nothing: the next search is the same") |

### 8.2 The keystroke and the screen

| Rule | Why | Enforced by |
|---|---|---|
| A keystroke paints Tier 0 before it asks the worker | Names must appear in the frame of the key; the worker is a round trip away | `Search.list` calls `out(...)` with the Tier 0 compose before `feeder.ensure()` and `client.query`; `test/search.test.ts` ("finds notes by heading, tag and property in the same frame") |
| The name index is built when the modal opens, not in the first keystroke | Building 10,000 notes of names inside a keystroke blocks the page (29.5 ms measured for the first letter) | `JetHost.list` calls `Search.warm()` after the recents; `test/search.test.ts` ("builds Tier 0 just after the modal's first paint") |
| Everything that depends only on a note is folded when the note is added | Re-folding all names per keystroke would cost more than the match | `NameIndex.text()` and `build()`; performance tests in `test/names.test.ts` (1 ms p95 for 2,000 items, 8 ms for 20,000) |
| Highlight ranges are always into the text as written | A highlight in folded text would mark the wrong characters for accented, ligature or composed text | `Folded.start`/`end`, `toRanges`; `test/names.test.ts` ("is case and accent insensitive, with ranges on the text as written") |
| A note appears once in a list | Two rows for one note break selection by key and look like a bug | `shown` set in `composeHits`; `layoutBoth` dedupes by path; `test/search.test.ts` ("shows a note once, under its name when the name matches") |
| A note in a folder left out is never listed, by its name, a heading, a scope or a filter, nor counted in a menu | The setting says such folders are never searched, and the index alone leaving them out let their names through | `SearchedNotes` shared by `Search`, `ScopeKeeper`, `FilterSets` and `JetHost`; `test/left-out.test.ts` |
| A name equal to the typed text is never pushed below text hits | An exact title is what the user typed | `NameHit.exact`, tested in the rare-word branch of `composeHits`; `test/search.test.ts` rare-word tests |
| Only the newest query's reply is painted | An older, slower answer must not replace a newer one | Worker `pump`, `JetClient.query` (`seq`), `Search` text checks, `JetModal.listSeq`, `JetModal.shown` |
| A side count never cancels a query, and a question never cancels the words | A shared counter made them cancel each other | `seq: 0` in `JetClient.count`, separate `nearSeq`; `test/qa-search.test.ts` |
| The selection follows the note, not the row number | Results arrive in several paints; the user's note must not change under their key | `selectedKey` and `keyOf` in `JetModal.paint`; `test/modal.test.ts` ("keeps the selected note selected when results update") |
| A paint after the modal closed draws nothing and loads no preview | A late reply must not render into a dead window or load a `Component` | `if (!this.shown) return` in `paint`; `test/qa2-modal.test.ts` ("results that arrive after Jet closed render no preview") |
| The preview renders off the page and lays out once | Style reads on the live page force a layout each | `fresh` element and `replaceWith` in `Preview.show`; read-all-then-write in `Preview.mark`; `test/preview-ticks.test.ts` |
| A preview render that lost the race shows nothing | Two notes rendering at once must not leave the first one on screen | `token` in `Preview.show`; `test/preview-ticks.test.ts` ("shows nothing of an older note when a newer one has been chosen") |
| Every hint in the window comes from the key map | A hint that disagrees with the binding is worse than none | `lab()` in `JetModal`/`JetHost`, `KEY_ACTIONS`; `test/keys.test.ts` ("the window follows your keys") |
| Help is made only when it first opens | Help and the tip are for the few searches that need them; typing must not pay for them | `HelpControl` makes the pane, its keys and the tip line on first need; `test/modal-help.test.ts` ("builds nothing until it first opens"), ("adds its own keys (→ and the digits) to the window only when it first opens, and only once"), ("turned off: no tip, and nothing is looked up"), ("opening Jet makes nothing for the tip, nor do plain words; its status line is made with the first tip") |
| The tip shows once typing pauses, drawn once the results are on screen, never in the keystroke | Most keystrokes are in plain words, and a tip typed on changes a word or two; a write in the keystroke would make the window's own reads after it lay the page out again, and drawn in the next frame or in a task right after the keystroke, it landed in the frames that draw the results and made them reach the screen later; drawn after every keystroke, a window with the tip on measured about 0.1 ms slower per keystroke in the handler | the keystroke only notes the box; one timer, cleared by each keystroke, so nothing is drawn while typing; once typing pauses, drawn after the frame that draws the list's last change, in idle time, 150 ms at most; no timer while no tip can show; `mayTip` before any lookup; the piece read once per keystroke; `Words` writes only changed words; `test/tip-line.test.ts` ("nothing is drawn or asked for while typing; the tip shows once the typing pauses and the list is on screen"), ("one timer: each keystroke clears the last one and sets one"), ("the caret leaves the syntax: the timer is cleared, and a tip that shows goes once the list is on screen, with no pause"), ("a plain word before the pause runs out: the timer is cleared and no tip is drawn"), ("the box emptied: the timer is cleared, and a tip that shows goes at once"), ("closed: the timer is cleared, and nothing is drawn or read out after"), ("the list drawn again while the tip waits to be drawn: the tip comes after those rows are on screen"), ("the caret moved on during the pause: the tip is the one at the caret when it ends"); `test/when-drawn.test.ts`; `test/modal-help.test.ts` ("a search's later answer, drawn while the tip waits: the tip comes after it is on screen"); `test/modal-help.test.ts` ("the same tip on the next keystroke: nothing is drawn again, and nothing is read out again"), ("typing on in a piece changes only the words that changed, in place, and reads nothing out again"), ("a plain word after a tip hides it once; more plain words change nothing"); `test/help-tip.test.ts` ("a plain word is told apart before any lookup; any piece of syntax is not") |
| Help promises only what this version reads | A row for missing syntax would teach a search that finds nothing | the rows are data in `help/syntax.ts`, each filter row read by Jet's own parser; `test/help-syntax.test.ts` ("only promises filters this version makes") |
| A modifier held with another key or a click is no tap | ⌃1 or ⌃-click must not open help | `OneTap`; `test/help-key.test.ts` ("a tap of one modifier") |
| No two actions share a key, and reserved keys cannot be taken | A shared key runs one action silently; Enter or Tab alone are used by the lists | `refusal`, `clashes`, and for the number keys `nthRefusal`, `nthTaken`; `test/keys.test.ts`, `test/nth-keys.test.ts`, `test/nth-settings.test.ts` |
| Hit loops step over whole characters | A step of one code unit inside a surrogate pair matched the same character again for ever | `nextChar` in `excerpt.ts`; `test/qa2-text.test.ts` |
| A match is never cut inside a character | An emoji cut in half shows as a replacement character | `clusterStart`, `clusterEnd`; `test/excerpt.test.ts` ("never split a surrogate pair..."), `test/qa-search.test.ts` (in-note rows) |
| The double tap needs two clean taps of one key | Typing a capital must not open the window | `DoubleTap`; `test/shift.test.ts` |
| A trace costs one boolean test when it is off | The trace must not slow a keystroke or a start | Every `trace.add(` sits behind `if (trace.on)`; the engine, the worker, the search, the ranking, the names tier and the window never name the trace; `test/trace-feed.test.ts` ("every event is made behind a test of `trace.on` ...", "the engine, the worker, the search, the ranking, the names and the window never name it", "makes nothing while it is off"), `test/trace.test.ts` ("is off, empty and allocates nothing until it is started") |
| The search, the ranking and the names tier never name `explain`, and nothing asks the worker to explain until the pane is open | Explaining is an extra; a search must not pay for it | `test/explain-cost.test.ts` ("the search, the ranking and the names do not know it", "the engine's query and the worker's query and nearest do not call it", "making the explainer, as Obsidian's start does, asks the worker for nothing", "the window's own change on the typing path is a test of one boolean"); `test/explain-pane.test.ts` ("asks for nothing until it is opened, and no more once closed") |
| A scope chip shown while typing is the chip the search ends with, and ⇥ on a scope's name writes what Auto would read there | A chip that turns into another as you type on, or a ⇥ with rules of its own, makes the search unpredictable | the reader's waiting rule (`nameGrows`, `explicitGrows`), `naming`; `test/box-scopes.test.ts` (rules over random searches typed letter by letter), `test/query-scopes-edit.test.ts` |
| Every scope edit Jet makes is one undo step, and the window writes the box's text whole only when it opens | ⌘Z after ⇥ must give the name back; a write that resets the history loses every step before it | `SearchBox.edit` (one change, `isolateHistory`); `test/box-scopes.test.ts` (⇥ undone and redone at random points; `box.setText` only in `onOpen`, read from the source), `test/modal-scopes-text.test.ts` (Edit ▸ Undo) |
| The same text searches the same notes, typed, pasted, recalled or restored | A search that depends on how it got into the box, or on member counts, cannot be trusted or remembered | one reader for the box and the recent rows; a shared name is any of its scopes; `test/scopes-remembered.test.ts`, `test/box-generate.test.ts`, `test/host-scopes.test.ts` ("where a search runs never depends on how many notes a scope holds") |
| The support info stays out of the hot paths: no `diag.` call in the search, the ranking, the names tier or the window; the recorder is touched only by the full-text and meaning searches, outside loops and callbacks; an error is recorded only where it is already caught | The report must cost a search nothing | `test/diag-cost.test.ts` |

### 8.3 Features, saved data and the plugin's life

| Rule | Why | Enforced by |
|---|---|---|
| Nothing at Obsidian start: `onload` reads no note, starts no worker, adds no vault listener (on the very first run it also looks for another plugin's saved settings to import) | Plugin load time is paid by every user, every launch | `main.test.ts` ("reads no files, starts no worker..."); `listen()` waits for `onLayoutReady`; the worker starts on the first `JetClient.call` |
| The report, the trace and Explain start nothing at load: no timer, no listener, no worker, no element (one opt-in exception: with "Also record the next start" on, `onload` starts a trace) | The same rule as above, for the newest features | `diag.ts`, `error-facts.ts` and `recorder.ts` hold no timer or listener, the trace makes its one timer in `start()`, and `main.ts` builds the report window in one place only, `supportInfo`; `test/diag-cost.test.ts` ("the memory of it starts nothing ...", "the report is built only on request ..."), `test/trace-feed.test.ts` ("a trace that has not been asked for does nothing when the file loads ..."), `test/trace-ui.test.ts` ("starts nothing at Obsidian's start, and makes no status item", "records from Obsidian's next start once ..."), `test/explain-cost.test.ts` ("nothing of it starts anything ...") |
| What's new makes nothing at load: its text stays one string until the window opens, the window's DOM is made in `onOpen`, and its media database and `localStorage` key are first touched at the first Jet window or What's new | The same rule, for a window most people open once per update | `whatsNew` in `main.ts` is the one place it is built; `releases()` is called only there; `test/main.test.ts` ("opens nothing at start, and reads none of its text until it is opened"), `test/whats-new-dialog.test.ts` ("closes with Done, lets go of what it drew, and says it closed") |
| The report holds no search text and no note, folder, scope or plugin name unless the person ticks it, and shows `word#1`, `note#1`, `scope#1` for the explanation | A bug report must be safe to paste | `collect` reads names only behind `ReportOptions`; `tagNames` in `explain/view.ts`; `test/diag-collect.test.ts` ("names no note, folder or scope, and no text from an error", "adds scope and plugin names only after their box is ticked, and takes them out again", "adds the explanation the user kept, with tags unless the names are allowed"), `test/explain-view.test.ts` ("shows tags instead of the words and the note's name") |
| A trace keeps numbers and codes only, never a word of a search or a name | A recording left on for ten minutes must hold nothing private | `Trace.add` takes numbers and a label that is a code; `recorder` packs a query's length, not its text; `test/trace-proof.test.ts` ("keeps only codes and numbers, over names, searches and errors that are all invented secrets"), `test/trace-feed.test.ts` ("hears of a caught error by its code only, never its message", "keeps only how long a search was (255 at most), never its text") |
| The GitHub link stays within `URL_BUDGET`, and Jet posts nothing: it opens a link and the person presses Submit | A link that is too long fails on GitHub's side, and the report must not leave the device by Jet's own call | `issueLink` fills `what`, then `support`, each only while the link fits; `openLink` clicks an `<a>`; no `fetch`, `requestUrl` or `window.open` in `src/diag/` (by reading, no test forbids it); `test/issue-link.test.ts` ("never goes over the budget, whatever the text", "keeps the report out of the link when it would make the link too long, and says so"), `test/diag-collect.test.ts` ("opens a bug report on GitHub ... and waits for the person to submit") |
| The first build is delayed and happens once | A burst of work at the first frame slows the start | `FIRST_BUILD_DELAY_MS`, the `indexedAt === null` check; `qa-lifecycle.test.ts` ("the first build's timer goes with the plugin") |
| No network except the model and OCR downloads, only after you confirm, and What's new's media, only while its window or a release in it is opened | Notes and files stay on the device; trust | `MeaningConfirm` and `OcrConfirm` before their installs; only the two `install.ts` files (`meaning/`, `files/ocr/`) and `whats-new/download.ts` call `requestUrl` (`test/network-guard.test.ts`), What's new only for its files in Jet's own repository (on GitHub, or jsDelivr's copy of it when GitHub fails), each checked against its SHA-256, and only from `MediaStore.fetch`, which the window calls as it opens and as a release in it opens; the model URL is built from `MODEL.revision`, each pack's from `PACK_BASE` and checked against its pin (8.4). "Open on GitHub" is not a request from Jet: it clicks a link and Obsidian hands the address to the browser (6.15) |
| A downloaded model is the pinned one | A changed or substituted file would feed wrong vectors or unknown bytes into a parser | SHA-256 in `install.checks` before `packModel`; pinned revision in `fileUrl` (no test covers the rejection path) |
| The indexes and vectors stay outside the vault | Never synced, never in a backup of notes | `idbStore` in `worker/store.ts`, `idbDocStore` in `files/worker/store.ts`, the OCR cache; the model and the OCR packs are in the plugin folder, not the vault |
| Settings migrations never lose data: a bad or old value falls back, it does not throw or erase | A hand-edited or synced `data.json` must not break start | `normalizeData` field by field; `test/data.test.ts`, `qa-data.test.ts`, `keys.test.ts` |
| Install, removal and the meaning switch are saved at once | A debounced save lost the record when Obsidian quit right after | `Meaning`'s `save` callback; `meaning.test.ts`, `qa-meaning.test.ts` |
| A model file that cannot be used turns meaning off and never stops word search | One optional feature must not take the core down | `loadMeaning` catch and `onMeaningBroken`; `qa-data.test.ts`, `qa-meaning.test.ts` |
| The scope generator is pure and deterministic | The same vault must give the same proposals, or a rerun surprises you and tests cannot pin it | no Obsidian imports in `scopes/generate.ts`; `scopes-generate.test.ts` against `expected.json` |
| Generating again never undoes your edits or puts back a rule you removed | Your choices outrank a heuristic | `generated`, `origins`, `offered` on `Scope`; `scopes-review.test.ts` |
| An unknown scope matches nothing, never everything | A stale id must not widen a search | `Router.allowOf` |
| Filters are worked out on the main thread and sent as `allow` paths | The index format has no field per property | `FilterSets.notes`; `Search.list` |
| A saved filter this version cannot draw is dropped at load | A synced filter from a newer version would break the modal | `validFilter`; `qa-data.test.ts` |
| A search never paints a result for text no longer in the box | Stale results mislead | `current?.text === text` checks in `Search`; separate `seq`, `nearSeq`, `answerSeq` in `JetClient` |
| Hidden app, no embedding work | A backgrounded window or phone should do nothing | `whenVisible` in `Feeder.embedMissing`; `qa-meaning.test.ts` |
| Unload releases everything it made, even when turned off mid-load | A dead plugin's timers and key listeners answer later | `unloaded` and `built` flags, `register()` cleanups; `qa-lifecycle.test.ts` |
| Private Obsidian APIs are optional and guarded | Obsidian may rename or remove them | `internals.ts` (every member `?.`); fallbacks to the dialog |
| Timed tests run serially | Parallel files make a time bound fail at random | `test` / `test:timed` scripts |

### 8.4 Files

| Rule | Why | Enforced by |
|---|---|---|
| With Files off nothing of it runs: no doc worker, no database, nothing done on vault events; with it on, nothing until the window or the Files settings open, or Files is turned on | Files is opt-in, and most sessions never use it | `plugin.files` is `null` while off; the vault handlers' one `this.files?.` branch; `test/main.test.ts` ("with Files off makes nothing for files...", "with Files on, waits for the first files search before starting its worker") |
| Turning Files on reads nothing before its confirm | Reading a vault's files is minutes of work and disk | `BuildConfirm` before `setFiles(true)`; `test/files/ui-settings.test.ts` ("off by default: one card, the switch off; turning it on asks first and reads nothing before Start") |
| A file is never read on the main thread; the main thread sends paths and stat | A PDF parse or an unzip on the page would freeze typing | `DocFeeder` reads no file; readers run only in extraction workers; `test/files/discovery.test.ts`, `test/files/catalog.test.ts` ("the readers the files worker knows before an extraction worker starts") |
| A path is sent only once its stat has held still for 1.5 s | A file being written or synced must not be read half done | `SETTLE_MS` in `DocFeeder.fire`; `test/files/discovery.test.ts` ("sends a path 1.5 s after its last event, once", "waits again while the file's stat still moves") |
| The catch-up never holds the first files answer | Listing a large vault would delay the first search | `JetFiles.search` sends the query before `catchUp`; the feeder yields before it lists; `test/files/jetfiles.test.ts` ("sends a search before it starts the catch-up..."), `test/files/discovery.test.ts` ("gives the window a turn before it lists the vault...") |
| A file stored online only is never read | Any read downloads all of it | `onlineOnly` asked before each read; `test/files/router.test.ts` ("never reads a file stored online only..."), `test/files/online.test.ts`, `test/files/doc-client.test.ts` ("always answers whether a file is online only...") |
| Every read has a budget, and a watchdog outside the reader enforces the time | A hostile or broken file must cost one file, not the machine | `FILE_LIMITS`, `ExtractionPool` (grace, stall, terminate); `test/files/pool.test.ts` ("stops a worker that runs past the time budget...", "stops a worker that stopped beating..."), `test/files/office/hostile.test.ts` |
| A worker is replaced after its quota, a big file or any failure | What one file left behind must never meet the next | `recycleAfter`, `recycleBytes`; `test/files/pool.test.ts` ("replaces a worker after its quota, after a big file and after a failed read") |
| A file that dies in its reader twice is left out, and only that one | A crash loop must not stop the build, nor blame the files beside it | the in-flight marker, `solo`, `MAX_ATTEMPTS`; `test/files/router-pool.test.ts` ("after the window dies with three files in flight, reads each again alone; only the culprit is left out"), `test/files/router.test.ts` ("after a crash, reads again alone what was in flight...") |
| A crash at any point loses nothing and indexes nothing twice | The index must survive Obsidian being killed mid-build | one transaction per commit, the manifest, recovery in `DocRouter.load`; `test/files/chaos.test.ts` ("loses or duplicates nothing when killed at 100 random points") |
| A new file is searchable by its name before its text is read, and a skipped file keeps its name | A file must never vanish from search because it is slow or unreadable | names-only entries, committed first; `test/files/router.test.ts` ("makes new files searchable by name before their text is read", "leaves out a binary file and a big one with a reason, keeping their names") |
| Queries are answered ahead of the work, and an older query behind a newer one is answered stale | Typing must not wait for a catch-up slice or a commit | `drainOrder`, `pace`; `test/files/drain.test.ts`, `test/files/router.test.ts` ("records a catch-up of thousands of files in steps, with a turn for queries between them") |
| The notes' first paint waits at most 6 ms for files, and never for a cold doc worker | Files must never slow the notes | `JOIN_MS`, `api.warm()`; `test/files/ui-session.test.ts` ("the notes' first paint and the files") |
| After a search's first paint, no file row lands above the selected row | The row under your hand must not move | `keepBelowSelection` in `JetModal.paint`; `test/files/ui-layout.test.ts` ("over random paints, every selected row keeps the same rows above it, files never added"), `test/files/ui-modal.test.ts` |
| The results ranked lower are one section at the end, and no row that is not lowered is ever under its line | A lowered note must not come before another result, a late answer included | `rankRows`, `keepBelowSelection`; `test/modal-ranked.test.ts`, `test/modal-ranked-end.test.ts`, `test/files/ui-layout.test.ts` ("over random paints, in both layouts, no row that is not lowered is ever under the line") |
| A files merge is byte for byte a build of the same files | A merge must never change an answer | `mergeSteps` copies postings; `test/files/engine.test.ts` ("is identical to a build of the same files, byte for byte", "leaves out dead files as a build without them would...") |
| A file read again stays live after a save and load, wherever a merge put it | A restart must not bring back an older copy | `DocEngine.load` follows the saved dead lists; `test/files/engine.test.ts` ("keeps a file read again live after a save and load...") |
| Single pages rank as the notes engine ranks the same text | One analyzer and one expansion for both | `test/files/engine.test.ts` ("ranks single pages as Jet ranks the same text as notes (top 10 overlap of 95% or more)") |
| One window per vault writes the files index | Two writers would corrupt the job table | the Web Lock `jet-docs/<vault>` in `writer-lock.ts`; `test/files/writer-lock.test.ts` on stand-in locks (no test runs two windows) |
| An index of another layout is cleared and read again | No migration, as for notes | `DOC_INDEX_VERSION` in `DocRouter.load` |
| The extraction workers' readers and the main thread's extension list agree | Discovery must send what a reader takes, without loading readers | `READER_CATALOG`, `FILE_EXTENSIONS`; `test/files/catalog.test.ts`, `test/files/discovery.test.ts` ("knows the same extensions as the reader registry, without loading a reader") |
| An OCR pack runs only if its manifest matches the pin and each file its manifest | A changed or substituted engine must never run | `checkManifest`, `checkFile`, the pins compiled into the OCR worker; `test/files/ocr/packs.test.ts` ("accepts the pinned manifest and refuses one byte changed", "refuses a file whose hash differs and keeps nothing of its pack", "never opens a stored file whose bytes changed") |
| OCR waits for the user to be idle and reads one picture at a time | OCR is slow; it must never compete with typing | `ActivityIdle`, the queue; `test/files/ocr/queue.test.ts` ("waits while the user is busy and runs when idle", "is idle only after a quiet time") |
| Opening a file found by Files never runs a program | A vault can hold scripts; ↵ on a result must not execute one | `openWay` in `files/ui/open.ts`; `test/files/ui-open.test.ts`, `test/files/open.test.ts` |

## 9. Lifecycle and teardown

What is made when, and what releases it. The plugin never keeps a timer, a listener or a worker that its own unload cannot reach.

### 9.1 The plugin

**`onload`** (async, `main.ts`), in order:

1. `loadData()`; if the plugin was already unloaded while it waited, return and make nothing.
2. `normalizeData`; `register` the listener that follows the trace (`trace.onChange`); if `traceNextStart` is set, clear it, save at once and start the trace (the one opt-in exception to "nothing at start"); `setMac(Platform.isMacOS)` for key hints.
3. Make `Feeder`, `ScopeKeeper`, `Search`, `ScopeWatcher`, `JetHost` (with an `Explainer`, which only holds its dependencies), `Meaning` and wire their callbacks (`onReady`, `client.onCrash`, `feeder.onChanged`, `host.meaning`, `host.support`). The `JetClient` exists but has no worker yet. `wireFiles` makes `FilesUiApi` and `FilesSearch` and gives them to the host; both answer nothing while `plugin.files` is `null`.
4. `addCommand` eight times (Search notes, Search in this note, Report issue, Explain why a note is found, What's new, Review skipped files, Start recording a trace, Stop recording a trace), `addSettingTab`, the throttled settings-progress callback (its timer is cleared by a `register`).
5. `built = true`, then `onLayoutReady(listen)`.

**`listen`** (after the layout is ready; returns at once if `unloaded`):

| What | Registered how | Released by |
|---|---|---|
| Double-tap key listeners (`keydown`, `keyup`, `mousedown` in capture, window `blur`), one set per window | a `watched` map; one `register` removes all | Obsidian cleanup; a closed popout is let go at the next `layout-change` |
| 9 events: `layout-change`, `css-change`, `file-open`, vault `create`, `modify`, `rename`, `delete`, metadata `changed`, `editor-change` | `registerEvent` | Obsidian cleanup |
| First-build timer (only when `indexedAt` is null) | `register(clearTimeout)` | Obsidian cleanup |
| `plugin.files` (only with Files on): the files object and its feeder, no worker | made at the end of `listen` | `onunload`, or Files turned off |

**`onunload`**, in order (`unloaded = true` first; a half-built plugin returns after step 4):

1. `trace.stop("unload")`: a running trace ends, its timer is cleared and its listeners are told (no notice is shown for this ending).
2. `traceIndicator.hide()`: the status bar line and its 15 second timer go.
3. `keepExplained(null)`: the explanation kept for the report is let go.
4. Tell Jade Jet is off (`jet-search:off`).
5. `save.run()`: a pending debounced save is written now.
6. Close the modal, the report window and the What's new window.
7. `feeder.stop()`: clears the flush and typing timers.
8. `stopOcr()`: the OCR run, its queue and the OCR worker stop, and the key listener goes.
9. `files.stop()`: the files feeder's timer and waiting paths go, the sync timer is cleared, the doc worker is terminated (its extraction workers with it) and its pending calls are rejected; `plugin.files` becomes `null`. `filesApi.stop()` stops its poll.
10. `watcher.stop()`: clears the scope watcher's timer.
11. Clear `sleepTimer`.
12. `client.stop()`: terminate the worker, revoke the blob URL, reject every pending call with "the worker stopped".

Obsidian then runs the `register` and `registerEvent` cleanups and removes the commands and the settings tab. The test mock runs cleanups first, then `onunload`; Jet's `onunload` reads nothing those cleanups release.

**What lives where when the plugin is on:**

| Resource | Made | Released |
|---|---|---|
| Worker and its blob URL | first `client.call` | `client.stop()` at unload, at the 10-minute sleep, after a worker error (then `feeder.reset()`), on Clear |
| IndexedDB database `jet-search/<vaultId>` | opened lazily inside the worker | the code never calls `close()` on it; ending the worker ends it. The registry database used by the 90-day cleanup is closed after use |
| Router idle timer (2 s merge and save) | inside the worker | dies with the worker. A change in the last 2 seconds before a terminate is not saved; the next start finds it by modified time (`catchUp`) |
| Meaning model and vectors in memory | `meaning:load` | worker end or `meaning:off`. Vectors persist in IndexedDB; the model file stays in the plugin folder |
| Scope sets (main thread and worker) | first `ensure()` | `reset()`; the worker's copy is rebuilt by `resend()` when it reopens |
| Sleep timer | every search (`wake`) | rearmed by the next search; cleared at unload |
| Trace storage (five arrays of 500) and its one timer | `trace.start` (never at load, except "Also record the next start") | `trace.stop` clears the timer; the arrays stay until the next `start`, and go with the plugin |
| Trace status bar line and its 15 s interval | `TraceIndicator.show`, when a trace starts (desktop only) | `hide()` when it ends, and in `onunload` |
| Trace listener in `main.ts` | `onload`, with `register` | Obsidian's cleanup at unload |
| Flight recorder arrays (100 rows) and `diag` | the first search (the arrays); `diag` is a module-level object | nothing releases them; they hold numbers and codes only, and start empty at each launch |
| The kept explanation | the pane's "Report issue" button (`keepExplained`) | replaced by the next one; `keepExplained(null)` in `onunload` |
| The report window | `JetSearchPlugin.supportInfo` | `onClose`: its trace listener and the trace box's 30 s interval are removed |
| `JetFiles` and its feeder | layout ready with Files on, or Files turned on | Files turned off, a change of the speed (made again, on the same index), `onunload` |
| Doc worker, its Blob URL, the Web Lock | its first call: the window or the Files settings opening, or Files turned on | `files.stop()`; a worker error (the next call starts another); never by a sleep |
| Extraction workers | the first file to read | the watchdog, recycling, or with the doc worker |
| OCR run and OCR worker | the doc worker opening its index with OCR on; the OCR worker at the first picture | `stopOcr()`: OCR or Files turned off, `onunload`; a picture past its time kills the OCR worker; the OCR worker stops after 30 s with nothing to read |
| IndexedDB `jet-docs/<vault>` | the doc worker's open | with the doc worker; the data stays until Clear or a new layout version |

### 9.2 The worker and the index

| Thing | Created when | Torn down when |
|---|---|---|
| Worker, Blob URL | the first `JetClient.call` (never at Obsidian start) | `client.stop()`: sleep after `SLEEP_AFTER_MS`, worker error, Clear index, plugin unload |
| `Router`, `JetEngine` | the worker script runs | with the worker; `clear` and a damaged index reset the engine in place (`build([])`) |
| IndexedDB connection for the vault | first store call in the worker (`get()`, memoized) | with the worker (never closed explicitly) |
| Saved index | first successful `save` (end of the first build, or every 20 s during it) | `store.clear()` (Clear, Rebuild, damaged index); 90 days unused, deleted by another vault's save |
| Frozen segment, its `dead`, `renamed`, `Scratch` | `addPart`: a build, a batch, a frozen delta, a load or a merge | replaced by `merge()`; all dropped by `reset()` |
| Delta segment | `rebuildDelta` after each change below 256 pending | rebuilt on the next change; null when `pending` empties |
| Root-group cache, reversed terms | first query that needs them (`warm()` when idle after `open`, `configure` and the last batch) | with the segment (a `WeakMap`); the group cache is cleared past 2,000 entries |
| Idle timer (2 s) | each `changed()` | fires once, or is cleared by the next change; lost if the worker stops first |
| Sleep timer (10 min) | each `wake()` | fires; cleared on unload |
| Feeder `flushTimer`, `typingTimer`; generation `gen` | `touch`, `typing`; `gen` starts at 0 | timers fire once and are cleared by `feeder.stop()` on unload; `gen` is bumped by `reset()` on sleep, crash, Rebuild and Clear |
| First-build timer (3 s) | layout ready, only when `data.indexedAt` is null | fires once; cleared if the plugin unloads first |

On unload, `main.ts` writes pending settings, stops the feeder's timers and terminates the worker without a `save`: edits inside the last 2 seconds are found by the catch-up at the next start. On sleep, the worker is asked to `save` first, since its own idle timer dies with it.

### 9.3 The window

**Open.** `Plugin.open()` makes one `JetModal` per opening and keeps it in `this.modal`. Opening again closes the old one first, except that a window already open with typed text is left alone (and with a scope on, it widens). The constructor builds the DOM and registers the keys; `onOpen` sets the mark colours, restores pinned filters, runs `refresh(true)`, focuses the box and starts the `ResizeObserver`.

**While open.**

| Resource | Owner | Released by |
|---|---|---|
| DOM listeners on the list, the chips, the bar, the footer | The elements themselves | `contentEl.empty()` in `onClose`; no `document` or `window` listener is added by the modal |
| The search box's editor: its listeners on the box and its document, its measure requests | `BoxKeeper` in the plugin, lent to each window (`SearchBox`, CodeMirror's `EditorView`) | The window lets go of it in `onClose` (`release`, before the content is emptied); `BoxKeeper.destroy()` when Jet unloads |
| Key bindings | The modal's `Scope` (`this.scope.register`) | Obsidian drops the scope with the modal. The modal removes Obsidian's own Escape handler on construction |
| `ResizeObserver` on `modalEl` (the modal's own window, so pop-outs work) | `onOpen` | `resize.disconnect()` in `onClose` |
| `previewTimer` (80 ms rest) | `schedulePreview` | `clearTimeout` in `onClose`; each new selection replaces it |
| `cardTimer` (hover card) | `cardSoon` | `clearTimeout` in `onClose` |
| The explanation pane and its 120 ms timer | the pane's frame is made in the constructor; the timer by `ExplainPane.ask` while the pane is open | `ExplainPane.close()` in `onClose`: `shown` false, the token raised (an answer on its way is dropped), the timer cleared |
| The preview and its `Component` | `Preview` | `preview.destroy()`: `clear()` increments `token` (so a render in flight is dropped), calls `unload()` on the component, empties the pane and removes the element |
| The row pool, entries, view state | The modal | Garbage collected with the modal. After 300 opens, Jet's own allocations still alive were 0 KB (commit 4e876b7) |

**What is unloaded when the selection changes.** `Preview.show` calls `unload()` before it renders the next note: the previous `Component` is unloaded, the mark list and the current index are reset, and the old pane body is emptied at once; the new note is rendered into a detached element and swapped in when the render is done. `Preview.clear()` (selection on a row that is not a note) also empties the title, path and properties.

**Close.** `onClose` sets `shown = false`, stops the observer and timers, destroys the preview, calls `host.closed(text, opened, filters, scopes)` (the text as written, what a note must have as text, the ids of the scopes it names) and empties the content. `JetHost.closed` clears the per-open rule-count cache, bumps each scope's use when a note was opened, stores the last scopes and filters as written (if Persist filters is on), remembers the search as written, calls `Search.idle()` (which sets `current = null` and drops the scope and filters its rows were explained by, so the live refresh stops; the host does the same, with `FilesSearch.idle()`, whenever the box has nothing to search for) and saves.

**Work in flight at close.** Nothing is cancelled. The worker finishes its query; `Search` finishes its awaits; the paint it calls is the modal's guarded closure, which returns at `!this.shown` (and at `listSeq` for older lists). Side paths (`byMeaning`, `answers`, `recovery`) check `this.current?.text !== text` and stop, because `idle()` cleared `current`. The worker is not stopped: it sleeps on its own timer (`SLEEP_AFTER_MS`, ten minutes without a search).

**Plugin unload.** `onunload` calls `this.modal?.close()` (so the sequence above runs), then stops the feeder, the watcher and the client. The document listeners for the double tap are registered with `this.register` and removed with the plugin; a pop-out that closes loses its listeners at the next `layout-change`. The first-build timer and the settings progress timer are cleared too.

### 9.4 The doc worker and the OCR worker

| Thing | Created when | Torn down when |
|---|---|---|
| `JetFiles`, `DocFeeder` | layout ready with `settings.files` on, or `setFiles(true)` | `setFiles(false)`, `onunload`; made again on a change of speed |
| Doc worker, its Blob URL | the first `DocClient.call`: the window opening (`filesApi.wake`), the Files settings asking for the state, or the catch-up after Files is turned on | `DocClient.stop()` from `JetFiles.stop()`; on a worker error it stops itself, and `JetFiles` forgets its open and catch-up so the next call starts a fresh worker and catches up again |
| The writer lock `jet-docs/<vault>` | `docs:open`, held for the worker's life | the worker's end; the next window to open takes it |
| `DocRouter`, `DocEngine`, `ExtractionPool` | `docs:open` | with the worker |
| Extraction workers | the first file to read (a hello, then one job at a time) | the watchdog (`terminate`), recycling after 200 files, a file over 30 MB or a failure, or with the doc worker |
| The catch-up | the first files search of each doc worker, or Files turned on, or a change of file types | runs to its last batch; stops when the feeder stops |
| The feeder's settle timer and the sync timer | `touch`; a stat that says files wait for sync | `DocFeeder.stop()`, `watchSync(0)` |
| Progress timer in the worker | a change of state (at most every 400 ms) | fires once; with the worker |
| `OcrRun`, the OCR queue, the key listener | `startOcr`, when the doc worker has opened with OCR on | `stopOcr()`: OCR off, Files off, a change of speed, `onunload` |
| OCR worker | the first picture to read, with its packs | `stopOcr()`; killed by its client when a picture overruns, and started again for the next; stopped by its client after 30 s with nothing to read (the models it ran hold gigabytes, most on the GPU; opening it again takes about 0.3 s) |
| IndexedDB `jet-docs/<vault>` and `jet-search-ocr-<vault>` | the doc worker's open; the OCR worker's first cache read | never closed explicitly; the data stays when Files is turned off, and is removed by Clear (the files index) |

The doc worker does not sleep. The notes worker's ten-minute sleep (`SLEEP_AFTER_MS`) stops only the notes worker; the doc worker stays until Files is turned off, the speed changes, or Jet is turned off. (Two comments, in `files.ts` and `DocRouter.stop`, speak of a sleep; no code puts the doc worker to sleep.) A stop loses nothing that was committed, and a read in flight is read again at the next open because of its marker. Turning Files off keeps the files index on disk, so turning it on again catches up instead of reading everything.

## 10. How to change it

Recipes for the changes people make most. Each says which files to touch, which test to write first, and the trap that is not obvious.

**Changing the ranking safely** is the one change that needs a method, not a recipe:

1. Write the failing test first in `test/jet-engine.test.ts` (a small vault of invented notes and one query).
2. Change one constant or one rule. Every number is in the appendix (17.1) with its file.
3. Run the groups that guard ranking: "Jet engine ranking", "a word the vault has in only a few notes", "a word typed with a typo, still being typed", and the typo gate.
4. Run the generated-search check on a seed you did not use to find the bug (`docs/benchmarks.md` explains why).
5. A change to how a field is scored, to the analyzer or to the layout needs a version bump (10.5).
6. A change to a multiplier in `JetEngine.query` (the name rule, recency, inbound links) needs the same change in its copy in `src/engine/explain.ts`. `test/explain-engine.test.ts` ("the multipliers it reports are the ones the query applies") fails when the two disagree.

### 10.1 Add a stemmer language

- Files: a new `src/engine/stem/<lang>.ts`; `StemLanguage`, `STEMMERS` and `STEM_LANGUAGES` in `src/engine/stem/index.ts`; `LANGUAGE_NAMES` in `src/settings-tab.ts`; `stemmable` if the script is not Latin or Arabic; `COMPOUND_LANGS` in `jet-engine.ts` if the language compounds.
- Test first: a list of word and stem pairs in `test/stem.test.ts` (the "Snowball sample vocabularies" group), plus the totality and speed test (every word stems to a non-empty stem; 50,000 words in under 0.5 s).
- Trap: words arrive with accents already removed, so rules that need an accented letter must be rewritten for the plain letter. A code missing from `STEM_LANGUAGES` is silently dropped by `Router.configure`. No index rebuild is needed.

### 10.2 Add an indexed field

- Files: `FIELDS`, `WEIGHTS`, `NoteFields` and `fieldsFromRaw`, `fieldsFromMarkdown` in `src/engine/fields.ts`; `RawNote` and `gather` in `src/index/gather.ts`; `INDEX_VERSION` in `router.ts`; `VERSION` in `segment.ts`.
- Test first: a ranking test in `test/jet-engine.test.ts` using `fieldsFromMarkdown`, then an extension of "reads fields from what Obsidian gathered" in `test/router.test.ts` and `test/gather.test.ts`.
- Trap: the averages section is `FIELDS.length + 1` long and the body is the last entry, so adding a field moves the layout: bump both versions. `metaInName` is set only for the `name` field. A new weight interacts with `RARE_FLOOR` (6, set against H1) and the name boosts.

### 10.3 Change a field weight

- Files: `WEIGHTS` in `src/engine/fields.ts`; `INDEX_VERSION` in `router.ts`.
- Test first: the query that ranks wrongly, as a failing test in `test/jet-engine.test.ts`; then the quality set in `docs/benchmarks.md`.
- Trap: weights are baked into saved indexes (`metaScore`). Without a version bump, old indexes keep the old weights while new notes in the delta get the new ones. Never judge a weight change on the seed that suggested it.

### 10.4 Add a worker message

- Files: the `Request` union and the `Reply<R>` chain in `src/worker/protocol.ts`; a `case` in `Router.handle`; a typed wrapper in `JetClient` only if it needs a sequence number; the stale rules in `jet-worker.ts` only if the newest request should replace older ones.
- Test first: a `Router.handle` call in `test/router.test.ts` with `memoryStore()`.
- Trap: `handle` has no `default` branch, so a missing `case` returns `undefined` and the caller sees a successful empty reply. A reply shape not named in `Reply<R>` is typed `{ notes: number }`. If the message is latest-wins, give it its own counter in `JetClient`, as `nearSeq` and `answerSeq` do; sharing `seq` makes one search cancel another.

### 10.5 Bump the index version

- Files: `INDEX_VERSION` in `src/worker/router.ts` (analyzer, fields, weights, scoring baked into postings) and `VERSION` in `src/engine/segment.ts` (byte layout).
- Test first: the pattern of "rebuilds an index of another version or one that cannot be read" in `test/router.test.ts`.
- Trap: forgetting to bump after an analyzer change leaves old terms in saved indexes next to new terms from the delta, which is wrong silently. There is no migration; the rebuild is the plan. Add a line to `CHANGELOG.md` since every user rebuilds once.

### 10.6 Add a result badge

- Files: `src/search.ts` (set `badge` in the `this.item(file, now, { badge })` call you want), `src/modal/jet-modal.ts` (`fillRow` renders `badge` as `span.jet-bdg` and adds a class for a few known values), `styles.css` (`.jet-bdg.is-...`).
- Test first: in `test/search.test.ts`, drive `Search.list` with a fake client and assert the `badge` on the row; in `test/modal-meaning.test.ts` style, assert the class on the rendered row.
- Trap: the badge is a string, and the colour class is chosen by comparing the string (`"both"`, `"also by meaning"`, `"by words"`, or `e.meaning`). A new badge with a new colour needs a new branch there. `layoutBoth` rewrites `badge` for rows in the both-ways modes, so a badge you set on a words row is overwritten there. An alias hit uses the alias text itself as its badge, so a badge value is not a closed set.

### 10.7 Add a filter key to the UI

- Files: the filter type and its text form in `src/filters/filter.ts`; the UI part is the filters bar `drawBar` in `src/modal/jet-modal.ts` (a `button(...)` with a `menu`), the `filters` getter in `src/host.ts` (`values`, `tags`, `complete`), and `Search.coreRow` (how the chip is written when a query is handed to Obsidian's Search).
- Test first: `test/modal-filters.test.ts` for the chip and the bar button; `test/search.test.ts` ("searching with filters") for the notes the filter keeps.
- Trap: `Search.list` treats a `title` filter specially and asks `FilterNotes.notes(f)` for every other kind, so a new kind needs an implementation there. `coreRow` writes known kinds in Obsidian syntax and names the rest as "without ..."; a kind it does not know would be named, never silently searched wrong, but you still need to decide. A filter that narrows the set also narrows Tier 0 (`allow`) and the worker (`allow: [...narrowed]`), so check both sides.

### 10.8 Add a key binding

- Files: `src/keys/keymap.ts` (add the id to `KeyAction` and an entry to `KEY_ACTIONS` with a default), `src/modal/jet-modal.ts` (`reg("id", fn)` in `keys()`, and `this.lab("id")` wherever it is shown), `src/host.ts` (`hints`, if it belongs in the footer). The settings page lists `KEY_ACTIONS` by itself, and `validKeys` accepts the new id by itself. Add it to `KEY_GROUPS` in `src/help/syntax.ts` if help's Keys tab should list it.
- Test first: `test/keys.test.ts`, as "an action moved to another key runs there and no longer on its default".
- Trap: check the default against `refusal` and `clashes` (a default that equals another action's default). On macOS, Option with a letter does not reach the window. Return `false` from the handler when the key is handled, so Obsidian does not also act on it. Return nothing when it is not handled, so the key falls through (in the in-note window an action the host does not provide must fall through). Do not use Enter or Tab alone.

### 10.9 Change the Titles block rules

- Files: `composeHits` and `MAX_TITLES` in `src/search.ts`; `limit: 40` in `Search.list`; the ranking itself is in `src/tier0/names.ts`.
- Test first: copy the shape of the rare-word tests in `test/search.test.ts`: a fake `client.query` that returns a fixed reply (with `rare` or not), a few files in the mock vault, and an assertion on the order of the rows.
- Trap: the first paint has no reply. A rule that reads the reply makes rows move when the reply arrives, so the Titles block of paint one and paint two can differ. Keep the `shown` set in step with every new loop, or a note appears twice. Titles disappear into `Results` when the block is empty. `sortEntries` renames "Titles" to "Results".

### 10.10 Add a preview feature

- Files: `src/preview/preview.ts` (the `Preview` class), `src/preview/section.ts` (what is rendered), the key in `schedulePreview` in `src/modal/jet-modal.ts`, `styles.css`.
- Test first: `test/preview-ticks.test.ts` shows how to mock `MarkdownRenderer.render` and check whether the element is connected; `test/section.test.ts` for what is rendered.
- Trap: never read layout (`offsetTop`, `scrollHeight`) after writing the DOM in a loop: read first, write after. Check `token` after every `await`. Anything that should make the pane redraw must be part of `previewKey`, or the early return will skip it. Render into the detached element, not `bodyEl`. Create the feature's resources against `this.comp`, so `unload()` releases them. The in-note window has no preview: `previewOn()` is false.

### 10.11 Add a setting with a migration
- Files: `src/data.ts` (`JetSettings`, `DEFAULT_SETTINGS`, `normalizeData`), `src/settings-tab.ts` (`getControlValue`, `setControlValue`, a row on a page), `src/main.ts` if code reads it.
- Test first: in `test/data.test.ts` or `test/keys-scopes-settings.test.ts`, pass `normalizeData` an empty object, a wrong type, and the old shape; assert the default, the fallback and the migrated value.
- The trap: a field not added to `normalizeData` is silently never loaded, because unknown keys are dropped. Use `=== true` for default-off booleans and `!== false` for default-on ones. Read the old field only when the new one is absent. In `setControlValue` call `owner.save()`; add `redraw()` if other rows depend on it.

### 10.12 Add a scope rule type
- Files: `scopes/model.ts` (the `Rule` union and `rule()` normaliser), `scopes/members.ts` (`matches`), `scopes/generate.ts` (`ruleIndex`, which must give the same sets as `matches`), `scopes/create.ts` (`createTarget`, `coreQuery`), `settings/scopes-page.ts` (`ruleText`, `ruleDesc`, `ruleMenu`), `settings/rule-pickers.ts`.
- Test first: `test/scopes-model.test.ts` (it survives `normalizeScopes`), `test/scopes-members.test.ts` (it matches), `test/scopes-keeper.test.ts` (it moves on change).
- The trap: `normalizeScopes` skips a rule kind it does not know, so a rule saved before the model change is lost on the next save. `scopeId` hashes the first rule's JSON, and `review.ts` compares rules by JSON, so field order matters.

### 10.13 Add a filter
- Files: `filters/filter.ts` (the `Filter` union, `validFilter`, `filterOf`, the `PIECE` pattern, `passes`, `filterText`, `filterLabel`), `filters/sets.ts` (`facts` gathers only what the filter needs; `reason` for the row badge), `filters/complete.ts` (`wantOf`).
- Test first: `test/filters.test.ts` for parsing and `passes`; `test/filters-complete.test.ts`; `test/qa-filters.test.ts` for chips in the modal.
- The trap: `filterText(filter)` must parse back to the same filter (a chip's backspace puts that text back, and remembered searches store it). `validFilter` must accept the new kind, or a saved one is dropped at load. A new built-in key must be added to `BUILT_IN`, or it only works for vaults whose notes happen to use that key.

### 10.14 Swap the meaning model
- Files: `meaning/model.ts` (`MODEL`: id, repo, revision, both checksums, `downloadMB`, `dims`), `meaning/tokenizer.ts` if the tokenizer is not BERT uncased WordPiece, `test/fixtures/potion-base-8M.json` (reference vectors).
- Test first: the reference-vector test in `test/meaning.test.ts` against the new files; the pinned-shape test.
- The trap: `Feeder.loadMeaning` sends the literal id `"potion-base-8M"` in `meaning:load`; change it to `MODEL.id`. The packed file name carries the id, so an old install looks missing and its record is dropped (the user must install again), but the old `.bin` stays in the plugin folder, because `removeModel` deletes only the current id. Saved vectors with another id or dimension are ignored by the worker, so they are made again. The settings text uses `MODEL.downloadMB`; check the size test (8.5 MB) still fits.

### 10.15 Add a CI check
- Files: add the command to `package.json` as a script and to `check` (CI and contributors both run `check`); or add a step to `.github/workflows/ci.yml`.
- Test first: run the new command on a tree where it should fail, and see it fail.
- The trap: `release.yml` does not run `check`, so a check that matters for a release must be a step there too. Keep CI on Node 22 (the supported minimum in `CONTRIBUTING.md`).

### 10.16 Add a trace event
- Files: `KIND` in `src/diag/trace.ts` (a new number, with a comment that says what `a` to `d` and the flags hold); the one place that makes it, written `if (trace.on) trace.add(KIND.x, ...)`; `summarize`, `TraceSummary` and `traceLines` in `src/diag/trace-report.ts` for the summary, and `eventText` there for the timeline line.
- Test first: `test/trace-feed.test.ts` (the event reaches the trace with its numbers, and nothing is made while the trace is off), then `test/trace-report.test.ts` (the summary line and the timeline line). If the event carries anything that comes from the vault or from a search, add an invented secret to `test/trace-proof.test.ts`.
- The trap: an event is numbers and a code. A `label` must be a code of Jet's own (the proof test checks it against `/^[a-z][a-z0-9.-]*$/`), never a path, a name or an error message. Keep `trace.on` in the line or the two before the call (`test/trace-feed.test.ts` greps for it), and keep the call out of the engine, the worker, the search, the ranking, the names tier and the window, which may not name the trace. The four numbers are in a `Float32Array` (exact to about 16 million), the flags in a `Uint16Array` and the kind in a `Uint8Array`, so a larger value is rounded or wraps. The ring keeps 500 events, so an event that fires per keystroke or per note fills it fast: make it per search or per batch.

### 10.17 Add a line to the report
- Files: `Snapshot` and `buildReport` in `src/diag/report.ts` (the line is a `Line`, with `warn` set when the reader should look first); `collect` in `src/diag/collect.ts`, the one place that reads the state; for a name the person may add, a field in `ReportOptions` and `NO_OPTIONS`, and a tick in `SupportModal.onOpen`; `diag.ts` or `recorder.ts` if it needs a new counter.
- Test first: `test/diag-report.test.ts` (give `buildReport` a snapshot and read the line; the test "never prints undefined or NaN" is the model), then `test/diag-collect.test.ts` (the plugin gives that snapshot, wakes nothing and reads no note).
- The trap: a snapshot holds numbers, flags and codes. A name goes in only behind a tick, and the check is a secret: see "names no note, folder or scope, and no text from an error" in `test/diag-collect.test.ts`. A new counter is written where something rare already happens: `test/diag-cost.test.ts` forbids `diag.` calls in the search, the ranking, the names tier and the window, and requires `fail`, `warned` and `noted` to sit in a catch. The report is copied and sent through a link of at most `URL_BUDGET` characters (a report of about 3,000 characters fits); every line makes the "too long, copied instead" case more likely, so keep a line short. The text of the form (`.github/ISSUE_TEMPLATE/bug_report.yml`) says what the report holds: keep it true. A sentence for the explanation lives in `src/explain/view.ts` and is tested in `test/explain-view.test.ts`, which also checks that no wording uses a dash as punctuation.

### 10.18 Add a file reader or a format

- Files: the reader in `src/files/readers/<group>/` (a `FileReader`: `id`, `version`, `exts`, `read`), listed in `DEFAULT_READERS` (or `LEGACY_READERS`) in `readers/registry.ts` through its group's `index.ts`; the same id, version and extensions in `READER_CATALOG` (`readers/catalog.ts`); the extensions in `FILE_EXTENSIONS` (`readers/exts.ts`); a new number in `KIND_CODES` (`readers/kinds.ts`); the kind the window shows in `BY_EXT` (`ui/kinds.ts`); the family the settings list it under (`ui/families.ts`); a read-time figure for the estimate if it differs from the others (`pool/estimate.ts`).
- Test first: a reader test under `test/files/` that builds an invented file of the format in the test and checks the units and labels; a damaged and a hostile one (cut short, a zip bomb, a loop) in the manner of `test/files/office/hostile.test.ts`. `test/files/catalog.test.ts` and the discovery test fail until the catalog and the extension list agree with the reader.
- Trap: a reader is pure and runs in an extraction worker: no Obsidian, no DOM, no network, no Node, no library loaded at run time. It must check its limits as it goes (`ctx.limits`, `ctx.deadline`) and throw a typed `ReadError`; anything else becomes a reader bug and the file is left out. `KIND_CODES` are stored in every saved index: never renumber one. Give an existing reader a new `version` when its output changes, and change it in the catalog too: every file it read is read again at the next open. The extraction worker's code is the largest of the four workers (11.2); a format that needs a large table adds to every `main.js`.

### 10.19 Add a file kind

- Files: `FILE_KINDS`, `BY_EXT`, `KIND_LABEL` and `KIND_ICON` in `src/files/ui/kinds.ts` (`parseKind` reads the typed value); the Kind menu follows `FILE_KINDS`.
- Test first: `test/files/ui-kinds.test.ts`: the kind by extension, `kind:` as typed, and what `kind:files` and the new kind keep.
- Trap: the kind is worked out from the extension on the main thread, with no reader, and must cover every extension a reader takes (a kind table that listed only the main extensions once put `.xlsm` under text; 14.4). The window applies `kind:` to the hits on the main thread with this table (`kindKeeps`); the engine's own `kinds` option, by reader kind code, is not used by the window.

### 10.20 Change the files index layout

- Files: `DOC_INDEX_VERSION` in `src/files/worker/router.ts` for what goes into the index (the analyzer, the units, how a file's words are cut), with a line in its comment saying what changed; `VERSION` and `MAGIC` in `src/files/engine/segment.ts` for the byte layout; `DB_VERSION` in `src/files/worker/store.ts` for the object stores.
- Test first: `test/files/engine.test.ts` ("files segment", "files merge": a build in steps and a merge are the same bytes as a build at once) and the router's save and load test ("keeps everything in its store: a new router loads it and has the same answers and excerpts").
- Trap: an index of another `DOC_INDEX_VERSION` is cleared at open and every file is read again, which takes minutes on a large vault: bump it only when the change needs it, and say so in `CHANGELOG.md`. A change to the notes' analyzer changes the files' terms too, so it needs both `INDEX_VERSION` and `DOC_INDEX_VERSION`. Merges copy postings byte for byte: a change to the posting coding must change `mergeSteps` with it.

## 11. Build pipeline

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/arch-build-dark.png">
  <img alt="From source to release. The plugin entry and the four workers go through esbuild, with each worker bundled on its own by the lazy-worker plugin, deflated and carried in main.js inside a comment. main.js, styles.css and manifest.json go into a release, tagged with the version and attested." src="assets/arch-build-light.png">
</picture>

### 11.1 npm scripts

| Script | What it runs |
|---|---|
| `dev` | `node esbuild.config.mjs`: watch mode, inline source maps, no minify |
| `build` | `tsc -noEmit -skipLibCheck` (TypeScript 7) then `esbuild.config.mjs production` |
| `typecheck` | TypeScript 7 on `src`, then on `bench` (`-p bench`) |
| `lint` | `oxlint src test bench vitest.config.mts`, then `eslint src package.json`, then `stylelint styles.css` |
| `lint:fix` | the same with `--fix` |
| `format`, `format:check` | `oxfmt` over `src test bench vitest.config.mts` |
| `test` | `vitest run`, excluding six timed files, then `test:timed` |
| `test:timed` | the six timed files with `--no-file-parallelism` |
| `test:watch` | `vitest` |
| `check` | `format:check`, `lint`, `typecheck`, `test`, in that order |
| `bench:engine`, `bench:mem` | `scripts/bench.mjs run` or `mem`: bundles `bench/run.spec.ts` or `bench/mem.spec.ts` to `bench/.out` (untracked) and runs it with `--expose-gc` |
| `bench:files`, `bench:order` | The same script with `files` (the files engine on 10 million words of invented text, `docs/benchmarks.md`) or `order` (the words-in-order boost) |
| `bench:files-list` | The same script with `files-list`: filters alone listing files at 20,000 files of mixed kinds, the worker's time, the size of its reply and the main thread's time to the paint (`bench/files-list.spec.ts`) |
| `diagrams` | `docs/diagrams/render.mjs`: the architecture pictures (needs Google Chrome; `docs/diagrams/README.md`) |
| `bench:reader` | The same script with `reader`: the reader on searches of about 200 characters against 100 scopes and 40 property keys (`bench/reader.spec.ts`) |
| `bench:choices` | The same script with `choices`: the engine on plain words, today's either-or chips and the choices of full boolean search, on vaults made from the demo vault's lines (`bench/choices.spec.ts`, `npm run bench:choices -- demo-vault [sizes] [--today]`; `--today` runs only the shapes an older engine takes) |
| `bench:diag`, `bench:explain` | The same script with `diag` or `explain`: what the report's counters, the recorder and a trace cost per call (`bench/diag.spec.ts`), and what explaining costs next to the search it explains on a vault you name (`bench/explain.spec.ts`, `npm run bench:explain -- <vault dir>`) |

### 11.2 esbuild and the lazy workers

`esbuild.config.mjs` bundles `src/main.ts` to one CommonJS file, `main.js`, targeting ES2020. Obsidian, Electron, every CodeMirror and Lezer package Obsidian gives a plugin, and Node builtins are external (Obsidian provides them); a production build fails if any `@codemirror/*` or `@lezer/*` file was bundled. `production` minifies and writes no source map; `dev` writes inline source maps and watches; a `profile` argument builds like production without minifying, so a CPU profile names functions.

There are four workers, and none is a separate file:

| Worker | Imported by | Started |
|---|---|---|
| `src/worker/jet-worker.ts` (the notes worker) | `src/worker/jet-client.ts` | the first search, or the first build |
| `src/files/worker/doc-worker.ts` (the doc worker) | `src/files/worker/doc-client.ts` | Files' first call |
| `src/files/pool/extract-worker.ts` (every reader) | `doc-client.ts`, sent to the doc worker with `docs:open` | nested in the doc worker, at the first file to read |
| `src/files/ocr/ocr-worker.ts` | `src/files/ocr/client.ts` | the first picture for OCR |

Each is imported as `import source from "lazy-worker:./x"`. The `lazy-worker` plugin resolves that specifier, bundles the file on its own (nested `esbuild.build`, format IIFE, ES2020, **no externals**, because a worker has no Obsidian), deflates it (`deflateRawSync`, level 9) and writes it five characters for four bytes (`pack85`, `src/files/worker/pack85.ts`: 85 printable characters that need no escape and cannot end a comment), with the small unpacker (`src/files/worker/unpack.ts`) in front. The result is kept **inside a comment of a function** in `main.js`, between two marks, and the import's default export is a function that reads it back with `Function.prototype.toString` and slices it out. A comment is skipped by the parser almost for free, where a string literal of the same size is scanned and copied at every plugin start; Files' three workers never start in most sessions. At run time each client makes a Blob URL from the text and starts the Worker; the worker's first lines inflate the real code on its own thread and run it. `stop` terminates the worker and revokes the URL. A production build checks that all four sources are still in their comments (a minifier that moved or dropped one would leave Jet unable to start a worker) and fails if not.

Why inline at all: Obsidian installs exactly `main.js`, `manifest.json` and `styles.css`. A fourth file would need a release asset, a path lookup in the plugin folder and a read at start. Inlined, the workers need no extra I/O and cannot go missing or get out of step with `main.js`. A production build of the code as it is now gave a `main.js` of about 1.0 MB, of which the four packed workers are about 570 KB: the extraction worker, with every reader, about 320 KB; the doc worker about 100 KB; the notes worker about 80 KB; the OCR worker about 70 KB. The OCR engines and models are not in `main.js`: they are the OCR packs, downloaded on request. Types are in `src/types/worker.d.ts` (`declare module "lazy-worker:*"`); tests alias `lazy-worker:*` to `test/lazy-worker-stub.ts`.

**What's new's text.** `import { DATA, HEAD } from "whats-new:data"` is resolved by the `whats-new` plugin in `esbuild.config.mjs` (and by the same generator in `vitest.config.mts`, so tests read the real changelog). `scripts/whats-new-data.mjs` reads `CHANGELOG.md` with `parseChangelog` from `scripts/release-notes.mjs`, adds each change's guide section, its page's lead and points, and its media from `docs/media/whats-new/whats-new.json`, and each still's parts' words from the rows they name in the table under its reference image in `docs/reference.md` (`legendOf`: the `#` and *What it does* columns found by their header, any other such as a settings table's *Default* left out; links as their words, bold and italics as text), and writes every release as one JSON string, `DATA`, and the row's words for the version being built, `HEAD`. A string costs only its scan at load (its size is held under a cap by a test); `releases()` parses it when the window opens. The build fails when the changelog has no section for the version in `manifest.json`, when `whats-new.json` names a change the changelog does not have, when a page's lead or points are in another shape, when a page with media has none, when a file has no size or SHA-256 measured, when a still has no parts or more than five, a box outside it or a row its table does not have, or when a still's reference image has no numbered table under it, or one of another length than the `n` that `scripts/whats-new-media.mjs measure` counted with the still (the still is frozen; the table is read at every build). Its type is in `src/types/worker.d.ts`.

Other details: `BUILD_ID` is injected with `define` and shown in the Advanced tab. A production build's id is fixed (`jetbuild-release`), so a release is the same bytes every time it is built from its source; a watch or profile build gets `jetbuild-<time in base 36>`, and the environment variable `JET_BUILD_ID` sets one by hand. The prefix is `jetbuild-` because the bundle also contains the plugin id `jet-search`. Output files: `main.js` (ignored by git), `manifest.json`, `styles.css` (hand-written, tracked).

### 11.3 Type check with the native TypeScript 7

`typescript-7` is installed under that alias (`npm:typescript@^7.0.2`) and run through its `bin/tsc`. `typescript` 6 stays installed because `typescript-eslint` needs its JavaScript API. Measured while writing: `tsc -noEmit` on `src` took 0.17 s with TypeScript 7 and 0.99 s with 6. `tsconfig.json` is strict with `noUncheckedIndexedAccess`; `bench/tsconfig.json` extends it for Node.

### 11.4 Lint stack

| Tool | Scope | Why |
|---|---|---|
| `oxlint` | `src test bench vitest.config.mts` | Fast; `correctness` category as errors plus arrow-function style, `prefer-const`, `eqeqeq`, `type` over `interface` (`.oxlintrc.json`) |
| `eslint` with `eslint-plugin-obsidianmd` (recommended) and `typescript-eslint` | `src` and `package.json` | The community-plugin review rules (deprecated API, DOM safety, settings API), and a ban on `createElement` (the review asks for Obsidian's `createEl` helpers, which the plugin's own rule checks only on `document`). Type-aware via `projectService`. `test/` is ignored; `package.json` has the type-aware rules switched off |
| `stylelint` with `stylelint-no-unsupported-browser-features` | `styles.css` | The review's CSS check: no feature the browser of an older Obsidian (Chrome 128) supports only in part, such as CSS columns, `clip-path` or a dotted or wavy `text-decoration` (`stylelint.config.mjs`) |
| `oxfmt` | `src test bench vitest.config.mts` | Tabs, width 4, 120 columns (`.oxfmtrc.json`) |

Lint currently ends with two accepted warnings: the settings tab does not implement `getSettingDefinitions()` (Obsidian's own settings search does not list Jet's settings; the tab has its own search box), and `display` is deprecated since 1.13. `.npmrc` sets `legacy-peer-deps=true` (it lets `npm ci` ignore peer-range conflicts; the original reason is not recorded).

### 11.5 CI (`.github/workflows/ci.yml`)

On every push to `main` and every pull request: Node 22, `npm ci`, `npm run check`, `npm run build`. Read-only permissions.

### 11.6 Release (`.github/workflows/release.yml`)

A pushed tag matching `[0-9]+.[0-9]+.[0-9]+` (no `v`) runs:

1. **Tag equals manifest.** `manifest.json`'s `version` must equal the tag, and `versions.json` must have an entry for it (`versions.json` maps a plugin version to its minimum Obsidian version; the current entry is `0.6.0` to `1.8.0`). Obsidian reads these files to decide what to offer.
2. `npm ci`, `npm run build`.
3. **Attest the build** with `actions/attest-build-provenance` over `main.js`, `manifest.json` and `styles.css` (`id-token` and `attestations` write permissions).
4. `gh release create` with the three files and generated notes.

The release job does not run `npm run check`: it builds, which type-checks, but runs no lint and no tests. It relies on CI having passed for that commit.

## 12. Testing strategy

Counts from one run of `npm test` while writing this document: 190 test files and 1,960 tests. The default pass ran 184 files and 1,726 tests in about 15 s. The serial timed pass ran 6 files and 234 tests in about 7 s. All passed. Of these, 80 files and 721 tests are under `test/files/`.

| Kind | Files (examples) | How it runs |
|---|---|---|
| Pure unit | `analyzer`, `stem`, `typos`, `engine`, `jet-engine`, `names`, `meta`, `rank`, `shift`, `slice`, `data`, `answers`, `meaning`, `meaning-tokenizer`, `scopes-*`, `filters*`, `excerpt` | No Obsidian. Plain values in, plain values out |
| Router-driven worker | `router`, `answers-router`, `meaning-router` | The `Router` class is used directly with `memoryStore()` and manual timers, so the worker's logic runs without a Worker |
| UI against a mock | `main`, `modal*`, `search*`, `host-scopes`, `scopes-page`, `generate-page`, `keys-scopes-settings`, `preview-*`, `innote` | `vitest.config.mts` aliases `obsidian` to `test/obsidian-mock.ts` (App, Vault with read counters, Workspace, MetadataCache, Plugin, Modal, Setting, SettingPage, and the DOM helpers) and runs in happy-dom |
| Regression suites | `qa-*.test.ts`, `qa2-*.test.ts` | One test per found bug, written to fail on the code as it was. They use fake workers (`FakeWorker` in `qa-lifecycle` and `qa-search`) and fake timers |
| Fixture vaults | `fixture-vaults`, `scopes-generate` | `bench/fixtures/make-vaults.mjs` builds eight vault shapes (para, flat, deep, tags-only, properties-only, johnny-decimal, zettelkasten, non-english) with an `expected.json`, in a temp folder, seeded so two builds are byte-identical. `non-english` has French, German, Japanese and Arabic names. `scopes-generate` compares the generator's ticked proposals with `expected.json`. `fixture-vaults` guards the helper |
| Timed | `names`, `qa2-generate`, `excerpt`, `qa-search`, `stem`, `fixture-vaults` | Assert a time bound. Serial |
| Support and Explain | `diag*`, `trace*`, `host-trace`, `issue-link`, `explain*`, `modal-explain` | Pure parts (the report, the views, `explainWords`) take plain values; the worker side runs through `Router` and `memoryStore()`; the window, the status bar line and the commands run against the Obsidian mock. `trace-proof` plants invented secrets in names, scopes, plugins, errors and searches and checks that none reaches a trace or a report |
| Source checks | `diag-cost`, `explain-cost`, the second group of `trace-feed` | Read files under `src/` as text and fail on a name, an import, a timer or a call in the wrong place. They guard cost without a stopwatch, and they check wording, not behaviour |
| Files: readers | `files/pdf/*`, `files/office/*`, `files/text-readers`, `files/enc/*` | Pure. Each test builds its invented file in the test (a PDF, a zip of XML, a compound file) and checks the units, labels and flags; `office/hostile` and `pdf/hardening` feed bombs, loops and damaged files and check the limits hold |
| Files: engine, router, pool | `files/engine`, `files/router*`, `files/pool`, `files/chaos`, `files/drain`, `files/discovery`, `files/jetfiles` | The engine and `DocRouter` run in Node; the router's store runs on `fake-indexeddb`. The pool runs with stand-in workers that hang, stop beating, die or never start, and with the in-process worker over real readers. `chaos` kills the router at 100 random points of a build, with a pool of one and of three, and checks every file has one row and one entry |
| Files: OCR and meaning | `files/ocr/*`, `files/meaning/*` | Routing, packs and pins, the queue's idle rule, the run, image decoding and the block vectors, with invented pictures and stand-in engines. No OCR engine runs in the tests |
| Files: the window | `files/ui-*` | `composeResults`, kinds and the session are pure or run on hand-fired timers; the modal, the settings, Skipped files and Explain run against the Obsidian mock |
| Model reference | `meaning`, `meaning-tokenizer` | Compare vectors and tokens with Hugging Face's own on `test/fixtures/potion-base-8M.json`. **They return early and pass when the model files are not on the machine** (`JET_MODEL`, `JET_TOKENIZER`, or the default models folder) |

**The shared setup.** Two setup files run before every test file (`vitest.config.mts`). `test/setup-globals.ts` gives the test page Obsidian's `activeDocument`, and sends `selectionchange` a task later, as a browser does. `test/setup-box.ts` destroys every search box a test was given after that test, through `BoxKeeper.destroy`, as Jet's unload does. The box is kept for the session, and a test that ends with its window open would otherwise leave the editor alive, and a timer of it (a focus change looks again 10 ms later) could run after the test's page is gone. `test/box-teardown.test.ts` guards it.

**Why the timed tests run serially.** A time bound measured while 60 other files share the CPU fails at random. The six files with bounds run in a second pass with `--no-file-parallelism`. The excerpt tests also use the fastest quarter (p25), not the median, for the same reason, and the fixture build bound has room for a loaded machine (3 s against 0.3 s alone).

**The generated-search accuracy check** is not a unit test. `bench/compare/run.mjs --modes quality-auto` makes 175 searches from the vault (25 each of seven groups) with a seeded generator (`autoQuality` in `bench/compare/queries.mjs`; seed 7 is the first set, seed 11 the second) and counts those that find the right note in the top 3. It needs Obsidian and the other tools; see `docs/benchmarks.md`. `bench/multilingual.ts` holds 35 queries over 56 notes in seven languages (`bench/fixtures/multilingual`); no script or test in the repo runs it.

**Run one test.** `npx vitest run test/answers.test.ts`, or `npx vitest run test/answers.test.ts -t "money"`. A timed file: `npx vitest run --no-file-parallelism test/names.test.ts`.

**Add a test first for a ranking bug.**

1. Find the layer: engine order is `test/jet-engine.test.ts` (`note(path, text)`, `paths(engine, query)`); answers are `test/answers.test.ts` (`note(...)`, `rare({word: df})` for rarity); worker behaviour is `test/router.test.ts`; what the user sees is `test/search.test.ts` or a `qa` file.
2. Write the smallest vault that shows the wrong order, with invented words. Assert the order you want. Run it and read the failure: it must fail for the right reason.
3. Fix the code. Run the file, then `npm run check`.
4. If the fix could change speed, run the timed pass and a bench (`npm run bench:engine -- demo-vault`).

**Gaps worth knowing.** No test runs a real OCR engine, a real nested extraction Worker, the Web Lock between two windows, or the lazy workers' unpacking in a browser; those are held by reading and by use in Obsidian. `meaning/install.ts` (`checks`, `install`, `download`) has no unit test: the checksum rejection and the HTTP error path are covered only by reading. The listener budget in `listen()` (9 workspace and vault events) is a comment, not an assertion. No test forbids a network call in `src/diag/`; that Jet posts nothing from the report holds by reading. The cost of the trace and of explaining is measured by hand (6.15), not asserted.

## 13. Performance budget

Numbers marked "bench" come from `docs/benchmarks.md` (Apple M3 Pro, a synthetic vault; the in-Obsidian figures are Jet 0.10.2 on Obsidian 1.16.2, the other tools' on 1.15.1; the engines also on a Windows 11 PC; Linux was not measured). The in-Obsidian figures were taken with Files off; Files has its own rows at the end. "test" rows are bounds a test asserts, so a regression fails `npm run check`.

| Measure | Budget or bound | Measured | Source |
|---|---|---|---|
| Names per keystroke (Tier 0) | p95 at most 1 ms at about 2,000 items; at most 8 ms at about 20,000 | 0.035 ms typical at 1,000 notes, 0.26 ms at 10,000, 1.6 ms at 50,000 | test: `names.test.ts`; bench |
| Engine per keystroke | none asserted | 0.051 / 0.18 / 0.81 ms typical at 1,000 / 10,000 / 50,000 notes; slowest of 1,122 keystrokes at 50,000: 21 ms | bench: `npm run bench:engine` |
| First results (names in the same keystroke) | none asserted | 5.0 ms at 1,000 notes, 5.8 ms at 10,000, 6.3 ms at 15,000, in Obsidian | bench: in-Obsidian run |
| Settled (names, text, excerpts on rows) | none asserted | median 16.7 ms at 1,000, 17.3 ms at 10,000 and 19.2 ms at 15,000; slowest 25.4, 30.6 and 28.0 ms | bench |
| Worst freeze while typing | no task over 50 ms | Jet showed none up to 15,000 notes (Omnisearch 406 ms, Obsidian Search 193 ms at 10,000) | bench: Long Tasks report |
| Main-thread slice while indexing | 8 ms per slice | `sliced` default `budget = 8` | test: `slice.test.ts` |
| Excerpts for 20 rows | p25 at most 1 ms; a 750 KB note gives up in at most 2 ms | the test group is titled "performance (20 rows ≤ 2 ms in Obsidian)" | test: `excerpt.test.ts` |
| Index build | none asserted | in Obsidian, on a vault new to it (the first build waits until Obsidian has read the vault): 1.2 s at 1,000 notes, 11 s at 10,000, 16 s at 15,000; on a vault Obsidian has already read, 7.5 s at 15,000; engine alone 0.51 / 5.0 / 28 s | bench |
| Load a saved index | none asserted | 0.3 ms / 2.2 ms / 11 ms at 1,000 / 10,000 / 50,000 notes | bench |
| First search after launch | none asserted | 20 ms at 1,000 notes, 21 ms at 10,000, 22 ms at 15,000 | bench |
| Edit to searchable | one 3,000-note upsert under 5 s | 1.9 / 0.7 / 2.5 ms per edit at 1,000 / 10,000 / 50,000 notes | test: `qa-search.test.ts`; bench |
| Changes merged and saved | after `IDLE_MS` (2 s) of quiet | | `router.ts` constant |
| Scope generation | under 1 s for a 15,000-note vault with many nested tags (it runs on the main thread) | was 5.4 s before the rule index | test: `qa2-generate.test.ts` |
| Stemmers | 50,000 words under 0.5 s per language | | test: `stem.test.ts` |
| Reading the box's text | none asserted | 8 to 15 µs for 200 characters; its context 0.2 ms for 100 scopes, made once | bench: `npm run bench:reader` |
| Either-or choices in the engine | none asserted; a search with more than 32 words and choices is not run | 0.074 to 0.13 ms per search at 1,000 notes, 0.42 to 1.2 ms at 10,000, by shape |  bench: `npm run bench:choices -- demo-vault` |
| Full boolean search, typing | within noise of the build before it | until on screen per keystroke, old against new, mean over 8 sessions: plain words 21.4 / 21.3 ms, a scope and words 16.9 / 17.0 ms, an either-or chip and words 21.3 / 21.5 ms; the keystroke handler 1.8 / 1.8, 1.8 / 1.8 and 2.4 / 2.4 ms; the worker's query 0.33 / 0.34, 0.37 / 0.37 and 0.42 / 0.41 ms. None past noise (paired t under 1.5) | paired A/B in Obsidian, 8 sessions, after a first round of 8 |
| Meaning: vector scan | none asserted | median 0.37 ms (p95 0.84 ms) at 1,500 notes; 3.9 ms at 15,000 | `bench/meaning-memory.spec.ts`, run while writing this |
| Meaning: embed a note | none asserted | 0.29 ms per note | same |
| Meaning memory | packed model under 8.5 MB | model 9.6 MB in memory; vectors 1.2 MB at 1,500 notes, 8.7 MB at 15,000 | test: `meaning.test.ts`; same bench |
| Answers wait | text rests 250 ms; 8 notes per slice | no time bound asserted | `ANSWER_PAUSE_MS`, `SLICE` |
| Memory, engine | none asserted | 10 MB at 1,000 notes, 23 MB at 10,000, about 89 MB at 50,000 (an upper bound) | bench: `npm run bench:mem` |
| Memory, page heap | none asserted | 29 MB at 1,000 notes, 157 MB at 10,000 (the worker's heap could not be read) | bench |
| Cost at Obsidian start | no vault read, no worker, no vault listener at `onload` | | test: `main.test.ts` |
| Trace, off | one boolean test per call site | equal to the old build within noise in paired A/B runs; about 0.9 ns for the test | `npm run bench:diag`; not asserted |
| Trace, on | none asserted | no measurable cost in paired A/B runs; about 30 ns per event; heap about +0.08 MB | same |
| Help: opens, the first time in a window | drawn in the frame it opens in; no change to search or typing | the call 6.6 ms (p95 10.6); on screen 17.3 ms (p95 22.5) | paired A/B runs in Obsidian, demo vault, 16 sessions; not asserted |
| Help: opens again | same | the call 4.3 ms (p95 5.7); on screen 11.6 ms (p95 13.6) | same |
| Help: closes | same | the call 0.69 ms (p95 1.0); on screen 20.2 ms (p95 24.0) | same |
| Help: a tab switch | only that tab is drawn | the call 0.21 ms (p95 3.4); on screen 1.8 ms (p95 12.2) | same |
| The tip, per keystroke | nothing drawn while you type: one timer, and the tip once typing pauses (250 ms), drawn once the results are on screen; on by default | against the build before it, over 16 sessions: typing, the keystroke handler −0.074 ms with the tip on (t −0.8) and +0.058 ms with it off (t 0.7); until on screen −0.265 ms with it on (t −0.9) and +0.003 ms with it off (t 0.0); p95s within ±0.9 ms (|t| ≤ 1.1). A search typed at once, on screen +0.237 ms with the tip on (t 0.4) and −0.212 ms with it off (t −0.4). Tip on against tip off, the order of the passes taken out: the handler −0.131 ms (t −1.7), on screen −0.269 ms (t −1.1). Drawn after every keystroke instead (once the results were on screen), a window with the tip on measured +0.124 ms in the handler (t 4.8) | 16 paired in-Obsidian sessions, demo vault; `test/tip-line.test.ts`, `test/when-drawn.test.ts` and `test/modal-help.test.ts` hold what it may draw, and when |
| Explaining | none asserted; only when asked | one real query, uncut, plus lookups per word, per press of the key | `npm run bench:explain -- <vault dir>` |
| Worker idle | stops after 10 minutes without a search | | `SLEEP_AFTER_MS`; test: `qa-lifecycle.test.ts` |
| Files: the notes' first paint | waits at most 6 ms for a warm doc worker, never for a cold one | | `JOIN_MS`; test: `files/ui-session.test.ts` |
| Files: a query in the doc worker | a step of work between queries of about 2 ms | 95th percentile, 10 million words: 0.21 ms (one common word), 0.83 ms (two words from one page), 3.8 ms (the start of a word), 1.0 ms (a typo) on the Mac; 0.70 to 7.1 ms on Windows (the code before the front-coded dictionary) | bench: `npm run bench:files`; `budgetMs` in `DocRouter` |
| Files: a list for filters alone | the main thread only draws: it gets the first 50 files and their count, never the index's every path | 20,000 files on the Mac: the worker 2.0 to 3.5 ms (8.0 ms by title), its reply 2.3 KB, the main thread 0.07 to 0.10 ms; before, every path crossed (595 KB) and the main thread took 1.6 to 5.7 ms (43.6 ms by title) | `npm run bench:files-list`; tests: `files/session-listed.test.ts`, `files/list.test.ts` |
| Files: build and merge | none asserted | 10 million words (986 files, 23,812 pages): 1.7 s in 10 batches and 0.4 s to merge on the Mac, 17.9 MiB; 2.6 s and 1.3 s on Windows, 25.6 MiB (the code before the front-coded dictionary) | bench |
| Files: ranking | none asserted | the right file first for 300 searches by words from one page (100%); in the top 3 for 288 searches by words spread over a file (99.7%) | bench |
| Files: reading in Obsidian | none asserted | a test vault of 2,081 files read in 15.8 s on the Mac and 35.3 s on Windows, while typing went on | bench |
| Files: OCR | one picture at a time, after 2 s idle | 535 scanned pages and pictures in about 11.5 minutes on the Mac, 8.5 minutes on Windows with WebGPU | bench; `ocr/estimate.ts` holds the speeds the confirm uses |
| Files: reading one file | 20 s, 6,000 units, 5 MB of text, 512 MB unzipped | | `FILE_LIMITS`; test: `files/pool.test.ts` |
| Files: catch-up on the main thread | 8 ms slices, 2,000 paths a batch | | `DocFeeder`; test: `files/discovery.test.ts` |

## 14. Defect register

Real bugs, with the cause and the test that now holds the fix. It is here for two reasons: the next change near the same code should read what went wrong last time, and every row is a test someone can read to see the exact case. A new bug is a new row.

### 14.1 The engine, the index and the worker

| What went wrong | Cause | Fix | Test that holds it |
|---|---|---|---|
| A single mention of a rare word was buried under notes named for its other forms (`trips` under every `Trip`; `waist` under `wait` and `waste`) | Exact word and its forms and near spellings scored from the same weights, and a body mention is worth about 2 | `RARE_FLOOR` raises the exact word of a word held by one or two notes; `RARE_OTHERS` lowers its prefixes, forms and compounds | `test/jet-engine.test.ts`, "a word the vault has in only a few notes" (three tests) |
| While typing, `comand` ranked `commands` in headings above the word `command` | The fuzzy prefix (longer words starting like the corrected spelling) was always added | Fuzzy prefixes are used only when no whole term within a typo exists (`corrected`) | `test/jet-engine.test.ts`, "a word typed with a typo, still being typed" |
| Typos on common words: `world` in a small scope listed `would`, `words`, `workday` | Typo and fuzzy-prefix expansions were added for every word | Only when the word's own matches are in fewer than `TYPOS_BELOW` = 3 notes | `test/jet-engine.test.ts`, "leaves typos out for a word the vault has" |
| The typo gate turned off after saving a note again | It counted postings, so a dead copy plus the live one counted twice; word forms in one note counted several times | `liveNotes` counts distinct live notes | `test/qa-search.test.ts`, "the typo gate (TYPOS_BELOW) counts notes, not postings" |
| A note containing a typo beat the note meant, one edit away | Results ranked by fewest edits before score | Rank by words matched then score; typos weigh through 0.55 and 0.35; the old order kept as `editsFirst` | `test/jet-engine.test.ts`, "lets a strong name match one typo away beat a weak exact match" |
| The worker answered nothing for minutes after a fresh 15,000-note vault's metadata arrived | Each upsert rebuilt a delta of every pending note: quadratic | `upsertMany` builds the delta once per call, freezes it into a segment at `FREEZE` = 256; the feeder sends batches of 100 | `test/qa-search.test.ts`, "many changes at once keep the worker answering" |
| A pasted paragraph of 33 words lost the all-words rule | One bit per query word in a 32-bit mask | `matched` is a counter | `test/qa-search.test.ts`, "queries of more than 32 words keep AND semantics" |
| `JavaScript` ranked below `JavaScript tips` for `javascript` | The exact-name boost compared against a name split into compound parts | The docs table stores the name tokenized without parts | `test/qa-search.test.ts`, "the exact-name boost applies to camelCase names" |
| "Delete B, rename A to B" kept B's old text | The rename left the note at the destination live and unknown to `ids` | `engine.rename` kills the note at `to` first; the feeder sends the waiting delete before the rename | `test/qa2-index.test.ts`, "a note deleted, then another renamed to its path" |
| A huge pasted heading overflowed the stack and failed the whole first build | A heading's terms were pushed with a spread (`push(...terms)`) | One term at a time, heading capped at `MAX_HEADING_CHARS` | `test/qa2-index.test.ts`, "one note with a huge heading line" |
| A first build longer than ten minutes was stopped by the sleep | The sleep timer ignored a running build | `wake()` again while `feeder.busy` | `test/qa2-index.test.ts`, "a first build longer than the worker's 10-minute sleep" |
| An interrupted first build restarted at note 1 | The index was saved only at the end | The router saves what it has every `BUILD_SAVE_MS` = 20 s | `test/qa2-index.test.ts`, "a first build interrupted" |
| A half-loaded base kept notes deleted since | A sidecar that could not be read left the base loaded | A failed load resets the engine and rebuilds | `test/qa2-index.test.ts`, "a saved index whose sidecar cannot be read" |
| `e-mail`, `Node.js`, soft hyphens and `œ æ ø` were missed by plain typing | The analyzer split or kept them differently from what was typed | Joined forms, more folds, invisible joiners ignored; `INDEX_VERSION` raised to 2 | `test/qa2-text.test.ts` |
| Notes matched only by folder filled the Titles block above the note that held a rare exact word | The name matches were listed first whatever the word's rarity | The engine reports `rare`; the list puts non-exact name matches after | `test/search.test.ts`, "titles and a rare exact word in the text" |

### 14.2 The keystroke and the screen

| What went wrong | Cause | Fix | Test that holds it |
|---|---|---|---|
| Notes matching only by their folder name filled the Titles block above the one note that held a rare word (fa74b16) | Tier 0 hits were always placed first, and a path match is as strong as any for a word that names a folder | The engine marks a reply `rare`; `composeHits` defers path hits behind the text rows | `test/search.test.ts` "lists notes that match only by their folder after the note that holds the exact word", and "keeps folder matches first when the word is not rare" |
| Names holding another form of a rare word (`Trip budget` for `trips`) were shown above the note that spelled the word exactly (d70ecc4) | The first fix covered only the path field | The deferral covers every name hit that is not `exact`, with its title ranges and badge kept | `test/search.test.ts` "shows the note that holds the exact word before names that hold only its other form" |
| Stepping through results with the preview on dropped 4 to 8 frames per run (33b0d07) | The hit rail read each hit's position while drawing its tick (a layout per hit, up to 300), and Obsidian's style reads during rendering forced a layout each on the live page | Read all positions, then draw; render in a detached element and swap it in | `test/preview-ticks.test.ts` (two tests) |
| The first letter of a session took about 30 ms during a first build (6961405) | The modal opens on its recents without asking `Search`, so the name index (and the metadata index) was built inside the first keystroke | `Search.warm()` builds them one tick after the recents are painted | `test/search.test.ts` "builds Tier 0 just after the modal's first paint, so the first letter only matches" |
| The main thread froze on a quoted phrase that started with a character outside the Basic Plane (ea0555b) | The hit loop stepped one code unit; inside a surrogate pair a `u` pattern matched the same character again, for ever | `nextChar` steps over whole characters in every hit loop | `test/qa2-text.test.ts` "a quoted phrase that starts with a character outside the Basic Plane loops forever" |
| Highlights were unreadable in a dark theme with an opaque highlight and dark text (af87ef6) | Themes style `mark` only inside rendered notes; Jet's marks used the normal text colour on the theme's pale background | `themeMark` measures a note's mark once per theme and sets `--jet-mark-bg` and `--jet-mark-fg` | `test/theme-mark.test.ts` |
| A note found by its title showed an empty preview body (61f7819) | With no hit in the text, the "section around the hit" ran from the body start to the first heading, often right after the properties | With no hit, render the note from the top, capped | `test/section.test.ts` "shows the note from the top when there is no hit in the text" |
| A late reply drew a preview after Jet closed, the preview kept the last note when nothing was selected, and a new search started scrolled down (91f4429) | `paint` and `schedulePreview` did not check that the window was still open or that a note was selected | `if (!this.shown) return`; `clear()` on a non-note row; `scrollTop = 0` on a new list | `test/qa2-modal.test.ts` "results that arrive after Jet closed render no preview", "with no note selected ... no longer shows the previous note", "a new search shows its first row" |
| An answers list left the selection on the old first row, and the preview showed a note from below (6f72840) | The selection was kept by key even when the list was replaced by one the user had not touched | `moved` records a user move; without one, the first row of the new list is selected | `test/modal-answers.test.ts` "goes to the first answer, unless you moved it meanwhile" |
| Asking a question beside the words query cancelled the words results (d0c6991) | One sequence counter served both, so the second request made the first stale | `nearSeq` counts questions apart | `test/qa-search.test.ts` "neither cancels the other; a newer question still drops the older one" |
| The count shown on the "search everywhere" recovery row cancelled the next keystroke's results (c09e722) | It used the query sequence, so the count made the newer query stale, or the other way round | `JetClient.count` sends `seq: 0`, which is neither stale nor makes others stale | `test/qa-search.test.ts` "the next keystroke's results are painted even if the previous one's recovery asks its count" |
| A note named `Meeting draft` showed under Titles for `meeting -draft` (c09e722) | Tier 0 matched the raw text, with the exclusion in it | `namesQuery` removes exclusions and the `named` filter drops names holding an excluded word | `test/qa-search.test.ts` "'meeting -draft' does not list the note named Meeting draft under Titles" |
| After Esc or Backspace, typed scope names stopped working until Jet was closed (9fbd34c) | An undone Auto scope stayed suppressed for the life of the window; with a chip on, `@name` was ignored; removing an Auto chip put its name back with a space, which applied it again | `suppressAuto` lasts until the box is cleared; `@name` and Auto switch the scope; the name returns as text | `test/modal-scopes-review.test.ts` |
| ⌘Z after ⇥ on a scope's name did nothing, and a scope made from the text started undo again (#109) | The scope was moved out of the text into a chip beside it, written back with `setText`, which starts the editor's history again | Scopes stay in the text: ⇥ writes `in:Name` in place with `box.edit`, one undo step; `setText` only when the window opens | `test/box-scopes.test.ts`, `test/modal-scopes-text.test.ts` ("⌘Z gives back the name (#109)") |
| Shift-click to select a range, or a pop-out already open, broke or triggered the double tap (7978979) | The detector saw only keys, and listeners were attached to the main document only | `DoubleTap.cancel()` on `mousedown`; every window with a leaf is watched and closed ones released | `test/qa-lifecycle.test.ts` "Shift-click twice ... does not open Jet", "works in a popout that was already open" |
| Choosing a line in Reading view moved nothing (4e876b7) | Only the hidden editor's selection was set | `setEphemeralState({ line })` when the view is in preview mode | `test/qa2-innote.test.ts` "in Reading view, Enter on a line moves the view to that line" |
| Choosing the best excerpt line was slow on notes with many hits (d0561df) | It compared every pair of up to 100 hits | Try the first `ANCHORS` (30) hits as the centre, neighbours only | `test/excerpt.test.ts` "cuts 20 excerpts from 5–20 KB notes in ≤ 1 ms p25, a new query each round" (a budget, not a check of the choice) |

### 14.3 Features, settings, build and tests

| What went wrong | Cause | Fix | Test |
|---|---|---|---|
| After removing the model and quitting, meaning stayed "installed" with no file, and questions went to a model that was not there | The record was saved by the 1 s debounce | Install, removal and the switch save at once; a record whose file is gone is dropped when the worker asks for the model | `meaning.test.ts` ("a record whose file went...") |
| Turning meaning on and off quickly, or on during the first build, ended in the wrong state | No ordering between the model load, the embed batches and the setting | `meaningGen` generation check, `forgetOnOpen`, `meaningPending` held until the build ends | `qa-meaning.test.ts` ("on then off quickly...", "meaning turned on during the first build...") |
| An unreadable model file stopped the word index from opening | The load error propagated | `loadMeaning` catches it, `onMeaningBroken` turns meaning off and forgets the file | `qa-data.test.ts`, `qa-meaning.test.ts` ("an unreadable model file...") |
| A saved filter from another version broke the modal | Loaded unchecked | `validFilter` at load | `qa-data.test.ts` ("persisted filters from data.json cannot break the modal") |
| The frecency boost became NaN or unbounded | A negative score or a time ahead of now was trusted | `normalizeData` rejects them; `recordOpen` and `frecency` clamp | `qa-data.test.ts` ("frecency from a bad 'opened' entry") |
| A renamed scope was not found by its new name | `withModes` cached by list identity while the settings edit scopes in place | The cache was removed | `qa-data.test.ts` ("a scope renamed on its settings page...") |
| Generating scopes on 15,000 notes took 5.4 s on the main thread | A pass over the vault per rule and per folder | `ruleIndex`, `underIndex` and set lookups built once | `qa2-generate.test.ts` (15k notes under 1 s) |
| A scope was marked "gone" when its container only shrank, and a renamed folder looked like one removal plus one addition | Gone meant "no longer proposed" | Gone means "no note in it"; `renames()` joins a gone and a new from one pattern | `scopes-review.test.ts`, `qa2-generate.test.ts` |
| Turned-down scopes were offered ticked again | Nothing remembered the siblings offered | `Scope.offered`; `review` treats offered-and-absent as declined | `qa2-generate.test.ts` ("a generated scope you deleted is not offered again, ticked, the next time you generate") |
| Settings tab on Obsidian 1.13 and later redrew forever | The Index card changed its text after it was drawn | `statusNow` draws what is known at once and refreshes in the background for next time | `main.test.ts` ("draws the index status at once and never changes the tab afterwards") |
| Turned off while `onload` waited for data: errors, or listeners and a build timer left behind | No guard after the awaits | `unloaded` and `built` flags, timers registered for cleanup | `qa-lifecycle.test.ts` ("turned off while onload still awaits its data...") |
| The start budget of 9 listeners was exceeded by two lifecycle fixes | A listener per window event | One `layout-change` listener follows every window | none (comment in `listen`) |
| Answers showed a bare link line above the real price | A price had no currency in the answer test; a links-only line scored as the answer | `MONEY` is an answer shape; `LINK_ONLY` lines score half | `answers.test.ts` ("money, and lines that only point elsewhere") |
| Reading a line's joined words in parts ranked answers lower and cost about 100 ms a question | A Unicode replace on every line | Reverted | `answers.test.ts` |
| The tokenizer disagreed with Hugging Face on some characters | JavaScript lower-casing and whitespace rules differ from the Rust normalizer | Per-character lower case, `Cc/Cf/Co/Cn/Cs` dropped, U+2028/2029 as space | `qa-meaning.test.ts` ("the tokenizer normalizes as Hugging Face's BertNormalizer (Rust) does") |
| Timed tests failed at random when run with the rest | Shared CPU | A second serial pass for six files; p25 instead of the median | `npm run test:timed` |

### 14.4 Files

| What went wrong | Cause | Fix | Test that holds it |
|---|---|---|---|
| After a restart, every scanned PDF that OCR had read was read again, and the settings said *Reading* until the first search | A merge puts its new segment in its first part's place, which can be before an older segment holding the file's dead copy; loading let the later segment's copy win, then dropped it as dead | `DocEngine.load` follows the saved dead lists, whatever the segments' order | `test/files/engine.test.ts`, "keeps a file read again live after a save and load, wherever the merge put its new copy" |
| `kind:sheet` missed `.xlsm`, `kind:slides` missed `.ppsx`, and the like | The kind table listed the main extensions only, so the others fell under text | Every Office, OpenDocument, ebook, canvas and mail extension the readers take has its kind | `test/files/ui-kinds.test.ts`, "the macro-enabled, template, show and flat variants…" |
| The *Password protected* group in Skipped files had no line under its name | No description for that reason | It says to remove the password in the file's own app, then Retry | `test/files/ui-skipped.test.ts`, "every group says why its files are skipped, a password too" |

## 15. Limitations

What Jet does not do, and what is not yet verified. Where a number is known, it is given.

### 15.1 The engine, the index and the worker

| Limit | Detail |
|---|---|
| The notes index holds notes only | Only Markdown notes are gathered (`getMarkdownFiles`). PDFs, Office files, pictures and the rest are searched only with Files on, in their own index (6.16, 15.4). |
| Other frontmatter properties are not words | Only aliases and tags are indexed from the frontmatter; the body starts after it. |
| A typo in the first letter is corrected only when the word finds nothing | The typo walk requires the same first letter; another one is tried only for a word that finds no note otherwise, and not in the files index, nor in the scripts typos skip, nor in Arabic and Hebrew. |
| Words of three letters or fewer take no typos | `typoBudget` gives 0 under 4 letters. |
| A word read as a stem plus a suffix | `docs/benchmarks.md`: `planly` (meant `plainly`) lists the `plan` notes because `-ly` reads as an ending, while Omnisearch goes to the note with the word. A fix that handled it broke two other searches, so it is not in. |
| Neighbours as close as the typo | `seeting` (meant `setting`) and `gramar` (meant `grammar`) are as near to other terms (`meeting`, names about languages); Jet misses both, as Omnisearch does. |
| The typo budget cannot join or split words | `note book` does not find `notebook` by typo; compound parts exist only for notes and for the three compounding languages. |
| Typos are off for CJK and segmented scripts | `noTypos`; Chinese and Japanese are two-character pairs and a lone character only finds pairs that hold it. |
| Word forms stop at the stemmer's idea of a form | Irregular forms (`went`, `go`) are not joined, and Arabic is a light stemmer. A stem that is not a prefix of its words (rare) may not be found by the prefix scan. |
| `STEM_LIMIT` and `PREFIX_LIMIT` cut very large groups | At most 32 forms per language and 64 prefix terms (the most frequent) per word. |
| Field length averages come from the first batch | After a first build in batches the averages stay those of the first 100 newest notes, because merges carry the parts' averages (by reading the code; no test asserts it). A rebuild recomputes them from a different first batch only if the newest notes changed. |
| Inbound links are as old as the note | `inLinks` is stored when a note is indexed; a new link to a note does not re-index it. |
| Tombstones stay until a merge | `wantsMerge` ignores them; df includes dead notes until then, so idf and `rare` can be slightly off after many deletes. |
| No explicit tie-break | Equal scores keep heap order, which is stable for a given vault but not defined. |
| The comment on `RARE_OTHERS` is wider than the code | Typo expansions are not scaled by it (6.1). |
| The stale-skip in `jet-worker.ts` has no test | The client rule is tested; the pump's skip is by reading only (6.3). |
| The rename and upsert order is not tested | The message order depends on a delete's reply arriving within 100 ms (7.4). |
| Thin evidence in two places | `idbStore` is exercised only in the browser (tests use `memoryStore()`), and the quality sets are 175 generated and 16 hand-written searches on a 239-note invented vault (`docs/benchmarks.md`). |

### 15.2 The keystroke and the screen

- **Tier 0 is a linear scan.** Every keystroke visits every entry that survives the letter masks; nothing narrows between keystrokes. It is 1.8 ms at 50,000 notes (`docs/benchmarks.md`), but it grows with the vault, and it runs on the page.
- **Names past the eighth are dropped.** `MAX_TITLES` stops the Titles loop. Name hits beyond it are not appended to "In text" unless the worker returns the same note. Tier 0 itself returns at most 40.
- **Frecency does not touch Titles.** Only text hits are multiplied by it. A note opened daily does not rise among name matches.
- **The words-in-order boost sees 20 hits and whole words.** A note past the twentieth hit gets no lift, and a half-typed last word lifts nothing until it is complete (6.6). Treating the last word as a prefix while it is typed would need `hasPhrase` to accept one.
- **Rows can move after the first paint.** A `rare` reply defers non-exact names. Nothing animates the move.
- **Fuzzy limits.** Only the first 256 folded units of a name are aligned, queries over 32 letters get no fuzzy match, and a text is folded to 4096 characters (`MAX_N`, `MAX_Q`, `MAX_TEXT`). Typo matching applies to typed words of four or more letters (matched against name words of three or more) and never to CJK.
- **`MetaIndex` is approximate on purpose.** Scans stop at 400 matching or 4000 visited fields. It exists only for the first build and is dropped after.
- **Excerpts and the preview read Obsidian's cached read**, not the editor's buffer. A note edited a moment ago may show its saved text. Only search in this note reads the editor's text.
- **Excerpts are for 24 rows.** Rows below that have none. The scan stops at 256 KB, and the preview renders 8000 characters, marks 50 hits per text node and 300 in all.
- **Search in this note** has no phrase check, no fuzzy matching and shows 100 lines.
- **Accessibility is partial.** The roles and `aria-activedescendant` are in place, but there is no live region to announce results, `aria-expanded` is always `true`, and the code has no reduced-motion handling for the sliding scopes row. Not tested with a screen reader.
- **The modal is one 3,800-line class** with its state in separate booleans. Filters and scopes hold no state of their own (they are the box's text, read), but a change to meaning, Files or the keys touches several handlers.
- **Scopes edited while Jet is open** are read as before until the next opening: the box's reader is made from the scopes when the window opens. The settings' *Edit scope* closes Jet first. There is no state machine and no test of the combinations beyond the named scenarios.
- **Fixed size on desktop.** The window is 900 by 620 px (CSS), kept 32 px narrower and 64 px shorter than the screen, with a narrow mode below 760 px that hides the preview. On phones and tablets a separate block at the end of `styles.css` (every selector under `body.is-mobile`, `body.is-phone` or `body.is-tablet`, enforced by `test/mobile-css.test.ts`) changes it. On a phone the window is a sheet like Obsidian's Quick Switcher there: the screen's width from under the header to the bottom, inside the safe areas and above the keyboard (`--keyboard-height`), with Obsidian's close button in the search row, the text sizes of Obsidian's search (`--font-ui-medium` and `--font-ui-smaller`, which follow the font size setting), rows at least 44 px high, no footer of key hints, and a 44 px touch area round the small controls. A tablet keeps the floating window, inside the safe areas and above the keyboard. The layout has been checked on a real phone (before the sheet) and on emulated ones.
- **Marks follow the theme only after a `css-change`.** A snippet that changes the highlight without that event is measured at the next theme change.
- **Explain does not say the grouping.** It lists each `or`'s choices (*Either word: invoice · receipt*), not the brackets the line under the box says.
- **Touch keyboards and input methods are not tried on a device.** The tests cover the keys an input method uses while it composes: Esc, ↓, Enter, Tab, ⌫ and ← are left to it. That the chips are drawn again only once composing ends, the two-step ⌫ with an on-screen keyboard and the selection handles around a chip are by reading the code only.

### 15.3 Features, platforms and the build

- **Mobile.** `manifest.json` has `isDesktopOnly: false`. The code is written to run on mobile (the 8 ms slices, the pause while hidden) and was checked on a real phone, on an emulated phone with a slowed processor, and in WebKit. Files were not tried on a phone.
- **A floor for old engines.** `src/compat.ts` checks for `Array.prototype.at` and `structuredClone` when the plugin loads (iOS 15.4 or Android WebView 98). A device without one gets a notice and Jet stays off. The source uses no regular expression lookbehind, which before iOS 16.4 is a syntax error that stops the whole file from loading; `test/compat.test.ts` fails if one is added.
- **macOS and Windows measured.** The in-Obsidian comparison ran on one Apple machine; the engines also ran on a Windows 11 PC, where `npm run check` passes too. Linux runs the same code and is untested. Key labels follow `Platform.isMacOS`.
- **The question rule and the answers are English.** `isQuestion` uses English question words (a question in another language needs a `?`), `answerKind` and `answerShapes` read English words, and the answers' stemmer is English only (`englishStem`). Search by meaning itself works on the model's word pieces; how well potion-base-8M embeds non-English text was not checked for this document.
- **Meaning is a bag of words.** The model averages word pieces, so it has no word order, no negation ("recipes without dairy" is near "recipes with dairy" in principle), and no reading beyond 512 pieces. Each note is represented by its title, aliases, summary, headings and the first 2,000 characters of its body, so a fact deep in a long note is not found by meaning (words still find it).
- **Answers pick a line; they do not read.** They cannot combine two lines or compute. They need a model and a question (the answers setting is "experiment" in the tab). The kinds of answer asked are a fixed list of regular expressions.
- **The flat scan is linear.** It is cheap now (3.9 ms at 15,000 notes) and grows with the vault. There is no approximate index.
- **The model download path is untested** by a unit test (checksum rejection, HTTP failure).
- **A downgrade loses newer fields.** `normalizeData` drops keys it does not know, so a file saved by a newer Jet loses them at the next save by an older one. A newer filter kind is dropped at load.
- **Sync.** `data.json` syncs between devices but the model file and the index do not: a synced "installed" record without a file is dropped, and the index is built again on each device.
- **Vault size.** Measured to 50,000 notes in the engine alone (89 MB of memory, a 28 s build). In Obsidian only 1,000 and 10,000 were measured. The scope generator is bounded by a test at 15,000 notes and runs on the main thread.
- **Settings search.** Jet draws its own tab, so Obsidian's settings search does not list Jet's settings (two accepted lint warnings). The tab uses `display`, deprecated since 1.13.
- **Private APIs.** Settings pages, opening tabs and the Hotkeys filter depend on Obsidian internals that can change; each falls back, but the fallback is a dialog or nothing.
- **The release job runs no tests.** It builds (and type-checks) only.
- **The report is a snapshot, in memory.** Counters, problems, the last 100 searches and the trace start empty at each launch, so a problem from before a restart is not in the report. The index's size and age are known only when the worker is awake or has answered once this session; a sleeping worker is not woken for them. A title-only search is not recorded, because it never reaches the worker.
- **The trace ring drops the oldest events past 500.** The summary is made from the events still held, so after the ring wraps its counts (searches, medians, the worker's starts) cover those only. The first line says "the last 500 kept". The timeline lists the newest 300 events. A trace is in memory: it is lost when Obsidian quits, and a new one forgets the last. The status bar line exists on desktop only; on a phone the trace runs and stops by itself with no light.
- **"Queries" in the trace are a guess from time.** Searches less than 2 seconds apart (`QUERY_GAP_MS`) count as one query, with no look at the text, so two quick unrelated searches are one, and a slow typist's one query is several. The summary says "about".
- **The GitHub link has a budget, and the form comes from the default branch.** A report over `URL_BUDGET` (6,000 characters) goes to the clipboard and the person pastes it, which is what a report with a long timeline does. GitHub reads the issue form from the repository's default branch, so a changed form reaches the link only after it is merged there. Jet cannot tell whether the person pressed Submit.
- **Explain runs the real query again.** It costs one query, uncut (every matching note is scored and listed, not the top 50), plus lookups for each word, each time the pane asks. It is asked once per settled change while the pane is open, not per keystroke, and its cost on a large vault is measured by `npm run bench:explain` and not asserted by a test.
- **Explain says little for a Title only search.** The window searches names only, and the text index is not what it ran, so Explain does not ask the worker. It says that only names were searched and that the text is not looked at; an exclude rule, the scope and the filters are still told for a note. It does not say why a name matched.
- **Explain does not cover every list.** The in-note window has none. The Answers list has no explanation of its own: a note the text search does not list but the window shows under another heading is told it is "listed under" that heading, "not by the text". The wording of the explanation is English only.

### 15.4 Files

| Limit | Detail |
|---|---|
| Reading takes time | Reading a large vault's files takes minutes (2,081 files in 15.8 s on the Mac, 35.3 s on Windows), and OCR much longer (535 pages and pictures in about 11.5 minutes on the Mac). Both run in the background, OCR only while idle. Until a file is read, only its name is searchable. |
| Caps | A file's text is capped at 5 MB and 6,000 units, at 3,000,000 terms, and its size at the user's limit (200 MB by default, 2,000 MB at most, what one buffer holds). Past them the file is indexed in part (`over-text`) or left out. |
| Every file is held whole while it is read | The ranged byte source exists (`readSource`, 6.16) but no reader takes one yet, so a 1 GB PDF needs 1 GB in an extraction worker. |
| A file in two vaults is read twice | One database per vault, and the OCR cache too. |
| Online-only files on macOS only | The check reads blocks on disk through Obsidian's desktop adapter on macOS. OneDrive placeholders on Windows were not tested. |
| A second window reads an older index | A window without the Web Lock opens the index read-only and answers from what it loaded at open; it does not see the writer's later commits until its doc worker starts again (when the writer lets go of the lock, it starts again and writes). |
| No positions | The files engine keeps counts, not word positions. A quoted phrase, a run of Chinese or Japanese characters and a date in parts are checked against the stored text of the best pages, then up to 8 MB of text over the first 60 files; a phrase deeper than that is missed. |
| Files and notes share no score | In one list they take turns by rank, so a weak note can sit beside a strong file. The Files block keeps them apart by default. |
| Frontmatter-like facts are not filters | A file has no tags or properties for Jet: tag, property, link and note-date filters leave files out, and a scope holds files by its folder rules only. |
| OCR | Handwriting reads poorly. Latin-script languages are not told apart by the language suggestion (`ocr/detect.ts`), only scripts. A page read with confidence under 0.65 counts as no text, which drops some real but poor scans. PP-OCR on the processor has one thread, because Obsidian is not cross-origin isolated (`ocr/estimate.ts`). |
| Evidence | The files engine was measured on invented text, and in Obsidian on one test vault per machine. No test runs a real OCR engine, a real nested Worker or two windows on one vault. Files were not tried on a phone. |
| The report says little | The doc worker's counts and the pool's kills are in the Files settings, not in the report; the trace has no Files events, and the recorder does not count files searches. |

## 16. Contributing

The rules are in [CONTRIBUTING.md](../CONTRIBUTING.md). This section is the part that depends on how the code is built.

### 16.1 Getting set up

Node 22 or newer. `npm ci`, then `npm run dev` rebuilds `main.js` on every change. To try it, copy `main.js`, `manifest.json` and `styles.css` into `<vault>/.obsidian/plugins/jet-search/`, or open `demo-vault/` as a vault.

### 16.2 The loop

1. Write the test that fails for the right reason (section 12 says where it goes).
2. Make it pass with the smallest change.
3. `npm run check` (format, lint, type check, every test). It must pass.
4. If the change can slow a keystroke, the first build, memory or startup, measure it: `npm run bench:engine -- demo-vault`, and for the real window `bench/compare/` (see [benchmarks](benchmarks.md)).
5. One idea per commit, with a conventional message: `type(scope): Subject`.

### 16.3 Standards

* **Pure first.** If the logic can be a function from plain values to plain values, put it under `engine/` or next to it, and test it with no Obsidian.
* **One place for each thing.** Keys are in `keymap.ts`, saved data is read in `normalizeData`, private Obsidian members are in `internals.ts`, every worker message is in `protocol.ts`.
* **Guard what Obsidian may change.** A private member is optional-chained; a newer public API is read from the module object at call time.
* **Say why.** Comments explain a decision or a trap, not what the next line does. A constant that is tuned says what it was tuned against.
* **Test data is invented.** Never paste a real note, name or company.

### 16.4 Pull request checklist

* The test came first, and fails without the change.
* `npm run check` passes.
* A ranking change was judged on a set of searches it was not tuned on (6.1).
* A change to how a field is scored, to the analyzer or to the segment layout bumps the index version.
* A user-visible change has a line in `CHANGELOG.md`.
* A new defect is a row in section 14.

### 16.5 Commit messages

`type(scope): Subject`, with the types `feat`, `fix`, `perf`, `refactor`, `test`, `docs`, `chore`, `ci`. The subject is a sentence that starts with a capital letter and says what the code does now. The body says why.

### 16.6 Releasing

Set the version in `manifest.json` and `package.json`, add the entry to `versions.json` (the minimum Obsidian version), write the changelog, and push a tag that is exactly the version. The release workflow checks the tag against the manifest, builds, attests the build and publishes `main.js`, `manifest.json` and `styles.css`.

### 16.7 Diagrams

The component pictures are drawn with rough.js and committed as PNG files. `npm run diagrams` regenerates them (it needs Google Chrome); the how-to is in `docs/diagrams/README.md`. Flows and sequences in this file are Mermaid, which GitHub draws itself.

## 17. Appendix

### 17.1 The engine's tunable numbers

Every tunable number of the engine, the worker and the feeder.

| Name | Value | File | Meaning |
|---|---|---|---|
| `EXACT` | 1 | `src/engine/jet-engine.ts` | weight of the word as typed |
| Arabic bare form | 0.95 x `EXACT` | same (literal) | a word without its article |
| `PREFIX` | 0.7 | same | prefix weight, times sqrt(typed length / term length) |
| `PREFIX_LIMIT` | 64 | same | prefix terms kept, most frequent first; also the CJK pair limit per side |
| `TYPO1` | 0.55 | same | whole term one edit away |
| `TYPO2` | 0.35 | same | whole term two edits away |
| `FUZZY_PREFIX` | 0.4 | same | longer term starting within one edit of the last word |
| `FUZZY_LIMIT` | 200 | same | fuzzy prefixes kept |
| typo walk `limit` | 500 | same, `src/engine/typos.ts` | matches the walk stops at |
| fuzzy prefix budget | 1 edit, last word, 4 letters or more | same | `prefixBudget` and `fuzzy` in `expand` |
| `TYPOS_BELOW` | 3 | same | notes below which typos are tried |
| `RARE_FLOOR` | 6 | same | minimum field score of a rare exact word |
| `RARE_OTHERS` | 0.25 | same | share of weight for a rare word's prefixes, forms and compounds |
| rare weight threshold | 0.9 | same (literal) | weights at or above count as "the word itself" |
| `STEM` | 0.8 | same | weight of a word form |
| `STEM_LIMIT` | 32 | same | forms per language |
| `rootGroup` scan cap | 5,000 terms | same | terms stemmed per prefix range |
| group cache size | 2,000 | same | entries before the per-segment cache is cleared |
| `COMPOUND` | 0.6 | same | weight of a compound |
| `COMPOUND_LIMIT` | 32 (64 with the ending side) | same | compounds kept |
| compound scan cap | 2,000 terms | same | terms examined in the prefix range |
| `COMPOUND_LANGS` | `de`, `nl`, `sv` | same | languages that turn compounds on |
| `LINKS` | none, s, es, n, en, e | same | linking letters inside a compound |
| title equals | x2 | same (literal) | name equals the typed words |
| title starts with | x1.5 | same | name starts with them |
| all words in name | x1.4 | same | every word hit the name |
| recency | 0.2, 45 days | same | `1 + 0.2 * exp(-days / 45)` |
| inbound links | 0.08 | same | `1 + 0.08 * log2(1 + inLinks)` |
| partial match | `(matched / n)^2` | same | when no note has every word |
| default `limit` | 50 | same, `src/worker/jet-client.ts` | hits returned |
| `FREEZE` | 256 | `src/engine/jet-engine.ts` | pending notes before they become a segment |
| `MAX_SEGMENTS` | 24 | same | segments before an immediate merge |
| `wantsMerge` | more than 1 segment, or pending over max(20, 5 percent of size) | same | when to merge on idle |
| `K1` | 1.2 | `src/engine/segment.ts` | BM25 term-frequency saturation |
| `B_BODY` | 0.75 | same | body length normalization |
| `B_META` | 0.5 | same | short-field length normalization |
| `MAGIC`, `VERSION` | `JET4`, 1 | same | segment header |
| `WEIGHTS` | name 10, aliases 9, h1 6, h2 5, h3 4, tags 4, folder 3, links 1.5 | `src/engine/fields.ts` | field weights; the body is BM25 at weight 1 |
| `MAX_BODY_CHARS` | 2,000,000 | same | body characters indexed |
| `MAX_HEADING_CHARS` | 2,000 | same | heading characters indexed |
| `typoBudget` | 0 under 4, 1 for 4 to 8, 2 for 9 or more | `src/engine/typos.ts` | edits allowed |
| `INDEX_VERSION` | 2 | `src/worker/router.ts` | saved index compatibility |
| `IDLE_MS` | 2,000 ms | same | quiet time before merge and save |
| `BUILD_SAVE_MS` | 20,000 ms | same | save interval during a first build |
| `SLEEP_AFTER_MS` | 600,000 ms (10 min) | `src/main.ts` | idle time before the worker stops |
| `FIRST_BUILD_DELAY_MS` | 3,000 ms | same | first build starts this long after layout ready |
| `BATCH` | 100 | `src/index/feeder.ts` | notes per batch, read and send |
| `COALESCE_MS` | 100 | same | change coalescing window |
| `TYPING_PAUSE_MS` | 300 | same | pause before the open note is sent |
| slice `budget` | 8 ms | `src/index/slice.ts` | main-thread slice before yielding |
| `STALE_MS` | 90 days | `src/worker/store.ts` | unused vault indexes are dropped |
| `PHRASE_CHECK_LIMIT`, `PHRASE_CONFIRM_LIMIT` | 500, 50 | `src/rank.ts` | notes checked for a quoted phrase, and confirmed at most |
| `SEQUENCE_BOOST`, `SEQUENCE_CHECK_LIMIT`, `SEQUENCE_SCAN` | 1.5, 20, 64,000 | `src/rank.ts` | the multiplier for words found in order, how many hits are checked, and how far into a note (characters) |

### 17.2 Keys and styles

#### The keymap

Defaults in `KEY_ACTIONS` (`Mod` is Command on macOS, Ctrl elsewhere). The settings list them in this order.

| Action id | What it does | Default (macOS) | Default (elsewhere) |
|---|---|---|---|
| `open` | Open the selected note | Enter | Enter |
| `openOther` | Open in a new tab (or the same, by the setting) | Cmd+Enter | Ctrl+Enter |
| `split` | Open to the right | Cmd+Alt+Enter | Ctrl+Alt+Enter |
| `window` | Open in a new window (desktop only) | Cmd+Alt+Shift+Enter | Ctrl+Alt+Shift+Enter |
| `background` | Open in a new tab behind the one you are in; Jet stays open | Cmd+Shift+Enter | Ctrl+Shift+Enter |
| `create` | Create a note named after the text | Shift+Enter | Shift+Enter |
| `insertLink` | Insert a link to the note | Alt+Enter | Alt+Enter |
| `copyLink` | Copy a link to the note | Cmd+C | Ctrl+C |
| `copyUrl` | Copy the note's `obsidian://` URL | Cmd+Shift+C | Ctrl+Shift+C |
| `copyPath` | Copy the note's full path on disk | Cmd+Ctrl+C | Ctrl+Alt+C |
| `preview` | Show or hide the preview | Cmd+. | Ctrl+. |
| `actions` | The note's actions | Cmd+K | Ctrl+K |
| `meaning` | Words, meaning, both | Cmd+J | Ctrl+J |
| `filters` | The filters bar | Cmd+F | Ctrl+F |
| `sort` | Next sort order | Cmd+Shift+S | Ctrl+Shift+S |
| `explain` | Explain why the results are what they are | Cmd+Shift+E | Ctrl+Shift+E |
| `help` | Help for the search syntax | a tap of Control | a tap of Ctrl |
| `nextHit` | Next hit in the preview | Cmd+G | Ctrl+G |
| `prevHit` | Previous hit in the preview | Cmd+Shift+G | Ctrl+Shift+G |
| `accept` | Take the suggestion (scope, value, fix), or the next scope | Tab | Tab |
| `back` | The other choice for a suggested scope, or the previous scope | Shift+Tab | Shift+Tab |
| `jumpFiles` | Jump to the files (the next file in one list) | Cmd+Shift+Down | Ctrl+Shift+Down |
| `filesLayout` | Files in their own block or in one list | Cmd+L | Ctrl+L |

The number keys (`openNth`, *Open the first nine results*) come after `background` (*Open in background*) in the settings and have no default: a modifier with 1 to 9, Ctrl, Cmd or Alt on macOS and Ctrl or Alt elsewhere.

`help` alone may be a tap of one modifier (Control, Alt or Shift), or any key with modifiers that the rules allow. While help has the keys, 1 to 4 and Left and Right switch its tabs and Up and Down move its rows.

Keys kept by Jet (`FIXED`, not remappable): Escape (clear, then close), Up and Down, Backspace (select a chip, then turn it back into its text or keep an Auto scope's name as a word), Page Up, Page Down, Ctrl+N, Ctrl+P, Alt+Up and Alt+Down (scroll the preview).

The double tap: `tapKey` Shift, Control, Alt, Meta or off (default Shift), `shiftInterval` 350 ms by default, 150 to 1000 allowed.

#### CSS variables

Defined by Jet, on the modal element, by `themeMark()` at each opening (CSS fallbacks in parentheses):

| Variable | Value | Used by |
|---|---|---|
| `--jet-mark-bg` | The computed `background-color` of a `mark` in `.markdown-rendered` (falls back to `--text-highlight-bg`) | `.jet-l3 mark.jet-mark`, `.jet-pin mark.jet-pmark` |
| `--jet-mark-fg` | The computed `color` of that `mark` (falls back to `--text-normal`) | The same two rules |

Read from Obsidian and the theme (`styles.css` has a few colour literals outside these: black and white `rgba` borders and shadows on the settings popover and one fixed dark text colour on the index badge; the rest comes from the variables below or from hsla tints built from `--interactive-accent-hsl`):

| Group | Variables |
|---|---|
| Text | `--text-normal`, `--text-muted`, `--text-faint`, `--text-accent`, `--text-error`, `--text-on-accent`, `--text-highlight-bg` |
| Surfaces | `--background-primary`, `--background-secondary`, `--background-modifier-border`, `--background-modifier-border-hover`, `--background-modifier-hover` |
| Accent | `--interactive-accent`, `--interactive-accent-hsl`, `--color-accent` |
| Status colours | `--color-red`, `--color-orange`, `--color-green` |
| Type | `--font-interface`, `--font-ui-small`, `--font-ui-smaller`, `--font-semibold` |
| Headings | `--h1-color`, `--h3-color` |
| Effects | `--shadow-s`, `--shadow-l`, `--cursor` |

Class prefixes: everything Jet draws starts with `jet-`. Modal state classes on `modalEl`: `jet-modal`, `is-narrow` (under 760 px), `is-preview-off`, `has-fbar` (the filters bar is open).

### 17.3 Saved data and storage

#### Saved data reference (`data.json`)

What `normalizeData` accepts, and the value used when it does not.

| Key | Accepted | Default |
|---|---|---|
| `settings.tapKey` | `Shift`, `Control`, `Alt`, `Meta`, `off`; else from `doubleShift` | `Shift` |
| `settings.shiftInterval` | number from 150 to 1000 | 350 |
| `settings.keys` | action ids Jet knows and `openNth`, each `{mods: Mod, Ctrl, Meta, Shift, Alt; key: non-empty string}` | `{}` |
| `settings.newTab`, `switchTab`, `preview`, `excerpts`, `persistFilters` | boolean | false, true, true, true, false |
| `settings.exclude`, `stemming` | array of strings | `[]`, `["en"]` |
| `settings.scopesWhenNew` | `add`, `nothing`, else `tell` | `tell` |
| `settings.scopeMode` | `auto`, `in-only`, else `suggest` | `suggest` |
| `settings.scopeAnother` | `switch`, else `add` | `add` |
| `settings.scopeJoin` | `all`, else `any` | `any` |
| `settings.meaning`, `meaningLong` | `=== true` | false |
| `settings.questionShows` | `both`, `meaning`, `words`; else from `meaningQuestions` | `both` |
| `settings.bothLayout` | `first`, `ranked`, else `groups` | `groups` |
| `settings.answers`, `fixKeys`, `syntaxTip`, `whatsNew` | `!== false` | true |
| `settings.readout` | `text`, `none`, else `icons` | `icons` |
| `settings.traceMinutes` | a number in `TRACE_MINUTES` (5, 10, 15, 30, 60) | 15 |
| `settings.traceNextStart` | `=== true` | false |
| `settings.files`, `filesMeaning`, `filesOcr`, `filesHintOff` | `=== true` | false |
| `settings.filesLayout` | `list`, else `block` | `block` |
| `settings.filesMaxMB` | 50, 200, 1024 or 2000; a saved 5120 or 0 becomes 2000 | 200 |
| `settings.filesFamilies` | family id to boolean | `{}` |
| `settings.filesTextExts` | array of strings, read as extensions | null |
| `settings.filesSpeed` | `balanced`, `fast`, else `gently` | `gently` |
| `settings.filesOcrLangs` | `en` first, then the other 2- or 3-letter codes once each | `["en"]` |
| `settings.filesOcrPackBase` | an `http(s)` URL ending in `/` | null |
| `settings.filesNever` | `{path: non-empty string, at: number}` | `[]` |
| `settings.ranks` | `{pinned, notes, folders}`: strings, repeats dropped, folders without a slash at either end | all empty |
| `settings.ranksApply` | `best`, else `every` | `every` |
| `settings.quick` | 4 slots: an action id Jet knows or `none`, else null | `[null, null, null, null]` |
| `opened` | path to `[score >= 0, finite time]` | `{}` |
| `searches` | array of strings, first 10 (put in brackets once, see Migrations, while `searchesWritten` is absent) | `[]` |
| `indexedAt` | number | null |
| `scopes` | see `normalizeScopes` | `[]` |
| `scopeUses` | id to number > 0 | `{}` |
| `last` | `{filters: string}`; an old value's scopes (`scope`, `also` only with a `scope`, `join`) and old list of filters are written as text (each filter passing `validFilter`, written with `filterText`) | null |
| `imported` | array of strings | `[]` |
| `meaningModel` | `{id: string, bytes: number}` | null |
| `whatsNewSeen` | a version, `x.y.z` | null |

Nested shapes: `Scope {id, name, aliases, kind, rules, combine, mode, source, origins?, generated?, offered?}`; `Rule` is `folder {path}`, `property {key, target}`, `property {key, value}` or `tag {tag}`; `Origin {signal, at, key, v}`; `Filter` kinds are `prop`, `tag`, `path`, `edited`, `created`, `date`, `links`, `haslink`, `title`.

#### Stored outside `data.json`

| Where | What |
|---|---|
| IndexedDB `jet-search/<vaultId>`, store `index` | keys `base`, `sidecar`, `meta` (index) and `vectors` (note vectors) |
| IndexedDB `jet-search`, store `vaults` | when each vault's index was last used; indexes unused for 90 days are deleted |
| IndexedDB `jet-docs/<vaultId>` | stores `files` (the job table), `segments`, `manifest`, `text` (page text, deflated, by `fileId:chunk`) and `vectors` (block vectors); the files index, with Files on |
| IndexedDB `jet-search-ocr-<vaultId>`, store `ocr` | OCR results by the SHA-256 of a picture's bytes and the route that read it |
| Plugin folder | `meaning-potion-base-8M.bin` (the packed model); `ocr-packs/<pack>/` with each pack's files and its `manifest.json` |

#### Timing constants

`FIRST_BUILD_DELAY_MS` 3000; `SLEEP_AFTER_MS` 10 minutes; `TYPING_PAUSE_MS` 300; `COALESCE_MS` 100; `BATCH` 100; `IDLE_MS` 2000; `BUILD_SAVE_MS` 20000; `ANSWER_PAUSE_MS` 250; `ANSWER_POOL` 50; watcher `QUIET_MS` 5000 and `GAP_MS` 60000; save debounce 1000.

#### Private Obsidian members touched (`src/internals.ts`)

`app.plugins.plugins`, `app.plugins.enabledPlugins`; `app.appId`; `app.setting.openPage`, `closePage`, `open`, `openTabById`, `modalEl`, `activeTab`; `app.hotkeyManager.printHotkeyForCommand`; `app.commands.commands`. Outside `internals.ts`, `files/files.ts` reads the desktop vault adapter's `fsPromises.stat` and `getFullPath` (macOS desktop only, each optional) for the online-only check. Public but newer than the minimum version: `SettingPage` (Obsidian 1.13), read from the module object at call time. The manifest's minimum is 1.8.0.

### 17.4 Support, trace and Explain numbers

| Name | Value | File | Meaning |
|---|---|---|---|
| `KEEP` (trace) | 500 | `src/diag/trace.ts` | events held; the oldest are overwritten |
| `TRACE_MINUTES` | 5, 10, 15, 30, 60 | same | lengths a trace may be asked to run |
| `DEFAULT_TRACE_MINUTES` | 15 | same | the length when none is chosen or a saved one is not in the list |
| `SEARCH_CHARS` | 8 | `src/diag/recorder.ts` | the shift that puts a query's length in the high byte of a search event's flags (255 at most) |
| `KEEP` (recorder) | 100 | same | searches held; rows of 7 floats and 3 integers |
| `MAX_PROBLEMS` (diag) | 20 | `src/diag/diag.ts` | problems held, oldest dropped |
| `SHOWN_PROBLEMS` (trace report) | 10 | `src/diag/trace-report.ts` | the newest problems the Trace section lists |
| `QUERY_GAP_MS` | 2,000 ms | same | searches less apart than this count as one query |
| `MAX_SLOW` | 3 | same | slowest searches the Trace section names |
| `MAX_TIMELINE` | 300 | same | the newest events the Timeline lists |
| `URL_BUDGET` | 6,000 characters | `src/diag/issue.ts` | the longest GitHub link Jet makes (GitHub answers a redirect up to 6,500 and an error from 7,000) |
| status line redraw | 15,000 ms | `src/diag/trace-ui.ts` | `TraceIndicator`'s interval |
| trace box redraw | 30,000 ms | same | `TraceBox`'s interval while recording and the window is open |
| `LIMIT` | 50 | `src/explain/explainer.ts` | what the window lists, and so how far the explanation reads "the cut" (also `k` for meaning) |
| `REST_MS` | 120 ms | `src/modal/explain-pane.ts` | rest after the last change before the worker is asked |
| `SUGGESTIONS` | 6 | same | notes drawn under "A note I expected" |
| candidates asked | 6 | `JetHost.findNotes` in `src/host.ts` (`SUGGESTIONS`, the constant above) | notes whose name has the words typed |

### 17.5 Where to find more

| For | Read |
|---|---|
| Using Jet | [guide.md](guide.md) |
| Every setting, key and syntax | [reference.md](reference.md) |
| How the numbers were measured | [benchmarks.md](benchmarks.md) |
| The messages between the main thread and the worker | 6.3 |
| The report, the trace and Explain | 6.15, 7.7 and 7.8 |
| Files: the parts, the doc worker's messages, the flows | 6.16, 7.9 to 7.13 |
| Third-party code in Files (the pdf.js decoders) and in the OCR packs | [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md) |
| Changes, version by version | [CHANGELOG.md](../CHANGELOG.md) |

### 17.6 Files numbers

Every tunable number of Files, with its file (paths under `src/files/`).

| Name | Value | File | Meaning |
|---|---|---|---|
| `SETTLE_MS` | 1,500 ms | `discovery/feeder.ts` | a path is sent once its stat has held still this long |
| catch-up slice, `BATCH` | 8 ms, 2,000 paths | `discovery/feeder.ts` | main-thread slice of the vault listing; paths per `docs:diff` |
| `SYNC_CHECKS_MS` | 1 min, 10 min, 1 h, then hourly | `files.ts` | when files waiting for sync are looked at again |
| `DEFAULT_MAX_FILE_BYTES` | 200 MB | `pool/budget.ts` | "Skip files larger than", by default; the choices are 50 MB, 200 MB, 1 GB, 2 GB (`FILES_MAX_MB` in `src/data.ts`) |
| `HARD_MAX_FILE_MB`, `HARD_MAX_FILE_BYTES` | 2,000 MB | `pool/budget.ts` | the most one `ArrayBuffer` holds: the top choice of "Skip files larger than", and the most *Index anyway* reads |
| `FILE_LIMITS` | 6,000 units, 5 MB of text, 512 MB inflated, 20 s | `pool/budget.ts` | each read's budget |
| `RETRY_TIME_MS` | 90 s | `pool/budget.ts` | a Retry's time budget |
| `FALLBACK_MAX_BYTES` | 50 MB | `pool/budget.ts` | the main thread reads a file the pool could not fetch only below this |
| pool size | 1, 2 or 3 (*Gently*, *Balanced*, *Fast*); else a quarter of the cores, 1 to 3 | `src/main.ts` `filesConfig`, `pool/pool.ts` `poolSize` | extraction workers |
| `graceMs`, `stallMs`, `tickMs` | 2 s, 15 s, 250 ms | `pool/pool.ts` | past the time budget; no beat; the watchdog's tick |
| `recycleAfter`, `recycleBytes` | 200 files, 30 MB | `pool/pool.ts` | a worker is replaced after this many files, or after a file this big |
| `MAX_START_FAILURES` | 3 | `pool/pool.ts` | workers that fail before a hello before the pool gives up |
| `BEAT_MS` | 250 ms | `pool/extract-worker.ts` | how often a read beats |
| `SOURCE_MIN_BYTES`, `BLOCK_BYTES` | 8 MB, 256 KB (32 blocks cached) | `pool/extract.ts`, `pool/source.ts` | from this size a reader with `readSource` gets a ranged byte source (none has one yet) |
| `HOLD_MS` | 150 ms | `worker/router.ts` | after a query, one file at a time for this long |
| `budgetMs` | 2 ms | `worker/router.ts` | the longest stretch of router work between turns |
| `UPSERT_STEP` | 250 | `worker/router.ts` | rows recorded per step of a catch-up |
| `BATCH_FILES`, `BATCH_TERMS` | 64 files, 250,000 terms | `worker/router.ts` | a batch becomes a segment at either |
| `MAX_ATTEMPTS` | 2 | `worker/router.ts` | deaths while reading one file before it is left out as crashed |
| `PHRASE_FILES`, `PHRASE_TEXT` | 60, 8,000,000 characters | `worker/router.ts` | files and stored text checked for words as written |
| `CHUNK_CACHE` | 16 | `worker/router.ts` | decoded text chunks kept for excerpts |
| `DOC_INDEX_VERSION` | 6 | `worker/router.ts` | the files index's compatibility; another one is cleared and read again |
| `PROGRESS_MS` | 400 ms | `worker/doc-worker.ts` | the most often the doc worker posts its progress |
| `CHUNK_CHARS` | 64 K characters | `worker/textstore.ts` | page text per stored chunk |
| `MAGIC`, `VERSION` | `DOC1`, 2 | `engine/segment.ts` | files segment header |
| `LANGUAGE_WORDS` | 20,000 | `engine/segment.ts` | words of a file's pages read to tell its languages |
| `MAX_FILE_TERMS` | 3,000,000 | `engine/input.ts` | terms indexed per file |
| `B_UNIT`, `B_FILE`, `B_META` | 0.75, 0.75, 0.5 | `engine/engine.ts` | length normalization of a page, a file, the file's own unit |
| `META_WEIGHT`, `PROPS_WEIGHT` | 5, 0.5 | `engine/engine.ts` | a word in the name, folders or title; in the author, subject or keywords |
| `MU` | 1 | `engine/engine.ts` | the best page's share of the score |
| `TYPOS_BELOW`, `TYPO_MIN_DF` | 3, 2 units | `engine/engine.ts` | typos only for a word held by fewer units; towards terms held by at least this many |
| `SHORT_PREFIX_LIMIT` | 8 | `engine/engine.ts` | prefix terms of a one- or two-letter last word |
| `PAGES` | 3 | `engine/engine.ts` | matching pages listed per file |
| `SPREAD` | 0.3 | `engine/engine.ts` | a file whose words are on no one page |
| `MAX_SMALL` | 3 | `engine/engine.ts` | small segments beside the biggest before a merge |
| `JOIN_MS` | 6 ms | `ui/session.ts` | the most the notes' first paint waits for a warm doc worker |
| `FILE_ROWS`, `LINE_ROWS` | 20, 12 | `ui/session.ts` | file rows listed (40 asked, 200 with a filter or scope); rows that get a line |
| `FILTERED_LIST` | 50 | `src/filters/filter.ts` | notes, and files, listed for filters with no word |
| `REFRESH_MS`, `NOTES_SETTLED_MS` | 1,500 ms, 1,000 ms | `ui/session.ts` | the open search follows a build at most this often; the notes drawn are reused once this still |
| `FILE_DIMS`, `BLOCK_PIECES`, `MAX_BLOCKS` | 128, 256, 255 | `meaning/blocks.ts` | numbers per block vector; word pieces per block; blocks per page |
| `QUERY_PIECES`, `SLICE_CHARS` | 64, 4,000 | `meaning/blocks.ts` | pieces of a question read; text tokenized at once |
| idle quiet | 2,000 ms | `ocr/run.ts`, `ocr/queue.ts` | OCR waits this long after a key or a files search |
| `PICTURE_TIME_MS` | 60 s | `ocr/queue.ts` | one picture's time before its worker is killed |
| `RELEASE_MS` | 30 s | `ocr/client.ts` | the OCR worker stops after this long with nothing to read, and its models with it |
| `OCR_KEEP_CONF`, `FALLBACK_BELOW` | 0.65, 0.6 | `ocr/cache.ts`, `ocr/route.ts` | under this confidence a page is no text; under this the other engine is tried |
| `PAGE_LINES` | 12 | `ocr/route.ts` | a picture with this many lines is a page |
| `MAX_IMAGE_BYTES`, `MAX_PIXELS` | 64 MB, 25,000,000 | `ocr/core.ts` | the largest picture OCR reads |
| `TIFF_MAX_PAGES` | 1,000 | `ocr/tiff-pages.ts` | pages read from one TIFF |
| `OCR_VERSION` | 4 | `ocr/cache.ts` | a new one reads pictures again |
| `PICTURE_MAX_BYTES`, `PICTURE_REST_MS` | 64 MB, 150 ms | `src/preview/file-picture.ts`, `src/preview/preview.ts` | the largest PDF or image the preview draws; the rest before it draws one |
