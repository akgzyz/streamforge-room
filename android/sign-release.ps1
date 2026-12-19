param([Parameter(Mandatory)][string]$BuildTools)
$ErrorActionPreference = 'Stop'
$keyFolder = Join-Path $env:LOCALAPPDATA 'zyz-signing'
$store = Join-Path $keyFolder 'zyz.p12'
$protected = Join-Path $keyFolder 'password.xml'
$release = Join-Path $PSScriptRoot 'app/build/outputs/apk/release'
$inputApk = Join-Path $release 'app-release-unsigned.apk'
$apk = Join-Path $release 'zyz.apk'
$signer = Join-Path $BuildTools 'apksigner.bat'
if (!(Test-Path -LiteralPath $inputApk)) { throw 'Compile assembleRelease primeiro.' }
if (!(Test-Path -LiteralPath $keyFolder)) {
    New-Item -ItemType Directory -Path $keyFolder | Out-Null
    $bytes = [byte[]]::new(32)
    [Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
    ConvertTo-SecureString ([Convert]::ToBase64String($bytes)) -AsPlainText -Force | Export-Clixml -LiteralPath $protected
}
try {
    $env:ZYZ_SIGN_PASS = [Net.NetworkCredential]::new('', (Import-Clixml -LiteralPath $protected)).Password
    if (!(Test-Path -LiteralPath $store)) {
        & (Join-Path $env:JAVA_HOME 'bin/keytool.exe') -genkeypair -alias zyz -dname 'CN=zyz' -keyalg RSA -keysize 3072 -validity 10000 -storetype PKCS12 -keystore $store -storepass:env ZYZ_SIGN_PASS
        if ($LASTEXITCODE) { throw 'Erro ao criar a assinatura do zyz.' }
    }
    & $signer sign --ks $store --ks-key-alias zyz --ks-pass env:ZYZ_SIGN_PASS --out $apk $inputApk
    if ($LASTEXITCODE) { throw 'Erro ao assinar o APK.' }
    & $signer verify --verbose $apk
    if ($LASTEXITCODE) { throw 'Erro na verificação.' }
} finally {
    $env:ZYZ_SIGN_PASS = $null
}
