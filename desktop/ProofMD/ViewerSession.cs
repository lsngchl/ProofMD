namespace ProofMD;

internal enum OpenReason
{
    Direct,
    Link,
    History,
}

internal enum OpenResult
{
    Opened,
    Failed,
    Cancelled,
}

/// <summary>What to do with unsaved edits before the document they belong to goes away.</summary>
internal enum DraftChoice
{
    Save,
    Discard,
    Cancel,
}

/// <summary>Unsaved editor text and the revision of the document it was based on.</summary>
internal sealed record EditorDraft(string Source, int Revision);

/// <summary>
/// The document state behind the viewer: the open document and back history. It talks to the page only through posted messages, so it runs without a window.
/// Operations run one at a time, and state changes only after every read has succeeded.
/// Unsaved editor text is held here too, so it is never dropped without asking.
/// </summary>
internal sealed class ViewerSession
{
    private const int ReloadReadAttempts = 4;

    private readonly Action<object> _post;
    private readonly Action<string> _showError;
    private readonly Func<string, DraftChoice> _askToSaveDraft;
    private readonly Func<string, bool> _askToOverwrite;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly Stack<DocumentHistoryEntry> _history = new();
    private readonly string? _initialPath;
    private bool _viewerStarted;
    private string? _source;
    private Dictionary<string, string>? _links;
    private int _contextId;
    private int _revision;
    private EditorDraft? _draft;
    private readonly string? _macrosPath;
    private string? _macros;
    private readonly SelectionFile? _selectionFile;

    /// <param name="askToSaveDraft">Asks, given the document's name, what to do with unsaved edits.</param>
    /// <param name="askToOverwrite">Asks, given the document's name, whether to replace a file that changed on disk.</param>
    /// <param name="macrosPath">The user's LaTeX macro definitions, sent with every document.</param>
    /// <param name="selectionPath">Where the reader's selection is kept for other programs.</param>
    public ViewerSession(
        string? initialPath,
        Action<object> post,
        Action<string> showError,
        Func<string, DraftChoice> askToSaveDraft,
        Func<string, bool> askToOverwrite,
        string? macrosPath = null,
        string? selectionPath = null)
    {
        _macrosPath = macrosPath;
        _selectionFile = selectionPath is null ? null : new SelectionFile(selectionPath);
        _initialPath = initialPath;
        _post = post;
        _showError = showError;
        _askToSaveDraft = askToSaveDraft;
        _askToOverwrite = askToOverwrite;
    }

    /// <summary>Raised after the open document or the files it brings in change.</summary>
    public event Action? DocumentChanged;

    public string? CurrentPath { get; private set; }
    public DocumentInputs? Inputs { get; private set; }
    public RelatedDocuments? Related { get; private set; }
    public int HistoryCount => _history.Count;
    public bool HasDraft => _draft is not null;

    /// <summary>
    /// Called once the page is ready: opens the start document, or shows the empty state.
    /// The page is never reloaded (see NavigationPolicy), so this happens once.
    /// </summary>
    public Task ViewerReadyAsync() => RunAsync(async () =>
    {
        if (_viewerStarted) return;
        _viewerStarted = true;
        if (_initialPath is null || await OpenCoreAsync(_initialPath, OpenReason.Direct) != OpenResult.Opened)
        {
            _post(new { type = "show-empty-state" });
        }
    });

    public Task OpenAsync(string path) => RunAsync(() => OpenCoreAsync(path, OpenReason.Direct));

    /// <param name="reference">The statement to show in the document the link opens, in place of an anchor.</param>
    public Task OpenLinkAsync(
        string? href, string? sourceDocument, DocumentPosition? position, StatementReference? reference = null) =>
        RunAsync(async () =>
        {
            if (CurrentPath is null) return;

            string sourcePath = CurrentPath;
            if (sourceDocument is not null &&
                (Inputs is null || !Inputs.TryResolve(sourceDocument, out sourcePath)))
            {
                return;
            }

            string? target = MarkdownPaths.ResolveLink(sourcePath, href);
            if (target is not null)
            {
                await OpenCoreAsync(target, OpenReason.Link, historyPosition: position,
                    fragment: MarkdownPaths.LinkFragment(href), reference: reference);
            }
        });

