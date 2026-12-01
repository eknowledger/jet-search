# Comparison harness

Runs Jet and other search tools inside a real Obsidian, one tool at a time, and measures how fast they answer and whether they find the right note. The method and the published results are in [docs/benchmarks.md](../../docs/benchmarks.md).

Each run starts a fresh Obsidian on a profile of its own, with a copy of the vault that holds only the tool under test. Your own Obsidian and vaults are never touched.

## Set up

1. Build Jet: `npm run build` in the repository root.
2. Download the other plugins at the versions pinned in `tools.json`: `node bench/compare/fetch.mjs`. Files go to `bench/compare/.work/plugins`.
3. Point the harness at an Obsidian executable. The default is the installed app. To use another one, set `OBSIDIAN_BIN`. Other variables: `CMP_PORT` (debugging port, default 9346), `CMP_PROFILE` (profile folder) and `CMP_WORK` (working folder, default `bench/compare/.work`). On macOS, `OBSIDIAN_APP` (an `.app` bundle) starts Obsidian in the background so it takes no focus, and `CMP_BEFORE_START` is a command run with the profile folder before each start.

The first run on a new profile needs the community plugins to be trusted; the harness clicks the dialog for you.

## Run

```
node bench/compare/run.mjs --tools jet,omnisearch --vaults n239 --modes speed,quality-auto
```

| Option                   | Meaning                                                                                                                                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--tools`                | `core` (Obsidian Search), `core-switcher`, `qs-plus`, `aqs`, `omnisearch`, `jet`, `jet-meaning`, `smart-connections` (quality only); for files, `jet-files`, `jet-files-text`, `omnisearch-files` |
| `--vaults`               | `n239` is the demo vault as it is. `nN`, for example `n10000`, is a vault of N notes made from it. `files` is the demo vault plus a files set                                                     |
| `--modes`                | `speed`, `quality`, `quality-auto`, `mem`, `files`                                                                                                                                                |
| `--count`                | Searches per query in `speed` mode                                                                                                                                                                |
| `--seed`                 | Seed of the generated searches in `quality-auto` (default 7; 11 is the second set)                                                                                                                |
| `--gap`, `--quiet`       | Milliseconds between keys, and the quiet window that ends a search                                                                                                                                |
| `--per-kind`, `--during` | Files mode: searches per kind of file (default 60), and note searches typed while the files are read (default 20)                                                                                 |

Results are written to `.work/out`. `speed-table.mjs` and `report.mjs` turn them into tables.

## The modes

- **speed**: types each query with real key events and times the first paint of results and the last one, and counts freezes (tasks over 50 ms).
- **quality**: a short, hand-written set of searches.
- **quality-auto**: 175 searches generated from the vault: 25 each of exact names, names with a typo, name prefixes, single words, single words with a typo, two words from one note, and a three-word phrase. A search passes if a right note is in the top 3. The right note is the one with that title, or any note whose text holds the word or the exact phrase. The set is generated with a fixed seed, so every run asks the same questions.
- **mem**: JavaScript heap and process memory after a relaunch with the index already saved.

Tools that only match note names (`core-switcher`, `qs-plus`, `aqs`) are scored on the three name groups only.

The generated set leans on typo handling, and it runs on a vault of 239 notes. Read it as a demonstration of how each tool behaves, not as a ranking.

## Files

The `files` mode measures search inside PDFs, Office files, scans and images. It needs a files set: a folder with `files/` (copied into the vault as it is) and `truth.jsonl`, one line per file with its kind and its text, page by page, as a reader outside the tools under test gives it, or as people transcribed it. Point `FILES_SET` at it. The format is described at the top of `files-queries.mjs`.

```
FILES_SET=/path/to/set node bench/compare/run.mjs --tools jet-files,omnisearch-files --vaults files --modes files
```

- `jet-files` turns on Files and "Search text in scans and images" after the notes are indexed, as its confirm does. Set `JET_OCR_PACKS` to a folder of OCR packs to skip the download. `jet-files-text` leaves scans and images off.
- `omnisearch-files` installs Omnisearch and Text Extractor, with Omnisearch's PDF, image and Office indexing on, and turns Omnisearch on once Text Extractor has loaded (turned on at the same moment, Omnisearch leaves the files out). Text Extractor downloads its OCR language data when it first needs it.
- If the window crashes during the build, what was measured so far is written to a `-crashed-` result. To measure Obsidian started again on the same vault, start it with `node launch.mjs start files <vault id>` and run `node files.mjs omnisearch-files files files --again`.

A run times the build (until every file is searchable, with the longest main-thread task over the whole build), types note searches while the files are read, times typed searches with the files indexed, and then types one search per file: 1, 2 or 3 words that are really in one of its pages. A search is found when the right file is among the first files listed (the rank among files, notes left aside). Last, the memory after a garbage collection and what the tool stored.
