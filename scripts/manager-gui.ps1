param()

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

. (Join-Path $PSScriptRoot 'manager.ps1')

$script:CurrentProcess = $null

function Write-UiLog([string]$Text) {
    if ($script:txtLog) {
        $ts = (Get-Date).ToString('HH:mm:ss')
        $script:txtLog.AppendText("[$ts] $Text`r`n")
        $script:txtLog.SelectionStart = $script:txtLog.TextLength
        $script:txtLog.ScrollToCaret()
    }
}

function Refresh-StatusUi() {
    $healthy = Test-Health
    $proc = Get-AppProcess
    $running = ($null -ne $proc) -or $healthy

    if ($running -and $healthy) {
        $script:lblStatusValue.Text = 'Работает'
        $script:lblStatusValue.ForeColor = [System.Drawing.Color]::FromArgb(46, 160, 92)
        $script:notifyIcon.Text = 'IT Desk: работает'
        $script:btnStart.Enabled = $false
        $script:btnStop.Enabled = $true
    } elseif ($running -and -not $healthy) {
        $script:lblStatusValue.Text = 'Запускается / нет ответа'
        $script:lblStatusValue.ForeColor = [System.Drawing.Color]::DarkOrange
        $script:notifyIcon.Text = 'IT Desk: запускается'
        $script:btnStart.Enabled = $false
        $script:btnStop.Enabled = $true
    } else {
        $script:lblStatusValue.Text = 'Остановлено'
        $script:lblStatusValue.ForeColor = [System.Drawing.Color]::FromArgb(190, 60, 60)
        $script:notifyIcon.Text = 'IT Desk: остановлено'
        $script:btnStart.Enabled = $true
        $script:btnStop.Enabled = $false
    }

    $script:lblUrlValue.Text = Get-DashboardUrl
    $script:chkAutostart.Checked = Get-AutostartEnabled

    $state = Load-LocalState
    if ($state.ContainsKey('lastSha') -and $state['lastSha']) {
        $sha = [string]$state['lastSha']
        $short = if ($sha.Length -gt 7) { $sha.Substring(0,7) } else { $sha }
        $when = ''
        if ($state.ContainsKey('updatedAt') -and $state['updatedAt']) { $when = " ($([string]$state['updatedAt']))" }
        $script:lblVersionValue.Text = $short + $when
    } else {
        $script:lblVersionValue.Text = 'не отмечена'
    }
}

function Do-Start() {
    try {
        if (Test-Health) {
            Write-UiLog 'Сервис уже работает.'
            Refresh-StatusUi
            return
        }
        Write-UiLog 'Запуск сервиса...'
        $script:CurrentProcess = Start-AppProcess
        Start-Sleep -Milliseconds 800
        Refresh-StatusUi
        Write-UiLog 'Команда запуска отправлена.'
    } catch {
        Write-UiLog "Ошибка запуска: $($_.Exception.Message)"
        [System.Windows.Forms.MessageBox]::Show("Ошибка запуска:`n$($_.Exception.Message)", $AppName, 'OK', 'Error') | Out-Null
    }
}

function Do-Stop() {
    try {
        Write-UiLog 'Остановка сервиса...'
        Stop-AppProcess
        $script:CurrentProcess = $null
        Start-Sleep -Milliseconds 500
        Refresh-StatusUi
        Write-UiLog 'Сервис остановлен.'
    } catch {
        Write-UiLog "Ошибка остановки: $($_.Exception.Message)"
        [System.Windows.Forms.MessageBox]::Show("Ошибка остановки:`n$($_.Exception.Message)", $AppName, 'OK', 'Error') | Out-Null
    }
}

function Do-Restart() {
    Do-Stop
    Start-Sleep -Milliseconds 300
    Do-Start
}

function Do-OpenDashboard() {
    try { Start-Process (Get-DashboardUrl) | Out-Null } catch { Write-UiLog "Не удалось открыть браузер: $($_.Exception.Message)" }
}

