# 陪读蛙（Read Frog）for Thunderbird —— 一键构建（Windows 习惯用法）
#
# 真正的构建逻辑在 build.mjs（纯 Node），这里只是包一层，方便双击/记命令。
# 跨平台请直接用：node tools/build.mjs --from-github v1.64.2 --out dist/xxx.xpi
#
# 用法：
#   pwsh tools/build.ps1                       # 自动取上游最新 tag
#   pwsh tools/build.ps1 -Version 1.64.2       # 指定上游版本
#   pwsh tools/build.ps1 -LocalXpi <path>      # 用本地已有的上游 zip/xpi（离线）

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
New-Item -ItemType Directory -Force $OutDir | Out-Null

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) { throw "需要 Node.js 20+（https://nodejs.org）" }

$buildMjs = Join-Path $here "build.mjs"

if ($LocalXpi) {
    Write-Host "==> 使用本地上游包: $LocalXpi" -ForegroundColor Cyan
    # 版本号从上游包里读，交给 build.mjs 输出
    & $node.Source $buildMjs --src $LocalXpi --out (Join-Path $OutDir "read-frog-tb-local.xpi")
    exit $LASTEXITCODE
}

if (-not $Version) {
    Write-Host "==> 查询上游最新 Release" -ForegroundColor Cyan
    $tag = & $node.Source -e "fetch('https://api.github.com/repos/mengxi-ream/read-frog/releases/latest',{headers:{'User-Agent':'rf-tb'}}).then(r=>r.json()).then(j=>console.log(j.tag_name))"
    if ($LASTEXITCODE -ne 0 -or -not $tag) { throw "查询上游版本失败" }
    $Version = $tag.TrimStart("v")
}
else {
    $tag = "v$Version"
}

$out = Join-Path $OutDir "read-frog-tb-$Version.xpi"
Write-Host "==> 构建上游 $tag" -ForegroundColor Cyan
& $node.Source $buildMjs --from-github $tag --out $out
if ($LASTEXITCODE -ne 0) { throw "构建失败" }

Write-Host ""
Write-Host "安装：Thunderbird → 设置 → 附加组件和主题 → 齿轮 → 从文件安装附加组件…" -ForegroundColor Gray
Write-Host "release 版需先把 xpinstall.signatures.required 设为 false，或使用 ESR / Developer Edition。" -ForegroundColor Gray