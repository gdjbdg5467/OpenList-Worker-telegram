# 部署记录

## 当前线上状态（2026-12-03 重建）

| 项目 | 值 |
|---|---|
| 访问地址 | https://openlist-tsworkers.8807877.workers.dev |
| Cloudflare 账号 | 8807877@gmail.com（Account ID 12d71aa91fd7e7d07e153a94ea3ebed4） |
| Worker 名 | `openlist-tsworkers` |
| KV 命名空间 | `openlist-tsworkers-kv`（重建后 ID 2c66467579804b35b8db374f0e6dc8f3） |
| JWT_SECRET | 已设置（43 位随机串，Secret 类型，不写入配置文件） |
| 前端版本 | 4.2.10（build 时从 npm 拉取的官方前端） |
| 后端版本 | v4.2.3 / backend: ts-worker |
| 当前版本 ID | `f3c8a146-ae1e-4029-af97-487b357b16e7` |
| 定时任务 | Cron `* * * * *`（每分钟同步 Telegram 存储新文件） |
| Turnstile | 已启用（登录页组件 + 后端 siteverify 校验；Secret 存为 Worker Secret） |

## 本次重建说明

用户要求清理时误解为「本地 + 云端一起删」，随后要求恢复云端部署。
因 Worker 与 KV 均已删除、不可恢复，已从 GitHub 重新克隆分支
`wumingzhinu/OpenList-Worker` @ `feat/telegram-driver`，并从对话记录还原全部定制改动后重新构建部署。

**已还原的定制改动（7 处）**：
- `wrangler.jsonc`：`workers_dev: true` + 启用 `kv_namespaces`
- `src/backend/server/admin.ts`：`driverConfigs` 补 `Telegram` 条目（bot_token/chat_id/api_base/root_path）
- `src/backend/drivers/telegram/types.ts`：`TgMessage.chat` + `TgUpdate` 类型
- `src/backend/drivers/telegram/util.ts`：`getUpdates()` 只读扫描
- `src/backend/drivers/telegram/driver.ts`：`syncFromUpdates()` + `list()` 中调用

**验证结果**：`pnpm build` 成功（产物含 `syncFromUpdates`、`Telegram`）；
`wrangler deploy` 成功并自动重建 KV；`JWT_SECRET` 设置成功；
`/api/public/settings` 返回 `code:200`、`backend: ts-worker`、`version: v4.2.3`。

## 主题美化（2026-12-03）

已按 `https://www.yhcres.top/` 的视觉风格美化（背景图 + 半透明毛玻璃卡片 + 霞鹜文凯字体），
改的是 KV 设置、**无需重新部署**，刷新页面即可看到。

| 设置项 | 值 |
|---|---|
| `main_color` | `#8b5cf6`（紫罗兰，保持之前的主题色） |
| `customize_head` | 注入：霞鹜文凯字体、全站背景图（桌面/移动各一张）、半透明白/黑毛玻璃卡片、大圆角、隐藏页脚、文件名换行、紫罗兰链接 |
| `customize_body` | **空**（不注入任何顶部广告 / 底部使用指南） |
| `logo` / `site_title` | 保持原样，左上角图标未改动 |

借鉴自参考站的样式，但**未引入**它的赞助横幅、VPS/CDN 说明块等任何 body 注入内容。
两站前端同为 `index-C0c7hR9q.js`，Hope UI 类名哈希通用，故样式可直接复用。

### 主题改动历史

- 2026-12-03 曾追加「右下角新建齿轮按钮 + 首页改名」，随后按用户要求**已还原**：齿轮按钮与改名脚本均已移除，`customize_head` 恢复为 2935 字符的纯样式版本（背景图/毛玻璃/字体等原美化保留），`customize_body` 为空。
- 之后按用户要求，把「管理」入口加进**右下角原生「更多」菜单**（DOM：`.left-toolbar-box .left-toolbar-in`，点击 `...` 后展开，原生项有 `tips="toggle_checkbox"` / `tips="local_settings"`）。做法是 `customize_head` 末尾注入 `wb-native-manage` 脚本，用 MutationObserver 等待 `.left-toolbar-in` 出现后追加一个指向 `/@manage` 的齿轮图标链接（复用原生 32×32 图标尺寸与配色），**不新建悬浮按钮**。`customize_head` 现为 5036 字符。

> 本地 `theme-violet.css` 背景图已与 KV 对齐为 `https://bin.iucv.eu.cc`。
> KV 写入经验：REST `PUT .../values/openlist_config` 用 `Content-Type: application/json` 才能稳定落盘（`text/plain` 与 `wrangler kv key put` 都出现过"返回成功但读回是旧值"）；写后务必读回验证。另外 Worker 会用自己缓存的 db 写回配置，直接改 KV 可能被覆盖 —— 存储配置（如 `cache_expiration`）应通过 Worker 内部逻辑或管理 API 修改。

主题 CSS 源文件见 `theme-violet.css`（第一行是字体 `<link>`，之后是 `<style>` 与 `<script>`）。要调整配色，直接改这个文件，然后：

```bash
python -c "
import json
d=json.load(open('openlist_config.json'))
css=open('theme-violet.css').read()
for s in d['settings']:
    if s['key']=='main_color': s['value']='#8b5cf6'
    if s['key']=='customize_head': s['value']=css
json.dump(d,open('openlist_config.json','w'),ensure_ascii=False)
"
wrangler kv key get --binding KV --remote openlist_config > openlist_config.json
wrangler kv key put --binding KV --remote openlist_config --path openlist_config.json
```

