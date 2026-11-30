# Benchmarks

This page explains how Jet was measured, what the numbers do and do not show, and how to run the measurements yourself. Every number in the README comes from here.

There are two kinds of measurement:

1. **In Obsidian, against other tools.** Each tool runs alone in a real Obsidian, is driven with real key presses, and is timed until the result list stops changing on screen. This is what a person feels.
2. **The engine on its own.** Jet's search engine in Node, on public data, with SQLite FTS5 as a reference. This is where the "0.18 ms per keystroke" figures come from. It was measured on a Mac and on a Windows PC.
3. **The files engine on its own.** The engine that searches PDFs, Office files and scans, in Node, on 10 million words of invented text.

## What was tested

| Tool | Version | Why it is here |
|---|---|---|
| Jet | 0.9.0 | The subject |
| Obsidian Search | built in (1.15.1) | Everyone has it |
| Obsidian Quick Switcher | built in (1.15.1) | The name matching Jet replaces |
| Omnisearch | 1.32.0 | The most-installed full-text search plugin (2.1 M downloads) |
| Quick Switcher++ | 6.3.0 | The most-installed switcher plugin (527 K) |
| Another Quick Switcher | 14.9.0 | A popular switcher with fuzzy name matching (263 K) |
| Smart Connections | 4.7.2 | The most-installed search by meaning (1.3 M) |

Jet was measured again on 30 November 2026, on the code of version 0.9.0, with the same harness, vaults and searches; the other tools' figures are from 15 to 18 November. Download counts are from Obsidian's community plugin statistics on 15 November 2026. Each tool was used in its default settings, except Another Quick Switcher, where the "File name fuzzy search" command was used because the plain "File name search" command does not forgive typos. Jet was tested with search by meaning off for the speed tests, and both off and on for the quality tests. Copilot (3.6 M downloads) is left out because it is a chat assistant, not a search tool.

## The setup

- **Machine:** Apple M3 Pro, 12 cores, 36 GB, macOS 26.6.
- **Obsidian:** 1.15.1 (Electron 43, Chromium 150), in a separate, empty profile with one vault open and one search tool enabled. The window is never shown on screen. Background throttling is off, so timers and animation frames run as they would in front.
- **Vaults:** the demo vault (239 notes), and vaults of 1,000 and 10,000 notes made only from the demo vault's own text, recombined with a fixed seed (`gen-vault`). The 10,000-note vault holds 41 MB of text.
- **One tool per launch.** For each tool and vault, Obsidian is started fresh, the tool is enabled, its index is built (if it has one), and the measurements run. Nothing else runs in the lab at the same time.
- **Real input.** Keys are sent as real key events (Chrome DevTools Protocol `Input.dispatchKeyEvent`), one every 110 ms, about what a fast typist does.

## How the time is measured

For each typed search, a page-side recorder watches the tool's **result list** (not the whole window, so a preview pane that draws later does not count) and records:

