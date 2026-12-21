# Starts the services, the ICM agent and the UI, each in its own PowerShell window, then opens the browser.
#   powershell -ExecutionPolicy Bypass -File .\start-all.ps1                 # local model (qwen2.5:14b)
#   powershell -ExecutionPolicy Bypass -File .\start-all.ps1 -Model qwen2.5:7b
#   powershell -ExecutionPolicy Bypass -File .\start-all.ps1 -Reseed         # reset dummy data first
# Uses Claude instead if ANTHROPIC_API_KEY is set in this window.
param(
  [string]$Model = $env:LOCAL_MODEL,
  [switch]$Reseed
)
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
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
if (-not $python) { Write-Host "Python 3 not found (the 'python' command may be the Microsoft Store stub). See docs\RUNBOOK.md troubleshooting." -ForegroundColor Red; exit 1 }

if (-not $env:ANTHROPIC_API_KEY) {
  try {
    Invoke-RestMethod -Uri "http://localhost:11434/api/tags" -TimeoutSec 3 | Out-Null
  } catch {
    Write-Host "Ollama isn't answering on http://localhost:11434. Start it first (tray app, or 'ollama serve'). See docs\RUNBOOK.md." -ForegroundColor Yellow
  }
}

$seed = if ($Reseed) { " --reseed" } else { "" }
$modelLine = if ($Model) { "`$env:LOCAL_MODEL='$Model'; " } else { "" }

Start-Process powershell -ArgumentList "-ExecutionPolicy", "Bypass", "-NoExit", "-Command",
  "`$Host.UI.RawUI.WindowTitle='ShopCo services'; Set-Location '$root'; & '$python' -m services.run_services$seed"
Start-Sleep -Seconds 3
Start-Process powershell -ArgumentList "-ExecutionPolicy", "Bypass", "-NoExit", "-Command",
  "`$Host.UI.RawUI.WindowTitle='ShopCo ICM agent'; Set-Location '$root\agent'; ${modelLine}npm.cmd start"
Start-Process powershell -ArgumentList "-ExecutionPolicy", "Bypass", "-NoExit", "-Command",
  "`$Host.UI.RawUI.WindowTitle='ShopCo RAG agent (LangGraph)'; Set-Location '$root'; ${modelLine}& '$python' -m rag.server"
Start-Process powershell -ArgumentList "-ExecutionPolicy", "Bypass", "-NoExit", "-Command",
  "`$Host.UI.RawUI.WindowTitle='ShopCo UI'; Set-Location '$root\ui'; npm.cmd run dev"

Write-Host "Started 4 windows: services (8001-8004), ICM agent (8787), RAG agent (8788), UI (5173). Close them to stop." -ForegroundColor Green
Start-Sleep -Seconds 6
Start-Process "http://localhost:5173"
