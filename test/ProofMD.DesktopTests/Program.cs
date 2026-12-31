using System.Text.Json;
using ProofMD;

// Runs every test and reports all failures; each test gets its own temporary folder.
string testRoot = Path.Combine(Path.GetTempPath(), $"ProofMD-desktop-tests-{Guid.NewGuid():N}");
var tests = new (string Name, Func<string, Task> Run)[]
{
    ("markdown link resolution", TestMarkdownPaths),
    ("navigation policy", TestNavigationPolicy),
    ("viewer messages", TestViewerMessages),
    ("document inputs", TestDocumentInputs),
    ("input watching", TestInputWatching),
    ("session opening", TestSessionOpening),
    ("session navigation and history", TestSessionNavigation),
    ("session reload", TestSessionReload),
    ("documents of one work", TestRelatedDocuments),
    ("session editing", TestSessionEditing),
    ("session macros", TestSessionMacros),
    ("session selection", TestSessionSelection),
    ("YAML documents", TestYamlDocuments),
    ("saved HTML pages", TestSavedPages),
};

int failures = 0;
try
{
    foreach ((string name, Func<string, Task> run) in tests)
    {
        string folder = Path.Combine(testRoot, name.Replace(' ', '-'));
        Directory.CreateDirectory(folder);
        try
        {
            await run(folder);
        }
        catch (Exception exception)
        {
            failures++;
            Console.Error.WriteLine($"FAILED {name}: {exception.Message}");
        }
    }
}
finally
{
    if (Directory.Exists(testRoot)) Directory.Delete(testRoot, recursive: true);
}

Console.WriteLine(failures == 0
    ? $"All {tests.Length} desktop test groups passed."
    : $"{failures} of {tests.Length} desktop test groups failed.");
return failures == 0 ? 0 : 1;

static Task TestMarkdownPaths(string root)
{
    string source = WriteDocument(root, "notes/source.md");
    string target = WriteDocument(root, "notes/Target File.md");
    WriteDocument(root, "other/Deep.markdown");

    Assert(MarkdownPaths.ResolveLink(source, "Target%20File.md#part") == target,
        "Links should be decoded and lose their fragment.");
    Assert(MarkdownPaths.ResolveLink(source, "target file.MD?x=1") == target,
        "Links that differ only in case should resolve to the file's on-disk name.");
    Assert(MarkdownPaths.ResolveLink(source, "../other/deep.markdown") == Path.Combine(root, "other", "Deep.markdown"),
        "Parent-relative links should resolve.");
    Assert(MarkdownPaths.ResolveLink(source, "missing.md") == Path.Combine(root, "notes", "missing.md"),
        "Links to missing files still resolve, so opening them can report the problem.");
    foreach (string href in new[] { "paper.pdf", "/abs.md", "C:/abs.md", "", "#section" })
    {
        Assert(MarkdownPaths.ResolveLink(source, href) is null, $"'{href}' is not a relative Markdown link.");
    }
    Assert(MarkdownPaths.LinkFragment("Target%20File.md#theorem%20A") == "theorem A" &&
        MarkdownPaths.LinkFragment("target.md?x=1#part") == "part" &&
        MarkdownPaths.LinkFragment("target.md") is null &&
        MarkdownPaths.LinkFragment("target.md#") is null &&
        MarkdownPaths.LinkFragment(null) is null,
        "A link's fragment should be decoded, and absent when empty.");
    Assert(MarkdownPaths.IsWithin(root, target) && !MarkdownPaths.IsWithin(Path.Combine(root, "notes"), Path.Combine(root, "other")),
        "IsWithin should accept descendants only.");
    return Task.CompletedTask;
}

static Task TestNavigationPolicy(string root)
{
    const string entry = "https://proofmd.example/index.html";
    Assert(NavigationPolicy.Decide(entry, entry, isReloadOrHistory: false) == NavigationDecision.Allow,
        "The viewer page should load.");
    Assert(NavigationPolicy.Decide(entry, entry, isReloadOrHistory: true) == NavigationDecision.Block,
        "Reloading the viewer would lose the open document.");
    foreach (string uri in new[] { "https://example.org/a", "http://example.org", "mailto:someone@example.org" })
    {
        Assert(NavigationPolicy.Decide(uri, entry, false) == NavigationDecision.OpenExternally, $"{uri} should open externally.");
    }
    foreach (string uri in new[] { "https://proofmd.example/paper.pdf", "file:///C:/x.md", "ms-settings:display", "javascript:alert(1)", "about:blank" })
    {
        Assert(NavigationPolicy.Decide(uri, entry, false) == NavigationDecision.Block, $"{uri} should be blocked.");
    }
    return Task.CompletedTask;
}

