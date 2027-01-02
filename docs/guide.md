# Jet Search: usage guide

Jet is a fast search for Obsidian: names as you type, the full text of every note in any language,
filters, scopes, search by meaning that can answer a question with the line that holds the answer, and the words
inside your PDFs, Office files and scans.
Everything below was recorded in the [demo vault](../demo-vault) (an invented person's notes:
projects, areas, recipes in eight languages, a journal). The keys pressed show under each window.

**Reference.** Every part of the window and every setting, numbered and explained: [the reference](reference.md).

**Keys.** "Ctrl / ⌘" means Ctrl on Windows and Linux, ⌘ on a Mac; "Alt / ⌥" likewise. Every key inside
Jet's window can be changed (see [Your keys](#your-keys)).

**Contents**: [Open and close](#open-and-close) · [Find by name](#find-by-name) · [Find by content](#find-by-content) ·
[Every language](#every-language) · [Filters and properties](#filters-and-properties) · [Scopes](#scopes) ·
[Search by meaning](#search-by-meaning) · [Answers](#answers) · [Files](#files) · [Results](#results) · [Preview](#preview) ·
[Keys and actions](#keys-and-actions) · [In-note search](#in-note-search) · [When nothing matches](#when-nothing-matches) ·
[Explain a search](#explain-a-search) · [Index and settings](#index-and-settings) · [Report an issue](#report-an-issue) · [What's new](#whats-new) · [Themes](#themes) · [Mobile](#mobile)

---

## Open and close

### Open with Shift Shift
Tap **Shift** twice. Jet opens on your recent searches and the scopes you use most; ↑ ↓ pick one, **Enter**
runs it. The command *Jet Search: Search notes* opens it too, so any hotkey works. The double-tap key
(Shift, Ctrl, Alt / Option, ⌘ or the Windows key, or off) and its timing are settings.

![Open with Shift Shift](media/open.webp)

### Open with the selected text
Select text in a note, then Shift Shift: Jet opens searching for it.

![Open with the selected text](media/open-selection.webp)

### Esc, step by step
**Esc** lets a selected chip go, then clears the text (its filters and scopes with it), then closes Jet.
Once a result was opened in the background, Esc closes Jet and keeps the text. The footer's Esc says what
it does: *Clear*, *Close* or *Close help*.

![Esc clears the text with its scopes, then closes](media/esc.webp)

### Everywhere for a moment
Inside a scope, **Shift Shift** takes every scope out of the text and searches the whole vault with the same
words, in one undo step; Shift Shift again, before you type on, writes them back. The line under the box says
*Shift Shift Back to Cooking* meanwhile.

![Shift Shift widens to everywhere and back](media/widen.webp)

## Find by name

### Names as you type, typos forgiven
Names match in the same keystroke, before the full text arrives. Typos are forgiven: one in a word of 4–8
letters, two in longer words. A name spelled a little differently from the search stays in the list, after
the notes that hold every word as typed: `Recipe ideas` still lists *Recipie ideas*.

![Names as you type, with typos](media/name-typo.webp)

### Initials and parts of words
The letters of a name in order find it: `jtrip` finds *Japan Trip 2027*.

![Initials](media/initials.webp)

### Aliases
A note's aliases find it as its name does: `TLK` finds *The Lighthouse Keeper*.

![Aliases](media/aliases.webp)

### The exact name first
A note named exactly as you typed comes first, then notes that mention it.

![The exact name first](media/exact-first.webp)

## Find by content

### Ranked full text, with excerpts
Every word of every note is searched in the background; results come ranked, each with the line that
matched and its words marked. The preview shows the note at that line.

![Ranked full text with excerpts](media/full-text.webp)

### Typos in the text
`restik backup` finds the notes about *restic*. A wrong first letter too, when the word finds nothing
else: `bitchen` finds *kitchen*, and the list's header says *Searched for kitchen* while it does.

![Typos in the text](media/text-typos.webp)

![A wrong first letter, searched for as the word it was meant to be](media/first-letter.webp)

### Word forms
`planted` finds *planting* and *plants*: words meet their other forms, in every language Jet stems
(Settings → Advanced → Word forms).

![Word forms](media/word-forms.webp)

### Phrases
Words in quotes must stand together: `"first thursday"`.

![Phrases in quotes](media/phrase.webp)

### Leave words out
A minus leaves notes with that word out: `tomatoes -cherokee`.

![Leave words out](media/exclude.webp)

### Either, or both: `or` and `and`
`or` and `and` join what is on either side of them, where you type them. A joiner that joins is tinted, and the
line under the box reads the whole search: `(#garden or #home) compost` is *Only (tagged #garden or tagged
#home) · ranked by compost*.

![or and and, where you type them](media/join.webp)

- Beside a filter or brackets they join at once: `#garden or #home`, `status:draft or edited:2025`.
- Between words alone, `or` stays a word, underlined with dots, so *to be or not to be* is searched as it is.
  **Tab** writes brackets around the search, and then it joins: `kitchen invoice or receipt` becomes
  `(kitchen invoice or receipt)`. The line says what Tab would make first.
- `and` goes before `or`, as in logic, and a space is `and`: `kitchen edited:2025 or created:2024` is
  *(kitchen and edited 2025) or created 2024*. Brackets group: `kitchen (invoice or receipt)`.
- Words at the top only rank the notes; words inside brackets or on one side of `or` must be there.
- A scope is a piece of the search like a filter, and joins the same way: `(in:Health or #home) tiles` keeps
  the notes in Health or tagged #home. A scope's name is offered inside brackets and on one side of an `or` too,
  and **Tab** writes the scope where the name is: `(invoice or health)` becomes `(invoice or in:Health)`,
  *invoice, or a note in Health*.
- A choice can be words, a phrase in quotes, a filter, or several of them: `"floor tiles" or countertop`,
  `#home or budget`.
- `or` or `and` with nothing after it yet is left out while you type; inside quotes it is a word.
- A `(` still open reads to the end of the search while you type. A `)` that closes no `(` is said on the line
  under the box and left out: the rest is searched as it reads.
- A search Jet cannot run as written is said in the list instead, never run as something else: more than 32
  words and choices at once (*Too many choices to search at once*), or a left-out word or `title:only` inside
  either side of an `or` (`(invoice or -draft)`, `(invoice -draft) or receipt`). Put the left-out word or
  `title:only` beside the brackets.
- The joiners stay in the text as you typed them, so a search reads the same typed, pasted or chosen again
  from the recent searches. Scopes join as filters do (see
  [Several scopes in one search](#several-scopes-in-one-search)).

### Headings and tags count more
A word in a note's name, headings or tags weighs more than the same word in its text.

![Headings count more](media/headings.webp)

## Every language

### Languages written with spaces
French, Spanish, Portuguese, German, Italian…: accents and case do not matter.

![Several languages](media/languages.webp)

### Chinese and Japanese
No spaces needed: `味噌汁`, `番茄`.

![Chinese and Japanese](media/cjk.webp)

### Right to left
Arabic and Hebrew show right to left: `شوربة`.

![Right to left](media/rtl.webp)

## Filters and properties

Type a filter and a space: it becomes a chip where you typed it, and the words around it stay. Chips combine with
each other and with words, joined by a space (and), `and` or `or` ([Either, or both](#either-or-both-or-and-and)).

| Filter | Keeps |
|---|---|
| `#tag`, `#parent/child` | notes with the tag (a parent tag keeps its children) |
| `key:value` | a property: `type:book`, `status:active`, `rating:5` |
| `path:Folder` | notes in a folder |
| `edited:7d`, `created:30d` | notes changed or made in that time (`d`, `w`, `m`, `y`), or around a date ([Dates](#dates)) |
| `links:[[Note]]`, `has:links` | notes that link to a note, or have links |
| Title only (Ctrl / ⌘ + F) | names only, not the text |

### Chips in the box
A filter is a chip once it is finished: a space after it, the caret moved away, **Enter**, or another window
taking the focus. While you type it, it is tinted and not searched yet; the list stays as it was. With nothing
else in the box, the line under it says *Typing a filter…* and the list waits for it. A scope's name being typed
(`in:cob`, `in:"Photography Ar`, or an Auto scope's name before its space) is searched as its words until then,
and quotes typed around a name never make it a phrase.

- **← →** step over a chip as one character, **Shift** selects across it, and **Alt / ⌥** or **Ctrl / ⌘**
  move by word or to either end.
- **Backspace** right after a chip, or one space past it, selects it; a second **Backspace** turns it back
  into its text, to edit. **Ctrl / ⌘ + Backspace** on a selected chip, or its ×, removes it with the `and`
  or `or` that joined it, so what is left still reads.
- **Ctrl / ⌘ + Z** undoes a run of typing at a time, or of **Backspace**, as a text field does; a pause or a
  caret move starts the next. Each change Jet writes is a step of its own: a value taken from the list, a fix,
  the bar, a chip's ×, Clear, a recent search, **Tab** on a scope's name.
- Copying or cutting gives the text as written (`edited:past 3 weeks`), so pasting makes the same chips.
- **Enter** finishes the filter you are typing, then opens the first result of the search with it (with the
  value list open, it takes the value).

![Backspace selects a chip, again turns it back into its text](media/chip-keys.webp)

### The line under the box
Under the box, one line says how Jet reads the search: *Only* what a note must have, a left-out word
included (`-cherokee`; in words, *without cherokee*), then *ranked by* the words that only rank. On its right,
what a key would do: **Tab** fixes a date or a key, writes the brackets for
an `or` between words, makes the scope names in the text scopes (*Tab in Atlas or Amber Studio*), or moves to
the next scope of a shared name (*Tab Only Photography (Areas)*); **Backspace** keeps a selected Auto scope as a
word; **Shift Shift** goes back to the scope you widened from. Settings → Results → Filters → *Search box
readout* picks how it says it: **Icons** (the default, the chips' own icons), **Text** (in words, and the chips
with them), or **None** (no reading; the key on the right stays). With nothing to say, the line is the
window's own colour and keeps its height, so the list never moves.

![The line under the box](media/readout.webp)

### Tags
![Tags as chips](media/tags.webp)

### Properties
![Properties](media/properties.webp)

### Paths
![A folder as a filter](media/path.webp)

### Links
![Notes that link to a note](media/links.webp)

### Dates
`edited:` and `created:` take a time back (`5w`, `5 weeks`, `past week`, `last 5 weeks`), a day, month or year
(`2026-03-14`, `2026-03`, `2026`, `today`, `this month`), a bound (`before 2026-03`, `after last week`,
`over 3 months ago`, `since 2026-01`, `up to 2026-03`, `<2026`, `>2026-01`) or a range (`2026-01..2026-03`,
`between 2026-01 and 2026-03`). Months by name read too, as a chip says them, with their year: `Jan 2026`,
`since Jan 2026`, `Jan – Mar 2026`, `before 14 Mar 2026`. `date` takes a bound, by the note's `date` property
(else the day it was made): `date after 2024`, `date over 2023`, `date<2026-01-01`, and with a colon too:
`date:past 3 weeks`, `date:up to 2024`. Spaces after a key's colon change nothing: `edited: past 3 weeks` is `edited:past 3 weeks`.

A date whose words may still go on (`past `, `between 14 Jan `) waits for the rest, with no chip yet. A date Jet
cannot read is underlined in red once it is finished, and the line says so; meanwhile it is searched as plain
text, as a value that reads as no filter always is.
When it is close to a form that reads, the line under the box offers it and **Tab** writes it: `past 2024`
becomes `after 2024`, `from 2024` `since 2024`, `until 2024` or `till 2024` `up to 2024`, `older than 3
months` `over 3 months ago`, `newer than 3 months` `past 3 months`, `in 2025` `2025`.

### Autocomplete keys and values
Type a key and a colon: Jet lists its values, with how many notes have each. ↓ and **Tab** take one.
After `created:` or `edited:` it lists today and the past 7, 30 and 90 days, those that begin with what you type
(`t` today, `3` the past 30 days), so **Tab** never puts one in place of a date you are typing. Once you begin a
value, a muted line names a month form it begins: in October 2026, `created:s` *since Oct 2025* and `created:ma`
*Mar 2026*.
With Files on, `kind:` lists the kinds of file, as the *Kind* button does, and `ext:` the extensions of the files,
each with how many files. Like the other lists, they count what the filters already on keep: after `kind:image`,
`ext:` lists the pictures' extensions and `path:` the folders that have pictures. The *Filter* button ends with
`ext` when Files is on. Several `kind:` (or `ext:`) filters keep what any of them keeps: `kind:image kind:note`
lists the pictures and the notes.

![Autocomplete](media/autocomplete.webp)

### Fix-it for a misspelt key
`stauts:done` is underlined, the line under the box offers *Fix to status:*, and the list shows what the fix
would find; **Tab** fixes it.

![Fix-it](media/fix-it.webp)

### Title only
**Ctrl / ⌘ + F** opens the filters bar; *Title only* searches names alone. What the bar adds or takes away is
written in the box, as if you had typed it.

![Title only](media/title-only.webp)

## Scopes

A scope is a group of notes: a project, an area, any folder, tag or property. Jet makes them from your
vault's own structure, and you can add your own.

### Scopes made from your vault
Settings → Jet → Scopes → *Generate…* proposes scopes from your folders, links and tags; tick and add.

![Generate scopes](media/scopes-generate.webp)

### A scope in the search
A scope is a piece of the search's text, as a filter is: `in:Name`, `@name`, or the name of a scope set to Auto.
Once finished it is a chip in its place, and the search runs in it. The line under the box says it: *Only
Cooking · ranked by garlic*.

### Name a scope while you search
Type a scope's name with other words: the name gets a dashed outline, and the line under the box says what
**Tab** makes (*Tab in Atlas*). The words are searched everywhere until then. **Tab** writes `in:Atlas` where the
name was, a chip at once; **Ctrl / ⌘ + Z** gives back the name as you typed it. With several names in the text,
**Tab** makes them all scopes at once, joined as the text joins them.

![A scope's name offered, Tab writes it](media/scope-tab.webp)

### `in:` and `@`
`in:cooking garlic` (or `@cooking`) searches inside the scope as soon as a space follows it. `in:` takes a
name with spaces in quotes (`in:"Half Marathon"`), or the start of one scope's name (`@coo`). While the words
after a name may still make a longer one (`in:Cobalt Re` for Cobalt Research), the chip waits.

![in: makes a scope chip](media/scope-in.webp)

### Two scopes of one name
A name two scopes share is both of them: `in:Photography` searches the notes in either. **Tab** on its chip
picks one (`in:"Photography Areas"`), **Tab** again the next, then both again; **Shift + Tab** goes back. The line
says which comes next. One of them shows its kind, muted: its chip reads *Photography · Areas* (*in Photography
(Areas)* with the line in words), the line under the box *Photography (Areas)*, and its recent search's row
*Photography · Areas*.

![Two scopes named Photography](media/scope-two-names.webp)

### Several scopes in one search
Scopes join as filters do, where you type them:

- Side by side, `in:Home in:Cooking`: as the setting *When you add another scope* says, the notes in any of
  them (the default) or in all of them. The list's header says *in Home or Cooking*.
- `and` keeps only the notes in both, `or` the notes in either, whatever the setting: `in:Health and in:"Half
  Marathon" pace`. When no note is in both, the list says so; **Backspace** at the start makes it the notes in
  either.
- `or` goes after `and`, as in logic: `in:Health or in:Cooking pace` is *Health, or Cooking with pace*. Brackets
  make one choice: `(in:Health or in:Cooking) pace`.
- **Ctrl / ⌘ + K** on a note offers *Notes in all scopes* or *Notes in any scope*, and writes the join into the
  text.
- A name that holds a joining word, such as *Research and Development*, stays whole.

![Scopes joined by or, and a filter, in brackets](media/scope-join.webp)

Settings → Jet → Scopes → *Another scope while one is on* acts when Jet writes a scope (**Tab** on a name, the
filters bar's *In* menu, the scopes listed with nothing typed): *Add it* puts it beside the others, *Switch to it*
takes the others out in the same step (**Shift + Tab** does the other). A scope you type, paste or that Auto
reads never takes one out.

![Several scopes](media/scope-several.webp)

### Auto
A scope set to *Auto* is read as the scope wherever its name is typed, once a space follows it: a chip, with
nothing to press. **Backspace** right after it selects it; a second **Backspace** keeps the name as a word
(`"cobalt"`, in quotes), and **Ctrl / ⌘ + Z** takes that back.

![Auto, and Keep as a word](media/scope-auto.webp)

### Undo, step by step
**Tab** on a name, the *In* menu, Keep as a word, widen and the join are each one undo step, and so is the
typing around them: **Ctrl / ⌘ + Z** goes back one at a time, **Ctrl / ⌘ + Shift + Z** forward again.

![Tab, undo, redo, keep as a word](media/scope-undo.webp)

### Why a note is in the scope
A note in a scope by a property (`project: [[Half Marathon]]`), not by its folder, says so: *via project*.

![Match reasons](media/match-reasons.webp)

### A scope as a switcher
A scope's name alone and **Tab**: `in:Name`, the scope's notes, newest first.

![A scope as a switcher](media/scope-switcher.webp)

## Search by meaning

An option: a small model (a download of about 31 MB, once, kept as about 8 MB) gives each note a meaning, on your
device. Questions then find notes that say the same thing in other words.

### Turn it on
Settings → Jet → Meaning → *Search by meaning*: turn it on, confirm the download, and notes get their meaning in the
background.

![Turn search by meaning on](media/meaning-on.webp)

### A question by meaning
A question (it starts with *how, what, why…* or ends with *?*) goes by meaning: `how do I stop my basil
dying` finds the note about watering and cold nights.

![A question by meaning](media/meaning-question.webp)

### Words, meaning, or both
**Ctrl / ⌘ + J** switches between words, meaning and both; the switch is on the list's header too. Both can
show as two groups, found-both-ways first, or one list (Settings → Meaning → *Both, shown as*).

![Words, meaning or both](media/meaning-switch.webp)

### Long searches by meaning
An opt-in: searches of six words or more go by meaning too.

![Long searches by meaning](media/meaning-long.webp)

### Questions find files too
With Files on, a question finds the files that answer it, each at the page or line that does. *Find files by meaning*
(Settings → Files) also finds pages that say it in other words.

![A question that finds a message and a sheet](media/meaning-files.webp)

## Answers

### A question with a fact for an answer
Ask for a number, a price, a name, a date or a reason: Jet lists the notes by the line that answers, shows
that line with its figures coloured and a meter of how close it is, and outlines it in the preview.
(Setting: *Find answers*, under Search by meaning.)

![A fact question answered](media/answers.webp)

### Who
![A who question](media/answers-who.webp)

### When
![A when question](media/answers-when.webp)

## Files

An option: Jet reads the words inside the vault's other files (PDFs, Word, Excel and PowerPoint files, OpenDocument,
ebooks, web pages, mail, subtitles, notebooks, canvases, text and code) and, if you want, the text in scans and photos,
in any of Jet's languages. All of it is read on your device, in the background, and kept outside the vault. The demo
vault holds a file of each kind, tied to its notes.

### Turn it on
Settings → Jet → Files → *Search files*. Before anything is read, Jet says what it found by kind, how long the first
reading takes at each speed and the space it needs. *Gently* uses one core, *Balanced* two, *Fast* three. Names are
searchable at once; the text comes as each file is read, and the *Files index* card shows how far it is. Recorded in a
vault of about 2,300 documents:

![Turn Files on: what Jet found, the time at each speed, then reading](media/files-on.webp)

### Files in the results
Notes come first, files in their own block under them; the Files line says how many. **Ctrl / ⌘ + Shift + ↓** jumps
to the first file, and ↑ ↓ move from file to file. Each row says what the file is and where in it the line is: its
page, slide, sheet, chapter or rows. The preview shows the file itself: a PDF's page as Obsidian draws it, a picture
as the picture, with your words marked; **Ctrl / ⌘ + G** walks the hits. Under a PDF's page, its text shows the lines
that hold your words, up to 10; a long line shows the part around its best hit. **Ctrl / ⌘ + L** puts files in one list
with the notes, and back. **Enter** opens the file at that page.

![Files in the results: the block, the page with your words, one list, open at the page](media/files-results.webp)

### Sheets, slides, books and mail
A spreadsheet's rows, a deck's slides, an ebook's chapters, a message's body: each found where the words are.

![A sheet, a slide, a chapter and a message](media/files-kinds.webp)

### Only files, or one kind
`kind:` keeps one kind as a chip: `kind:pdf`, `kind:word`, `kind:sheet`, `kind:slides`, `kind:ebook`, `kind:image`,
`kind:mail`, or `kind:files` for every file. `ext:csv` keeps one extension.
On its own, with nothing typed, a filter lists the files it keeps, the most recently changed first, or in the order
you chose; with other filters or a scope beside it, only the files they keep too. Type a word to rank them by it.

![kind: as a chip](media/files-kind.webp)

### Text in scans and photos
Settings → Files → *Search text in scans and images*. Jet says what it found and what it would download before it
downloads anything: about 24 MB for English (38 MB where the GPU cannot compute in half precision), more for other
languages. *Languages…* lists the languages the vault's files are written in first; each is a small download.
The packs come from
[jet-search-packs](https://github.com/eknowledger/jet-search-packs), each file checked against a SHA-256 in Jet's code,
and nothing is turned on until all of them are in. Then the scans and photos are read on your device, while the
computer is idle, and can be paused. Here: Japanese and Arabic added, the download, then a scanned invoice and a
hand-drawn map in Japanese found by words on them.

![Set up scan search: the offer, the languages, the download, then a scan and a map found](media/ocr-setup.webp)

A photo of a whiteboard, and an Arabic recipe card:

![A word in a photo](media/files-photo.webp)

![Arabic on a recipe card](media/files-arabic.webp)

### Skipped files
A file Jet cannot read is listed with the reason: a password, damage, a limit, a scan while scan search is off,
or a file stored online only that is not downloaded yet (Jet never downloads it; it looks again later). Each reason
says what to do. The chips keep one reason; *Retry* reads a file again; *Never index* leaves it out, with *Undo*, and
*Never indexed* lists it until *Search again*; *Set up…* offers scan search. Open it from Settings → Files, or
with the command *Review skipped files* while Files is on.

![Skipped files: a reason, Never index and Undo, Never indexed, Set up…](media/files-skipped-flow.webp)

## Results

### Titles first
For a name-like search, notes named so come first (*Titles*), then the notes that mention it (*In text*).
While more results arrive, the selection stays on the first result until you move it, a note or file found
before *Create*. Once you move it, the row you chose stays selected and in view.

![Titles first](media/grouping.webp)

### Sort
**Ctrl / ⌘ + Shift + S** goes through the orders: best match, last edited, created, title. The order is also on
the list's header.

![Sort](media/sort.webp)

### What you open comes first
Notes you open often, and lately, rise a little in the results by text (names keep their own order).

### Pin a note, or rank a folder lower
![Pin a note, and rank a note lower](media/pins.webp)

A pinned note comes first in its section (*Titles*, *In text*, *Files*, *By meaning*) whenever it matches the
search, however far down it would be; it never adds a note that does not match. With nothing typed, the pinned
notes are listed under *Pinned*, above the recent searches. A note, or a whole folder such as an archive or your
templates, can be ranked lower instead: its results leave their sections for one *Ranked lower* section at the
very end of the list, after every title, text match, file and note found by meaning (and in one list, after
every file). Its quiet line names what lowered them: *Ranked lower: Shopping list — kitchen, Archive*. Each row
keeps its look, a text match with its line, in the order of its section and then its rank, still found and never
pushing another result out. A pinned note in a lowered folder counts as pinned, and a scope or `path:` filter
wholly inside a lowered folder lists its notes as usual, with no such section. Each part, numbered: [the
reference](reference.md#ranked-lower).

Pin and rank lower from a note's actions (**Ctrl / ⌘ + K**): *Pin in Jet's results*, *Rank this note lower*, and
*Rank "Moving to Lisbon" lower* or *Rank "Archive" lower* for its own folder and its top folder; once lowered,
*Rank normally*. The lists, with × on each, are in Settings → Results → *Pinned and ranked lower*. Sorted by date
or name, the pinned still come first and the lowered last, unless you choose *In Best match only* there. The
lists follow a note or folder you rename or move, and drop one you delete.

### Quick actions
Move the pointer over a result: its quick actions show at the right of the row, in place of its date, then
**⋯**. By default they are *Open in background* and *Pin*. **⋯** offers the suggested actions that are not on the
bar (*Open in background*, *Open in a new window*, *Pin*, *Rank lower*), then *All actions…*; with all four slots
filled it opens the note's actions at once. An action that does not apply to a row (*Insert link* on a PDF)
leaves its icon out and keeps its place. After a copy, Jet says it was copied, and for a moment the icon's tooltip reads *Copied*. Nothing hovers on a
phone: the note's actions are the way there.

Choose them in Settings → Results → *Quick actions*. A preview on top shows the row under the pointer with the bar
your slots give. Under it, each of the four slots has a handle (⋮⋮), its number and its menu. A slot's menu lists
*None* and, by group, the actions in no other slot, *notes only* beside those a file does not have. Drag a
handle to move its slot, focus it and press **↑** or **↓**, or click it (or press **Enter**) for its moves; the
pointer over a slot lights its icon in the preview. Each part, numbered: [the reference](reference.md#quick-actions).

## Preview

### Walk the hits
The preview shows the note around its hit, every hit marked and ticked on the scroll bar. **Ctrl / ⌘ + G**
goes to the next, **Ctrl / ⌘ + Shift + G** to the previous.

![Walk the hits](media/preview-hits.webp)

### Show or hide it
**Ctrl / ⌘ + .** shows or hides the preview; a narrow window hides it by itself.

![Show or hide the preview](media/preview-toggle.webp)

## Keys and actions

| Key | Does |
|---|---|
| Enter | open, or switch to the tab it is already open in |
| Ctrl / ⌘ + Enter | open in a new tab |
| Ctrl / ⌘ + Alt / ⌥ + Enter | open to the right |
| Ctrl / ⌘ + Shift + Enter | open in the background: Jet stays open for the next one |
| Ctrl / ⌘ + Alt / ⌥ + Shift + Enter | open in a new window (desktop) |
| Ctrl, ⌘ or Alt / ⌥ + 1–9 | open the result at that place in view, once you choose the key |
| Alt / ⌥ + Enter | insert a link to the note where you are writing |
| Shift + Enter | create a note named after the text (inside the scope's folder) |
| Ctrl / ⌘ + C | copy a link to the note |
| Ctrl / ⌘ + Shift + C | copy the note's `obsidian://` URL |
| ⌘ + Ctrl + C on a Mac, Ctrl + Alt + C elsewhere | copy the note's file path |
| Ctrl / ⌘ + K | the note's actions |
| a tap of Ctrl / ⌃ | help for the search syntax |

### Already open in a tab
![Enter on a note already open brings its tab forward](media/switch-tab.webp)

A result that is open in a tab says **Already open** at the end of its second line, by a tab icon; open in
two tabs or more, the icon carries the count. **Enter** then brings that tab forward, in a pop-out window
too, and goes to the hit there, rather than open the note a second time: the footer reads **Switch to tab**.
If the tab you are in shows the note, Enter stays there. Click into another tab while Jet is open and the
hint follows.

In the note's actions (**Ctrl / ⌘ + K**), the first one reads **Switch to tab** too, and *Show backlinks* and
*Search in this note* go to that tab. **Ctrl / ⌘ + Enter** still opens the note in a new tab (in the tab you
are in, with *Open in a new tab* on), and **Ctrl / ⌘ + Alt / ⌥ + Enter** to the right. Tabs in the sidebars
do not count. Turn it off in Settings → Jet → Open & keys → *Switch to
opened tab*. Each part, numbered: [the reference](reference.md#already-open-in-a-tab).

### Open to the right
![Open to the right](media/open-split.webp)

### Open in the background
**Ctrl / ⌘ + Shift + Enter** opens the selected result in a new tab behind the one you are in, at the hit.
The tab you are in stays in front, and Jet stays open with the same text, results and selection, so you can
open the next one. The row reads **✓ Opened** until Jet closes; pressing the key again on it does nothing.
**Esc** closes Jet, with the new tabs there.

A note already open in a tab gets no second one while *Switch to opened tab* is on: its row keeps *Already
open*. With the setting off, it opens in a new tab like any other. A document (Word, Excel and the like)
opens in the system's app, and Jet stays open; a PDF or a picture opens in a tab behind. It is in the note's
actions too (**Ctrl / ⌘ + K**), and the footer shows its key after Enter's. Each part, numbered: [the
reference](reference.md#opened-in-the-background).

### Open in a new window
**Ctrl / ⌘ + Alt / ⌥ + Shift + Enter**, or *Open in a new window* in the note's actions, opens the result in
a new Obsidian window, at the hit, and Jet closes. It always opens a new window, even for a note already open
in a tab. On the desktop only: a phone or tablet has no such action.

### Open the first nine results
![Ctrl + 3 opens the third result](media/nth-keys.webp)

Give the results number keys in Settings → Jet → Open & keys → *Keys in Jet*: click the key of *Open the
first nine results* (it reads *Off*) and press a modifier (Ctrl, ⌘ or Alt / ⌥ on a Mac; Ctrl or Alt
elsewhere). The rows in view are then numbered from the top, headers skipped, the key at the end of each
row's second line, and the footer adds *Open 1–9*. With Ctrl, type `kitchen` and press **Ctrl + 3**: the
third row, *Shopping list — kitchen*, opens as Enter would open it, in the tab it is already open in if it
is (with *Switch to opened tab* on). Scroll and the numbers follow once the list stops, so **Ctrl + 1** is
always the top row you can see. With ⌘, Jet's window takes ⌘1–9 while it is open, so Obsidian's tabs do not
move. A digit without the modifier types as usual. Each part, numbered: [the
reference](reference.md#the-number-keys).

### Insert a link
![Insert a link](media/insert-link.webp)

### Copy a link, a URL, a path
![Copy](media/copy.webp)

### Create a note from the search
![Create a note](media/create.webp)

### The note's actions
![Actions](media/actions.webp)

### Help for the search syntax
![A tap of Ctrl opens help beside the results; Enter tries a row](media/syntax-help.webp)

Tap **Ctrl / ⌃** on its own: help takes the preview's place, beside the results, with a tab each for
**Words**, **Filters**, **Dates** and **Keys**. Each row is what you type, the chip Jet makes of it and what it
keeps. **1–4** or **← →** switch tabs, **↑ ↓** move through the rows, and **Enter** (*Try*) or a click puts the
row's example in the box at the caret and runs the search; help stays open, so you see what it found. While
help has the keys, a digit switches tabs: type a letter or click the box first to type a number. Type a
letter, press Backspace or click the box and the keys are the box's again; a click in help gives them back
to it. **Esc**, or the tap again, closes only the help. With the preview off, or in a narrow window, help
takes the list's place and *‹ Results* goes back; there, *Try* goes back to the results too. The *Help* hint
at the end of the key hints opens it too.

Help lists only what this version can do. The property row uses a property your notes have, and the scope
rows your own scopes. Ctrl held with another key, or with a click, is no tap. Another key for it, or a tap
of Alt / ⌥ or Shift instead, is set in *Keys in Jet*. The Keys tab shows your own keys, the number keys
too once you choose them. Each part, numbered: [the reference](reference.md#help-for-the-search-syntax).

### The tip under the list
While the caret is in a piece of syntax, one muted line above the key hints says what it does once you pause
typing for a moment, for example *-draft · leaves out notes with the word draft*, and ends with the help key.
A date reads as the box reads it, in the chip's words: *edited:2025 · notes edited in 2025*. While you type
on, it waits. A plain word has no tip, and a tip goes as soon as the caret leaves the syntax. The rows stay
where they are; the list shows one line less while the tip is there. Click its *Help* to open help. Turn it
off in Settings → Jet → Open & keys → Keys in Jet → *Show a tip for the syntax at the caret*.

### Your keys
Settings → Jet → Open & keys → *Keys in Jet*: click a key and press the new one. A key already used is
refused, with which action has it; the hints in the window follow.

![Change a key](media/your-keys.webp)

## In-note search

The command *Jet Search: Search in this note* lists every hit in the open note; **Enter** jumps to it.

![In-note search](media/in-note.webp)

## When nothing matches

### Did you mean…?
When nothing matches, Jet offers the spelling your notes use, and to create a note. Nothing found is never shown as an error: the notice is calm, with an info icon, and *Why?* opens the explanation.

![Did you mean](media/did-you-mean.webp)

### In a scope that holds no note
With words typed in a scope that holds no note, the list says *Woodworking holds no note*, not that nothing was found for the words. *Search everywhere*, with how many notes it finds, and *Create* in the scope stay below it. The same goes for a search by meaning or with Title only, without the count. Several scopes with no note in any of them say *No note is in Woodworking or Pottery*. Scopes joined by *and* with no note in all of them say *No note is in both Woodworking and Pottery*, with *Why?* as on every list that finds nothing, and **Backspace** goes back to the notes in either. A scope deleted from such a search while its chip is on is still part of it: *No note is in both Atlas and a deleted scope*, not that Atlas holds no note. A scope with notes, none of them with the words, still says *No results for …*.

With nothing typed, the scope alone or with filters (`#cooking`), it says the same, not that no note matches the filters. Right after the last note in a scope is deleted, it says the scope holds no note too, whatever is typed. Nothing is offered below it then: remove the scope, or type a name to create the note.

![Words typed in a scope that holds no note](media/empty-scope-list.webp)

### Obsidian's search for its own operators
`line:`, `section:`, `block:`, `task:` and `/regex/` are Obsidian's: Jet offers to run them there. Their brackets
are theirs too: `line:(tomatoes compost)` is handed over as typed, and its `( )` never group Jet's search.

![Hand-off to Obsidian's search](media/core-search.webp)

## Explain a search

Jet can say why a search lists what it does, and why a note you expected is missing. It asks nothing until you open it.

### Open it
In Jet's window press **Ctrl / ⌘ + Shift + E**: the preview turns into the explanation. **Esc**, or **Ctrl / ⌘ + Shift + E** again, goes back. When nothing matches, **Why?** in the notice opens it, in a scope that holds no note too. Outside the window, run the command *Explain why a note is found*, or go to Settings → Advanced → *Why is a note not found?* → *Explain a search*: Jet opens on your last search with the explanation showing.

The explanation has three tabs, and **Tab** moves between them.

### This note
Pick a note with ↑ ↓. Jet says where it ranks, which of your words it holds and where (its name, its headings, other fields or the body, and as which form), and what moved it: how recently it changed and how many notes link to it.

With a scope on and nothing typed, the list is the scope's recent notes, and the tab says why the note is there: *Listed as a recent note in Health: one you opened.*, or *…, by its last edit.* for the others. A pinned or lowered note keeps its place among them; the tab says so, and that a search moves it. A note you made while Jet is open is listed too: the tab says why, and, until Jet has indexed it, that it has not yet.

With only filters and nothing typed, the list is the notes they keep, and the tab says so: *Listed: this filter keeps it.*, with the scope named when one is on, then the order they come in. A file listed by them says the same.

![This note: where it ranks, which words it holds, what moved it](media/explain-note.webp)

![A scope with nothing typed: Explain says why each recent note is listed](media/explain-recent.webp)

### The search
How each word was read: as typed, as the start of a longer word, as another form of the word, or as a typo, and how many notes each way found. It also says why the list is what it is, for example that 13 notes hold every word, so only those are listed.

With nothing typed and a scope on, it says which notes are listed. Several scopes are named the way the list takes them: *Health or Half Marathon* when it keeps the notes in any of them, *Health and Half Marathon* only when they are joined by *and*. A scope that holds no note is said to hold none, so nothing is listed. With words typed in it, the tab says the same, *Woodworking holds no note, so no note is listed.*, not that no note holds the words, and so does the list; scopes joined by *and* with no note in both say *No note is in both Home and Cooking*, as the list does, and *No note is in both Atlas and a deleted scope* when one of them was deleted.

![The search, in a scope that holds no note](media/explain-empty-scope.webp)

![The search: how each word was read](media/explain-search.webp)

### A note I expected
Type the name of a note that is missing, and pick it. Jet says why it is not listed: here, that it has *half* and *marathon* but not *shoes*. While files are searched too, the tab reads *A file I expected*.

![A note I expected: why it is left out](media/explain-expected.webp)

### By words or by meaning
With search by meaning on, the explanation has a switch at the right. *By words* explains how the words were read. *By meaning* says how close the note is to the question, and where the last note listed stands.

![By words, then by meaning](media/explain-meaning.webp)

### When nothing is found
The notice says *Why?*, with its key. The explanation then says that no note holds the words, even as a longer word, another form or a typo.

![Why? when nothing matches](media/explain-nothing.webp)

### A file
Explain works on a file too: its rank, the page that holds your words, when it was last read, and how the search was set.

![Explain, for a file](media/explain-file.webp)

### Put it in a report
**Report issue**, at the bottom of the explanation, adds it to the report and opens the [Report issue](#report-an-issue) window, with the explanation's lines marked. Note names, words and filter values show only when *Search text and note names* is ticked; otherwise they show as tags such as `word#1`.

![Report issue from the explanation](media/explain-report.webp)

## Index and settings

### The index
Jet keeps two indexes on your device, outside the vault. The notes index is built in the background when Jet is turned
on (seconds for a few hundred notes) and is useful before it is done (names first); Settings → Index shows it and
rebuilds it. With Files on, the files index is its own: built while you work, a file at a time, and shown on Settings →
Files (*Files index*), with how many files are searchable, the text in scans, the space it takes, *Rebuild…* and
*Clear*. The header of every settings page counts both.

![The index](media/index.webp)

### Always fresh
A note is searchable as you write it.

![Always fresh](media/freshness.webp)

### Folders and files to leave out
Settings → Advanced → *Folders and files to leave out*.

![Folders to leave out](media/leave-out.webp)

### Search the settings
Jet's settings have their own search box.

![Search the settings](media/settings-search.webp)

## Report an issue

When something does not work as it should, Jet makes a report you can read, copy, or send as a GitHub issue. Jet sends nothing itself: you read the report, and you press Submit.

### Open the report
Run the command *Report issue*, or go to Settings → Advanced → *Report issue* → *Open*. A window shows exactly the text a copy puts on the clipboard: the versions of Jet and Obsidian and your device, the size of the vault, what the index and the background worker are doing, how fast the last searches were and of what kind, your settings, and the errors Jet caught.

![The Report issue window](media/report-window.webp)

### What it holds, and what it never does
Counts, times and codes. A setting that holds paths, such as your exclude rules, pins or *Never index* files, is told as a count. By default it holds no note titles or paths, no folder or scope names, no search text, no plugin names and no text from an error message. Three boxes add names, one at a time, and a ticked item shows in the text before you use it: *Scope names*, *Names of enabled plugins*, and *Search text and note names (in the explanation)*.

![Ticking a box adds its names to the report](media/report-ticks.webp)

### Open on GitHub
Type a sentence in *What happened*, then press **Open on GitHub**. Your browser opens a new bug report on GitHub with the form filled in: your sentence, the versions, the size of the vault and the report. Read it, and press Submit there. Jet posts nothing and makes no request: it only opens the page.

![Open on GitHub, with the report filled in](media/report-github.webp)

A link can only be so long. When the report does not fit in it, the page opens with what fits, and the report is copied: paste it into the *Support info* box of the form. A notice says so.

### Copy
**Copy** puts the report on the clipboard as plain text, to paste into an issue, an email or a chat.

![Copy the report](media/report-copy.webp)

### Record a trace
For a problem that comes and goes, such as a search that is sometimes slow or a slow start, a report of the moment is not enough. A trace records what Jet does over a few minutes, and goes into the report.

Start it from Settings → Advanced → *Trace*: choose 5, 10, 15, 30 or 60 minutes, then *Record*.

![Record a trace from the settings](media/trace-record.webp)

A red light blinks in the status bar, with a *Jet trace* item, while it records, and the trace stops by itself. Click the item to open the report.

![The status bar item while a trace records](media/trace-status.webp)

You can also start it from the settings button at the bottom right of Jet's window, from the *Trace* box in the Report issue window, or with the commands *Start recording a trace* and *Stop recording a trace*.

![Record a trace from Jet's window](media/trace-popover.webp)

A trace records timings and events: the worker starting and sleeping, the index opening and building, changes sent to the index, each search's time and where it went, and the errors Jet caught. It never records a word of a search or a note name. It lives in memory only: nothing is written to disk, and it is gone when Obsidian closes. *Also record the next start* catches a problem that happens while Obsidian starts; it records once and then turns itself off.

In the report, *Trace* sums it up (how many searches, the median and the slowest, the worker, the index), and *Timeline* lists every event to the millisecond. Jet searches as you type, so one query makes a search per keystroke: each search says which query it belongs to, for example `query 3 (2 of 5)`. Searches less than 2 seconds apart count as one query. *Include the full timeline* is ticked, and can be unticked to leave the list out.

![The trace in the report: its summary and the timeline](media/trace-report.webp)

## What's new

What each release changed, without leaving Obsidian.

### Open it
Run the command *What's new*, or go to Settings → Advanced → *Version* → *What's new*. It opens on the installed release's first change, across the whole window: whether it is *New*, *Changed* or *Fixed*, as a label in your theme's green, blue or orange, with *Read it in the guide* at the top right, which opens its section of this guide in your browser; then its name, one sentence on what it does, and a few points, each naming a part of it with an example; then its recordings and screenshots, one under another, each the page's width. The page scrolls (↑ ↓, or **Space** where there is no recording), and the top of the next recording shows there is more.

A change with a recording or a screenshot has a page of its own, and so has one with its own text. A release's other changes share one page at its end, *More in 0.9.0*, each with its sentence, its detail and, when the guide has one, *Read more in the guide*; a release with nothing else is that one page, *What changed in 0.9.2*. The changes sit under New, Changed and Fixed, in two columns under each (one when the page holds a single change).

**→** or *Next* in the footer goes to the next page, and **←** or *Previous* to the one before, from release to release; the footer says where you are (*3 of 11 in 0.9.0*) and names the page each button goes to, cut short with … when the window has no room for the whole name; in a window under 760 px wide the buttons keep only their arrows. Esc closes the window, and *Full changelog* opens the whole changelog in your browser.

### All changes
**L** or *All changes* opens the map of every release over the page, newest first, each with how many pages it has; the release of the page shown is open, the others closed. An open release lists its pages under New, Changed and Fixed, and last its other changes, *More in 0.9.0 · 8*. ↑ ↓ move (over the headings), → or Enter opens a release and ← closes it, and Enter or a click shows a page and closes the map. **L** or Esc closes it without moving. It starts closed each time.

The text of every change is part of Jet, read from its changelog when it is built, so it shows at once and offline.

![What's new: a change across the window, and the map of every release over it](media/whats-new.webp)

### After an update
After an update or a new install, Jet's list starts with one row above every other row, with nothing typed and while you search: the version and its first changes. The selection still starts on the first result, so Enter opens it as always; ↑ from the first result reaches the row, and Enter on it opens What's new. A click opens it too, and × hides the row until the next update. The row goes once What's new has been opened, from the row, the command or the Version card. Nothing happens when Obsidian starts.

To be left alone after updates, turn off *Tell me what's new after an update* on the Version card, or press *Don't tell me after updates* at the bottom of What's new.

![After an update: the row, ↑ to it, and Enter opens What's new](media/whats-new-row.webp)

### Recordings and screenshots
Most changes have a short recording of what changed, close up: the camera moves in on the part that matters, the rest dims, and the keys pressed show at the bottom (▶ by its name in the map, a picture for a screenshot). A recording plays muted and looping while it is in sight, and its buttons sit over its corner: *Pause* (**Space**) holds it where it is, and *Enlarge* (**F**) shows it the size of Obsidian's window. **Space** and **F** act on the recording or screenshot you are on, or else the one in sight. Enlarged, **← →** go on to the next page's first recording or screenshot, and **F** or Esc goes back. When the system asks for reduced motion, a recording shows its still and a play button instead.

Where nothing moves, a change shows a screenshot with up to five numbered parts over it. Point at a number, or Tab to it, and the rest of the screenshot dims while a label says what that part is; a click (a tap) keeps it so until you click again or click the screenshot. The numbers stay when it is enlarged.

They are not part of Jet, to keep it small: opening What's new downloads the installed release's from Jet's repository on GitHub, a few at a time, in the background, the page on screen's first; an earlier release's download when you open it in the map or come to one of its changes. Nothing waits for them: a recording's still comes first, and its place shows its size until it lands. What was downloaded is kept on this device, outside the vault, so opening What's new again downloads nothing; at the next update it is removed. When GitHub is too busy to send a file, Jet asks again a few times, then takes it from jsDelivr's public copy of the repository at the same version; either way the file must match the SHA-256 Jet carries for it. Offline, or when a download still fails, the change says the recording or screenshot could not be loaded, with *Retry*, and its text is still there. Nothing is downloaded when Obsidian starts, while you search, or unless What's new is opened.

![A change's recording: close up, with Pause and Enlarge over it](media/ref-whats-new-media.webp)

On a narrow window the map takes the whole window, each change with its sentence, and the buttons keep their icons.

## Themes

Jet's window follows your theme, dark or light.

| | Dark | Light |
|---|---|---|
| Obsidian's default | ![](media/theme-default-dark.webp) | ![](media/theme-default-light.webp) |
| Minimal | ![](media/theme-minimal-dark.webp) | ![](media/theme-minimal-light.webp) |
| Things | ![](media/theme-things-dark.webp) | ![](media/theme-things-light.webp) |
| AnuPpuccin | ![](media/theme-anuppuccin-dark.webp) | ![](media/theme-anuppuccin-light.webp) |
| Catppuccin | ![](media/theme-catppuccin-dark.webp) | ![](media/theme-catppuccin-light.webp) |

## Mobile

Jet works on Obsidian mobile, on phones and tablets, with the same search. Reports from phones and tablets are welcome.

![Jet on a small phone in light mode and a large phone in dark mode: the window fills the screen below the header](media/phone.webp)

What is different there:

- **A phone layout.** On a phone the window fills the screen below the header, as the Quick Switcher does, and stops above the keyboard. Its text is the size of Obsidian's own search and follows your font size (Settings → Appearance → Font size). Every row is at least 44 px high, the small buttons (clear, filter, sort, scope chips) have a touch area of 44 px, and the × at the end of the search row closes it (so does a tap above it). It drops the line of key hints and the number keys' numbers on the rows, and the options in the settings are drawn as plain rows. A tablet keeps the floating window.
- **A warning before the download.** On a phone or tablet, the confirmation for Search by meaning adds "Use Wi-Fi: it counts against mobile data".
- **A floor.** Jet needs iOS 15.4 or Android WebView 98. On anything older it shows a notice and stays off instead of failing halfway.
- **No work in the background.** The first build reads notes in slices of at most 8 ms, and Jet pauses while the app is hidden.
- **Jet in place of the built-in search.** Every Jet command has an icon, so it can sit in the navigation bar at the bottom of a phone's screen: open **Settings → Interface → Navigation**, select **Add a command...** and pick *Jet Search: Search notes*, then remove the Quick switcher's button if you like. The navigation bar can be changed on phones with **Native interface** on (Settings → Interface). The toolbar above the keyboard takes commands the same way, in **Settings → Interface → Editor toolbar**.
- **Checked on:** a real phone, an emulated phone with a slowed processor, and the search engine in WebKit (the engine iOS uses), where 435 searches in several languages gave the same results as on desktop.
- **Likeliest to be slow:** very large vaults (tens of thousands of notes) on a phone.
