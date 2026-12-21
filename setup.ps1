# One-time setup on Windows. Run from the project folder:
# (npm.cmd is used instead of npm so this works even when PowerShell blocks npm.ps1)
#   powershell -ExecutionPolicy Bypass -File .\setup.ps1
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

function Need($cmd, $hint) {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { Write-Host "Missing: $cmd. $hint" -ForegroundColor Red; exit 1 }
}
# Find a real Python 3 (the Windows Store "python" alias is only an installer stub).
function Resolve-Python {
  $cands = @()
  $cmd = Get-Command python -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source -notlike "*\WindowsApps\*") { $cands += $cmd.Source }
  if (Get-Command py -ErrorAction SilentlyContinue) {
    $p = (& py -3 -c "import sys; print(sys.executable)" 2>$null)
    if ($LASTEXITCODE -eq 0 -and $p) { $cands += $p.Trim() }
  }
  $cands += Get-ChildItem "$env:LOCALAPPDATA\Programs\Python\Python3*\python.exe", "C:\Program Files\Python3*\python.exe" -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | ForEach-Object FullName
  foreach ($c in $cands) { if ($c -and (Test-Path $c)) { return $c } }
  return $null
}
$python = Resolve-Python
if (-not $python) { Write-Host "Python 3 not found. Install Python 3.11+ from python.org (tick 'Add python.exe to PATH')." -ForegroundColor Red; exit 1 }
Write-Host "Using Python: $python"
Need node   "Install Node.js 20+ from nodejs.org."
Need npm.cmd "Install Node.js 20+ from nodejs.org."

Write-Host "`n[1/5] Python packages" -ForegroundColor Cyan
& $python -m pip install -r services\requirements.txt
if ($LASTEXITCODE -ne 0) { Write-Host "pip install failed" -ForegroundColor Red; exit 1 }

Write-Host "`n[2/5] Agent packages" -ForegroundColor Cyan
Push-Location agent; npm.cmd install --no-audit --no-fund; $rc = $LASTEXITCODE; Pop-Location
if ($rc -ne 0) { Write-Host "npm install (agent) failed" -ForegroundColor Red; exit 1 }

Write-Host "`n[3/5] UI packages" -ForegroundColor Cyan
Push-Location ui; npm.cmd install --no-audit --no-fund; $rc = $LASTEXITCODE; Pop-Location
if ($rc -ne 0) { Write-Host "npm install (ui) failed" -ForegroundColor Red; exit 1 }

Write-Host "`n[4/5] Dummy data" -ForegroundColor Cyan
& $python -m services.seed

Write-Host "`n[5/5] LangGraph RAG comparison system" -ForegroundColor Cyan
& $python -m pip install -r rag\requirements.txt
if (Get-Command ollama -ErrorAction SilentlyContinue) { ollama pull nomic-embed-text }
& $python -m rag.ingest

if (Get-Command ollama -ErrorAction SilentlyContinue) {
  $ctx = [Environment]::GetEnvironmentVariable("OLLAMA_CONTEXT_LENGTH", "User")
  if (-not $ctx) {
    setx OLLAMA_CONTEXT_LENGTH 16384 | Out-Null
    Write-Host "`nSet OLLAMA_CONTEXT_LENGTH=16384 for your user. Quit Ollama from the tray and start it again so it takes effect." -ForegroundColor Yellow
  }
  $models = (ollama list 2>&1 | Out-String)
  if ($models -notmatch "qwen2\.5") {
    Write-Host "No Qwen model found. Pull one:  ollama pull qwen2.5:14b   (or qwen2.5:7b for GPUs under 16 GB)" -ForegroundColor Yellow
  }
} elseif (-not $env:ANTHROPIC_API_KEY) {
  Write-Host "`nOllama isn't installed and ANTHROPIC_API_KEY isn't set. The Assistant tab needs one of them (see docs\RUNBOOK.md)." -ForegroundColor Yellow
}

Write-Host "`nSetup done. Start everything with:  powershell -ExecutionPolicy Bypass -File .\start-all.ps1" -ForegroundColor Green
