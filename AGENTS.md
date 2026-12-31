# Agent rules for ProofMD

## Scope

- ProofMD is a Windows-only app: a WinForms host (`desktop/ProofMD/`) runs the
  web viewer (`index.html`, `src/`) in WebView2. The viewer has no browser mode;
  it requires `window.chrome.webview`.
- Build, test, install, and release only on Windows. On other machines, limit
  work to reading and editing files.
- The viewer is served from the virtual host `proofmd.example`, mapped to the
  app's `Viewer` folder. Markdown, including every value of a YAML document,
  never reaches the host page except as text rendered by markdown-it with raw
  HTML disabled.

## Layout

Host (`desktop/ProofMD/`):

- `MainForm.cs`: the window and WebView2 wiring only. It applies
  `NavigationPolicy` (the viewer page is the only page ever shown; web and mail
  links go to the system), filters the context menu, and hands every page
  message to the session after WebView2's callback returns.
- `ViewerSession.cs`: the open document, back history, and unsaved editor text,
  with no window dependency. Operations run one at a time and change state only
  after all reads succeed. Test new host behavior here.
- `MarkdownPaths.cs`: link resolution and `Canonicalize`, which gives every
  document its on-disk casing so the viewer can compare ids exactly.
- `DocumentReferences.cs` finds the files a YAML document names (such as
  `record: notes.md Claim 2`) and sends their links with it as `links`; the
  viewer links only those names.
- `DocumentInputs.cs` reads the files a Markdown document brings in with `\input`,
  recursively, and sends them with it as `inputs`. It follows every `\input{...}`
  in the text and resolves the paths; the viewer decides which are shown.
- `RelatedDocuments.cs` reads the other documents of the work a document belongs to: `main.md` and
  the Markdown documents of its folder that it links to. They are sent as `related`; when
  only they change, `related-documents-changed` updates them without rendering, so that a
  selection survives.
- `DocumentWatcher.cs` reports changes to the document and all those files, missing
  ones included. `DocumentFile.cs` reads documents and saves edited text.
- `SelectionFile.cs` keeps the reader's selection in `UserProfile.SelectionPath`. The
  viewer (`selection.js`) sends file ids and source lines, the session turns them into
  paths.
- Saving writes only the session's current document; the viewer sends text, never
  a path. Unsaved editor text (`editor-draft`) is held by the session, which asks
  before anything would drop it.

Viewer (`src/`):

- `main.js` (startup, keys, host messages), `document-view.js` (rendering,
  files brought in, link clicks, reading position), `editor-view.js` (the source editor, a
  plain textarea), `yaml-view.js` (YAML documents), and `ui.js`
  (elements, host bridge).
- A `.yaml` or `.yml` document is laid out by `yaml-layout.js` and shown by
  `yaml-view.js`, which renders every value with the same Markdown renderer and
  inserts keys only as text. `\input` is Markdown only.
- `renderer.js` builds the markdown-it pipeline from the plugins in `src/`.
  `input-plugin.js` renders only the frame of an `\input` line; `document-view.js`
  fills it from `inputs`, looking paths up by the names the host sends
  (`inputs.js`), never resolving them itself.
- References by number: `references.js` finds them in text, parses labels, and
  chooses targets; `reference-plugin.js` marks targets (`data-label`) and references
  (`.reference`, never an `<a>`, so that dragging selects text) in the tokens, and
  connects the labels of all files before any of them is shown; `work.js` looks a
  reference up in its own document and then in the related ones; `statement-popup.js` shows
  the statement over the text; and `document-view.js` renders it, opens the files on the
  way, and jumps. They change no text, because `selection.js`
  must read the same with and without them.
- `contents-plugin.js` renders `\tableofcontents`. It marks headings and items with
  `data-contents-entry` and lists them in each file's outline, next to the labels;
  `listContents` joins the outlines of the files shown in place, and `document-view.js` follows an entry
  as it follows a reference.
