# 陪读蛙（Read Frog）for Thunderbird —— 一键构建
#
# 从 AMO 拉取官方 Read Frog xpi，套上 Thunderbird 适配补丁，重新打包成可安装的 xpi。
# 补丁只依赖 Firefox 与 Thunderbird 的 API 差异，不写死上游版本，跟进新版不用改代码。
#
# 用法：
#   pwsh tools/build.ps1                    # 自动取 AMO 上的最新版本
#   pwsh tools/build.ps1 -Version 1.64.2    # 指定上游版本
#   pwsh tools/build.ps1 -LocalXpi <path>   # 用本地已有的 xpi（离线）

[CmdletBinding()]
param(
    [string]$Version = "",
    [string]$LocalXpi = "",
    [string]$OutDir = ""
)

$ErrorActionPreference = "Stop"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$repo = Split-Path -Parent $here
if (-not $OutDir) { $OutDir = Join-Path $repo "dist" }

$Work = Join-Path ([System.IO.Path]::GetTempPath()) ("rf-tb-build-" + [Guid]::NewGuid().ToString("N").Substring(0, 8))
$Stage = Join-Path $Work "stage"
New-Item -ItemType Directory -Force $Work, $Stage, $OutDir | Out-Null

function Get-NodePath {
    $node = Get-Command node -ErrorAction SilentlyContinue
    if (-not $node) { throw "需要 Node.js（用于下载、清单改写与语法检查）" }
    return $node.Source
}

$nodeExe = Get-NodePath

try {
    # ---- 1. 拿到官方 xpi ----------------------------------------------------
    $baseXpi = Join-Path $Work "base.xpi"
    if ($LocalXpi) {
        Write-Host "==> 使用本地 xpi: $LocalXpi" -ForegroundColor Cyan
        Copy-Item $LocalXpi $baseXpi -Force
    }
    else {
        Write-Host "==> 从 AMO 获取官方 xpi" -ForegroundColor Cyan
        $dl = Join-Path $here "download-xpi.mjs"
        if ($Version) {
            & $nodeExe $dl --version $Version --out $baseXpi
        }
        else {
            & $nodeExe $dl --out $baseXpi
        }
        if ($LASTEXITCODE -ne 0) { throw "下载官方 xpi 失败" }
    }

    # ---- 2. 解包 ------------------------------------------------------------
    Write-Host "==> 解包官方 xpi" -ForegroundColor Cyan
    Add-Type -AssemblyName System.IO.Compression.FileSystem
    [System.IO.Compression.ZipFile]::ExtractToDirectory($baseXpi, $Stage)
    # META-INF 是 AMO 的签名清单，改了内容后必须丢掉，否则签名校验必失败
    Remove-Item (Join-Path $Stage "META-INF") -Recurse -Force -ErrorAction SilentlyContinue

    # ---- 3. 打补丁 ----------------------------------------------------------
    Write-Host "==> 套用 Thunderbird 适配补丁" -ForegroundColor Cyan
    Copy-Item (Join-Path $repo "tb-shim.js")       (Join-Path $Stage "tb-shim.js")       -Force
    Copy-Item (Join-Path $repo "tb-inject.js")     (Join-Path $Stage "tb-inject.js")     -Force
    Copy-Item (Join-Path $repo "tb-bridge.js")     (Join-Path $Stage "tb-bridge.js")     -Force
    & $nodeExe (Join-Path $here "patch-manifest.mjs") $Stage
    if ($LASTEXITCODE -ne 0) { throw "manifest 改写失败" }

    # ---- 4. 自检 ------------------------------------------------------------
    Write-Host "==> 语法与清单自检" -ForegroundColor Cyan
    foreach ($f in @("tb-shim.js", "tb-bridge.js", "tb-inject.js")) {
        & $nodeExe --check (Join-Path $Stage $f)
        if ($LASTEXITCODE -ne 0) { throw "$f 语法检查失败" }
    }

    $mf = Get-Content (Join-Path $Stage "manifest.json") -Raw | ConvertFrom-Json
    if (-not $mf.message_display_action) { throw "manifest 缺少 message_display_action" }
    if ($mf.background.scripts -notcontains "tb-shim.js") { throw "manifest 未挂载 tb-shim.js" }
    if ($mf.background.scripts -notcontains "tb-inject.js") { throw "manifest 未挂载 tb-inject.js" }
    if ($mf.permissions -notcontains "menus") { throw "manifest 缺少 menus 权限" }
    if ($mf.version -ne (Get-Content (Join-Path $Stage "manifest.json") -Raw | ConvertFrom-Json).version) { throw "版本读取失败" }
    Write-Host "    清单 OK：$($mf.name) v$($mf.version)" -ForegroundColor Green

    # ---- 5. 重新打包 --------------------------------------------------------
    Write-Host "==> 重新打包" -ForegroundColor Cyan
    $out = Join-Path $OutDir "read-frog-tb-$($mf.version).xpi"
    Remove-Item $out -Force -ErrorAction SilentlyContinue
    # 用 ZipFile 而不是 Compress-Archive：后者会把目录条目写进去，且压缩率更差
    $zip = [System.IO.Compression.ZipFile]::Open($out, [System.IO.Compression.ZipArchiveMode]::Create)
    try {
        $root = (Resolve-Path $Stage).Path
        foreach ($file in Get-ChildItem $Stage -Recurse -File) {
            $rel = $file.FullName.Substring($root.Length + 1).Replace('\', '/')
            [System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $zip, $file.FullName, $rel, [System.IO.Compression.CompressionLevel]::Optimal) | Out-Null
        }
    }
    finally { $zip.Dispose() }

    $sizeMb = [math]::Round((Get-Item $out).Length / 1MB, 2)
    Write-Host "==> 完成：$out ($sizeMb MB)" -ForegroundColor Green
    Write-Host ""
    Write-Host "安装：Thunderbird → 设置 → 附加组件和主题 → 齿轮 → 从文件安装附加组件…" -ForegroundColor Gray
    Write-Host "release 版需先把 xpinstall.signatures.required 设为 false，或使用 ESR / Developer Edition。" -ForegroundColor Gray
}
finally {
    Remove-Item $Work -Recurse -Force -ErrorAction SilentlyContinue
}