static Task TestViewerMessages(string root)
{
    ViewerMessage? link = ViewerMessage.Parse(
        """{"type":"open-markdown-link","href":"a.md","position":{"sourceLine":17,"offset":-12.5,"scrollY":640.25}}""");
    Assert(link is { Type: "open-markdown-link", Href: "a.md" } &&
        link.ValidPosition == new DocumentPosition(17, -12.5, 640.25),
        "Link messages should carry their position.");
    Assert(ViewerMessage.Parse("""{"type":"go-back","position":{"sourceLine":0,"scrollY":1}}""")!.ValidPosition is null,
        "Invalid positions should be ignored.");
    Assert(ViewerMessage.Parse("""{"type":"go-back","position":{"scrollY":120}}""")!.ValidPosition == new DocumentPosition(null, 0, 120),
        "A position without a source line keeps its pixel fallback.");
    Assert(ViewerMessage.Parse("not json") is null && ViewerMessage.Parse("""{"contextId":"x"}""") is null,
        "Malformed messages should be ignored.");
    using JsonDocument serialized = JsonDocument.Parse(ViewerMessage.Serialize(new { restorePosition = new DocumentPosition(3, 1, 2) }));
    JsonElement position = serialized.RootElement.GetProperty("restorePosition");
    Assert(position.GetProperty("sourceLine").GetInt32() == 3 && !position.TryGetProperty("isValid", out _),
        "Positions should serialize with the viewer's field names only.");
    return Task.CompletedTask;
}

static Task TestDocumentInputs(string root)
{
    string entry = WriteDocument(root, "book/main.md");
    string setup = WriteDocument(root, "book/contents/Setup.md");
    string proof = WriteDocument(root, "book/contents/deep/proof.md");
    string shared = WriteDocument(root, "shared notes.md");
    File.WriteAllText(setup, "\\input[Proof]{deep/proof.md}\n\\input{../main.md}\n");
    File.WriteAllText(proof, "\\input{../../../shared notes.md}\n");
    string source = """
        \input[The case $[0,1]$]{contents/setup.md}
        \input{contents/setup.md}
          \input {../shared notes.md}
        \input{contents/later.md} \input{data.yaml} \input{/abs.md} \input{C:/abs.md} \input{}
        \inputs{contents/deep/proof.md}
        """;

    DocumentInputs inputs = DocumentInputs.Load(entry, source)!;
    Assert(inputs.Id == "main.md" &&
        inputs.Files.Select(file => file.Id).SequenceEqual(["contents/Setup.md", "../shared notes.md", "contents/deep/proof.md"]),
        "Files should be read once each, with on-disk names relative to the document as ids: " +
        string.Join(", ", inputs.Files.Select(file => file.Id)));
    Assert(inputs.Targets.Count == 2 && inputs.Targets["contents/setup.md"] == "contents/Setup.md" &&
        inputs.Targets["../shared notes.md"] == "../shared notes.md",
        "Paths should lead to their files as written; missing files and other kinds of files should lead nowhere.");
    Assert(inputs.Files[0].Targets["../main.md"] == "main.md" && inputs.Files[2].Targets["../../../shared notes.md"] == "../shared notes.md",
        "Paths should be relative to the file they are written in, and may lead back to the document.");
    Assert(inputs.Paths.SequenceEqual([setup, shared, Path.Combine(root, "book", "contents", "later.md"), proof]),
        "Missing files should be known too, so that they can be watched.");
    Assert(inputs.TryResolve("contents/Setup.md", out string resolved) && resolved == setup && !inputs.TryResolve("other.md", out _),
        "Ids should resolve to paths.");
    Assert(DocumentInputs.Load(entry, "Text with \\inputs{a.md} and {b.md}.") is null, "A document that names no file has no inputs.");

    Assert(DocumentInputs.Load(entry, source)!.HasSameContent(inputs), "Unchanged files should compare equal.");
    using (new FileStream(proof, FileMode.Open, FileAccess.Read, FileShare.None))
    {
        Assert(DocumentInputs.Load(entry, source, inputs)!.HasSameContent(inputs), "A file held by another program should keep its text.");
        Assert(DocumentInputs.Load(entry, source)!.Files.Count == 2, "Without earlier text it counts as missing.");
    }
    File.AppendAllText(proof, "changed\n");
    Assert(!DocumentInputs.Load(entry, source)!.HasSameContent(inputs), "A changed file should be detected.");
    WriteDocument(root, "book/contents/later.md");
    Assert(DocumentInputs.Load(entry, source)!.Targets.ContainsKey("contents/later.md"), "A file that appears should be read.");
    return Task.CompletedTask;
}

static async Task TestInputWatching(string root)
{
    string entry = WriteDocument(root, "main.md");
    string setup = WriteDocument(root, "contents/setup.md");
    string later = Path.Combine(root, "proofs", "deep", "later.md");
    using var changed = new SemaphoreSlim(0);
    using var watcher = new DocumentWatcher(entry, [setup, later]);
    watcher.ContentChanged += () => changed.Release();

    async Task ExpectChange(Action change, string message)
    {
        await Task.Delay(50);
        while (changed.Wait(0)) { }
        change();
        Assert(await changed.WaitAsync(5000), message);
    }

    await ExpectChange(() => File.AppendAllText(entry, "more\n"), "A change to the document should be reported.");
    await ExpectChange(() => File.AppendAllText(setup, "more\n"), "A change to a file it brings in should be reported.");
    await ExpectChange(() => Directory.CreateDirectory(Path.GetDirectoryName(later)!), "A missing folder should be seen appearing.");
    await ExpectChange(() => File.WriteAllText(later, "Text.\n"), "A missing file should be seen appearing in it.");
}

