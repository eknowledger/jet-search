# Benchmarks

This page explains how Jet was measured, what the numbers do and do not show, and how to run the measurements yourself. Every number in the README comes from here.

There are four kinds of measurement:

1. **In Obsidian, against other tools.** Each tool runs alone in a real Obsidian, is driven with real key presses, and is timed until the result list stops changing on screen. This is what a person feels.
2. **Files in Obsidian, against Omnisearch with Text Extractor.** The same harness on a vault of 1,174 real PDFs, Office files, scans and images: whether the right file is found, how long the files take to become searchable, and how the window responds while they are read.
3. **The engine on its own.** Jet's search engine in Node, on public data, with SQLite FTS5 as a reference. This is where the "0.18 ms per keystroke" figures come from. It was measured on a Mac and on a Windows PC.
4. **The files engine on its own.** The engine that searches PDFs, Office files and scans, in Node, on 10 million words of invented text.

## What was tested

| Tool | Version | Why it is here |
|---|---|---|
| Jet | 0.10.2 (January 2027), 0.9.0 (November 2026) | The subject |
| Fast Find 10K | 0.3.3 | A newer full-text search plugin for large vaults, with its engine in Rust built to WebAssembly (2.8 K downloads on 2 January 2027) |
| Obsidian Search | built in (1.15.1) | Everyone has it |
| Obsidian Quick Switcher | built in (1.15.1) | The name matching Jet replaces |
| Omnisearch | 1.32.0 | The most-installed full-text search plugin (2.1 M downloads) |
| Text Extractor | 0.7.0 | Omnisearch's companion plugin, which reads PDFs, images and Office files for it |
| Quick Switcher++ | 6.3.0 | The most-installed switcher plugin (527 K) |
| Another Quick Switcher | 14.9.0 | A popular switcher with fuzzy name matching (263 K) |
| Smart Connections | 4.7.2 | The most-installed search by meaning (1.3 M) |

The measurements come from two rounds, with the same harness, vaults and searches:

- **November 2026, Obsidian 1.15.1:** the other tools from 15 to 18 November, and Jet on the code of version 0.9.0 on 30 November. These tools were not measured again.
- **1–2 January 2027, Obsidian 1.16.2:** Jet on the code of version 0.10.2, Jet 0.10.1 beside it, and Fast Find 10K 0.3.3. Speed at 1,000, 10,000 and 15,000 notes, the 175 generated searches (both seeds), a check of word forms and other scripts, memory, the index build and a restart.

Each table and chart says which round it is from. Numbers from the two rounds are not put side by side without saying so, because Obsidian changed between them as well as Jet: on 1.16.2, Jet's first results take 5 to 7 ms for both 0.10.1 and 0.10.2, where 0.9.0 took 3.4 to 4.2 ms on 1.15.1.

Download counts are from Obsidian's community plugin statistics on 15 November 2026. Each tool was used in its default settings, except Another Quick Switcher, where the "File name fuzzy search" command was used because the plain "File name search" command does not forgive typos. Fast Find 10K was used in its default settings, without Smart Connections, so it had no search by meaning (it takes its vectors from Smart Connections). Jet was tested with search by meaning off for the speed tests, and both off and on for the quality tests. Copilot (3.6 M downloads) is left out because it is a chat assistant, not a search tool.

### How Fast Find 10K differs

Fast Find 10K 0.3.3, read from its source at that tag. Its engine is written in Rust, built to WebAssembly, and runs in a worker. It saves the raw text of every note in its own database and builds its index again from that text at every start; it does not save the index. It starts that work when the plugin loads. It forgives typos in titles, aliases and headings only, never in a note's text, and a single word of three letters or fewer matches only as typed. It has no word forms (no stemming), only optional lists: groups of abbreviations, a note of word pairs, and a built-in list of English and German pairs. It does not split Chinese or Japanese text into words: a run of letters with no spaces is one word. Its titles always rank above its text matches. It also does things Jet does not: property values are searchable words, canvases and Bases are indexed by default, and it shows similar notes and links to notes that do not exist yet. Its search by meaning uses the vectors of Smart Connections, which was not installed here.

## The setup

- **Machine:** Apple M3 Pro, 12 cores, 36 GB, macOS 26.6 (26.6.2 in January).
- **Obsidian:** 1.15.1 (Electron 43, Chromium 150) in November, 1.16.2 in January with its updates off. Each run is in a separate, empty profile with one vault open and one search tool enabled. The window is never shown on screen. Background throttling is off, so timers and animation frames run as they would in front.
- **Vaults:** the demo vault (239 notes), and vaults of 1,000, 10,000 and 15,000 notes made only from the demo vault's own text, recombined with a fixed seed (`gen-vault`). The 10,000-note vault holds 41 MB of text.
- **One tool per launch.** For each tool and vault, Obsidian is started fresh, the tool is enabled, its index is built (if it has one), and the measurements run. Nothing else runs in the lab at the same time, except where a table says so. In January every launch had a fresh profile and a fresh copy of the vault, kept out of the Mac's Spotlight index, started once the machine was idle (a 1-minute load under 7), and the copy's content was checked against the published vault afterwards.
- **Real input.** Keys are sent as real key events (Chrome DevTools Protocol `Input.dispatchKeyEvent`), one every 110 ms, about what a fast typist does.

## How the time is measured

For each typed search, a page-side recorder watches the tool's **result list** (not the whole window, so a preview pane that draws later does not count) and records:

