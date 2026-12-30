param(
  [string]$Repo = "usotsukisa/Anti-eye",
  [int]$PollSeconds = 20
)

$ErrorActionPreference = "Stop"
$gh = "C:\Program Files\GitHub CLI\gh.exe"
$root = Split-Path -Parent $PSScriptRoot
$version = (Get-Content (Join-Path $root "apps\desktop\package.json") -Raw | ConvertFrom-Json).version
$tag = "v$version"

Start-Sleep -Seconds 5
$runId = (& $gh run list --repo $Repo --limit 1 --json databaseId --jq ".[0].databaseId").Trim()
Write-Host "Monitoring GitHub Actions run $runId ($tag)..."

while ($true) {
  $info = (& $gh run view $runId --repo $Repo --json status,conclusion | ConvertFrom-Json)
  if ($info.status -eq "completed") {
    if ($info.conclusion -ne "success") {
      Write-Error "GitHub Actions run $runId finished with conclusion: $($info.conclusion)"
      & $gh run view $runId --repo $Repo --log-failed
      exit 1
    }
    break
  }
  Start-Sleep -Seconds $PollSeconds
}

Write-Host "Run $runId succeeded. Downloading $tag Android APK..."
$releaseDir = Join-Path $root "release"
$tmpDir = Join-Path $releaseDir "_tmp_apk"
Remove-Item -Recurse -Force -ErrorAction SilentlyContinue $tmpDir
New-Item -ItemType Directory -Force $tmpDir | Out-Null

& $gh release download $tag --repo $Repo --pattern "*.apk" --dir $tmpDir --clobber
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

$apk = Get-ChildItem -Recurse -File $tmpDir -Filter "*.apk" | Select-Object -First 1
$latestApk = Join-Path $releaseDir "FarLook-Release-Android.apk"
$versionedApk = Join-Path $releaseDir "FarLook-$version-Release-Android.apk"
Copy-Item -Force $apk.FullName $latestApk
Copy-Item -Force $apk.FullName $versionedApk
Remove-Item -Recurse -Force $tmpDir

$rel = (& $gh release view $tag --repo $Repo --json tagName,url,assets | ConvertFrom-Json)
Write-Host "Release: $($rel.url)"
Write-Host "Assets: $(($rel.assets | ForEach-Object { $_.name }) -join ', ')"
Get-Item $versionedApk | Select-Object FullName, Length, LastWriteTime
