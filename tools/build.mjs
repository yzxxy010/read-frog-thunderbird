#!/usr/bin/env node
/**
 * Read Frog for Thunderbird —— 构建核心（本地与 CI 共用）
 *
 * 输入：上游 Firefox 包（zip / xpi），解包后与 AMO 的 xpi 结构一致。
 * 输出：套好补丁的 xpi，以及一份构建信息 JSON。
 *
 * 用法：
 *   node tools/build.mjs --src <上游 zip/xpi> --out <输出 xpi> [--info <json>]
 *   node tools/build.mjs --from-github v1.64.2 --out dist/read-frog-tb-1.64.2.xpi
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import zlib from "node:zlib";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.dirname(HERE);

const log = (msg) => console.log(msg);

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--src") out.src = argv[++i];
    else if (a === "--out") out.out = argv[++i];
    else if (a === "--info") out.info = argv[++i];
    else if (a === "--from-github") out.githubTag = argv[++i];
    else if (a === "--version") out.version = argv[++i];
    else throw new Error(`未知参数: ${a}`);
  }
  return out;
}

/* ======== zip 读写（纯 Node，不依赖外部命令） ======== */

function unzip(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  const buf = fs.readFileSync(src);
  const root = path.resolve(dest);

  for (const entry of readZip(buf)) {
    if (entry.isDir) continue;
    const target = path.resolve(dest, entry.name);
    if (!target.startsWith(root + path.sep)) throw new Error("非法路径: " + entry.name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, entry.data);
  }
}

/** 读 zip：走中央目录，支持 stored(0) 与 deflate(8) */
function readZip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 66000); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd === -1) throw new Error("不是有效的 zip 文件");

  const count = buf.readUInt16LE(eocd + 10);
  let off = buf.readUInt32LE(eocd + 16);
  const out = [];

  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(off) !== 0x02014b50) throw new Error("中央目录损坏");
    const method = buf.readUInt16LE(off + 10);
    const compSize = buf.readUInt32LE(off + 20);
    const nameLen = buf.readUInt16LE(off + 28);
    const extraLen = buf.readUInt16LE(off + 30);
    const commentLen = buf.readUInt16LE(off + 32);
    const localOff = buf.readUInt32LE(off + 42);
    const name = buf.toString("utf8", off + 46, off + 46 + nameLen);

    const lNameLen = buf.readUInt16LE(localOff + 26);
    const lExtraLen = buf.readUInt16LE(localOff + 28);
    const dataStart = localOff + 30 + lNameLen + lExtraLen;
    const raw = buf.subarray(dataStart, dataStart + compSize);

    let data;
    if (method === 0) data = raw;
    else if (method === 8) data = zlib.inflateRawSync(raw);
    else throw new Error("不支持的压缩方式 " + method + ": " + name);

    out.push({ name, isDir: name.endsWith("/"), data });
    off += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** 写 zip：统一用 deflate，不写目录条目 */
function zipTree(srcDir, outFile) {
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.rmSync(outFile, { force: true });

  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) walk(full);
      else files.push(path.relative(srcDir, full).replace(/\\/g, "/"));
    }
  };
  walk(srcDir);
  files.sort();

  const parts = [];
  const central = [];
  let offset = 0;

  for (const rel of files) {
    const data = fs.readFileSync(path.join(srcDir, rel));
    const nameBuf = Buffer.from(rel, "utf8");
    const crc = crc32(data) >>> 0;
    const deflated = zlib.deflateRawSync(data, { level: 6 });
    // 压缩反而变大时退回 stored
    const useDeflate = deflated.length < data.length;
    const payload = useDeflate ? deflated : data;
    const method = useDeflate ? 8 : 0;

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50 >>> 0, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x21, 12);
    local.writeUInt32LE(crc >>> 0, 14);
    local.writeUInt32LE(payload.length >>> 0, 18);
    local.writeUInt32LE(data.length >>> 0, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    parts.push(local, nameBuf, payload);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50 >>> 0, 0);
    cd.writeUInt16LE(0x031e, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0x0800, 8);
    cd.writeUInt16LE(method, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0x21, 14);
    cd.writeUInt32LE(crc >>> 0, 16);
    cd.writeUInt32LE(payload.length >>> 0, 20);
    cd.writeUInt32LE(data.length >>> 0, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    cd.writeUInt32LE(offset >>> 0, 42);

    central.push(cd, nameBuf);
    offset += local.length + nameBuf.length + payload.length;
  }

  const centralBuf = Buffer.concat(central);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50 >>> 0, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length >>> 0, 12);
  eocd.writeUInt32LE(offset >>> 0, 16);
  eocd.writeUInt16LE(0, 20);

  fs.writeFileSync(outFile, Buffer.concat([...parts, centralBuf, eocd]));
}

// 必须用 Uint32Array：Int32Array 会把表值存成负数，
// 查表结果再参与按位运算就会把符号带进最终 crc。
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1) >>> 0;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = (CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)) >>> 0;
  }
  return (c ^ 0xffffffff) >>> 0;
}

/* ======== 清单改写（与 patch-manifest.mjs 同逻辑） ======== */

const DROP_PERMISSIONS = new Set(["contextMenus", "sidePanel"]);
const ADD_PERMISSIONS = ["menus", "messagesRead", "messagesModify", "accountsRead"];

