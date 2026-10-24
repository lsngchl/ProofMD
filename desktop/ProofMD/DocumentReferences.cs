using System.Text.RegularExpressions;

namespace ProofMD;

/// <summary>
/// Finds the Markdown and YAML files a YAML document names in its text, such as
/// <c>record: notes.md Claim 2</c>, so the viewer can link the names that lead to a file.
/// </summary>
internal sealed partial class DocumentReferences
{
    private const int SearchLevels = 3;
    private const int MaximumNames = 256;
    // File checks for one document; past this, the remaining names stay unlinked.
    private const int MaximumProbes = 4096;

    // A relative path of name segments with a document extension, not part of a longer
    // name, path, or URL (hence no word characters, '.', '/', '\', '-', '%', or '~' beside it).
    [GeneratedRegex(
        @"(?<![\p{L}\p{N}_./\\%~-])(?:\.{1,2}/)*(?:[\p{L}\p{N}_-][\p{L}\p{N}_.-]*/)*[\p{L}\p{N}_-][\p{L}\p{N}_.-]*\.(?:md|markdown|ya?ml)(?![\p{L}\p{N}_/\\%~-]|\.[\p{L}\p{N}_])",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant)]
    private static partial Regex FileName();

    private readonly Dictionary<string, string[]> _subfolders = new(StringComparer.OrdinalIgnoreCase);
    private int _probes;

    /// <summary>
    /// Maps each file name in <paramref name="source"/> that leads to a file to a link
    /// relative to the document. A name is looked for in the document's folder and the two
    /// folders above it, nearest first. In each, the name relative to the folder itself
    /// wins; otherwise it must lie in exactly one of the folder's subfolders, and a name
    /// found in two is left unlinked.
    /// </summary>
    public static Dictionary<string, string> Resolve(string documentPath, string source)
    {
        var links = new Dictionary<string, string>(StringComparer.Ordinal);
        string? directory = Path.GetDirectoryName(documentPath);
        if (directory is null) return links;

        var references = new DocumentReferences();
        var seen = new HashSet<string>(StringComparer.Ordinal);
        foreach (Match match in FileName().Matches(source))
        {
            if (!seen.Add(match.Value)) continue;
            if (seen.Count > MaximumNames || references._probes >= MaximumProbes) break;
            if (references.Find(directory, match.Value) is string target) links[match.Value] = Href(directory, target);
        }
        return links;
    }

    private string? Find(string directory, string name)
    {
        string relative = name.Replace('/', Path.DirectorySeparatorChar);
        string? folder = directory;
        for (int level = 0; level < SearchLevels && folder is not null; level++, folder = Path.GetDirectoryName(folder))
        {
            if (!TryProbe(folder, relative, out string? direct)) return null;
            if (direct is not null) return direct;

            string? nested = null;
            foreach (string subfolder in Subfolders(folder))
            {
                if (!TryProbe(subfolder, relative, out string? found)) return null;
                if (found is null) continue;
                if (nested is not null) return null;
                nested = found;
            }
            if (nested is not null) return nested;
        }
        return null;
    }

    /// <summary>
    /// Looks for <paramref name="relative"/> in <paramref name="folder"/>. False means the
    /// search must stop: the budget is spent, so a single match would prove nothing.
    /// A name that makes no valid path is simply not there.
    /// </summary>
    private bool TryProbe(string folder, string relative, out string? path)
    {
        path = null;
        if (++_probes > MaximumProbes) return false;
        try
        {
            string candidate = Path.GetFullPath(Path.Combine(folder, relative));
            if (File.Exists(candidate)) path = candidate;
        }
        catch (Exception exception) when (
            exception is ArgumentException or NotSupportedException or PathTooLongException or IOException)
        {
            // An unusable path names no file.
        }
        return true;
    }

    private string[] Subfolders(string folder)
    {
        if (_subfolders.TryGetValue(folder, out string[]? cached)) return cached;
        string[] subfolders;
        try
        {
            subfolders = Directory.GetDirectories(folder);
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
            subfolders = [];
        }
        _subfolders[folder] = subfolders;
        return subfolders;
    }

    /// <summary>A link from <paramref name="directory"/> to <paramref name="target"/>, as the viewer's links are written.</summary>
    private static string Href(string directory, string target) =>
        string.Join('/', Path.GetRelativePath(directory, target)
            .Split(Path.DirectorySeparatorChar)
            .Select(Uri.EscapeDataString));
}
