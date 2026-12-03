# 部署记录

## 当前线上状态（2026-12-03 重建）

| 项目 | 值 |
|---|---|
| 访问地址 | https://alisl.us.ci （备用：https://openlist-tsworkers.8807877.workers.dev） |
| Cloudflare 账号 | 8807877@gmail.com（Account ID 12d71aa91fd7e7d07e153a94ea3ebed4） |
| Worker 名 | `openlist-tsworkers` |
| KV 命名空间 | `openlist-tsworkers-kv`（重建后 ID 2c66467579804b35b8db374f0e6dc8f3） |
| JWT_SECRET | 已设置（43 位随机串，Secret 类型，不写入配置文件） |
| 前端版本 | 4.2.10（build 时从 npm 拉取的官方前端） |
| 后端版本 | v4.2.3 / backend: ts-worker |
| 当前版本 ID | `d2db2e92-8a01-4c6b-9fda-de5bcd4708d5` |
| 定时任务 | Cron `* * * * *`（每分钟同步 Telegram 存储新文件） |
| Turnstile | **站点入口级**：访客首次打开首页先验证，通过后凭 12 小时签名 Cookie 浏览整站；Secret 存为 Worker Secret |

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
- 之后按用户要求，把「管理」入口加进**右下角原生「更多」菜单**（DOM：`.left-toolbar-box .left-toolbar-in`，点击 `...` 后展开，原生项有 `tips="toggle_checkbox"` / `tips="local_settings"`）。做法是 `customize_head` 末尾注入 `wb-native-manage` 脚本，用 MutationObserver 等待 `.left-toolbar-in` 出现后追加一个指向 `/@manage` 的齿轮图标链接（复用原生 32×32 图标尺寸与配色），**不新建悬浮按钮**。`customize_head` 现为 5088 字符（末尾仅保留说明注释，登录页验证组件已移到服务端站点门禁）。

> 本地 `theme-violet.css` 背景图已与 KV 对齐为 `https://bin.iucv.eu.cc`。
> KV 写入经验：REST `PUT .../values/openlist_config` 用 `Content-Type: application/json` 才能稳定落盘（`text/plain` 与 `wrangler kv key put` 都出现过"返回成功但读回是旧值"）；写后务必读回验证。另外 Worker 会用自己缓存的 db 写回配置，直接改 KV 可能被覆盖 —— 存储配置（如 `cache_expiration`）应通过 Worker 内部逻辑或管理 API 修改。

主题 CSS 源文件见 `theme-violet.css`（第一行是字体 `<link>`，之后是 `<style>` 与原生「更多」菜单 `<script>`）。要调整配色，直接改这个文件，然后：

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
- `15843269-9ade-4660-8cc2-426c47932633`：修复写库顺序
- `f3c8a146-ae1e-4029-af97-487b357b16e7`：登录页 Turnstile
- `d2db2e92-8a01-4c6b-9fda-de5bcd4708d5`：站点入口级 Turnstile（当前）

## 安全提醒

用于部署的 Cloudflare API Token 曾出现在对话中，建议轮换；轮换后线上 Worker 不受影响，
仅本地重新部署时需更新 token。

## Cloudflare Turnstile 站点入口验证（2026-12-04）

保护范围：**所有访客浏览行为**。直接访问 `https://alisl.us.ci/`（含任意页面深链）时，先由 Worker 返回独立验证页；验证通过后签发 12 小时有效的 HMAC 签名 Cookie `wb_visitor`，之后正常浏览，无需再验证。登录页不再重复显示验证组件。

| 组成 | 说明 |
|---|---|
| 服务端门禁 | `src/backend/server/turnstile.ts` 新增 `visitorTurnstileMiddleware`，在路由前检查签名 Cookie；未验证的页面请求返回独立验证页（HTTP 403），`/api/fs/*`、`/d/*` 等浏览接口返回 `403 请先完成人机验证` |
| 验证接口 | `POST /__wb_turnstile_verify` 读取 Turnstile token → 调用 `siteverify` → 成功后设置 `HttpOnly; Secure; SameSite=Lax` Cookie 并按原路径返回站点 |
| Cookie 安全 | 值格式为 `过期时间.HMAC-SHA256(密钥, Host:过期时间)`，绑定域名、防伪造、12 小时后失效；可用独立 Secret `VISITOR_GATE_SECRET` 轮换，默认复用 Turnstile Secret |
| 放行项 | 验证接口本身、静态资源、公开设置/初始化/健康探针、WebDAV/S3 协议客户端、持有有效 Bearer/API token 的请求；避免门禁影响系统引导与程序化访问 |
| Site Key | `0x4AAAAAAGea8HN-qg-jX-Ae`（公开信息）。可通过 Worker 变量 `TURNSTILE_SITE_KEY` 或 DB 设置 `turnstile_site_key` 覆盖，不需要重新构建前端 |
| Secret Key | Worker Secret `TURNSTILE_SECRET_KEY`，**不写入源码 / KV / GitHub**；`turnstile_secret_key` 仅作为私有 DB 回退设置 |
| 登录兼容 | `/api/auth/login` 与 `/login/hash` 接受站点入口 Cookie 或显式 `turnstile_token`，避免已验证访客二次挑战；无 Cookie 的 API 登录仍必须携带有效 token |
| 前端主题 | `customize_head` 中的旧 `wb-turnstile` 登录页脚本已移除，改为服务端独立验证页；原生「更多」菜单中的「管理」入口与全部原美化保持不变 |

验证结果：
- `GET https://alisl.us.ci/` 无 Cookie → HTTP 403，返回标题「安全验证 · 梦鱼资源」的独立 Turnstile 验证页
- `POST /api/fs/list` 无 Cookie → `403 {"code":403,"message":"请先完成人机验证","turnstile_required":true}`
- `GET /api/public/settings` → 200，初始化与前端引导不受影响
- `wrangler.jsonc` 的 `run_worker_first` 增加 `/`、`/index.html`、`/__wb_turnstile_verify`、`/@*`，确保自定义域名入口与后台深链先经过 Worker
- 新增 5 项单元测试覆盖签名、域名绑定、过期、页面挑战、API 拦截与 Cookie 签发；Telegram 驱动 25 项单测通过

> 无头浏览器会被 Cloudflare managed Turnstile 识别为自动化环境并拒绝验证，这是预期防护行为；真实浏览器应使用为 `alisl.us.ci` 配置的正式小组件完成验证。
> `customize_head` 只需改 KV，站点门禁逻辑与验证页则需要重新 `npm run build && wrangler deploy`。
> KV 写入经验：使用 REST `PUT .../values/openlist_config` + `Content-Type: application/json` 可稳定落盘；每次写完都要读回验证。此前 `text/plain` 与 `wrangler kv key put` 都出现过返回成功但未落盘。
