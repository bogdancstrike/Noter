<#
.SYNOPSIS
  Installs Noter on Windows 10 or 11 (64-bit).

.DESCRIPTION
  .\install-windows.ps1                build the setup program, then run it (for you only, no administrator)
  .\install-windows.ps1 -BuildOnly     only build build\Noter_<version>_<arch>-setup.exe
  .\install-windows.ps1 -Uninstall     remove Noter
  -SkipBuild                           reuse the last build instead of rebuilding
  -NoDeps                              don't install what is missing, only say so

  If PowerShell refuses to run scripts:
    powershell -ExecutionPolicy Bypass -File install-windows.ps1

  On a fresh PC it first installs what is missing, with winget: Visual Studio's
  C++ build tools (Windows asks for permission), Rust (rustup), Bun and uv.
  What is there already is left alone.

  Your notes and the Noter folder in your home (settings, session, drafts)
  are never touched. Details: packaging/README.md.
#>
[CmdletBinding()]
param([switch]$BuildOnly, [switch]$Uninstall, [switch]$SkipBuild, [switch]$NoDeps)

$ErrorActionPreference = 'Stop'
$repo = $PSScriptRoot
$rustNeeds = [version]'1.94.0'

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Yellow }
function Ok($text) { Write-Host "  + $text" -ForegroundColor Green }
function Warn($text) { Write-Host "  ! $text" -ForegroundColor DarkYellow }
function Die($text) { Write-Host "  x $text" -ForegroundColor Red; exit 1 }
function Have($name) { [bool](Get-Command $name -ErrorAction SilentlyContinue) }

# A program that fails stops the script (PowerShell 5 does not do that by itself).
function Run([string]$program, [string[]]$arguments) {
  & $program @arguments
  if ($LASTEXITCODE -ne 0) { Die "$program $($arguments -join ' ') failed ($LASTEXITCODE)" }
}

# What an installer just added to the PATH is not in this window's yet.
function Update-Path {
  $known = $env:Path -split ';'
  $stored = @([Environment]::GetEnvironmentVariable('Path', 'Machine'), [Environment]::GetEnvironmentVariable('Path', 'User')) -join ';' -split ';'
  $usual = "$HOME\.cargo\bin", "$HOME\.bun\bin", "$HOME\.local\bin"
  $env:Path = (($known + $stored + $usual) | Where-Object { $_ } | Select-Object -Unique) -join ';'
}

# Where the setup program put Noter, from its entry in Installed apps; null when it is not installed.
function Get-Installed {
  Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
    Where-Object { $_.PSObject.Properties['DisplayName'] -and $_.DisplayName -eq 'Noter' } | Select-Object -First 1
}
function Get-InstallFolder {
  $entry = Get-Installed
  if ($entry) { $entry.InstallLocation.Trim('"') }
}

function Close-Noter {
  $running = Get-Process noter-tauri -ErrorAction SilentlyContinue
  if (-not $running) { return }
  # As its own close button does, so it asks about unsaved notes.
  $running | ForEach-Object { [void]$_.CloseMainWindow() }
  $running | Wait-Process -Timeout 10 -ErrorAction SilentlyContinue
  if (Get-Process noter-tauri -ErrorAction SilentlyContinue) { Die 'Noter is still running: close it, then run this again' }
}

# Adds the folder to the user's PATH, or takes it off, leaving the rest as it is written there.
function Set-UserPath([string]$folder, [bool]$present) {
  $key = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
  try {
    $now = [string]$key.GetValue('Path', '', 'DoNotExpandEnvironmentNames')
    $rest = @($now -split ';' | Where-Object { $_ -and $_ -ne $folder })
    $next = $(if ($present) { $rest + $folder } else { $rest }) -join ';'
    if ($next -ne $now) {
      $key.SetValue('Path', $next, 'ExpandString')
      # Setting any variable this way tells the running programs that the environment changed.
      [Environment]::SetEnvironmentVariable('NOTER_PATH_CHANGED', $null, 'User')
    }
  } finally { $key.Close() }
}

if ($Uninstall) {
  Step 'Removing Noter'
  $entry = Get-Installed
  if (-not $entry) { Ok 'Noter is not installed'; exit 0 }
  Close-Noter
  $folder = Get-InstallFolder
  $done = Start-Process -FilePath $entry.UninstallString.Trim('"') -ArgumentList '/S' -Wait -PassThru
  if ($done.ExitCode -ne 0) { Die "the uninstaller failed ($($done.ExitCode))" }
  Set-UserPath $folder $false
  Ok 'removed; your notes and the Noter folder in your home are where they were'
  exit 0
}

