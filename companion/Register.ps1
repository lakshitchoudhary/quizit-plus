param([string]$ExtensionId)
$ErrorActionPreference = 'Stop'
if (!$ExtensionId) { $ExtensionId = Read-Host "Enter Quizit's Edge extension ID" }
if ($ExtensionId -cnotmatch '^[a-p]{32}$') { throw 'Enter the 32-character ID from Edge Extensions.' }
$folder = $PSScriptRoot
$runtime = (Get-Command node.exe -ErrorAction Stop).Source
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $compiler)) { throw 'The Windows .NET Framework compiler could not be found.' }
$exe = Join-Path $folder 'QuizitHost.exe'
& $compiler /nologo /target:exe "/out:$exe" (Join-Path $folder 'QuizitHost.cs')
if ($LASTEXITCODE -ne 0) { throw 'The Quizit helper did not compile.' }
[IO.File]::WriteAllText((Join-Path $folder 'node-path.txt'), $runtime)
$manifest = Join-Path $folder 'com.quizit.plus.json'
$definition = [ordered]@{
  name = 'com.quizit.plus'
  description = 'Quizit on-demand ChatGPT Plus helper'
  path = $exe
  type = 'stdio'
  allowed_origins = @("chrome-extension://$ExtensionId/")
}
[IO.File]::WriteAllText($manifest, ($definition | ConvertTo-Json))
$key = 'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.quizit.plus'
New-Item -Path $key -Force | Out-Null
Set-Item -Path $key -Value $manifest
Write-Output 'Quizit helper registered for Edge. It launches only when Quizit needs it.'
