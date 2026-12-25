# Assembles the hand-over folder handover\MiningSentry around MiningSentry.exe:
#   MiningSentry.exe          the program (put there before this script runs)
#   WebView2\                 the WebView2 Fixed Version Runtime, msedgewebview2.exe at its top
#   data\README.txt           what the data folder holds
#   README.txt                the owner's instructions
# The engine is fetched by the first route that works:
#   (a) the Edge enterprise product list, (b) the WebView2 download page,
#   (c) the Evergreen standalone installer, saved as WebView2-Setup.exe instead of WebView2\.
# The script fails only when the exe is missing or even route (c) cannot be fetched.

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$folder = Join-Path $PSScriptRoot 'MiningSentry'
$exe = Join-Path $folder 'MiningSentry.exe'
$engine = Join-Path $folder 'WebView2'
$engineExe = Join-Path $engine 'msedgewebview2.exe'
$installer = Join-Path $folder 'WebView2-Setup.exe'
$work = Join-Path ([IO.Path]::GetTempPath()) 'MiningSentry-handover'

$productListUrl = 'https://edgeupdates.microsoft.com/api/products?view=enterprise'
$downloadPageUrl = 'https://developer.microsoft.com/en-us/microsoft-edge/webview2/'
$installerUrl = 'https://go.microsoft.com/fwlink/?linkid=2124701'

# Returns the named property of a JSON object, or $null when it has none.
function Get-Prop {
    param([object] $Object, [string] $Name)
    if ($null -eq $Object) { return $null }
    $property = $Object.PSObject.Properties[$Name]
    if ($null -eq $property) { return $null }
    return $property.Value
}

# Logs a file's Authenticode signature and throws unless it is valid and Microsoft's.
function Assert-MicrosoftSignature {
    param([string] $Path, [string] $Label)
    $signature = Get-AuthenticodeSignature -LiteralPath $Path
    $subject = 'no signer'
    if ($null -ne $signature.SignerCertificate) { $subject = $signature.SignerCertificate.Subject }
    Write-Output "$Label signature: $($signature.Status), $subject"
    if ($signature.Status -ne 'Valid' -or $subject -notlike '*Microsoft Corporation*') {
        throw "$Label is not validly signed by Microsoft Corporation"
    }
}

# Expands a Fixed Version Runtime cab, moves its files up into WebView2\ and checks the engine.
function Install-EngineCab {
    param([string] $Cab)
    Write-Output "Cab size: $((Get-Item -LiteralPath $Cab).Length) bytes"
    $expanded = Join-Path $work 'expanded'
    if (Test-Path -LiteralPath $expanded) { Remove-Item -LiteralPath $expanded -Recurse -Force }
    New-Item -ItemType Directory -Path $expanded | Out-Null
    & expand.exe "-F:*" "$Cab" "$expanded" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "expand.exe ended with code $LASTEXITCODE" }
    $found = @(Get-ChildItem -LiteralPath $expanded -Recurse -File -Filter 'msedgewebview2.exe')
    if ($found.Count -eq 0) { throw 'the cab holds no msedgewebview2.exe' }
    $top = $found[0].DirectoryName
    New-Item -ItemType Directory -Path $engine -Force | Out-Null
    Get-ChildItem -LiteralPath $top -Force | Move-Item -Destination $engine
    if (-not (Test-Path -LiteralPath $engineExe -PathType Leaf)) {
        throw 'msedgewebview2.exe is not at the top of WebView2\'
    }
    $files = Get-ChildItem -LiteralPath $engine -Recurse -File | Measure-Object -Property Length -Sum
    Write-Output "WebView2 folder: $($files.Count) files, $($files.Sum) bytes"
    Assert-MicrosoftSignature -Path $engineExe -Label 'Engine'
}

# Route (a): a product named *WebView2* in the enterprise list with a Windows x64 cab.
function Get-EngineFromProductList {
    $products = @(Invoke-RestMethod -Uri $productListUrl -UseBasicParsing)
    $candidates = @()
    foreach ($product in $products) {
        $name = [string](Get-Prop $product 'Product')
        if ($name -notlike '*WebView2*') { continue }
        foreach ($release in @(Get-Prop $product 'Releases')) {
            if ((Get-Prop $release 'Platform') -ne 'Windows') { continue }
            if ((Get-Prop $release 'Architecture') -ne 'x64') { continue }
            foreach ($artifact in @(Get-Prop $release 'Artifacts')) {
                $location = [string](Get-Prop $artifact 'Location')
                if ($location -like '*.cab') {
                    $candidates += [pscustomobject]@{
                        Version  = [version](Get-Prop $release 'ProductVersion')
                        Location = $location
                        Hash     = [string](Get-Prop $artifact 'Hash')
                    }
                }
            }
        }
    }
    if ($candidates.Count -eq 0) { throw 'the list has no WebView2 product with a Windows x64 cab' }
    $pick = $candidates | Sort-Object -Property Version -Descending | Select-Object -First 1
    $cab = Join-Path $work 'engine.cab'
    Invoke-WebRequest -Uri $pick.Location -OutFile $cab -UseBasicParsing
    if ($pick.Hash) {
        $actual = (Get-FileHash -LiteralPath $cab -Algorithm SHA256).Hash
        if ($actual -ne $pick.Hash) { throw "the cab's SHA-256 $actual differs from the list's $($pick.Hash)" }
    }
    Install-EngineCab -Cab $cab
}

