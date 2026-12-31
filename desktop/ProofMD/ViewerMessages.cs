using System.Text.Json;
using System.Text.Json.Serialization;

namespace ProofMD;

/// <summary>A reading position: the first visible source line and its offset, with a pixel fallback.</summary>
internal readonly record struct DocumentPosition(int? SourceLine, double Offset, double ScrollY)
{
    private const double MaximumCoordinate = 100_000_000;

    [JsonIgnore]
    public bool IsValid =>
        SourceLine is null or >= 1 &&
        IsCoordinate(Offset) &&
        IsCoordinate(ScrollY) &&
        ScrollY >= 0;

    private static bool IsCoordinate(double value) =>
        double.IsFinite(value) && Math.Abs(value) <= MaximumCoordinate;
}

internal readonly record struct DocumentHistoryEntry(string Path, DocumentPosition? Position);

/// <summary>The reader's selection; a part without a file lies in the open document itself.</summary>
/// <param name="PartialFormulas">Formulas selected only in part, as displayed, with that part marked.</param>
internal sealed record SelectionData(
    string? Text, bool Unsaved, List<SelectionLines>? Parts, List<string>? PartialFormulas = null);

/// <summary>A reference by number, such as "Theorem 2.4", for the viewer to find in the document it opens.</summary>
internal sealed record StatementReference(string? Kind, string? Number);

internal readonly record struct SelectionLines(string? File, int StartLine, int EndLine);

/// <summary>Any message the viewer page posts; each type uses a subset of the fields.</summary>
internal sealed class ViewerMessage
{
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web);

    public string? Type { get; init; }
    public string? Href { get; init; }
    public string? SourceDocument { get; init; }
    public DocumentPosition? Position { get; init; }
    public StatementReference? Reference { get; init; }
    public int? ContextId { get; init; }
    public string? Source { get; init; }
    public int? Revision { get; init; }
    public bool? Open { get; init; }
    public SelectionData? Selection { get; init; }

    public DocumentPosition? ValidPosition => Position is { IsValid: true } position ? position : null;

    public static ViewerMessage? Parse(string json)
    {
        try
        {
            return JsonSerializer.Deserialize<ViewerMessage>(json, Options);
        }
        catch (JsonException)
        {
            return null;
        }
    }

    public static string Serialize(object message) => JsonSerializer.Serialize(message, Options);
}
