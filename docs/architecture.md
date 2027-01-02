# Architecture

How Jet Search is put together, in one sitting. It covers the parts, how a keystroke becomes a list, how a note or a file gets into an index, and the rules that keep the plugin fast and honest. It takes 20 to 30 minutes to read.

**Two documents.** This one is the map. Each section ends with a line that points into the [architecture reference](architecture-reference.md), the long version: every component in detail, every message, every tunable number, the failure paths, the defect register and the recipes for changing things. Read this first; open the reference when you need the detail behind a box in a picture.

**Audience.** Anyone who will work on the plugin, review a change, or decide whether to trust it. It assumes you can read TypeScript and have seen an Obsidian plugin. It does not assume you know what an inverted index, BM25 or a Web Worker is; they are explained as they come up.

**Contents**

1. [What Jet does](#1-what-jet-does)
2. [The six rules](#2-the-six-rules)
3. [The system on one page](#3-the-system-on-one-page)
4. [One keystroke](#4-one-keystroke)
5. [The engines](#5-the-engines)
6. [The indexes on disk and in memory](#6-the-indexes-on-disk-and-in-memory)
7. [Getting notes and files in](#7-getting-notes-and-files-in)
8. [Putting the answers together](#8-putting-the-answers-together)
9. [The window](#9-the-window)
10. [Search by meaning and scopes](#10-search-by-meaning-and-scopes)
11. [Files in depth](#11-files-in-depth)
12. [Support: the report, Explain and the trace](#12-support-the-report-explain-and-the-trace)
13. [Build, tests and speed](#13-build-tests-and-speed)
14. [Rules that must not break](#14-rules-that-must-not-break)
15. [Where it is weak](#15-where-it-is-weak)
16. [Where to go next](#16-where-to-go-next)

---

## 1. What Jet does

Jet Search finds what you are looking for in a vault: its notes, and, when Files is on, its other files. It does five things:

1. **Finds a note by its name, alias or path in the same frame as the key press.** This is the names tier ("Tier 0"). It runs on the main thread over a small, pre-folded index.
2. **Finds a note by any word in it, a few milliseconds later.** This is the notes index. It lives in a Web Worker, forgives typos, matches other forms of a word, and ranks by where a word sits (a name beats a heading beats the body).
3. **Finds a file by any word in it, page by page, beside the notes.** This is the files index, behind the Files setting (off by default). PDFs, Office and OpenDocument files, ebooks, web pages, RTF, mail, subtitles, notebooks, canvases, text and code are read in a second worker, and a hit names its best page. Scanned pages and pictures can be read by OCR, on the device, after a download you confirm.
4. **Narrows a search** to a scope (a named set of notes defined by rules) or by filters (a tag, a property, a date, a kind of file).
5. **Optionally understands a question.** A small on-device model finds notes, and files, that say the same thing in other words, and an answer step shows the line that answers.

It does not edit notes or files, sync anything, or call a server (apart from two opt-in downloads: the meaning model and the OCR packs). When something looks wrong it can explain a search and make a report that you send yourself (section 12). It runs on desktop and mobile.

Six words you will see everywhere:

| Term | Meaning |
|---|---|
| **Main thread** | The one thread that runs Obsidian's interface. If it is busy for more than a few milliseconds, typing stutters. |
| **Web Worker** | A second thread with no access to the page or to Obsidian. It talks to the main thread only by messages. Jet's notes index lives in one, the **notes worker**. |
| **Doc worker** | The worker that holds the files index. It exists only while Files is on, and starts its own **extraction workers** to read files. |
| **Hit** | One result from an engine: a path, a score, and how many of the query's words it has. A file hit also names its best pages. |
| **Field** | A part of a note that is scored on its own: name, aliases, three levels of headings, tags, folder, links, and the body. |
| **Unit** | What the files index counts words in: one page, slide, sheet block or chapter part of a file, plus unit 0 for its name, folders and properties. "Page" in this document means a unit. |

The reference has a full [terminology table](architecture-reference.md#2-terminology).

## 2. The six rules

These hold everywhere in the code, for notes and files alike. A change that breaks one needs a very good reason. Section 14 says where each is enforced.

| # | Rule | Why |
|---|---|---|
| 1 | **Nothing runs at Obsidian start.** | Every user pays for plugin load time on every launch. The first notes build begins a few seconds after the workspace is ready, in small batches, newest notes first. With Files on, the doc worker waits for the search window or the Files settings to open, or for Files to be turned on. |
| 2 | **The main thread only draws.** | A search over thousands of notes on the page would stutter typing. The indexes live in workers; the page sends a query and paints the answer. A file is never even read on the main thread: an extraction worker fetches its bytes. |
| 3 | **Results are never stale.** | A slow answer for text you have already changed would replace the right list. Every query carries a sequence number, in each worker, and an answer that is not the latest is ignored. |
| 4 | **The indexes stay outside the vault.** | They are kept in IndexedDB (one database per vault for the notes, one for the files, one for OCR results), so they are never synced, never show in a file list, and never end up in a backup of your notes. |
| 5 | **No network.** | Notes and files stay on the device. The exceptions: the optional meaning model and the optional OCR packs, downloaded only after you confirm, each file checked against a SHA-256 pinned in the code; and What's new's recordings and screenshots, downloaded from Jet's own GitHub repository (or, when GitHub fails, jsDelivr's copy of it) only while its window is open, each checked against a SHA-256 in the code too. Reporting a problem opens a page in your browser when you click a link; Jet makes no request and posts nothing. |
| 6 | **Pure where possible.** | Analysis, ranking, filters, scopes, the double-tap detector, the file readers, the files engine and the Files layout take plain values and return plain values. They run in tests with no Obsidian. |

Rule 6 shapes the folders. Anything that can be pure lives under `engine/`, `scopes/generate.ts`, `filters/`, `query/`, `keys/`, `excerpt/`, `files/readers/`, `files/engine/` or `files/ui/layout.ts` and imports nothing from Obsidian. Anything that touches Obsidian is in a small file next to it (`gather.ts`, `host.ts`, `snapshot-obsidian.ts`, `files/files.ts`). That is why most of the test suite runs without Obsidian.

Deeper: [the six rules](architecture-reference.md#31-the-six-rules), [invariants and their tests](architecture-reference.md#8-invariants-and-where-they-are-enforced).

## 3. The system on one page

Obsidian owns the vault and the page; the main thread decides and draws; the workers hold the indexes. That boundary is the thing to hold onto. Nothing crosses from a worker to the page except a reply to a request and a little news (an error it caught, how far a build has got), and nothing in a worker can see Obsidian.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/arch-system-dark.png">
  <img alt="The plugin's parts. Obsidian gives the workspace and the vault. The main thread holds the modal and host, search, the names tier, scopes and filters, the feeder, meaning, the files search, the files feeder and the OCR run. The notes worker holds the router, the engine and the vectors. The doc worker holds the doc router, the files engine and the extraction pool. The OCR worker holds the OCR engines. IndexedDB holds the notes index, the files index and the OCR results; the plugin folder holds the settings, the model and the OCR packs." src="assets/arch-system-light.png">
</picture>

Reading the picture from the top:

* The **modal** (the window) asks for a list. **Search** asks the **names tier** synchronously and the **notes worker** asynchronously, and merges the two answers in one function. The names always paint first.
* The **feeder** is the only part that reads notes. It turns Obsidian's events and metadata cache into batches of plain data and sends them to the notes worker. The worker tokenizes; the main thread never does.
* The **router** is the notes worker's logic without the Worker itself, so tests drive it directly. It owns the engine, the saved index and the note vectors.
* **Meaning** and **scopes** live on the main thread but act through the worker: the model goes in once, vectors are scanned in the worker, and a scope reaches the worker as a list of allowed paths.
* With Files on, the window's search goes through the **files search** first. It sends the query to the **doc worker**, then runs the notes search, and draws both in one list. The **files feeder** watches the same vault events as the feeder but reads nothing: it sends paths and their size and date.
* The **doc router** is the doc worker's logic, built the same way as the router. It keeps a table of every file and its state, hands files to the **extraction pool** (one to three nested workers that run the readers and can be stopped), and commits what they return to the **files engine**.
* The **OCR run** on the main thread passes scanned pages and pictures to the **OCR worker** while the computer is idle, and their text back to the doc router as pages of the file.
* **Storage** is outside the vault. IndexedDB holds the notes index and vectors, the files index and its page text, the OCR results, and What's new's downloaded media (removed at the next update), each in its own database per vault. Settings, the optional model file and the optional OCR packs are in the plugin's own folder.

The source tree follows the picture:

| Folder | What lives there |
|---|---|
| `src/engine/` | The notes index and the ranking. Pure. Analyzer, fields, typo walk, nine stemmers, the segment byte layout. The files engine uses the analyzer, the word expansion and the typo walk from here. |
| `src/worker/` | The notes worker's boundary: the Worker's queue, the `Router`, the message types, the client, the IndexedDB store. |
| `src/index/` | Getting notes in: `gather`, the `Feeder`, work in 8 ms slices. |
| `src/tier0/` | The names tier: `NameIndex`, folding, and a stopgap index of headings and tags used while the first build runs. |
| `src/search.ts` | `Search`: asks both tiers, merges with `composeHits`. |
| `src/modal/`, `src/host.ts` | The window, its search box (a one-line CodeMirror editor, made at the first opening and kept for the next ones) and the one type it talks through. |
| `src/help/` | What help for the search syntax and the tip at the caret say, as data. Pure. |
| `src/excerpt/`, `src/preview/` | The line under a hit, and the preview pane (a note, or a file's page). |
| `src/filters/`, `src/query/`, `src/scopes/` | Typed pieces and chips; the reader, which reads the box's whole text into a tree of filters, dates, scopes, `and`, `or` and brackets on every edit, the search it runs (an and of either-or chips whose choices mix words, filters and scopes) and the edits the window makes in the text; named sets of notes and the generator that proposes them. |
| `src/meaning/`, `src/answers/` | The on-device model, note vectors, and the best line for a question. |
| `src/files/files.ts`, `src/files/open.ts` | `JetFiles`, the plugin's handle on Files; opening a file at its page. |
| `src/files/discovery/` | The files feeder, and the check for a file stored online only. |
| `src/files/worker/` | The doc worker, its router, its client, the message types, the IndexedDB store and the page text store. |
| `src/files/pool/` | The extraction pool, its worker, the read budgets and the reasons a file is skipped. |
| `src/files/readers/` | One reader per format, from bytes to units: `pdf/`, `office/` (and `office/legacy/`), `text/`, `image/`, with shared zip, XML and encoding code in `common/` and `enc/`. |
| `src/files/engine/` | The files engine and its segment layout. Pure. |
| `src/files/ocr/` | OCR: the packs and their install, which engine reads what, the queue, the run, the OCR worker, the cache. |
| `src/files/meaning/` | Files by meaning: block vectors per page and their fusion with words. |
| `src/files/ui/` | The Files parts of the window, the confirms, Skipped files, and Explain for a file. |
| `src/diag/`, `src/explain/` | The report window, the counters, the flight recorder and the trace; the explanation of a search and its view models. |
| `src/main.ts`, `src/data.ts`, `src/settings*` | The plugin, saved data, the settings tab. |

Deeper: [system overview](architecture-reference.md#3-system-overview), [repository layout](architecture-reference.md#4-repository-layout), [the contracts between the parts](architecture-reference.md#5-the-contracts-between-the-parts).

## 4. One keystroke

This is the path that matters most. With Files off, two answers are produced for every key and the list is painted twice, then a third time when excerpts are ready. With Files on, a third answer joins them, and the window is built so that it can never hold the notes back.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/arch-keystroke-dark.png">
  <img alt="One keystroke. The key reaches refresh, then the files search, which sends the query to the doc worker first and then calls Search.list. The names index answers in the same frame and composeHits paints the first list. The query goes to the router and engine in the notes worker and the hits come back to composeHits. The doc router's file hits come back to the paint. Lines for the rows come last." src="assets/arch-keystroke-light.png">
</picture>

1. **The key.** The search box is a one-line CodeMirror editor. Once it has drawn an edit you made (a key, a paste, ⌫, undo, an input method), it calls `JetModal.refresh()` directly; text the window writes itself is not heard as an edit, as an input's value set by a script fires no event. There is no debounce: the workers' "latest wins" rule does that job. The box reads its own text as it changes (the reader, in an editor field): finished filters are drawn as chips in place and searched, a piece still being typed is not, and the line under the box says how the whole search reads. `refresh` turns that reading into the search (its words, filters and the scopes it runs in, all read from the text) and calls the host; while only a piece being typed changes, it asks nothing again.
2. **Files first.** With Files on, and filters that allow files (a `#tag` or a property filter is about notes, so it leaves files out), the files search sends the query to the doc worker before the notes search starts, so a warm worker is already at work. The doc worker answers the newest query ahead of anything that arrived with it, and an older query behind a newer one as stale. A query also holds the extraction pool to one file at a time for 150 ms, so reading goes on while you type, more slowly.
3. **Names, in the same call.** `Search.list` strips the operators and calls `NameIndex.match` (at most 40 hits). It is a scan over pre-folded names, aliases and paths. Typical cost: 0.26 ms at 10,000 notes.
4. **First paint, synchronous.** `composeHits` builds the Titles block from the name hits and the modal paints it inside the same event handler. With Files on, `composeResults` puts the Files line at the top ("searching…"), and the first paint waits at most 6 ms for a warm doc worker's answer, so files found that fast join it. It never waits for a worker that is still starting. In the in-Obsidian comparison (Files off), the first change of the list lands a median 4.0 ms after the last key at 10,000 notes.
5. **The notes worker.** The same call sends the query with a new sequence number. If another query is already queued behind it, the worker answers the older one as stale without running it. The engine alone takes a typical 0.18 ms at 10,000 notes.
6. **Second paint.** The reply comes back. If it is not the latest sequence number, the client returns `null` and nothing is painted. Otherwise `composeHits` runs again and the text hits appear below the titles. Rows already on screen do not move.
7. **File hits.** The doc worker's reply holds up to 40 files (200 when a scope or filter will narrow them on the main thread), each with its best pages. The main thread drops what the filters and scope leave out, keeps 20, and paints them in a Files block under the notes, or ranked into one list with them (section 8). After a search's first paint, a file row is never put above the selected row: a late answer only adds rows below it.
8. **Lines.** Search reads the first 24 note rows' text with Obsidian's `cachedRead` and cuts one line each around the match. The files search asks the doc worker for one line from the best page of the first 12 file rows, from the text the index keeps, so no file is read again. The same rows are painted with a second line.
9. **The preview.** After the selection rests for 80 ms, the preview pane renders the note around the hit, off the page, in one layout. For a file it shows the page's text from the index (for a PDF, the lines of the page that hold the words, up to 10), and, for a PDF, draws the page itself with Obsidian's own PDF viewer once the selection has rested a little longer.

With Files off the whole thing settles in a median 17 ms at 10,000 notes, with no main-thread task over 50 ms while typing (up to 15,000 notes). The files engine alone answers in 0.21 to 3.8 ms at the 95th percentile on 10 million words. With Files on and 1,174 real files indexed, a file search settled in a median 14 ms (19 ms at the 95th percentile), and the longest main-thread task while the files were read was 85 and 94 ms in two runs. The figures are from [benchmarks](benchmarks.md) (one Apple machine).

Deeper: [a keystroke, step by step](architecture-reference.md#72-a-keystroke), [a text query in the worker](architecture-reference.md#73-a-text-query-in-the-worker), [a files query](architecture-reference.md#711-a-files-query), [merging the answers](architecture-reference.md#66-merging-the-answers).

## 5. The engines

There are two engines, one per index, and they share their words. `JetEngine` (`src/engine/jet-engine.ts`) turns notes into terms and a query into a ranked list of notes. `DocEngine` (`src/files/engine/engine.ts`) does the same for files, counting words per page. Both are pure: plain values in, plain values out. Each worker owns one instance.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/arch-engine-dark.png">
  <img alt="The engine in two halves. Building: a raw note becomes fields, the analyzer makes terms, a segment is built and kept with the delta and the tombstones. Querying: stemmers and the typo walk feed expand, then score, then rank, reading postings from the segments." src="assets/arch-engine-light.png">
</picture>

### 5.1 From a note to terms

The notes worker receives a `RawNote` (the text plus what Obsidian's cache already knew: aliases, headings, tags, links) and builds one list of terms per field. A **term** is one normalized word: lower case, accents removed. An **inverted index** maps each term to the notes that hold it, with a count, so a search looks words up instead of reading notes.

Each field has a weight, and a match in a high-weight field counts for more:

| Field | Weight |
|---|---:|
| name | 10 |
| aliases | 9 |
| H1, H2, H3 and below | 6, 5, 4 |
| tags | 4 |
| folder | 3 |
| links | 1.5 |
| body | 1 (BM25) |

One `tokenize` function serves notes, files and queries alike, so a typed word always matches the stored word. It folds accents and Arabic letter variants, keeps `Node.js` and `e-mail` whole as well as in parts, splits `NebulaSDK` into `nebula` and `sdk` (notes and files only), cuts Chinese, Japanese and Korean into overlapping two-character pairs, and uses `Intl.Segmenter` for Thai, Lao, Khmer and Burmese.

Nothing is stemmed when an index is built. Word forms are found at query time, in the languages you choose (English, French, German, Spanish, Italian, Portuguese, Swedish, Dutch, Arabic), so changing the languages needs no rebuild. Each note and each file also records which of those languages its text is in, and a word form counts in full only there.

### 5.2 From a query to a list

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

In words:

1. **Expand.** Each typed word may mean several index terms. The word itself weighs 1, another form of it 0.8, a compound 0.6, a word that starts with it up to 0.7 (only for the word still being typed), and a spelling within a typo 0.55 (one edit) or 0.35 (two). The best term wins per word; expansions are never added together, so forty words that start with `exp` cannot swamp the rest.
2. **Typos, gated.** A word is allowed a typo only when none or few notes have it as typed: its own matches must be in fewer than 3 live notes (`TYPOS_BELOW`). A vault that has the word does not need it corrected; without the gate, `world` brought `would` and `words`. The budget is 0 letters off under 4 letters, 1 for 4 to 8, 2 above. The walk is an edit-distance computed down the sorted term list that skips whole prefixes once they are too far off, so it needs no extra index. The first letter must match, unless the word finds nothing at all: then the walk runs again over the other first letters (`bitchen` finds kitchen), and the list says what it searched for.
3. **Score.** BM25 (a word counts for more when few notes have it, and repeating it in one note helps less and less) for the body; for the short fields, a score computed once at build time and stored. A note named exactly `Cobalt` scores about 12 for `cobalt` from its name alone; a body mention adds at most about 2.2 however often it repeats. A note named for the words beats a note that mentions them often.
4. **Rare words.** A word spelled exactly in only one or two notes is almost certainly what you mean. It is given a floor score (about what a heading gives), and its forms and prefixes count a quarter. That is why `trips`, held once in a gear guide, is not buried under every note named `Trip`.
5. **Every word, then any word.** If some note has all the words, only those are ranked. Otherwise all notes with any word are ranked, with the score multiplied by (matched / n) squared. The final order is words matched first, then score.
6. **Boosts.** Name equals the typed words x2, starts with them x1.5, has all of them x1.4 (only one applies). Recency up to x1.2. Inbound links about x1.16 for three links.

Quoted phrases are not the engines' business. They score the words, and the caller keeps the notes whose text holds the phrase (section 8); for files, the doc router checks the page text it keeps.

### 5.3 The files engine: the same words, counted by page

The files engine indexes **units, not files**. A posting points at a page, and a file's pages sit next to each other in a segment, so one pass over a term's postings gives both the best page and the file's total. That is what lets a hit say "page 37 of 214" without a second lookup.

* **The same words.** It tokenizes with the same analyzer and expands a typed word with the notes engine's own expansion (exact, prefix, word forms in your languages, compounds) and typo walk. A word typed in a note's spelling finds it in a PDF.
* **Two levels of score.** A file's score is BM25 over the counts summed from all its pages, plus the BM25 of its best page, each divided by the most it could reach for the query. A short file with the words and a long book with them on one page both rank.
* **The name counts more.** Unit 0 holds the file's name, folders and title, and counts five times a page. A file's author, subject and keywords sit in a unit of their own and count half, because a name in an author field says who made the file, not what it is about.
* **Typos are counted in pages.** A typo is tried only for a word held by fewer than 3 units, and a term only one unit holds is taken only when it is all there is, because OCR makes one-off words.
* **Every word, on one page.** A file with every word on one page ranks above a file whose words are spread over many pages (a long book has most words somewhere). A question goes by any of its words.

Deeper: [the engine in full](architecture-reference.md#61-the-engine-how-a-note-becomes-terms-and-how-a-query-is-scored) (the analyzer, expansions, the exact formula, why each rule exists), [the files engine](architecture-reference.md#the-files-engine), [every tunable number](architecture-reference.md#171-the-engines-tunable-numbers).

## 6. The indexes on disk and in memory

Both indexes are built the same way: a few frozen **segments**, and changes kept beside them until a merge.

* A **segment** is one immutable `ArrayBuffer` in a layout designed for load time: the buffer goes into IndexedDB and back as is, and queries read typed-array views onto it. Nothing is parsed on load. Loading 10,000 notes takes about 2.2 ms; 50,000 about 11 ms.
* The notes index keeps a small **delta** for notes changed since the last freeze, rebuilt on each change. At 256 pending notes they are frozen into a segment of their own.
* A **tombstone** marks a note or file in a frozen segment as replaced or deleted. It stays until a merge writes the segment again without it.
* A **merge** writes the live entries of several segments into one.

**The notes index.** A first build adds one segment per batch of 100 notes, newest first, so a note is searchable the moment its batch lands, and an interrupted build still holds the notes you use most. Every 20 seconds it merges and saves, so an interrupted build resumes by modified time. A merge happens after 2 seconds of quiet, when there are more than 24 segments, and at the end of a first build. The index is written to IndexedDB (`jet-search/<vault>`) in a single transaction: the base segment (only if it changed), a small JSON **sidecar** with the tombstones and pending notes, and a record with the version and time. A crash leaves the old index or the new one, never a mix. A quiet edit rewrites kilobytes, not the whole index.

**The files index.** Files have no delta: a batch of read files (64 files or 250,000 terms) becomes a new segment, and a file read again is a tombstone in its old segment. Segments hold file ids, never paths, so a rename touches only the files table. Merges keep one big segment and fold the small ones into one once there are more than three beside it, or rewrite a segment once a quarter of its files are dead. A merge copies postings byte for byte, so it gives the same bytes as a build of the same files. Each commit writes the new segment, the manifest (the live segments in order and their dead files), the files' rows and their page text in **one IndexedDB transaction**, in a database of its own (`jet-docs/<vault>`). A notes rebuild never touches it. A segment's postings, half of the index, live in a file of their own in the origin's private file system, written and flushed before the commit that names it, and a query reads only the lists it needs; the rest stays in memory.

**Versions.** Two numbers guard each saved index: the byte-layout version in the segment header, and `INDEX_VERSION` (notes) or `DOC_INDEX_VERSION` (files) for the analyzer, fields and weights. A mismatch is never fatal, and for notes neither is a bad header or a throw while loading: the notes router resets to an empty engine and the feeder builds again; the doc router that writes the index clears its database and the files are read again. There is no migration; an old index is rebuilt from the vault. This is why any change to how a word is indexed or scored must bump the version.

Deeper: [the index file layout](architecture-reference.md#62-the-index-file), [base, delta, tombstones](architecture-reference.md#base-delta-tombstones), [the merge policy](architecture-reference.md#merge-policy), [the files index on disk](architecture-reference.md#the-files-index-on-disk), [what is stored where](architecture-reference.md#57-what-is-stored-where).

## 7. Getting notes and files in

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/arch-indexing-dark.png">
  <img alt="Getting notes and files in. Obsidian events reach the feeder, which reads notes through gather and sends them through the client to the router in the notes worker; the router makes fields, the engine updates and saves to IndexedDB, and at start the engine reports modified times back to the feeder for the catch-up. The same events reach the files feeder, which sends paths and their stat to the doc router; the doc router hands files to the extraction pool, which returns their units, and commits batches to the files engine, saved to the jet-docs database in one transaction." src="assets/arch-indexing-light.png">
</picture>

Notes and files come in by two lanes that share Obsidian's events and nothing else. A note is read on the main thread (it is small, and Obsidian has it cached) and tokenized in the notes worker. A file is never read on the main thread: only its path and stat cross, and an extraction worker fetches its bytes.

### 7.1 Notes

* **`gather`** builds a `RawNote` from what Obsidian already knows: the text, the end of the frontmatter, aliases, headings, tags, links (resolved to the target's name) and the count of inbound links. It parses no Markdown. Headings, tags and links are Obsidian's own, so Jet agrees with Obsidian on what a heading or a link is.
* **The `Feeder`** decides when to read and what to send. It works in slices of at most 8 ms and yields with `scheduler.yield` or a posted message, never a timer, because a hidden window slows timers to a second.

What the feeder does for each event:

| Event | What happens |
|---|---|
| First search after a start | Open the worker. If a saved index loaded, run the **catch-up**: ask the engine for every note's modified time, delete what is gone, upsert every note whose time differs. Otherwise run a first build. |
| First build | Wait until Obsidian has read the vault's metadata, then list the notes newest first, read 100 at a time in parallel, gather in slices, send a batch. The first time Jet is enabled the build starts 3 seconds after the layout is ready; later starts build nothing. |
| A note changes | Obsidian's `modify` and the metadata cache's `changed` both call `touch`, which records the path in a map. One flush, 100 ms after the first change, sends deletes first, then upserts in batches. Two events for one note become one update. During a build or a catch-up, a change to a note not read yet is dropped when its read starts, since the read holds it. |
| You are typing in a note | After 300 ms without keys, the open note is gathered from the editor's text (unsaved edits included) and sent directly. |
| A rename | The engine moves the path, then the full note is sent again, because its name terms changed. |
| A sleep, crash or Rebuild | `reset()` bumps a generation number; any older build or catch-up stops at its next step. |

The notes worker sleeps after 10 minutes without a search: the main thread saves the index, terminates the Worker and resets the feeder. The next search starts it again and catches up by modified time.

### 7.2 Files

* **The files feeder** (`files/discovery/feeder.ts`) reads nothing. A vault event for a file of a kind that is turned on records its path. The path is sent once its size and date have been still for 1.5 s, so a file still being written or synced waits. The catch-up, once per doc worker, lists the vault from Obsidian's own file list in 8 ms slices and sends it in batches of 2,000; the doc router compares them with its table and drops files that are gone.
* **The doc router** keeps a row per file (queued, reading, indexed, failed, skipped). A new file is searchable by its name at once, before its text is read. Queued files go to the extraction pool small ones first (under 1 MB), then newest first.
* **A file stored online only is never read.** On macOS, a file with a size but no blocks on disk is an iCloud Drive placeholder, and any read of it downloads all of it. The doc router asks the main thread before each read; such a file waits, listed under *Waiting for sync*, and is looked at again after a minute, ten minutes and an hour.
* **The extraction pool** reads one file per worker, with one to three workers (the Speed setting: *Gently*, *Balanced*, *Fast*). Each read has a budget: the size limit (200 MB by default), 6,000 units, 5 MB of text, 512 MB unzipped, 20 seconds. A watchdog outside the reader stops a worker that runs past its time or stops sending its beat, and a worker is replaced after 200 files, after a file over 30 MB and after any failed read.
* **Crashes are remembered.** Before a file goes to the pool its row is written "in flight". A row still in flight when the doc worker opens was being read when something died: it is read again alone, and after a second death it is left out as *crashed*, with its name still searchable.

Deeper: [getting notes in](architecture-reference.md#64-getting-notes-in), [discovery](architecture-reference.md#discovery), [the extraction pool and its budgets](architecture-reference.md#the-extraction-pool-and-its-budgets), [plugin start and the first index](architecture-reference.md#71-plugin-start-and-the-first-index), [a note changes](architecture-reference.md#74-a-note-changes), [a file changes](architecture-reference.md#710-a-file-changes), [lifecycle and teardown](architecture-reference.md#9-lifecycle-and-teardown).

## 8. Putting the answers together

`Search.list()` starts both tiers for the notes and `composeHits()` merges them. It is a pure function of what has arrived so far (the reply is `null` for the first paint), and every row passes through one `shown` set of paths, so a note appears once. With Files on, `composeResults()` (`files/ui/layout.ts`, pure) then places the files around what the notes search painted.

The order of the list:

1. **The Files line**, with Files on: one line at the top from the first paint, whose words change ("searching…", "3 found below the notes", "still reading").
2. **Titles block.** The name hits, at most 8, best first. A non-exact name hit can be held back (see rare words below).
3. **In text block.** The notes worker's hits, sorted by words matched, then by score multiplied by frecency. Frecency is `1 + 0.15 * log2(1 + decayed opens)`, with a 30-day half-life, so notes you open often rise a little among notes that matched the same words.
4. **Deferred names, then metadata rows.** Name hits held back by the rare-word rule, then (only while the first build runs) notes found by a heading, tag or property.
5. **Files block**, by default: the files, best first, each row with its kind, its best page ("page 3 of 12"), how many other pages hold the words, and a line from that page.

**One list instead.** The Files line's switch (⌘L) puts files and notes in one list for the window. A note's score and a file's score do not compare, so the two lists keep their own order and take turns by rank, a note first on a tie. Rows that hold the words as typed come before rows found only by a word form, a prefix or a near spelling, and a row found only by a near spelling is left out when another holds the words as typed.

**Notes or files only.** `kind:pdf`, `kind:files`, `ext:docx` and the Kind menu ask for files alone (one Results block, no Files line); `kind:note` and `ext:md` ask for notes alone. A tag, property, link or note-date filter is about notes and leaves files out. A scope holds files by its folder rules only. With filters and no word, the files they keep are listed as the notes they keep are, the most recently changed first (or in the order chosen): the window sends the doc worker what the filters and the scope keep, as plain data, and the worker keeps those files, sorts them and sends only the first 50 and how many there are, so the main thread only draws. In one list the two take turns by that order, which does compare, and the list stops where the notes, cut short, run out; the notes shown all stay when the files come later.

**The rare-word deferral.** When every query word is spelled exactly in only one or two notes, the reply is marked `rare`, and name hits that are not exact are shown after the text rows. A name equal to what you typed stays first. This is the one place where note rows move after the first paint; everything else only appends.

**Quoted phrases.** When the text has a quoted phrase, the query asks the notes worker for 500 candidates instead of 50. `filterPhrases` then reads each note in rank order (the note's name, a newline, then `cachedRead`) and keeps those where every phrase appears as consecutive whole words, ignoring case, accents and punctuation. It stops at 50 confirmed. The doc router does the same for files from the page text it keeps (the best pages first, then the rest of the file), and puts the page that holds the phrase first. It also treats a run of Chinese or Japanese characters, and a date or time typed in parts, as words that must stand together.

**Words in the order you typed them.** Several words without quotes ("garden plan") usually mean the notes where they sit together. After the reply, `boostSequences` reads the text of the first 20 hits and multiplies the score of those that contain the words in that order by 1.5. It never lifts a note above one that matched more words, and it ignores single words and exclusions. The scan reads at most 64,000 characters per note. On the demo vault, unquoted three-word searches reached the top 3 in 79% of 500 generated searches without it and in 89% with it, and no other group of searches moved. See [the measurement](benchmarks.md#words-typed-in-order).

**Keeping the list calm.** Four things stop rows jumping under your hand:

* Rows already on screen are the same rows in the same order in the next paint; new rows go below. Excerpts arrive as a second paint of the same rows.
* The selection is a key (the note's path, or a file's path and page), not a row number, so the row you chose is selected again after a paint.
* Until you move the selection (keys, the pointer, ⇥ on a file, a pin), every paint puts it on the first result, whichever answer came in first: notes that come in above the files take it. A note or file found comes before what *Try instead* offers (*Create*, *Search everywhere*, a spelling); a fix's dimmed rows are not found. *Search with Obsidian Search*, put first for a search only it answers, stays first.
* Once you move it, a later paint keeps the row you chose while it is listed (else the first result), and keeps it in view as rows and lines come in above it.
* A move the browser makes up where the pointer already was, as rows slide under it, does not move the selection.
* After a search's first paint, a file row may sit above the selected row only if it was there already (`keepBelowSelection`), and a row never crosses the *Ranked lower* line at the end. So with a lowered row selected, a late file that is not lowered lands above the line, above the row; the row is then kept in view.

**Stale answers are dropped at several layers.** Each worker skips a query when a newer one is queued. Each client returns `null` unless the reply is for its latest sequence number. `Search` checks that the box still holds the same text after any slow side path (phrase reads, meaning, answers), and the files search drops an answer for an older run. The modal ignores a paint from an older `list()` call, or after it closed. Each guards a different timing; none is the only one.

Deeper: [merging the answers](architecture-reference.md#66-merging-the-answers), [the worker and its protocol](architecture-reference.md#63-the-worker-and-its-protocol) (all 24 messages), [the doc worker's messages](architecture-reference.md#55-the-workers-messages), [failure paths](architecture-reference.md#76-failure-paths).

## 9. The window

`JetModal` extends Obsidian's `Modal` but draws its own list: rows are pooled and refilled in place, results are never stale, and the selection stays put, none of which a `SuggestModal` gives. It is one large class (about 3,800 lines; the search box, its reader and the scope keys' edits live in their own modules) with its state in separate fields rather than a state machine, which is its main cost to change.

The modal never touches the vault, the metadata cache or a worker. It talks to its surroundings only through the `ModalHost` type, and it turns a feature off when the matching member is missing. `JetHost` is the real implementation; `InNoteHost` ("search in this note") is a second one; tests use a small fake. That one boundary is why the view can be tested with no Obsidian. The Files parts reach it the same way: `filesSearch`, `filesApi` and a small `files` member on the host, absent while Files is off.

Around it:

* **Excerpts and preview** (`src/excerpt/`, `src/preview/`): the line around a match, with the words marked, cut from Obsidian's cached text; and the preview pane, rendered off the page so it lays out once. For a file the pane shows its pages that hold the words as chips and one page's text from the index (a PDF's: each line of the page that holds the words), and draws a PDF's page or an image above it.
* **File rows.** Enter opens a file at its page (a PDF at `#page=N`, other kinds at their start, in Obsidian's own view or the system's app for document types the readers take, never a script). ⇥ shows up to three more pages under the row, each opening at its page. ⌘⇧↓ jumps to the files.
* **Keys** (`src/keys/keymap.ts`): every binding in one table, Files' two included. Every hint in the window comes from it, and no two actions may share a key. The number keys (`src/keys/nth.ts`, `src/modal/nth-rows.ts`), off by default, open the first nine result rows in view with one modifier and a digit; the rows carry their key while it is set.
* **Pins and lower ranks** (`src/pins/`, `src/modal/ranked.ts`): a pinned note comes first in its section and one ranked lower, by itself or its folder, in one section at the end; neither changes what is found. The engines rank them before they keep their top results, so a pin far down the list still shows. The quick actions on the row under the pointer (`src/quick/pool.ts`, `src/modal/hover-bar.ts`) are one element for the whole list, four slots of ⌘K's actions.
* **Already open** (`src/tabs/`): with *Switch to opened tab* on, Enter on a result shown in a tab brings that tab forward. The tabs are read as the window opens and again only when the layout changes or you go to another tab, so a row's *Already open* is a lookup.
* **The double tap** (`src/shift.ts`): a pure detector that opens Jet on two clean taps of one key. A capital letter does not count.
* **Help for the search syntax** (`src/help/`, `src/modal/help-control.ts`, `help-pane.ts`, `tip-line.ts`): a tap of ⌃, read by the same key watch as the double tap (`src/keys/tap.ts`), puts help in the preview's place beside live results, with tabs for words, filters, dates and keys. Its rows are data, only for syntax this version reads. A one-line tip above the key hints says what the piece at the caret does, once typing pauses. Neither is made before it is first needed.
* **Highlight colours**: some themes style `mark` only inside rendered notes, so Jet measures the theme's highlight once from a hidden element and uses those two colours.
* **What's new** (`src/whats-new/`): a window of its own with every release's changes, from the changelog the plugin was built with; a change worth a page has a short text written for it, and its recordings and screenshots one under another, a screenshot's numbered parts lit up and named when pointed at, from its data alone. It is made only when it is opened, from the command *What's new* or the Version card. Opening it downloads the installed release's recordings, their posters and its stills from Jet's repository at the installed version's tag, in the background, three at a time and the page on screen's first; a file GitHub is too busy to send is asked for again a little later, then from jsDelivr's copy of the repository at the same tag, and either must match the SHA-256 in the plugin; an earlier release's are downloaded when it is opened in the map or one of its changes is shown. The text never waits: a file's place has its size until it lands. After an update or a new install, Jet's window shows a row above its list offering What's new, until it has been opened or the row hidden; the row is one element outside the list's rows, made with the window, so painting a search never sees it. Downloads go through `requestUrl`, as Jet's other downloads, and are kept in IndexedDB; the first Jet window after an update removes them.
* **Files outside the window.** Turning Files on opens a confirm, *Start reading your files?*, with the work by kind, the time as a range and the disk it needs; nothing is read before its button. The Files settings tab lists the file types, the size limit, the speed, where files appear, meaning and scans, and the index with Rebuild and Pause. *Skipped files* lists every file that is not fully searchable, grouped by reason, with Retry and Never index. With Files off, the window says once a session how many PDFs and Office files are not searched.

Deeper: [the modal and the host](architecture-reference.md#67-the-modal-and-the-host), [excerpts, preview, in-note search](architecture-reference.md#68-excerpts-preview-and-in-note-search), [keys and the double tap](architecture-reference.md#69-keys-and-the-double-tap), [files in the window](architecture-reference.md#files-in-the-window), [settings and saved data](architecture-reference.md#614-settings-and-saved-data).

## 10. Search by meaning and scopes

### 10.1 Search by meaning

Opt-in. It finds notes that say the same thing in other words ("how do I stop my basil dying" finds a note about watering and cold nights). There is no neural network at run time and no WASM: the model is a table of vectors, and a text's vector is the average of the rows for its word pieces.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/arch-meaning-dark.png">
  <img alt="Search by meaning. The confirm step leads to the install, which writes the model file. On the first question the feeder loads the model into the router, which holds the vectors and the answer ranking and saves vectors to IndexedDB. Search sends nearest and answers requests to the router." src="assets/arch-meaning-light.png">
</picture>

* **The model** is `potion-base-8M` (Model2Vec, MIT licence), 256 numbers per word piece. The download is about 31 MB, from a pinned revision, and each of the two files is checked against a pinned SHA-256 before anything is packed. Jet keeps it as one packed file of about 8 MB (int8 with a scale per row) in its own plugin folder. "Use files" installs from files you pick, with the same check and no network.
* **Nothing is fetched before you confirm**, and a model that cannot be used turns meaning off without touching word search.
* **A note's vector** is made from its title, aliases, `summary` property, headings and the first 2,000 characters of the body. Vectors are stored with the index, as int8.
* **A question** is searched by a flat scan over the vectors in the worker: a median 0.37 ms at 1,500 notes, 3.9 ms at 15,000. A search counts as a question when it has at least three words and either ends in `?` or opens with a question word.
* **Files by meaning** (*Find files by meaning*, a second switch) gives the doc worker the same model. Each page gets block vectors after its words are searchable, and a question's file answer fuses words and meaning by score (section 11).
* **Answers** (an experiment, behind a setting) re-rank a pool of notes by their best line and show that line.

Meaning is a bag of words: no word order, no negation, nothing beyond 512 pieces per note. Words still find a fact deep in a long note; meaning may not.

Deeper: [search by meaning](architecture-reference.md#610-search-by-meaning), [answers](architecture-reference.md#611-answers), [asking a question end to end](architecture-reference.md#75-a-question).

### 10.2 Scopes

A scope is a named set of notes defined by rules (a folder, a tag, a property value, or a property that links to a note). Typing its name searches inside it.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/arch-scopes-dark.png">
  <img alt="Scopes. A snapshot of the vault feeds the generator, whose proposals the review step turns into scopes saved in data.json. A watcher re-runs the generator when the vault changes. The keeper holds each scope's members and sends them to the worker as allow lists; the box's reader says which scopes the search's text names." src="assets/arch-scopes-light.png">
</picture>

* **The generator** (`scopes/generate.ts`) is pure and deterministic. From a snapshot of paths, properties, links and tags it proposes scopes by looking for the structure the vault already has: Johnny.Decimal areas, folders that contain many topic folders, link properties that point at a few notes, tag hierarchies. It masks attachments and templates, looks through period folders (`2026/Q3`) and numbered sequences, and merges a folder, a link and a tag that agree. Its output is compared with eight generated vault shapes in the tests.
* **The review** shows what is new, changed or gone, and nothing is saved until you press Add. Generating again never undoes your edits or puts back a rule you removed.
* **The keeper** holds each scope's member paths on the main thread and keeps them current with one-note rechecks. It sends them to the worker as `allow` lists; a scope id the worker does not know allows nothing, never everything.
* **A scope in the text** is read by the box's reader, as a filter is: `in:name`, `@name`, or a name typed anywhere, matched folded, longest first. Per scope, the mode is Suggest (the name is offered; Tab writes `in:Name` in its place), Auto (the name is the scope once a space follows it) or "in only" (only after `in:` or `@`). A name several scopes share is all of them. The scopes the whole search is in reach the worker as allow lists; a scope inside an or-choice is a filter of that choice, its notes from the keeper.
* **Files in a scope.** A file has no tags or properties, so a scope holds files by its folder rules only; the main thread checks each file hit against those folders.

Filters work the same way at the boundary: they are worked out on the main thread and sent to the notes worker as a list of allowed paths, because the index format has no field per property. File hits are filtered on the main thread too, by kind, extension, folder and date.

Deeper: [scopes](architecture-reference.md#612-scopes), [query syntax and filters](architecture-reference.md#613-query-syntax-and-filters).

## 11. Files in depth

Sections 3 to 9 show where Files sits in each path. This section is the part itself: how a file is read, what can stop it, and what OCR adds. It was built so that it cannot slow the notes down. It has its own worker, its own index and its own database; it exists only while Files is on; and with Files off none of it runs: no worker, no listener, no reader code read.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/arch-files-dark.png">
  <img alt="Files in detail. On the main thread the files feeder sends paths and their stat to the router in the doc worker, the window sends queries, and the OCR run passes pictures to the OCR worker and its text back to the router. In the doc worker the router hands jobs to the extraction pool, whose nested workers run the readers under budgets and a watchdog, and commits pages to the files engine, which saves to the jet-docs database; the optional vector stage runs after the words and saves its vectors there too. The OCR engines load their packs from the plugin folder and keep results by content in a database of their own." src="assets/arch-files-light.png">
</picture>

* **The readers** (`files/readers/`) are plain functions from bytes to units: one unit per page, slide, sheet block, chapter part or window of text, plus unit 0 (outline, slide titles) and the properties. PDF, Office (Word, Excel, PowerPoint), OpenDocument, EPUB, FB2, HTML, RTF, LaTeX, BibTeX, mail (`eml`, `mbox`), subtitles, Jupyter notebooks, canvases, Excalidraw, JSON, CSV, text and code are read by Jet's own code, with no library loaded at run time; the JBIG2 and CCITT image decoders for scanned PDFs are ported from pdf.js. Older formats (`doc`, `xls`, `ppt`, `msg`, `mobi`, iWork) have readers too, read only with their setting on. A reader says what it noticed: pages with no text layer, glyph soup, a cut at a limit.
* **The pool decides, not the reader.** Budgets protect the machine, not the file's size alone: wall time, units, text out and bytes unzipped, so a zip bomb or a PDF with a million pages ends at a limit. A reader that overshoots its limits is cut by the pool, and anything it throws that is not a typed error is a *reader bug*, with the file left out.
* **One window writes.** Two Obsidian windows on one vault would both write the index. The doc worker takes a Web Lock named `jet-docs/<vault>`; the window that holds it writes, and any other window opens the same index read-only and answers queries from it. A window that only reads waits for the lock too: once the writer lets go, its worker ends, and its next one writes.
* **The router works in short steps.** Recording a catch-up, tokenizing a file (a page at a time), building a segment, deflating page text and merging all yield every 2 ms, so a query waits for one step at most. Queries are answered at once, ahead of the work that arrived with them.
* **Why a file is skipped** is one code per reason (size, a limit, time, crashed, damaged, password, not supported, no text, needs OCR, waiting for sync, never index), shown in Skipped files and kept with the file's row. The window groups size apart from the limits of the read itself, and offers each file only what can help it: Retry gives a slow file 90 seconds; Index anyway lifts the size limit for one file, up to 2,000 MB, the most Jet reads (a larger file, or one over the page or unzip limit, is offered only Never index); Never index keeps its name searchable and its text unread. A file left out is read again when its size, date or reader version changes.
* **OCR** (`files/ocr/`) is a second opt-in with its own confirm and download: Tesseract for scanned pages, and PP-OCR on ONNX Runtime (WebGPU, else the processor) for photos and screenshots, behind a small checker that skips pictures with no text. Scanned pages of a vault written mostly in Chinese, Japanese or Korean go to PP-OCR too. The packs come from a separate public repository, each pack's manifest checked against a SHA-256 pinned in the code and each file against its manifest, then kept under `ocr-packs` in the plugin folder. The OCR run starts a picture only after 2 seconds without a key or a files search, one picture at a time, in a worker of its own; a picture past its time stops that worker. Results are kept by the SHA-256 of the picture's bytes, so a copy or a rebuild is not read again. The text comes back to the doc router, which indexes the file again from its stored pages with the read ones added.
* **By meaning**, the doc worker keeps block vectors: each page's word pieces in blocks of up to 256, 128 numbers each, as int8 (128 bytes a block). The stage runs after the words, in short steps, only while no word work is waiting. A question's answer adds the two routes' scores after scaling each against its whole population, so a weak meaning list cannot outvote a strong words list.

Deeper: [files](architecture-reference.md#616-files), [Files turned on and the first read](architecture-reference.md#79-files-turned-on-and-the-first-read), [OCR while the computer is idle](architecture-reference.md#712-ocr-while-the-computer-is-idle), [a skipped file and Retry](architecture-reference.md#713-a-skipped-file-and-retry), [the files' rules](architecture-reference.md#84-files).

## 12. Support: the report, Explain and the trace

When someone says "it is slow" or "my note is missing", the plugin has to be able to say why, without a debugger and without sending anything anywhere. Three tools do that. Each runs only when asked, keeps what it knows in memory, and is held out of the search path by tests that read the source.

| Tool | What it gives | When it runs |
|---|---|---|
| **The report** (`src/diag/`) | One text: versions, device, vault size, the index, the worker, the last 100 searches as numbers, settings and the last problems. A window to read it, copy it, or open as a GitHub issue | While the window is open |
| **Explain** (`src/explain/`, `src/engine/explain.ts`, `src/files/ui/explain-file.ts`) | Why a search lists what it does, how each word was read, and where one note or file stands | While the pane is open |
| **The trace** (`src/diag/trace.ts`) | A timeline of what Jet did over a few minutes, to the millisecond | From Record until Stop or the end |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/arch-support-dark.png">
  <img alt="Support. The diag counters, the recorder of the last 100 searches and the trace ring feed collect, which makes one snapshot. The snapshot goes to the Report issue window, whose Open on GitHub button clicks a link that opens the browser. A kept explanation also feeds collect. The Explain pane asks the Explainer, which asks the worker's Router.explain, and its Report issue button keeps the explanation and opens the window." src="assets/arch-support-light.png">
</picture>

* **The report is one snapshot.** `collect` reads the counters (`diag`), the flight recorder (`recorder`), the trace and the kept explanation into a `Snapshot`, and `report.ts` turns it into lines. The window draws those lines and Copy puts the same text on the clipboard, so what you read is what you send. It holds counts, times and codes. A note title, a path, a scope name, a search word or the text of an error appears only when the person ticks a box, and then only in the part the box names. An explanation is written with tags (`word#1`, `note#1`) until its box is ticked.
* **Open on GitHub is a link click.** `issue.ts` builds the address of a new bug report with the form's fields as query parameters (`what`, `support`, `versions`, `size`) and keeps it within 6,000 characters, because GitHub refuses a longer one. The sentence goes in first and then the report, each only while the link fits; what does not fit is copied for the person to paste. The window clicks an `<a>` element to open it, because `window.open` does nothing on desktop Obsidian. Jet makes no request and posts nothing: the browser opens a page and the person presses Submit. Rule 5 holds.
* **The trace is a ring of numbers.** `trace.start()` makes typed arrays for 500 events. Every later `trace.add(` sits behind one boolean, `trace.on`, so a call site costs one test while no trace runs. An event is a kind, a time and four numbers: there is no string in it, so no word of a search or a note name can get in. The ring drops the oldest event when it is full. Its one timer is made in `start()`. "Also record the next start" starts a trace once at the next Obsidian start, then turns itself off. The report sums the trace up and lists a timeline in which searches less than 2 seconds apart count as one query.
* **Explain asks the question again.** The pane waits 120 ms after the last change, then `Explainer.run` opens the index and sends the worker an `explain` message. The router runs the real query once, uncut, and looks up each word as an exact word, a prefix, another form and a typo, so the explanation reads the index the way a search does. In meaning mode it scores the notes against the question's vector instead. `view.ts` turns the answer into sentences and tables and the pane draws them. **Report issue** in the pane keeps the explanation (`keepExplained`) and opens the report with it marked.
* **Explain for a file.** With Files on, a selected file row is explained from what the files search kept for it: its rank, how many of the words it has, its best pages and their scores, and when it was last read. *A file I expected* asks the doc worker for that file's row and says why it is not listed: not read yet, skipped and why, never index, over the size limit, or not holding the words. The view has the file's own buttons (Never index, Index anyway, Search again, Retry). It never shows page text.
* **What the report says about Files.** Little, on purpose: the vault line counts all files beside the notes, the `files:` and `scans and images:` lines give the Files settings (lists as counts, the OCR packs' address as a flag), and a problem the Files code caught on the main thread is kept under a `files.` code (`files.catch-up`, `files.configure`, `files.meaning`, `files.ocr`). The doc worker's own counts are in the Files settings tab, not in the report, and the trace has no Files events.
* **What it costs.** Nothing runs at Obsidian start, and nothing asks the worker for an explanation until the pane opens. Paired A/B runs in a real Obsidian showed no measurable change in search time with the trace off or on. The off test is about 0.9 ns, an event is about 30 ns, and the code adds about 0.08 MB of heap.

Deeper: [the report, Explain and the trace in full](architecture-reference.md#615-support-the-report-explain-and-the-trace), [a report and a trace, step by step](architecture-reference.md#77-a-report-and-a-trace), [Explain a search, step by step](architecture-reference.md#78-explain-a-search), [add a trace event](architecture-reference.md#1016-add-a-trace-event), [add a line to the report](architecture-reference.md#1017-add-a-line-to-the-report).

## 13. Build, tests and speed

**Build.** `esbuild` bundles `src/main.ts` into one CommonJS `main.js`. Obsidian installs exactly `main.js`, `manifest.json` and `styles.css`, so the four workers (the notes worker, the doc worker, the extraction worker with every reader, and the OCR worker) travel inside `main.js`. Each is bundled on its own by the `lazy-worker` plugin in `esbuild.config.mjs`, deflated, written five characters for four bytes, and kept inside a comment of a function. A comment costs the parser almost nothing at every start, where a string of the same size would be scanned and copied; the text is read back with `Function.prototype.toString` only when that worker starts, and the worker inflates it on its own thread. A session that never turns Files on never unpacks the doc, extraction or OCR worker. A production build gave a `main.js` of about 1.0 MB, of which the four packed workers are about 570 KB (the extraction worker about 320 KB of that). What's new's text is carried the same way the other way round: `CHANGELOG.md` is read when the plugin is built and kept in `main.js` as one string (about 18 KB), parsed only when the window opens.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/arch-build-dark.png">
  <img alt="From source to release. The plugin entry and the four workers go through esbuild, with each worker bundled on its own by the lazy-worker plugin, deflated and carried in main.js inside a comment. main.js, styles.css and manifest.json go into a release, tagged with the version and attested." src="assets/arch-build-light.png">
</picture>

`npm run check` runs formatting (oxfmt), lint (oxlint, then ESLint with the Obsidian community-plugin rules), the type check (native TypeScript 7) and every test. CI runs it on each push and pull request. A pushed tag that equals the manifest version builds `main.js`, attests the build and publishes the three files. The release job runs no tests of its own; it relies on CI having passed.

**Tests.** About 1,960 in 190 files, 721 of them in 80 files under `test/files/`. Six kinds:

| Kind | How it runs |
|---|---|
| Pure unit (analyzer, stemmers, engines, names, rank, filters, scopes, readers, Files layout) | No Obsidian. Plain values in, plain values out. The readers run on invented files built in the test. |
| Router-driven | The `Router` and the `DocRouter` with an in-memory store and hand-fired timers (the doc router also with `fake-indexeddb`), so each worker's logic runs without a Worker. |
| Pool and chaos | The extraction pool with stand-in workers that hang, stop beating or die; one test kills the doc router at 100 random points and checks that nothing is lost or read twice. |
| UI against a mock | `obsidian` is aliased to a mock (App, Vault, Workspace, MetadataCache, Modal, Setting and the DOM helpers) and runs in happy-dom. |
| Regression | One test per bug, written to fail on the code as it was. |
| Fixture vaults | Eight generated vault shapes with an `expected.json`, compared with the scope generator's output. |

Tests that assert a time bound run serially, because a bound measured while 60 other files share the CPU fails at random. A ranking change is judged on a set of searches it was not tuned on: seed 7 of the generated set was used to tune, seed 11 to judge.

**Speed.** On one Apple machine, with real key events in a real Obsidian (Files off), Jet 0.10.2 on Obsidian 1.16.2; the engine alone in Node (0.9.0):

| Measure | 1,000 notes | 10,000 notes |
|---|---:|---:|
| Names, first change on screen (median) | 5.0 ms | 5.8 ms |
| Settled, names + text + excerpts (median) | 17 ms | 17 ms |
| Engine per keystroke (typical) | 0.051 ms | 0.18 ms |
| Longest main-thread task while typing | none over 50 ms | none over 50 ms |
| Index build, on a vault new to Obsidian (it waits until Obsidian has read the vault) | 1.2 s | 11 s |
| First search after launch | 20 ms | 21 ms |

The files engine on its own, in Node, on 10 million words (986 files of 23,812 pages):

| Measure | Mac | Windows |
|---|---:|---:|
| Build in 10 batches, then merge | 1.7 s + 0.4 s | 2.6 s + 1.3 s |
| Index size | 17.9 MiB | 25.6 MiB |
| Two words from one page, 95th percentile | 0.83 ms | 1.6 ms |
| The start of a word (3 letters), 95th percentile | 3.8 ms | 7.1 ms |
| Right file first, words from one page | 100% | 100% |

The Windows column is the code of 30 November, before the index kept its dictionary front-coded.

Reading takes far longer than indexing: a test vault of 2,081 files was read in 15.8 s on the Mac and 35.3 s on the Windows PC, while typing went on, and 535 scanned pages and pictures took about 11.5 minutes by OCR on the Mac. The notes engine also ran on a Windows 11 PC, about 1.7 times slower per keystroke; Linux was not measured. See [benchmarks](benchmarks.md) for the method and the comparison with other plugins.

Deeper: [build pipeline](architecture-reference.md#11-build-pipeline), [testing strategy](architecture-reference.md#12-testing-strategy), [performance budget](architecture-reference.md#13-performance-budget), [contributing](architecture-reference.md#16-contributing).

## 14. Rules that must not break

A rule is only a rule if something fails when it breaks. The ones that matter most, with what holds them:

| Rule | Held by |
|---|---|
| Notes, files and queries go through the one `tokenize` | `analyzer.ts`, `files/engine/input.ts`; analyzer tests, and a files engine test that ranks pages as the notes engine ranks the same text |
| Nothing is stemmed at build time | No call to the stemmers in `buildSegment` or the files segment; a jet-engine test |
| Terms are sorted by UTF-16 code unit and searched with the same comparison | `writeSegment` and the files segment's sort; typo walk tests |
| Typos only for a word with fewer than 3 live notes (3 units for files) | `liveNotes`; two engine tests, a files engine test |
| Rank by words matched, then score | `byScore`; engine tests |
| A rare exact word ranks above its forms | `RARE_FLOOR`, `RARE_OTHERS`; the "only a few notes" tests |
| An index of another version or one that cannot be read is rebuilt, never fatal | `Router.open`, `DocRouter.load`; router tests |
| Base, sidecar and meta are saved in one transaction; a files commit writes its segment, manifest, rows and text in one | `idbStore.save`, `idbDocStore.commit`; the doc store test against `fake-indexeddb` |
| Tokenizing never runs on the main thread | `RawNote` carries text only; a file crosses as a path and stat; a router test |
| A keystroke paints the names before it asks the notes worker, and the files never hold that paint more than 6 ms | `Search.list`, `JOIN_MS`; a same-frame search test, the "notes' first paint and the files" tests |
| A note appears once in a list | the `shown` set; a search test |
| Only the newest query's reply is painted | `seq` in each worker, each client, `Search`, the files search and the modal |
| The selection is on the first result until you move it, then follows the row you chose, not the row number, kept in view; after the first paint no file lands above it (one under the *Ranked lower* line excepted), and none crosses that line | `selectedKey`, `keepBelowSelection`; modal tests, two random-paint layout tests |
| Nothing at Obsidian start: no read, no worker, no listener; with Files off nothing for files at all | `main.test.ts` |
| No network except the model and OCR downloads, only after you confirm, and What's new's media, only while its window is open | `MeaningConfirm` and `OcrConfirm` before their installs; only the two `install.ts` files and `whats-new/download.ts` call `requestUrl` (`network-guard.test.ts`) |
| A downloaded OCR pack is the pinned one | `checkManifest`, `checkFile`; the packs tests |
| A file stored online only is never read | `discovery/online.ts`, asked before each read on macOS; a router test |
| Files are never read on the main thread, and a file that crashes its reader twice is left out | the extraction pool, the in-flight marker; pool, router-pool and chaos tests |
| The indexes and vectors stay outside the vault | `idbStore`, `idbDocStore`, the OCR cache; the model and packs live in the plugin folder |
| Settings never lose data on load: a bad value falls back | `normalizeData`, field by field |
| Private Obsidian APIs are optional and guarded | `internals.ts`, every member optional-chained |
| A trace that is off costs one boolean, and a trace never holds text | `trace.on` before every `trace.add(`; `trace-feed` and `trace-proof` tests |
| The report holds no note name, scope name or search word unless a box is ticked | `collect`, behind `ReportOptions`; `diag-collect` and `explain-view` tests |
| Opening a bug report posts nothing, and its link stays within 6,000 characters | `openLink`, `issueLink`; `issue-link` and `diag-collect` tests |
| Nothing asks the worker for an explanation until the pane opens, and search, rank and names never name it | `explain-cost` test |

Deeper: [all invariants](architecture-reference.md#8-invariants-and-where-they-are-enforced) (each with the code and test that hold it), [the defect register](architecture-reference.md#14-defect-register) (what went wrong, how it was found, the fix).

## 15. Where it is weak

The honest short list. The reference has [the full one](architecture-reference.md#15-limitations).

* **Typos.** A typo in the first letter is corrected only for a word that finds nothing otherwise, and only in the notes index (Files still need the first letter). Words of three letters or fewer take no typos. A word that reads as a stem plus a suffix (`planly`, meant `plainly`) can list the stem's notes. Two of the four misses in the benchmark are words as close to other terms as to the right one.
* **Evidence is thin in places.** The accuracy sets are generated from a 239-note invented vault, and the files engine was measured on invented words. The in-Obsidian comparison ran on macOS only, with Files off; the engines also on Windows. The notes index's IndexedDB is exercised only in the browser. The model download path (checksum rejection, HTTP failure) has no unit test.
* **Files take time.** Reading a large vault's files takes minutes, and OCR much longer. A file's text is capped at 5 MB and 6,000 pages, and handwriting reads poorly. A file shared between two vaults is read twice (one database per vault). The online-only check is for macOS; OneDrive placeholders on Windows were not tested. A read-only second window answers from the index the writing window had when it opened.
* **Files and notes do not share a score.** In one list they take turns by rank, so a weak note can sit beside a strong file. The Files block keeps them apart by default for that reason.
* **Meaning is English-biased.** The question rule and the answers read English words; the model itself works on word pieces and how well it embeds other languages was not checked.
* **Mobile.** `isDesktopOnly` is off. The code is written for mobile (8 ms slices, pause while hidden, a phone layout under `body.is-mobile` and `body.is-phone`, where the window is a sheet like the Quick Switcher's, a start-up check in `src/compat.ts` for iOS 15.4 or Android WebView 98) and was checked on a real phone, on an emulated phone and in WebKit. Files were not tried on a phone.
* **The modal is one large class** with state in separate booleans. A change to scopes, filters, meaning or Files touches several handlers.
* **Accessibility is partial.** Roles and `aria-activedescendant` are in place, but there is no live region to announce results, and it was not tried with a screen reader.
* **The support tools are young.** The trace keeps the last 500 events, so a long recording keeps the end of it and not the start, and it has no Files events. The GitHub link has a budget of 6,000 characters, so a long report is pasted by hand, and the form reads the report's field only from the default branch. Explain re-runs the real query each time it asks.
* **Release job** builds but runs no lint or tests.

## 16. Where to go next

| You want to | Read |
|---|---|
| Understand ranking well enough to change it | [The engine](architecture-reference.md#61-the-engine-how-a-note-becomes-terms-and-how-a-query-is-scored), then [changing the ranking safely](architecture-reference.md#changing-the-ranking-safely) |
| Add a stemmer language, an indexed field, a field weight or a worker message | [How to change it](architecture-reference.md#10-how-to-change-it) |
| Add a file format or a kind of file | [Add a file reader or a format](architecture-reference.md#1018-add-a-file-reader-or-a-format), [add a file kind](architecture-reference.md#1019-add-a-file-kind) |
| Bump the index version | [Version bump and rebuild](architecture-reference.md#version-bump-and-rebuild), [bump the index version](architecture-reference.md#105-bump-the-index-version), [change the files index layout](architecture-reference.md#1020-change-the-files-index-layout) |
| Follow a bug through the keystroke | [Control flow](architecture-reference.md#7-control-flow) |
| Follow a file from the vault to a hit | [Files](architecture-reference.md#616-files), then [Files turned on and the first read](architecture-reference.md#79-files-turned-on-and-the-first-read) |
| Know whether a bug is already known | [The defect register](architecture-reference.md#14-defect-register) |
| Change the window, a key or a setting | [The modal](architecture-reference.md#67-the-modal-and-the-host), [keys](architecture-reference.md#69-keys-and-the-double-tap), [settings and saved data](architecture-reference.md#614-settings-and-saved-data) |
| Look up a constant | [The engine's tunable numbers](architecture-reference.md#171-the-engines-tunable-numbers), [Files numbers](architecture-reference.md#176-files-numbers) |
| Set up, run the checks and send a change | [CONTRIBUTING.md](../CONTRIBUTING.md) and [contributing](architecture-reference.md#16-contributing) |
| Follow a bug report, a trace or an explanation | [The report, Explain and the trace](architecture-reference.md#615-support-the-report-explain-and-the-trace), then [a report and a trace](architecture-reference.md#77-a-report-and-a-trace) |
| Redraw a picture | [docs/diagrams/README.md](diagrams/README.md) |
| See how it was measured | [benchmarks](benchmarks.md) |
