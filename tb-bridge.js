/**
 * 陪读蛙（Read Frog）for Thunderbird —— 邮件正文启动器
 *
 * 陪读蛙的界面（悬浮工具栏、划词条、译文节点）全部由它自己的 content-runtime
 * 这个 ES 模块渲染。浏览器版是 content-scripts/loader.js 在网页里 import() 它，
 * 但 loader.js 只匹配 http/https 与 file 协议，进不了 Thunderbird 的 mailbox:// 邮件文档。
 *
 * 这个文件只做一件事：用与 loader.js 完全相同的入口，把 content-runtime 拉起来。
 * 之后的一切——UI、渲染、翻译逻辑——都是陪读蛙作者的原代码，这里没有重写任何界面。
 *
 * loader.js 的约定（见其源码）：
 *   顶层页面  -> ["host", "selection", "side"]
 *   子框架    -> 只有显式声明才跑（__READ_FROG_CONTENT_PARTS__）
 * Thunderbird 的邮件正文通常是子框架，所以这里显式声明 host + selection，
 * 悬浮工具栏与划词条才能都出来。
 */
(function () {
  "use strict";

  if (window.__READ_FROG_TB_BRIDGE__) return;
  window.__READ_FROG_TB_BRIDGE__ = true;

  const api = globalThis.browser || globalThis.chrome;
  if (!api || !api.runtime || !api.runtime.id) return;

  const PARTS_TOP = ["host", "selection", "side"];
  const PARTS_FRAME = ["host", "selection"];
  const parts = window === window.top ? PARTS_TOP : PARTS_FRAME;

  const started = [];

  (async () => {
    try {
      const mod = await import(api.runtime.getURL("content-runtime.js"));
      const runner = mod && mod.default;
      if (!runner || typeof runner.runContentParts !== "function") {
        console.error("[RF-TB] content-runtime 入口异常", Object.keys(mod || {}));
        return;
      }
      await runner.runContentParts(parts);
      started.push(...parts);
    } catch (e) {
      // 最常见的两种：邮件文档被Thunderbird的 CSP 挡住模块加载，或者内容部分自身抛错。
      console.error("[RF-TB] 启动 content-runtime 失败", String((e && e.message) || e));
    }
  })();

  // 给设置页/诊断用：确认邮件面板里到底起了哪些部分。
  globalThis.__READ_FROG_TB_STARTED__ = () => started.slice();
})();