function Do-CheckUpdates([bool]$Install) {
    try {
        $script:btnCheckUpdates.Enabled = $false
        $script:btnInstallUpdate.Enabled = $false
        $script:lblStatusValue.Text = if ($Install) { 'Обновление...' } else { 'Проверка...' }
        $script:form.Refresh()

        if ($Install) {
            $wasRunning = (Test-Health -or ($null -ne (Get-AppProcess)))
            if ($wasRunning) {
                Write-UiLog 'Останавливаю сервис перед обновлением...'
                Stop-AppProcess
                Start-Sleep -Milliseconds 500
            }
        }

        Write-UiLog ($(if ($Install) { 'Установка обновления с GitHub...' } else { 'Проверка обновлений на GitHub...' }))
        $result = Invoke-UpdateCheck -DoUpdate:$Install

        if ($result.ok) {
            Write-UiLog $result.message
            if ($Install -and $result.updated) {
                [System.Windows.Forms.MessageBox]::Show($result.message, $AppName, 'OK', 'Information') | Out-Null
                Write-UiLog 'Запуск сервиса после обновления...'
                Start-AppProcess | Out-Null
                Start-Sleep -Milliseconds 800
            } elseif (-not $Install) {
                [System.Windows.Forms.MessageBox]::Show($result.message, $AppName, 'OK', 'Information') | Out-Null
            }
        } else {
            Write-UiLog $result.message
            [System.Windows.Forms.MessageBox]::Show($result.message, $AppName, 'OK', 'Warning') | Out-Null
            if ($Install -and -not (Test-Health)) {
                Write-UiLog 'Пробую запустить сервис после неудачного обновления...'
                try { Start-AppProcess | Out-Null } catch {}
            }
        }
    } catch {
        Write-UiLog "Ошибка обновления: $($_.Exception.Message)"
        [System.Windows.Forms.MessageBox]::Show("Ошибка:`n$($_.Exception.Message)", $AppName, 'OK', 'Error') | Out-Null
    } finally {
        $script:btnCheckUpdates.Enabled = $true
        $script:btnInstallUpdate.Enabled = $true
        Refresh-StatusUi
    }
}

# --- UI ---
$form = New-Object System.Windows.Forms.Form
$form.Text = 'IT Desk - управление'
$form.Size = New-Object System.Drawing.Size(580, 450)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.MinimizeBox = $true
$form.BackColor = [System.Drawing.Color]::FromArgb(245, 247, 250)

$fontLabel = New-Object System.Drawing.Font('Segoe UI', 9)
$fontValue = New-Object System.Drawing.Font('Segoe UI', 9, [System.Drawing.FontStyle]::Bold)
$fontTitle = New-Object System.Drawing.Font('Segoe UI', 13, [System.Drawing.FontStyle]::Bold)

$lblTitle = New-Object System.Windows.Forms.Label
$lblTitle.Text = 'IT Desk'
$lblTitle.Font = $fontTitle
$lblTitle.Location = New-Object System.Drawing.Point(20, 16)
$lblTitle.AutoSize = $true
$form.Controls.Add($lblTitle)

$lblSubtitle = New-Object System.Windows.Forms.Label
$lblSubtitle.Text = 'Боты MAX/Telegram + табло заявок'
$lblSubtitle.Font = $fontLabel
$lblSubtitle.ForeColor = [System.Drawing.Color]::FromArgb(90, 90, 90)
$lblSubtitle.Location = New-Object System.Drawing.Point(22, 44)
$lblSubtitle.AutoSize = $true
$form.Controls.Add($lblSubtitle)

$grp = New-Object System.Windows.Forms.GroupBox
$grp.Text = 'Статус'
$grp.Font = $fontLabel
$grp.Location = New-Object System.Drawing.Point(20, 75)
$grp.Size = New-Object System.Drawing.Size(525, 110)
$form.Controls.Add($grp)

$lblStatus = New-Object System.Windows.Forms.Label
$lblStatus.Text = 'Состояние:'
$lblStatus.Location = New-Object System.Drawing.Point(15, 28)
$lblStatus.AutoSize = $true
$grp.Controls.Add($lblStatus)

$lblStatusValue = New-Object System.Windows.Forms.Label
$lblStatusValue.Text = 'Остановлено'
$lblStatusValue.Font = $fontValue
$lblStatusValue.Location = New-Object System.Drawing.Point(130, 28)
$lblStatusValue.AutoSize = $true
$grp.Controls.Add($lblStatusValue)

$lblUrl = New-Object System.Windows.Forms.Label
$lblUrl.Text = 'Табло:'
$lblUrl.Location = New-Object System.Drawing.Point(15, 52)
$lblUrl.AutoSize = $true
$grp.Controls.Add($lblUrl)

