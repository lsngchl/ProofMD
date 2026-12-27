using System.Text.RegularExpressions;

namespace ProofMD;

/// <summary>A file brought in with <c>\input</c>; <c>Targets</c> maps the paths written in it to file ids.</summary>
internal sealed record InputFile(string Id, string Source, Dictionary<string, string> Targets);

/// <summary>
/// The Markdown files a document brings in with <c>\input</c>, directly or through other such
/// files. Every <c>\input{...}</c> in the text is followed, wherever it stands: the viewer alone
/// decides, with its Markdown parser, which of them are shown. A file is identified by its path
/// relative to the document.
/// </summary>
internal sealed partial class DocumentInputs
{
    private readonly Dictionary<string, string> _pathsById = new(StringComparer.Ordinal);

    private DocumentInputs(string id, Dictionary<string, string> targets, List<InputFile> files, List<string> paths)
    {
        Id = id;
        Targets = targets;
        Files = files;
        Paths = paths;
    }

    public string Id { get; }
    public Dictionary<string, string> Targets { get; }
    public IReadOnlyList<InputFile> Files { get; }

    /// <summary>Every path named, including files that do not exist yet, so that they can be watched.</summary>
    public IReadOnlyList<string> Paths { get; }

    [GeneratedRegex(@"\\input[ \t]*(?:\[[^\r\n]*?\][ \t]*)?\{([^{}\r\n]+)\}")]
    private static partial Regex InputCommand();

    /// <summary>
    /// Reads the files <paramref name="source"/>, the text of <paramref name="documentPath"/>,
    /// brings in; null when it names none. A file another program holds right now keeps its
    /// text from <paramref name="previous"/>.
    /// </summary>
    public static DocumentInputs? Load(string documentPath, string source, DocumentInputs? previous = null)
    {
        string directory = Path.GetDirectoryName(documentPath)!;
        string documentId = Path.GetFileName(documentPath);
        var idsByPath = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) { [documentPath] = documentId };
        var missing = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var sources = new Dictionary<string, string>(StringComparer.Ordinal) { [documentId] = source };
        var targetsById = new Dictionary<string, Dictionary<string, string>>(StringComparer.Ordinal);
        var paths = new List<string>();
        var order = new List<string>();
        var pending = new Queue<(string Id, string Path)>();
        pending.Enqueue((documentId, documentPath));

        while (pending.TryDequeue(out (string Id, string Path) current))
        {
            var targets = new Dictionary<string, string>(StringComparer.Ordinal);
            targetsById[current.Id] = targets;
            foreach (Match match in InputCommand().Matches(sources[current.Id]))
            {
                string written = match.Groups[1].Value.Trim();
                if (targets.ContainsKey(written) || Resolve(current.Path, written) is not string path) continue;
                if (idsByPath.TryGetValue(path, out string? known))
                {
                    targets.Add(written, known);
                    continue;
                }
                if (missing.Contains(path)) continue;

                paths.Add(path);
                string id = Path.GetRelativePath(directory, path).Replace(Path.DirectorySeparatorChar, '/');
                if (Read(path, id, previous) is not string text)
                {
                    missing.Add(path);
                    continue;
                }
                idsByPath.Add(path, id);
                sources.Add(id, text);
                order.Add(id);
                targets.Add(written, id);
                pending.Enqueue((id, path));
            }
        }

        if (paths.Count == 0 && targetsById[documentId].Count == 0) return null;
        var inputs = new DocumentInputs(
            documentId,
            targetsById[documentId],
            [.. order.Select(id => new InputFile(id, sources[id], targetsById[id]))],
            paths);
        foreach ((string path, string id) in idsByPath) inputs._pathsById.Add(id, path);
        return inputs;
    }

    /// <summary>The path of the file <paramref name="id"/>, for resolving a link written in it.</summary>
    public bool TryResolve(string id, out string path) => _pathsById.TryGetValue(id, out path!);

    public bool HasSameContent(DocumentInputs? other) =>
        other is not null &&
        Id == other.Id &&
        Paths.SequenceEqual(other.Paths, StringComparer.OrdinalIgnoreCase) &&
        HaveSameTargets(Targets, other.Targets) &&
        Files.Count == other.Files.Count &&
        Files.Zip(other.Files).All(pair =>
            pair.First.Id == pair.Second.Id &&
            pair.First.Source == pair.Second.Source &&
            HaveSameTargets(pair.First.Targets, pair.Second.Targets));

    /// <summary>What the viewer needs (see <c>inputs.js</c>); disk paths stay in the host.</summary>
    public object ToMessage() => new { Id, Targets, Files };

    private static bool HaveSameTargets(Dictionary<string, string> first, Dictionary<string, string> second) =>
        first.Count == second.Count &&
        first.All(target => second.TryGetValue(target.Key, out string? id) && id == target.Value);

    /// <summary>The Markdown file a path names, relative to the file it is written in; null for anything else.</summary>
    private static string? Resolve(string fromPath, string written)
    {
        try
        {
            string relative = written.Replace('/', Path.DirectorySeparatorChar);
            if (Path.IsPathRooted(relative) || !MarkdownPaths.IsMarkdown(relative)) return null;
            return MarkdownPaths.Canonicalize(Path.GetFullPath(Path.Combine(Path.GetDirectoryName(fromPath)!, relative)));
        }
        catch (Exception exception) when (
            exception is ArgumentException or NotSupportedException or IOException)
        {
            return null;
        }
    }

    private static string? Read(string path, string id, DocumentInputs? previous)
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
        catch (Exception exception) when (
            exception is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
        {
            return previous?.Files.FirstOrDefault(file => file.Id == id)?.Source;
        }
    }
}
