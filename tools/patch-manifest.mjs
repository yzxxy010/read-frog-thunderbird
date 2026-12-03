#!/usr/bin/env node
/**
 * 把上游 Read Frog 的 Firefox manifest 改写成 Thunderbird 能接受的 manifest。
 *
 * 用法：
 *   node tools/patch-manifest.mjs <上游解包目录>
 *
 * 只做「必要且最小」的改动，其余字段（版本号、图标、content_scripts、
 * web_accessible_resources、gecko id 等）原样保留，这样跟进上游新版时
 * 不会悄悄丢掉上游新增的清单项。
 *
 * 改动清单：
 *   1. background.scripts 前面插入 tb-shim.js / tb-inject.js
 *   2. 删掉 action、sidebar_action（Thunderbird 没有这两个清单键）
 *   3. 加 message_display_action（Thunderbird 的邮件阅读工具栏按钮）
 *   4. permissions: contextMenus -> menus，并补 Thunderbird 需要的邮件权限
 *   5. 去掉 world: "MAIN" 的内容脚本（Thunderbird 不支持 MAIN world）
 */

import fs from "node:fs";
import path from "node:path";

/** Thunderbird 161 认得的 menus 上下文（仅用于日志，运行期由 tb-shim.js 翻译） */
const TB_MENU_CONTEXTS = [
  "all", "all_message_attachments", "audio", "compose_action", "compose_action_menu",
  "compose_attachments", "compose_body", "editable", "folder_pane", "frame",
  "header_pane_link", "image", "link", "message_attachments", "message_display_action",
  "message_display_action_menu", "message_list", "page", "password", "selection",
  "tab", "tools_menu", "video",
];

/** 在 Firefox 里可用、在 Thunderbird 里没有对应实现的权限 */
const DROP_PERMISSIONS = new Set(["contextMenus", "sidePanel"]);

/** 陪读蛙在 Thunderbird 里额外需要的权限 */
const ADD_PERMISSIONS = ["menus", "messagesRead", "messagesModify", "accountsRead"];

function main() {
  const dir = process.argv[2];
  if (!dir) {
    console.error("用法: node tools/patch-manifest.mjs <上游解包目录>");
    process.exit(2);
  }

  const file = path.join(dir, "manifest.json");
  const mf = JSON.parse(fs.readFileSync(file, "utf8"));
  const changes = [];

  // 1. background：垫片必须在 background.js 之前跑
  if (!mf.background) mf.background = { type: "module", scripts: [] };
  const scripts = Array.isArray(mf.background.scripts) ? mf.background.scripts : [];
  const kept = scripts.filter((s) => s !== "tb-shim.js" && s !== "tb-inject.js");
  mf.background.scripts = ["tb-shim.js", "tb-inject.js", ...kept];
  mf.background.type = mf.background.type || "module";
  changes.push("background.scripts += tb-shim.js, tb-inject.js");

  // 2. 去掉 Thunderbird 没有的清单键
  if (mf.action) {
    delete mf.action;
    changes.push("删除 action（Thunderbird 无工具栏按钮）");
  }
  if (mf.sidebar_action) {
    delete mf.sidebar_action;
    changes.push("删除 sidebar_action（Thunderbird 无侧边栏）");
  }

  // 3. 邮件阅读工具栏按钮
  mf.message_display_action = {
    default_title: "陪读蛙：翻译这封邮件",
    default_icon: {
      16: "icon/16.png",
      32: "icon/32.png",
      48: "icon/48.png",
    },
  };
  changes.push("新增 message_display_action");

  // 4. 权限
  const perms = Array.isArray(mf.permissions) ? mf.permissions : [];
  const patched = perms.filter((p) => !DROP_PERMISSIONS.has(p));
  for (const p of ADD_PERMISSIONS) if (!patched.includes(p)) patched.push(p);
  mf.permissions = patched;
  changes.push(`permissions: [${perms.join(", ")}] -> [${patched.join(", ")}]`);

  // 5. Thunderbird 不支持 MAIN world 的内容脚本
  if (Array.isArray(mf.content_scripts)) {
    const before = mf.content_scripts.length;
    mf.content_scripts = mf.content_scripts.filter((cs) => cs.world !== "MAIN");
    const dropped = before - mf.content_scripts.length;
    if (dropped) changes.push(`content_scripts: 去掉 ${dropped} 个 world:MAIN 脚本`);
  }

  fs.writeFileSync(file, JSON.stringify(mf, null, 2) + "\n", "utf8");

  console.log(`==> manifest 已改写: ${mf.name} v${mf.version}`);
  for (const c of changes) console.log(`    - ${c}`);
  console.log(`    · Thunderbird menus 支持 ${TB_MENU_CONTEXTS.length} 个上下文，运行期由 tb-shim.js 翻译`);
}

main();