static async Task TestSessionOpening(string root)
{
    var empty = new SessionProbe(null);
    await empty.Session.ViewerReadyAsync();
    Assert(empty.Types().SequenceEqual(["show-empty-state"]), "Without a document the viewer should show its empty state.");

    var missing = new SessionProbe(Path.Combine(root, "missing.md"));
    await missing.Session.ViewerReadyAsync();
    Assert(missing.Errors.Count == 1 && missing.Types().SequenceEqual(["show-empty-state"]) && missing.Session.CurrentPath is null,
        "A missing start document should be reported and leave the viewer empty.");

    string document = WriteDocument(root, "start.md");
    var probe = new SessionProbe(document.ToUpperInvariant());
    await probe.Session.ViewerReadyAsync();
    Assert(probe.Session.CurrentPath == document, "The open document should use its on-disk name.");
    Assert(probe.Types().SequenceEqual(["open-markdown"]), "Opening should send the document.");

    probe.Messages.Clear();
    await probe.Session.ViewerReadyAsync();
    Assert(probe.Messages.Count == 0, "The start document should open only once.");
}

static async Task TestSessionNavigation(string root)
{
    string start = WriteDocument(root, "start.md");
    string chapter = WriteDocument(root, "Chapter.md");
    string appendix = WriteDocument(root, "sub/appendix.md");
    var probe = new SessionProbe(start);
    await probe.Session.ViewerReadyAsync();

    var position = new DocumentPosition(12, 4, 300);
    await probe.Session.OpenLinkAsync("chapter.md", sourceDocument: null, position);
    Assert(probe.Session.CurrentPath == chapter && probe.Session.HistoryCount == 1,
        "Following a link should open its target, with its on-disk name, and remember where the reader was.");
    Assert(probe.Last("open-markdown").GetProperty("fragment").ValueKind == JsonValueKind.Null,
        "A link without a fragment should send none.");

    await probe.Session.OpenLinkAsync("paper.pdf", null, position);
    await probe.Session.OpenLinkAsync("missing.md", null, position);
    Assert(probe.Session.CurrentPath == chapter && probe.Errors.Count == 1 && probe.Session.HistoryCount == 1,
        "Failed links should leave the open document and history unchanged.");

    await probe.Session.OpenLinkAsync("sub/appendix.md#part%202", null, null);
    Assert(probe.Session.CurrentPath == appendix &&
        probe.Last("open-markdown").GetProperty("fragment").GetString() == "part 2",
        "A link's fragment should go to the viewer with the document it opens.");
    await probe.Session.OpenLinkAsync("../start.md", null, null);
    Assert(probe.Session.CurrentPath == start && probe.Session.HistoryCount == 3, "Each followed link should add to history.");

    probe.Messages.Clear();
    await probe.Session.GoBackAsync();
    Assert(probe.Session.CurrentPath == appendix && probe.Session.HistoryCount == 2, "Back should return to the previous document.");
    await probe.Session.GoBackAsync();
    JsonElement restored = probe.Last("open-markdown").GetProperty("restorePosition");
    Assert(probe.Session.CurrentPath == chapter && restored.ValueKind == JsonValueKind.Null,
        "Back should restore the stored position, here none.");
    await probe.Session.GoBackAsync();
    restored = probe.Last("open-markdown").GetProperty("restorePosition");
    Assert(probe.Session.CurrentPath == start && restored.GetProperty("sourceLine").GetInt32() == 12,
        "Back should restore the reading position recorded when leaving.");

    await probe.Session.OpenAsync(appendix);
    Assert(probe.Session.HistoryCount == 0, "Opening a file directly should start a new history.");

    string book = Path.Combine(root, "book");
    string entry = WriteDocument(book, "main.md");
    File.WriteAllText(entry, "\\input[Step]{contents/inner/step.md}\n");
    WriteDocument(book, "contents/inner/step.md");
    string sibling = WriteDocument(book, "contents/inner/related.md");
    await probe.Session.OpenAsync(entry);
    JsonElement inputs = probe.Last("open-markdown").GetProperty("inputs");
    Assert(inputs.GetProperty("id").GetString() == "main.md" &&
        inputs.GetProperty("targets").GetProperty("contents/inner/step.md").GetString() == "contents/inner/step.md" &&
        inputs.GetProperty("files")[0].GetProperty("source").GetString() == "# step\n",
        "A document should be sent with the files it brings in.");
    await probe.Session.OpenLinkAsync("related.md", sourceDocument: "contents/inner/step.md", position: null);
    Assert(probe.Session.CurrentPath == sibling, "Links in a file brought in should resolve relative to that file.");
    Assert(probe.Last("open-markdown").GetProperty("inputs").ValueKind == JsonValueKind.Null, "A document that brings in nothing should say so.");
}

