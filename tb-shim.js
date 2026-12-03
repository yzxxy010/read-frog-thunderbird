/**
 * 陪读蛙（Read Frog）for Thunderbird —— 兼容垫片
 *
 * 这个文件在 background.js 之前执行。它不改动陪读蛙的任何界面与业务代码，
 * 只补齐 Thunderbird 与 Firefox 之间的 API 差异，让原版陪读蛙能在
 * Thunderbird 里跑起来——设置页、悬浮球、划词卡片都是作者原本的 UI。
 *
 * 已实测（Thunderbird 161.0）：装好后邮件正文里会出现
 *   <read-frog>（悬浮工具栏，shadow DOM，4 个按钮）
 *   <read-frog-selection>（划词条，shadow DOM）
 * 两者都是陪读蛙自己的 Web Component，样式同样是它原本的 Tailwind 构建产物。
 */

(function (global) {
  "use strict";

  const api = global.browser || global.chrome;
  if (!api || !api.runtime || !api.runtime.id) return;

  const log = (...args) => {
    try { console.error("[RF-TB]", ...args); } catch (e) { /* ignore */ }
  };

  const noop = () => Promise.resolve();
  const noopSync = () => { };
  const eventStub = { addListener: noopSync, removeListener: noopSync, hasListener: () => false };

  // ----------------------------------------------------------------------------------------------------------------------------------------------------------------
  // 1. action：Thunderbird 没有浏览器工具栏按钮
  // Thunderbird 只有 messageDisplayAction（邮件阅读工具栏上的按钮）。
  // 陪读蛙启动时会调用 browser.action.getUserSettings()，缺这个 API 会直接抛异常，
  // 所以这里用 messageDisplayAction 顶上，并补上它没有的方法。
  // --------------------------------------------------------------------------------------------------------------------------------------------------------------------------

  if (!api.action) {
    const mda = api.messageDisplayAction;
    const stub = {
      getUserSettings: () => Promise.resolve({ isOnToolbar: false, isPinned: false }),
      getBadgeText: () => Promise.resolve(""),
      setBadgeText: noop,
      getBadgeBackgroundColor: () => Promise.resolve([0, 0, 0, 0]),
      setBadgeBackgroundColor: noop,
      setBadgeTextColor: noop,
      getTitle: () => Promise.resolve(""),
      setTitle: noop,
      setIcon: noop,
      getPopup: () => Promise.resolve(""),
      setPopup: noop,
      openPopup: noop,
      enable: noop,
      disable: noop,
      isEnabled: () => Promise.resolve(false),
      onClicked: eventStub,
    };

    if (mda) {
      const bind = (name) => (mda[name] ? mda[name].bind(mda) : noop);
      stub.setTitle = bind("setTitle");
      stub.setIcon = bind("setIcon");
      stub.setBadgeText = bind("setBadgeText");
      stub.setBadgeBackgroundColor = bind("setBadgeBackgroundColor");
      stub.openPopup = bind("openPopup");
      stub.onClicked = mda.onClicked || eventStub;
    }

    api.action = stub;
    log("action -> messageDisplayAction");
  }

  // ----------------------------------------------------------------------------------------------------------------------------------------------------------------
  // 2. contextMenus -> menus
  // Thunderbird 的 MV3 把右键菜单 API 改名为 menus，并且没有浏览器版的
  // message_display 上下文。邮件正文是 mailbox:// 文档，右键落在 frame/page 上，
  // 所以把陪读蛙用到的上下文翻译成 Thunderbird 认的取值。
  // --------------------------------------------------------------------------------------------------------------------------------------------------------------------------

  if (!api.contextMenus && api.menus) {
    const ALLOWED = new Set([
      "all", "all_message_attachments", "audio", "compose_action", "compose_action_menu",
      "compose_attachments", "compose_body", "editable", "folder_pane", "frame",
      "header_pane_link", "image", "link", "message_attachments", "message_display_action",
      "message_display_action_menu", "message_list", "page", "password", "selection",
      "tab", "tools_menu", "video",
    ]);
    const ALIAS = { message_display: ["page", "frame"], browser_action: ["action"] };

    const translateContexts = (contexts) => {
      if (!Array.isArray(contexts)) return ["page"];
      const out = new Set();
      for (const raw of contexts) {
        const alias = ALIAS[raw];
        if (alias) alias.forEach((c) => out.add(c));
        else out.add(raw === "all" || ALLOWED.has(raw) ? raw : "page");
      }
      return [...out];
    };

    const mapProps = (props) => (props && typeof props === "object" && props.contexts
      ? { ...props, contexts: translateContexts(props.contexts) }
      : props);

    api.contextMenus = {
      create: (props, cb) => api.menus.create(mapProps(props), cb),
      update: (id, props, cb) => api.menus.update(id, mapProps(props), cb),
      remove: (id, cb) => api.menus.remove(id, cb),
      removeAll: (cb) => api.menus.removeAll(cb),
      refresh: () => (api.menus.refresh ? api.menus.refresh() : undefined),
      onClicked: api.menus.onClicked,
      onShown: api.menus.onShown || eventStub,
      onHidden: api.menus.onHidden || eventStub,
      ACTION_MENU_TOP_LEVEL_LIMIT: api.menus.ACTION_MENU_TOP_LEVEL_LIMIT,
    };
    log("contextMenus -> menus");
  }

  // ----------------------------------------------------------------------------------------------------------------------------------------------------------------
  // 3. offscreen：Thunderbird 没有，Edge TTS 退化为不可用
  // 陪读蛙用 offscreen 文档播放合成的语音。Thunderbird 没有这个 API 时它会自己
  // 报不支持；这里给个空实现，避免它去创建不存在的文档而抛未捕获异常。
  // --------------------------------------------------------------------------------------------------------------------------------------------------------------------------

  if (!api.offscreen) {
    api.offscreen = {
      createDocument: () => Promise.reject(new Error("offscreen is unavailable in Thunderbird")),
      closeDocument: () => Promise.resolve(),
      hasDocument: () => Promise.resolve(false),
    };
  }

  // ----------------------------------------------------------------------------------------------------------------------------------------------------------------
  // 4. sidebarAction：Thunderbird 没有侧边栏
  // --------------------------------------------------------------------------------------------------------------------------------------------------------------------------

  if (!api.sidebarAction) {
    api.sidebarAction = {
      open: () => Promise.reject(new Error("sidebarAction is unavailable in Thunderbird")),
      close: () => Promise.resolve(),
      isOpen: () => Promise.resolve(false),
      setPanel: noop,
      setTitle: noop,
      setIcon: noop,
    };
  }

  // ----------------------------------------------------------------------------------------------------------------------------------------------------------------
  // 5. tabs：把 Thunderbird 自己的窗口挡在外面
  // 陪读蛙用 tabs.query({active:true,currentWindow:true}) 判断「当前网页」并把内容脚本
  // 注入进去。Thunderbird 里这个查询会返回 mail / messageDisplay 类型的 tab，
  // 邮件面板注入由 tb-inject.js 单独负责，所以这里把非网页 tab 过滤掉。
  // --------------------------------------------------------------------------------------------------------------------------------------------------------------------------

  if (api.tabs && api.tabs.query) {
    const isWebTab = (tab) => {
      if (!tab) return false;
      const type = String(tab.type || "");
      if (type === "mail" || type === "messageDisplay" || type === "content") return false;
      return /^(https?|file):/.test(String(tab.url || ""));
    };

    const rawQuery = api.tabs.query.bind(api.tabs);
    api.tabs.query = async (info) => {
      const tabs = await rawQuery(info);
      if (!Array.isArray(tabs)) return tabs;
      return tabs.filter(isWebTab);
    };

    if (api.tabs.sendMessage) {
      const rawSend = api.tabs.sendMessage.bind(api.tabs);
      api.tabs.sendMessage = async (tabId, message, options) => {
        try {
          return await rawSend(tabId, message, options);
        } catch (e) {
          // 没有内容脚本的面板（about:blank 占位）静默失败，避免未捕获的 rejection。
          return undefined;
        }
      };
    }
  }

  log("Thunderbird shim ready");
})(globalThis);