Update-Path

# ---------------------------------------------------------------- what the build needs
function Get-RustVersion {
  if (-not (Have rustc)) { return [version]'0.0' }
  if ((& rustc --version) -match '(\d+\.\d+\.\d+)') { [version]$Matches[1] } else { [version]'0.0' }
}
function Test-BuildTools {
  $vswhere = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
  if (-not (Test-Path $vswhere)) { return $false }
  [bool](& $vswhere -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 Microsoft.VisualStudio.Component.VC.Tools.ARM64 -requiresAny -property installationPath)
}
function Install-Package($id, $name, [string[]]$more = @()) {
  if (-not (Have winget)) { Die "$name is missing, and so is winget to install it with (App Installer, in the Microsoft Store)" }
  Write-Host "  installing $name"
  Run 'winget' (@('install', '--exact', '--id', $id, '--silent', '--accept-package-agreements', '--accept-source-agreements') + $more)
  Update-Path
}

if (-not $SkipBuild) {
  Step 'Checking what the build needs'
  $tools = Test-BuildTools
  $rust = (Get-RustVersion) -ge $rustNeeds
  $bun = Have bun
  if ($NoDeps) {
    $lacks = @()
    if (-not $tools) { $lacks += "Visual Studio's C++ build tools (https://visualstudio.microsoft.com/visual-cpp-build-tools/)" }
    if (-not $rust) { $lacks += "Rust $rustNeeds or newer (https://rustup.rs)" }
    if (-not $bun) { $lacks += 'Bun (https://bun.sh)' }
    if ($lacks) { Die ("missing: " + ($lacks -join '; ')) }
  } else {
    if (-not $tools) {
      Install-Package 'Microsoft.VisualStudio.2022.BuildTools' "Visual Studio's C++ build tools" @('--override', '--quiet --wait --norestart --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended')
    }
    if (-not $rust) {
      if (Have rustup) {
        # For this build only: the default toolchain stays what it was.
        Run 'rustup' @('toolchain', 'install', 'stable', '--profile', 'minimal')
        $env:RUSTUP_TOOLCHAIN = 'stable'
      } else { Install-Package 'Rustlang.Rustup' 'Rust' }
      if ((Get-RustVersion) -lt $rustNeeds) { Die "Rust $rustNeeds or newer is needed; found $(Get-RustVersion)" }
    }
    if (-not $bun) { Install-Package 'Oven-sh.Bun' 'Bun' }
    # For .mpp files and PDF export; Noter works without it.
    if (-not (Have uv)) {
      if (Have winget) { & winget install --exact --id astral-sh.uv --silent --accept-package-agreements --accept-source-agreements; Update-Path }
      if (-not (Have uv)) { Warn 'uv did not install: .mpp files and PDF export need it (https://docs.astral.sh/uv/)' }
    }
  }
  Ok "Rust $(Get-RustVersion), Bun $(& bun --version)"

  Step 'Building Noter'
  Push-Location $repo
  try {
    Run 'bun' @('install', '--frozen-lockfile')
    Run 'bun' @('scripts/bundle.ts')
  } finally { Pop-Location }
}

$setup = Get-ChildItem "$repo\build\tauri\target\release\bundle\nsis\*-setup.exe" -ErrorAction SilentlyContinue | Sort-Object LastWriteTime | Select-Object -Last 1
if (-not $setup) { Die 'no setup program in build\tauri\target\release\bundle\nsis; run without -SkipBuild' }
Copy-Item $setup.FullName "$repo\build\" -Force
Ok "build\$($setup.Name)"
if ($BuildOnly) { exit 0 }

# ---------------------------------------------------------------- install
Step 'Installing Noter'
Close-Noter
$done = Start-Process -FilePath $setup.FullName -ArgumentList '/S' -Wait -PassThru
if ($done.ExitCode -ne 0) { Die "the setup program failed ($($done.ExitCode))" }
$folder = Get-InstallFolder
if (-not $folder -or -not (Test-Path "$folder\noter-tauri.exe")) { Die 'the setup program ended, but Noter is not installed' }
Ok $folder
Set-UserPath $folder $true
Ok 'the noter command (in terminals opened from now on)'

Step 'Done'
Write-Host '  Open Noter from the Start menu, or run: noter'
