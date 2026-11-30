/**
 * One-click installers generated in the browser flow. They carry the app URL and a fresh relay token, install a
 * portable Node.js when none (≥ 20) is present, download the bot from the app, set it to start at log-on, and start it.
 * The QR to scan then appears in Follow-up & Campaigns → WhatsApp → Automate.
 */
export const NODE_VERSION = "22.12.0";
const q = (s: string) => s.replace(/'/g, "''"); // PowerShell single-quoted string

export function windowsInstaller(url: string, token: string): string {
  const ps = `$ErrorActionPreference = 'Stop'
$Url = '${q(url)}'; $Token = '${q(token)}'
$Dir = Join-Path $env:LOCALAPPDATA 'IMDS-WA-Relay'
New-Item -ItemType Directory -Force -Path $Dir | Out-Null
Write-Host 'IMDS WA Relay setup' -ForegroundColor Green
function Stop-Relay {
  # The relay window (restart loop) first, then its Node.js, so nothing restarts while files are replaced.
  Get-Process cmd -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowTitle -like 'IMDS WA Relay*' } | Stop-Process -Force -ErrorAction SilentlyContinue
  Get-Process node -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$Dir*" -or $_.Path -like "*IMDS-WA-Relay*" } | Stop-Process -Force -ErrorAction SilentlyContinue
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -like "*IMDS-WA-Relay*index.mjs*" -or ($_.CommandLine -like "*index.mjs*" -and $_.ExecutablePath -like "$Dir*") } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 1
}
Stop-Relay
function Get-NodeDir {
  $n = Get-Command node -ErrorAction SilentlyContinue
  if ($n) { $v = [int]((& node -v).TrimStart('v').Split('.')[0]); if ($v -ge 20) { return (Split-Path $n.Source) } }
  $nd = Join-Path $Dir 'node'
  if (!(Test-Path (Join-Path $nd 'node.exe'))) {
    Write-Host 'Downloading Node.js ${NODE_VERSION} (portable, about 30 MB)...'
    $zip = Join-Path $env:TEMP 'imds-node.zip'
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest 'https://nodejs.org/dist/v${NODE_VERSION}/node-v${NODE_VERSION}-win-x64.zip' -OutFile $zip -UseBasicParsing
    Expand-Archive $zip -DestinationPath $Dir -Force
    if (Test-Path $nd) { Remove-Item $nd -Recurse -Force }
    Rename-Item (Join-Path $Dir 'node-v${NODE_VERSION}-win-x64') 'node'
    Remove-Item $zip -Force
  }
  return $nd
}
$NodeDir = Get-NodeDir
$env:Path = "$NodeDir;$env:Path"
$h = @{ Authorization = "Bearer $Token" }
foreach ($f in 'index.mjs', 'package.json', 'package-lock.json') {
  Write-Host "Downloading $f..."
  Invoke-WebRequest "$Url/api/comm/relay?file=$f" -Headers $h -OutFile (Join-Path $Dir $f) -UseBasicParsing
}
@("IMDS_URL=$Url", "RELAY_TOKEN=$Token", 'DAILY_CAP=40', 'MIN_DELAY_SECONDS=25', 'MAX_DELAY_SECONDS=75', 'TIMEZONE=Asia/Jakarta', 'POLL_SECONDS=60') | Set-Content -Encoding ASCII (Join-Path $Dir '.env')
Write-Host 'Installing the bot (one minute)...'
Push-Location $Dir; & (Join-Path $NodeDir 'npm.cmd') ci --omit=dev --no-audit --no-fund; Pop-Location
$start = Join-Path $Dir 'start-relay.cmd'
# Supervisor loop: the bot restarts by itself after a crash, a lost connection or an update (exit 3 = removed in the app).
@('@echo off', "cd /d ""$Dir""", "set PATH=$NodeDir;%PATH%", 'title IMDS WA Relay - keep this window open', ':loop', 'node index.mjs', 'if errorlevel 3 if not errorlevel 4 goto end', 'if errorlevel 10 if not errorlevel 11 goto loop', 'echo The relay stopped. Restarting in 10 seconds (close this window to stop it)...', 'timeout /t 10 /nobreak >nul', 'goto loop', ':end', 'echo This relay was removed in the web app. Set it up again from Follow-up and Campaigns.', 'pause') | Set-Content -Encoding ASCII $start
Stop-Relay
$lnk = Join-Path ([Environment]::GetFolderPath('Startup')) 'IMDS WA Relay.lnk'
$w = New-Object -ComObject WScript.Shell; $s = $w.CreateShortcut($lnk); $s.TargetPath = $start; $s.WorkingDirectory = $Dir; $s.WindowStyle = 7; $s.Save()
Start-Process $start
Write-Host ''
Write-Host 'Done. The relay starts now and every time you log on.' -ForegroundColor Green
Write-Host 'Go back to Follow-up & Campaigns -> WhatsApp -> Automate in the browser: it shows "PC connected", then the QR if WhatsApp must be linked.'
Start-Sleep -Seconds 8
`;
  return `@echo off\r\nrem IMDS WA Relay one-click setup (Windows). Double-click to install; it contains your relay token, keep it private.\r\npowershell -NoProfile -ExecutionPolicy Bypass -Command "$s=[IO.File]::ReadAllText('%~f0'); $i=$s.IndexOf('#PS'+'START'); Invoke-Expression $s.Substring($i)"\r\nif errorlevel 1 pause\r\nexit /b\r\n#PSSTART\r\n${ps.replace(/\n/g, "\r\n")}`;
}

export function unixInstaller(url: string, token: string): string {
  return `#!/usr/bin/env bash
# IMDS WA Relay one-click setup (macOS / Linux). Run: bash setup-imds-wa-relay.sh — contains your relay token, keep it private.
set -euo pipefail
URL='${url.replace(/'/g, "")}'; TOKEN='${token.replace(/'/g, "")}'
DIR="$HOME/.imds-wa-relay"; mkdir -p "$DIR"; cd "$DIR"
if ! command -v node >/dev/null || [ "$(node -v | sed 's/v\\([0-9]*\\).*/\\1/')" -lt 20 ]; then
  echo "Node.js 20+ is needed: install it from https://nodejs.org and run this file again."; exit 1
fi
for f in index.mjs package.json package-lock.json; do curl -fsSL -H "Authorization: Bearer $TOKEN" "$URL/api/comm/relay?file=$f" -o "$f"; done
printf 'IMDS_URL=%s\\nRELAY_TOKEN=%s\\nDAILY_CAP=40\\nMIN_DELAY_SECONDS=25\\nMAX_DELAY_SECONDS=75\\nTIMEZONE=Asia/Jakarta\\nPOLL_SECONDS=60\\n' "$URL" "$TOKEN" > .env
npm ci --omit=dev --no-audit --no-fund
pkill -f "$DIR/run.sh" 2>/dev/null || true; pkill -f "$DIR/index.mjs" 2>/dev/null || true
# Supervisor loop: restart after a crash, a lost connection or an update (exit 3 = removed in the app).
printf '#!/usr/bin/env bash\ncd "%s"\nwhile true; do node index.mjs; c=$?; [ "$c" = 3 ] && exit 3; [ "$c" = 10 ] || sleep 10; done\n' "$DIR" > run.sh; chmod +x run.sh
(crontab -l 2>/dev/null | grep -v imds-wa-relay; echo "@reboot $DIR/run.sh >> $DIR/relay.log 2>&1 # imds-wa-relay") | crontab - 2>/dev/null || true
nohup "$DIR/run.sh" >> "$DIR/relay.log" 2>&1 &
echo "Done. Go back to Follow-up & Campaigns → WhatsApp → Automate and scan the QR with the WhatsApp phone."
`;
}