static async Task TestSessionReload(string root)
{
    string entry = WriteDocument(root, "main.md");
    File.WriteAllText(entry, "\\input{contents/a.md}\n\\input{contents/b.md}\n");
    string input = WriteDocument(root, "contents/a.md");
    string other = WriteDocument(root, "other.md");
    var probe = new SessionProbe(entry);
    await probe.Session.ViewerReadyAsync();
    await probe.Session.OpenLinkAsync("other.md", null, null);
    await probe.Session.GoBackAsync();
    await probe.Session.OpenLinkAsync("other.md", null, null);
    int history = probe.Session.HistoryCount;

    probe.Messages.Clear();
    await probe.Session.ReloadAsync();
    Assert(probe.Messages.Count == 0, "An unchanged document should not be sent again.");

    File.AppendAllText(other, "more\n");
    await probe.Session.ReloadAsync();
    Assert(probe.Types().SequenceEqual(["reload-markdown"]) && probe.Session.HistoryCount == history,
        "A changed document should be re-sent without touching history.");

    await probe.Session.GoBackAsync();
    probe.Messages.Clear();
    File.AppendAllText(input, "changed\n");
    await probe.Session.ReloadAsync();
    Assert(probe.Last("reload-markdown").GetProperty("inputs").GetProperty("files")[0].GetProperty("source").GetString() == "# a\nchanged\n" &&
        probe.Session.HistoryCount == history - 1,
        "A changed file should re-render the document that brings it in and keep history.");
    WriteDocument(root, "contents/b.md");
    await probe.Session.ReloadAsync();
    Assert(probe.Last("reload-markdown").GetProperty("inputs").GetProperty("files").GetArrayLength() == 2,
        "A file that appears should be shown on the next reload.");

    File.Delete(entry);
    probe.Messages.Clear();
    await probe.Session.ReloadAsync();
    Assert(probe.Messages.Count == 0 && probe.Errors.Count == 0, "A deleted document should keep showing its last version.");
}

static async Task TestRelatedDocuments(string root)
{
    string book = Path.Combine(root, "book");
    string main = WriteDocument(book, "main.md");
    File.WriteAllText(main, "[One](one.md) [Two](TWO.md#a) [Out](../out.md) [Deep](contents/a.md) [Data](data.yaml) [Gone](gone.md)\n");
    string one = WriteDocument(book, "one.md");
    string two = WriteDocument(book, "two.md");
    File.WriteAllText(two, "\\input{contents/a.md}\n");
    string input = WriteDocument(book, "contents/a.md");
    string aside = WriteDocument(book, "aside.md");
    WriteDocument(book, "data.yaml");
    string outside = WriteDocument(root, "out.md");

    var probe = new SessionProbe(one);
    await probe.Session.ViewerReadyAsync();
    string[] Names(string type) =>
        [.. probe.Last(type).GetProperty("related").EnumerateArray().Select(document => document.GetProperty("name").GetString()!)];
    Assert(Names("open-markdown").SequenceEqual(["main.md", "two.md"]),
        "A chapter should come with main.md and the documents of the folder that it links to.");
    JsonElement second = probe.Last("open-markdown").GetProperty("related")[1];
    Assert(second.GetProperty("inputs").GetProperty("files")[0].GetProperty("id").GetString() == "contents/a.md" &&
        probe.Session.Related!.Paths.Contains(input),
        "A related document should come with the files it brings in, and they should be watched.");

    var reference = new StatementReference("theorem", "2.4");
    await probe.Session.OpenLinkAsync("main.md", null, new DocumentPosition(3, 0, 10), reference);
    Assert(Names("open-markdown").SequenceEqual(["one.md", "two.md"]) &&
        probe.Last("open-markdown").GetProperty("reference").GetProperty("number").GetString() == "2.4" &&
        probe.Session.HistoryCount == 1,
        "A link may name a statement of the document it opens, and Back should return.");

    probe.Messages.Clear();
    File.AppendAllText(input, "changed\n");
    await probe.Session.ReloadAsync();
    Assert(probe.Types().SequenceEqual(["related-documents-changed"]),
        "A change in another document alone should not render the open one again.");
    probe.Messages.Clear();
    await probe.Session.ReloadAsync();
    Assert(probe.Messages.Count == 0, "Unchanged documents should not be sent again.");
    File.AppendAllText(main, "more\n");
    await probe.Session.ReloadAsync();
    Assert(probe.Types().SequenceEqual(["reload-markdown"]) && Names("reload-markdown").Length == 2,
        "A changed document should be sent with the others.");

    foreach (string alone in new[] { aside, input, outside })
    {
        await probe.Session.OpenAsync(alone);
        Assert(probe.Last("open-markdown").GetProperty("related").ValueKind == JsonValueKind.Null,
            $"{Path.GetFileName(alone)} is not part of the work.");
    }
}

