<#
Load and security checks for DevPilot, run on your own computer with Docker (docs/CHECKS.md).

  .\infra\checks\checks.ps1 load        many signed-in people at once (about 4 minutes)
  .\infra\checks\checks.ps1 security    secrets, known vulnerabilities, workspace isolation
  .\infra\checks\checks.ps1 attack      OWASP ZAP attacks the API and looks at the web app
  .\infra\checks\checks.ps1 all         the three above
  .\infra\checks\checks.ps1 clean       delete everything this made

Load and attack hit a throwaway copy with made-up data, never your own DevPilot.
#>
param(
    [Parameter(Mandatory = $true)]
    [ValidateSet("load", "security", "attack", "all", "clean")]
    [string]$What,
    [ValidateRange(1, 300)]
    [int]$People = 30,
    [ValidateRange(1, 8)]
    [int]$Processes = 1
)

$ErrorActionPreference = "Continue" # Docker writes its progress to the error stream
$repo = (Resolve-Path "$PSScriptRoot\..\..").Path
$results = Join-Path $PSScriptRoot "results"
$compose = Join-Path $PSScriptRoot "compose.yml"

$GITLEAKS = "zricethezav/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f"
$TRIVY = "aquasec/trivy:0.77.0@sha256:6c905f47039ccead7e05e9c452b9a880e02d5a410d7eb6b70fa71fd9f7f54a36"
$ZAP = "zaproxy/zap-stable:2.17.1@sha256:d0fa70b1d435b883ed66ab97f8b50a5406dc75e9fbaeef80a8884293c8f9437c"

# A new password for every run. It only opens the throwaway copy.
$env:CHECKS_SECRET = [guid]::NewGuid().ToString("N") + [guid]::NewGuid().ToString("N")
$env:CHECKS_PROCESSES = "$Processes"
$outcome = [ordered]@{}

function Write-Step([string]$text) { Write-Host "`n== $text" -ForegroundColor Cyan }

function Save-Outcome([string]$name, [bool]$passed) {
    $script:outcome[$name] = if ($passed) { "passed" } else { "LOOK AT THIS" }
}

function Remove-Copy {
    docker compose -f $compose --profile tool down --volumes --remove-orphans 2>&1 | Out-Null
}

function Start-Copy([string]$readLimit, [string]$writeLimit) {
    $env:CHECKS_READ_LIMIT = $readLimit
    $env:CHECKS_WRITE_LIMIT = $writeLimit
    Remove-Copy
    Write-Step "Starting a throwaway copy of DevPilot (the first time takes a few minutes)"
    docker compose -f $compose up -d --build --wait api web
    if ($LASTEXITCODE -ne 0) { throw "The throwaway copy didn't start." }
    docker compose -f $compose run --rm seed
    if ($LASTEXITCODE -ne 0) { throw "The made-up data could not be added." }
}

# What the API answered, from its own log. 500 means it broke instead of refusing politely. 502 and 503 are fine here:
# DevPilot answers those when GitHub, sign-in or AI can't be reached or isn't set up.
function Test-Answers([string]$name) {
    $pattern = '"method": "(\w+)", "path": "([^"]+)", "status": (\d\d\d)'
    $answers = @(docker compose -f $compose logs --no-log-prefix api 2>&1 | ForEach-Object {
            if ("$_" -match $pattern) { [pscustomobject]@{ Status = [int]$Matches[3]; What = "$($Matches[1]) $($Matches[2])" } }
        })
    $counts = $answers | Group-Object Status | Sort-Object { [int]$_.Name } | ForEach-Object { "$($_.Name): $($_.Count)" }
    Write-Host "The API's answers by status: $($counts -join ', ')"
    $broken = @($answers | Where-Object { $_.Status -ge 500 -and $_.Status -notin 502, 503 } | Group-Object What)
    $broken | Sort-Object Count -Descending | ForEach-Object { Write-Host "  broke: $($_.Count) x $($_.Name)" -ForegroundColor Yellow }
    # Without plenty of real answers, "nothing broke" would only mean that nobody got in.
    $real = @($answers | Where-Object { $_.Status -ge 200 -and $_.Status -lt 300 -and $_.What -notmatch '/health' }).Count
    Save-Outcome $name ($broken.Count -eq 0 -and $real -ge 100)
}

# ZAP itself calls everything a warning. Here medium and high risks count, apart from what we know and accept.
function Test-Report([string]$name, [string]$file) {
    $accepted = @{ "10055" = "the web app allows inline scripts and styles (docs/SECURITY.md)" }
    $path = Join-Path $results $file
    if (-not (Test-Path $path)) { Save-Outcome $name $false; return }
    $report = Get-Content $path -Raw -Encoding UTF8 | ConvertFrom-Json
    $serious = 0
    foreach ($alert in @($report.site.alerts | Where-Object { [int]$_.riskcode -ge 2 })) {
        if ($accepted.ContainsKey($alert.pluginid)) { Write-Host "  known: $($accepted[$alert.pluginid])"; continue }
        $serious++
        Write-Host "  $($alert.riskdesc): $($alert.name), $($alert.count) x, first $($alert.instances[0].uri)" -ForegroundColor Yellow
    }
    Save-Outcome $name ($serious -eq 0)
}

