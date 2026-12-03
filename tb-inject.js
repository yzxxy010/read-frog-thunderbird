/**
 * 陪读蛙（Read Frog）for Thunderbird —— 邮件面板注入器
 *
 * Thunderbird 不会把清单里的 message_display_scripts 或通过
 * scripting.messageDisplay 注册的脚本可靠地注入到邮件文档里（161.0 实测两者都到不了）。
 * 它提供的是 messageDisplay.onMessagesDisplayed 事件，每显示一封邮件都会触发，
 * 这里就从这个事件把 tb-bridge.js 注入进邮件面板（含所有子框架），
 * 再由桥接脚本启动陪读蛙自己的 content-runtime。
 */

(function () {
  "use strict";

  const api = globalThis.browser || globalThis.chrome;
  if (!api || !api.scripting) return;

  const BRIDGE_FILE = "tb-bridge.js";
  const recent = new Map();

  async function inject(tabId) {
    if (tabId == null) return;
    const last = recent.get(tabId) || 0;
    if (Date.now() - last < 1000) return;
    recent.set(tabId, Date.now());

    try {
      // allFrames：邮件正文可能在 about:message 的子框架里，悬浮球要求顶层，
      // 划词条要求每个框架各一份，所以两边都得注入。
      await api.scripting.executeScript({
        target: { tabId, allFrames: true },
        files: [BRIDGE_FILE],
      });
    } catch (e) {
      // about:blank 占位、已销毁的面板会抛错，忽略即可。
    }
  }

  if (api.messageDisplay && api.messageDisplay.onMessagesDisplayed) {
    api.messageDisplay.onMessagesDisplayed.addListener((tab) => {
      if (tab && tab.id != null) inject(tab.id);
    });
  }

  // 兜底：面板重新加载（切换邮件、恢复会话）时也补一次。
  if (api.tabs && api.tabs.onUpdated) {
    api.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
      if (!tab || tab.type !== "messageDisplay") return;
      if (changeInfo.status !== "complete") return;
      inject(tabId);
    });
  }

  // 扩展启动时已经打开的邮件面板不会再触发 onMessagesDisplayed，主动扫一遍。
  (async () => {
    try {
      const tabs = await api.tabs.query({});
      for (const tab of tabs) {
        if (tab && tab.type === "messageDisplay") await inject(tab.id);
      }
    } catch (e) { /* ignore */ }
  })();
})();