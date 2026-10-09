$ErrorActionPreference = 'Stop'

$excludedTests = @('chatgpt-performance-utils.test.js')
$testFiles = Get-ChildItem -LiteralPath tests -File -Filter '*.test.js' |
  Where-Object { $_.Name -notlike '*.browser.test.js' -and $_.Name -notin $excludedTests } |
  Sort-Object FullName |
  ForEach-Object { $_.FullName }

if (-not $testFiles) {
  throw 'No maintained Node test files were discovered.'
}

foreach ($testFile in $testFiles) {
  Write-Output "RUN $testFile"
  node $testFile
  if ($LASTEXITCODE -ne 0) {
    exit $LASTEXITCODE
  }
}
