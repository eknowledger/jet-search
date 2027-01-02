# Changelog

All notable changes to Jet Search. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

Each entry is a bold name, a colon and one short sentence. Detail, if any, goes on the lines below it. The notes on each GitHub release are built from the first line of every entry.

## 0.10.2 - 2027-01-02

### Fixed
- **A full-screen window on phones**: on a phone, Jet opens as a sheet that fills the screen below the header, like the Quick Switcher.
  Its text is the size of Obsidian's own search and follows your font size, and every row is at least 44 px high. A tablet keeps the floating window.
- **A search icon in the navigation bar**: every command has an icon, so Jet in a phone's navigation bar shows a search icon, not a question mark.
  Add it in Settings, Interface, Navigation, or to the toolbar above the keyboard in Settings, Interface, Editor toolbar.
- **Files stay below the notes**: with Files on, a file is no longer drawn first and then pushed down when the notes come in.
- **Names spelled a little differently**: a name like "Recipie ideas" is listed for `Recipe ideas`, after the notes that hold every word as typed.
- **No pause on accented notes**: excerpts of notes with accented letters no longer hold a keystroke for 60 ms at 15,000 notes.
- **A fast first search on a new index**: at 10,000 notes, the first search after the first build takes 21 ms, not 51 ms.
  The first build now waits for Obsidian to finish reading the vault, so no note is sent to the index a second time.
  The index is complete sooner, 16.5 s instead of 18.7 s at 15,000 notes, though it says ready later (16.1 s instead of 9.7 s).

## 0.10.1 - 2026-12-27

