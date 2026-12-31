using System.Diagnostics;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace ProofMD;

internal sealed class MainForm : Form
{
    private const string ViewerEntryUri = "https://proofmd.example/index.html";
    private const int ReloadDebounceMilliseconds = 250;
    private const int ViewerStartTimeoutMilliseconds = 8000;
    private static readonly HashSet<string> ContextMenuItems = ["undo", "redo", "cut", "copy", "paste", "selectAll", "print"];
    private static readonly string ViewerDirectory = Path.Combine(AppContext.BaseDirectory, "Viewer");
    private const int WsExToolWindow = 0x00000080;
    private const int WsExNoActivate = 0x08000000;

    // Set by the end-to-end test: the window opens beyond every monitor, without a taskbar
    // button, without taking focus, and without saving its placement.
    private static readonly bool Offscreen = Environment.GetEnvironmentVariable("PROOFMD_OFFSCREEN") == "1";

    private readonly WebView2 _webView;
    private readonly ViewerSession _session;
    private readonly System.Windows.Forms.Timer _reloadTimer = new() { Interval = ReloadDebounceMilliseconds };
    private readonly System.Windows.Forms.Timer _viewerStartTimer = new() { Interval = ViewerStartTimeoutMilliseconds };
    private DocumentWatcher? _watcher;
    private FileSystemWatcher? _macrosWatcher;
    private bool _viewerLoaded;
    private bool _windowRevealed;
    private bool _closeConfirmed;
    private Rectangle? _boundsBeforeEditor;

    public MainForm(string? markdownPath)
    {
        Text = "ProofMD";
        MinimumSize = new Size(720, 540);
        BackColor = Color.FromArgb(243, 241, 236);
        ApplyAppIcon();
        // The window stays transparent until the viewer has painted its shell.
        Opacity = 0;
        if (Offscreen)
        {
            StartPosition = FormStartPosition.Manual;
            Bounds = new Rectangle(SystemInformation.VirtualScreen.Right + 200, SystemInformation.VirtualScreen.Top, 1200, 800);
        }
        else
        {
            ApplyInitialWindowState();
        }
        _webView = new WebView2 { Dock = DockStyle.Fill, DefaultBackgroundColor = BackColor };
        Controls.Add(_webView);

        _session = new ViewerSession(
            markdownPath, PostToViewer, ShowError, AskToSaveDraft, AskToOverwrite,
            UserProfile.MacrosPath, Offscreen ? null : UserProfile.SelectionPath);
        WatchMacros();
        _session.DocumentChanged += ConfigureWatcher;
        _reloadTimer.Tick += async (_, _) =>
        {
            _reloadTimer.Stop();
            await _session.ReloadAsync();
        };
        _viewerStartTimer.Tick += (_, _) =>
        {
            _viewerStartTimer.Stop();
            if (!_windowRevealed) ShowStartupError("The ProofMD viewer did not start.");
        };

        Shown += OnShown;
        FormClosing += OnFormClosing;
    }

    private async void OnShown(object? sender, EventArgs eventArgs)
    {
        try
        {
            await InitializeViewerAsync();
        }
        catch (WebView2RuntimeNotFoundException)
        {
            ShowStartupError("Microsoft Edge WebView2 Runtime is required. Install it from Microsoft, then reopen ProofMD.");
        }
        catch (Exception exception)
        {
            ShowStartupError($"ProofMD could not start.\n\n{exception.Message}");
        }
    }