- **First results:** the time from the last key to the first change of the result list, on the next painted frame.
- **Settled:** the time from the last key to the last change of the result list, on the next painted frame. A search is settled when nothing has changed for 700 ms. This is the number to read as "how long until I can trust what is on screen".
- **Worst freeze:** the longest main-thread task (the browser's Long Tasks report, over 50 ms) while typing. Jet showed none. Omnisearch's longest was 406 ms at 10,000 notes, and Obsidian Search's was 193 ms.
- **First search after launch:** the first typed search of a fresh run, on its own.
- **Index build:** from the moment the plugin is enabled until the index covers every note.

Thirty searches are typed per tool and vault (one or two words, a quarter with a dropped letter, taken from the vault's own vocabulary), after three warm-up searches that are not counted. The 10,000-note runs were done twice and agree to within about 25 % on every median (Jet's settled median was 13.3 and 16.5 ms; Omnisearch's 212 ms both times); the tables show the average of the two.

Jet's "first results" are the names it finds in the same keystroke. Its "settled" time adds the full-text results and the excerpts on each row. The switchers have no second stage, so for them the two are the same.

## Speed

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/compare-speed-dark.png">
  <img alt="Bar chart of the median time until the results settle at 10,000 notes. Jet 16 ms, Another Quick Switcher 21 ms, Obsidian Quick Switcher 27 ms, Quick Switcher++ 28 ms, Obsidian Search 96 ms, Omnisearch 212 ms." src="assets/compare-speed-light.png">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/bench-scale-dark.png">
  <img alt="Bar chart of the median time until the results settle at 1,000 and 10,000 notes. Jet stays at 14 and 16 ms; Omnisearch is 203 and 212 ms; Obsidian Search grows from 34 to 96 ms." src="assets/bench-scale-light.png">
</picture>

The tables below have every figure behind these charts.

### 10,000 notes (average of two runs)

| Tool | First results | Settled, median | Settled, 95th percentile | Settled, slowest | Index build | First search after launch |
|---|---:|---:|---:|---:|---:|---:|
| Jet | 4.2 ms | 16 ms | 25 ms | 26 ms | 6.6 s | 31 ms |
| Another Quick Switcher | 21 ms | 21 ms | 26 ms | 28 ms | no index | 9.7 ms |
| Obsidian Quick Switcher | 27 ms | 27 ms | 30 ms | 37 ms | no index | 13 ms |
| Quick Switcher++ | 28 ms | 28 ms | 32 ms | 33 ms | no index | 14 ms |
| Obsidian Search | 14 ms | 96 ms | 1.6 s | 2.2 s | no index | 4.1 s |
| Omnisearch | 208 ms | 212 ms | 326 ms | 334 ms | 19.9 s | 328 ms |

### 1,000 notes (one run)

| Tool | First results | Settled, median | Settled, 95th percentile | Settled, slowest | Index build | First search after launch |
|---|---:|---:|---:|---:|---:|---:|
| Jet | 3.4 ms | 14 ms | 22 ms | 24 ms | 816 ms | 24 ms |
| Another Quick Switcher | 11 ms | 11 ms | 13 ms | 13 ms | no index | 9.0 ms |
| Obsidian Quick Switcher | 7.5 ms | 7.5 ms | 11 ms | 12 ms | no index | 9.7 ms |
| Quick Switcher++ | 8.5 ms | 8.5 ms | 13 ms | 13 ms | no index | 9.5 ms |
| Obsidian Search | 15 ms | 34 ms | 137 ms | 149 ms | no index | 53 ms |
| Omnisearch | 203 ms | 203 ms | 328 ms | 330 ms | 2.1 s | 326 ms |

**Reading the table**

- The three quick switchers match names only, so they do less work than Jet or Omnisearch. They are the right comparison for Jet's name matching, and a rough floor for what a list can cost to draw.
- At 1,000 notes the switchers settle slightly faster than Jet (8 to 11 ms against 14 ms), because Jet's settled time includes the full-text stage they lack. At 10,000 notes Jet settles first.
- Obsidian Search has no index: it reads the vault's text when you search. That is fast on a small vault and slow on a large one: a 4.1 s first search at 10,000 notes, and a 95th percentile of 1.6 s.
- Omnisearch's first results appear about 200 ms after the last key, and the list does not change after that. Its index took about 19 s to build for 10,000 notes, against about 6.6 s for Jet (6.2 and 6.9 s in two runs).
- Jet's index build is end to end inside Obsidian, including reading every note. Run alone in Node (below) it takes 5.0 s.
- **0.9.0 against 0.8.0**, paired in the same lab on the same night, alternated, two runs each: settled 15.8 against 14.4 ms (median of 60 searches), first results 4.1 against 3.9 ms, the index 6.2 and 6.9 s against 5.0 and 5.2 s. No search in either had a main-thread task over 50 ms. A first run of the 0.9.0 code had them on 5 to 7 searches in 30 (50 to 114 ms), from the marks under each row; that was fixed before the figures above were taken.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/bench-index-dark.png">
  <img alt="Bar chart of the index build time inside Obsidian. Jet 0.8 s at 1,000 notes and 6.6 s at 10,000; Omnisearch 2.1 s and 19.9 s." src="assets/bench-index-light.png">
</picture>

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

| Found in the top 3 | Exact name | Name with a typo | Start of a name | One word | Word with a typo | Two words | A phrase | All 175 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| **Jet** | 25 | 25 | 25 | 25 | 21 | 25 | 25 | **171 (97.7%)** |
| Omnisearch | 25 | 14 | 25 | 25 | 23 | 25 | 25 | 162 (92.6%) |
| Smart Connections | 24 | 20 | 25 | 10 | 7 | 14 | 9 | 109 (62.3%) |
| Obsidian Search | 9 | 0 | 10 | 24 | 0 | 25 | 25 | 93 (53.1%) |
| Obsidian Quick Switcher | 25 | 25 | 25 | n/a | n/a | n/a | n/a | 75 of 75 names |
| Quick Switcher++ | 25 | 25 | 25 | n/a | n/a | n/a | n/a | 75 of 75 names |
| Another Quick Switcher | 25 | 23 | 25 | n/a | n/a | n/a | n/a | 73 of 75 names |

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/bench-accuracy-dark.png">
  <img alt="Bar chart of searches that found the right note in the top 3, out of 175. Jet 171, Omnisearch 162, Smart Connections 109, Obsidian Search 93." src="assets/bench-accuracy-light.png">
</picture>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/bench-groups-dark.png">
  <img alt="Grid of how many of 25 searches each tool found in the top 3, for each of seven groups. Jet finds 25 in six groups and 21 for a word with a typo. Omnisearch finds 14 misspelled names." src="assets/bench-groups-light.png">
</picture>

**Two sets, and why the table shows the second.** The generator takes a seed. The first set (seed 7) was used while Jet's ranking was being fixed: it exposed four misses, which led to three ranking fixes (listed in the changelog), and Jet then scored 175 of 175 on it. Because the fixes were made by looking at that set, it proves little. The table above is a second set (seed 11), run after the fixes, 159 of whose 175 searches are different from the first. Every tool was run on it, none of them tuned to it. On the first set, before the fixes, Jet scored 171 and Omnisearch 167.

- **Jet missed four searches**, all a word with a typo: `seeting`, `gramar`, `planly` and `hanful`. For `seeting` (meant `setting`) and `gramar` (meant `grammar`) other notes hold words just as close (`meeting`, and names about languages), and Omnisearch misses both as well. `planly` (meant `plainly`) is a real miss: Jet reads the "-ly" as an ending of `plan` and lists the plan notes, while Omnisearch goes straight to the one note that has the word. A fix that handled it broke two other searches, so it is not in. `hanful` (meant `handful`) is new in 0.9.0: its English stem `han` is a word in a Spanish note, and a row found by a form of the word puts the near spellings (`handful`) out of the list.
- **Omnisearch missed eleven misspelled titles** (for example `Biler service` and `Doker Compose stack`), and two words with a typo. It is level with Jet on words in the text (98 of 100 against 96).
- **Smart Connections** ranks pieces of notes by meaning, so it is weak on exact words, typos and phrases. It was read through its own lookup function, because it has no typed-search window in this version.
- **Obsidian Search** matches the exact text you type, so a typo finds nothing, by design.
- **The set favours typo handling** (50 of 175 searches have a typo), it is generated rather than picked, and it runs on a small, invented vault. It is a demonstration of how each tool behaves, not a ranking for your vault.

Run it yourself with `--modes quality-auto`, and `--seed 11` for the second set (see below).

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

Memory was measured in two ways, and neither gives a clean comparison, so the README makes no memory claim about other tools.

- **Jet's engine** in a fresh Node process, loading a saved index: 10 MB for 1,000 notes, 23 MB for 10,000, and about 89 MB for 50,000. This is an upper bound: it includes the file buffer.
- **In Obsidian**, relaunched with every index already saved, after one search and a garbage collection. Memory of the whole app moves by about 40 MB from one launch to the next (Obsidian's own caches), which is more than most differences between tools. The JavaScript heap of the page is steadier:

| JS heap of the page | 1,000 notes | 10,000 notes |
|---|---:|---:|
| Obsidian Quick Switcher (the baseline) | 26 MB | 113 MB |
| Quick Switcher++ | 27 MB | 115 MB |
| Another Quick Switcher | 27 MB | 117 MB |
| Obsidian Search | 35 MB | 144 MB |
| Jet (page only) | 29 MB | 157 MB |
| Omnisearch | 46 MB | 281 MB |

Jet's index lives in a worker, whose heap could not be read from outside, so Jet's row shows the page only. Omnisearch's index is in the page: 168 MB over the baseline at 10,000 notes.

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

The engine that searches files, in Node, on invented text of 10 million words: 986 files of 23,812 pages, cut as long PDFs are (a mean of 25 pages, about 420 words a page). It is built in 10 batches and merged, as Files builds its index.

| 10 million words | Mac | Windows |
|---|---:|---:|
| Build, 10 batches | 1.9 s | 2.6 s |
| Merge | 0.6 s | 1.3 s |
| Index size | 25.6 MiB | 25.6 MiB |
| One common word, 95th percentile | 0.66 ms | 0.70 ms |
| Two words from one page, 95th percentile | 0.89 ms | 1.6 ms |
| Three words from one page, 95th percentile | 0.78 ms | 1.7 ms |
| The start of a word (3 letters), 95th percentile | 3.7 ms | 7.1 ms |
| A word with a typo, 95th percentile | 1.2 ms | 2.7 ms |
| Right file first, words from one page (300 searches) | 100% | 100% |
| Right file in the top 3, words spread over a file (288 searches) | 99.7% | 99.7% |

Inside Obsidian, reading the files takes far longer than indexing them: a PDF is parsed, an Office file unzipped. On the Mac, a lab vault of 2,081 files was read in 15.8 s while typing went on, and in 35.3 s on the Windows PC. Text in scans and images is slower still: 535 scanned pages and pictures took 8.5 minutes on Windows with WebGPU, and about 11.5 minutes on the Mac. Both run while the computer is idle, one file at a time while you type.

## What these numbers do not show

- **Two machines.** The in-Obsidian comparison ran on the Mac only; the engines ran on the Mac and on Windows. Linux was not measured.
- **A synthetic vault.** Recombined demo text is shorter and more repetitive than a real vault, with no very long notes. The files engine runs on invented words.
- **Defaults.** Other settings may change a tool's speed or results. Omnisearch can read PDFs and images through Text Extractor; Jet can with Files on. The comparison ran with both off, on notes only.
- **Thirty searches per run.** The medians repeat well, but the slowest and 95th percentile figures depend on a handful of searches.
- **Smart Connections' time** is not compared, because it was read through its API.
- **The quality sets are small.** The 175 searches are generated from a 239-note vault, and the 16 hand-written ones were chosen by Jet's author.

If a number is wrong, or a tool is mis-set, please open an issue with the correction. The method is meant to be checked.

## Run it yourself

The in-Obsidian comparison is in [`bench/compare/`](../bench/compare/README.md) and needs Node 22 or newer and Obsidian. It starts its own Obsidian on a profile of its own, with a debugging port, and never touches yours. The engine measurement is `bench/run.spec.ts` (and `bench/mem.spec.ts` for memory).

```
# download the other plugins at the versions tested
node bench/compare/fetch.mjs

# speed and accuracy on the demo vault, one fresh Obsidian per tool
node bench/compare/run.mjs --tools jet,omnisearch --vaults n239 --modes speed,quality-auto --seed 11

# speed on a vault of 10,000 notes made from the demo vault
node bench/compare/run.mjs --tools jet,omnisearch --vaults n10000 --modes speed

# the engine on its own
npm run bench:engine -- demo-vault 1000,10000,50000 --fts5
npm run bench:mem -- save demo-vault 10000 /tmp/index.bin
npm run bench:mem -- load /tmp/index.bin

# the files engine on its own
node scripts/bench.mjs files
```
