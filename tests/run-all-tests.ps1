$ErrorActionPreference = 'Stop'

node tests/validate-project.mjs
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

& "$PSScriptRoot/run-node-tests.ps1"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

& "$PSScriptRoot/run-browser-tests.ps1"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