    private async Task InitializeViewerAsync()
    {
        if (!File.Exists(Path.Combine(ViewerDirectory, "index.html")))
        {
            throw new InvalidOperationException("The installed ProofMD viewer files were not found.");
        }

        // Off screen, WebView2 would treat the window as hidden and stop painting. Its own
        // profile keeps tests away from the user's settings and from a running ProofMD,
        // which WebView2 would refuse to share a profile with under different options.
        var options = new CoreWebView2EnvironmentOptions(
            Offscreen ? "--disable-features=CalculateNativeWinOcclusion" : null);
        CoreWebView2Environment environment = await CoreWebView2Environment.CreateAsync(
            browserExecutableFolder: null,
            userDataFolder: Offscreen
                ? Path.Combine(Path.GetTempPath(), "ProofMD-offscreen", "WebView2")
                : Path.Combine(UserProfile.DirectoryPath, "WebView2"),
            options);
        await _webView.EnsureCoreWebView2Async(environment);
        CoreWebView2 core = _webView.CoreWebView2;

        core.Settings.AreDevToolsEnabled = false;
        core.Settings.AreDefaultScriptDialogsEnabled = false;
        core.Settings.IsStatusBarEnabled = false;
        core.PermissionRequested += (_, eventArgs) => eventArgs.State = CoreWebView2PermissionState.Deny;
        core.NavigationStarting += OnNavigationStarting;
        core.NewWindowRequested += (_, eventArgs) =>
        {
            eventArgs.Handled = true;
            OpenExternally(eventArgs.Uri);
        };
        core.ContextMenuRequested += (_, eventArgs) =>
        {
            IList<CoreWebView2ContextMenuItem> items = eventArgs.MenuItems;
            for (int index = items.Count - 1; index >= 0; index--)
            {
                if (!ContextMenuItems.Contains(items[index].Name)) items.RemoveAt(index);
            }
        };
        core.NavigationCompleted += OnNavigationCompleted;
        core.DocumentTitleChanged += (_, _) =>
        {
            if (!string.IsNullOrWhiteSpace(core.DocumentTitle)) Text = core.DocumentTitle;
        };
        core.WebMessageReceived += OnWebMessageReceived;

        core.SetVirtualHostNameToFolderMapping(
            new Uri(ViewerEntryUri).Host,
            ViewerDirectory,
            CoreWebView2HostResourceAccessKind.DenyCors);
        core.Navigate(ViewerEntryUri);
    }

    private void OnNavigationStarting(object? sender, CoreWebView2NavigationStartingEventArgs eventArgs)
    {
        bool isReloadOrHistory = eventArgs.NavigationKind is
            CoreWebView2NavigationKind.Reload or CoreWebView2NavigationKind.BackOrForward;
        switch (NavigationPolicy.Decide(eventArgs.Uri, ViewerEntryUri, isReloadOrHistory))
        {
            case NavigationDecision.Allow:
                return;
            case NavigationDecision.OpenExternally:
                eventArgs.Cancel = true;
                OpenExternally(eventArgs.Uri);
                return;
            default:
                eventArgs.Cancel = true;
                return;
        }
    }

    private void OnNavigationCompleted(object? sender, CoreWebView2NavigationCompletedEventArgs eventArgs)
    {
        // Later navigations are only ever cancelled ones; the viewer page stays loaded.
        if (_viewerLoaded) return;
        _viewerLoaded = true;
        if (!eventArgs.IsSuccess)
        {
            ShowStartupError("The ProofMD viewer could not be loaded.");
            return;
        }
        _viewerStartTimer.Start();
    }

    private void OnWebMessageReceived(object? sender, CoreWebView2WebMessageReceivedEventArgs eventArgs)
    {
        ViewerMessage? message = ViewerMessage.Parse(eventArgs.WebMessageAsJson);
        if (message is null) return;

        // Dropped files are only accessible while this event is being handled.
        string? droppedPath = message.Type == "open-dropped-file" &&
            eventArgs.AdditionalObjects is [CoreWebView2File file]
                ? file.Path
                : null;

        // Handle the message after WebView2's callback returns: dialogs and message boxes
        // must not run a nested message loop inside it.
        BeginInvoke(async () =>
        {
            try
            {
                await HandleMessageAsync(message, droppedPath);
            }
            catch (Exception exception)
            {
                Trace.TraceError("ProofMD could not handle {0}: {1}", message.Type, exception);
            }
        });
    }