static async Task TestSessionEditing(string root)
{
    string document = Path.Combine(root, "edit.md");
    File.WriteAllBytes(document, [0xEF, 0xBB, 0xBF, .. "# Title\r\nOld\r\n"u8]);
    string other = WriteDocument(root, "other.md");
    var probe = new SessionProbe(document);
    await probe.Session.ViewerReadyAsync();
    JsonElement opened = probe.Last("open-markdown");
    int contextId = opened.GetProperty("contextId").GetInt32();
    int revision = opened.GetProperty("revision").GetInt32();

    await probe.Session.SaveAsync(contextId, "# Title\nNew\n", revision);
    byte[] expected = [0xEF, 0xBB, 0xBF, .. "# Title\r\nNew\r\n"u8];
    Assert(File.ReadAllBytes(document).SequenceEqual(expected),
        "Saving should keep the file's byte order mark and CRLF line endings.");
    JsonElement saved = probe.Last("document-saved");
    revision = saved.GetProperty("revision").GetInt32();
    Assert(probe.Prompts.Count == 0 && saved.GetProperty("source").GetString() == "# Title\r\nNew\r\n",
        "An unconflicted save should not ask and should report the saved text.");
    Assert(Directory.GetFiles(root, "*.proofmd-save").Length == 0, "Saving should leave no temporary file.");

    probe.Messages.Clear();
    await probe.Session.ReloadAsync();
    Assert(probe.Messages.Count == 0, "ProofMD's own save should not cause a reload.");

    await probe.Session.SaveAsync(contextId + 1, "stale", revision);
    probe.Session.UpdateDraft(contextId + 1, "stale", revision);
    Assert(!probe.Session.HasDraft && File.ReadAllText(document).EndsWith("New\r\n"),
        "Requests for another document should be ignored.");

    File.WriteAllText(document, "# Title\r\nExternal\r\n");
    await probe.Session.SaveAsync(contextId, "# Title\nMine\n", revision);
    Assert(probe.Prompts.SequenceEqual(["overwrite edit.md"]) && File.ReadAllText(document).Contains("External"),
        "A file changed on disk should only be replaced if the user agrees.");
    await probe.Session.ReloadAsync();
    probe.OverwriteAnswer = true;
    await probe.Session.SaveAsync(contextId, "# Title\nMine\n", revision);
    Assert(probe.Prompts.Count == 2 && File.ReadAllText(document).Contains("Mine"),
        "A save based on an older revision should ask, and replace the file once allowed.");
    revision = probe.Last("document-saved").GetProperty("revision").GetInt32();

    probe.Prompts.Clear();
    probe.Session.UpdateDraft(contextId, "# Title\nDraft\n", revision);
    await probe.Session.OpenLinkAsync("other.md", null, null);
    Assert(probe.Prompts.SequenceEqual(["save edit.md"]) && probe.Session.CurrentPath == document && probe.Session.HasDraft,
        "Cancelling the unsaved-changes prompt should keep the document and its draft.");

    probe.DraftAnswer = DraftChoice.Discard;
    await probe.Session.OpenLinkAsync("missing.md", null, null);
    Assert(probe.Session.HasDraft && probe.Session.CurrentPath == document,
        "Discarding should take effect only once the other document opens.");
    await probe.Session.OpenLinkAsync("other.md", null, null);
    Assert(probe.Session.CurrentPath == other && !probe.Session.HasDraft && File.ReadAllText(document).Contains("Mine"),
        "Discarding should open the other document without saving.");

    probe.DraftAnswer = DraftChoice.Save;
    contextId = probe.Last("open-markdown").GetProperty("contextId").GetInt32();
    revision = probe.Last("open-markdown").GetProperty("revision").GetInt32();
    probe.Session.UpdateDraft(contextId, "# Other\nEdited\n", revision);
    await probe.Session.GoBackAsync();
    Assert(probe.Session.CurrentPath == document && File.ReadAllText(other) == "# Other\nEdited\n",
        "Choosing to save should write the draft before going back.");

    contextId = probe.Last("open-markdown").GetProperty("contextId").GetInt32();
    revision = probe.Last("open-markdown").GetProperty("revision").GetInt32();
    probe.Messages.Clear();
    await probe.Session.CloseEditorAsync(contextId);
    Assert(probe.Types().SequenceEqual(["editor-closed"]), "An editor without a draft should close at once.");
    probe.Session.UpdateDraft(contextId, "# Title\nClosing\n", revision);
    probe.DraftAnswer = DraftChoice.Cancel;
    probe.Messages.Clear();
    await probe.Session.CloseEditorAsync(contextId);
    Assert(probe.Messages.Count == 0 && probe.Session.HasDraft, "Cancelling should keep the editor open.");
    Assert(!await probe.Session.ResolveDraftAsync(), "Cancelling should keep the window open.");
    probe.DraftAnswer = DraftChoice.Save;
    Assert(await probe.Session.ResolveDraftAsync() && !probe.Session.HasDraft && File.ReadAllText(document).Contains("Closing"),
        "Saving before closing should write the draft.");

    revision = probe.Last("document-saved").GetProperty("revision").GetInt32();
    File.WriteAllText(document, "# Title\r\nExternal again\r\n");
    probe.OverwriteAnswer = true;
    probe.WhileSaving = () => probe.Session.UpdateDraft(contextId, "# Title\nTyped while saving\n", revision);
    await probe.Session.SaveAsync(contextId, "# Title\nSaved\n", revision);
    probe.WhileSaving = null;
    Assert(File.ReadAllText(document).Contains("Saved") && probe.Session.HasDraft,
        "Text typed while saving should stay unsaved.");
    probe.Prompts.Clear();
    Assert(await probe.Session.ResolveDraftAsync() && probe.Prompts.SequenceEqual(["save edit.md"]) &&
        File.ReadAllText(document).Contains("Typed while saving"),
        "That text should be based on the saved version, so saving it again should not ask to overwrite.");
}

