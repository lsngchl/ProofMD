namespace ProofMD;

/// <summary>A document of the same work, named by its file name in the folder they share.</summary>
internal sealed record RelatedDocument(string Path, string Source, DocumentInputs? Inputs)
{
    public string Name => System.IO.Path.GetFileName(Path);

    /// <summary>What the viewer needs to find and show statements of the document (see <c>work.js</c>).</summary>
    public object ToMessage() => new { Name, Source, inputs = Inputs?.ToMessage() };
}

/// <summary>
/// The other documents of the work a document belongs to, so that references by number reach them.
/// A work is <c>main.md</c> with the Markdown documents of its folder that it links to; a document
/// outside of one has none, since numbers in unrelated files that share a folder mean different things.
/// </summary>
internal sealed class RelatedDocuments
{
    internal const string MainName = "main.md";

    private RelatedDocuments(IReadOnlyList<RelatedDocument> documents) => Documents = documents;

    public IReadOnlyList<RelatedDocument> Documents { get; }

    /// <summary>The documents and the files they bring in, so that they can be watched.</summary>
    public IEnumerable<string> Paths =>
        Documents.SelectMany(document => (string[])[document.Path, .. document.Inputs?.Paths ?? []]);

    /// <summary>
    /// Reads the work of <paramref name="documentPath"/>, whose text is <paramref name="source"/>; null when it is
    /// part of none. A document that cannot be read now keeps its text from <paramref name="previous"/>.
    /// </summary>
    public static RelatedDocuments? Load(string documentPath, string source, RelatedDocuments? previous = null)
    {
        if (!MarkdownPaths.IsMarkdown(documentPath)) return null;
        string folder = Path.GetDirectoryName(documentPath)!;
        string mainPath = MarkdownPaths.Canonicalize(Path.Combine(folder, MainName));
        bool isMain = MarkdownPaths.AreEqual(documentPath, mainPath);
        string? main = isMain ? source : Read(mainPath, previous);
        if (main is null) return null;

        var paths = new List<string> { mainPath };
        foreach (string? target in MarkdownPaths.LinksIn(mainPath, main))
        {
            if (target is not null && MarkdownPaths.IsMarkdown(target) &&
                MarkdownPaths.AreEqual(Path.GetDirectoryName(target), folder) &&
                !paths.Contains(target, StringComparer.OrdinalIgnoreCase))
            {
                paths.Add(target);
            }
        }
        if (!paths.Contains(documentPath, StringComparer.OrdinalIgnoreCase)) return null;

        var documents = new List<RelatedDocument>();
        foreach (string path in paths)
        {
            if (MarkdownPaths.AreEqual(path, documentPath)) continue;
            string? text = MarkdownPaths.AreEqual(path, mainPath) ? main : Read(path, previous);
            if (text is null) continue;
            DocumentInputs? known = previous?.Documents.FirstOrDefault(document => MarkdownPaths.AreEqual(document.Path, path))?.Inputs;
            documents.Add(new RelatedDocument(path, text, DocumentInputs.Load(path, text, known)));
        }
        return documents.Count == 0 ? null : new RelatedDocuments(documents);
    }

    public static bool HaveSameContent(RelatedDocuments? first, RelatedDocuments? second) =>
        first is null || second is null
            ? first is null && second is null
            : first.Documents.Count == second.Documents.Count &&
                first.Documents.Zip(second.Documents).All(pair =>
                    pair.First.Path == pair.Second.Path &&
                    pair.First.Source == pair.Second.Source &&
                    (pair.First.Inputs is null
                        ? pair.Second.Inputs is null
                        : pair.First.Inputs.HasSameContent(pair.Second.Inputs)));

    public object[] ToMessage() => [.. Documents.Select(document => document.ToMessage())];

    private static string? Read(string path, RelatedDocuments? previous)
    {
        try
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            using var reader = new StreamReader(stream, detectEncodingFromByteOrderMarks: true);
            return reader.ReadToEnd();
        }
        catch (Exception exception) when (exception is FileNotFoundException or DirectoryNotFoundException)
        {
            return null;
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
            return previous?.Documents.FirstOrDefault(document => MarkdownPaths.AreEqual(document.Path, path))?.Source;
        }
    }
}