    private async Task HandleMessageAsync(ViewerMessage message, string? droppedPath)
    {
        switch (message.Type)
        {
            case "viewer-shell-painted":
                RevealWindow();
                PostToViewer(new { type = "host-window-visible" });
                break;
            case "viewer-window-painted":
                await _session.ViewerReadyAsync();
                break;
            case "open-file-dialog":
                if (ChooseDocumentFile() is string chosenPath) await _session.OpenAsync(chosenPath);
                break;
            case "open-dropped-file":
                if (droppedPath is not null && MarkdownPaths.IsDocument(droppedPath))
                {
                    await _session.OpenAsync(droppedPath);
                }
                break;
            case "open-markdown-link":
                await _session.OpenLinkAsync(
                    message.Href, message.SourceDocument, message.ValidPosition, message.Reference);
                break;
            case "open-external-link":
                if (message.Href is not null) OpenExternally(message.Href);
                break;
            case "go-back":
                await _session.GoBackAsync();
                break;
            case "editor-draft":
                _session.UpdateDraft(message.ContextId, message.Source, message.Revision);
                break;
            case "selection-changed":
                _session.UpdateSelection(message.ContextId, message.Selection);
                break;
            case "save-document":
                await _session.SaveAsync(message.ContextId, message.Source, message.Revision);
                break;
            case "close-editor":
                await _session.CloseEditorAsync(message.ContextId);
                break;
            case "editor-visibility":
                if (message.Open is bool open) SetEditorWidth(open);
                break;
            case "save-html":
                if (ChooseHtmlFile() is string htmlPath)
                {
                    await _session.SaveHtmlAsync(Path.Combine(ViewerDirectory, "saved-page.html"), htmlPath);
                }
                break;
            case "open-macros-file":
                OpenMacrosFile();
                break;
        }
    }

    /// <summary>
    /// Widens the window by its page width while the editor is open, so the document keeps
    /// its width beside the editor, as far as the screen allows; narrows it again after.
    /// A maximized window keeps its size and the two share it.
    /// </summary>
    private void SetEditorWidth(bool open)
    {
        if (Offscreen) return;
        if (open)
        {
            if (_boundsBeforeEditor is not null || WindowState != FormWindowState.Normal) return;
            Rectangle area = Screen.FromControl(this).WorkingArea;
            Rectangle before = Bounds;
            int width = Math.Min(before.Width + ClientSize.Width, area.Width);
            if (width <= before.Width) return;
            int left = Math.Max(area.Left, Math.Min(before.Left, area.Right - width));
            _boundsBeforeEditor = before;
            Bounds = new Rectangle(left, before.Top, width, before.Height);
        }
        else if (_boundsBeforeEditor is not null)
        {
            Rectangle bounds = BoundsWithoutEditor();
            _boundsBeforeEditor = null;
            if (WindowState == FormWindowState.Normal) Bounds = bounds;
        }
    }

    /// <summary>The window's normal bounds as they would be without the editor's extra width.</summary>
    private Rectangle BoundsWithoutEditor()
    {
        Rectangle bounds = WindowState == FormWindowState.Normal ? Bounds : RestoreBounds;
        return _boundsBeforeEditor is Rectangle before
            ? new Rectangle(before.Left, bounds.Top, before.Width, bounds.Height)
            : bounds;
    }

    private DraftChoice AskToSaveDraft(string name) =>
        MessageBox.Show(this, $"Save changes to {name}?", "ProofMD", MessageBoxButtons.YesNoCancel, MessageBoxIcon.Warning) switch
        {
            DialogResult.Yes => DraftChoice.Save,
            DialogResult.No => DraftChoice.Discard,
            _ => DraftChoice.Cancel,
        };

    private bool AskToOverwrite(string name) =>
        MessageBox.Show(
            this,
            $"{name} changed on disk after you started editing.\n\nReplace it with your version?",
            "ProofMD",
            MessageBoxButtons.YesNo,
            MessageBoxIcon.Warning,
            MessageBoxDefaultButton.Button2) == DialogResult.Yes;

    private string? ChooseDocumentFile()
    {
        using var dialog = new OpenFileDialog
        {
            CheckFileExists = true,
            Filter = "Markdown and YAML files (*.md;*.markdown;*.yaml;*.yml)|*.md;*.markdown;*.yaml;*.yml|" +
                "Markdown files (*.md;*.markdown)|*.md;*.markdown|YAML files (*.yaml;*.yml)|*.yaml;*.yml|All files (*.*)|*.*",
            Title = "Open document",
        };
        string? currentDirectory = Path.GetDirectoryName(_session.CurrentPath);
        if (currentDirectory is not null && Directory.Exists(currentDirectory))
        {
            dialog.InitialDirectory = currentDirectory;
        }
        return dialog.ShowDialog(this) == DialogResult.OK ? dialog.FileName : null;
    }