static async Task TestSessionMacros(string root)
{
    string document = WriteDocument(root, "doc.md");
    string macros = Path.Combine(root, "profile", "macros.tex");
    var probe = new SessionProbe(document, macros);
    await probe.Session.ViewerReadyAsync();
    Assert(probe.Last("open-markdown").GetProperty("macros").ValueKind == JsonValueKind.Null,
        "Without a macro file the document should be sent without macros.");
    int revision = probe.Last("open-markdown").GetProperty("revision").GetInt32();

    Directory.CreateDirectory(Path.GetDirectoryName(macros)!);
    File.WriteAllText(macros, "\\newcommand{\\eps}{\\varepsilon}\n");
    probe.Messages.Clear();
    await probe.Session.ReloadAsync();
    JsonElement reloaded = probe.Last("reload-markdown");
    Assert(reloaded.GetProperty("macros").GetString() == "\\newcommand{\\eps}{\\varepsilon}\n" &&
        reloaded.GetProperty("revision").GetInt32() == revision,
        "A new macro file should re-send the document with its macros, as the same revision.");

    probe.Messages.Clear();
    await probe.Session.ReloadAsync();
    Assert(probe.Messages.Count == 0, "Unchanged macros should not cause a reload.");

    string other = WriteDocument(root, "other.md");
    await probe.Session.OpenAsync(other);
    Assert(probe.Last("open-markdown").GetProperty("macros").GetString()!.Contains("\\eps"),
        "Every opened document should carry the macros.");
}

static async Task TestSessionSelection(string root)
{
    string entry = WriteDocument(root, "main.md");
    File.WriteAllText(entry, "\\input{contents/a.md}\n");
    string input = WriteDocument(root, "contents/a.md");
    string recorded = Path.Combine(root, "profile", "selection.json");
    var probe = new SessionProbe(entry, selectionPath: recorded);
    await probe.Session.ViewerReadyAsync();
    int contextId = probe.Last("open-markdown").GetProperty("contextId").GetInt32();

    ViewerMessage message = ViewerMessage.Parse(
        """{"type":"selection-changed","contextId":CONTEXT,"selection":{"text":"거리 $x<1$","unsaved":true,"partialFormulas":["⟦x⟧<1"],"parts":[{"file":null,"startLine":1,"endLine":1},{"file":"contents/a.md","startLine":2,"endLine":5},{"file":"other.md","startLine":1,"endLine":1},{"file":null,"startLine":0,"endLine":3}]}}"""
            .Replace("CONTEXT", contextId.ToString()))!;
    probe.Session.UpdateSelection(message.ContextId, message.Selection);
    string text = File.ReadAllText(recorded);
    JsonElement selection = JsonDocument.Parse(text).RootElement;
    Assert(text.Contains("거리 $x<1$") && selection.GetProperty("unsaved").GetBoolean() && selection.GetProperty("document").GetString() == entry,
        "The selected text should be kept readable, with the open document.");
    Assert(selection.GetProperty("partialFormulas").EnumerateArray().Single().GetString() == "⟦x⟧<1",
        "The selected piece of a formula should be kept.");
    Assert(selection.GetProperty("parts").EnumerateArray()
            .Select(part => (part.GetProperty("path").GetString(), part.GetProperty("startLine").GetInt32(), part.GetProperty("endLine").GetInt32()))
            .SequenceEqual([(entry, 1, 1), (input, 2, 5)]),
        "Parts should name files on disk; unknown files and lines should be left out.");

    probe.Session.UpdateSelection(contextId - 1, message.Selection);
    Assert(!File.Exists(recorded), "A selection in a document no longer open is none.");
    probe.Session.UpdateSelection(contextId, message.Selection);
    probe.Session.UpdateSelection(contextId, null);
    Assert(!File.Exists(recorded), "The file should go when nothing is selected.");

    probe.Session.UpdateSelection(contextId, message.Selection);
    await probe.Session.OpenAsync(input);
    Assert(!File.Exists(recorded), "Opening another document should drop the selection.");

    contextId = probe.Last("open-markdown").GetProperty("contextId").GetInt32();
    probe.Session.UpdateSelection(contextId, new SelectionData("a", false, [new SelectionLines(null, 1, 1)]));
    File.WriteAllText(recorded, "from another window");
    probe.Session.UpdateSelection(contextId, null);
    Assert(File.ReadAllText(recorded) == "from another window", "A window should not remove another window's selection.");
    Assert(Directory.GetFiles(Path.GetDirectoryName(recorded)!).Length == 1, "No temporary file should stay behind.");
}

