param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

$AppRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$AppName = 'IT Desk'
$EnvFile = Join-Path $AppRoot '.env'
$StateFile = Join-Path $AppRoot 'update-state.json'
$LogDir = Join-Path $AppRoot 'data\logs'
$StdOutLog = Join-Path $LogDir 'app.out.log'
$StdErrLog = Join-Path $LogDir 'app.err.log'
$PidFile = Join-Path $AppRoot 'data\app.pid'
$RunKey = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
$RunValueName = 'ITDeskManager'

function Ensure-Dir([string]$Path) {
    if (-not (Test-Path -LiteralPath $Path)) {
        New-Item -ItemType Directory -Force -Path $Path | Out-Null
    }
}

function Read-DotEnv([string]$Path) {
    $map = @{}
    if (-not (Test-Path -LiteralPath $Path)) { return $map }
    foreach ($line in Get-Content -LiteralPath $Path -Encoding UTF8) {
        $t = $line.Trim()
        if (-not $t -or $t.StartsWith('#')) { continue }
        $idx = $t.IndexOf('=')
        if ($idx -lt 1) { continue }
        $key = $t.Substring(0, $idx).Trim()
        $val = $t.Substring($idx + 1)
        $map[$key] = $val
    }
    return $map
}

function Get-EnvValue([hashtable]$Map, [string]$Name, [string]$Default) {
    if ($Map.ContainsKey($Name) -and $null -ne $Map[$Name] -and "$($Map[$Name])".Trim() -ne '') {
        return "$($Map[$Name])".Trim()
    }
    $fromEnv = [Environment]::GetEnvironmentVariable($Name, 'Process')
    if ($fromEnv) { return "$fromEnv".Trim() }
    return $Default
}

function Save-LocalState([hashtable]$Obj) {
    Ensure-Dir (Split-Path -Parent $StateFile)
    $Obj | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $StateFile -Encoding UTF8
}

function Load-LocalState() {
    if (-not (Test-Path -LiteralPath $StateFile)) { return @{} }
    try {
        $raw = Get-Content -LiteralPath $StateFile -Raw -Encoding UTF8
        if (-not $raw) { return @{} }
        $obj = $raw | ConvertFrom-Json
        $ht = @{}
        foreach ($p in $obj.PSObject.Properties) { $ht[$p.Name] = $p.Value }
        return $ht
    } catch { return @{} }
}

function Get-DashboardUrl() {
    $envMap = Read-DotEnv $EnvFile
    $port = Get-EnvValue $envMap 'PORT' '3000'
    return "http://localhost:$port"
}

function Test-Health() {
    try {
        $url = (Get-DashboardUrl) + '/healthz'
        $r = Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 3
        return ($r.StatusCode -eq 200)
    } catch {
        return $false
    }
}

function Get-AppProcess() {
    if (-not (Test-Path -LiteralPath $PidFile)) { return $null }
    try {
        $pidText = (Get-Content -LiteralPath $PidFile -Raw -Encoding UTF8).Trim()
        if (-not $pidText) { return $null }
        $procId = [int]$pidText
        $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
        if ($null -eq $p) { return $null }
        return $p
    } catch { return $null }
}

function Stop-AppProcess() {
    $p = Get-AppProcess
    if ($null -ne $p) {
        try { & taskkill.exe /PID $p.Id /T /F | Out-Null } catch {
            try { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } catch {}
        }
    }
    # Also stop orphan node processes started from this app root by launch.mjs
    try {
        $procs = Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue
        foreach ($proc in $procs) {
            $cmd = "$($proc.CommandLine)"
            if ($cmd -like '*scripts\launch.mjs*' -and $cmd -notlike '*manager*') {
                try { & taskkill.exe /PID $proc.ProcessId /T /F | Out-Null } catch {}
            }
        }
    } catch {}
    if (Test-Path -LiteralPath $PidFile) { Remove-Item -LiteralPath $PidFile -Force -ErrorAction SilentlyContinue }
}