$lblUrlValue = New-Object System.Windows.Forms.LinkLabel
$lblUrlValue.Text = Get-DashboardUrl
$lblUrlValue.Location = New-Object System.Drawing.Point(130, 52)
$lblUrlValue.AutoSize = $true
$lblUrlValue.add_LinkClicked({ Do-OpenDashboard })
$grp.Controls.Add($lblUrlValue)

$lblVersion = New-Object System.Windows.Forms.Label
$lblVersion.Text = 'Версия (GitHub):'
$lblVersion.Location = New-Object System.Drawing.Point(15, 76)
$lblVersion.AutoSize = $true
$grp.Controls.Add($lblVersion)

$lblVersionValue = New-Object System.Windows.Forms.Label
$lblVersionValue.Text = 'не отмечена'
$lblVersionValue.Font = $fontValue
$lblVersionValue.Location = New-Object System.Drawing.Point(130, 76)
$lblVersionValue.Size = New-Object System.Drawing.Size(380, 20)
$grp.Controls.Add($lblVersionValue)

$btnStart = New-Object System.Windows.Forms.Button
$btnStart.Text = 'Запустить'
$btnStart.Location = New-Object System.Drawing.Point(20, 200)
$btnStart.Size = New-Object System.Drawing.Size(95, 32)
$btnStart.add_Click({ Do-Start })
$form.Controls.Add($btnStart)

$btnStop = New-Object System.Windows.Forms.Button
$btnStop.Text = 'Остановить'
$btnStop.Location = New-Object System.Drawing.Point(122, 200)
$btnStop.Size = New-Object System.Drawing.Size(95, 32)
$btnStop.add_Click({ Do-Stop })
$form.Controls.Add($btnStop)

$btnRestart = New-Object System.Windows.Forms.Button
$btnRestart.Text = 'Перезапуск'
$btnRestart.Location = New-Object System.Drawing.Point(224, 200)
$btnRestart.Size = New-Object System.Drawing.Size(95, 32)
$btnRestart.add_Click({ Do-Restart })
$form.Controls.Add($btnRestart)

$btnOpen = New-Object System.Windows.Forms.Button
$btnOpen.Text = 'Открыть табло'
$btnOpen.Location = New-Object System.Drawing.Point(326, 200)
$btnOpen.Size = New-Object System.Drawing.Size(110, 32)
$btnOpen.add_Click({ Do-OpenDashboard })
$form.Controls.Add($btnOpen)

$btnLogs = New-Object System.Windows.Forms.Button
$btnLogs.Text = 'Папка логов'
$btnLogs.Location = New-Object System.Drawing.Point(443, 200)
$btnLogs.Size = New-Object System.Drawing.Size(102, 32)
$btnLogs.add_Click({ Ensure-Dir $LogDir; Start-Process explorer.exe $LogDir })
$form.Controls.Add($btnLogs)

$btnCheckUpdates = New-Object System.Windows.Forms.Button
$btnCheckUpdates.Text = 'Проверить обновления'
$btnCheckUpdates.Location = New-Object System.Drawing.Point(20, 242)
$btnCheckUpdates.Size = New-Object System.Drawing.Size(170, 32)
$btnCheckUpdates.add_Click({ Do-CheckUpdates $false })
$form.Controls.Add($btnCheckUpdates)

$btnInstallUpdate = New-Object System.Windows.Forms.Button
$btnInstallUpdate.Text = 'Обновить сейчас'
$btnInstallUpdate.Location = New-Object System.Drawing.Point(197, 242)
$btnInstallUpdate.Size = New-Object System.Drawing.Size(130, 32)
$btnInstallUpdate.add_Click({
    $confirm = [System.Windows.Forms.MessageBox]::Show(
        "Сервис будет остановлен, файлы обновятся с GitHub и сервис запустится снова.`n`nДанные (data, .env) не затрагиваются.`n`nПродолжить?",
        $AppName, 'YesNo', 'Question')
    if ($confirm -eq 'Yes') { Do-CheckUpdates $true }
})
$form.Controls.Add($btnInstallUpdate)

$chkAutostart = New-Object System.Windows.Forms.CheckBox
$chkAutostart.Text = 'Запускать при входе в Windows'
$chkAutostart.Location = New-Object System.Drawing.Point(340, 248)
$chkAutostart.AutoSize = $true
$chkAutostart.add_CheckedChanged({
    try {
        Set-Autostart $chkAutostart.Checked
        Write-UiLog ($(if ($chkAutostart.Checked) { 'Автозапуск включён.' } else { 'Автозапуск выключен.' }))
    } catch {
        Write-UiLog "Ошибка автозапуска: $($_.Exception.Message)"
    }
})
$form.Controls.Add($chkAutostart)