static async Task TestYamlDocuments(string root)
{
    string topic = Path.Combine(root, "research", "topics", "topic.yaml");
    WriteDocument(root, "research/records/tree.md");
    WriteDocument(root, "research/ledgers/ref.md");
    WriteDocument(root, "research/a/twice.md");
    WriteDocument(root, "research/b/twice.md");
    WriteDocument(root, "research/topics/near.md");
    WriteDocument(root, "research/records/near.md");
    File.WriteAllText(topic, """
        title: Topic
        record: tree.md Claim 2
        source: path research/ledgers/ref.md
        local: near.md, ./near.md
        ambiguous: twice.md
        missing: later.md
        """);

    Assert(MarkdownPaths.IsDocument(topic) && MarkdownPaths.IsYaml("a.YML") && !MarkdownPaths.IsYaml("a.md"),
        "YAML files should open as documents.");
    Assert(MarkdownPaths.ResolveLink(Path.Combine(root, "notes.md"), "research/topics/topic.yaml") == topic,
        "Links to YAML documents should resolve.");

    Dictionary<string, string> links = DocumentReferences.Resolve(topic, File.ReadAllText(topic));
    var expected = new Dictionary<string, string>
    {
        ["tree.md"] = "../records/tree.md",
        ["research/ledgers/ref.md"] = "../ledgers/ref.md",
        ["near.md"] = "near.md",
        ["./near.md"] = "near.md",
    };
    Assert(links.Count == expected.Count && expected.All(link => links.GetValueOrDefault(link.Key) == link.Value),
        $"File names should link to the nearest unambiguous file, and only those: {string.Join(", ", links)}");

    string longName = new string('a', 33_000) + ".md";
    string notNames = $"tree.mdx tree.md.bak tree.md~ x/tree.md https://example.org/tree.md a%20tree.md {longName}";
    Assert(DocumentReferences.Resolve(topic, notNames).Count == 0,
        "Parts of longer names, paths, and URLs, and names that make no valid path, should not be linked.");

    var probe = new SessionProbe(topic);
    await probe.Session.ViewerReadyAsync();
    JsonElement sent = probe.Last("open-markdown").GetProperty("links");
    Assert(sent.GetProperty("tree.md").GetString() == "../records/tree.md" && sent.GetProperty("research/ledgers/ref.md").ValueKind == JsonValueKind.String,
        "A YAML document should be sent with its file links, keyed by the names as written.");

    probe.Messages.Clear();
    await probe.Session.ReloadAsync();
    Assert(probe.Messages.Count == 0, "An unchanged YAML document should not be sent again.");
    WriteDocument(root, "research/topics/later.md");
    await probe.Session.ReloadAsync();
    Assert(probe.Last("reload-markdown").GetProperty("links").GetProperty("later.md").GetString() == "later.md",
        "A named file that appears should be linked on the next reload.");

    await probe.Session.OpenLinkAsync("../records/tree.md", null, new DocumentPosition(3, 0, 40));
    Assert(probe.Last("open-markdown").GetProperty("links").ValueKind == JsonValueKind.Null && probe.Session.HistoryCount == 1,
        "A record opened from YAML is a Markdown document.");
    await probe.Session.GoBackAsync();
    JsonElement back = probe.Last("open-markdown");
    Assert(probe.Session.CurrentPath == topic && back.GetProperty("links").GetProperty("tree.md").GetString() == "../records/tree.md" &&
        back.GetProperty("restorePosition").GetProperty("sourceLine").GetInt32() == 3,
        "Back should return to the YAML document with its links, at the reading position it left.");
}

static string WriteDocument(string root, string relativePath)
{
    string path = Path.Combine(root, relativePath.Replace('/', Path.DirectorySeparatorChar));
    Directory.CreateDirectory(Path.GetDirectoryName(path)!);
    File.WriteAllText(path, $"# {Path.GetFileNameWithoutExtension(path)}\n");
    return path;
}

