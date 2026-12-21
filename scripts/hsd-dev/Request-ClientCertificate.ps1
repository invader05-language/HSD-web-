#Requires -Version 7
[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidateSet('staging', 'production')]
    [string]$Environment,
    [Parameter(Mandatory)]
    [ValidatePattern('^[A-Za-z0-9._-]{1,60}$')]
    [string]$DeveloperId
)
$ErrorActionPreference = 'Stop'
$clientDirectory = Join-Path $PSScriptRoot "../../.hsd-dev/$Environment"
$null = New-Item -ItemType Directory -Path $clientDirectory -Force
$keyPath = Join-Path $clientDirectory 'client-key.pem'
$csrPath = Join-Path $clientDirectory 'client.csr.pem'
foreach ($path in @($keyPath, $csrPath, (Join-Path $clientDirectory 'client.pem'))) {
    if (Test-Path -LiteralPath $path) { throw "已有证书材料。请保留原文件并由维护者安排更换。" }
}
if ($IsWindows) {
    $access = Get-Acl -LiteralPath $clientDirectory
    $access.SetAccessRuleProtection($true, $false)
    $identity = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $permission = [Security.AccessControl.FileSystemAccessRule]::new(
        $identity, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow'
    )
    $access.AddAccessRule($permission)
    Set-Acl -LiteralPath $clientDirectory -AclObject $access
} else {
    & chmod 700 $clientDirectory
    if ($LASTEXITCODE -ne 0) { throw '无法限制证书目录权限' }
}
$rsa = [Security.Cryptography.RSA]::Create(3072)
try {
    $request = [Security.Cryptography.X509Certificates.CertificateRequest]::new(
        "CN=$DeveloperId", $rsa, [Security.Cryptography.HashAlgorithmName]::SHA256,
        [Security.Cryptography.RSASignaturePadding]::Pkcs1
    )
    [IO.File]::WriteAllText($keyPath, $rsa.ExportPkcs8PrivateKeyPem())
    if (!$IsWindows) { & chmod 600 $keyPath }
    [IO.File]::WriteAllText($csrPath, $request.CreateSigningRequestPem())
    Write-Output "只将证书申请文件交给维护者：$csrPath"
} finally {
    $rsa.Dispose()
}
