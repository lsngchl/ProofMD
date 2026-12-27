namespace ProofMD;

internal static class UserProfile
{
    public static string DirectoryPath { get; } = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "ProofMD");

    /// <summary>LaTeX macro definitions that apply to every document.</summary>
    public static string MacrosPath { get; } = Path.Combine(DirectoryPath, "macros.tex");

    /// <summary>What the reader has selected, for other programs (see SelectionFile).</summary>
    public static string SelectionPath { get; } = Path.Combine(DirectoryPath, "selection.json");
}