$lblLog = New-Object System.Windows.Forms.Label
$lblLog.Text = 'Журнал:'
$lblLog.Location = New-Object System.Drawing.Point(20, 284)
$lblLog.AutoSize = $true
$form.Controls.Add($lblLog)

$txtLog = New-Object System.Windows.Forms.TextBox
$txtLog.Location = New-Object System.Drawing.Point(20, 304)
$txtLog.Size = New-Object System.Drawing.Size(525, 90)
$txtLog.Multiline = $true
$txtLog.ScrollBars = 'Vertical'
$txtLog.ReadOnly = $true
$txtLog.BackColor = [System.Drawing.Color]::White
$form.Controls.Add($txtLog)

# --- Tray ---
$notifyIcon = New-Object System.Windows.Forms.NotifyIcon
$notifyIcon.Icon = [System.Drawing.SystemIcons]::Application
$notifyIcon.Text = 'IT Desk'
$notifyIcon.Visible = $true

$trayMenu = New-Object System.Windows.Forms.ContextMenuStrip

$trayOpen = $trayMenu.Items.Add('Открыть окно')
$trayOpen.add_Click({ $form.Show(); $form.WindowState = 'Normal'; $form.Activate() })

$trayDashboard = $trayMenu.Items.Add('Открыть табло')
$trayDashboard.add_Click({ Do-OpenDashboard })

$trayMenu.Items.Add('-') | Out-Null
$trayStart = $trayMenu.Items.Add('Запустить')
$trayStart.add_Click({ Do-Start })
$trayStop = $trayMenu.Items.Add('Остановить')
$trayStop.add_Click({ Do-Stop })
$trayRestart = $trayMenu.Items.Add('Перезапустить')
$trayRestart.add_Click({ Do-Restart })
$trayMenu.Items.Add('-') | Out-Null
$trayCheck = $trayMenu.Items.Add('Проверить обновления')
$trayCheck.add_Click({ Do-CheckUpdates $false })
$trayMenu.Items.Add('-') | Out-Null
$trayExit = $trayMenu.Items.Add('Выход')
$trayExit.add_Click({
    $script:allowClose = $true
    $notifyIcon.Visible = $false
    $notifyIcon.Dispose()
    $form.Close()
})

$notifyIcon.ContextMenuStrip = $trayMenu
$notifyIcon.add_DoubleClick({ $form.Show(); $form.WindowState = 'Normal'; $form.Activate() })

$script:allowClose = $false

$form.add_Resize({
    if ($form.WindowState -eq 'Minimized') {
        $form.Hide()
        $notifyIcon.ShowBalloonTip(1500, 'IT Desk', 'Программа продолжает работать в трее.', [System.Windows.Forms.ToolTipIcon]::Info)
    }
})

$form.add_FormClosing({
    param($sender, $e)
    if (-not $script:allowClose -and $e.CloseReason -eq 'UserClosing') {
        $e.Cancel = $true
        $form.Hide()
        $notifyIcon.ShowBalloonTip(1500, 'IT Desk', 'Программа свернута в трей. Для выхода используйте меню трея.', [System.Windows.Forms.ToolTipIcon]::Info)
    }
})

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 5000
$timer.add_Tick({ Refresh-StatusUi })
$timer.Start()

# startup
Refresh-StatusUi
Write-UiLog 'Менеджер IT Desk запущен.'

$startMinimized = $false
$autoStartApp = $true
foreach ($arg in $args) {
    if ($arg -eq '--no-auto-start') { $autoStartApp = $false }
    if ($arg -eq '--minimized') { $startMinimized = $true }
}

if ($autoStartApp -and -not (Test-Health)) {
    Do-Start
}

if ($startMinimized) {
    $form.WindowState = 'Minimized'
    $form.ShowInTaskbar = $true
    # Hide after load
    $form.add_Shown({ $form.Hide() })
} else {
    $form.add_Shown({ $form.Activate() })
}

[System.Windows.Forms.Application]::EnableVisualStyles()
[System.Windows.Forms.Application]::Run($form)

try { $timer.Stop(); $timer.Dispose() } catch {}
try { $notifyIcon.Visible = $false; $notifyIcon.Dispose() } catch {}
