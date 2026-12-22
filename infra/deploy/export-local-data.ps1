param(
  [Parameter(Mandatory = $true)][ValidatePattern('^[a-z0-9][a-z0-9.-]{0,60}$')][string]$Snapshot,
  [string]$OutputDirectory = "dist/data",
  [switch]$StopDataAfterExport
)
$ErrorActionPreference = "Stop"
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot "../.."))
Set-Location -LiteralPath $root

$output = [IO.Path]::GetFullPath((Join-Path $root $OutputDirectory))
$bundle = Join-Path $output $Snapshot
if (Test-Path -LiteralPath $bundle) { throw "Snapshot directory already exists: $bundle" }
$pgDir = Join-Path $bundle "pg"
$minioDir = Join-Path $bundle "minio"
New-Item -ItemType Directory -Path $pgDir -Force | Out-Null
New-Item -ItemType Directory -Path $minioDir -Force | Out-Null

function Invoke-Docker([string[]]$Arguments) {
  $previousPreference = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try { & docker @Arguments; $code = $LASTEXITCODE }
  finally { $ErrorActionPreference = $previousPreference }
  if ($code -ne 0) { throw "Docker command failed (exit $code): docker $($Arguments -join ' ')" }
}

$composeBase = @("compose", "--env-file", ".env", "-f", "infra/compose/docker-compose.yml")

# Ensure only the 3 local data containers are running (never touch apps or wipe data).
$runningBefore = @(& docker @composeBase ps --status running --services)
if ($LASTEXITCODE -ne 0) { throw "Cannot query local Docker Compose status" }
$startedByScript = @()
foreach ($svc in @("postgres", "postgres-ai", "minio")) {
  if ($runningBefore -notcontains $svc) { $startedByScript += $svc }
}
if ($startedByScript.Count -gt 0) {
  Write-Output "Starting local data containers: $($startedByScript -join ', ')"
  Invoke-Docker ($composeBase + @("up", "-d", "--wait", "postgres", "postgres-ai"))
  Invoke-Docker ($composeBase + @("up", "-d", "minio"))
}

