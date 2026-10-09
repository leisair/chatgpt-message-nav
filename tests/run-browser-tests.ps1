$ErrorActionPreference = 'Stop'

$runtimeModules = 'C:\Users\26735\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\node_modules'
if (Test-Path -LiteralPath $runtimeModules) {
  $fallbackModules = @($runtimeModules, "$runtimeModules\.pnpm\node_modules") |
    Where-Object { Test-Path -LiteralPath $_ }
  if ($fallbackModules.Count -gt 0) {
    $env:NODE_PATH = $fallbackModules -join [IO.Path]::PathSeparator
  }
}

$systemChrome = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
if (-not $env:CHROME_PATH -and (Test-Path -LiteralPath $systemChrome)) {
  $env:CHROME_PATH = $systemChrome
}

foreach ($browserTest in @(
  'tests/chatgpt-highlighter.browser.test.js',
  'tests/chatgpt-modern-list.browser.test.js',
  'tests/chatgpt-modern-highlighter.browser.test.js'
)) {
  node $browserTest
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
}
