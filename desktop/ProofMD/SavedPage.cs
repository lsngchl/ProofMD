using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Text.Unicode;

namespace ProofMD;

/// <summary>A document as the viewer needs it in a saved page (see <c>saved-page-host.js</c>).</summary>
internal sealed record SavedDocument(
    string Path, string Name, string Source, Dictionary<string, string>? Links, object? Inputs)
{
    /// <summary>The paths of the documents in the page that belong to the same work (see RelatedDocuments).</summary>
    public List<string>? Related { get; init; }
}

/// <summary>
/// One HTML file that shows a document in any browser as ProofMD shows it: the viewer itself with the
/// document inside, and with the documents it links to, directly or through each other, in its folder
/// and the folders below. The page is <c>saved-page.html</c>, made by the web build.
/// </summary>
internal static partial class SavedPage
{
    private const string Placeholder = "PROOFMD_DOCUMENTS";

    // Leaves letters of every language as they are, and escapes what could end the script element.
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        Encoder = JavaScriptEncoder.Create(UnicodeRanges.All),
    };

    /// <summary>
    /// The name offered for the page of a document: for <c>main.md</c>, whose name says nothing about the work,
    /// its title with hyphens for spaces; otherwise, and when the title is not plain text, the document's name.
    /// </summary>
    public static string SuggestFileName(string path, string source)
    {
        string name = Path.GetFileNameWithoutExtension(path);
        if (Path.GetFileName(path).Equals(RelatedDocuments.MainName, StringComparison.OrdinalIgnoreCase) &&
            Title().Match(source) is { Success: true } match && match.Groups[1].Value.IndexOfAny([.. "$\\`*[]<"]) < 0)
        {
            string title = string.Concat(match.Groups[1].Value.Split(Path.GetInvalidFileNameChars()));
            title = Spaces().Replace(title, "-").Trim('-', '.');
            if (title.Length > 0) name = title;
        }
        return name + ".html";
    }

    [GeneratedRegex(@"^#[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*\r?$", RegexOptions.Multiline)]
    private static partial Regex Title();

    [GeneratedRegex(@"\s+")]
    private static partial Regex Spaces();

    public static async Task<string> CreateAsync(string template, string path, string source, string? macros)
    {
        List<SavedDocument> documents = await CollectAsync(path, source);
        string json = JsonSerializer.Serialize(new { macros, documents }, Options);
        int start = template.IndexOf(Placeholder, StringComparison.Ordinal);
        if (start < 0) throw new InvalidOperationException("The page template has no place for the documents.");
        return string.Concat(template.AsSpan(0, start), json, template.AsSpan(start + Placeholder.Length));
    }

    /// <summary>
    /// The document and those it links to in its folder. Every link in the text is followed, wherever it
    /// stands; a linked document that cannot be read is left out, and its links become plain text.
    /// </summary>
    internal static async Task<List<SavedDocument>> CollectAsync(string path, string source)
    {
        string folder = Path.GetDirectoryName(path)!;
        string PathInPage(string file) => Path.GetRelativePath(folder, file).Replace(Path.DirectorySeparatorChar, '/');
        var documents = new List<SavedDocument>();
        var works = new List<List<string>?>();
        var known = new HashSet<string>(StringComparer.OrdinalIgnoreCase) { path };
        var pending = new Queue<(string Path, string? Source)>();
        pending.Enqueue((path, source));

        while (pending.TryDequeue(out (string Path, string? Source) next))
        {
            string text;
            try
            {
                text = next.Source ?? await DocumentFile.ReadTextAsync(next.Path);
            }
            catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
            {
                continue;
            }

            bool isYaml = MarkdownPaths.IsYaml(next.Path);
            DocumentInputs? inputs = isYaml ? null : DocumentInputs.Load(next.Path, text);
            Dictionary<string, string>? links = isYaml ? DocumentReferences.Resolve(next.Path, text) : null;
            documents.Add(new SavedDocument(
                PathInPage(next.Path),
                Path.GetFileName(next.Path),
                text,
                links,
                inputs?.ToMessage()));
            works.Add(RelatedDocuments.Load(next.Path, text)?.Documents.Select(document => PathInPage(document.Path)).ToList());

            IEnumerable<string?> targets = MarkdownPaths.LinksIn(next.Path, text).Concat(
                links?.Values.Select(href => MarkdownPaths.ResolveLink(next.Path, href)) ?? []);
            foreach (InputFile file in inputs?.Files ?? [])
            {
                if (inputs!.TryResolve(file.Id, out string filePath)) targets = targets.Concat(MarkdownPaths.LinksIn(filePath, file.Source));
            }
            foreach (string? target in targets)
            {
                if (target is not null && MarkdownPaths.IsWithin(folder, target) && File.Exists(target) && known.Add(target))
                {
                    pending.Enqueue((target, null));
                }
            }
        }

        // Only what the page holds anyway: saving a chapter must not give away the rest of the work.
        HashSet<string> inPage = [.. documents.Select(document => document.Path)];
        return [.. documents.Zip(works, (document, work) => document with { Related = work?.Where(inPage.Contains).ToList() })];
    }
}
