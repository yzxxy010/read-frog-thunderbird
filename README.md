# 陪读蛙（Read Frog）for Thunderbird

把开源项目 [**陪读蛙 / Read Frog**](https://github.com/mengxi-ream/read-frog)（GPL-3.0）搬进 Mozilla Thunderbird 邮件客户端的适配版。

> 界面**全部是陪读蛙自己的**：设置页、悬浮工具栏、划词卡片用的都是作者原版的 Web Component 与 Tailwind 构建产物。这个仓库只补了一层 Thunderbird 的 API 兼容垫片，没有重画任何一个界面。

---

## 一、先回答：有没有现成的 Thunderbird 版？

**没有。** 查过的地方：

| 来源 | 结论 |
|---|---|
| 上游仓库 [mengxi-ream/read-frog](https://github.com/mengxi-ream/read-frog) | 只有 Chrome / Edge / Firefox 三个渠道，无 Thunderbird |
| 上游 issue [#1074](https://github.com/mengxi-ream/read-frog/issues/1074)<br>「提供适用于电子邮件客户端 Thunderbird 的翻译插件」 | 提出当天被作者以 `not_planned` 关闭；作者在 LINUX DO 也说过「暂时不会做，个人能力有限」 |
| AMO / Thunderbird Add-ons | 无 Thunderbird 条目 |
| 社区分支 | 只有 Tampermonkey 油猴移植（[rong6/read-frog](https://github.com/rong6/read-frog)），面向手机浏览器，不是 Thunderbird |

所以有了这个仓库。思路是**给原版打补丁而不是重写**，这样才能保住原版 UI。

---

## 二、为什么不能直接装原版 xpi

直接在 Thunderbird 里装上游的 `read_frog_open_ai_translator-1.64.x.xpi`，后台第一行就崩：

```
TypeError: can't access property "getUserSettings", (intermediate value).action is undefined
```

原因是 Thunderbird 和 Firefox 之间有几处 API 差异。实测（Thunderbird **161.0** / Windows）：

| 陪读蛙用到的 API | Firefox | Thunderbird 161 | 处理 |
|---|---|---|---|
| `browser.action`（工具栏按钮） | ✅ | ❌ 只有 `messageDisplayAction` | 用 `messageDisplayAction` 顶上，补齐缺失方法 |
| `browser.contextMenus` | ✅ | ❌ 改名成 `browser.menus` | 桥接，并把 `message_display` 上下文翻成 `page` / `frame` |
| `browser.offscreen`（Edge TTS 播放） | ❌ | ❌ | 空实现，TTS 降级 |
| `browser.sidebarAction`（侧边栏） | ✅ | ❌ | 空实现 |
| 内容脚本匹配 `http/https/file` | ✅ | 邮件是 `mailbox://` | 不走 content_scripts，改用 `messageDisplay.onMessagesDisplayed` 事件注入 |

另外两点是 Thunderbird 特有的坑，也在实测中确认了：

1. **清单里的 `message_display_scripts` 不生效**（161.0 实测没被加载），`scripting.messageDisplay.registerScripts()` 注册的脚本同样到不了邮件文档。真正能用的是 `messageDisplay.onMessagesDisplayed` 事件。
2. **右键菜单没有 `message_display` 上下文**，`menus.create({contexts:["message_display"]})` 会报 `Value "message_display" must be one of [...]`。邮件正文的右键落在 `page` / `frame` / `selection` 上。

---

## 三、这个适配版做了什么

只加三个文件，原版 `background.js`、`chunks/`、`options.html`、`content-runtime/` **一个字节都没动**：

```
tb-shim.js     后台垫片   —— 补 API 差异（上面那张表），在 background.js 之前执行
tb-inject.js   面板注入器 —— 监听邮件显示事件，把桥接脚本注入邮件面板
tb-bridge.js   正文启动器 —— 用原版 loader.js 同样的入口拉起 content-runtime
manifest.json  构建时改写 —— 权限、message_display_action、挂上三个新文件
```

`tb-bridge.js` 的关键在于对齐原版 `content-scripts/loader.js` 的约定——陪读蛙只在**顶层页面**默认跑 `host`（悬浮球）/`selection`（划词条）/`side`，子框架必须显式声明。邮件正文在 Thunderbird 里通常是子框架，所以桥接里显式要求 `["host","selection"]`，悬浮球和划词条才会都出来。

---

## 四、实测结果（Thunderbird 161.0 / Windows）

**已完整验证的上游版本是 1.64.1**（见 [v1.64.1 Release](../../releases/tag/v1.64.1)）。装在 Thunderbird 161.0 上打开一封英文邮件，邮件正文的 DOM 里出现：

```
read-frog            (shadow DOM, 4 个 button)   ← 悬浮工具栏
read-frog-selection  (shadow DOM, 7 个 button)   ← 划词条
```

shadow root 里的样式是陪读蛙原版的产物：

```
/* WXT Shadow Root Reset */ :host{all:initial !important;}
/*! tailwindcss v4.3.5 | MIT License | https://tailwindcss.com */
```

组件标签同样是原版的 `<read-frog>` / `<read-frog-selection>`，内部是 React + Base UI。也就是说 **UI 一行没改，跑的就是陪读蛙自己的界面**。

> **关于 1.64.2**：[v1.64.2](../../releases/tag/v1.64.2) 是同一个补丁套在 AMO 当前版本上的产物，以 prerelease 形式发布。它通过了构建、语法、清单校验，扩展本身能正常注册并激活；但**没有做完整的界面回归**（那台机器上 Marionette 驱动的 GUI 会话不稳定，会话握手反复超时）。想稳一点就用 1.64.1，想跟上游就用 1.64.2，出问题请提 issue。

---

## 五、安装

1. 从 [Releases](../../releases) 下载 **`read-frog-tb-1.64.1.xpi`**（已完整验证）<br>想跟上游新版可以下 [v1.64.2 预发布](../../releases/tag/v1.64.2)
2. Thunderbird → 右上角菜单 → **设置** → **附加组件和主题** → 齿轮 → **从文件安装附加组件…** → 选这个 xpi
3. 打开任意一封邮件，正文右下角出现陪读蛙的悬浮工具栏；选中文字会弹原版划词卡片
4. 点悬浮球里的 ⚙ 进入**陪读蛙原版设置页**，填 API Key

> Thunderbird release 版默认要求签名。要么用 Thunderbird ESR / Developer Edition，要么在 `about:config` 里把 `xpinstall.signatures.required` 设为 `false`。

---

## 六、已知限制（都是 Thunderbird 自身限制，不是陪读蛙的 bug）

| 功能 | 状态 | 原因 |
|---|---|---|
| 整页翻译 / 悬浮球 / 划词翻译 | ✅ 可用 | — |
| 设置页（含 API 配置、提示词、术语表） | ✅ 可用 | 原版 options 页面照常打开 |
| 侧边栏（Side Panel） | ❌ | Thunderbird 没有 `sidebarAction` |
| Edge TTS 朗读 | ❌ | Thunderbird 没有 `offscreen` 文档 |
| 视频字幕（YouTube/Netflix 等） | ❌ | 邮件客户端里没有网页视频 |
| 工具栏图标徽标 | ⚠️ 部分 | 用 `messageDisplayAction` 顶替，位置在邮件阅读工具栏 |

---

## 七、自己构建 / 跟进上游新版

需要 PowerShell 7 + Node.js（只用于语法检查和清单改写）。

```powershell
# 自动拉取 AMO 上最新版本的 xpi 并打补丁
pwsh tools/build.ps1

# 指定版本
pwsh tools/build.ps1 -Version 1.64.2

# 用本地已有的上游 xpi（离线）
pwsh tools/build.ps1 -LocalXpi D:\downloads\read_frog_open_ai_translator-1.64.2.xpi
```

产物在 `dist/read-frog-tb-<版本>.xpi`（`dist/` 已加入 .gitignore，不进版本库；分发走 Releases）。构建流程：

1. 从 AMO 下载官方 xpi（或读本地文件）
2. 解包，删掉 `META-INF/`（改过内容后签名必然失效）
3. 拷入 `tb-shim.js` / `tb-inject.js` / `tb-bridge.js`
4. 用 `tools/patch-manifest.mjs` 按上游 manifest 生成适配版 manifest（版本号跟着上游走）
5. `node --check` 校验三个脚本，校验 manifest 关键项
6. 重新打包成 xpi

因为补丁是**按 API 差异**加的、不写死版本号，跟进上游新版通常不需要改代码。

---

## 八、许可证

- 上游陪读蛙：**GPL-3.0**。本适配版是它的衍生作品，同样遵循 GPL-3.0，源码随附（见 [LICENSE](LICENSE)）。
- 分发的 xpi 不含上游签名，`LICENSE` 沿用上游，请遵守 GPL 要求（保留版权声明、开源衍生代码）。
- 上游 AUTHORS: [mengxi-ream/read-frog](https://github.com/mengxi-ream/read-frog) 及其贡献者。

---

## 九、目录

```
.
├── tb-shim.js              后台垫片：补齐 Thunderbird 缺失的 API
├── tb-inject.js            邮件面板注入器：监听邮件显示事件
├── tb-bridge.js            正文启动器：拉起陪读蛙原版 content-runtime
├── tools/
│   ├── build.ps1           一键构建：下载上游 → 打补丁 → 打包
│   └── patch-manifest.mjs  按上游 manifest 生成适配版清单
└── README.md
```