- Pure logic lives in modules without DOM access (`links.js`, `position.js`,
  `editor-text.js`, `scroll-sync.js`, `macros.js`, `inputs.js`, `saved-documents.js`,
  `references.js`, `work.js`, `yaml-layout.js`, the plugins) and is covered by
  `test/*.test.js`.
- The user's macro file (`UserProfile.MacrosPath`) travels with every document
  as `macros`; `renderer.compileMacros` turns it into KaTeX macros, and each
  render gets its own copy.
- Messages are JSON objects with a `type`. A new type needs both
  `MainForm.HandleMessageAsync` and the handler in `main.js`.
- A saved HTML page is the same viewer with another host. `vite build --mode
  saved-page` puts `index.html`, script, styles, and fonts into one file,
  `saved-page.html`; `SavedPage.cs` fills in the documents, in the form of
  `open-markdown`; and `saved-page-host.js` answers the viewer's messages from them.
  Elements of the page that only the app can serve have the class `app-only`, and
  `host.isSavedPage` tells the viewer where it runs. A new message or field that a
  reader needs must be answered there too.
- To check the UI without the host, serve `dist-desktop/` with a script that
  defines `window.chrome.webview` before the viewer module loads, records
  `postMessage` calls, and delivers host messages to the registered listener.

## Commands

Run from the repository root. pnpm is pinned in `package.json` and runs through
corepack, so it does not need to be on `PATH`.

| Purpose | Command |
|---|---|
| Install web dependencies | `corepack pnpm install --frozen-lockfile` |
| Web tests | `corepack pnpm test` |
| Build viewer assets into `dist-desktop/` | `corepack pnpm build` |
| Desktop tests | `dotnet run --project test/ProofMD.DesktopTests/ProofMD.DesktopTests.csproj` |
| Installer tests | `powershell -NoProfile -ExecutionPolicy Bypass -File test/installer.test.ps1` |
| End-to-end rendering | `powershell -NoProfile -ExecutionPolicy Bypass -File test/desktop-rendering.test.ps1 -ApplicationPath <ProofMD.exe>` |
| Release build | `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/Build-Release.ps1 [-Archive \| -Local]` |

- `dotnet build` of the desktop project requires `dist-desktop/` from the web
  build.
- The end-to-end test sets `PROOFMD_OFFSCREEN=1`, so its three ProofMD windows
  open beyond every monitor, take no focus, and use a temporary WebView2
  profile. Run it before a release or after changing the host, the WebView2
  wiring, or `index.html`. `-Documents <file.md>...` opens one more
  window per document. With `-UseFileAssociation`, the installed app must be a
  build that supports `PROOFMD_OFFSCREEN`, or its windows appear on screen.
  Launch the app any other way only when necessary, and tell the user first.
- The installer tests write only under `HKCU\Software\ProofMD.InstallerTests`
  and remove it afterwards.
- Install the app on this machine only when the user asks.

## Versions and releases

- `<Version>` in `desktop/ProofMD/ProofMD.csproj` is the only version number.
  The installer reads it from the executable. `README.md` names the latest
  stable release in its `**Latest release: <version>**` line; update that line
  only when a stable release is published.
- A release request means: raise `<Version>` and the README line, write
  `release-notes/<version>.md` (changes and installation requirements), commit,
  run `scripts/Build-Release.ps1 -Archive` on the clean commit, then:

  ```powershell
  $version = '<version>'
  git tag -a "v$version" -m "ProofMD $version"
  git push --atomic origin HEAD:main "v$version"
  gh release create "v$version" "release/ProofMD-$version-win-x64.zip" --verify-tag --draft --title "ProofMD $version" --notes-file "release-notes/$version.md"
  gh release edit "v$version" --draft=false --latest
  ```

- Check the draft's tag and asset before publishing it. Never move a published
  tag.
- `-Local` builds the working tree as `<version>-local` (shown in Installed
  apps) for trying changes on this machine; it is never published.