    private string? ChooseHtmlFile()
    {
        if (_session.CurrentPath is not string path || _session.SuggestedHtmlName is not string name) return null;
        using var dialog = new SaveFileDialog
        {
            AddExtension = true,
            DefaultExt = "html",
            FileName = name,
            Filter = "HTML files (*.html)|*.html",
            InitialDirectory = Path.GetDirectoryName(path),
            OverwritePrompt = true,
            Title = "Save as HTML",
        };
        return dialog.ShowDialog(this) == DialogResult.OK ? dialog.FileName : null;
    }

    private void PostToViewer(object message)
    {
        _webView.CoreWebView2.PostWebMessageAsJson(ViewerMessage.Serialize(message));
    }

    private void ShowError(string message)
    {
        BeginInvoke(() => MessageBox.Show(this, message, "ProofMD", MessageBoxButtons.OK, MessageBoxIcon.Warning));
    }

    private void ConfigureWatcher()
    {
        _watcher?.Dispose();
        _watcher = null;
        if (_session.CurrentPath is null) return;

        _watcher = new DocumentWatcher(
            _session.CurrentPath, (_session.Inputs?.Paths ?? []).Concat(_session.Related?.Paths ?? []));
        _watcher.ContentChanged += () => RestartOnUiThread(_reloadTimer);
    }

    /// <summary>A change to the macro file re-renders the open document like a change to it.</summary>
    private void WatchMacros()
    {
        try
        {
            Directory.CreateDirectory(UserProfile.DirectoryPath);
            _macrosWatcher = new FileSystemWatcher(UserProfile.DirectoryPath, Path.GetFileName(UserProfile.MacrosPath))
            {
                NotifyFilter = NotifyFilters.FileName | NotifyFilters.LastWrite | NotifyFilters.Size | NotifyFilters.CreationTime,
            };
            _macrosWatcher.Changed += (_, _) => RestartOnUiThread(_reloadTimer);
            _macrosWatcher.Created += (_, _) => RestartOnUiThread(_reloadTimer);
            _macrosWatcher.Deleted += (_, _) => RestartOnUiThread(_reloadTimer);
            _macrosWatcher.Renamed += (_, _) => RestartOnUiThread(_reloadTimer);
            _macrosWatcher.EnableRaisingEvents = true;
        }
        catch (Exception exception) when (
            exception is IOException or UnauthorizedAccessException or ArgumentException)
        {
            Trace.TraceWarning("ProofMD cannot watch its macro file: {0}", exception.Message);
        }
    }

    private const string MacrosTemplate = """
        % ProofMD math macros. Definitions here apply to every document and are
        % re-read when this file is saved. ProofMD reads \newcommand, \renewcommand,
        % \providecommand, \def, and \DeclareMathOperator; other lines are ignored.
        %
        % \newcommand{\eps}{\varepsilon}
        % \DeclareMathOperator{\supp}{supp}

        """;

    /// <summary>Opens the macro file in Notepad, creating it with examples the first time.</summary>
    private void OpenMacrosFile()
    {
        try
        {
            Directory.CreateDirectory(UserProfile.DirectoryPath);
            if (!File.Exists(UserProfile.MacrosPath)) File.WriteAllText(UserProfile.MacrosPath, MacrosTemplate);
            Process.Start(new ProcessStartInfo("notepad.exe") { ArgumentList = { UserProfile.MacrosPath } });
        }
        catch (Exception exception) when (
            exception is IOException or UnauthorizedAccessException or System.ComponentModel.Win32Exception)
        {
            ShowError($"The macro file could not be opened:\n{UserProfile.MacrosPath}\n\n{exception.Message}");
        }
    }

    private void RestartOnUiThread(System.Windows.Forms.Timer timer)
    {
        if (IsDisposed || !IsHandleCreated) return;
        try
        {
            BeginInvoke(() =>
            {
                timer.Stop();
                timer.Start();
            });
        }
        catch (InvalidOperationException)
        {
            // The window closed while the file-system event was being delivered.
        }
    }

    private void OpenExternally(string uri)
    {
        if (!NavigationPolicy.CanOpenExternally(uri, ViewerEntryUri)) return;
        try
        {
            Process.Start(new ProcessStartInfo(uri) { UseShellExecute = true });
        }
        catch (Exception exception)
        {
            Trace.TraceWarning("ProofMD could not open {0}: {1}", uri, exception.Message);
        }
    }

