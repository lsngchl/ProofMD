[CmdletBinding()]
param(
    [Parameter(Mandatory = $true)][string]$ApplicationPath,
    [switch]$UseFileAssociation,
    [string[]]$Documents = @()
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$application = (Resolve-Path -LiteralPath $ApplicationPath).Path
$testId = [Guid]::NewGuid().ToString('N')
$testRoot = [IO.Path]::GetFullPath((Join-Path ([IO.Path]::GetTempPath()) "ProofMD-rendering-tests-$testId"))
$utf8 = New-Object System.Text.UTF8Encoding($false)
# Launched windows open beyond every monitor, without taking focus, and use a separate
# WebView2 profile, so the test neither disturbs the desktop nor touches user settings.
$env:PROOFMD_OFFSCREEN = '1'

function Wait-RenderedDocument($Process, [string]$DocumentPath) {
    # The viewer assigns this title only after rendering and enhancing the body.
    $expectedTitle = [IO.Path]::GetFileName($DocumentPath) + ' ' + [char]0x2014 + ' ProofMD'
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while ($timer.Elapsed.TotalSeconds -lt 20) {
        $Process.Refresh()
        if ($Process.HasExited) { throw "The app exited before rendering $DocumentPath" }
        if ($Process.MainWindowTitle -eq $expectedTitle) {
            if ($Process.Path -ne $application) { throw "Unexpected renderer executable: $($Process.Path)" }
            return
        }
        Start-Sleep -Milliseconds 100
    }
    throw "Rendering timed out for $DocumentPath. Window title: $($Process.MainWindowTitle)"
}

function Test-RenderedDocument([string]$DocumentPath) {
    $process = $null
    try {
        if ($UseFileAssociation) {
            $process = Start-Process -FilePath $DocumentPath -PassThru
        }
        else {
            $process = Start-Process -FilePath $application -ArgumentList ('"{0}"' -f $DocumentPath) -PassThru
        }
        if ($null -eq $process) { throw "Windows did not return the process opening $DocumentPath" }
        Wait-RenderedDocument $process $DocumentPath
        Write-Host "Rendered: $DocumentPath"
    }
    finally {
        if ($null -ne $process) {
            if (-not $process.HasExited) {
                [void]$process.CloseMainWindow()
                if (-not $process.WaitForExit(5000)) { $process.Kill(); $process.WaitForExit() }
            }
            $process.Dispose()
        }
    }
}

try {
    # Three windows cover what only the real app can show: the viewer starting in WebView2
    # with a document that brings in files (.md), ordinary Markdown (.markdown), and a YAML
    # document, whose layout module loads separately. Reading and watching the files is
    # covered by the desktop tests without opening windows.
    $contents = Join-Path $testRoot 'contents'
    New-Item -ItemType Directory -Path $contents -Force | Out-Null
    $inputDocument = Join-Path $testRoot 'main.md'
    [IO.File]::WriteAllText($inputDocument, "# Rendering check`n`nThe body is \(x^2\).`n`n\input[Step `$x`$]{contents/step.md}`n`n\input{contents/step.md}`n", $utf8)
    [IO.File]::WriteAllText((Join-Path $contents 'step.md'), 'A step.', $utf8)
    Test-RenderedDocument $inputDocument

    $ordinaryDocument = Join-Path $testRoot 'ordinary.markdown'
    [IO.File]::WriteAllText($ordinaryDocument, "# Ordinary`n`nPlain Markdown with `$e^{i\pi}+1=0`$.`n", $utf8)
    Test-RenderedDocument $ordinaryDocument

    $yamlDocument = Join-Path $testRoot 'topic.yaml'
    [IO.File]::WriteAllText($yamlDocument, "title: YAML check`nissues:`n  - id: A-1`n    state: open`n    question: Is `$x^2 \ge 0`$ in A-1?`n", $utf8)
    Test-RenderedDocument $yamlDocument

    foreach ($document in $Documents) {
        Test-RenderedDocument (Resolve-Path -LiteralPath $document).Path
    }
    Write-Host 'Desktop rendering tests passed.'
}
finally {
    Remove-Item Env:PROOFMD_OFFSCREEN
    $expectedRoot = [IO.Path]::GetFullPath((Join-Path ([IO.Path]::GetTempPath()) "ProofMD-rendering-tests-$testId"))
    if ($testRoot -ne $expectedRoot -or [IO.Path]::GetDirectoryName($testRoot) -ne [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')) {
        throw "Unexpected rendering test cleanup path: $testRoot"
    }
    if (Test-Path -LiteralPath $testRoot) {
        if ((Get-Item -LiteralPath $testRoot -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) {
            throw "Rendering test cleanup must not follow directory links: $testRoot"
        }
        Remove-Item -LiteralPath $testRoot -Recurse -Force
    }
}