static async Task TestSavedPages(string root)
{
    foreach ((string name, string source, string expected) in new[]
    {
        ("main.md", "# Shuffles and Fractal Harmonic Analysis\r\n\r\n# Later\r\n", "Shuffles-and-Fractal-Harmonic-Analysis.html"),
        ("main.md", "intro\n\n#  셔플: 무엇인가?  #\n", "셔플-무엇인가.html"),
        ("main.md", "# The $L^2$ theory\n", "main.html"),
        ("main.md", "## Part\n", "main.html"),
        ("04-convolution.md", "# Convolution\n", "04-convolution.html"),
    })
    {
        string suggested = SavedPage.SuggestFileName(Path.Combine(root, name), source);
        Assert(suggested == expected, $"The page of {name} should be offered as {expected}, not {suggested}.");
    }

    string book = Path.Combine(root, "book");
    string main = WriteDocument(book, "main.md");
    string text = "[Part](parts/First%20Part.md#a) [again](PARTS/first%20part.md) [Out](../other.md) [Gone](gone.md)\n\n" +
        "\\input[Step]{contents/step.md}\n\n[ref]: notes.md\n\n한글 </script><!--\n";
    File.WriteAllText(main, text);
    WriteDocument(root, "other.md");
    WriteDocument(book, "notes.md");
    File.WriteAllText(WriteDocument(book, "parts/First Part.md"), "[Back](../main.md) [Topic](topic.yaml)\n");
    File.WriteAllText(WriteDocument(book, "parts/topic.yaml"), "record: record.md\n");
    WriteDocument(book, "parts/record.md");
    File.WriteAllText(WriteDocument(book, "contents/step.md"), "[Related](related.md)\n");
    WriteDocument(book, "contents/related.md");
    string macros = Path.Combine(root, "macros.tex");
    File.WriteAllText(macros, "\\newcommand{\\eps}{\\varepsilon}");
    string template = Path.Combine(root, "template.html");
    File.WriteAllText(template, "<script>PROOFMD_DOCUMENTS</script>");
    string target = Path.Combine(root, "page.html");

    var probe = new SessionProbe(main, macros);
    await probe.Session.ViewerReadyAsync();
    await probe.Session.SaveHtmlAsync(template, target);
    Assert(probe.Errors.Count == 0 && probe.Types().Last() == "html-saved", "Saving should be confirmed.");

    string page = File.ReadAllText(target);
    Assert(page.IndexOf("</script>", StringComparison.Ordinal) == page.Length - "</script>".Length && page.Contains("한글"),
        "Text in a document must not end the script element, and letters should stay readable.");
    JsonElement data = JsonDocument.Parse(page["<script>".Length..^"</script>".Length]).RootElement;
    JsonElement[] documents = [.. data.GetProperty("documents").EnumerateArray()];
    string[] paths = [.. documents.Select(document => document.GetProperty("path").GetString()!)];
    Assert(paths[0] == "main.md" && paths.Order(StringComparer.Ordinal).SequenceEqual(
            ["contents/related.md", "main.md", "notes.md", "parts/First Part.md", "parts/record.md", "parts/topic.yaml"]),
        $"The page should hold the linked documents of the folder, each once: {string.Join(", ", paths)}");
    Assert(documents[0].GetProperty("source").GetString() == text &&
        documents[0].GetProperty("inputs").GetProperty("files")[0].GetProperty("id").GetString() == "contents/step.md" &&
        data.GetProperty("macros").GetString()!.Contains("eps"),
        "A document should be saved as the viewer gets it, with the macros.");

    string[] Related(string path) =>
        [.. documents.Single(document => document.GetProperty("path").GetString() == path)
            .GetProperty("related").EnumerateArray().Select(name => name.GetString()!)];
    Assert(Related("main.md").SequenceEqual(["notes.md"]) && Related("notes.md").SequenceEqual(["main.md"]),
        "The page should tell which of its documents belong to one work.");

    JsonElement opened = probe.Last("open-markdown");
    probe.Session.UpdateDraft(opened.GetProperty("contextId").GetInt32(), "# Draft\n", opened.GetProperty("revision").GetInt32());
    await probe.Session.SaveHtmlAsync(template, target);
    Assert(File.ReadAllText(target).Contains("# Draft") && File.ReadAllText(main) == text,
        "Unsaved text should be saved as shown, without changing the document.");

    await probe.Session.OpenAsync(Path.Combine(book, "notes.md"));
    await probe.Session.SaveHtmlAsync(template, target);
    Assert(!File.ReadAllText(target).Contains("First%20Part"),
        "A saved chapter should not contain other documents of its work.");

    await probe.Session.SaveHtmlAsync(Path.Combine(root, "missing.html"), target);
    Assert(probe.Errors.Count == 1, "A page that cannot be saved should be reported.");
}

static void Assert(bool condition, string message)
{
    if (!condition) throw new InvalidOperationException(message);
}

/// <summary>Runs a session and records what it posts and reports.</summary>
internal sealed class SessionProbe
{
    public SessionProbe(string? initialPath, string? macrosPath = null, string? selectionPath = null)
    {
        Session = new ViewerSession(
            initialPath,
            message => Messages.Add(JsonDocument.Parse(ViewerMessage.Serialize(message)).RootElement.Clone()),
            Errors.Add,
            name =>
            {
                Prompts.Add($"save {name}");
                return DraftAnswer;
            },
            name =>
            {
                Prompts.Add($"overwrite {name}");
                WhileSaving?.Invoke();
                return OverwriteAnswer;
            },
            macrosPath,
            selectionPath);
    }

    public ViewerSession Session { get; }
    public List<JsonElement> Messages { get; } = [];
    public List<string> Errors { get; } = [];
    public List<string> Prompts { get; } = [];
    public DraftChoice DraftAnswer { get; set; } = DraftChoice.Cancel;
    public bool OverwriteAnswer { get; set; }
    /// <summary>Runs inside a save, as page messages handled during it would.</summary>
    public Action? WhileSaving { get; set; }

    public IEnumerable<string?> Types() => Messages.Select(message => message.GetProperty("type").GetString());

    public JsonElement Last(string type) =>
        Messages.Last(message => message.GetProperty("type").GetString() == type);
}