function Invoke-Load {
    Start-Copy "600" "120"
    Write-Step "$People people using DevPilot at the same time"
    $env:CHECKS_PEOPLE = "$People"
    docker compose -f $compose run --rm load
    Save-Outcome "Load, $People people" ($LASTEXITCODE -eq 0)
    Test-Answers "Nothing broke under load"
    Remove-Copy
}

function Invoke-Security {
    Write-Step "Secrets in the files and the whole history (values stay hidden)"
    # The whole repository's history, also when this runs from a second work folder (git worktree).
    $history = Split-Path (git -C $repo rev-parse --path-format=absolute --git-common-dir)
    docker run --rm -v "${history}:/repo:ro" -v "${PSScriptRoot}:/checks:ro" $GITLEAKS `
        git /repo --redact --no-banner --no-color -v --config /checks/gitleaks.toml 2>&1 | ForEach-Object { "$_" } | Tee-Object -Variable found | Out-Host
    $clean = $LASTEXITCODE -eq 0
    # "No leaks found" in 0 commits means nothing was read.
    Save-Outcome "No secrets in git" ($clean -and "$found" -match '[1-9]\d* commits scanned')

    foreach ($part in "api", "web") {
        Write-Step "Known vulnerabilities in the $part image"
        docker compose -f $compose build -q $part
        # Through a file, so the scanner never gets control of Docker itself.
        docker save "devpilot-checks-${part}:local" -o "$results\$part.tar"
        docker run --rm -v devpilot-checks-trivy:/root/.cache -v "${results}:/in:ro" $TRIVY `
            image --input "/in/$part.tar" -q --scanners vuln --severity "HIGH,CRITICAL" --ignore-unfixed --exit-code 1
        Save-Outcome "No known, fixable vulnerabilities: $part" ($LASTEXITCODE -eq 0)
        Remove-Item "$results\$part.tar" -ErrorAction SilentlyContinue
    }

    Write-Step "Can one workspace see another's data? Tests on a real PostgreSQL"
    Remove-Copy
    docker compose -f $compose run --rm tests
    Save-Outcome "Workspace isolation and access tests" ($LASTEXITCODE -eq 0)
    Remove-Copy
}

function Invoke-Attack {
    Start-Copy "0" "0" # no limits per person, or most of the attack would only meet "too many requests"
    Remove-Item "$results\*report*" -ErrorAction SilentlyContinue # never judge an old report
    Write-Step "Attacking the API as a signed-in owner (a few minutes)"
    docker run --rm --network devpilot-checks_inside --env-file "$results\attack.env" -v "${results}:/zap/wrk:rw" $ZAP `
        zap-api-scan.py -t openapi.json -f openapi -O http://api:8000 -r api-report.html -J api-report.json -I
    Test-Report "API attack found nothing serious" "api-report.json"
    Test-Answers "The attack got in and broke nothing"

    Write-Step "Looking at the web app"
    docker run --rm --network devpilot-checks_inside -v "${results}:/zap/wrk:rw" $ZAP `
        zap-baseline.py -t http://web:3000/login -r web-report.html -J web-report.json -I
    Test-Report "Web app check found nothing serious" "web-report.json"
    Remove-Copy
    Remove-Item "$results\attack.env" -ErrorAction SilentlyContinue
    Write-Host "`nFull reports: $results\api-report.html and web-report.html"
}

docker info 2>&1 | Out-Null
if ($LASTEXITCODE -ne 0) { throw "Docker isn't running. Start Docker Desktop and try again." }
New-Item -ItemType Directory -Force $results | Out-Null

if ($What -eq "clean") {
    Remove-Copy
    docker volume rm devpilot-checks-trivy 2>&1 | Out-Null
    docker image rm devpilot-checks-api:local devpilot-checks-web:local 2>&1 | Out-Null
    Get-ChildItem $results -File | Remove-Item
    Write-Host "Removed the throwaway copy, its images and the results."
    return
}

try {
    if ($What -in "load", "all") { Invoke-Load }
    if ($What -in "security", "all") { Invoke-Security }
    if ($What -in "attack", "all") { Invoke-Attack }
}
finally {
    Remove-Copy
}

Write-Step "Summary"
$outcome.GetEnumerator() | ForEach-Object {
    $color = if ($_.Value -eq "passed") { "Green" } else { "Yellow" }
    Write-Host ("  {0,-48} {1}" -f $_.Key, $_.Value) -ForegroundColor $color
}
if ($outcome.Values -contains "LOOK AT THIS") { exit 1 }