    public Task GoBackAsync() => RunAsync(async () =>
    {
        // Entries that no longer open are dropped; a cancelled open keeps the entry.
        while (_history.TryPeek(out DocumentHistoryEntry previous))
        {
            OpenResult result = File.Exists(previous.Path)
                ? await OpenCoreAsync(previous.Path, OpenReason.History, restorePosition: previous.Position)
                : OpenResult.Failed;
            if (result == OpenResult.Cancelled) return;
            _history.Pop();
            if (result == OpenResult.Opened) return;
        }
    });

    /// <summary>
    /// Re-reads the open document after it, a file it brings in, the macros, or another document of its work
    /// changed on disk. A change to the last alone leaves what is on screen, and any selection in it, as it is.
    /// </summary>
    public Task ReloadAsync() => RunAsync(async () =>
    {
        string? path = CurrentPath;
        if (path is null) return;

        for (int attempt = 1; ; attempt++)
        {
            try
            {
                string source = await DocumentFile.ReadTextAsync(path);
                DocumentInputs? inputs = await Task.Run(() => FindInputs(path, source, Inputs));
                RelatedDocuments? related = await Task.Run(() => RelatedDocuments.Load(path, source, Related));
                Dictionary<string, string>? links = await Task.Run(() => FindLinks(path, source));
                string? macros = await ReadMacrosAsync();
                bool sameRelated = RelatedDocuments.HaveSameContent(related, Related);
                bool unchanged = source == _source && macros == _macros && HaveSameLinks(links, _links) &&
                    (inputs is null ? Inputs is null : inputs.HasSameContent(Inputs));
                if (unchanged)
                {
                    if (sameRelated) return;
                    Related = related;
                    _post(new
                    {
                        type = "related-documents-changed",
                        contextId = _contextId,
                        related = related?.ToMessage(),
                    });
                    DocumentChanged?.Invoke();
                    return;
                }

                if (source != _source) _revision++;
                _source = source;
                _links = links;
                _macros = macros;
                Inputs = inputs;
                Related = related;
                _post(new
                {
                    type = "reload-markdown",
                    source,
                    name = Path.GetFileName(path),
                    contextId = _contextId,
                    revision = _revision,
                    macros,
                    links,
                    inputs = inputs?.ToMessage(),
                    related = related?.ToMessage(),
                });
                DocumentChanged?.Invoke();
                return;
            }
            catch (Exception exception) when (
                exception is FileNotFoundException or DirectoryNotFoundException)
            {
                // An editor may delete and recreate the file; keep showing the last version.
                return;
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
            {
                if (attempt == ReloadReadAttempts) return;
                await Task.Delay(100 * attempt);
            }
        }
    });

    /// <summary>
    /// Records the editor's unsaved text, or that it has none. It runs outside the
    /// operation queue, so a prompt in an operation already waiting sees the latest text.
    /// </summary>
    public void UpdateDraft(int? contextId, string? source, int? revision)
    {
        if (CurrentPath is null || contextId != _contextId) return;
        _draft = source is not null && revision is int baseRevision ? new EditorDraft(source, baseRevision) : null;
    }

    /// <summary>Records what is selected in the open document, or that nothing is.</summary>
    public void UpdateSelection(int? contextId, SelectionData? selection)
    {
        if (_selectionFile is null) return;
        var parts = new List<SelectionPart>();
        if (CurrentPath is not null && contextId == _contextId)
        {
            foreach (SelectionLines lines in selection?.Parts ?? [])
            {
                string path = CurrentPath;
                if (lines.File is not null && (Inputs is null || !Inputs.TryResolve(lines.File, out path))) continue;
                if (lines.StartLine >= 1 && lines.EndLine >= lines.StartLine)
                {
                    parts.Add(new SelectionPart(path, lines.StartLine, lines.EndLine));
                }
            }
        }

        if (parts.Count > 0)
        {
            _selectionFile.Write(
                CurrentPath!, selection!.Unsaved, selection.Text ?? "", parts, selection.PartialFormulas ?? []);
        }
        else _selectionFile.Clear();
    }

    public Task SaveAsync(int? contextId, string? source, int? revision) => RunAsync(async () =>
    {
        if (CurrentPath is not null && contextId == _contextId && source is not null && revision is int baseRevision)
        {
            await SaveCoreAsync(new EditorDraft(source, baseRevision));
        }
    });

    /// <summary>The name to offer for the saved page of the open document.</summary>
    public string? SuggestedHtmlName =>
        CurrentPath is string path && _source is not null
            ? SavedPage.SuggestFileName(path, _draft?.Source ?? _source)
            : null;

    /// <summary>
    /// Saves the open document as one HTML file (see SavedPage), with unsaved editor text as shown.
    /// </summary>
    public Task SaveHtmlAsync(string templatePath, string targetPath) => RunAsync(async () =>
    {
        if (CurrentPath is not string path || _source is null) return;
        try
        {
            string template = await DocumentFile.ReadTextAsync(templatePath);
            string source = _draft?.Source ?? _source;
            string page = await Task.Run(() => SavedPage.CreateAsync(template, path, source, _macros));
            await DocumentFile.WriteTextAsync(targetPath, page);
        }
        catch (Exception exception) when (
            exception is IOException or UnauthorizedAccessException or NotSupportedException or InvalidOperationException)
        {
            _showError($"{Path.GetFileName(targetPath)} could not be saved.\n\n{exception.Message}");
            return;
        }
        _post(new { type = "html-saved" });
    });

    /// <summary>Lets the editor close once its unsaved text has been saved or discarded.</summary>
    public Task CloseEditorAsync(int? contextId) => RunAsync(async () =>
    {
        if (CurrentPath is null || contextId != _contextId || !await ResolveDraftCoreAsync()) return;
        _draft = null;
        _post(new { type = "editor-closed", contextId = _contextId });
    });

    /// <summary>Before the window closes: true once unsaved text is saved or may be dropped.</summary>
    public async Task<bool> ResolveDraftAsync()
    {
        bool resolved = false;
        await RunAsync(async () => resolved = await ResolveDraftCoreAsync());
        return resolved;
    }

    /// <summary>For a YAML document, links for the files its text names (see DocumentReferences).</summary>
    private static Dictionary<string, string>? FindLinks(string path, string source) =>
        MarkdownPaths.IsYaml(path) ? DocumentReferences.Resolve(path, source) : null;

    /// <summary>For a Markdown document, the files it brings in with <c>\input</c> (see DocumentInputs).</summary>
    private static DocumentInputs? FindInputs(string path, string source, DocumentInputs? previous) =>
        MarkdownPaths.IsYaml(path) ? null : DocumentInputs.Load(path, source, previous);

    private static bool HaveSameLinks(Dictionary<string, string>? first, Dictionary<string, string>? second) =>
        first is null || second is null
            ? first == second
            : first.Count == second.Count &&
                first.All(link => second.TryGetValue(link.Key, out string? href) && href == link.Value);

    /// <summary>The macro file's text, null without one; a file that cannot be read now keeps the last text.</summary>
    private async Task<string?> ReadMacrosAsync()
    {
        if (_macrosPath is null) return null;
        try
        {
            return await DocumentFile.ReadTextAsync(_macrosPath);
        }
        catch (Exception exception) when (exception is FileNotFoundException or DirectoryNotFoundException)
        {
            return null;
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
            return _macros;
        }
    }

    private async Task RunAsync(Func<Task> operation)
    {
        await _gate.WaitAsync();
        try
        {
            await operation();
        }
        finally
        {
            _gate.Release();
        }
    }

    /// <summary>
    /// Asks what to do with unsaved text before it goes away; true means it may now be
    /// dropped. The caller drops it without awaiting anything in between, so no newer
    /// text can arrive unasked. Text typed while a save runs is asked about again.
    /// </summary>
    private async Task<bool> ResolveDraftCoreAsync()
    {
        EditorDraft? asked = null;
        while (_draft is not null && CurrentPath is not null && !ReferenceEquals(_draft, asked))
        {
            asked = _draft;
            switch (_askToSaveDraft(Path.GetFileName(CurrentPath)))
            {
                case DraftChoice.Save:
                    if (!await SaveCoreAsync(asked)) return false;
                    break;
                case DraftChoice.Discard:
                    return true;
                default:
                    return false;
            }
        }
        return true;
    }

    /// <summary>
    /// Saves editor text over the open document. If the file changed after the text was
    /// based on it, the user decides whether to replace it.
    /// </summary>
    private async Task<bool> SaveCoreAsync(EditorDraft draft)
    {
        string path = CurrentPath!;
        string name = Path.GetFileName(path);
        string? onDisk;
        try
        {
            onDisk = await DocumentFile.ReadTextAsync(path);
        }
        catch (Exception exception) when (exception is FileNotFoundException or DirectoryNotFoundException)
        {
            onDisk = null;
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
            _showError($"{name} could not be saved.\n\n{exception.Message}");
            return false;
        }

        bool changedOnDisk = draft.Revision != _revision || onDisk != _source;
        if (changedOnDisk && !_askToOverwrite(name)) return false;

        string text = DocumentFile.MatchLineEndings(draft.Source, onDisk ?? _source);
        try
        {
            await DocumentFile.WriteTextAsync(path, text);
        }
        catch (Exception exception) when (
            exception is IOException or UnauthorizedAccessException or NotSupportedException)
        {
            _showError($"{name} could not be saved.\n\n{exception.Message}");
            return false;
        }

        _source = text;
        _revision++;
        // Text typed while saving stays unsaved, now based on what was just saved.
        if (_draft is not null && (ReferenceEquals(_draft, draft) || _draft.Source == draft.Source))
        {
            _draft = null;
        }
        else if (_draft is not null && _draft.Revision == draft.Revision)
        {
            _draft = _draft with { Revision = _revision };
        }
        _post(new { type = "document-saved", contextId = _contextId, revision = _revision, source = text });
        return true;
    }

    /// <summary>
    /// Reads a document and the files it brings in, settles unsaved text of the current one, and only
    /// then makes the new document current.
    /// </summary>
    private async Task<OpenResult> OpenCoreAsync(
        string path,
        OpenReason reason,
        DocumentPosition? historyPosition = null,
        DocumentPosition? restorePosition = null,
        string? fragment = null,
        StatementReference? reference = null)
    {
        string fullPath;
        string source;
        DocumentInputs? inputs;
        RelatedDocuments? related;
        Dictionary<string, string>? links;
        try
        {
            fullPath = MarkdownPaths.Canonicalize(Path.GetFullPath(path));
            source = await DocumentFile.ReadTextAsync(fullPath);
            inputs = await Task.Run(() => FindInputs(fullPath, source, previous: null));
            related = await Task.Run(() => RelatedDocuments.Load(fullPath, source));
            links = await Task.Run(() => FindLinks(fullPath, source));
        }
        catch (Exception exception) when (exception is FileNotFoundException or DirectoryNotFoundException)
        {
            _showError($"The file was not found:\n{path}");
            return OpenResult.Failed;
        }
        catch (Exception exception) when (
            exception is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
        {
            _showError($"The file could not be opened.\n\n{exception.Message}");
            return OpenResult.Failed;
        }

        string? macros = await ReadMacrosAsync();
        if (!await ResolveDraftCoreAsync()) return OpenResult.Cancelled;

        string? previous = CurrentPath;
        CurrentPath = fullPath;
        Inputs = inputs;
        Related = related;
        _source = source;
        _links = links;
        _macros = macros;
        _revision++;
        _draft = null;
        _contextId++;
        _selectionFile?.Clear();

        if (reason == OpenReason.Direct)
        {
            _history.Clear();
        }
        else if (reason == OpenReason.Link && previous is not null && !MarkdownPaths.AreEqual(previous, fullPath))
        {
            _history.Push(new DocumentHistoryEntry(previous, historyPosition));
        }

        PostOpenMarkdown(restorePosition, fragment, reference);
        DocumentChanged?.Invoke();
        return OpenResult.Opened;
    }

    /// <summary>
    /// Sends the current document; the viewer shows the statement <paramref name="reference"/> or the anchor
    /// <paramref name="fragment"/>, else <paramref name="restorePosition"/>.
    /// </summary>
    private void PostOpenMarkdown(DocumentPosition? restorePosition, string? fragment, StatementReference? reference)
    {
        _post(new
        {
            type = "open-markdown",
            source = _source,
            name = Path.GetFileName(CurrentPath),
            contextId = _contextId,
            revision = _revision,
            macros = _macros,
            links = _links,
            restorePosition,
            fragment,
            reference,
            inputs = Inputs?.ToMessage(),
            related = Related?.ToMessage(),
        });
    }
}