    private void RevealWindow()
    {
        if (_windowRevealed) return;
        _windowRevealed = true;
        _viewerStartTimer.Stop();
        Opacity = 1;
        if (!Offscreen) Activate();
    }

    private void ApplyAppIcon()
    {
        using Stream? stream = typeof(MainForm).Assembly.GetManifestResourceStream("ProofMD.AppIcon.ico");
        if (stream is null) return;
        using var embeddedIcon = new Icon(stream);
        Icon = (Icon)embeddedIcon.Clone();
    }

    private void ApplyInitialWindowState()
    {
        WindowStateData? saved = WindowStateStore.Load();
        if (saved is null || !TryRestoreSavedBounds(saved))
        {
            ApplyLargeDefaultBounds();
            return;
        }
        if (saved.Maximized) WindowState = FormWindowState.Maximized;
    }

    private bool TryRestoreSavedBounds(WindowStateData saved)
    {
        if (saved.Width < MinimumSize.Width || saved.Height < MinimumSize.Height) return false;

        var savedBounds = new Rectangle(saved.X, saved.Y, saved.Width, saved.Height);
        Screen? screen = Screen.AllScreens.FirstOrDefault(candidate =>
        {
            Rectangle visible = Rectangle.Intersect(candidate.WorkingArea, savedBounds);
            return visible.Width >= 120 && visible.Height >= 120;
        });
        if (screen is null) return false;

        Rectangle workingArea = screen.WorkingArea;
        int width = Math.Clamp(saved.Width, MinimumSize.Width, workingArea.Width);
        int height = Math.Clamp(saved.Height, MinimumSize.Height, workingArea.Height);
        StartPosition = FormStartPosition.Manual;
        Bounds = new Rectangle(
            Math.Clamp(saved.X, workingArea.Left, workingArea.Right - width),
            Math.Clamp(saved.Y, workingArea.Top, workingArea.Bottom - height),
            width,
            height);
        return true;
    }

    private void ApplyLargeDefaultBounds()
    {
        Rectangle workingArea = Screen.PrimaryScreen?.WorkingArea ?? Screen.FromPoint(Cursor.Position).WorkingArea;
        int width = Math.Min(Math.Max(MinimumSize.Width, workingArea.Width - 48), Math.Max(1120, (int)(workingArea.Width * 0.82)));
        int height = Math.Min(Math.Max(MinimumSize.Height, workingArea.Height - 48), Math.Max(760, (int)(workingArea.Height * 0.88)));
        StartPosition = FormStartPosition.Manual;
        Bounds = new Rectangle(
            workingArea.Left + (workingArea.Width - width) / 2,
            workingArea.Top + (workingArea.Height - height) / 2,
            width,
            height);
    }

    private void OnFormClosing(object? sender, FormClosingEventArgs eventArgs)
    {
        // Unsaved edits are settled first, after page messages already received have been
        // handled; the window closes again once they are.
        if (!_closeConfirmed && _viewerLoaded)
        {
            eventArgs.Cancel = true;
            BeginInvoke(async () =>
            {
                if (!await _session.ResolveDraftAsync()) return;
                _closeConfirmed = true;
                Close();
            });
            return;
        }

        _session.UpdateSelection(contextId: null, selection: null);
        _watcher?.Dispose();
        _macrosWatcher?.Dispose();
        _reloadTimer.Dispose();
        _viewerStartTimer.Dispose();
        if (Offscreen) return;
        WindowStateStore.Save(BoundsWithoutEditor(), maximized: WindowState == FormWindowState.Maximized);
    }

    protected override bool ShowWithoutActivation => Offscreen;

    protected override CreateParams CreateParams
    {
        get
        {
            CreateParams parameters = base.CreateParams;
            if (Offscreen) parameters.ExStyle |= WsExToolWindow | WsExNoActivate;
            return parameters;
        }
    }

    private void ShowStartupError(string message)
    {
        RevealWindow();
        MessageBox.Show(this, message, "ProofMD", MessageBoxButtons.OK, MessageBoxIcon.Error);
        Close();
    }
}