function Start-AppProcess() {
    Ensure-Dir $LogDir
    $node = (Get-Command node.exe -ErrorAction SilentlyContinue).Source
    if (-not $node) { throw 'Node.js не найден. Установите Node.js 22+.' }

    # Rotate logs lightly
    try {
        if ((Test-Path $StdOutLog) -and ((Get-Item $StdOutLog).Length -gt 5MB)) { Remove-Item $StdOutLog -Force -ErrorAction SilentlyContinue }
        if ((Test-Path $StdErrLog) -and ((Get-Item $StdErrLog).Length -gt 5MB)) { Remove-Item $StdErrLog -Force -ErrorAction SilentlyContinue }
    } catch {}

    $argLine = 'scripts/launch.mjs'
    $p = Start-Process -FilePath $node -ArgumentList $argLine -WorkingDirectory $AppRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput $StdOutLog -RedirectStandardError $StdErrLog
    Set-Content -LiteralPath $PidFile -Value "$($p.Id)" -Encoding ASCII
    return $p
}

function Get-AutostartEnabled() {
    try {
        $v = Get-ItemProperty -Path $RunKey -Name $RunValueName -ErrorAction SilentlyContinue
        return ($null -ne $v)
    } catch { return $false }
}

function Set-Autostart([bool]$Enabled) {
    if ($Enabled) {
        $cmd = "wscript.exe `"$AppRoot\scripts\start-manager-hidden.vbs`" --minimized"
        New-Item -Path $RunKey -Force | Out-Null
        Set-ItemProperty -Path $RunKey -Name $RunValueName -Value $cmd
    } else {
        if (Test-Path -LiteralPath $RunKey) {
            Remove-ItemProperty -Path $RunKey -Name $RunValueName -ErrorAction SilentlyContinue
        }
    }
}

function Get-GitHubHeaders([string]$Token) {
    $h = @{
        'User-Agent' = 'ITDesk-Updater'
        'Accept'     = 'application/vnd.github+json'
    }
    if ($Token) { $h['Authorization'] = "Bearer $Token" }
    return $h
}

function Get-RemoteCommit([string]$Repo, [string]$Branch, [string]$Token) {
    $url = "https://api.github.com/repos/$Repo/commits/$Branch"
    $headers = Get-GitHubHeaders $Token
    $resp = Invoke-RestMethod -Method Get -Uri $url -Headers $headers -TimeoutSec 20
    return [string]$resp.sha
}

function Invoke-UpdateCheck([bool]$DoUpdate) {
    $envMap = Read-DotEnv $EnvFile
    $repo = Get-EnvValue $envMap 'GITHUB_REPO' 'Slavo4kaMur/apt_support'
    $branch = Get-EnvValue $envMap 'GITHUB_BRANCH' 'main'
    $token = Get-EnvValue $envMap 'GITHUB_TOKEN' ''

    if (-not $repo) { return @{ ok = $false; message = 'GITHUB_REPO не задан в .env' } }

    try {
        $remote = Get-RemoteCommit $repo $branch $token
    } catch {
        return @{ ok = $false; message = "Не удалось проверить обновления: $($_.Exception.Message)" }
    }

    $state = Load-LocalState
    $local = ''
    if ($state.ContainsKey('lastSha')) { $local = [string]$state['lastSha'] }

    $remoteShort = $remote
    if ($remoteShort.Length -gt 7) { $remoteShort = $remoteShort.Substring(0,7) }

    if ($remote -eq $local -and $local -ne '') {
        return @{ ok = $true; updated = $false; hasUpdate = $false; message = "Обновлений нет.`nТекущая версия: $remoteShort"; remote = $remote }
    }

    $localShort = '(не отмечена)'
    if ($local.Length -ge 7) { $localShort = $local.Substring(0,7) }

    if (-not $DoUpdate) {
        if ($local -eq '') {
            return @{ ok = $true; updated = $false; hasUpdate = $true; message = "Доступна версия на GitHub: $remoteShort.`nЛокальная версия ещё не отмечена.`nНажмите «Обновить сейчас», чтобы скачать и зафиксировать версию."; remote = $remote }
        }
        return @{ ok = $true; updated = $false; hasUpdate = $true; message = "Доступно обновление: $localShort -> $remoteShort"; remote = $remote }
    }

    try {
        $result = Install-UpdateFromGitHub $repo $branch $token $remote
        return $result
    } catch {
        return @{ ok = $false; message = "Ошибка обновления: $($_.Exception.Message)" }
    }
}

