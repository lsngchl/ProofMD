namespace ProofMD;

/// <summary>
/// Reports changes to the open document, the files it brings in, and the other documents of its
/// work, including files that do not exist yet. Events arrive on thread-pool threads.
/// </summary>
internal sealed class DocumentWatcher : IDisposable
{
    private readonly List<FileSystemWatcher> _watchers = [];
    private readonly string[] _paths;

    public DocumentWatcher(string documentPath, IEnumerable<string>? otherPaths)
    {
        _paths = [documentPath, .. otherPaths ?? []];

        // One watcher for each folder. A folder that does not exist is seen appearing, with
        // what is in it, from the nearest one that does.
        var folders = new Dictionary<string, bool>(StringComparer.OrdinalIgnoreCase);
        foreach (string path in _paths)
        {
            string? folder = Path.GetDirectoryName(path);
            bool includeSubdirectories = false;
            while (folder is not null && !Directory.Exists(folder))
            {
                folder = Path.GetDirectoryName(folder);
                includeSubdirectories = true;
            }
            if (folder is not null) folders[folder] = includeSubdirectories || folders.GetValueOrDefault(folder);
        }
        foreach ((string folder, bool includeSubdirectories) in folders) Watch(folder, includeSubdirectories);
    }

    public event Action? ContentChanged;

    public void Dispose()
    {
        foreach (FileSystemWatcher watcher in _watchers)
        {
            watcher.EnableRaisingEvents = false;
            watcher.Dispose();
        }
        _watchers.Clear();
    }

    private void Watch(string directory, bool includeSubdirectories)
    {
        try
        {
            var watcher = new FileSystemWatcher(directory)
            {
                IncludeSubdirectories = includeSubdirectories,
                NotifyFilter = NotifyFilters.FileName |
                    NotifyFilters.DirectoryName |
                    NotifyFilters.LastWrite |
                    NotifyFilters.Size |
                    NotifyFilters.CreationTime,
            };
            watcher.Changed += OnChanged;
            watcher.Created += OnChanged;
            watcher.Deleted += OnChanged;
            watcher.Renamed += OnChanged;
            // A buffer overflow loses events, so assume the document changed.
            watcher.Error += (_, _) => ContentChanged?.Invoke();
            watcher.EnableRaisingEvents = true;
            _watchers.Add(watcher);
        }
        catch (Exception exception) when (
            exception is ArgumentException or IOException or UnauthorizedAccessException or PlatformNotSupportedException)
        {
            // Some locations cannot be watched; the document still opens without live reload.
        }
    }

    private void OnChanged(object sender, FileSystemEventArgs eventArgs)
    {
        string? oldPath = (eventArgs as RenamedEventArgs)?.OldFullPath;
        if (AffectsContent(eventArgs.FullPath) || (oldPath is not null && AffectsContent(oldPath)))
        {
            ContentChanged?.Invoke();
        }
    }

    /// <summary>Whether the change is to a watched file or to a folder that holds one.</summary>
    private bool AffectsContent(string path) => _paths.Any(watched => MarkdownPaths.IsWithin(path, watched));
}