> 注意：改 `customize_head` / `main_color` 只需改 KV，不用 `pnpm build` 或 `wrangler deploy`。

## 需要用户重新做的事

由于 KV 数据随删除丢失，以下配置需要重新设置：
1. 首次访问站点，重新走安装向导创建管理员账号。
2. 后台 → 存储 → 添加 Telegram，重新填写 `bot_token` 和 `chat_id`。
3. 重新上传希望同步的文件（或等待 Bot 更新队列里 24 小时内的新文件自动同步）。

## Telegram 更换频道/群组后的同步修复（2026-12-03 晚）

用户把 Telegram 存储从 `@cftccccc` 换到 `@lspmousd` 后，新频道文件不实时出现。排查与修复：

| 问题 | 修复 |
|---|---|
| `getUpdates()` 不传 `offset`，永远返回最早 100 条更新；换频道后排在后面的新消息读不到 | `util.getUpdates(offset?)` 支持 offset；`index.ts` 的 IndexShape 增加 `cursor`（保持 `INDEX_VERSION=1` 兼容旧索引），`driver.syncFromUpdates()` 用 `offset = cursor + 1` 增量拉取并持久化 `cursor` |
| 同名文件被当作重复而丢弃 | 去重改为按 `message_id`；同名不同消息自动加 `_<message_id>` 后缀 |
| 存储 `cache_expiration=30`（分钟），前端目录缓存半小时，后台写入的新文件看不到 | 定时任务里把 Telegram 存储的 `cache_expiration` 规范化为 `0` 并由 Worker 自己写库（直接改 KV 会被 Worker 缓存覆盖） |
| 需要用户先打开目录才触发同步 | `worker.ts` 增加 `scheduled` 处理器 + `wrangler.jsonc` 增加 `triggers.crons = ["* * * * *"]`，每分钟后台同步所有 Telegram 存储 |

⚠️ 写库顺序坑：定时任务里若把「配置规范化」的 `saveDb` 放在同步之后，旧 db 快照会把刚写入的索引/游标覆盖。必须先写配置、再跑同步。

验证：定时任务跑一轮后 KV 中 `chat_id=@lspmousd`、`cache_expiration=0`、索引 `cursor=761283702`，`/TGwenjian` 页面显示 4 个新文件（HyperMusicCover、商店轻享、LSPosed、小德猪手）。

## 历史版本 ID

- `095caf9f-...`：首次部署
- `576f046b-54e6-43f0-93b2-1e2a09382483`：修复驱动列表
- `99fd0861-c086-4b8f-b3ba-bf5a4baaaf0d`：新增频道文件自动同步（实测通过）
- `eb7d18f6-6aa9-486e-affa-6edee06a0c55`：清理后重建
- `a5c83bdd-202c-417a-a6b8-ee7aa02e3a46`：新增每分钟定时同步 + 游标
- `be048617-d378-4b86-9716-8dbf62be6570`：缓存规范化
- `15843269-9ade-4660-8cc2-426c47932633`：修复写库顺序（当前）

## 安全提醒

用于部署的 Cloudflare API Token 曾出现在对话中，建议轮换；轮换后线上 Worker 不受影响，
仅本地重新部署时需更新 token。

## Cloudflare Turnstile 人机验证（2026-12-04）

保护范围：仅管理员登录（`/@login`）。访客浏览不受影响。

| 组成 | 说明 |
|---|---|
| 前端组件 | `theme-violet.css` 末尾追加 `wb-turnstile` 脚本：只在 URL 含 `login` 的页面，用 MutationObserver 等待密码框出现，在登录按钮旁插入 Turnstile 组件（`render=explicit`）；同时 hook `fetch` 与 `XMLHttpRequest`，给 `/api/auth/login` 请求注入 `turnstile_token` |
| Site Key | `0x4AAAAAAGea8HN-qg-jX-Ae`（公开信息，写在前端脚本里） |
| Secret Key | 设为 Worker Secret `TURNSTILE_SECRET_KEY`，**不写入源码 / KV**（避免 GitHub 泄露）。后端 `auth.ts` 优先读该 Secret，其次读 DB 设置 `turnstile_secret_key` |
| 后端校验 | `/api/auth/login` 与 `/api/auth/login/hash` 在密码校验前调用 `siteverify`；未配置密钥时放行（兼容旧部署），配置后无 token 返回 403「请完成人机验证」 |
| 默认设置 | `db.ts` 新增 `turnstile_secret_key` 设置项（group 4），但 public settings 白名单不含它，不会公开下发 |

验证结果：
- 无 token 的登录请求 → HTTP 403 `{"code":403,"message":"请完成人机验证"}`（两个接口均已验证）
- 登录页渲染出 `cf-turnstile-response` 隐藏字段与 Turnstile 验证框
- 线上 `/api/public/settings` 的 `customize_head` 包含 `wb-turnstile` 和 Site Key

> ⚠️ 注意：当前 Site Key 渲染的组件显示"测试站点"提示，如为 Cloudflare 测试密钥，请替换为正式站点的密钥；替换时只需改 `theme-violet.css` 的 `SITEKEY` 常量并重新写入 `customize_head`，Secret 用 `wrangler secret put TURNSTILE_SECRET_KEY` 更新。
> ⚠️ KV 写入经验补充：定时任务（Cron）每分钟会把 db 快照写回 KV，直接 REST PUT 可能被覆盖；用 `wrangler kv key put --remote ... --path <file>` 更可靠，且每次写完必须读回验证。