# Route (b): a FixedVersionRuntime x64 cab link on the WebView2 download page.
function Get-EngineFromDownloadPage {
    $page = Invoke-WebRequest -Uri $downloadPageUrl -UseBasicParsing
    $html = $page.Content -replace '\\/', '/' -replace '\\u002[Ff]', '/'
    $links = @([regex]::Matches($html, 'https?://[^"''\s<>\\]+?FixedVersionRuntime\.[\d.]+\.x64\.cab') |
        ForEach-Object { $_.Value } | Select-Object -Unique)
    if ($links.Count -eq 0) { throw 'the page carries no FixedVersionRuntime x64 cab link' }
    $pick = $links | Sort-Object -Descending -Property {
        [version]([regex]::Match($_, 'FixedVersionRuntime\.([\d.]+)\.x64\.cab').Groups[1].Value)
    } | Select-Object -First 1
    $cab = Join-Path $work 'engine.cab'
    Invoke-WebRequest -Uri $pick -OutFile $cab -UseBasicParsing
    Install-EngineCab -Cab $cab
}

# Route (c): the Evergreen standalone installer beside the exe, noted in the README.
function Get-EngineInstaller {
    Invoke-WebRequest -Uri $installerUrl -OutFile $installer -UseBasicParsing
    Write-Output "Installer size: $((Get-Item -LiteralPath $installer).Length) bytes"
    Assert-MicrosoftSignature -Path $installer -Label 'Installer'
    $readme = Join-Path $folder 'README.txt'
    $changed = 0
    $lines = foreach ($line in @(Get-Content -LiteralPath $readme)) {
        if ($line -eq 'Nothing needs to be installed: keep the files of this folder together and') {
            'Keep the files of this folder together and'
            $changed++
        } elseif ($line -like '  WebView2\ *') {
            '  WebView2-Setup.exe the installer of the window engine (see the note below)'
            $changed++
        } else {
            $line
        }
        if ($line -like '  README.txt *') {
            ''
            'Note: this copy carries WebView2-Setup.exe instead of the WebView2\ folder.'
            'If the window does not appear, double-click WebView2-Setup.exe once, let it'
            'finish, then start MiningSentry.exe again.'
            $changed++
        }
    }
    if ($changed -ne 3) { throw 'README.txt does not have the lines the installer note replaces' }
    Set-Content -LiteralPath $readme -Encoding ascii -Value $lines
}

if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw "MiningSentry.exe is missing in $folder" }
if (Test-Path -LiteralPath $work) { Remove-Item -LiteralPath $work -Recurse -Force }
New-Item -ItemType Directory -Path $work | Out-Null

$data = Join-Path $folder 'data'
New-Item -ItemType Directory -Path $data -Force | Out-Null
Set-Content -LiteralPath (Join-Path $data 'README.txt') -Encoding ascii -Value @(
    'This folder holds the data of Mining Sentry: the database (mining_sentry.db),',
    'the settings (settings.json), the place of the window (window.json), the',
    'recordings, the program log and the window engine''s cache. Keep it beside',
    'MiningSentry.exe; copy it together with the program to move the history to',
    'another PC.'
)
Get-Content -LiteralPath (Join-Path $PSScriptRoot 'README.txt') |
    Set-Content -LiteralPath (Join-Path $folder 'README.txt') -Encoding ascii

$route = $null
$routes = @(
    @{ Name = '(a) enterprise product list'; Fetch = ${function:Get-EngineFromProductList} },
    @{ Name = '(b) WebView2 download page'; Fetch = ${function:Get-EngineFromDownloadPage} }
)
foreach ($candidate in $routes) {
    try {
        & $candidate.Fetch
        $route = $candidate.Name
        break
    } catch {
        Write-Output "Route $($candidate.Name) not available: $($_.Exception.Message)"
        if (Test-Path -LiteralPath $engine) { Remove-Item -LiteralPath $engine -Recurse -Force }
    }
}
if ($null -eq $route) {
    Get-EngineInstaller
    $route = '(c) Evergreen standalone installer as WebView2-Setup.exe'
}
Remove-Item -LiteralPath $work -Recurse -Force

Write-Output "Route taken: $route"
if (Test-Path -LiteralPath $engineExe -PathType Leaf) {
    Write-Output "WebView2 runtime version: $((Get-Item -LiteralPath $engineExe).VersionInfo.FileVersion)"
}
Write-Output "Folder contents: $((Get-ChildItem -LiteralPath $folder -Name) -join ', ')"
Write-Output "MiningSentry.exe size: $((Get-Item -LiteralPath $exe).Length) bytes"
$total = (Get-ChildItem -LiteralPath $folder -Recurse -File | Measure-Object -Property Length -Sum).Sum
Write-Output "Folder size: $total bytes"