function Install-UpdateFromGitHub([string]$Repo, [string]$Branch, [string]$Token, [string]$RemoteSha) {
    $tmp = Join-Path ([System.IO.Path]::GetTempPath()) ("itdesk-update-" + [Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Force -Path $tmp | Out-Null
    $zip = Join-Path $tmp 'repo.zip'
    $url = "https://api.github.com/repos/$Repo/zipball/$Branch"
    $headers = Get-GitHubHeaders $Token
    Invoke-WebRequest -UseBasicParsing -Uri $url -Headers $headers -OutFile $zip -TimeoutSec 120

    $extract = Join-Path $tmp 'extract'
    Expand-Archive -LiteralPath $zip -DestinationPath $extract -Force
    $rootDir = Get-ChildItem -LiteralPath $extract -Directory | Select-Object -First 1
    if ($null -eq $rootDir) { throw 'Не удалось распаковать архив обновления.' }

    # Preserve user-uploaded sounds regardless of update/source layout.
    $soundsBackup = Join-Path $tmp 'sounds-backup'
    $destSounds = Join-Path $AppRoot 'sounds'
    if (Test-Path -LiteralPath $destSounds) {
        New-Item -ItemType Directory -Force -Path $soundsBackup | Out-Null
        Get-ChildItem -LiteralPath $destSounds -File -ErrorAction SilentlyContinue |
            ForEach-Object { Copy-Item -LiteralPath $_.FullName -Destination (Join-Path $soundsBackup $_.Name) -Force }
    }

    $excludeNames = @('.env', 'data', 'sounds', 'node_modules', '.git', 'update-state.json', 'logs')
    $items = Get-ChildItem -LiteralPath $rootDir.FullName -Force
    foreach ($item in $items) {
        if ($excludeNames -contains $item.Name) { continue }
        $dest = Join-Path $AppRoot $item.Name
        if ($item.PSIsContainer) {
            if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Recurse -Force -ErrorAction SilentlyContinue }
            Copy-Item -LiteralPath $item.FullName -Destination $dest -Recurse -Force
        } else {
            Copy-Item -LiteralPath $item.FullName -Destination $dest -Force
        }
    }

    # Merge sounds back (never delete existing user files). Also restores files if an old updater replaced the folder.
    Ensure-Dir $destSounds
    $srcSounds = Join-Path $rootDir.FullName 'sounds'
    if (Test-Path -LiteralPath $srcSounds) {
        Get-ChildItem -LiteralPath $srcSounds -File -ErrorAction SilentlyContinue | ForEach-Object {
            $target = Join-Path $destSounds $_.Name
            if (-not (Test-Path -LiteralPath $target)) { Copy-Item -LiteralPath $_.FullName -Destination $target -Force }
        }
    }
    if (Test-Path -LiteralPath $soundsBackup) {
        Get-ChildItem -LiteralPath $soundsBackup -File -ErrorAction SilentlyContinue | ForEach-Object {
            $target = Join-Path $destSounds $_.Name
            if (-not (Test-Path -LiteralPath $target)) { Copy-Item -LiteralPath $_.FullName -Destination $target -Force }
        }
    }

    $npm = (Get-Command npm.cmd -ErrorAction SilentlyContinue).Source
    if (-not $npm) { $npm = (Get-Command npm -ErrorAction SilentlyContinue).Source }
    if ($npm) {
        $p = Start-Process -FilePath $npm -ArgumentList 'install --no-audit --no-fund' -WorkingDirectory $AppRoot -WindowStyle Hidden -PassThru -Wait
        if ($p.ExitCode -ne 0) { throw "npm install завершился с кодом $($p.ExitCode)" }
    }

    Save-LocalState @{ lastSha = $RemoteSha; updatedAt = (Get-Date).ToString('o'); repo = $Repo; branch = $Branch }

    try { Remove-Item -LiteralPath $tmp -Recurse -Force -ErrorAction SilentlyContinue } catch {}
    return @{ ok = $true; updated = $true; message = "Обновление установлено: $($RemoteSha.Substring(0,7))"; remote = $RemoteSha }
}
