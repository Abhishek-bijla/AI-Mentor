[CmdletBinding()]
param([switch]$SetupWorker, [switch]$Voice)

$ErrorActionPreference = 'Stop'
$mutex = [Threading.Mutex]::new($false, 'Local\MentorOS.Desktop')
$locked = $false
$transcribing = $false
$root = Split-Path $PSScriptRoot -Parent
$logPath = Join-Path $root 'setup.log'
try {
    $release = Join-Path $PSScriptRoot 'windows-release.ps1'
    if ($SetupWorker) {
        Start-Transcript -Path $logPath -Force | Out-Null
        $transcribing = $true
        $uvDirectories = @("$env:USERPROFILE\.local\bin", "$env:LOCALAPPDATA\Microsoft\WinGet\Links")
        $env:Path = ($uvDirectories -join ';') + ';' + $env:Path
        if (-not (Get-Command uv.exe -ErrorAction SilentlyContinue)) {
            if (-not (Get-Command winget.exe -ErrorAction SilentlyContinue)) {
                throw 'Install uv from https://docs.astral.sh/uv/ and run MentorOS Setup again.'
            }
            winget.exe install --id astral-sh.uv -e --source winget --scope user --silent --accept-source-agreements --accept-package-agreements --disable-interactivity
            if ($LASTEXITCODE -ne 0) { throw 'WinGet could not install uv.' }
        }
        & $release -Install -InstallOllama -ReuseModel -Voice:$Voice -ExpressiveVoice:$Voice
    } else {
        try { $locked = $mutex.WaitOne(0) }
        catch [Threading.AbandonedMutexException] { $locked = $true }
        if (-not $locked) { throw 'MentorOS is already open or setup is in progress.' }

        $configPath = Join-Path $root 'installer.ini'
        $voiceRequested = (Get-Content -LiteralPath $configPath) -contains 'Voice=1'
        $readyPath = Join-Path $root 'runtime-ready.txt'
        $releaseId = Get-Content -LiteralPath (Join-Path $root 'RELEASE.txt') -TotalCount 1
        $readyId = "$releaseId; Voice=$voiceRequested"
        if (-not (Test-Path -LiteralPath $readyPath) -or
            (Get-Content -LiteralPath $readyPath -TotalCount 1) -ne $readyId -or
            -not (Test-Path -LiteralPath (Join-Path $root '.venv\Scripts\python.exe'))) {
            Add-Type -AssemblyName System.Windows.Forms, System.Drawing
            $form = [Windows.Forms.Form]::new()
            $form.Text = 'MentorOS Setup'
            $form.ClientSize = [Drawing.Size]::new(460, 108)
            $form.StartPosition = 'CenterScreen'
            $form.FormBorderStyle = 'FixedDialog'
            $form.ControlBox = $false
            $label = [Windows.Forms.Label]::new()
            $label.Text = 'Preparing the offline tutor. First-time downloads may take a while.'
            $label.SetBounds(16, 16, 428, 36)
            $progress = [Windows.Forms.ProgressBar]::new()
            $progress.Style = 'Marquee'
            $progress.SetBounds(16, 63, 428, 20)
            $form.Controls.AddRange(@($label, $progress))
            $arguments = @('-NoProfile', '-WindowStyle Hidden', '-ExecutionPolicy RemoteSigned',
                ('-File "{0}"' -f $PSCommandPath), '-SetupWorker')
            if ($voiceRequested) { $arguments += '-Voice' }
            try {
                $form.Show()
                $worker = Start-Process -FilePath (Join-Path $PSHOME 'powershell.exe') -ArgumentList $arguments -WindowStyle Hidden -PassThru
                $null = $worker.Handle
                while (-not $worker.WaitForExit(150)) { [Windows.Forms.Application]::DoEvents() }
                if ($worker.ExitCode -ne 0) { throw "MentorOS setup could not finish. Review $logPath and reopen MentorOS to retry." }
                Set-Content -LiteralPath $readyPath -Value $readyId -Encoding UTF8
            } finally {
                $form.Dispose()
            }
        }
        & $release -AppWindow -Port 8766
    }
    if ($LASTEXITCODE -ne 0) { throw "MentorOS exited with code $LASTEXITCODE." }
} catch {
    Write-Host $_.Exception.Message
    if (-not $SetupWorker) {
        Add-Type -AssemblyName System.Windows.Forms
        [Windows.Forms.MessageBox]::Show($_.Exception.Message, 'MentorOS',
            [Windows.Forms.MessageBoxButtons]::OK, [Windows.Forms.MessageBoxIcon]::Information) | Out-Null
    }
    exit 1
} finally {
    if ($transcribing) { Stop-Transcript | Out-Null }
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
