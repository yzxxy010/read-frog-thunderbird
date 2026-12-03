# 让上游发版时立刻触发构建（可选）

`build.yml` 已经带了每 6 小时的定时巡检，正常情况下上游发版后最多 6 小时就会自动出新包。
如果你想让它是**实时**的，需要把上游的 `release` 事件转发过来，两步：

---

## 一、在本仓库建一个 token

这是给「上游的 webhook」用的，权限只需要能触发本仓库的 workflow。

1. 打开 https://github.com/settings/tokens?type=beta （Fine-grained token）
2. **Repository access** → Only select repositories → 选 `read-frog-thunderbird`
3. **Permissions** → Repository permissions：
   - `Contents` → **Read and write**（repository_dispatch 需要）
4. 生成后复制 `github_pat_...`

---

## 二、上游仓库加 webhook

需要你在 [mengxi-ream/read-frog](https://github.com/mengxi-ream/read-frog) 有 admin 权限。

1. 进入 https://github.com/mengxi-ream/read-frog/settings/hooks/new
2. **Payload URL**
   ```
   https://api.github.com/repos/yzyhhhh/read-frog-thunderbird/dispatches
   ```
3. **Content type** → `application/json`
4. **Secret** → 留空
5. **Which events** → Let me select individual events → 只勾 **Releases**
6. **Active** → 勾上，Add webhook

---

## 三、中间需要一层转发

GitHub 的 webhook 不会替你做鉴权转换：上游发的是 `X-GitHub-Event: release` 的裸事件，
本仓库要的是带 `Authorization: Bearer <token>` 的 `repository_dispatch`。
最简单的做法是用一个几行的转发服务（Cloudflare Worker / Vercel / 任意能跑 JS 的地方）：

```js
export default {
  async fetch(request, env) {
    const body = await request.json();
    // 只处理正式发版，且只要 tag 形如 v1.2.3
    if (body.action !== "published" || !/^v\d+\.\d+\.\d+$/.test(body.release?.tag_name ?? "")) {
      return new Response("ignored", { status: 202 });
    }
    const res = await fetch(
      `https://api.github.com/repos/${env.OWNER}/read-frog-thunderbird/dispatches`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.TOKEN}`,
          Accept: "application/vnd.github+json",
          "User-Agent": "read-frog-tb-relay",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          event_type: "upstream-release",
          client_payload: { tag: body.release.tag_name },
        }),
      },
    );
    return new Response(`relayed ${res.status}`, { status: res.ok ? 202 : 500 });
  },
};
```

把这个 Worker 的地址填成上游 webhook 的 **Payload URL** 即可。

---

## 不想折腾？

那就什么都不用做。定时巡检一样能覆盖，只是最多晚 6 小时。
`build.yml` 里 `cron: "17 */6 * * *"` 这行的分钟数 ``17`` 是故意错开的，避开整点的排队高峰。

另外 Actions 页面随时可以手动跑：

- 留空 tag → 取上游最新版
- 填 `v1.64.2` → 回构历史版本
- 勾 `force` → 版本已存在也重新构建并覆盖 Release 资产