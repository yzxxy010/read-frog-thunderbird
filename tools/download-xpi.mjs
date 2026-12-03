#!/usr/bin/env node
/**
 * 从 AMO 下载官方 Read Frog xpi。
 *
 * 用法：
 *   node tools/download-xpi.mjs                      # 取 AMO 上最新版本
 *   node tools/download-xpi.mjs --version 1.64.2     # 指定版本
 *   node tools/download-xpi.mjs --out ./base.xpi     # 指定输出路径
 */

import fs from "node:fs";
import path from "node:path";

const SLUG = "read-frog-open-ai-translator";
const AMO_API = `https://addons.mozilla.org/api/v5/addons/addon/${SLUG}/`;

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--version") out.version = argv[++i];
    else if (a === "--out") out.out = argv[++i];
    else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`未知参数: ${a}`);
  }
  return out;
}

async function fetchJson(url) {
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`GET ${url} -> HTTP ${res.status}`);
  return res.json();
}

async function resolveVersion(wanted) {
  if (wanted) return wanted;
  const meta = await fetchJson(AMO_API);
  return meta.current_version.version;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log("用法: node tools/download-xpi.mjs [--version X] [--out file]");
    return;
  }

  const version = await resolveVersion(args.version);
  const out = args.out ? path.resolve(args.out) : path.resolve(`read_frog_open_ai_translator-${version}.xpi`);

  // AMO 的稳定下载入口：/downloads/file/<file_id>/<filename>
  // 先查版本表拿到 file_id，避免依赖 latest 重定向（latest 不一定是我们要的版本）
  const versions = await fetchJson(`${AMO_API}versions/?page_size=50`);
  const entry = (versions.results || []).find((v) => v.version === version);
  if (!entry) {
    const known = (versions.results || []).map((v) => v.version).join(", ");
    throw new Error(`AMO 上找不到版本 ${version}。可用: ${known}`);
  }

  const url = entry.file.url;
  console.log(`==> 下载 ${version}（${(entry.file.size / 1024 / 1024).toFixed(2)} MB）`);
  const res = await fetch(url, { redirect: "follow" });
  if (!res.ok) throw new Error(`下载失败 HTTP ${res.status}: ${url}`);

  const buf = Buffer.from(await res.arrayBuffer());
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, buf);
  console.log(`==> 保存 ${out} (${(buf.length / 1024 / 1024).toFixed(2)} MB)`);
}

main().catch((e) => {
  console.error("ERR", e.message);
  process.exit(1);
});