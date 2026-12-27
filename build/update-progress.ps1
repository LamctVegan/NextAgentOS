# The window a silent in-app update shows. Windows PowerShell 5.1 reads this file
# as ANSI unless it starts with a UTF-8 byte order mark, so keep the mark.
param(
  [Parameter(Mandatory)][string]$StageFile,
  [Parameter(Mandatory)][int]$InstallerPid,
  [Parameter(Mandatory)][string]$AppDir,
  [Parameter(Mandatory)][string]$ToVersion,
  [string]$FromVersion = "",
  [string]$IconFile = "",
  [string]$LogoFile = "",
  [string]$AppName = "LivingTwinOS",
  [int]$Relaunch = 1
)

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -Namespace Update -Name Native -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetProcessDPIAware();'
[void][Update.Native]::SetProcessDPIAware()
[System.Windows.Forms.Application]::EnableVisualStyles()

$green = [System.Drawing.Color]::FromArgb(46, 139, 87)
$ink = [System.Drawing.Color]::FromArgb(32, 33, 36)
$grey = [System.Drawing.Color]::FromArgb(110, 115, 120)
$track = [System.Drawing.Color]::FromArgb(226, 239, 231)
$scale = [System.Drawing.Graphics]::FromHwnd([IntPtr]::Zero).DpiX / 96
function px([double]$value) { [int][Math]::Round($value * $scale) }

$form = New-Object System.Windows.Forms.Form
$form.Text = "$AppName — đang cập nhật"
$form.ClientSize = New-Object System.Drawing.Size((px 540), (px 250))
$form.StartPosition = "CenterScreen"
$form.FormBorderStyle = "FixedSingle"
$form.MaximizeBox = $false
$form.BackColor = [System.Drawing.Color]::White
$form.TopMost = $true

function Add-Label([string]$text, [double]$x, [double]$y, [double]$width, [double]$height, [double]$size, $color, [string]$family = "Segoe UI") {
  $label = New-Object System.Windows.Forms.Label
  $label.Text = $text
  $label.SetBounds((px $x), (px $y), (px $width), (px $height))
  $label.Font = New-Object System.Drawing.Font($family, $size)
  $label.ForeColor = $color
  $form.Controls.Add($label)
  $label
}

if ($IconFile -and (Test-Path -LiteralPath $IconFile)) { $form.Icon = New-Object System.Drawing.Icon($IconFile) }
if ($LogoFile -and (Test-Path -LiteralPath $LogoFile)) {
  $picture = New-Object System.Windows.Forms.PictureBox
  $picture.SetBounds((px 28), (px 24), (px 52), (px 52))
  $picture.SizeMode = "Zoom"
  $picture.Image = [System.Drawing.Image]::FromFile($LogoFile)
  $form.Controls.Add($picture)
}

$null = Add-Label "Đang cập nhật $AppName" 96 24 430 28 13 $ink "Segoe UI Semibold"
$versions = if ($FromVersion) { "Bản $FromVersion  →  $ToVersion" } else { "Bản $ToVersion" }
$null = Add-Label $versions 97 53 430 22 9.5 $grey

$status = Add-Label "" 26 100 390 22 10 $ink
$percent = Add-Label "0%" 430 100 84 22 10 $green "Segoe UI Semibold"
$percent.TextAlign = "TopRight"

$bar = New-Object System.Windows.Forms.Panel
$bar.SetBounds((px 28), (px 128), (px 484), (px 10))
$bar.BackColor = $track
$fill = New-Object System.Windows.Forms.Panel
$fill.SetBounds(0, 0, 0, (px 10))
$fill.BackColor = $green
$bar.Controls.Add($fill)
$form.Controls.Add($bar)

$names = "Đóng app", "Gỡ bản cũ", "Chép tệp mới", "Kiểm tra"
$working = "Đang đóng app...", "Đang gỡ bản cũ...", "Đang chép tệp mới...", "Đang kiểm tra bản cài đặt..."
$steps = for ($i = 0; $i -lt 4; $i++) { Add-Label "" (26 + $i * 124) 150 122 22 9 $grey }

$line = New-Object System.Windows.Forms.Panel
$line.SetBounds(0, (px 186), (px 540), (px 1))
$line.BackColor = [System.Drawing.Color]::FromArgb(232, 232, 232)
$form.Controls.Add($line)
$after = if ($Relaunch) { "App sẽ tự mở lại khi xong." } else { "Lần mở app sau sẽ là bản mới." }
$note = Add-Label "Mất khoảng 1–2 phút. $after Bạn đừng tắt máy hay mở app trong lúc này." 26 198 494 44 9 $grey

# Each stage's share of the bar, and how many seconds it usually takes.
$from = 0, 10, 30, 90
$to = 10, 30, 90, 99
$usual = 4, 12, 40, 6

$script:stage = 1
$script:shown = 0.0
$script:ticks = 0
$script:ended = 0

function Show-Stage {
  for ($i = 0; $i -lt 4; $i++) {
    $done = $i + 1 -lt $script:stage
    $mark = if ($done) { [char]0x2713 } elseif ($i + 1 -eq $script:stage) { [char]0x25CF } else { [char]0x25CB }
    $steps[$i].Text = "$mark $($names[$i])"
    $steps[$i].ForeColor = if ($done) { $green } elseif ($i + 1 -eq $script:stage) { $ink } else { $grey }
  }
  if ($script:stage -le 4) { $status.Text = $working[$script:stage - 1] }
  $percent.Text = "$([int][Math]::Floor($script:shown))%"
  $fill.Width = [int]($bar.Width * $script:shown / 100)
}

function Test-AppRunning {
  $prefix = $AppDir.TrimEnd('\') + '\'
  [bool](Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) } | Select-Object -First 1)
}

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 250
$timer.Add_Tick({
  $script:ticks++
  if ($script:ended) {
    if ($script:ticks - $script:ended -ge 10) { $form.Close() }
    return
  }

  $written = 0
  try { [void][int]::TryParse((Get-Content -LiteralPath $StageFile -TotalCount 1 -ErrorAction Stop), [ref]$written) } catch {}
  if ($written -gt $script:stage) { $script:stage = $written }
  # The installer has no hook between closing the app and removing the old copy.
  if ($script:stage -eq 1 -and $script:ticks % 4 -eq 0 -and -not (Test-AppRunning)) { $script:stage = 2 }

  if (-not (Get-Process -Id $InstallerPid -ErrorAction SilentlyContinue)) {
    $timer.Interval = 250
    if ($script:stage -ge 4) {
      $script:stage = 5
      $script:shown = 100
      Show-Stage
      $status.Text = if ($Relaunch) { "Đã cập nhật xong. Đang mở lại app..." } else { "Đã cập nhật xong." }
      $note.Text = ""
      $script:ended = $script:ticks
    } else {
      $timer.Stop()
      $status.Text = "Cập nhật chưa hoàn tất."
      $status.ForeColor = [System.Drawing.Color]::FromArgb(186, 56, 44)
      $note.Text = "Hãy đóng cửa sổ này, mở lại app và cập nhật lại. Nếu vẫn lỗi, tải bộ cài mới nhất rồi cài đè."
    }
    return
  }

  $i = $script:stage - 1
  $floor = [Math]::Max($script:shown, $from[$i])
  $step = ($to[$i] - $floor) * (0.25 / $usual[$i])
  $script:shown = [Math]::Min($floor + $step, $to[$i])
  Show-Stage
})

Show-Stage
$form.Add_Shown({ $form.Activate(); $timer.Start() })
[System.Windows.Forms.Application]::Run($form)