function patchManifest(dir) {
  const file = path.join(dir, "manifest.json");
  const mf = JSON.parse(fs.readFileSync(file, "utf8"));
  const changes = [];

  if (!mf.background) mf.background = { type: "module", scripts: [] };
  const scripts = Array.isArray(mf.background.scripts) ? mf.background.scripts : [];
  const kept = scripts.filter((s) => s !== "tb-shim.js" && s !== "tb-inject.js");
  mf.background.scripts = ["tb-shim.js", "tb-inject.js", ...kept];
  mf.background.type = mf.background.type || "module";
  changes.push("background.scripts += tb-shim.js, tb-inject.js");

  if (mf.action) { delete mf.action; changes.push("删除 action"); }
  if (mf.sidebar_action) { delete mf.sidebar_action; changes.push("删除 sidebar_action"); }

  mf.message_display_action = {
    default_title: "陪读蛙：翻译这封邮件",
    default_icon: { 16: "icon/16.png", 32: "icon/32.png", 48: "icon/48.png" },
  };
  changes.push("新增 message_display_action");

  const perms = Array.isArray(mf.permissions) ? mf.permissions : [];
  const patched = perms.filter((p) => !DROP_PERMISSIONS.has(p));
  for (const p of ADD_PERMISSIONS) if (!patched.includes(p)) patched.push(p);
  mf.permissions = patched;
  changes.push(`permissions: ${perms.length} -> ${patched.length}`);

  if (Array.isArray(mf.content_scripts)) {
    const before = mf.content_scripts.length;
    mf.content_scripts = mf.content_scripts.filter((cs) => cs.world !== "MAIN");
    const dropped = before - mf.content_scripts.length;
    if (dropped) changes.push(`content_scripts 去掉 ${dropped} 个 world:MAIN`);
  }

  fs.writeFileSync(file, JSON.stringify(mf, null, 2) + "\n", "utf8");
  return { version: mf.version, changes };
}

/* ======== 校验 ======== */

function syntaxCheck(dir) {
  for (const f of ["tb-shim.js", "tb-bridge.js", "tb-inject.js"]) {
    execFileSync(process.execPath, ["--check", path.join(dir, f)], { stdio: "inherit" });
    log(`    语法 OK: ${f}`);
  }
}

function verifyManifest(dir) {
  const mf = JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8"));
  const errors = [];
  if (!mf.message_display_action) errors.push("缺少 message_display_action");
  if (!mf.background.scripts.includes("tb-shim.js")) errors.push("未挂载 tb-shim.js");
  if (!mf.background.scripts.includes("tb-inject.js")) errors.push("未挂载 tb-inject.js");
  if (!mf.permissions.includes("menus")) errors.push("缺少 menus 权限");
  if (mf.action) errors.push("action 未被移除");
  if (mf.sidebar_action) errors.push("sidebar_action 未被移除");
  for (const f of ["tb-shim.js", "tb-bridge.js", "tb-inject.js", "manifest.json", "background.js", "content-runtime.js"]) {
    if (!fs.existsSync(path.join(dir, f))) errors.push(`缺少文件 ${f}`);
  }
  if (errors.length) throw new Error("清单校验失败:\n  - " + errors.join("\n  - "));
  log(`    清单 OK: v${mf.version}`);
  return mf.version;
}

/* ======== 下载上游（可选） ======== */

async function fetchFromGitHub(tag) {
  const ver = tag.replace(/^v/, "");
  const url = `https://github.com/mengxi-ream/read-frog/releases/download/${tag}/read-frogextension-${ver}-firefox.zip`;
  log(`==> 下载上游 ${tag}`);
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}: ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  const tmp = path.join(os.tmpdir(), `rf-up-${ver}-${Date.now()}.zip`);
  fs.writeFileSync(tmp, buf);
  log(`    保存 ${tmp} (${(buf.length / 1024 / 1024).toFixed(2)} MB)`);
  return tmp;
}

/* ======== 主流程 ======== */

async function main() {
  const args = parseArgs(process.argv.slice(2));

  let src = args.src;
  if (args.githubTag) src = await fetchFromGitHub(args.githubTag);
  if (!src) throw new Error("需要 --src <zip/xpi> 或 --from-github <tag>");
  src = path.resolve(src);
  if (!fs.existsSync(src)) throw new Error(`源文件不存在: ${src}`);

  const out = path.resolve(args.out || path.join(REPO, "dist", "read-frog-tb.xpi"));
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), "rf-stage-"));

  try {
    log("==> 解包上游");
    unzip(src, stage);
    fs.rmSync(path.join(stage, "META-INF"), { recursive: true, force: true });

    log("==> 套用适配补丁");
    for (const f of ["tb-shim.js", "tb-bridge.js", "tb-inject.js"]) {
      fs.copyFileSync(path.join(REPO, f), path.join(stage, f));
      log(`    拷入 ${f}`);
    }
    const { version } = patchManifest(stage);
    log(`    清单改写完成（上游 v${version}）`);

    log("==> 自检");
    syntaxCheck(stage);
    verifyManifest(stage);

    log("==> 打包");
    zipTree(stage, out);
    const size = fs.statSync(out).size;
    log(`==> 完成: ${out} (${(size / 1024 / 1024).toFixed(2)} MB)`);

    const info = {
      upstreamVersion: version,
      upstreamSource: args.githubTag ? `github:${args.githubTag}` : path.basename(src),
      builtAt: new Date().toISOString(),
      size,
    };
    if (args.info) {
      fs.writeFileSync(args.info, JSON.stringify(info, null, 2) + "\n", "utf8");
      log(`==> 构建信息: ${args.info}`);
    }
    console.log(`::version::${version}`);
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}

main().catch((e) => { console.error("ERR", e.message); process.exit(1); });