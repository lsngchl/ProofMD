# ProofMD

**Latest release: 2.2.0**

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
- Relative links to other Markdown files open in the same window, and
  Backspace returns to the previous document at the same reading position
- ProofFold documents, whose folded passages expand in place (see below)
- YAML files shown as a readable document, with mathematics (see below)
- A side-by-side source editor for the open document (see below)
- Your own LaTeX macros, such as `\eps` or `\supp`, in every document
- Light and dark themes, and print styles

## Keyboard

| Key | Action |
|---|---|
| `M` | Open or close the fold map of a ProofFold document |
| `Backspace` or `,` | Return to where the last link was followed: the previous place in the document, or the previous document |
| `Esc` | Close the fold map or the keyboard guide |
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
asks before replacing a file that changed on disk while you were editing. In a
ProofFold document the editor edits the entry file; folds are edited elsewhere.

**Copy source**, beside the document name, copies the whole Markdown source
without opening the editor; while the editor is open it copies the editor's
text, unsaved edits included.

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

## ProofFold documents

A ProofFold document is a folder whose `prooffold.json` names an entry file:

```json
{ "formatVersion": 1, "entry": "main.md", "foldsDirectory": "folds" }
```

When the entry file is opened, links titled `"fold"`, such as
`[Fold: bound the error](folds/error.md "fold")`, expand the linked file in
place instead of navigating to it. The map shows the complete fold structure;
selecting a fold there opens it and the folds that contain it. HTML comments
such as `<!-- to do -->` are hidden. `foldsDirectory` defaults to `folds`. If
the manifest is missing or invalid, the file opens as ordinary Markdown.
`DocumentFormats/ProofFold/` contains a template and the authoring rules.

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
