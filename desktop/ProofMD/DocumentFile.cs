using System.Text;

namespace ProofMD;

/// <summary>Reads Markdown documents and saves edited text back in the file's own conventions.</summary>
internal static class DocumentFile
{
    private static readonly byte[] Utf8Bom = [0xEF, 0xBB, 0xBF];

    public static async Task<string> ReadTextAsync(string path)
    {
        await using var stream = new FileStream(
            path,
            FileMode.Open,
            FileAccess.Read,
            FileShare.ReadWrite | FileShare.Delete,
            bufferSize: 4096,
            FileOptions.Asynchronous | FileOptions.SequentialScan);
        using var reader = new StreamReader(stream, detectEncodingFromByteOrderMarks: true);
        return await reader.ReadToEndAsync();
    }

    /// <summary>
    /// Gives edited text the line endings of the text it replaces. The editor always
    /// produces LF; a document that used CRLF keeps CRLF.
    /// </summary>
    public static string MatchLineEndings(string edited, string? original)
    {
        string lf = edited.Replace("\r\n", "\n");
        return original?.Contains("\r\n") == true ? lf.Replace("\n", "\r\n") : lf;
    }

    /// <summary>
    /// Writes UTF-8 to a temporary file beside the document, then moves it over the
    /// document, so a failed write never leaves it truncated. A UTF-8 byte order mark
    /// is kept if the document had one.
    /// </summary>
    public static async Task WriteTextAsync(string path, string text)
    {
        bool bom = HasUtf8Bom(path);
        string temporary = Path.Combine(
            Path.GetDirectoryName(path)!,
            $".{Path.GetFileName(path)}.{Guid.NewGuid():N}.proofmd-save");
        try
        {
            await File.WriteAllTextAsync(temporary, text, new UTF8Encoding(bom));
            File.Move(temporary, path, overwrite: true);
        }
        finally
        {
            if (File.Exists(temporary)) File.Delete(temporary);
        }
    }

    private static bool HasUtf8Bom(string path)
    {
        try
        {
            using var stream = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete);
            Span<byte> start = stackalloc byte[3];
            return stream.ReadAtLeast(start, 3, throwOnEndOfStream: false) == 3 && start.SequenceEqual(Utf8Bom);
        }
        catch (Exception exception) when (exception is FileNotFoundException or DirectoryNotFoundException)
        {
            return false;
        }
    }
}
