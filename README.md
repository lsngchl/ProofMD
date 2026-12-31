# ProofMD

**Latest release: 3.1.0**

[Download the Windows release](https://github.com/lsngchl/ProofMD/releases/latest)

ProofMD is a Windows viewer for Markdown documents that contain LaTeX
mathematics. It also lays out YAML files as documents to skim. It renders
everything locally and reloads a document as soon as the file changes on disk.

## Features

- Inline mathematics with `\(...\)` or `$...$`, display mathematics with
  `\[...\]` or `$$...$$`, rendered with KaTeX
- Footnotes, and empty HTML anchors such as `<a id="limits"></a>` as targets
  for links like `[Limits](#limits)`; Backspace returns to where the link was
- Typed statement blocks written as Pandoc fenced divs, such as
  `::: theorem` ... `:::`, shown like a paper's theorem environments (see below)
- References by number, such as "Theorem 2.4" or "(2.6.2)", show the statement
  or formula they name in a bubble, without anything written for it (see below)
- Relative links to other Markdown files open in the same window, and
  Backspace returns to the previous document at the same reading position
- `\input{file.md}` brings another Markdown file into the document, in place or
  folded under a title (see below)
- `\tableofcontents` lists the headings and numbered items of the document (see below)
- HTML comments such as `<!-- to do -->` stay hidden
- YAML files shown as a readable document, with mathematics (see below)
- A side-by-side source editor for the open document (see below)
- Your own LaTeX macros, such as `\eps` or `\supp`, in every document
- **Save as HTML**: one file that shows the document in any browser as ProofMD
  does (see below)
- Light and dark themes, and print styles

## Keyboard

| Key | Action |
|---|---|
| `Backspace` or `,` | Return to where the last link was followed: the previous place in the document, or the previous document |
| `Esc` | Close the keyboard guide |
| `Ctrl+O` | Open a Markdown or YAML file |
| `Ctrl+E` | Open or close the source editor |
| `Ctrl+S` | Save the source |

## Editing

ProofMD stays a viewer until **Edit** (`Ctrl+E`) opens the open document's
source on the left. The window widens by its own width for the editor, as far as
the screen allows, and narrows again when the editor closes. The document on the
right follows the text as you type, the two sides scroll together, and
double-clicking a block of the document moves the cursor to its source. `Ctrl+S` saves, keeping the file's line endings and UTF-8
byte order mark. Before unsaved edits would be lost (closing the editor or the
window, or opening another document) ProofMD asks whether to save them, and it
asks before replacing a file that changed on disk while you were editing. The
editor edits the open document only; a file it brings in is edited by opening that
file.

**Copy source**, beside the document name, copies the whole Markdown source
without opening the editor; while the editor is open it copies the editor's
text, unsaved edits included.

## Saving as HTML

**Save as HTML**, beside the document name, saves the open document as one HTML
file. It needs neither ProofMD nor a connection: it holds the viewer itself, the
fonts, your macros, and the documents, so a browser shows everything as ProofMD
does, with folded proofs, references by number, and both themes. The name offered
is that of the document; for a `main.md` it is the title, with hyphens for spaces.

The file also holds the documents that the open one links to, directly or through
one another, in its folder and the folders below. So saving the `main.md` of a book
saves its chapters, and a link leads to a chapter as in ProofMD; the browser's Back
button returns. A link to any other document is plain text there. The page does not
follow later changes: save it again to bring it up to date. It contains the Markdown
source of its documents, comments included.

## YAML files

ProofMD opens `.yaml` and `.yml` files as documents to skim:

- A top-level `title` is the heading. Short top-level values are listed
  together, and every other top-level key is a section you can collapse.
- Text values are rendered as Markdown, with mathematics and your macros.
- A list of mappings is shown as cards. Each key has the same place in every
  card: the first key is the card's title, `state` or `status` is a badge
  (counted beside the section heading), keys with short values sit beside the
  title, and the rest follow below it. Values that every card shares are shown
  once above the list.
- An `id` of a card, such as `EF-22`, links to that card wherever the file
  mentions it.
- A file name such as `notes.md` in `record: notes.md Claim 2` opens that file
  when ProofMD finds it in the YAML file's folder or one of the two folders
  above it, directly or one subfolder down; a name found in two subfolders of
  the same folder stays unlinked. Backspace returns.

Editing, **Copy source**, and reloading on change work as for Markdown. A file
that cannot be parsed shows the error and its source.

## Statement blocks

A Pandoc fenced div gives a passage a type:

```markdown
::: theorem
**Theorem A (convolution).** The universal set of $\mathcal C_\mu$ is $\mathcal U$.
:::
```

- Definition, lemma, proposition, theorem, corollary, and conjecture blocks
  are framed; remark, note, example, and question blocks are shaded. The type
  is case-insensitive, and `::: {.theorem}` is the same as `::: theorem`.
- The content is ordinary Markdown: several paragraphs, lists, display
  mathematics, and footnotes stay in the block. The label, such as
  **Theorem A.**, is written by the author; blocks are not numbered.
- Blocks nest: a line of colons without a type closes the innermost open
  block, so the outer fence is usually written longer (`::::`) to read well.
- A `steps` block folds: only its first paragraph shows until it is clicked,
  and the rest, usually the statements that prove the one above it, opens
  below. A link to a target inside opens it; printing shows every step, and an
  opened block stays open while the document changes.
- A block of any other type is shown with a dashed frame naming its type, and
  a block without a closing `:::` runs to the end of the document and says so.

## References by number

A number that names a statement is a link to it. Nothing is written in the source for
this, so renumbering needs no work:

| In the text | Names |
|---|---|
| `Proposition 2.4.3`, `Thm. 2.4`, `정리 2.4` | the statement block whose label starts with that word and number, such as `**Theorem 2.4 (many sets).**` |
| `(2.6.2)`, `equation (2.6.2)` | the formula with `\tag{2.6.2}` |
| `(2.7)`, `(5.1, 5.4)` | the block whose label starts with the number, such as `**2.7. Title.**` |

- A faint dotted line marks a reference, and it turns into a link under the
  pointer. A click shows the statement in a bubble above the line, so that the place in
  the text is kept; a formula comes with the block around it. References in the
  bubble work the same way, Backspace returns to the statement before, and Esc,
  a click outside or another click on the reference closes it.
- **Go to** in the bubble leads to the statement. It opens every file and `steps`
  block around it, also a file not opened before, and marks the statement for a
  moment. Backspace returns.
- References also reach the other documents of the same work: `main.md` and the
  Markdown documents of its folder that it links to, with the files they bring in.
  This holds for numbers with a dot, such as `Theorem 2.4`, that name nothing in the open
  document and only one statement in the others. A document that no `main.md` in
  its folder links to is read by itself.
- Only what is written as a reference is a link. A number in a sentence, as in "the
  value is 2.7" or "by 2.7", stays text, because it may be a value.
- Each number of a list or range is a link of its own: `Theorems 2.4 and 2.5`,
  `Theorem 2.4–2.6`, `(5.1, 5.4)`. After a word in the singular, only the first is.
- Labels are the bold text at the start of statement blocks, in a document and
  all files it brings in. An item of a list that starts with a label, such as
  `- **2.7.** Title`, stands in when no block has that label.
- A label used twice leads to the one in the same file. If that does not decide,
  the number stays text, as does a number without a target.
- Dates, versions, decimals such as `(0.5, 1.5)`, values such as `f(2.7)`, formulas, code,
  links, and citations such as `[4, Theorem 2.4]` or `Theorem 2.4 of [4]` stay as they are.
  So does a statement named right after a link or a file name, which is that file's.
- YAML documents have no such links.

## Bringing in other files

A line of its own brings another Markdown file into the document, as in LaTeX:

```latex
\input{sections/setup.md}
\input[Proof of Lemma 2]{proofs/lemma-2.md}
```

- Without a title the file is shown in place, as if its text were written there.
- With a title in brackets only the title shows, and clicking it opens the file
  below it. The title may contain Markdown and mathematics.
- The path is relative to the file the line is written in, with `/` between
  folders, and is written as it is, spaces included. The file must be Markdown.
- Files brought in may bring in further files. A file that would contain itself
  is not shown again.
- ProofMD renders the document again when one of its files changes on disk, and
  a file that does not exist yet appears once it is written.
- While a long file is open, **Collapse** at the top of the window closes it.
  Printing shows every file.

Each file is rendered by itself: footnotes, anchors, and macros defined in one file
do not reach into another. References by number do.

## Table of contents

A line `\tableofcontents` of its own shows the document's table of contents there, named
“Contents”, or “목차” when its titles are in Korean. A click on an entry goes to its
place, and Backspace returns.

- It lists the headings, and under them the numbered items: statement blocks whose label
  starts with a number, such as `**2.7. Title.**`. Blocks such as `**Theorem 2.7.**` are not
  listed, nor is anything inside another block.
- The title of the document, a single `#` heading at its beginning, is left out.
- A file shown in place with `\input{file.md}` is listed as if its text were written there. A file
  folded under a title is not, and neither is a document that is only linked.
- In a file brought in, the command lists that file.

## The selection, for other programs

While something is selected in the document, ProofMD keeps where it is in
`%LOCALAPPDATA%\ProofMD\selection.json`, so that another program can tell which
place you mean:

```json
{
  "time": "2026-12-27T19:40:00+09:00",
  "document": "C:\\notes\\main.md",
  "unsaved": false,
  "text": "Let $x>0$.",
  "partialFormulas": ["⟦x⟧>0"],
  "parts": [{ "path": "C:\\notes\\contents\\setup.md", "startLine": 3, "endLine": 3 }]
}
```

`parts` lists the files and source lines the selection touches; text brought in from
another file has that file's path and lines. `text` is what is selected, with formulas
in LaTeX, always whole. `partialFormulas` shows each formula of which only a piece is
selected, as it is displayed, with that piece between `⟦` and `⟧`. `unsaved` means the lines are those of edits not saved yet. The file is
removed when nothing is selected. With several windows it holds the latest selection.

## Math macros

Commands you define once apply to every document. **Keys → Edit math macros**
opens `%LOCALAPPDATA%\ProofMD\macros.tex` in Notepad, creating it with examples
the first time:

```latex
\newcommand{\eps}{\varepsilon}
\DeclareMathOperator{\supp}{supp}
```

ProofMD reads `\newcommand`, `\renewcommand`, `\providecommand`, `\def`, and
`\DeclareMathOperator` and ignores everything else, so a paper's preamble can be
pasted as it is. Saving the file re-renders the open document. A `\newcommand`
written in a document's own math applies to the rest of that document.

## Install

ProofMD needs the Microsoft .NET 10 Desktop Runtime (x64) and the Microsoft Edge
WebView2 Runtime.

1. Download `ProofMD-<version>-win-x64.zip` from the latest release and extract
   the whole folder.
2. Close ProofMD if it is running, then run `Install-ProofMD.cmd` from the
   extracted folder. Installation is per user and needs no administrator rights.
3. To open Markdown or YAML files with ProofMD by default, right-click a `.md`
   or `.yaml` file, choose **Open with**, select ProofMD, and choose **Always**.

ProofMD installs into `%LOCALAPPDATA%\Programs\ProofMD` and keeps its settings in
`%LOCALAPPDATA%\ProofMD`. Remove it from **Settings > Apps > Installed apps**.

## Build from source

The build runs on Windows with Node.js (for `corepack`) and the .NET 10 SDK:

```powershell
powershell -ExecutionPolicy Bypass -File scripts/Build-Release.ps1
```

The script runs every test, builds the viewer, and writes the app to
`release/ProofMD-<version>/`, where `Install-ProofMD.cmd` installs it.
