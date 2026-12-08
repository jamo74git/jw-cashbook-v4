# Validates a synthetic file only. Use environment variables for an authorised test session.
param(
  [string]$ApostleshipCode = 'TEST-AP-01',
  [string]$OverseershipCode = 'TEST-OV-01',
  [string]$CongregationCode = '000101'
)
$ErrorActionPreference = 'Stop'
foreach ($name in @('CASHBOOK_TEST_BASE_URI','CASHBOOK_TEST_PUBLISHABLE_KEY','CASHBOOK_TEST_ACCESS_TOKEN')) {
  if ([string]::IsNullOrWhiteSpace([Environment]::GetEnvironmentVariable($name))) {
    throw "Set $name for the authorised test environment."
  }
}
$uri = [uri]$env:CASHBOOK_TEST_BASE_URI
if (!$uri.IsAbsoluteUri -or ($uri.Scheme -ne 'https' -and !$uri.IsLoopback) -or
    $uri.UserInfo -or $uri.Query -or $uri.Fragment -or $uri.AbsolutePath -ne '/') {
  throw 'Use the HTTPS root of the agreed test project (or a local loopback URL).'
}
$headers = @{
  apikey = $env:CASHBOOK_TEST_PUBLISHABLE_KEY
  Authorization = 'Bearer ' + $env:CASHBOOK_TEST_ACCESS_TOKEN
}
$body = @{
  mode = 'validate'
  apostleship_code = $ApostleshipCode
  rows = @(@{row_number = 2; overseership_code = $OverseershipCode; congregation_code = $CongregationCode; congregation_name = 'Example Congregation'})
} | ConvertTo-Json -Depth 6
Invoke-RestMethod -Method Post -Uri ($uri.AbsoluteUri.TrimEnd('/') + '/functions/v1/import-congregations') `
  -Headers $headers -ContentType 'application/json' -Body $body