try {
  # Dump 9 shared DBs from local postgres + ai_db from local postgres-ai using container-internal POSTGRES_USER.
  $sharedDbs = @(
    "identity_db", "event_db", "booking_db", "payment_db", "ticket_db",
    "resale_db", "merch_db", "notification_db", "finance_db"
  )
  foreach ($db in $sharedDbs) {
    Write-Output "Dumping $db from local postgres..."
    $targetFile = Join-Path $pgDir "$db.dump"
    $cmd = "pg_dump -Fc --no-owner --no-privileges -U `"`$POSTGRES_USER`" -d $db"
    $psi = [Diagnostics.ProcessStartInfo]::new("docker")
    foreach ($a in ($composeBase + @("exec", "-T", "postgres", "sh", "-ec", $cmd))) { $psi.ArgumentList.Add($a) }
    $psi.RedirectStandardOutput = $true
    $psi.RedirectStandardError = $true
    $psi.UseShellExecute = $false
    $proc = [Diagnostics.Process]::Start($psi)
    $fs = [IO.File]::Create($targetFile)
    try {
      $proc.StandardOutput.BaseStream.CopyTo($fs)
    } finally {
      $fs.Dispose()
    }
    $stderr = $proc.StandardError.ReadToEnd()
    $proc.WaitForExit()
    if ($proc.ExitCode -ne 0) { throw "pg_dump failed for ${db}: $stderr" }
    if ((Get-Item -LiteralPath $targetFile).Length -eq 0) { throw "Empty dump for $db" }
  }

  Write-Output "Dumping ai_db from local postgres-ai..."
  $aiTarget = Join-Path $pgDir "ai_db.dump"
  $aiCmd = "pg_dump -Fc --no-owner --no-privileges -U `"`$POSTGRES_USER`" -d ai_db"
  $psiAi = [Diagnostics.ProcessStartInfo]::new("docker")
  foreach ($a in ($composeBase + @("exec", "-T", "postgres-ai", "sh", "-ec", $aiCmd))) { $psiAi.ArgumentList.Add($a) }
  $psiAi.RedirectStandardOutput = $true
  $psiAi.RedirectStandardError = $true
  $psiAi.UseShellExecute = $false
  $procAi = [Diagnostics.Process]::Start($psiAi)
  $fsAi = [IO.File]::Create($aiTarget)
  try {
    $procAi.StandardOutput.BaseStream.CopyTo($fsAi)
  } finally {
    $fsAi.Dispose()
  }
  $stderrAi = $procAi.StandardError.ReadToEnd()
  $procAi.WaitForExit()
  if ($procAi.ExitCode -ne 0) { throw "pg_dump failed for ai_db: $stderrAi" }
  if ((Get-Item -LiteralPath $aiTarget).Length -eq 0) { throw "Empty dump for ai_db" }

  # Export 3 MinIO buckets as plain files via minio-client (version-independent, no secrets written to bundle).
  Write-Output "Exporting MinIO buckets (event-banners, merch-images, organizer-docs)..."
  $mirrorScript = @'
set -eu
until mc alias set local http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD" >/dev/null 2>&1; do sleep 1; done
for b in event-banners merch-images organizer-docs; do
  mkdir -p "/export/$b"
  if mc ls "local/$b" >/dev/null 2>&1; then
    mc mirror --overwrite "local/$b" "/export/$b"
  fi
done
'@ -replace "`r`n", "`n"
  Invoke-Docker (
    $composeBase + @(
      "run", "--rm", "-T", "--no-deps",
      "-v", "${minioDir}:/export",
      "--entrypoint", "/bin/sh",
      "minio-init", "-ec", $mirrorScript
    )
  )
} finally {
  if ($StopDataAfterExport -and $startedByScript.Count -gt 0) {
    Write-Output "Stopping data containers started by export: $($startedByScript -join ', ')"
    Invoke-Docker ($composeBase + @("stop") + $startedByScript)
  }
}

$utf8 = [Text.UTF8Encoding]::new($false)
$commit = (& git rev-parse HEAD).Trim()
$minioFiles = @(Get-ChildItem -LiteralPath $minioDir -Recurse -File)
$manifest = @{
  snapshot = $Snapshot
  created_at_utc = (Get-Date).ToUniversalTime().ToString("o")
  source_commit = $commit
  databases = @("identity_db", "event_db", "booking_db", "payment_db", "ticket_db", "resale_db", "merch_db", "notification_db", "finance_db", "ai_db")
  minio_buckets = @("event-banners", "merch-images", "organizer-docs")
  minio_file_count = $minioFiles.Count
} | ConvertTo-Json -Depth 4
[IO.File]::WriteAllText((Join-Path $bundle "MANIFEST.json"), "$manifest`n", $utf8)

$checksums = Get-ChildItem -LiteralPath $bundle -Recurse -File | Sort-Object FullName | ForEach-Object {
  $relative = $_.FullName.Substring($bundle.Length + 1).Replace('\', '/')
  "$((Get-FileHash -LiteralPath $_.FullName -Algorithm SHA256).Hash.ToLower())  $relative"
}
[IO.File]::WriteAllText((Join-Path $bundle "SHA256SUMS"), ($checksums -join "`n") + "`n", $utf8)

$archive = Join-Path $output "$Snapshot.tar"
& (Join-Path $env:SystemRoot "System32/tar.exe") -cf $archive -C $output $Snapshot
if ($LASTEXITCODE -ne 0) { throw "Archive failed" }
[IO.File]::WriteAllText("$archive.sha256", "$((Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLower())  $Snapshot.tar`n", $utf8)

$sizeMb = [Math]::Round((Get-Item -LiteralPath $archive).Length / 1MB, 1)
Write-Output "Prepared $archive (${sizeMb} MB, $($minioFiles.Count) MinIO files, 10 Postgres dumps). No secrets included; no upload performed."
