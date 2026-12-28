# Jet Search: reference

Every part of Jet's window, every setting, the ways it can be set up, and how it is used: each numbered on the picture and explained in the table under it. Recorded in the [demo vault](../demo-vault), dark theme. Keys: *Ctrl / ⌘* is Ctrl on Windows and Linux, ⌘ on a Mac; the pictures show a Mac's keys. For each feature in motion, see the [usage guide](guide.md).

**Contents**: [Jet's window](#jets-window) · [Files](#files-in-the-results) · [Settings](#settings) · [Report and explain](#report-and-explain) · [What's new](#whats-new) · [Configurations](#configurations) · [Usage patterns](#usage-patterns)

## Jet's window

### Jet's window, part by part

A question, `how much was the quartz countertop?`: the list on the left, the selected note on the right.

![Jet's window, part by part](media/ref-window.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Search box** | Names, words, filters (`#tag`, `key:value`, `path:`, `kind:`) and scopes (`in:`, `@`, an Auto scope's name) as chips where you type them, joined by `and` or `or`. |
| 2 | **How Jet reads it** | *Only* what a note must have, then *ranked by* the words that only rank; on the right, what a key would do. Settings → Results → *Search box readout*. |
| 3 | **Clear** | Empties the box: the words, filters and scopes in it. |
| 4 | **Filters** | The filters bar: title only, scopes, tags, properties, dates. Ctrl / ⌘ + F. |
| 5 | **Why this list** | What Jet made of the search: here, a question, so notes come by the line that answers it. |
| 6 | **Words · Meaning · Both** | How the search goes. Ctrl / ⌘ + J switches. |
| 7 | **Order and count** | Best match, last edited, created, title (Ctrl / ⌘ + Shift + S); then how many notes match. |
| 8 | **A result** | The note's name and folder; ↑ ↓ move, Enter opens. *Already open* when it is open in a tab. With *Open the first nine results* set, its key (⌃1 to ⌃9) ends its second line. |
| 9 | **Found by** | By words, by meaning, or both. |
| 10 | **Closeness** | How close its line is to your question, against the first row: close, fair, loose. |
| 11 | **Edited** | When the note last changed. |
| 12 | **The line** | The line that matched: your words marked, the answer's figures coloured. |
| 13 | **Hits** | Hit 2 of 4 in this note. Ctrl / ⌘ + G next, + Shift previous. |
| 14 | **Note actions** | Copy a link, open to the right, open. |
| 15 | **Properties** | The note's properties, as Obsidian shows them. |
| 16 | **The answer** | The line closest to your question, outlined where it stands. |
| 17 | **Hit marks** | Every hit in the note, ticked on the scroll bar. |
| 18 | **Keys** | What the keys do now; they follow your own keys. The last, *Help*, opens help for the search syntax (a tap of Ctrl / ⌃). |
| 19 | **Settings** | Jet's settings. |

### Before you type

Shift Shift with nothing selected: your scopes, your last searches, and the notes you opened lately.

![Before you type](media/ref-start.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Scopes** | Your scopes, the open note's first (here *Kitchen Renovation*, with its ⇥): click one, or Tab, to search inside it. |
| 2 | **More scopes** | Scrolls the row; at its end, *All 16* lists every scope. |
| 3 | **Recent searches** | Your last searches, as written, with the box's chips: ↑ ↓ and Enter run one again. |
| 4 | **Recent notes** | Notes you opened, by day (Today, Past week, Past 30 days), newest first. |
| 5 | **Opened** | How long ago you opened it. |
| 6 | **Keys** | Enter opens, ↑ ↓ choose, Ctrl / ⌘ + C copies a link, Esc closes. |

### The filters bar

`type:book ` became a chip where it was typed; Ctrl / ⌘ + F opened the bar under the box.

![The filters bar](media/ref-filters-bar.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **A filter** | The chip *type* = *book*, in the text; × removes it, as Backspace twice and Ctrl / ⌘ + Backspace do. |
| 2 | **The bar** | *Title only* (names alone), *In* (a scope, written as `in:Name`), *Type*, *Tags*, *Edited* (today, 7, 30, 90 days), *Kind* (with Files on), *Filter* (any property, and `ext` with Files on), *Clear*. A lit button has a filter on; what it adds or takes away is written in the box. |
| 3 | **Filters on** | How many filters the list passed. |
| 4 | **Why it is here** | The filter the note matched: *type = book*. |
| 5 | **Its properties** | In the preview: the property the filter read. |

### Keys and values as you type

`status:`: Jet lists the values your notes use for the key. With Files on, `kind:` lists the kinds of file, and `ext:` the extensions of the files, each with its count. Every list counts inside the filters already on (`kind:image path:` lists the folders with pictures); `kind:` and `ext:` leave their own key's filters aside, as several keep what any of them keeps.

![Keys and values as you type](media/ref-autocomplete.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **The key** | *status*, and how many notes have it: 23 of 239. |
| 2 | **Its values** | Most used first, each with its count and a bar; ↓ and Tab take one, as a chip. |
| 3 | **Not set** | How many notes have no *status* at all. |
| 4 | **Meanwhile** | Until you pick a value, the list shows notes with the word *status*. |

`created:` and `edited:` list *Today* and *Past 7, 30, 90 days*, those that begin with what is typed. Once a value begins, a muted line under them names one month form it begins, in a chip's words: `created:s` *By month: since Oct 2025* (in October 2026, this month a year back), `created:ma` *By month: Mar 2026* (the latest March).

### Help for the search syntax

`kitchen`, then a tap of Ctrl / ⌃. Help takes the preview's place; the results stay live beside it.

![Help for the search syntax](media/ref-syntax-help.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Tabs** | Words, Filters, Dates and Keys. 1–4 or ← → switch them. Help opens on Words the first time, then on the tab you last used. |
| 2 | **What you type** | The syntax in the accent, the rest as you would type it. |
| 3 | **What it does** | What the piece keeps, or leaves out. |
| 4 | **Try** | ↑ ↓ move through the rows. Enter, or a click, puts the row's example in the box at the caret and runs the search; help stays open, so you see what it found. |
| 5 | **Live results** | The search goes on beside help. Type a letter, press Backspace or click the box and the keys are the box's again; a click in help gives them back. |
| 6 | **Help's keys** | The hint strip shows help's keys while it has them. A digit switches tabs then: type a letter or click the box first to type a number. |
| 7 | **Close** | Its key again, or Esc, closes only the help: your text, results and selection stay as they were. |
| 8 | **Mix them** | Each tab ends with one line: here, the rows mixed in one search; on Filters, that a space makes a chip; on Dates, the units. |

What each tab lists. Only what this version can read has a row, so help never offers a search that finds nothing.

| Tab | What it lists |
|---|---|
| **Words** | Every word (the last one as you type it), `"a phrase"`, `-word`, and `(invoice or receipt)`: `or` joins inside brackets, and between words alone it is a word until Tab writes them. |
| **Filters** | `#tag`, `#garden or #home` (filters joined where they are typed), `key:value` (with a property your notes have), `path:`, `edited:` and `created:`, `links:[[…]]`, `has:links`, `kind:` and `ext:` (while files are searched), and your scopes with `@`, two of them joined by `and`; each with the chip it makes. |
| **Dates** | A time back (`edited:3d`, `created:2w`) and a day before or after (`date>2026-03-14`, `date<2026-01-01`), each with its chip. |
| **Keys** | Your own keys, as you set them, in four groups: Open (with the number keys once you choose them), Look, Act, Explain. Nothing here can be tried. |

Explain takes the same place: opening it closes help, and the other way round. The note's actions (Ctrl / ⌘ + K) take the keys while they are open. Search in this note has no help and no tip.

### Help: Filters

The Filters tab (press 2), scrolled to its last rows. Each row is what you type, then the chip Jet makes of it, drawn as the box draws it. A line at the end of the tab says that a space after a filter makes it a chip.

![Help: Filters](media/ref-syntax-help-filters.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **The chip** | The chip the box makes of the example, with what it keeps. |
| 2 | **Joined** | Filters joined by `and` and `or` where you type them: `and` goes first, brackets group. |
| 3 | **Your scopes** | Your own scopes by name, drawn as the box's scope chip, and further down two of them joined by *and*. |

Higher up, *status:draft* is a property your notes have: *status* when they have it (as in the demo vault) or no property at all. With another key, *Try* puts in the key alone, and Jet lists its values.

### Help in a narrow window

With the preview off, or in a window under 760 px, help takes the list's place.

![Help in a narrow window](media/ref-syntax-help-narrow.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **‹ Results** | Back to the results; help closes. Try goes back to them too, with the row's example in the box. |
| 2 | **Tabs** | The same tabs and keys as beside the results; help opens on the tab you last used (Filters here). |

### The tip under the list

`kitchen -draft`, the caret in `-draft`.

![The tip under the list](media/ref-syntax-tip.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **The tip** | What the piece of syntax at the caret does: a left-out word, a phrase, `or`, a filter, a date. A date is read as the box reads it and said as its chip says it (`edited:past 3 weeks` · *notes edited in the past 3 weeks*). It shows once you pause typing (a quarter of a second); while you type on, it waits. A plain word, or nothing typed, has none: a tip goes as soon as the caret leaves the syntax. Read out politely when it is new: another piece, or other words; not again for each letter of a value you type on. |
| 2 | **Help** | Help's key; a click opens help. |
| 3 | **One line less** | The rows stay where they are: the list shows one line less while the tip is there. |

Turn it off in Settings → Open & keys → *Keys in Jet* → *Show a tip for the syntax at the caret*.

### A note's actions

Ctrl / ⌘ + K on the selected note (*Shoes*). Further down the list: *Show backlinks* and *Search in this note*.

![A note's actions](media/ref-actions.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Find an action** | Type to narrow the list; Enter runs the selected one, Esc goes back. |
| 2 | **Open** | Open, in a new tab, to the right, in a new window (desktop), in the background (Jet stays open), or insert a link where you are writing; each with its key. *Switch to tab* first when the note is open in a tab. |
| 3 | **Copy** | A wikilink, the `obsidian://` URL, or the file path. |
| 4 | **Reveal** | Shows the note in the file list. |
| 5 | **Move** | Into a scope's folder or any folder. |
| 6 | **Bookmark** | Adds it to Obsidian's bookmarks. |

Below *Bookmark*: *Pin in Jet's results* (or *Unpin*), *Rank this note lower*, and *Rank "…" lower* for the note's own folder and its top folder (one when they are the same); once lowered, *Rank normally*. A file has them after *Reveal*.

With two scopes or more on, the list also offers *Notes in all scopes* or *Notes in any scope*: the other join, for this search.

### Already open in a tab

`budget`, with *Budget tracker* open in a tab and *Monthly budget* in two, from a journal note.

![Already open in a tab](media/ref-already-open.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Already open** | The note is open in a tab; Enter brings that tab forward and goes to the hit there. |
| 2 | **In two tabs** | Open in two tabs or more, the icon carries the count; Enter goes to the one you used last, in this window before a pop-out. |
| 3 | **Switch to tab** | What Enter does on the selected row. A note that is not open reads *Open*. |

### A note's actions, when it is open in a tab

Ctrl / ⌘ + K on *Budget tracker*, open in a tab. Further down the list, *Show backlinks* and *Search in this note* go to that tab too, rather than open the note again.

![A note's actions, when it is open in a tab](media/ref-switch-tab-actions.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Switch to tab** | The first action: brings that tab forward, as it was left. |
| 2 | **Open it again** | In a new tab (in the tab you are in, with *Open in a new tab* on), or in a pane to the right, as Ctrl / ⌘ + Enter and Ctrl / ⌘ + Alt / ⌥ + Enter do. |

### Opened in the background

`kitchen`, with *Kitchen Renovation* open in a tab: Ctrl / ⌘ + Shift + Enter on *Floor tiles*, then on *Budget tracker*; the selection has moved on.

![Opened in the background](media/ref-open-background.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **✓ Opened** | Opened in a new tab behind the one you are in, which stays in front. It reads so until Jet closes; pressing again on it does nothing. |
| 2 | **Already open** | Open in a tab before: with *Switch to opened tab* on, Ctrl / ⌘ + Shift + Enter opens no second tab for it. |
| 3 | **Background** | Its key, right after Enter's. |

### Open in a new window, or in the background

Ctrl / ⌘ + K on *Kitchen Renovation*.

![Open in a new window, or in the background](media/ref-open-elsewhere-actions.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Open in a new window** | In a new Obsidian window, and Jet closes. On the desktop only. |
| 2 | **Open in background** | In a new tab behind the one you are in; Jet stays open and the row reads ✓ Opened. |

### The number keys

`kitchen`, with *Open the first nine results* on ⌃ (Settings → Open & keys → *Keys in Jet*). The result rows in view are numbered from the top, each with its key at the end of its second line.

![The number keys](media/ref-nth-keys.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Its key** | ⌃1 opens the top result in view as Enter does: the same tab rules, including going to the tab where it is already open, and a file at its page. ⌃2 opens the next, up to ⌃9. The selected row stays as it was. |
| 2 | **Not counted** | Headers and the Files line have no number: ⌃1 is the first result under them. |
| 3 | **The last in view** | ⌃8 here: the next row is more than half out of view, so it has no number. Scroll and the numbers follow once the list stops: ⌃1 is always the top row you can see, and a row gone under the Files line is not counted. |
| 4 | **⌃1–9 Open 1–9** | The hint, after Open's (and Background's), while the keys are set; not while a list of values is open. |

They count the same in the files' own block and in one list. In the note's actions (Ctrl / ⌘ + K) and in a
list of values they do nothing, and a digit without the modifier types as usual. On a phone or tablet they
work with a hardware keyboard; a phone shows no numbers, as it shows no key hints. Search in this note keeps
its lines to ↑ ↓ and Enter.

### Open the first nine results, on ⌘

Settings → Open & keys → *Keys in Jet*, with ⌘ chosen.

![Open the first nine results, on ⌘](media/ref-nth-keys-setting.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **The keys** | The modifier with 1 to 9. Click them and press ⌃, ⌘ or ⌥ (Ctrl or Alt elsewhere), alone or with a digit. A modifier another key already uses with a digit is refused, with which one. |
| 2 | **Obsidian's tab keys** | With ⌘ (Ctrl elsewhere), Jet's window takes ⌘1–9 while it is open, so Obsidian's tabs do not move. |
| 3 | **↺ Off** | Turns the number keys off again, the default. |

### Ranked lower

`japan budget`, with the folder *Finances* ranked lower (Settings → Results → *Pinned and ranked lower*), the list scrolled to its end. A pinned note comes first in its own section instead, with a pin before its title.

![Ranked lower](media/ref-ranked-lower.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **The other sections** | *Titles*, *In text*, *Files* and *By meaning* list every result that is not ranked lower, each counting the rows it still lists. |
| 2 | **Ranked lower** | One section at the very end, after every other result and, in one list, after every file. Its line names what lowered them: a folder, or a note by its title; several are cut with … when too long. |
| 3 | **Each row as it was** | A text match keeps its line, a title its look, in the order of its section and then its rank. Still found, and never pushing another result out of the list. |

### Quick actions

`shopping`, the pointer over *Weekly meal plan*, and ⋯ clicked (the default slots: Open in background and Pin).

![Quick actions](media/ref-quick-actions.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **The quick actions** | Your four slots, left to right, on the row under the pointer, in place of its date. An action a row does not have (*Insert link* on a PDF) leaves its icon out. |
| 2 | **⋯** | The suggested actions not on the bar, then *All actions…*; with all four slots filled, the note's actions (Ctrl / ⌘ + K) at once. |
| 3 | **Its key** | At the right of each action that has one. |
| 4 | **Rank lower** | This note, its folder or its top folder, in a menu beside it; once lowered, *Rank normally*. |

### Files in the results

With *Search files* on, `lava-loiça`: notes first, then the files block; Ctrl / ⌘ + Shift + ↓ jumped to the quote, its page drawn with the words marked.

![Files in the results](media/ref-files.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **The Files line** | How many files were found, and where they are: *below the notes* or *in the list*. |
| 2 | **Jump to files** | Ctrl / ⌘ + Shift + ↓ selects the first file; ↑ ↓ then move from file to file. With files in one list, it selects the next file. |
| 3 | **Block · List** | Files in their own block under the notes, or in one list ranked with them. Ctrl / ⌘ + L switches. |
| 4 | **Files** | The files block, with its count. |
| 5 | **Kind** | What the file is: PDF, DOCX, XLSX, PPTX, EPUB, EML, Image… |
| 6 | **Where in it** | The page, slide, sheet, chapter or rows the line comes from; *+2 more pages* when others hold your words too. |
| 7 | **Page and hit** | The page shown and the hit on it; ↑ ↓ beside it, or Ctrl / ⌘ + G, walk the hits. |
| 8 | **The file** | Its kind, size and date (and pages, author or title when the file has them). |
| 9 | **The page itself** | A PDF page as Obsidian draws it, or the picture, with the words marked on it. Under a PDF's page, the lines of it that hold the words, up to 10; a long line shows the part around its best hit. |
| 10 | **Open at page** | Enter opens the file at that page in Obsidian's own viewer. |

### File kinds and filters

What *Search files* reads, by kind. `kind:` and `ext:` keep only those files, as chips, like any filter: `kind:pdf quartz`, `kind:files kyoto`, `ext:csv`. `kind:note` keeps only notes. With nothing typed, `ext:csv` alone lists every CSV file, the most recently changed first (or in the order chosen), as a note filter alone lists its notes: the first 50, the count of all of them on the header. In one list, notes and files come by that same order, and the header counts them all. A word typed ranks them by it.

| `kind:` | Files | Where a hit is |
|---|---|---|
| `pdf` | pdf | page |
| `word` | docx, docm, dotx, odt, ott, fodt, rtf; doc, dot and pages with *Older Office formats* | page or part |
| `sheet` | xlsx, xlsm, xltx, ods, ots, fods; xls and numbers with *Older Office formats* | sheet and rows |
| `slides` | pptx, pptm, ppsx, potx, odp, otp, fodp; ppt and key with *Older Office formats* | slide |
| `ebook` | epub, fb2, html, htm, xhtml; mobi and azw3 with *Older Office formats* | chapter |
| `image` | png, jpg, jpeg, webp, gif, bmp, tif, tiff: found by name and kind; their text with *Search text in scans and images* on | the picture, or a TIFF's page |
| `text` | Plain text, data and code: txt, csv, json, yaml, log, tex, bib, srt, vtt, py, js, ts and over a hundred more | lines or rows |
| `canvas` | canvas, excalidraw, ipynb | the board or notebook |
| `mail` | eml, mbox; msg with *Older Office formats* | message |
| `files` | every file above | |

Limits, for each file: the size set in *Skip files larger than* (200 MB by default; at most 2 GB), 6,000 pages, 512 MB unzipped, 5 MB of text and 20 seconds of reading (90 seconds after *Retry*). A file over a limit is listed in *Skipped files*, by name, and its name stays searchable. A file over the size is under *Too large*: *Index anyway* lifts the size limit for it, up to 2 GB; a file over 2 GB is never read, so it is offered only *Never index*. A file over a limit of the read itself is under *Over a reading limit*: a slow one is offered *Retry*, and one over a limit nothing lifts (6,000 pages, 512 MB unzipped, a sheet's cells and the like) only *Never index*.

### Start reading your files?

Turning *Search files* on asks first: what Jet found, by kind, how long reading takes at each speed, and the space the index needs. Here, a vault of about 2,300 documents, so the speeds differ by minutes.

![Start reading your files?](media/files-start.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Files to read** | Every file Jet can read, apart from those left out. |
| 2 | **By kind** | How many files of each kind, and their size. |
| 3 | **Time** | How long the first reading takes at each speed: *Gently* uses one core, *Balanced* two, *Fast* three. Names are searchable at once; the text comes as each file is read. |
| 4 | **Disk** | The space the files index will take, outside the vault. |
| 5 | **Not included** | Scans and images: their text is read only with *Search text in scans and images*. *Set up…* opens it. |
| 6 | **Left out** | Folders and files left out, and Obsidian's excluded files. *Review* shows them. |
| 7 | **Start reading** | Starts, at the speed chosen. *Not now* leaves Files off. |

### Skipped files

Settings → Files → *Skipped files* → *Review…*, or the command *Review skipped files* while Files is on: every file Jet could not read, grouped by why.

![Skipped files](media/files-skipped.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Skipped · Never indexed** | The files Jet could not read, and the ones you chose never to index. |
| 2 | **Filter** | Narrow the list by name or folder. |
| 3 | **Group and sort** | Group by reason, or not; sort by name, size or folder. |
| 4 | **Reasons** | Each reason as a chip with its count: *Scans and images*, *Password protected*, *Too large*, *Over a reading limit*, *Damaged*, *Not supported*, *Too long*, *Waiting for sync*. |
| 5 | **What to do** | Why the files are skipped, and how to make them searchable. |
| 6 | **A group's buttons** | *Set up…* for scans; *Raise limit…* and *Index anyway* for the whole group for files too large (a file over 2 GB is left out of it); *Retry all* for the other groups, but not for a reading limit; *Never index these*. They act on the files the filter shows. |
| 7 | **A file** | Its name, folder and size. |
| 8 | **Retry · Never index** | Read it again (with more time), or leave it out for good; *Undo* in the notice takes that back. A file too large offers *Index anyway* instead, a slow file *Retry*, and a file over 2 GB or over a limit nothing lifts only *Never index*. |
| 9 | **Show · Open** | Show the file in the file list, or open it. |

On macOS, a file online only (in iCloud Drive, for example, not downloaded) is never downloaded by Jet: it waits, listed under *Waiting for sync*, and Jet looks again after a minute, ten minutes and an hour.

### Search text in scans and images?

Turning *Search text in scans and images* on shows what was found and what is downloaded, before anything is. The same vault: 14,395 scanned pages and 1,353 pictures, one to three hours of reading while the computer is idle.

![Search text in scans and images?](media/ocr-offer.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Found** | Scanned PDF pages and pictures in the vault. |
| 2 | **Scanned pages** | The Tesseract engine and the English language file, and each other language you choose. |
| 3 | **Images and photos** | The PP-OCR models for photos and screenshots, and the scripts they read. |
| 4 | **Text check** | A small model that skips pictures with no text, so photos of a garden are not read. |
| 5 | **Download** | The total, downloaded once from [jet-search-packs](https://github.com/eknowledger/jet-search-packs), each file checked against a SHA-256 in Jet's code. |
| 6 | **Time** | How long reading takes, with WebGPU and without. It runs only while the computer is idle, and can be paused. |
| 7 | **Languages…** | The languages to read; the vault's own come first. |
| 8 | **Download and start** | Downloads, checks and starts. Closing the window stops the download, and nothing is turned on. |

### Languages for scans and images

The languages found in the vault's files come first; English is always on. Each language is a small download.

![Languages for scans and images](media/ocr-languages.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Found in the vault** | Languages in other scripts that the files index holds, with how many words. |
| 2 | **A language** | Tick to read it; its size is on the right, *included* when nothing more is needed. |
| 3 | **The sum** | The languages chosen and what they add to the download. |
| 4 | **Use these** | Saves them. While scan and image search is on, what they need is offered for download. |

![Downloading](media/ocr-download.webp)

While it downloads, the window shows how far it is. Nothing is turned on until every file is in and checked.

---

## Settings

### Settings → Open & keys

Settings → Jet Search. The top of every page: its status, a search over all settings, and the pages.

![Settings → Open & keys](media/ref-settings-open.webp)

| # | Setting | What it does | Default |
|---|---|---|---|
| 1 | **Status** | Notes indexed, files indexed (with Files on), and the space Jet takes on this device. |  |
| 2 | **Search the settings** | Finds any setting by its name or what it does. |  |
| 3 | **Pages** | Open & keys, Results, Scopes, Meaning, Files, Index, Advanced. |  |
| 4 | **Open Jet** | The usual way: give *Jet Search: Search notes* a hotkey in Obsidian's Hotkeys (*Set a hotkey* goes there). |  |
| 5 | **Hotkey** | The hotkey Obsidian has for it. | None |
| 6 | **Double tap** | Two quick taps of one key, alone, open Jet: Shift, Ctrl, Alt / Option, ⌘ or the Windows key, or off. | Shift |
| 7 | **Double tap window** | How quickly the two taps must come. | 350 ms |
| 8 | **Open in a new tab** | Enter opens in a new tab, and Ctrl / ⌘ + Enter in the same tab. | Off |
| 9 | **Switch to opened tab** | If a result is already open in a tab, Enter switches to that tab. Ctrl / ⌘ + Enter still opens a new tab, or in the same tab when *Open in a new tab* is on. Open in background opens no second tab for it. | On |

### Settings → Open & keys → Keys in Jet

Every key inside Jet's window. Click a key and press the new one; ↺ puts its default back. A key another action already uses is refused, with which one; the hints in the window follow.

![Settings → Open & keys → Keys in Jet](media/ref-settings-keys.webp)

| # | Action | What it does | Default |
|---|---|---|---|
| 1 | **Reset all** | Puts every key back to its default. | — |
| 2 | **Open** | Open the selected note, or switch to the tab it is open in. | Enter |
| 3 | **Open in a new tab** | In a new tab (or the same tab, if *Open in a new tab* is on). | Ctrl / ⌘ + Enter |
| 4 | **Open to the right** | In a new pane to the right. | Ctrl / ⌘ + Alt / ⌥ + Enter |
| 5 | **Open in a new window** | In a new Obsidian window; Jet closes. On the desktop only. | Ctrl / ⌘ + Alt / ⌥ + Shift + Enter |
| 6 | **Open in background** | In a new tab behind the one you are in; Jet stays open, the row reads ✓ Opened. | Ctrl / ⌘ + Shift + Enter |
| 7 | **Open the first nine results** | A modifier with 1 to 9 opens the result at that place among the rows in view, as Enter does. Click its key (*Off*) and press the modifier: Ctrl (⌃), ⌘ or Option (⌥) on a Mac, Ctrl or Alt elsewhere. A modifier another key already uses with a digit is refused, with which one. With ⌘ (Ctrl elsewhere), Jet's window takes Obsidian's tab keys while it is open. | Off |
| 8 | **Create a note** | Named after the text (in the scope's folder, if one is on). | Shift + Enter |
| 9 | **Insert a link** | A link to the note, where you are writing. | Alt / ⌥ + Enter |
| 10 | **Copy a link** | A wikilink to the note (text you selected still copies as text). | Ctrl / ⌘ + C |
| 11 | **Copy the URL** | The note's `obsidian://` URL. | Ctrl / ⌘ + Shift + C |
| 12 | **Copy the path** | The note's full path on disk. | ⌘ + Ctrl + C on a Mac, Ctrl + Alt + C elsewhere |
| 13 | **Preview** | Show or hide the preview. | Ctrl / ⌘ + . |
| 14 | **Actions** | The note's actions. | Ctrl / ⌘ + K |
| 15 | **Words or meaning** | Words, meaning or both. | Ctrl / ⌘ + J |
| 16 | **Filters bar** | Show or hide the filters bar. | Ctrl / ⌘ + F |
| 17 | **Sort** | The next sort order. | Ctrl / ⌘ + Shift + S |
| 18 | **Explain** | Why the results are what they are: the preview turns into the explanation. | Ctrl / ⌘ + Shift + E |
| 19 | **Help for the search syntax** | Opens or closes help for the syntax, in the preview's place. A tap of Ctrl / ⌃, Alt / ⌥ or Shift (pressed and let go on its own), or a key with modifiers such as ⌘ + /; not the key of your double tap. | A tap of Ctrl / ⌃ |
| 20 | **Next hit** | The next hit in the preview. | Ctrl / ⌘ + G |
| 21 | **Previous hit** | The previous hit in the preview. | Ctrl / ⌘ + Shift + G |
| 22 | **Take the suggestion** | A value or a fix; the scope names in the text written as scopes; or the next scope of a shared name. | Tab |
| 23 | **The other choice** | On scope names, the other of *Another scope while one is on* (add or switch); on a shared name, the scope before. | Shift + Tab |
| 24 | **Jump to the files** | With *Search files* on: the first file; with files in one list, the next file. | Ctrl / ⌘ + Shift + ↓ |
| 25 | **Files block or list** | Files in their own block under the notes, or in one list ranked with them. | Ctrl / ⌘ + L |
| 26 | **Everywhere, and back** | Inside a scope: every scope out of the text, the same words in the whole vault; again, before you type on, the scopes back. Fixed: it is the double tap. | Shift Shift |
| 27 | **Show a tip for the syntax at the caret** | One line above the key hints says what the piece of syntax at the caret does (`-draft`, `#tag`, `edited:7d`), with help's key. | On |

### Settings → Results

![Settings → Results](media/ref-settings-results.webp)

| # | Setting | What it does | Default |
|---|---|---|---|
| 1 | **Excerpts** | The line around the best hit, under each result found in the text. | On |
| 2 | **Preview** | The selected note beside the list. Ctrl / ⌘ + . shows or hides it. | On |
| 3 | **Keep the last scope and filters** | Jet reopens with them, the filters written in the box as you typed them (their words left out); a kept chip shows a pin dot. | Off |
| 4 | **Filters** | Typed (`status:draft`, `#tag`, `edited:7d`, `kind:pdf`) or from the bar, with keys and values suggested. | — |
| 5 | **Fix a misspelt key** | `stauts:draft` offers *status:* on the line under the box; Tab fixes it. | On |
| 6 | **Search box readout** | How the line under the box says what Jet reads: *Icons* (the chips' icons), *Text* (in words, and the chips with them), or *None* (no reading; what Tab would do stays). | Icons |
| 7 | **Pinned and ranked lower** | The pinned notes and files, and the notes and folders ranked lower, each with ×; *Pin a note* and *Rank a folder lower* add one. A pinned note comes first in its section; the ones ranked lower are listed in one section at the end. | None |
| 8 | **Pins and lower ranks apply** | *In every order*: sorted by date or name, the pinned still come first and the lowered last. *In Best match only*: other orders ignore them. | In every order |
| 9 | **Quick actions** | A preview of the bar, then four slots, left to right on the row under the pointer, then ⋯. Drag a slot's handle, press ↑ ↓ on it, or click it for its moves, to move it; a slot's menu offers the actions in no other slot. With four filled, ⋯ opens the note's actions. | Open in background, Pin, None, None |

### Settings → Results → Quick actions

The pointer over slot 2.

![Settings → Results → Quick actions](media/ref-settings-quick-actions.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Preview** | The row under the pointer with the bar your slots give, then ⋯; a quieter row under it, with its date. |
| 2 | **The slot under the pointer** | Its icon lights in the preview. |
| 3 | **Handle** | Drag it to move the slot, with a line where it will land (a finger works too); focus it and press ↑ or ↓; or click it, or press Enter, for Move up, Move down, Move to the top and Move to the bottom. A screen reader hears where it went. |
| 4 | **Slot** | Left to right on the bar; an empty slot closes up. |
| 5 | **Its action** | Click to choose it from the slot's menu. |
| 6 | **With four filled** | ⋯ opens the note's actions (Ctrl / ⌘ + K) at once. |

### A quick action slot's menu

Slot 3's menu, with Open in background and Pin in slots 1 and 2.

![A quick action slot's menu](media/ref-settings-quick-menu.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **None** | Empties the slot; the bar closes up. The slot's own action is checked. |
| 2 | **By group** | Open, Organise, Copy and insert, Look: only the actions in no other slot (here not Open in background or Pin), so an action is on the bar once. |
| 3 | **notes only** | A file's row has no such action, and leaves its icon out. |

### Settings → Scopes

![Settings → Scopes](media/ref-settings-scopes.webp)

| # | Setting | What it does | Default |
|---|---|---|---|
| 1 | **Scopes** | *Find new scopes* proposes them from your folders, links and tags: tick and add. |  |
| 2 | **When typed, for every scope** | *Suggest*: the name is offered, Tab writes `in:Name` in its place. *Auto*: the name is the scope as soon as a space follows it. *in: only*: only after `in:` or `@`. A scope can choose its own. | Suggest |
| 3 | **Another scope while one is on** | When Jet writes a scope (Tab on a name, the bar's *In*, the scopes with nothing typed): *Add it* puts it beside the others; *Switch to it* takes the others out in the same step. A scope you type, paste, or that Auto reads, never takes one out. | Add it |
| 4 | **When you add another scope** | Which notes scopes side by side keep: *Notes in any of them* or *Notes in all of them*. `and` or `or` typed between them chooses for one search. | Notes in any of them |
| 5 | **When new ones appear** | After changes in your vault (a new folder that fits a pattern): *Tell me*, *Add them*, or *Do nothing*. | Tell me |
| 6 | **Add scope** | Make one by hand: a folder, a tag, a property or a link. |  |
| 7 | **A scope** | Its name, where it comes from, how many notes, its mode; *Edit* opens it. |  |

### Settings → Scopes → Edit

One scope, *Half Marathon*: a project with a folder, and notes elsewhere that name it in their `project:` property.

![Settings → Scopes → Edit](media/ref-settings-scope-edit.webp)

| # | Setting | What it does | Default |
|---|---|---|---|
| 1 | **Name** | The chip's label, and the word that starts the scope. | From the vault |
| 2 | **Aliases** | More words that start it, separated by commas. | None |
| 3 | **When typed** | This scope's own mode; it warns when Auto would catch the name in notes outside the scope. | Like every scope |
| 4 | **Matches** | Its rules; *Add rule* adds a folder, tag, property or link. |  |
| 5 | **A folder rule** | *Projects/Half Marathon*, with its subfolders: 12 notes. |  |
| 6 | **A property rule** | `project` → *Half Marathon*, by any link that opens the same note: 16 notes. |  |
| 7 | **Combine rules** | *Any rule*: a note in any rule. *All rules*: only notes in every rule. | Any rule |
| 8 | **Notes in this scope** | 17 here. Your edits are kept when scopes are generated again. |  |
| 9 | **Delete this scope** | Removes the scope, not its notes. |  |

### Settings → Meaning

The options show once the model is on.

![Settings → Meaning](media/ref-settings-meaning.webp)

| # | Setting | What it does | Default |
|---|---|---|---|
| 1 | **Search by meaning** | Turns it on: a small model (a download of about 31 MB, once, kept as an 8 MB file) gives each note a meaning, on your device. | Off |
| 2 | **A question shows** | What a question (how, what, why… or ending in ?) searches by itself: both, by meaning, or by words. | Both |
| 3 | **Both, shown as** | Two groups; found both ways first; or one list with a badge on each row (see *Configurations*). | Two groups |
| 4 | **Long searches go by meaning too** | Searches of six words or more also go by meaning. | Off |
| 5 | **Find answers (experiment)** | A question lists notes by the line that answers it and outlines that line in the preview. | On |
| 6 | **Notes** | How many notes have their meaning; *Rebuild* gives it again. |  |
| 7 | **Model** | The model in use and its size; *Remove the model* deletes it and turns meaning off. |  |

### Settings → Files

What Jet reads besides notes. The options show once *Search files* is on.

![Settings → Files](media/ref-settings-files.webp)

| # | Setting | What it does | Default |
|---|---|---|---|
| 1 | **Search files** | Reads the words inside the vault's other files, in the background, on this device. Turning it on shows what it will read, how long it takes and the space it needs. | Off |
| 2 | **PDF** | PDFs with text, page by page. | On |
| 3 | **Word, Excel, PowerPoint and OpenDocument** | docx, xlsx, pptx, odt, ods and odp. *Older Office formats* (doc, xls, ppt) shows here when the vault has some. | On |
| 4 | **Ebooks and web pages** | epub, html, rtf and fb2. | On |
| 5 | **Text and code** | Plain text, data and code files, by extension; edit the list in the box. | On |
| 6 | **Canvas and notebooks** | Canvas and Excalidraw boards, Jupyter notebooks. | On |
| 7 | **Mail and subtitles** | eml and mbox, srt and vtt. | On |
| 8 | **Skip files larger than** | Bigger files are listed in *Skipped files* instead: 50 MB, 200 MB, 1 GB or 2 GB, the most Jet reads of one file. | 200 MB |
| 9 | **Where files appear** | *Their own block* under the notes, or *One list* ranked with them. Ctrl / ⌘ + L switches it in Jet's window. | Their own block |
| 10 | **Work in the background** | *Gently* uses one core, *Balanced* two, *Fast* three (on a computer with enough cores). | Gently |

### Settings → Files, further down

![Settings → Files, further down](media/ref-settings-files-more.webp)

| # | Setting | What it does | Default |
|---|---|---|---|
| 1 | **Find files by meaning** | With *Search by meaning* on: a file's pages get a meaning too, so a question finds a page in other words. | Off |
| 2 | **Search text in scans and images** | Reads scanned PDF pages, screenshots and photos, on this device. Turning it on shows what is downloaded first; *Languages…* picks the languages to read. | Off |
| 3 | **Files index** | Its state; *Rebuild…* reads every file again, or only the scans and images. |  |
| 4 | **Text in scans and images** | How many scanned pages and images have been read. |  |
| 5 | **On this device** | Its size, outside the vault; *Clear* deletes it. |  |
| 6 | **Updated** | When it last took a change. |  |
| 7 | **Skipped files** | Files Jet could not read, and the ones you chose never to index; *Review…* lists them by reason. |  |

### Settings → Index

![Settings → Index](media/ref-settings-index.webp)

| # | Setting | What it does | Default |
|---|---|---|---|
| 1 | **Index** | Its state; *Rebuild* builds it again from the notes. |  |
| 2 | **Notes** | How many notes are in it. |  |
| 3 | **On this device** | Its size, outside the vault, one per vault; *Clear* deletes it. |  |
| 4 | **Updated** | When it last took a change. |  |

### Settings → Advanced

![Settings → Advanced](media/ref-settings-advanced.webp)

| # | Setting | What it does | Default |
|---|---|---|---|
| 1 | **Word forms** | *running* finds *run*, *meetings* finds *meeting*. |  |
| 2 | **Languages** | The languages whose word forms meet; *Change…* picks one or more. | English |
| 3 | **Folders and files to leave out** | Folders are never searched; a file left out keeps its name in the results but its text is not read. Obsidian's excluded files are left out too. | None |
| 4 | **Report issue** | *Open* shows the report window: read it, copy it, or open a GitHub issue with it filled in. |  |
| 5 | **Trace** | Records what Jet does for a few minutes, in memory: how long (5 to 60 minutes), and *Record* or *Stop recording*. It goes into the report. | 15 minutes |
| 6 | **Also record the next start** | For a problem that happens while Obsidian starts. It records once, then turns itself off. | Off |
| 7 | **Why is a note not found?** | *Explain a search* opens Jet on your last search with the explanation showing. |  |
| 8 | **Version** | Jet's version and build. *What's new* opens [What's new](#whats-new). |  |
| 9 | **Tell me what's new after an update** | A row at the top of Jet's list after an update or a new install, until you open What's new or hide it. Nothing happens at start. | On |

---

## Report and explain

### The Report issue window

From the command *Report issue*, or Settings → Advanced → *Report issue* → *Open*. What you see is what a copy puts on the clipboard.

![The Report issue window](media/ref-report.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **What happened** | A sentence of your own; it goes into the issue. |
| 2 | **The report** | Versions, device, vault size, the index, the worker, recent searches as numbers, every setting but how the next trace is set up, and the errors Jet caught. No note names or search text: settings that hold paths are told as counts. |
| 3 | **Scope names** | Adds the names of your scopes to the report. |
| 4 | **Names of enabled plugins** | Lists the other plugins you have on. |
| 5 | **Search text and note names** | Shows the real words and note names in a kept explanation, instead of tags such as `word#1`. |
| 6 | **Trace** | Starts or stops a recording, and adds it to the report. *Also record the next start* catches a start-up problem; *Include the full timeline* appears once there is a trace. |
| 7 | **Copy** | Puts the report on the clipboard as plain text. |
| 8 | **Open on GitHub** | Opens a new bug report in your browser with the form filled in. Jet sends nothing: you read it and press Submit there. |

### Explain a search

**Ctrl / ⌘ + Shift + E** in Jet's window turns the preview into the explanation. Here for the search `half marathon shoes`, with the note *Half Marathon* selected.

![Explain a search](media/ref-explain.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Tabs** | *This note* (the selected one), *The search*, and *A note I expected* (*A file I expected* while files are searched too, as here). **Tab** moves between them. With meaning on, *By words* and *By meaning* sit at the right: they explain the search as words read it, or as meaning did. |
| 2 | **The verdict** | Where the note ranks, and whether it holds every word. |
| 3 | **Where each word is** | For each word, whether the note has it, and where: its name, headings, other fields or body, and as which form. |
| 4 | **What moved it** | What lifted or lowered the note: how recently it changed, how many notes link to it, and a note that holds only some of the words. |
| 5 | **How this search was set** | Words or meaning, where (several scopes joined as the list takes them, by *or* or by *and*), the filters, the order and how many are listed. |
| 6 | **Report issue** | Adds this explanation to the report and opens the Report issue window, with the lines marked. |

A search with `or` lists each of its choices with the notes it finds on its own: *Either word: invoice (12 notes) · receipt (9 notes)*.

With a scope and nothing typed, *This note* says the selected note is one of the scope's recent notes: *Listed as a recent note in Health: one you opened.*, or *…, by its last edit.*, then *No word typed: the ones you opened last come first, then the ones edited last.* A pinned or lowered note keeps its place there, and says so. A note made while Jet is open says it is listed, and, until Jet has indexed it, that it has not yet.

With only filters and nothing typed, *This note* says *Listed: this filter keeps it.* (*these filters keep it* for several; *Listed: it is in Health, and this filter keeps it.* with a scope), then the order: *No word typed: with no word to rank by, the ones edited last come first.*, or the order chosen. Title only on beside the filters says the same, as the list is the same. A file listed by filters alone (`kind:pdf`) says the same of itself. *The search* says what is listed: *No word typed: the notes this filter keeps are listed.*, *the files…* for a file filter, and *the notes and files…* when the filter keeps both. With *Search files* on, Title only says *only the names of notes and files are searched* (*only file names* with a file filter).

In a scope that holds no note, *The search* says so in the ok tone, not as a warning, whatever is typed: *No word typed: Woodworking holds no note, so nothing is listed.* with nothing typed, *Woodworking holds no note, so no note is listed.* with words (the files its folders hold may still be listed). Scopes joined by *and* with no note in all of them say what the list says: *No note is in both Home and Cooking, so nothing is listed.*, and *No note is in both Home and a deleted scope, so nothing is listed.* with one of them deleted (*Where* says *in Home and a deleted scope*). A scope that holds notes, none of them with the words, still says *No note holds these words.* The list says the same as the tab: *Woodworking holds no note*.

A word that found nothing and was searched with another first letter reads *bitchen → kitchen*. *The search* tab says *bitchen found nothing as typed, so its first letter was tried: kitchen.*

### Explain, for a word with a wrong first letter

`bitchen`, *Kitchen Renovation* selected, Ctrl / ⌘ + Shift + E.

![Explain, for a word with a wrong first letter](media/ref-explain-first-letter.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **What it was searched as** | The word as typed, then the word Jet searched for; several, most notes first: up to three, then *and 2 more*. |
| 2 | **A typo of its first letter** | Where the note has it (name, other fields, body), and how it was found. |

### Explain, for a scope's recent note

`Health` and **Tab**, nothing typed, the first note selected, Ctrl / ⌘ + Shift + E.

![Explain, for a scope's recent note](media/ref-explain-recent.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Why it is listed** | With nothing typed, the list is the scope's recent notes: *Listed as a recent note in Health: one you opened.*, or *…, by its last edit.* A note made while Jet is open says it is listed, and, until Jet has indexed it, that it has not yet. |
| 2 | **Their order** | The ones you opened last come first, then the ones edited last. A pinned or lowered note keeps its place among them, and says so; a search moves it. |
| 3 | **How this search was set** | Where: the scopes as the list joins them; the order, opened or edited last first. |

### Explain, for a scope that holds no note

`Woodworking` and **Tab**, a scope with no note in it, nothing typed, Ctrl / ⌘ + Shift + E.

![Explain, for a scope that holds no note](media/ref-explain-empty-scope.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Nothing is listed** | *No word typed: Woodworking holds no note, so nothing is listed.* Not a warning: the search is fine. The list says *Woodworking holds no note* too. |
| 2 | **How this search was set** | Where: the scope, as the list names it. |

### Explain, for words typed in a scope that holds no note

The same scope, `pace` typed.

![Explain, for words typed in a scope that holds no note](media/ref-explain-empty-scope-words.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **The list** | *Woodworking holds no note*, as the tab says it. |
| 2 | **Why** | *Woodworking holds no note, so no note is listed.*, not *No note holds these words.*: there was nothing to search in. |

### Explain, for a note listed by a filter alone

`#cooking` as a filter, nothing typed, the first note selected, Ctrl / ⌘ + Shift + E.

![Explain, for a note listed by a filter alone](media/ref-explain-filters-alone.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Why it is listed** | *Listed: this filter keeps it.*, the scope named too when one is on. |
| 2 | **Their order** | With no word to rank by, the ones edited last come first; another sort lists in its own order. |

---

## What's new

### The What's new window, part by part

The command *What's new*, then → twice: 0.9.0's *Files*, across the window.

![The What's new window, part by part](media/ref-whats-new.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **All changes** | Opens and closes the map of every release, over the change. **L** does the same. It starts closed each time. |
| 2 | **Version** | The installed release and the day it came out. |
| 3 | **The change** | *New*, *Changed* or *Fixed* as a coloured label, its release and date, its name, one sentence on what it does, and its points, each a part of it with an example. |
| 4 | **Read it in the guide** | Its section of the guide, in your browser. |
| 5 | **Its recordings** | What changed, close up (see [A change's recordings](#a-changes-recordings)), and its screenshots, one under another, each the page's width; the page scrolls. |
| 6 | **Previous, Next** | The page before and after, across releases, each button naming it; **←** and **→** do the same. Between them, where you are: *3 of 11 in 0.9.0*. |
| 7 | **Full changelog** | The whole changelog, in your browser, at this release. |
| 8 | **Done** | Closes the window, as Esc and × do. With the map open, Esc closes the map first. |

### The map of every release

**L** on 0.9.0's *Files*: the map over the page, 0.9.0 open, *Files* selected.

![The map of every release](media/ref-whats-new-map.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **A release** | A bar with its version, its date and how many pages. → or Enter opens it; ← closes it. The release of the page shown is open, the others closed. |
| 2 | **New, Changed, Fixed** | An open release's pages, under the kind of change; ↑ ↓ go over these headings. |
| 3 | **The page shown** | ↑ ↓ move without changing the page; Enter or a click shows a page and closes the map. |
| 4 | **More in 0.9.0** | The release's other changes, together on its last page, and how many. |
| 5 | **Keys** | The map's keys. **L** or Esc closes it without moving. |

### A release's other changes

The last page of 0.9.0: the changes without a recording, a screenshot or text of their own.

![A release's other changes](media/ref-whats-new-more.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **More in 0.9.0** | One page at the end of the release; a release with no other page calls it *What changed in 0.9.2*. |
| 2 | **New, Changed, Fixed** | Its changes under the kind of change, only the kinds it has. |
| 3 | **A change** | Its name, its sentence and the detail from the changelog, and *Read more in the guide* when the guide has a section for it. |

### After an update

Shift Shift after an update or a new install, with nothing typed.

![After an update](media/ref-whats-new-row.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **What's new** | The version and its first changes, above every other row, with nothing typed and while you search. Click it, or ↑ from the first result and Enter, to open What's new. |
| 2 | **Hide** | Hides it until the next update. It also goes once What's new has been opened, from here, the command or the Version card. |
| 3 | **Still the first result** | The selection starts on the first result, so Enter opens it as always. |

### A change's recordings

0.3.0's *Scopes*: the first of its two recordings, playing, and the line that says what is below it.

![A change's recordings](media/ref-whats-new-media.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **The recording** | What changed, close up, with the keys pressed under it; the page's width, at its own shape. It plays by itself, muted, while it is in sight, unless the system asks for reduced motion; then its still shows, with a play button. |
| 2 | **Below** | What follows under it: the change's other recordings and screenshots, one under another; the page scrolls to them. |
| 3 | **Pause** | Pauses the recording where it is; Play goes on. **Space** does the same, for the recording you are on or else the one in sight. |
| 4 | **Enlarge** | The recording at the size of Obsidian's window. **F** does the same. |

### A change's screenshot

0.9.0's *Files in the window*: the Files line, its first number pointed at.

![A change's screenshot](media/ref-whats-new-shot.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **A number** | One of up to five parts of the screenshot. Point at it, or Tab to it, and the rest dims; a click (a tap) keeps it so until the next click, or a click on the screenshot. |
| 2 | **Its label** | What that part is and does, beside it. |
| 3 | **Point at a number** | Under the screenshot: how many parts it has. **F** or *Enlarge* shows it at the size of Obsidian's window, with its numbers. |

### A recording, enlarged

**F** on 0.3.0's *Scopes*: the recording at the size of Obsidian's window.

![A recording, enlarged](media/ref-whats-new-big.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **The change** | Its name, and where it is among the pages. |
| 2 | **Back to What's new** | Back to the window, the recording at the same moment; **F** and Esc do the same. |
| 3 | **Keys** | **Space** pauses, **← →** go on to the next page's first recording or screenshot (back to the window at a page without one). |

### A recording on its way

0.6.0's *Answers*, before its files have landed.

![A recording on its way](media/ref-whats-new-loading.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **On its way** | Its place, at the recording's own size, with what it is and how big, and its still as soon as that lands; the text above is there at once. |

### A recording that could not be loaded

0.6.0's *Answers*, while its files could not be downloaded.

![A recording that could not be loaded](media/ref-whats-new-failed.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Couldn't load** | Offline, or when neither GitHub nor its copy on jsDelivr sent the file after a few tries: the text still says what changed. A screenshot says the same. |
| 2 | **Retry** | Downloads it again. |

---

## Configurations

### Both, shown as two groups

The default: the notes found by words, then what only meaning found. A long group folds (*43 more by meaning · Show them*).

![Both, shown as two groups](media/ref-both-groups.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **By words** | Notes with your words, best first. |
| 2 | **Also by meaning** | Meaning found this note too. |
| 3 | **By meaning** | Notes only meaning found: other words, the same subject. |

### Both, found both ways first

Settings → Meaning → *Both, shown as*: *Found both ways first*.

![Both, found both ways first](media/ref-both-first.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Found both ways** | Notes words and meaning both found: the surest. |
| 2 | **By words** | Then the notes only words found. |
| 3 | **By meaning** | Then the notes only meaning found. |

### Both, as one list

*Both, shown as*: *One list*: ranked together, a badge on each row.

![Both, as one list](media/ref-both-ranked.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **One list** | Every note, ranked together. |
| 2 | **both** | Found by words and by meaning. |
| 3 | **by meaning** | Found by meaning only. |
| 4 | **by words** | Found by your words only. |

### A narrow window

Under 760 px wide, the preview steps aside and the list takes the width.

![A narrow window](media/ref-narrow.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **The list, full width** | No preview, whatever the setting; widen the window and it comes back. |
| 2 | **Its line** | Each result keeps its line, so you can still tell them apart. |

### Compact: excerpts and preview off

Settings → Results: *Excerpts* off and *Preview* off. One row per note.

![Compact: excerpts and preview off](media/ref-compact.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **A row** | The note's name, folder and date; no line under it. |
| 2 | **Preview key** | Ctrl / ⌘ + . shows the preview for this search. |

---

## Usage patterns

### Searching inside a scope

`half marathon physio`, then Tab: `in:"Half Marathon"` is written where the name was, and the rest of the text searches inside it.

![Searching inside a scope](media/ref-scope.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **The scope** | A chip in the text, where the name was. Ctrl / ⌘ + Z gives the name back; × or Ctrl / ⌘ + Backspace takes it out. |
| 2 | **How Jet reads it** | *Only* the scope's notes, *ranked by* the words. |
| 3 | **Where from** | The list comes from the scope. |
| 4 | **Groups** | Notes named so first (*Titles*), then notes that mention it (*In text*). |
| 5 | **Why it is in** | In *Areas / Health*, outside the project's folder: *via project* says its `project:` property put it in. |
| 6 | **Create here** | Shift + Enter creates a note named after the words, in the scope's folder. |
| 7 | **Everywhere** | Shift Shift: the scopes out, the same words in the whole vault; again to write them back. |

### A scope on Auto

*Home Server* is set to Auto: its name and a space are the scope, with nothing to press; Backspace selects the chip.

![A scope on Auto](media/ref-scope-auto.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Read as the scope** | No Tab needed: the name in the text is the scope, typed, pasted or chosen again. |
| 2 | **Its card** | Selected (Backspace right after it), its rules and how many notes; it shows on hover and on a click too. |
| 3 | **Keep as a word** | Backspace again writes `"home server"`, a word, not the scope; Ctrl / ⌘ + Backspace takes it out. |
| 4 | **The scope's notes** | With nothing else typed: its notes, newest first. |

### Two scopes of one name

`photography exposure`, then Tab twice: an area and a resource folder are both called *Photography*; the first Tab searches both, the second the area alone.

![Two scopes of one name](media/ref-scope-two.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **One of them** | `in:"Photography Areas"`: the area alone, its kind muted on its chip. `in:Photography`, the name alone, is both scopes, never just the bigger one. |
| 2 | **How Jet reads it** | *Only Photography (Areas)*: the kind in brackets and muted, as the line says it in every style. |
| 3 | **Which one** | Tab writes the next one in its place, then both again; Shift + Tab goes back. |
| 4 | **Where from** | The list comes from the scope. |

### Filters with words

`#recipe/french ` became a chip, then `pommes` searches inside it.

![Filters with words](media/ref-chips.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Tag chip** | A tag as a filter, where it was typed; a parent tag (`#recipe`) keeps its children. ← → step over it. |
| 2 | **Words** | Searched in the notes the chip keeps. |
| 3 | **How Jet reads it** | *Only* the tag, *ranked by* the words. |
| 4 | **The tag it has** | Why it passed the filter. |
| 5 | **More hits** | More hits in the note than its line shows. |

### Joined by or and and

`kitchen invoice or receipt`: between words alone, `or` is a word, underlined with dots; the line under the box says what Tab would make.

![or between words: what Tab would make](media/ref-join.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **A dotted or** | A word for now: *to be or not to be* stays whole. |
| 2 | **As it reads** | Every word ranks the notes, `or` among them. |
| 3 | **What Tab makes** | Tab writes brackets around the search: *(kitchen and invoice) or receipt*, as `and` goes before `or`. |

- **Where you type them**: `or` and `and` stay in the text. Beside a filter or brackets they join at once; between words alone, Tab writes brackets around the search first, so *to be or not to be* stays whole.
- **What goes first**: `and` before `or`, and a space is `and`; brackets group. A `(` still open reads to the end; a `)` that closes no `(` is said on the line and left out of the search.
- **What words mean**: words at the top rank the notes; words in brackets or on one side of `or` must be there.
- **Scopes too**: a scope is a piece like a filter, and joins the same way: `(in:Health or #home) tiles`, `(invoice or in:Health)`.
- **The text is the search**: the joiners stay in the text as typed, so a search reads the same typed, pasted or chosen again.
- **Not run as written**: more than 32 words and choices at once, or a left-out word or `title:only` on one side of an `or`, is said in the list instead (*Too many choices to search at once*), never run as something else.
- **The order**: notes with more of the choices first; with a filter among them, the notes with the word before the ones that only pass the filter.

### The line under the box

`#recipe (rating:5 or #vegetarian) pasta`: what a note must have, grouped as typed, then the word that ranks.

![The line under the box](media/ref-readout.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **A joiner** | `or` beside a filter joins at once; brackets group. |
| 2 | **Only** | What a note must have, joined as the text says: here *#recipe and (rating 5 or #vegetarian)*. A left-out word is here too: `-cherokee`, or *without cherokee* in words. |
| 3 | **Ranked by** | The words that only rank the notes. |
| 4 | **The line** | Its height stays when it has nothing to say. *Search box readout* (Settings → Results) says it with icons, in words, or not at all. |

### Several scopes joined by and

`health and half marathon`, then Tab: both names written as scopes, joined by the `and` typed.

- **Side by side**: `in:Home in:Cooking` keeps the notes in any of them, or in all of them, as *When you add another scope* says.
- **The joining word**: `and` or `or` typed between them chooses for this search; it is tinted as every joiner is.
- **Tab on names**: every scope name in the text becomes a scope at once, joined as the text joins them; with a scope already on, beside it (or in its place, with *Switch to it*).
- **Where from**: *in Health and Half Marathon*, only the notes in both.
- **None in both**: the list says *No note is in both Home and Cooking*, calm, with *Why?*; Backspace at the start writes them as `(in:Home or in:Cooking)`, the notes in either. A scope deleted since stays in the search, as *a deleted scope*: *No note is in both Home and a deleted scope*.
- **Ctrl / ⌘ + K**: *Notes in all scopes* or *Notes in any scope* writes the other join into the text.

### A misspelt key

`stauts:done`: no note has a *stauts* property.

![A misspelt key](media/ref-fix-it.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Underlined** | The key no note has. |
| 2 | **Fix** | Tab writes *status:* in its place; the value stays. |
| 3 | **Meanwhile** | Until it is fixed, the text is searched as words. |

### A word with a wrong first letter

`bitchen`, which finds nothing as typed.

![A word with a wrong first letter](media/ref-searched-for.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Searched for** | What Jet searched for instead, on the first section's header, muted. It shows only while a row in the list holds a correction, and goes as soon as the word you type finds something itself; no row moves when it comes or goes. |
| 2 | **The word it searched for** | The first letter replaced (`bitchen`), missing (`itchen`), extra (`skitchen`) or swapped with the second (`iktchen`), within the word's usual typo budget. The words found as typed stay as typed; a typo near several words names two, then *and 1 more*. |
| 3 | **Its notes** | Ranked as other typos are, below anything found as typed. Only a word of 4 letters or more that finds nothing in any other way is tried, and not in Chinese, Japanese, Thai, Lao, Khmer, Burmese, Arabic or Hebrew. |

### When nothing matches

`ryokkann`: no note has it.

![When nothing matches](media/ref-nothing.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **No results** | Nothing matched, even with typos forgiven. Calm, with an info icon, not an error: every list that finds nothing looks the same. *Why?*, with its key, opens the explanation. |
| 2 | **Did you mean** | The spelling your notes use (*ryokan*, with how many notes); Enter searches it. |
| 3 | **Create** | A new note with this name: Shift + Enter. |

### When the scope holds no note

`Woodworking` and **Tab**, a scope with no note in it, then `pace`.

![When the scope holds no note](media/ref-empty-scope-list.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **The scope holds no note** | *Woodworking holds no note*, not *No results for …*: the words were not the problem. *Why?* opens the explanation, as on every list that finds nothing. Several scopes, none with a note: *No note is in Woodworking or Pottery*. A scope with notes, none of them with the words, still says *No results for …*. (Scopes joined by *and* with no note in all of them have their own line, *No note is in both Woodworking and Pottery*, and no cards: Backspace makes it the notes in either.) |
| 2 | **What to do** | *Search everywhere, or create the note in it.* (*in Woodworking*, the first scope, for several). With chips alone there is no text to name a note after: *Search everywhere.* No other spelling is offered: it would be searched in the same empty scope. |
| 3 | **Search everywhere** | The same search in the whole vault, with how many notes it finds there. By meaning or with Title only it has no count, as the count is of the words. |
| 4 | **Create** | A note named after the words, in the scope: Shift + Enter. |

### When the scope holds no note, with filters alone

`Woodworking` and **Tab**, then `#cooking` and a space: a tag filter, nothing typed.

![When the scope holds no note, with filters alone](media/ref-empty-scope-filters.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **The scope holds no note** | *Woodworking holds no note*, not *No notes match these filters*: the filters were not the problem. The same with the scope alone, with Title only, by meaning and in any order; a scope with notes, none of them kept by the filters, still says *No notes match these filters*. |
| 2 | **The way out** | No line and no card under the notice: with nothing typed there is no name for a note. Backspace twice, or Ctrl / ⌘ + Backspace on the chip, takes the scope off; type a name to create the note in it. |

### Obsidian's own operators

`line:(tomatoes compost)`: `line:`, `section:`, `block:`, `task:` and `/regex/` are Obsidian's search. What they take, its brackets and spaces included, is handed over as typed; Jet does not read those brackets as its own.

![Obsidian's own operators](media/ref-core-search.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Hand-off** | Enter runs it in Obsidian's search pane. |
| 2 | **Jet's results** | Meanwhile, Jet searches the words it can read. |

### Search in this note

The command *Jet Search: Search in this note*, in the *Itinerary*, with `train`.

![Search in this note](media/ref-in-note.webp)

| # | Part | What it does |
|---|---|---|
| 1 | **Lines** | Every line of the note with the words, in order, and how many. |
| 2 | **A line** | The line, its words marked, and its line number. |
| 3 | **Jump** | Enter jumps to the line in the note. |