- **First results:** the time from the last key to the first change of the result list, on the next painted frame.
- **Settled:** the time from the last key to the last change of the result list, on the next painted frame. A search is settled when nothing has changed for 700 ms. This is the number to read as "how long until I can trust what is on screen".
- **Worst freeze:** the longest main-thread task (the browser's Long Tasks report, over 50 ms) while typing. Jet showed none, and neither did Fast Find 10K (January, up to 15,000 notes). Omnisearch's longest was 406 ms at 10,000 notes, and Obsidian Search's was 193 ms. Jet's "none" was measured in Obsidian up to 15,000 notes: versions 0.9.0 to 0.10.1 froze for 55 to 74 ms on one search in most launches at 15,000 notes (`baing promised`, the first counted search), while cutting the excerpts of its rows. From 0.10.2 the rows of a search share one pattern with accents, and no search froze in three launches at 15,000 notes (main: two of three launches froze, 60 ms each). In the January round, 0.10.2 had no freeze in six launches (one at 1,000 notes, four at 10,000, one at 15,000), and 0.10.1 froze once, for 56 ms, at 15,000 notes. At 50,000 notes the excerpt cutting was timed outside Obsidian only: its slowest search took 17 ms, against 30 ms before.
- **First search after launch:** the first typed search of a fresh run, on its own.
- **Index build:** from the moment the plugin is enabled until the index covers every note. See [Index build](#index-build) for what that includes.

Thirty searches are typed per tool and vault (one or two words, a quarter with a dropped letter, taken from the vault's own vocabulary), after three warm-up searches that are not counted. In November the 10,000-note runs were done twice and agree to within about 25 % on every median (Omnisearch's settled median was 212 ms both times); the tables show the average of the two, and Jet's row there is version 0.9.0, also run twice (see 0.9.0 against 0.8.0 below). In January, at 10,000 notes, Jet 0.10.2 and 0.10.1 had four launches each and Fast Find two, in turn; at 1,000 and 15,000 notes each had one. The tables give the mean of the launches' medians and percentiles, and the slowest search of the worst launch.

Jet's "first results" are the names it finds in the same keystroke. Its "settled" time adds the full-text results and the excerpts on each row. The switchers have no second stage, so for them the two are the same, and Fast Find 10K draws its list once too.

## Speed

### Jet and Fast Find 10K (January 2027, Obsidian 1.16.2)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/bench-fastfind-speed-dark.png">
  <img alt="Bar chart of Jet 0.10.2 and Fast Find 10K 0.3.3 at 10,000 notes on Obsidian 1.16.2. First results, median: Jet 5.8 ms, Fast Find 18.7 ms. Settled, median: Jet 17.3 ms, Fast Find 18.7 ms. Settled, 95th percentile: Jet 26.3 ms, Fast Find 25.6 ms. No freeze in either. First search after launch: Jet 21.0 ms, Fast Find 12.1 ms." src="assets/bench-fastfind-speed-light.png">
</picture>

| Notes | Tool | Launches | First results | Settled, median | Settled, 95th percentile | Settled, slowest | Worst freeze | First search after launch |
|---:|---|---:|---:|---:|---:|---:|---|---:|
| 1,000 | **Jet 0.10.2** | 1 | 5.0 ms | 16.7 ms | 25.1 ms | 25.4 ms | none | 19.7 ms |
| 1,000 | Fast Find 10K 0.3.3 | 1 | 16.7 ms | 16.7 ms | 23.3 ms | 24.1 ms | none | 14.0 ms |
| 10,000 | **Jet 0.10.2** | 4 | 5.8 ms | 17.3 ms | 26.3 ms | 30.6 ms | none | 21.0 ms (22.6 ms at worst) |
| 10,000 | Fast Find 10K 0.3.3 | 2 | 18.7 ms | 18.7 ms | 25.6 ms | 33.0 ms | none | 12.1 ms (12.2 ms at worst) |
| 15,000 | **Jet 0.10.2** | 1 | 6.3 ms | 19.2 ms | 27.2 ms | 28.0 ms | none | 22.3 ms |
| 15,000 | Fast Find 10K 0.3.3 | 1 | 22.9 ms | 22.9 ms | 29.4 ms | 31.3 ms | none | 11.1 ms |

Rows with one launch are one run of 30 searches: read their slowest and 95th percentile figures with care.

- **Jet shows its first results 3 to 4 times sooner** (5.0 to 6.3 ms against 16.7 to 22.9 ms): the names it finds in the same keystroke. Fast Find draws its list once.
- **The settled times are close.** The medians are the same at 1,000 notes (16.7 ms), 1.4 ms apart at 10,000 and 3.7 ms apart at 15,000, in Jet's favour. Fast Find's 95th percentile is lower at 1,000 and 10,000 notes (23.3 and 25.6 ms against 25.1 and 26.3 ms), Jet's at 15,000 (27.2 against 29.4 ms).
- **Fast Find answers the first search after a launch sooner:** 11.1 to 14.0 ms against 19.7 to 22.3 ms for Jet.
- **Neither froze the window** while typing, at any size.
- **Jet 0.10.2 against 0.10.1**, in the same session at 10,000 notes, four launches each: settled 17.3 against 16.5 ms, first results 5.8 against 5.1 ms. Paired by position, the four differences in the settled median were +1.9, +0.7, +1.2 and −0.5 ms: a lean that four pairs cannot establish. The first of Jet 0.10.2's launches ran while a check that times nothing ([Word forms and other scripts](#word-forms-and-other-scripts)) ran in a second Obsidian; without that launch its settled median is 17.5 ms. The first search after launch is where they differ: 21.0 ms against 51.1 ms for 0.10.1 (76.0 ms at worst), because 0.10.2 sends no note to its index again after the first build (see [Index build](#index-build)).

### With the other tools (November 2026, Obsidian 1.15.1)

These tools were measured once, in November, with Jet 0.9.0 on the same Obsidian. Jet's row here is that version, so the table compares like with like; its current figures are in the table above.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/compare-speed-dark.png">
  <img alt="Bar chart of the median time until the results settle at 10,000 notes, Obsidian 1.15.1, November 2026. Jet 0.9.0 16 ms, Another Quick Switcher 21 ms, Obsidian Quick Switcher 27 ms, Quick Switcher++ 28 ms, Obsidian Search 96 ms, Omnisearch 212 ms." src="assets/compare-speed-light.png">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/bench-scale-dark.png">
  <img alt="Bar chart of the median time until the results settle at 1,000 and 10,000 notes, Obsidian 1.15.1, November 2026. Jet 0.9.0 stays at 14 and 16 ms; Omnisearch is 203 and 212 ms; Obsidian Search grows from 34 to 96 ms." src="assets/bench-scale-light.png">
</picture>

The tables below have every figure behind these charts.

#### 10,000 notes (average of two runs)

| Tool | First results | Settled, median | Settled, 95th percentile | Settled, slowest | First search after launch |
|---|---:|---:|---:|---:|---:|
| Jet 0.9.0 | 4.2 ms | 16 ms | 25 ms | 26 ms | 31 ms |
| Another Quick Switcher | 21 ms | 21 ms | 26 ms | 28 ms | 9.7 ms |
| Obsidian Quick Switcher | 27 ms | 27 ms | 30 ms | 37 ms | 13 ms |
| Quick Switcher++ | 28 ms | 28 ms | 32 ms | 33 ms | 14 ms |
| Obsidian Search | 14 ms | 96 ms | 1.6 s | 2.2 s | 4.1 s |
| Omnisearch | 208 ms | 212 ms | 326 ms | 334 ms | 328 ms |

#### 1,000 notes (one run)

| Tool | First results | Settled, median | Settled, 95th percentile | Settled, slowest | First search after launch |
|---|---:|---:|---:|---:|---:|
| Jet 0.9.0 | 3.4 ms | 14 ms | 22 ms | 24 ms | 24 ms |
| Another Quick Switcher | 11 ms | 11 ms | 13 ms | 13 ms | 9.0 ms |
| Obsidian Quick Switcher | 7.5 ms | 7.5 ms | 11 ms | 12 ms | 9.7 ms |
| Quick Switcher++ | 8.5 ms | 8.5 ms | 13 ms | 13 ms | 9.5 ms |
| Obsidian Search | 15 ms | 34 ms | 137 ms | 149 ms | 53 ms |
| Omnisearch | 203 ms | 203 ms | 328 ms | 330 ms | 326 ms |

**Reading the table**

- The three quick switchers match names only, so they do less work than Jet or Omnisearch. They are the right comparison for Jet's name matching, and a rough floor for what a list can cost to draw.
- At 1,000 notes the switchers settle slightly faster than Jet (7.5 to 11 ms against 14 ms), because Jet's settled time includes the full-text stage they lack. At 10,000 notes Jet settles first.
- Obsidian Search has no index: it reads the vault's text when you search. That is fast on a small vault and slow on a large one: a 4.1 s first search at 10,000 notes, and a 95th percentile of 1.6 s.
- Omnisearch's first results appear about 200 ms after the last key, and the list does not change after that. Its index took 2.1 s to build for 1,000 notes and 19.9 s for 10,000.
- **0.9.0 against 0.8.0**, paired in the same lab on the same night, alternated, two runs each: settled 15.8 against 14.4 ms (median of 60 searches), first results 4.1 against 3.9 ms, the index 6.2 and 6.9 s against 5.0 and 5.2 s. No search in either had a main-thread task over 50 ms. A first run of the 0.9.0 code had them on 5 to 7 searches in 30 (50 to 114 ms), from the marks under each row; that was fixed before the figures above were taken.

### The search box as an editor

The search box became a one-line CodeMirror editor (it will hold the chips in place). It is made at the first opening and kept for the next ones. It was measured against the input it replaces in paired runs on 23 December 2026:

- the demo vault (239 notes);
- 16 sessions, each in a fresh Obsidian, with both builds in every session in alternating order;
- real keys, sent as the system sends them.

In short:

- opening the window is about 0.6 ms slower, and its first frame about 0.9 ms;
- a key typed is handled about 1 ms faster, and filters that become chips are on screen about 1.8 ms sooner.

That trade was accepted: opening happens once per search, the keys many times.

| Measure (ms, mean of the sessions) | Input | Editor | Change | t |
|---|---:|---:|---:|---:|
| Opening, the command | 12.3 | 12.9 | +0.6 | +3.9 |
| Opening, first frame | 19.6 | 20.5 | +0.9 | +6.3 |
| Opening, the command, 95th percentile | 14.6 | 15.3 | +0.7 | +2.2 |
| First opening after the plugin loads, the command | 30.5 | 33.8 | +3.3 | +1.5 |
| First opening after the plugin loads, first frame | 43.0 | 47.3 | +4.2 | +1.6 |
| Typing words, the key's task | 9.5 | 8.5 | −1.0 | −9.9 |
| Typing words, on screen | 26.3 | 25.9 | −0.4 | −1.4 |
| Typing filters that become chips, the key's task | 10.8 | 9.6 | −1.3 | −12.8 |
| Typing filters that become chips, on screen | 22.0 | 20.2 | −1.8 | −8.2 |
| Pasting a search, the key's task | 14.7 | 14.7 | −0.1 | −0.3 |
| Pasting a search, on screen | 29.3 | 29.8 | +0.4 | +0.7 |
| ⇥ on a scope's name, the key's task | 9.5 | 9.2 | −0.3 | −2.9 |
| ⇥ on a scope's name, on screen | 9.8 | 9.6 | −0.2 | −2.5 |

- **Opening costs about 0.6 ms more (+5%), and its first frame about 0.9 ms more.** A profile of warm openings puts it in two places:
  - focusing the editor is one layout of the window, as the input's `select()` was, 0.14 ms longer;
  - the editor measures itself in the frame after each update, as CodeMirror does. Nothing hides or delays that pass.
- **The same build family, against the previous main** (16 sessions the day before, without the syntax help), was within noise when opening: +0.2 ms (t +0.6) and +0.6 ms to the first frame (t +1.4).
- **The first opening after the plugin loads** is within noise.
  - In cold profiles it costs +0.3 ms: making the editor (0.7 ms), offset elsewhere.
  - No styles are added for it and no code is loaded for it, as Obsidian's note editor already uses the same CodeMirror.
- **A key costs less to handle than in the input**, and the list is on screen as fast or faster.
- **Memory:** the kept box holds 0.02 MB of heap, 7 DOM nodes and 32 listeners.
- **Not measured** with Files on, or at 10,000 notes. In the first three sessions the machine was also busy with other work (load 15), in both builds alike.

### Filters in place

The box reads its own text on every edit and draws the filters as chips where they were typed, with the line under it. It was measured against the box before it (the editor of the section above), in the same kind of paired runs on 24 December 2026: the demo vault, 16 sessions in a fresh Obsidian, both builds in every session in alternating order, real keys. *The key's task* runs from the key to the end of the frame drawn after it; *on screen* until the list is drawn.

| Measure (ms, mean of the sessions) | Before | In place | Change | t |
|---|---:|---:|---:|---:|
| Opening, the command | 14.0 | 14.0 | −0.0 | −0.1 |
| Opening, first frame | 21.0 | 21.0 | +0.1 | +0.3 |
| Typing words, the key's task | 8.6 | 8.7 | +0.1 | +0.7 |
| Typing words, on screen | 26.3 | 26.1 | −0.2 | −0.6 |
| Typing filters that become chips, the key's task | 9.7 | 8.8 | −0.9 | −12.4 |
| Typing filters that become chips, on screen | 20.2 | 13.5 | −6.6 | −46.2 |
| Typing `or` between words (the same search on both), the key's task | 8.0 | 8.2 | +0.2 | +2.7 |
| Typing `or` between words (the same search on both), on screen | 25.4 | 25.4 | +0.0 | +0.1 |
| Typing filters joined by `or`, in brackets, on screen, 95th percentile | 25.7 | 33.8 | +8.0 | +12.3 |
| Pasting a search, on screen | 28.6 | 28.7 | +0.1 | +0.5 |
| ⇥ on a scope's name, on screen | 9.0 | 9.3 | +0.3 | +2.8 |

- **Typing is as fast as before, and filters faster.** While a piece is being typed nothing is asked again (the input searched each of its letters as words), and a filter typed alone after a search lets that search go instead of drawing the recent notes again.
- **What keeps a key cheap:**
  - the chips and marks move with the text when an edit leaves them as they were, and the tint of the piece being typed grows with it, so nothing is drawn again;
  - the line under the box is written in place and laid out and painted on its own;
  - the box keeps its reader between openings;
  - the host makes its filters once, and each key's label is written once.
- **Filters joined by `or` now run as what they say**, so `#recipe or #journal pasta` is a different and larger search than the input ran, where `or` was a word: its slowest keys take more to reach the screen. The same search on both (`or` between words) reaches the screen as fast; its key's task, like ⇥ on a scope's name, takes 0.2–0.3 ms more.

### Scopes in the text

Scopes became pieces of the search's text, read by the box's reader with the filters. Measured against the build before (main) in the same kind of paired runs on 24 December 2026: the demo vault and its 16 scopes, 16 sessions in a fresh Obsidian, both builds in every session in alternating order, real keys. *The key's task* runs from the key's own event time (so the work of Obsidian's key handler counts too) to the end of its task; *on screen* until the list is drawn.

| Measure (ms, mean of the sessions) | Before | In the text | Change | t |
|---|---:|---:|---:|---:|
| Opening, the command | 13.8 | 13.8 | +0.1 | +0.4 |
| Opening, first frame | 21.3 | 21.4 | +0.1 | +0.3 |
| First opening after the load, first frame | 50.8 | 51.0 | +0.2 | +0.1 |
| Typing words, the key's task | 9.35 | 9.35 | −0.00 | −0.0 |
| Typing words, on screen | 27.6 | 27.3 | −0.3 | −0.6 |
| A scope's name and words after it, the key's task | 9.6 | 8.4 | −1.1 | −19.0 |
| A scope's name and words after it, on screen | 24.6 | 23.6 | −1.0 | −3.6 |
| Typing filters, on screen | 15.1 | 15.1 | −0.0 | −0.3 |
| An Auto scope's name and its space, on screen | 20.9 | 19.4 | −1.5 | −10.3 |
| An Auto scope's name and its space, on screen, 95th percentile | 23.6 | 23.8 | +0.2 | +0.4 |
| ⇥ on a scope's name, the key's task | 13.5 | 12.1 | −1.4 | −6.4 |
| ⇥ on a scope's name, on screen | 24.2 | 24.2 | +0.1 | +0.2 |
| ⇥ on two names joined by or, on screen | 20.7 | 19.8 | −0.9 | −7.4 |
| ⇥ on a date's fix (a filter's chip, for comparison), on screen | 43.3 | 43.0 | −0.2 | −0.1 |
| A recent search with two scopes chosen again, on screen | 28.0 | 26.8 | −1.2 | −3.4 |
| A recent search with two scopes chosen again, on screen, 95th percentile | 34.5 | 30.5 | −4.0 | −3.2 |
| Pasting a search with scopes and brackets, on screen | 26.4 | 23.7 | −2.8 | −5.4 |

- **Nothing is slower.** Typing is as fast as before, and a scope's name with words after it faster: the box's reader reads the scopes it already read filters with, where a separate pass read the text again on every key.
- **⇥ reaches the screen as before**, and its own task is 1.4 ms shorter. The chip drawn in the text adds no layout: a Performance trace over 16 presses on each build has 0.14 ms of forced layout per ⇥, against 0.17 ms before. ⇥ on a date's fix, which writes a filter's chip in the same way, takes the same time on both builds.
- **An Auto scope's name is measured in a fresh window each time.** In the build before, a scope that was already on stayed after the box was cleared, and the next name was then read as a word, not as a scope. The Auto chip now draws the scope's recent notes in the key's own task, with no search to wait for.
- The box's reader with 100 scopes reads a 200-character search in 6 to 19 µs (`npm run bench:reader`). The table of names is made once, in about 0.35 ms, when the scopes change. The heap kept after a full collection grew by 0.28 MB.

## Index build

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/bench-index-dark.png">
  <img alt="Bar chart of the index build time inside Obsidian, done once when the plugin is first turned on, Obsidian 1.16.2, January 2027. 15,000 notes Obsidian has already read: Jet 0.10.2 7.46 s, Fast Find 10K 0.3.3 2.80 s. 15,000 notes new to Obsidian: Jet 16.1 s, Fast Find 4.90 s. 10,000 notes new to Obsidian: Jet 11.1 s, Fast Find 3.48 s." src="assets/bench-index-light.png">
</picture>

Jet builds its index once, when it is first turned on, and keeps it: at every start after that it loads the saved index (see [After a restart](#after-a-restart)). The times here are that first build, from the moment the plugin is enabled until every note is searchable, in Obsidian 1.16.2 (January 2027).

A vault **Obsidian has already read** was opened with no plugin on, and the plugin was turned on 3 s after Obsidian had read it all, as when Jet is installed in a vault you already use. A vault **new to Obsidian** is one this profile has never opened, so Obsidian reads every note's metadata at the same time, as on the first start after copying a vault. Obsidian took 8.3 to 8.5 s to read the 15,000 notes.

| | Jet 0.10.2 | Jet 0.10.1 | Fast Find 10K 0.3.3 |
|---|---:|---:|---:|
| 15,000 notes, already read by Obsidian (one launch) | 7.46 s | 7.60 s | 2.80 s |
| 15,000 notes, already read: longest main-thread task of the build | none over 50 ms | none over 50 ms | none over 50 ms |
| 15,000 notes, new to Obsidian: searchable (one launch) | 16.05 s | 9.69 s | 4.90 s |
| 15,000 notes, new to Obsidian: fully done | 16.49 s | 18.74 s | 4.90 s |
| 15,000 notes, new to Obsidian: notes sent to the index again once it was searchable | none | 14,998 | – |
| 15,000 notes, new to Obsidian: longest main-thread task of the build | 100 ms | 90 ms | 98 ms |
| 10,000 notes, new to Obsidian (mean of 4, 4 and 2 launches) | 11.08 s | 6.81 s | 3.48 s |
| 1,000 notes, new to Obsidian (one launch) | 1.17 s | 813 ms | 358 ms |

- **Fast Find builds its index faster:** 2.7 times on a vault Obsidian has already read (2.80 against 7.46 s at 15,000 notes), and 3.2 to 3.3 times on a vault new to Obsidian (3.48 against 11.08 s at 10,000 notes, 4.90 against 16.05 s at 15,000).
- **Jet pays that time once; Fast Find pays most of it at every start.** Fast Find does not save its index: it saves the text of every note in its own database and builds the index again from that text each time Obsidian starts. After a restart at 15,000 notes its index was full after 3.19 s, Jet's after 1.97 s, and by Fast Find's own published figures, a warm start at about 100,000 notes takes 38 s until its index is full.
- **Jet's build does more with each note.** Beside the words as written, it stores the parts of hyphenated and camelCase words, the spellings of umlauts and the forms of Arabic and Hebrew words, splits Chinese, Japanese and Korean text into words, and detects each note's language, so word forms can be matched in the note's own language. It then merges the index and writes it to disk before the build counts as done. Word forms and the typo table are worked out when you search, not in the build.
- **From 0.10.2, Jet's first build waits until Obsidian has finished reading the vault.** While Obsidian reads a vault new to it, it reports every note as changed. Jet 0.10.1 built its index meanwhile, was searchable sooner (9.69 s at 15,000 notes), and then sent 14,998 notes to its index again, until 18.74 s; searches typed during that wait queued behind it. Jet 0.10.2 is searchable later (16.05 s) and done sooner (16.49 s), and sends nothing again.
- **The build itself did not slow:** on a vault Obsidian has already read, 7.46 s against 7.60 s for 0.10.1.
- Jet's build is end to end inside Obsidian, including reading every note. Run alone in Node (below, 0.9.0, 30 November) it takes 5.0 s for 10,000 notes.
- For comparison from November (Obsidian 1.15.1): Omnisearch took 2.1 s for 1,000 notes and 19.9 s for 10,000.

## After a restart

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/bench-restart-dark.png">
  <img alt="Bar chart of the time after Obsidian is started again with the index saved, 15,000 notes, median of three restarts, Obsidian 1.16.2, January 2027, from the page's start. A search answers: Obsidian alone 889 ms, Jet 0.10.2 1.12 s, Fast Find 10K 1.35 s. Index fully ready: Jet 1.97 s, Fast Find 3.19 s." src="assets/bench-restart-light.png">
</picture>

Obsidian was quit and started again on the same profile and vault of 15,000 notes, with the index saved, three times (the table gives the median). The search is opened as soon as the plugin has loaded and `kitchen` is put in the box in one go; Obsidian alone is its Quick Switcher. Times are from the page's start, except the first column, which is from the start command and so includes Electron's own start.

| | Search answers, from the start command | Layout ready | Search answers | Search settled | Index fully ready | From the query to its answer | Rows |
|---|---:|---:|---:|---:|---:|---:|---:|
| Obsidian alone | 1.32 s | 841 ms | 889 ms | 889 ms | – | 26 ms | 20 |
| **Jet 0.10.2** | 1.58 s | 981 ms | 1.12 s | 1.27 s | 1.97 s | 33 ms | 53 |
| Jet 0.10.1 | 1.42 s | 859 ms | 981 ms | 1.13 s | 1.84 s | 20 ms | 53 |
| Fast Find 10K 0.3.3 | 1.77 s | 884 ms | 1.35 s | 1.35 s | 3.19 s | 434 ms | 30 |

- **Jet answers sooner than Fast Find after a restart** (1.12 s from the page's start, against 1.35 s) and its index is full sooner (1.97 s against 3.19 s): it loads the index it saved. Fast Find reads its notes' text back from its own cache and builds its index again at every start; it is searchable from the first notes read, and answered 434 ms after the query was put in.
- **Jet does not slow Obsidian's start.** In this round the layout was ready later with Jet 0.10.2 (981 ms, against 859 ms with 0.10.1 and 841 ms with no plugin), one session each. A second test, at 10,000 notes, ran 6 sessions per build in turn (0.10.2, 0.10.1, no plugin), each with 4 restarts and 4 reloads: the layout was ready at the same time with either Jet (689 against 688 ms on a restart, 535 against 544 ms on a reload, medians), within the spread between sessions of Obsidian alone. Before the layout is ready, Jet runs about 2.5 ms of its own code, almost all of it loading its file.

## Quality: is the right note on top?

Speed is only useful if the right note is there. Two sets of searches were run on the demo vault (239 notes). A search is **found** when the right note is in the top 3.

### 175 generated searches

The searches are generated from the vault itself, with a fixed seed, so every run asks the same questions. There are 25 in each of seven groups:

| Group | What is typed | The right note |
|---|---|---|
| Exact name | A note's title | The note with that title |
| Name with a typo | A title with one letter dropped from one word | The note with that title |
| Start of a name | The first 60% of a title | Any note whose title starts with it |
| One word | A rare word of 5 to 12 letters (in at most 3 notes, and in no title) | Any note whose text holds the whole word |
| Word with a typo | That kind of word with a letter dropped | Any note whose text holds the word |
| Two words | Two words from the same note (each in at most 6 notes) | Any note whose text holds both |
| A phrase | Three words in a row, held by 1 to 3 notes | Any note whose text holds the exact phrase |

Titles are at least 8 characters, words are whole words in the Latin script. File names and queries are compared in the same Unicode form, because macOS stores accented file names in a different form than the one typed (this made every accented note a false miss in a first version of this test, which was thrown away and rerun). Jet was run with search by meaning off. The three quick switchers match names only, so they are scored on the first three groups.

Jet 0.10.2 and Fast Find 10K were run in January 2027, on Obsidian 1.16.2; the other tools in November 2026, on 1.15.1. Jet 0.9.0, run then with them, gave the same 171 with the same four misses.

| Found in the top 3 | Exact name | Name with a typo | Start of a name | One word | Word with a typo | Two words | A phrase | All 175 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Jet 0.10.2** | 25 | 25 | 25 | 25 | 21 | 25 | 25 | **171 (97.7%)** |
| Omnisearch | 25 | 14 | 25 | 25 | 23 | 25 | 25 | 162 (92.6%) |
| Fast Find 10K 0.3.3 | 25 | 25 | 25 | 24 | 1 | 25 | 25 | 150 (85.7%) |
| Smart Connections | 24 | 20 | 25 | 10 | 7 | 14 | 9 | 109 (62.3%) |
| Obsidian Search | 9 | 0 | 10 | 24 | 0 | 25 | 25 | 93 (53.1%) |
| Obsidian Quick Switcher | 25 | 25 | 25 | n/a | n/a | n/a | n/a | 75 of 75 names |
| Quick Switcher++ | 25 | 25 | 25 | n/a | n/a | n/a | n/a | 75 of 75 names |
| Another Quick Switcher | 25 | 23 | 25 | n/a | n/a | n/a | n/a | 73 of 75 names |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/bench-accuracy-dark.png">
  <img alt="Bar chart of searches that found the right note in the top 3, out of 175, held-out set. Jet 0.10.2 171, Omnisearch 162, Fast Find 10K 150, Smart Connections 109, Obsidian Search 93. Jet and Fast Find on Obsidian 1.16.2 in January 2027, the others on 1.15.1 in November 2026." src="assets/bench-accuracy-light.png">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/bench-groups-dark.png">
  <img alt="Grid of how many of 25 searches each tool found in the top 3, for each of seven groups. Jet 0.10.2 finds 25 in six groups and 21 for a word with a typo. Omnisearch finds 14 misspelled names. Fast Find 10K finds 25 in five groups, 24 single words and 1 word with a typo. Jet and Fast Find on Obsidian 1.16.2, the others on 1.15.1." src="assets/bench-groups-light.png">
</picture>

**Two sets, and why the table shows the second.** The generator takes a seed. The first set (seed 7) was used while Jet's ranking was being fixed: it exposed four misses, which led to three ranking fixes (listed in the changelog), and Jet then scored 175 of 175 on it. Because the fixes were made by looking at that set, it proves little. The table above is a second set (seed 11), run after the fixes, 159 of whose 175 searches are different from the first. Every tool was run on it, none of them tuned to it. On the first set, before the fixes, Jet scored 171 and Omnisearch 167. In January, on the first set, Jet 0.10.2 scored 175, Jet 0.10.1 174 (it missed `Recipe ideas` typed as a name with a typo) and Fast Find 10K 151.

- **Jet missed four searches**, all a word with a typo: `seeting`, `gramar`, `planly` and `hanful`. For `seeting` (meant `setting`) and `gramar` (meant `grammar`) other notes hold words just as close (`meeting`, and names about languages), and Omnisearch misses both as well. `planly` (meant `plainly`) is a real miss: Jet reads the "-ly" as an ending of `plan` and lists the plan notes, while Omnisearch goes straight to the one note that has the word. A fix that handled it broke two other searches, so it is not in. `hanful` (meant `handful`) is new in 0.9.0: its English stem `han` is a word in a Spanish note, and a row found by a form of the word puts the near spellings (`handful`) out of the list.
- **Omnisearch missed eleven misspelled titles** (for example `Biler service` and `Doker Compose stack`), and two words with a typo. It is level with Jet on words in the text (98 of 100 against 96).
- **Fast Find 10K missed 24 of the 25 words with a typo** (23 of 25 on the first set), and one single word in each set (`writer` was seventh, `trips` fifth). It forgives typos in titles, aliases and headings, not in a note's text (see [How Fast Find 10K differs](#how-fast-find-10k-differs)), and these words are in no title. It found every misspelled name.
- **Smart Connections** ranks pieces of notes by meaning, so it is weak on exact words, typos and phrases. It was read through its own lookup function, because it has no typed-search window in this version.
- **Obsidian Search** matches the exact text you type, so a typo finds nothing, by design.
- **The set favours typo handling** (50 of 175 searches have a typo), it is generated rather than picked, and it runs on a small, invented vault. It is a demonstration of how each tool behaves, not a ranking for your vault.

Run it yourself with `--modes quality-auto`, and `--seed 11` for the second set (see below).

### Word forms and other scripts

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/bench-languages-dark.png">
  <img alt="Bar chart of the right note ranked first, out of 30 searches for 15 invented notes in 8 languages among 15,000 notes, Obsidian 1.16.2, January 2027. Jet 0.10.2 28 of 30, Fast Find 10K 13 of 30." src="assets/bench-languages-light.png">
</picture>

The generated searches are all in the Latin script and never ask for another form of a word. This check does: 15 short invented notes, in English, German, French, Spanish, Chinese, Japanese, Arabic and Russian, were added to the 15,000-note vault, and each was searched for twice, with a form of one of its words (a plural, a tense, a case, a word without its article or accents) and with the word as the note has it. Chinese and Japanese are searched for a word inside a sentence written without spaces. A search counts when the note is ranked first. Jet 0.10.2 and Fast Find 10K 0.3.3, January 2027, Obsidian 1.16.2; the other tools were not run on it.

| Language | Typed | What is tested | Jet 0.10.2 | Fast Find 10K |
|---|---|---|---|---|
| English | `hibernating` | `-ing` for `-es` | first | nothing found |
| English | `hibernates` | as written | first | first |
| English | `quarry` | singular for the `-ies` plural | first | nothing found |
| English | `quarries` | as written | first | first |
| English | `glazing` | `-ing` for `-ed` | first | nothing found |
| English | `glazed` | as written | first | first |
| German | `Wanderungen` | plural for the singular | first | nothing found |
| German | `Wanderung` | as written | first | first |
| German | `Fahrräder` | plural with an umlaut | first | nothing found |
| German | `Fahrrad` | as written | first | first |
| French | `manger` | infinitive for the imperfect | not in 50 rows | not in 30 rows |
| French | `mangeaient` | as written | first | not in 30 rows |
| French | `chevaux` | `-aux` plural | not in 2 rows | nothing found |
| French | `cheval` | as written | first | first |
| Spanish | `canción` | singular, with an accent | first | first |
| Spanish | `canciones` | as written | first | first |
| Spanish | `caminar` | infinitive for the imperfect | first | nothing found |
| Spanish | `caminábamos` | as written | first | first |
| Accents | `acai` | typed without the accents | first | first |
| Accents | `açaí` | as written | first | first |
| Accents | `piñata` | typed with an accent the note lacks | first | not in 30 rows |
| Accents | `pinata` | as written | first | not in 30 rows |
| Chinese | `图书馆` | a word inside a sentence | first | nothing found |
| Chinese | `散步` | a 2-character word inside a sentence | first | nothing found |
| Japanese | `温泉` | a kanji word inside a sentence | first | nothing found |
| Japanese | `ハンモック` | a katakana word inside a sentence | first | nothing found |
| Arabic | `مكتبة` | without the article | first | nothing found |
| Arabic | `المكتبة` | as written | first | first |
| Russian | `набережная` | nominative for a case form | first | nothing found |
| Russian | `набережной` | as written | first | first |
| **Ranked first** | | | **28 of 30** | **13 of 30** |

- **Jet missed two French forms:** `manger` for a note that has `mangeaient`, and `chevaux` for `cheval`. Jet 0.10.1 gave the same 28 in an earlier run.
- **Fast Find 10K found 1 of the 11 word forms** (`canción`) and none of the four Chinese and Japanese words. It has no word forms and splits no Chinese or Japanese text into words (see below). It also did not rank `mangeaient` or `pinata` in its first 30 rows when typed as written.
- The 15 notes are short and invented, and each case is one search: this shows what each tool does with a form or a script, not a score for a real vault.

### Words typed in order

The tables above type the phrase group in quotes, so they cannot show whether Jet puts the right note first when you type several words **without** quotes. Jet lifts notes where the typed words sit side by side, in that order (a score multiplier of 1.5 on the first 20 hits, never above a note that matched more of the words). This measurement is Jet's engine alone, in Node, on the demo vault; the other tools were not run on it. It uses the same generator as above over 20 seeds (25 searches per group, so 500 per group), with the phrase group typed without quotes.

| Group (500 searches each) | Right note in the top 3, without the boost | With the boost |
|---|---:|---:|
| Exact name, name with a typo, start of a name | 92.8%, 91.4%, 93.6% | unchanged |
| One word, word with a typo | 86.0%, 81.6% | unchanged |
| Two words from one note | 95.0% | unchanged |
| **Three words in a row, typed without quotes** | **79.4%** (first place 55.2%) | **88.6%** (first place 68.8%) |

The first result changed for 73 of 3,500 searches, and every group that does not hold words in order is identical. A second set picks two or three words that sit side by side in a note where at least four notes hold all the words and some hold them in order: the right note is in the top 3 for 61.1% of 373 pairs without the boost and 80.4% with it, and for 77.8% of 63 triples without it and 90.5% with it. Typing the same pairs the other way round changed the first result for 3 of 373.

The boost reads the text of 20 notes, so it costs time: 0.3 ms per search with the texts in memory. In Obsidian, paired runs of two builds (with and without it, alternated, 30 searches per query, 239 and 10,000 notes) moved the median time for the result list to settle for two-word searches from 10.9 to 11.4 ms and from 12.6 to 12.7 ms, one-word searches did not move, and no task over 50 ms appeared. A first version of this idea was tried earlier on 42 hand-picked searches of one real vault and scored 39 against 40 without it, so it was left out; that set holds too few searches that depend on order to tell.

Run it with `npm run bench:order -- demo-vault`.

### 16 hand-written searches


The same tools were also given 16 hand-written searches on the demo vault. A search is **found** when the right note is in the top 3. For the questions and the word lookups, "the right note" is any note that contains the answer (for example, every note that holds `2,340` for the price question).

The searches were written to show what each kind of tool is for: names, typos, initials, aliases, accents, Arabic, Japanese, exact words, a phrase, a typo inside the text, and three questions asked in other words. They were chosen from what Jet's guide demonstrates plus cases that suit the other tools (exact names, prefixes, phrases), so this favours the tools that handle many cases. It is a demonstration on a small, invented vault, not a ranking for yours. The searches are in `queries.mjs` if you want to change them.

The quick switchers match names, so the searches that need a note's text are marked n/a for them.

| Case | Jet, meaning on | Jet | Omnisearch | Smart Connections | Obsidian Search | Obsidian Quick Switcher | Quick Switcher++ | Another Quick Switcher |
|---|---|---|---|---|---|---|---|---|
| kitchn renovaton | found, rank 1 | found, rank 1 | found, rank 1 | found, rank 2 | no | found, rank 1 | found, rank 1 | found, rank 1 |
| gaspacho andaluz | found, rank 1 | found, rank 1 | found, rank 1 | found, rank 1 | no | no | no | no |
| jtrip | found, rank 1 | found, rank 1 | no | found, rank 3 | no | found, rank 1 | found, rank 1 | found, rank 1 |
| TLK | found, rank 1 | found, rank 1 | found, rank 1 | no | found, rank 1 | found, rank 1 | found, rank 1 | found, rank 1 |
| pasteis de nata | found, rank 1 | found, rank 1 | found, rank 1 | found, rank 1 | no | found, rank 1 | found, rank 1 | no |
| شوربة | found, rank 1 | found, rank 1 | found, rank 1 | found, rank 1 | found, rank 3 | found, rank 1 | found, rank 1 | found, rank 1 |
| 味噌汁 | found, rank 1 | found, rank 1 | found, rank 1 | 7 | 4 | found, rank 1 | found, rank 1 | found, rank 1 |
| Monthly budget | found, rank 1 | found, rank 1 | found, rank 1 | found, rank 1 | 7 | found, rank 1 | found, rank 1 | found, rank 1 |
| rotten joi | found, rank 1 | found, rank 1 | found, rank 1 | found, rank 1 | no | found, rank 1 | found, rank 1 | found, rank 1 |
| calacatta | found, rank 1 | found, rank 1 | found, rank 1 | found, rank 1 | found, rank 1 | n/a | n/a | n/a |
| ladybird larva | found, rank 1 | found, rank 1 | found, rank 1 | found, rank 1 | found, rank 1 | n/a | n/a | n/a |
| "first thursday" | found, rank 1 | found, rank 1 | found, rank 2 | no | found, rank 1 | n/a | n/a | n/a |
| restik backup | found, rank 1 | found, rank 1 | found, rank 1 | found, rank 1 | no | n/a | n/a | n/a |
| how do I stop my basil dying | found, rank 1 | 10 | no | found, rank 1 | no | n/a | n/a | n/a |
| keeping plants alive when it gets cold outside | found, rank 1 | found, rank 1 | no | found, rank 1 | no | n/a | n/a | n/a |
| how much was the quartz countertop? | found, rank 1 | found, rank 1 | found, rank 1 | found, rank 1 | no | n/a | n/a | n/a |
| **Found in the top 3** | 16 of 16 | 15 of 16 | 13 of 16 | 13 of 16 | 5 of 16 | 8 of 9 | 8 of 9 | 7 of 9 |

A number is the position of the right note when it was not in the top 3. "no" means it was not in the first ten (or the tool returned nothing).

- **Omnisearch missed `jtrip`**: it does not match the initials of a name.
- **Smart Connections** ranks pieces of notes by meaning, so it did well on the questions and poorly on `TLK` (an alias) and on a quoted phrase. It was read through its own lookup function, because it has no typed-search window in this version, so its time on screen is not compared.
- **Jet without search by meaning** put the right note tenth for "how do I stop my basil dying". With the optional model on, it was first.
- **Obsidian Search** matches the exact text you type, so typos and initials find nothing, by design.

## Memory

### Jet and Fast Find 10K (January 2027, Obsidian 1.16.2)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/bench-memory-dark.png">
  <img alt="Bar chart of the memory of every Obsidian process, after a restart with the index saved and one search, mean of 2 launches, Obsidian 1.16.2, January 2027. 10,000 notes: Obsidian alone 647 MB, with Jet 0.10.2 699 MB (+52 MB), with Fast Find 10K 0.3.3 1,050 MB (+403 MB). 15,000 notes: Obsidian alone 753 MB, with Jet 780 MB (+27 MB), with Fast Find 1,300 MB (+547 MB)." src="assets/bench-memory-light.png">
</picture>

Obsidian was started again with the index saved, one search was typed (Obsidian alone: nothing was opened), and the garbage was collected. Each process was then measured: the macOS physical footprint, which counts the tools' workers and WebAssembly memory. The workers run inside the window process. Two launches per row, each with a fresh profile and a fresh copy of the vault; the two launches of each row agreed within 12 MB.

| Notes | | Every process | Added | Window process | Graphics process | Main process | JS heap of the page |
|---:|---|---:|---:|---:|---:|---:|---:|
| 10,000 | Obsidian alone | 647 MB | – | 362 MB | 201 MB | 78 MB | 120 MB |
| 10,000 | **Obsidian + Jet 0.10.2** | 699 MB | **+52 MB** | 362 MB | 266 MB | 64 MB | 156 MB |
| 10,000 | Obsidian + Fast Find 10K 0.3.3 | 1,050 MB | +403 MB | 663 MB | 295 MB | 85 MB | 127 MB |
| 15,000 | Obsidian alone | 753 MB | – | 461 MB | 201 MB | 85 MB | 159 MB |
| 15,000 | **Obsidian + Jet 0.10.2** | 780 MB | **+27 MB** | 445 MB | 268 MB | 61 MB | 223 MB |
| 15,000 | Obsidian + Fast Find 10K 0.3.3 | 1,300 MB | +547 MB | 895 MB | 295 MB | 104 MB | 169 MB |

- **Jet adds about 50 MB to Obsidian; Fast Find 10K adds 400 to 550 MB.** Jet uses 350 to 520 MB less.
- **Fast Find's memory is in the window process** (+300 MB at 10,000 notes, +434 MB at 15,000), where its engine keeps its index and the text of every note.
- **Jet's is mostly drawing its window** (the graphics process, about +66 MB). Its window process stays level with Obsidian alone's, though the JS heap of the page grows with the vault (+36 MB at 10,000 notes, +64 MB at 15,000). Read Jet's lower figure at 15,000 notes as about the same, not as less: it is within the way Obsidian's own processes move between launches.
- The same test with Obsidian's Quick Switcher doing the search gave the same totals as Obsidian with nothing opened (652 and 754 MB).

### With the other tools (November 2026, Obsidian 1.15.1)

Memory was measured in two more ways in November, neither a clean comparison.

- **Jet's engine** (0.9.0) in a fresh Node process, loading a saved index: 10 MB for 1,000 notes, 23 MB for 10,000, and about 89 MB for 50,000. This is an upper bound: it includes the file buffer.
- **In Obsidian**, relaunched with every index already saved, after one search and a garbage collection. Memory of the whole app moves by about 40 MB from one launch to the next (Obsidian's own caches), which is more than most differences between tools. The JavaScript heap of the page is steadier:

| JS heap of the page | 1,000 notes | 10,000 notes |
|---|---:|---:|
| Obsidian Quick Switcher (the baseline) | 26 MB | 113 MB |
| Quick Switcher++ | 27 MB | 115 MB |
| Another Quick Switcher | 27 MB | 117 MB |
| Obsidian Search | 35 MB | 144 MB |
| Jet 0.9.0 (page only) | 29 MB | 157 MB |
| Omnisearch | 46 MB | 281 MB |

Jet's index lives in a worker, whose heap cannot be read from outside, so Jet's row shows the page only (the January footprint above counts it). Omnisearch's index is in the page: 168 MB over the baseline at 10,000 notes.

## What's new: what it costs

What's new carries every release's text from the changelog in `main.js`, so the file Obsidian reads at every start grew: from 1,141,950 to 1,166,837 bytes (+25 KB, 2.2%), of which about 18 KB is the text, kept as one string until the window opens. Measured in the demo lab (239 notes, Obsidian 1.13.7, Electron 43) against the build before it, in 8 sessions, each a fresh Obsidian for every load in the order A B B A or B A A B; the t is paired over the sessions, and the 95th percentile is over every value of that build.

The pages, the kind labels and the reference's annotated stills add 10,374 bytes to `main.js` (1,254,474 to 1,264,848, +0.8%), nearly all of it the stills' numbered lists, read from the reference when the plugin is built. Each page's own text (a lead and its points), the stills' parts to point at in place of their lists, and the page drawn as a scroll of full-width files add 15,323 bytes more (1,265,098 to 1,280,421, +1.2%): the text What's new carries is about 45 KB now, still one string until the window opens. The stills themselves are downloaded, not carried: 442 KB for the eight. The grouping into pages runs when the window opens, and nothing of a still's parts runs before one is pointed at.

Against the build before them (the pages and labels alone), in the demo lab (239 notes): 8 sessions, each a fresh Obsidian for every load in the order A B B A or B A A B, then 8 rounds in one running Obsidian with the two builds loaded in turn. The t is paired over the sessions or rounds.

| Measure | Before (ms) | Now (ms) | Δ mean | paired t |
|---|---:|---:|---:|---:|
| Obsidian start, layout ready | 308.12 | 314.14 | +6.02 | +0.43 |
| Obsidian start, Jet loaded | 236.94 | 241.05 | +4.11 | +0.38 |
| Turning Jet on | 19.36 | 19.09 | −0.27 | −1.47 |
| Opening Jet's window, in one running Obsidian | 21.36 | 21.61 | +0.26 | +0.86 |
| Keystroke to paint | 25.86 | 25.97 | +0.12 | +0.45 |
| Keystroke handler | 2.68 | 2.70 | +0.02 | +0.90 |
| Opening What's new | 9.90 | 10.14 | +0.24 | +1.25 |
| A page with two recordings, to its first frame | 9.07 | 8.36 | −0.71 | −3.12 |
| The same page, to the frame after its first recording is a video | 12.03 | 15.78 | +3.75 | +7.12 |

Nothing in Jet's window or at start is a cost: every difference is within what the runs cannot tell from zero (|t| < 2). Opening Jet's window came out +0.76 ms (t 2.19) in the fresh-launch sessions, with no change to what it runs; the new styles swapped in place 32 times measured −0.07 ms (t −0.39), and the two builds loaded in turn in one Obsidian +0.26 ms (t 0.86), so it is the launches' noise. A page of What's new shows sooner, because a recording becomes a video only once it is in sight: its still stands for it until the page reports it, about 4 ms later, and a recording below the fold is not decoded at all.

| Measure | Before (ms) | With What's new (ms) | Δ mean | 95% CI of Δ | paired t | 95th percentile before | 95th percentile after |
|---|---:|---:|---:|---:|---:|---:|---:|
| Obsidian start, until the workspace is ready | 331.9 | 324.6 | −7.3 | −13.1 to −1.4 | −2.95 | 357.5 | 337.4 |
| Obsidian start, until Jet is loaded | 249.5 | 242.5 | −7.0 | −11.9 to −2.2 | −3.41 | 263.8 | 254.5 |
| Turning Jet on (read main.js, evaluate it, onload) | 17.09 | 17.31 | +0.21 | −0.28 to +0.70 | +1.02 | 21.7 | 21.0 |
| Opening Jet's window | 22.66 | 22.52 | −0.14 | −0.65 to +0.37 | −0.65 | 54.6 | 54.9 |
| A keystroke, until it is on screen | 24.85 | 25.23 | +0.38 | −0.06 to +0.82 | +2.02 | 45.9 | 45.9 |
| A keystroke's handler | 2.06 | 2.07 | +0.01 | −0.01 to +0.04 | +1.17 | 3.4 | 3.5 |

None of it is a cost. Turning Jet on, which reads and evaluates the larger file, is the same within 0.5 ms. Obsidian's start came out 7 ms quicker with the larger file, which the change cannot cause (it only adds bytes): the order of the launches moves this lab's start by that much. The window and typing do not run any of What's new's code.

### The row after an update

The whole of What's new (the window, its recordings and the row) against the build before it (main with the one-line editor box), in 16 sessions, each a fresh Obsidian for every load. Three builds took turns in each session, in an order reversed every other session: the build before What's new, What's new with its row hidden (this version seen), and What's new with its row offered, as after an update. The row was on screen in every window the last opened (10 of 10 per load, and while typing) and in none of the others'. The t is paired over the sessions, and the 95th percentile is over every value of that build.

| Measure | Before (ms) | Row hidden (ms) | Δ, t | Row offered (ms) | Δ, t | 95th percentile before / hidden / offered |
|---|---:|---:|---:|---:|---:|---:|
| Obsidian start, until the workspace is ready | 306.8 | 306.0 | −0.9, −0.43 | 303.4 | −3.5, −1.36 | 318.7 / 320.4 / 324.6 |
| Obsidian start, until Jet is loaded | 234.4 | 232.2 | −2.3, −1.39 | 229.4 | −5.1, −2.11 | 246.4 / 246.5 / 248.8 |
| Turning Jet on (read main.js, evaluate it, onload) | 17.64 | 17.65 | +0.01, +0.06 | 17.83 | +0.19, +2.31 | 19.0 / 19.0 / 19.1 |
| Opening Jet's window | 21.44 | 21.24 | −0.20, −1.08 | 21.63 | +0.19, +1.72 | 55.1 / 55.3 / 56.4 |
| A keystroke, until it is on screen | 25.56 | 25.48 | −0.08, −0.53 | 25.54 | −0.02, −0.12 | 47.4 / 47.1 / 47.3 |
| A keystroke's handler | 2.59 | 2.58 | −0.01, −0.23 | 2.57 | −0.02, −0.76 | 4.0 / 4.0 / 4.0 |

With the row hidden, which is every window but those between an update and opening What's new, nothing is a cost: every difference is within what the sessions cannot tell from zero (|t| < 2). With the row offered:
- Typing is the same.
- Turning Jet on reads +0.19 ms (t 2.31), but it is the same build as the row hidden, which reads +0.01 ms, and the row is not looked at until a window opens: the order of the loads, not the row.
- Opening Jet's window was +0.19 ms against the build before (t 1.72) and +0.39 ms against the row hidden (t 2.73).

A profile of the opens found where: drawing the row took 0.13 ms, and the style pass about 0.17 ms more, with more passes. Most of both was its two icons: each was an SVG whose paths are matched against every `svg` and `path` rule of Obsidian and its theme. The row now draws them in its own styles (a mask each, in the text's colour), with no SVG. The row offered against hidden, the same build, in 16 sessions (order A B B A or B A A B):

| Measure | Row hidden (ms) | Row offered (ms) | Δ mean | paired t |
|---|---:|---:|---:|---:|
| Obsidian start, until the workspace is ready | 289.8 | 287.2 | −2.6 | −0.72 |
| Obsidian start, until Jet is loaded | 219.7 | 217.5 | −2.2 | −0.77 |
| Turning Jet on | 18.21 | 18.35 | +0.13 | +1.05 |
| Opening Jet's window | 22.84 | 22.86 | +0.02 | +0.14 |
| A keystroke, until it is on screen | 26.28 | 26.16 | −0.11 | −0.72 |
| A keystroke's handler | 2.55 | 2.52 | −0.02 | −2.43 |

Opening the window costs nothing with the row offered now (+0.02 ms, t 0.14). The keystroke handler's t is past 2 the other way: 0.02 ms quicker with the row, which the row cannot cause.

Three changes keep it all at nothing:
- Every style of the What's new window and the row is keyed on their own classes, so none is checked against Jet's window as it draws a search.
- Jet's window is built exactly as before unless the row is offered: the column that holds the row and the list exists only then.
- The row's icons are drawn by its own styles, with no SVG nodes.

## Files: search inside PDFs, Office files, scans and images

Files is new in 0.9.0 and off by default. In Obsidian, the other way to search inside such files is Omnisearch with its companion plugin Text Extractor, which reads PDFs, images and Office files for it. Obsidian Search looks inside notes and canvases only, and finds other files by their name: typed with words from inside the PDFs, Word and Excel files below, it listed nothing for any of 90 searches (the same window found the notes for words from notes).

Both tools were measured with the same harness, Mac and Obsidian as above, each in a fresh Obsidian with only its own plugins: Omnisearch 1.32.0 with Text Extractor 0.7.0 (the latest releases) on 1 December 2026, with one other Obsidian window open and idle, and Jet on the final code of version 0.9.0 on 6 December.

### What each tool reads

| | Jet, Files on | Omnisearch with Text Extractor | Obsidian Search |
|---|---|---|---|
| Turned on | Files is off by default. Turning it on shows the files it found and an estimate of the time | PDFs, images and Office files are each off by default in Omnisearch, and need the second plugin | Always on |
| PDF | Jet's own reader | `pdf-extract` 0.10 (a Rust library built to WebAssembly) | Name only |
| Word, Excel | `docx` and `xlsx`, with their macro and template forms | `docx` (mammoth 1.11), `xlsx` (SheetJS 0.20.1) | Name only |
| PowerPoint, OpenDocument, EPUB, HTML, RTF, mail, subtitles, notebooks | Yes | No | Name only |
| Older Office files (`doc`, `xls`, `ppt`, `msg`, `mobi`, iWork) | Built in, off by default | No | Name only |
| Scanned PDFs | Read from the page pictures (Tesseract built to WebAssembly), with "Search text in scans and images" on | No: a PDF is never read from its pictures | No |
| Images | Read on the computer (PP-OCR, on the graphics card when it can), after a quick check for any text | Read on the computer (tesseract.js 3.0.3), or by macOS when you turn that on | No |
| Languages for scans and images | 35, English by default, among them Chinese, Japanese, Korean, Arabic, Hebrew and Indic scripts | Tesseract's list, English by default | No |
| A hit | A page (or a sheet, a slide): "page 3 of 12", and the file's other pages with the words under its row | A file; a PDF's row knows the page | A file |
| Opens at the page | PDFs | PDFs | No |
| Where the text is kept | Jet's own database, outside the vault | One JSON file per file inside the vault (`.obsidian/plugins/text-extractor/cache`, so it syncs), and Omnisearch's index in its database | Not kept |
| Where the work runs | The index and the readers in workers; the window only draws | Reading in workers; the index on the window's own thread | The window's own thread |
| Limits | Files over 200 MB are skipped (a setting); each file has a time, page and output budget, and a reader that stalls is stopped | 120 s per file; no size limit | None |
| Files stored online only (iCloud, macOS) | Not read until they are on the computer, so not downloaded | Read, so downloaded | Not read |
| Network | Only to download the packs for scans and images, after you confirm | The language data for images, downloaded when first needed | None |

### The test

- **The vault:** the demo vault (239 notes and 20 files) and 1,174 real files from Jet's test corpus of public documents, 1.1 GB: 600 PDFs with text (in more than 40 languages), 119 Word files, 124 Excel files, 51 scanned PDFs of up to 30 pages, and 280 images (60 screenshots, 90 photos of whiteboards, receipts and signs, 90 scanned pages, 40 photos with no text). These are kinds both tools read. They were picked at random with a fixed seed, at most 40 from any one folder of the corpus. Their licences are not all known, so they are not published.
- **Settings:** Jet at its defaults, with Files on and "Search text in scans and images" on, its packs already downloaded. Files was turned on once the notes were indexed, as its confirm does. Omnisearch at its defaults with PDF, image and Office indexing on, and Text Extractor at its defaults. Omnisearch was turned on once Text Extractor had loaded: turned on at the same moment, it lists the vault before Text Extractor is there and leaves every PDF, image and Office file out.
- **The build:** from the moment the tool starts reading files until every file is searchable. While it runs, 20 note searches are typed, 3 s apart, and every main-thread task over 50 ms is recorded.
- **Found:** once every file is searchable, 80 searches each for the PDFs with text, the Word files and the Excel files, typed with real key presses. Each is 1, 2 or 3 words, in turn, from one page of one file: whole words of 4 to 24 letters in the Latin, Cyrillic or Greek alphabet, held by at most 3 files of the set and by no note. The page's text comes from neither tool: `pdftotext` (poppler 26.08) for the PDFs, the file's own XML for Word and Excel. A search is found when a file that holds all its words is among the first 10 files listed. Notes in the list are not counted, so both tools are judged on their files (Jet lists files in their own block under the notes, Omnisearch in one list with them).
- **Not scored: the scans and the images.** No transcription of these files was at hand, and the text of a third OCR engine would favour the tool that reads like it. They count in the build time, the freezes and the memory.
- **Runs:** Omnisearch three times, Jet twice, and Jet twice more with scans and images off.

### Found

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/files-found-dark.png">
  <img alt="Bar chart of searches that found the right file among the first 10 files listed, 80 per kind. Text PDFs: Jet 79, Omnisearch 73. Word: 80 and 80. Excel: 80 and 80." src="assets/files-found-light.png">
</picture>

| Right file listed | Text PDFs, top 10 | Text PDFs, first | Word, top 10 | Word, first | Excel, top 10 | Excel, first |
|---|---:|---:|---:|---:|---:|---:|
| **Jet** | 79 of 80 | 78 | 80 of 80 | 80 | 80 of 80 | 80 |
| Omnisearch with Text Extractor | 73 of 80 | 70 | 80 of 80 | 80 | 80 of 80 | 79 |

Every run gave the same answers. Jet's one miss is a word that `pdftotext` itself splits wrongly in that PDF, and Omnisearch misses it too. Of Omnisearch's other six misses (two searches in Cyrillic, one in Greek and three in the Latin alphabet), five listed no file at all and one listed four other files. In two searches of each run, Jet listed a note above the right file, in the notes above its Files block. Word and Excel are a tie: both read them fully here.

### The build

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/files-build-dark.png">
  <img alt="Bar chart of the time until every file is searchable. Jet: the text of PDFs and Office files in 1.4 minutes, scans and images too in 13.5 minutes. Omnisearch: never, its window crashed after about 5 minutes; started again, 1.3 minutes." src="assets/files-build-light.png">
</picture>

- **Jet** made the files searchable as it read them, one at a time at its default speed: the first after 0.8 s, the text of every PDF and Office file after 91 and 81 s, and the 1,579 scanned pages and images after 13.6 and 13.5 minutes. With scans and images off, the text took 104 and 106 s. Notes were searchable throughout.
- **Omnisearch's window crashed in all three of its first builds,** 299 to 306 s after it started. It reads every file before it indexes any, notes included: Text Extractor had read them all after 3.7 minutes, and the window crashed while Omnisearch added that text to its index (at least 400, 1,090 and 1,410 of 1,427 documents in). Until then, each of the 40 note searches typed in the two runs that recorded them returned nothing.
- **Started again on the same vault,** as a person would after a crash, Omnisearch found the text Text Extractor had kept and finished in 75 and 77 s from the window's start. The figures for found, speed and memory are from these two runs.

### The window while files are read, and after

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/files-speed-dark.png">
  <img alt="Bar chart. Longest main-thread freeze while the files are read: Jet 90 ms, Omnisearch 9.9 s. Time until the results settle, all searches typed with the files indexed, median: Jet 15 ms, Omnisearch 220 ms; 95th percentile: Jet 22 ms, Omnisearch 376 ms." src="assets/files-speed-light.png">
</picture>

| | Jet | Omnisearch with Text Extractor |
|---|---:|---:|
| Longest main-thread task during the build | 85 and 94 ms (one task over 50 ms) | 10.1 and 9.7 s, started again (8 tasks over 1 s, 71 and 69 s blocked in all) |
| Note searches typed during the build, settled, median | 17 ms | nothing listed in the first builds; 954 and 691 ms started again |
| Note searches typed during the build, slowest | 121 and 608 ms | 18.4 and 2.1 s, started again |
| Note searches with the files indexed (30), settled, median | 19 and 21 ms | 222 ms |
| Note searches with the files indexed, 95th percentile | 35 and 34 ms | 381 and 368 ms |
| File searches (240), settled, median and 95th percentile | 14 and 19 ms | 220 and 376 ms |
| Longest main-thread task while typing, files indexed | none over 50 ms | 1.2 s |

The settled times are measured as in the notes comparison above (one key every 110 ms, until the result list stops changing). The note searches right after the build vary from run to run: the runs of 1 December gave a 95th percentile of 29 ms; the evening of these runs, alternated with 60 searches each, the code of version 0.9.0 before its last memory changes gave 29 and 32 ms, and the final code 32 and 36 ms. The chart pools the note and file searches typed with the files indexed (270 in each run): Jet settled in a median 15 ms and 22 ms at the 95th percentile, Omnisearch in 220 and 376 ms. Omnisearch's 220 ms with files is about what it takes with notes alone (203 to 212 ms); four in five of its typed searches with the files indexed had a main-thread task over 50 ms (441 of 540).

### Memory and storage

Memory is the macOS footprint of Obsidian's processes, the GPU process included. After the run, its searches and a garbage collection:

| | Jet, scans and images on | Omnisearch with Text Extractor, started again |
|---|---:|---:|
| JavaScript heap of the window | 26 MB | 1,281 MB |
| The window's process, with its workers | 393 MB | 1.5 GB |
| Every Obsidian process | 639 and 648 MB | 1.6 GB |
| Stored | a 42 MB index, outside the vault | 263 MB of text in 1,186 JSON files inside the vault, and Omnisearch's index |

While Jet read, sampled every 2 s (the two runs):

| | The window's process | The GPU process |
|---|---:|---:|
| The text of the PDFs and Office files, median (highest) | 839 and 868 MB (1.1 GB) | 397 and 410 MB (607 MB) |
| The scans and images, median (highest) | 689 and 691 MB (1.26 GB) | 167 and 170 MB (509 MB) |
| While the found searches were typed, after the last picture, median | 559 and 578 MB | 786 and 801 MB |

The GPU process holds the pages the preview draws while the found searches are typed. The code of version 0.9.0 before its last memory changes, sampled the same way the same evening, held 807 and 827 MB there, and 1,148 and 1,165 MB in the window while it read the scans and images.

The OCR worker starts with the first picture and stops 30 s after the last one, and all its memory goes with it. Omnisearch had no pictures to read in these runs (Text Extractor had kept their text); its index is on the window's heap instead, 1.3 GB of it.

**Before the memory fixes**, the same run ended with 3.9 and 4.0 GB in the window and 7.6 GB in every process: the OCR models stayed loaded once they had run, the runtime kept up to 4 GB of spare GPU buffers, a batch of 8 long lines took 2 GB of GPU memory, each batch of the recogniser sent back a score for each of its 18,000 characters, the files worker kept every piece of its index it had merged away, and the preview kept each drawn PDF page on the GPU until a garbage collection. With scans and images off, that build ended with 750 MB in the window; after the fixes, 519 and 523 MB, and with the last memory changes, 390 and 394 MB.

### Jet's readers against the libraries

Before Files was released, Jet's own readers were scored outside Obsidian against the libraries other tools build on, on the whole corpus (27 November 2026, on the reader code of that day; the PDF reader changed after it, in 24 commits, and was not scored again on the whole corpus).

| PDFs (2,880 files) | Jet | pdf.js 6.5.438 | PDFium 159 (pypdfium2 5.15.2) |
|---|---:|---:|---:|
| Words of a transcription found (334 files with one) | 98.3% | 98.0% | 97.7% |
| Searchable words, Latin alphabet (825 files) | 99.4% | 99.1% | 98.3% |
| Searchable words, Arabic script (371) | 89.7% | 80.9% | 86.7% |
| Searchable words, Devanagari (108) | 96.4% | 81.2% | 86.9% |
| Searchable words, Hebrew (61) | 94.8% | 83.2% | 90.2% |
| Searchable words, Chinese, Japanese and Korean (412) | 99.8% | 99.7% | 98.7% |
| 7,628 pages of 200 files, total time | 7.2 s | 17.4 s | 15.5 s (native) |

"Searchable words" are 20 words per file drawn from the words at least two of the engines read (Jet's reader is one of them), and the share each engine holds. Across 348 rows of categories (scripts, languages, producers, sizes), Jet's reader won 168 and tied 180 against pdf.js, won 152 and tied 196 against PDFium, and lost none by the rule used (a difference whose 95% interval excludes zero and is over 0.5 points). Seventeen rows were a point or more behind inside wide intervals; the largest gap is the PDFs whose script could not be told (33 files, 8.5 points behind pdf.js).

For Office files the measure is the share of the words that the engines reading a file agree on (Jet among them): for Word, Jet 100.0% against Apache Tika 3.4.0's 99.9% on the same 120 files, and level with officeparser 8.4.1 (99.9% each on 283 files); for Excel, Jet 98.9% against SheetJS 0.18.5's 97.2% on the same 204 files. Text Extractor uses mammoth and SheetJS 0.20.1; the Word and Excel rows of the found test above are the direct comparison.

### The marks on a drawn PDF page

The preview marks the words on a PDF page from the page's text as PDF.js gives it. Many PDFs give that text in runs of a letter or a few, and the marks are now found in lines rebuilt from those runs (before, a word split between runs was never marked). It was measured against the build before it in paired runs on 23 December 2026:

- the demo vault (239 notes, Files on), with a four-page quote whose text comes in runs of one or a few letters;
- 16 sessions, each in a fresh Obsidian, with both builds in every session in alternating order;
- a search typed by real keys, then Ctrl / ⌘ + Shift + ↓ selecting the PDF, its page drawn (pages 4 and 2, the second with 954 runs), the PDF closed between trials so each drawing opens it.

| Measure (ms, mean of the sessions) | Before | After | Change | t |
|---|---:|---:|---:|---:|
| The page's drawing (open, draw, read its text, mark) | 112.1 | 109.7 | −2.4 | −2.8 |
| The marks found and placed, on the main thread | 0.81 | 0.89 | +0.09 | +3.8 |
| The key to the page on screen | 351.0 | 348.6 | −2.3 | −2.4 |
| The first drawing after Obsidian starts | 112.7 | 112.9 | +0.2 | +0.1 |
| Marks on the page | 0 | 2.2 | | |

- **Finding the marks costs 0.09 ms more**: the lines are rebuilt, and the marks are now there to be placed.
- **The drawing did not get slower.** The −2.4 ms is PDF.js's own work, which this change does not touch, so it reads as noise between sessions (some ran with the machine busy, load up to 28).
- No main-thread task over 50 ms in either build.

The words marked are now the ones the row's line marks (whole words, a longer word only for the word still being typed), found with the line's own code over the page. Measured the same way against the build above, on 23 December 2026:

| Measure (ms, mean of the sessions) | Before | After | Change | t |
|---|---:|---:|---:|---:|
| The page's drawing | 117.1 | 116.5 | −0.5 | −0.6 |
| The marks found and placed, on the main thread | 0.99 | 0.86 | −0.13 | −6.4 |
| The key to the page on screen | 356.4 | 355.9 | −0.4 | −0.5 |
| The first drawing after Obsidian starts, its marks | 2.08 | 1.61 | −0.47 | −2.2 |

The marks cost a little less: one pass of the line's pattern over the page takes the place of a search for each word in each line. The drawing did not move.

## The engine on its own

Jet's engine in Node, on notes recombined from the demo vault with a fixed seed. Per keystroke means every prefix of 150 typed queries (1,122 keystrokes). Measured on 30 November 2026, on the code of version 0.9.0, on two machines:

- **Mac:** Apple M3 Pro, 12 cores, 36 GB, macOS 26.6, Node 26.7.0.
- **Windows:** AMD Ryzen 7 7840HS, 8 cores and 16 threads, Windows 11 Pro, Node 26.13.1.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/bench-engine-dark.png">
  <img alt="Bar chart of the typical time per keystroke in the engine alone, on the Mac. Jet 0.051 ms at 1,000 notes and 0.18 ms at 10,000; SQLite FTS5 0.24 ms and 2.0 ms." src="assets/bench-engine-light.png">
</picture>

| Per keystroke | Mac, typical | Mac, 95th percentile | Mac, slowest | Windows, typical | Windows, 95th percentile | Windows, slowest |
|---:|---:|---:|---:|---:|---:|---:|
| 1,000 notes | 0.051 ms | 0.26 ms | 2.0 ms | 0.062 ms | 0.34 ms | 1.7 ms |
| 10,000 notes | 0.18 ms | 1.6 ms | 2.5 ms | 0.30 ms | 2.6 ms | 4.4 ms |
| 50,000 notes | 0.81 ms | 8.2 ms | 21 ms | 1.6 ms | 15 ms | 31 ms |
| SQLite FTS5, 10,000 notes | 2.0 ms | 15 ms | 26 ms | 3.4 ms | 27 ms | 45 ms |

| Index | Text | On disk | Index time, Mac | Index time, Windows | Load, Mac | Load, Windows | Edit to searchable, Mac |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 1,000 notes | 4 MB | 1.7 MB | 0.51 s | 0.61 s | 0.3 ms | 0.4 ms | 2.2 ms |
| 10,000 notes | 41 MB | 15 MB | 5.0 s | 9.9 s | 2.2 ms | 3.9 ms | 0.8 ms |
| 50,000 notes | 202 MB | 72 MB | 28 s | 52 s | 11 ms | 17 ms | 2.5 ms |

Names are matched on a separate, smaller index: typical 0.035 ms at 1,000 notes, 0.26 ms at 10,000 and 1.6 ms at 50,000 on the Mac; 0.031, 0.43 and 3.0 ms on Windows.

The Windows PC is slower in this test, by about 1.7 times per keystroke and twice in index time: each function in a profile of the notes worker took about 1.6 times as long, with no single cause. Both stay well under a frame (16 ms) at 10,000 notes.

**Index time grew in 0.9.0.** Jet now tells each note's languages, so a word form is counted only in notes of its language. In paired runs on the Mac (three each, alternated), the 10,000-note index took 4.8 s against 3.2 s for 0.8.0, and a keystroke 0.17 ms against 0.16 ms (typical) and 1.48 ms against 1.42 ms (95th percentile). The index is built once, in the background, and then kept up to date a note at a time.

**What the FTS5 comparison is.** FTS5 here is SQLite compiled to WebAssembly, used as the inverted index underneath the same analyzer, typo expansion and ranking that Jet uses, so the comparison isolates the index. It is tuned (one contentless table, `detail=column`, no prefix indexes, a capped page cache). It is not a plain `MATCH` query with BM25, which would rank differently and cannot forgive typos. It was run at 1,000 and 10,000 notes only.

## The files engine on its own

The engine that searches files, in Node, on invented text of 10 million words: 986 files of 23,812 pages, cut as long PDFs are (a mean of 24 pages, about 420 words a page). It is built in 10 batches and merged, as Files builds its index.

| 10 million words | Mac | Windows |
|---|---:|---:|
| Build, 10 batches | 1.7 s | 2.6 s |
| Merge | 0.4 s | 1.3 s |
| Index size | 17.9 MiB | 25.6 MiB |
| One common word, 95th percentile | 0.21 ms | 0.70 ms |
| Two words from one page, 95th percentile | 0.83 ms | 1.6 ms |
| Three words from one page, 95th percentile | 0.82 ms | 1.7 ms |
| The start of a word (3 letters), 95th percentile | 3.8 ms | 7.1 ms |
| A word with a typo, 95th percentile | 1.0 ms | 2.7 ms |
| Right file first, words from one page (300 searches) | 100% | 100% |
| Right file in the top 3, words spread over a file (288 searches) | 99.7% | 99.7% |

The Mac column is the final code of version 0.9.0 (6 December, the mean of two runs), whose index keeps its dictionary front-coded; the Windows column is the code of 30 November, before that change, and was not run again.

Inside Obsidian, reading the files takes far longer than indexing them: a PDF is parsed, an Office file unzipped. On the Mac, a test vault of 2,081 files was read in 15.8 s while typing went on, and in 35.3 s on the Windows PC. Text in scans and images is slower still: 535 scanned pages and pictures took 8.5 minutes on Windows with WebGPU, and about 11.5 minutes on the Mac. Both run while the computer is idle, one file at a time while you type. In the comparison with Omnisearch above, at the default speed (one file at a time), the text of 1,174 files took 81 to 91 s, and their 1,579 scanned pages and images about 13.5 minutes.

## What these numbers do not show

- **Two machines.** The in-Obsidian comparisons ran on the Mac only; the engines ran on the Mac and on Windows. Linux was not measured.
- **A synthetic vault.** Recombined demo text is shorter and more repetitive than a real vault, with no very long notes. The files engine runs on invented words.
- **Defaults.** Other settings may change a tool's speed or results. The notes comparison ran with Files off and with Omnisearch reading notes only; the files comparison turned on what each tool needs to read files, and nothing else.
- **One files set.** 1,174 files on one Mac. Omnisearch's crash may depend on how much text the files hold (263 MB here); a smaller vault may not crash it. The found test scores only PDFs with text, Word and Excel, with words picked by rules that favour neither tool; the scans and images had no transcription at hand and are not scored, so this page has no measure of how well either tool reads text in pictures.
- **Two rounds, two Obsidian versions.** The other tools were measured in November on Obsidian 1.15.1 and not again; Jet 0.10.2 and Fast Find 10K in January on 1.16.2. Each table says which.
- **Fast Find 10K up to 15,000 notes.** It was not measured at 100,000 notes, the size it is built for, nor on vaults of its own choosing, nor with its search by meaning (which needs Smart Connections).
- **Thirty searches per run.** The medians repeat well, but the slowest and 95th percentile figures depend on a handful of searches. Rows marked as one launch are one run.
- **Smart Connections' time** is not compared, because it was read through its API.
- **The quality sets are small.** The 175 searches are generated from a 239-note vault, and the 16 hand-written ones were chosen by Jet's author.

If a number is wrong, or a tool is mis-set, please open an issue with the correction. The method is meant to be checked.

## Run it yourself

The in-Obsidian comparison is in [`bench/compare/`](../bench/compare/README.md) and needs Node 22 or newer and Obsidian. It starts its own Obsidian on a profile of its own, with a debugging port, and never touches yours. The engine measurement is `bench/run.spec.ts` (and `bench/mem.spec.ts` for memory). The check of word forms and other scripts is not in the harness: its 30 searches are listed under [Word forms and other scripts](#word-forms-and-other-scripts).

```
# download the other plugins at the versions tested
node bench/compare/fetch.mjs

# speed and accuracy on the demo vault, one fresh Obsidian per tool
node bench/compare/run.mjs --tools jet,omnisearch --vaults n239 --modes speed,quality-auto --seed 11

# speed on a vault of 10,000 notes made from the demo vault
node bench/compare/run.mjs --tools jet,omnisearch --vaults n10000 --modes speed

# Jet and Fast Find 10K: speed, then memory after a relaunch
node bench/compare/run.mjs --tools jet,fast-find --vaults n1000,n10000,n15000 --modes speed,mem

# the index build and a restart (see bench/compare/README.md for the steps around them)
node bench/compare/build-time.mjs fast-find fresh
node bench/compare/restart.mjs fast-find n15000 <vault id> 3

# the engine on its own
npm run bench:engine -- demo-vault 1000,10000,50000 --fts5
npm run bench:mem -- save demo-vault 10000 /tmp/index.bin
npm run bench:mem -- load /tmp/index.bin

# the files engine on its own
node scripts/bench.mjs files

# files in Obsidian: a files set (see bench/compare/README.md), Jet and Omnisearch with Text Extractor
FILES_SET=/path/to/set node bench/compare/run.mjs --tools jet-files,omnisearch-files --vaults files --modes files --per-kind 80
```
