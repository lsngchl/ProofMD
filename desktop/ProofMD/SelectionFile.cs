using System.Diagnostics;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;

namespace ProofMD;

/// <summary>Source lines of one file that the reader's selection touches.</summary>
internal readonly record struct SelectionPart(string Path, int StartLine, int EndLine);

/// <summary>
/// Keeps what is selected in this window in a file, so that other programs can tell which
/// place the reader points at. The file exists only while something is selected. With
/// several windows it holds the latest selection, and a window removes only its own.
/// </summary>
internal sealed class SelectionFile(string path)
{
    private static readonly JsonSerializerOptions Options = new(JsonSerializerDefaults.Web)
    {
        WriteIndented = true,
        // Keeps Korean text and formulas readable; the file is never part of a web page.
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private string? _written;

    /// <param name="unsaved">The lines are those of editor text that is not saved yet.</param>
    /// <param name="partialFormulas">Formulas selected only in part, as displayed, with that part marked.</param>
    public void Write(
        string document, bool unsaved, string text, IReadOnlyList<SelectionPart> parts,
        IReadOnlyList<string> partialFormulas)
    {
        string content = JsonSerializer.Serialize(
            new { time = DateTimeOffset.Now, document, unsaved, text, partialFormulas, parts }, Options);
        string temporary = $"{path}.{Environment.ProcessId}.tmp";
        try
        {
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllText(temporary, content, new UTF8Encoding(encoderShouldEmitUTF8Identifier: false));
            File.Move(temporary, path, overwrite: true);
            _written = content;
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
            Trace.TraceWarning("ProofMD could not record the selection: {0}", exception.Message);
        }
    }

    public void Clear()
    {
        if (_written is null) return;
        try
        {
            if (File.Exists(path) && File.ReadAllText(path) == _written) File.Delete(path);
            _written = null;
        }
        catch (Exception exception) when (exception is IOException or UnauthorizedAccessException)
        {
            Trace.TraceWarning("ProofMD could not remove the recorded selection: {0}", exception.Message);
        }
    }
}