### Fixed
- **Folders left out stay out**: a note in a folder left out no longer shows by its name, in a scope, in a filter or in a menu's count.
  A rule written with `\`, as Windows writes a path, works too.
- **The selection starts on the first result**: the selection stays on the first result as notes and files come in, until you move it.
  A row you chose stays selected and in view, and a pointer resting over the list no longer moves the selection.
- **Chinese and Japanese words counted once**: a row's "+N more" counts a Chinese or Japanese word once, as the preview marks it.
- **What's new on a new install**: a new install offers the What's new row too, until What's new has been opened.
- **What's new loads when GitHub is busy**: its recordings and screenshots load even when GitHub is too busy to send them.
  Jet asks GitHub again, a few files at a time, then takes the file from jsDelivr's copy of the same release. Every file is checked against its SHA-256.

## 0.10.0 - 2026-12-27

### Added
- **Filters you can see and edit**: filters and scopes stay in the search box as chips in their place, and the text is the search.
  Typed, pasted or chosen again from the recent searches, the same text gives the same chips and the same list. A filter is a chip once it is finished; while it is typed it is tinted and not searched. `in:Name`, `@name` and an Auto scope's name are chips in place too, and Tab on a Suggest scope's name writes `in:Name` where it was.
- **Search for this or that**: join words, filters and scopes with `and`, `or` and brackets, in any mix.
  `and` goes before `or`, and a space is `and`. Between words alone `or` is a word until Tab writes brackets round the search: `kitchen invoice or receipt` becomes `(kitchen invoice or receipt)`. Scopes join as filters do: `(in:Health or #home) tiles`.
- **See how Jet reads your search**: one line under the search box says how Jet reads the whole search.
  "Only" names what a note must hold and "ranked by" the words that rank; on its right, what Tab or Backspace would do. Settings, Results, Filters, Search box readout shows it as icons (the default) or as text; None keeps only what a key would do.
- **Pin notes, or rank folders lower**: a pinned note comes first whenever it matches, and a note or folder ranked lower comes last.
  Both are in Ctrl/Cmd + K and the quick actions, and neither changes what is found. Pinned notes also head the empty box, above the recent searches.
- **Go to a note already open**: a result already open in a tab is marked Already open, and Enter brings that tab forward instead of opening it again.
- **Open in the background or a new window**: Cmd + Shift + Enter opens a result in a background tab while Jet stays open.
  Cmd + Alt + Shift + Enter opens it in a new window. Ctrl instead of Cmd elsewhere. Both are in the note's actions too.
- **Open a result with one key**: a modifier and a digit open the result in that row: with Ctrl chosen, Ctrl + 3 opens the third.
  Off until you choose its modifier in Settings, Open & keys, Keys in Jet.
- **Find words with a wrong first letter**: a word that finds nothing is tried with its first letter wrong, so `bitchen` finds kitchen.
  The list says what it searched for.
- **Search dates by month name**: a date reads a month by name, as its chip says it: `created:since Jan 2026`, `edited:before 14 Mar 2026`.
  After `created:` or `edited:`, the suggestions follow what you type, and a line names a month form once a value begins one.
- **Search help beside your results**: a tap of Ctrl opens help beside the live results, with a tab each for words, filters, dates and keys.
  A one-line tip above the key hints says what the piece of syntax at the caret does, once you pause typing.
- **See what changed after an update**: a window shows what changed in each release, with recordings and screenshots, and Jet offers it once after an update.
  The recordings and screenshots are downloaded from Jet's repository, at the installed version, only when the window opens. An option on the Version card turns the offer off.

### Changed
- **Why nothing was found**: every list that finds nothing says why in one calm look, with Why?, and a scope that holds no note says so.

### Fixed
- **Explain works in a scope**: Explain works with a scope and nothing typed, and says when a scope holds no note.
  It also says why a scope's recent note or a filter alone lists a note.
- **Recent notes keep their order**: with a scope on and only an unfinished filter typed, the recent notes keep their own order.
- **Explain forgets a cleared search**: emptying the box lets go of the last search, so Explain no longer describes it.
- **The right words marked on PDF pages**: the words the list marks are marked on the drawn page too, no more and no fewer.
  The text under the page shows each line that holds them.
- **Whole Chinese and Japanese words marked**: the preview marks a whole Chinese or Japanese word as the list's line does.
  A word written only in katakana is marked too.
- **A file filter alone lists its files**: `kind:pdf`, `ext:csv` or a folder filter with nothing typed lists the files it keeps, the most recently changed first.
- **Find pictures by kind**: `kind:image` finds pictures with Search text in scans and images off.
  `kind:` and `ext:` list their values with counts.
- **The Files line hides the rows under it**: when it says none found, the rows scrolled under the Files line no longer show through it.
- **The footer says what Esc does**: with a file selected, it says Esc clears the search, or closes after a background open.
- **Report issue lists every setting**: Report issue tells every setting, and keeps What happened and its buttons in view in a short window.

## 0.9.2 - 2026-12-13

### Fixed
- **Double Shift with Doubleshift**: a double Shift opens Jet again when Doubleshift's shortcut for it runs a command that is gone.
  Jet now leaves a double tap to Doubleshift only when that shortcut runs a command that is registered. The same holds for Control, Alt and Command, so a double tap bound in both plugins no longer runs both.

## 0.9.1 - 2026-12-12

### Fixed
- **Plugin directory checks**: the two source warnings the Obsidian plugin directory gave 0.9.0 are fixed.
  Scan search finds the GPU the way the directory asks, and a benchmark helper is no longer read as plugin code. Nothing else changes.

## 0.9.0 - 2026-12-12

### Added
- **Files**: search the words inside your PDFs, Office files, ebooks, web pages, mail and text files, beside your notes.
  Off until you turn it on in Settings, Files. Jet says first what it will read, how long it takes and the space it needs. Files are read in a worker of their own, in the background, one at a time while you type, and kept in their own index outside the vault. Names are searchable at once and the text comes as each file is read.
- **The page itself in the preview**: a PDF's page as Obsidian draws it and a picture as the picture, with your words marked.
  A hit says where it is: the page, slide, sheet, chapter or rows. Enter opens the file at that page.
- **Files in the window**: the Files line says how many files were found, and Ctrl/Cmd + Shift + Down jumps to them.
  Files sit in their own block under the notes, or in one list with them (Ctrl/Cmd + L).
- **kind: and ext: filters**: keep one kind of file, or one extension, as a chip.
  `kind:pdf`, `kind:word`, `kind:sheet`, `kind:slides`, `kind:ebook`, `kind:image`, `kind:mail`, `kind:files` and `kind:note`; `ext:csv`.
- **Text in scans and photos**: scanned PDF pages, screenshots and photos are read on your device, in more than 30 languages.
  A second option, with its own download (about 24 MB for English, 38 MB where the GPU cannot compute in half precision), shown and confirmed before anything is fetched, from the jet-search-packs repository, each file checked against a SHA-256 in Jet's code. It runs only while the computer is idle and can be paused, and its engines are loaded only while there are pictures to read: they are let go 30 s after the last one. Tesseract reads scanned pages; PP-OCR reads photos and screenshots, with WebGPU when there is one.
- **Skipped files**: a list of the files Jet could not read, by reason, each with what to do.
  Each file is offered only what can help it: Index anyway for a file over the size limit (up to 2 GB), Retry for a slow one, Never index with Undo for any. Open it from Settings, Files, or with the command Review skipped files. A file stored online only (iCloud Drive) is never downloaded: it waits and is checked again later.
- **Explain a file**: Explain now says why a file is listed, or why one you expected is not, with when it was last read.
- **Find files by meaning**: with Search by meaning on, a question also finds a file's page that says it in other words.
  Off until you turn it on in Settings, Files.
- **Word forms in ten more languages**: Russian, Greek, Turkish, Polish, Czech, Norwegian, Danish, Hebrew, Hindi and Marathi.
  Word forms are now counted only in notes written in that language, told from each note's words.
- **Questions by any of their words**: a question lists notes and files that hold any of its words, best first.
  Its question words are left out, and an Arabic question mark counts.
- **Demo files**: the demo vault now holds 20 files of every kind Files reads, tied to its notes, and two it must skip.

### Changed
- **Settings → Meaning**: the meaning tab is called Meaning, so all seven tabs fit on one row.
- **A larger plugin file**: main.js is about 1 MB, up from 0.4 MB, because the file readers are in it.
  They are kept packed and unpacked only when Files is turned on, so a vault without Files starts as before.
- **Only Jet's own commands**: the command palette lists only Jet's commands, and none for another search plugin.
  Jet no longer answers that plugin's hotkeys while it is off. Set a hotkey for Jet Search: Search notes in Settings, Hotkeys.

### Fixed
- **Words in many scripts**: dozens of fixes to finding and marking words in Arabic, Persian, Hebrew, Hindi, Japanese and Korean.
  For example, ٢٠٢٢ finds 2022, 經濟 finds 经济, ワカメ finds わかめ, and an Arabic word finds its other common spellings.
- **Whole words marked**: a search marks a word only where the whole word is that word, not inside longer words.
- **British and American spelling**: colour finds color, centre finds center and organise finds organize.
- **The settings tab bar**: it now sticks to the very top of the settings while you scroll, with nothing showing above it.

## 0.8.0 - 2026-11-22

### Added
- **Report issue**: a window that gathers what Jet knows about itself, to copy or send with a bug report.
  Open it from the command palette (Jet Search: Report issue) or from Settings, Advanced. It holds the version, the device, the settings, how the index opened, what the worker did and the last 100 searches as numbers. It names no note, search or scope unless you tick the box for it. The support tools add about 0.6 ms to the plugin's start and 0.4 MB of memory, and nothing measurable to a search.
- **Open on GitHub**: a bug report opens on GitHub with your sentence and the report already filled in.
  You press Submit yourself, and Jet sends nothing. A report too long for the link is copied, and you paste it into the Support info box.
- **Explain**: see why a search lists what it does, and why a note you expected is missing.
  Press Ctrl/Cmd + Shift + E in Jet's window. Three tabs cover the note you selected, the whole search and a note you name. It works for words and for meaning, and a nothing-found search offers Why? on its notice. The Explain command opens it on your last search. Its Report issue button adds the explanation to a report.
- **Trace**: record what Jet does for 5, 10, 15, 30 or 60 minutes, to find a slow start or a slow search.
  It keeps numbers and codes, never a word of a search or a note name. A red dot in the status bar shows while it records. Start it from Settings, Advanced, from the search window's settings or from a command, and "Also record the next start" records once at the next launch. Recording adds no measurable time to a search.

### Fixed
- **A hotkey bound to another plugin**: a hotkey or double tap bound to another search plugin now opens Jet at the first press after it is turned off.
- **Explain by meaning after a rest**: Explain by meaning now loads the model first, so it no longer says meaning is not ready.
- **Explain with Title only**: Explain now says only names were searched, in place of figures from a text search that did not run.
- **The Report issue window at unload**: turning Jet off now closes the window, and asking for it twice leaves one.

## 0.7.1 - 2026-11-20

### Changed
- **Same build every time**: the release file is now built the same way every time, so it can be rebuilt from the source and compared.

### Fixed
- **Layout on older devices**: the chips and the sort header no longer rely on CSS that some older web views cannot draw.

## 0.7.0 - 2026-11-19

### Added
- **Words in order**: words typed in order, like `garden plan`, rank above notes that only hold both words.
  Notes that hold the words side by side, in that order, are listed first. On the demo vault, three words typed in a row find the right note in the top 3 for 88.6% of searches, up from 79.4%. Quoted phrases and single words behave as before.
- **Jet on mobile**: the plugin can now be installed on Obsidian mobile, which is not officially supported yet.
  On a phone the window drops the line of key hints, the clear, filter, sort and scope controls have a 44 px touch area, the options in the settings are plain rows, and the confirmation for Search by meaning asks you to use Wi-Fi. It was tested on an emulated phone and in WebKit, not on real devices.
- **Smooth opening on a phone**: note names are built in small slices, and the saved index opens with the window.
  Large vaults open without freezing the phone.
- **Old engine guard**: a device older than iOS 15.4 or Android WebView 98 gets a notice, and Jet stays off.

### Changed
- **Older iOS support**: Jet no longer uses a regular expression that iOS before 16.4 cannot read.
- **Separate windows**: Jet follows the window you are in when you open Obsidian in a separate window.

### Fixed
- **A rare exact word ranks first**: a word spelled exactly in only one or two notes now puts those notes first.
  They go above notes that only hold its word forms or near spellings, in the results and in the Titles block. Searching `waist` no longer buries the one note that has it under notes about `wait` and `waste`.
- **A misspelling finds the whole word first**: while you type, `comand` now finds `command` ahead of `commands`.

## 0.6.0 - 2026-11-15

### Added
- **Answers**: ask a question and the notes are listed by the line that answers it, with that line outlined in the preview.
- **Words and meaning together**: the window can show both kinds of results at once, grouped or ranked together.
- **Several scopes**: search more than one scope at once.
- **Choose your keys**: every key inside Jet's window can be changed, and so can the double-tap key that opens it.
- **Long searches by meaning**: a long search can use Search by meaning, as an opt-in.
- **Copy a note's path**: copy a note's path from the window.

### Changed
- **Smoother preview**: the preview is drawn once per note, which removes dropped frames while moving through results.
- **Same settings everywhere**: settings are drawn the same way on every Obsidian version.

### Fixed
- **Answers**: money amounts read as answers, and a table's row is outlined whole.
- **Theme highlight**: words are marked in the theme's own highlight colour.

## 0.5.0 - 2026-10-09

### Added
- **Search by meaning**: an on-device model, downloaded once after you confirm, finds notes that say the same thing in other words.

### Fixed
- **Scopes**: turned-down scopes are remembered, emoji names work, and folder notes work.
- **Saving the index**: saving and clearing the index got several fixes.
- **Freezes**: the window no longer freezes with some languages.
- **Search in the open note**: it got several fixes.

## 0.4.0 - 2026-10-09

### Added
- **Action panel**: Cmd/Ctrl + K opens a panel of actions for the selected note.
- **Obsidian search hand-off**: Jet offers Obsidian's own search when a search uses its operators.

### Changed
- **Gentler first build**: the first index build is gathered in slices of 8 ms, so Obsidian stays smooth while it runs.

## 0.3.0 - 2026-10-09

### Added
- **Scopes**: type a scope's name and press Tab to search inside it.
  Jet proposes scopes from your folders, tags and links, and notices new ones as the vault changes.
- **Filters**: tags, properties, folders, dates and links, typed or from the filters bar, with autocomplete for keys and values.
- **Why it matched**: results say why a note matched.
- **Sorting**: results can be sorted.

## 0.2.0 - 2026-10-07

### Added
- **Search as you type**: a live preview and note actions, opened with Shift Shift.
- **Names first**: note names appear in the same frame, before the full text arrives.
- **Word forms**: stemming for nine languages, plus word forms and compound parts.
- **Search in the open note**: find text in the note you are reading.
- **Suggestions**: Jet offers other searches when nothing matches.
- **Settings page**: it shows the state of the index.

## 0.1.0 - 2026-10-07

### Added
- **Search engine**: typos, prefixes, and ranking across names, headings, tags and text.
- **Background worker**: it holds the index, off the main thread.
- **Open command**: a command that opens the search.
