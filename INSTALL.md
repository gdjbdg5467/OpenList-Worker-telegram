# OpenList-Worker（Telegram 驱动增强版）安装说明

本项目基于社区分支 `wumingzhinu/OpenList-Worker` 的 `feat/telegram-driver`，
在原始 Telegram 驱动基础上补了两处关键修复，可部署到 Cloudflare Workers：

1. **后台驱动列表注册**：原 PR 只在后端驱动工厂注册了 Telegram，漏了后台「添加存储 → 驱动」
   下拉列表的数据源 `admin.ts` 的 `driverConfigs`，导致界面上选不到 Telegram。本包已补齐。
2. **频道文件自动同步**：列根目录时扫描 Bot 更新队列（`getUpdates`），把频道里带文件的消息
   自动补进索引并写入 KV 持久化，无需再通过 OpenList 逐个上传。

## 一、部署到 Cloudflare

### 方式 A：用预构建产物直接部署（推荐，无需联网编译）

本项目已包含构建好的 `dist/`（前端静态资源）和 `dist-server/`（边缘 API），可直接部署：

```bash
npm install -g wrangler
wrangler login                      # 或设置 CLOUDFLARE_API_TOKEN 环境变量
wrangler deploy
```

首次部署会自动创建名为 `openlist-tsworkers-kv` 的 KV 命名空间并绑定。

### 方式 B：改源码后重新构建再部署

```bash
corepack pnpm install --frozen-lockfile
corepack pnpm build                 # 拉取官方前端 + 构建边缘产物
corepack pnpm exec wrangler deploy
```

> Windows 环境下 pnpm 清理 `node_modules` 可能触发批量删除保护，可在命令前加
> `CODEBUDDY_SAFE_DELETE_ENABLED=0`（仅限本项目目录）。

### 部署后设置密钥

```bash
wrangler secret put JWT_SECRET      # 输入至少 16 位随机字符串
```

`wrangler.jsonc` 已配置：`workers_dev: true`（启用 `*.workers.dev` 访问地址）、
`kv_namespaces` 绑定 `KV`。部署完成后访问 `https://<worker名>.<账号名>.workers.dev`。

## 二、初始化与挂载 Telegram

1. 首次打开站点，按安装向导创建管理员账号密码。
2. 后台 → 存储 → 添加 → 驱动选 **Telegram**（若下拉列表没有，Ctrl+F5 硬刷新或重新登录）。
3. 填写字段：
   - `bot_token`：BotFather 给的 Bot Token
   - `chat_id`：超级群/频道为 `-100` 开头的数字，或频道 `@username`
   - `api_base`：可选，留空用 `https://api.telegram.org`
   - `root_path`：可选，默认 `/`
4. 把 Bot 加入目标频道；群组需 `/setprivacy` → `Disable` 关闭隐私模式，频道需发帖权限。

## 三、文件显示规则与限制（重要）

本包已加**自动同步**：打开挂载目录时，驱动扫描 Bot 最近约 24 小时内的更新，把带文件的消息
补进索引并写入 KV，刷新即可看到。但受 Telegram Bot API 硬限制：

- **只能看到「这个 Bot 能收到的」消息**：若文件是另一个 Bot 或用户账号发到频道的，本 Bot 收不到，
  就同步不了。想让同步生效，文件必须由配置里的这个 Bot 发出（或用 OpenList 上传）。
- **只有约 24 小时窗口**：更早的历史消息读不到。刚传的文件刷新目录即可同步。
- **不含 Bot 自己发的消息**（OpenList 上传的文件本来就写进索引，不受影响）。
- **20 MB 下载上限**：超过 20 MB 的文件自动跳过（官方原文：The maximum file size to download is 20 MB）。
  上传上限 50 MB。
- 同步结果写入 KV 持久化，同步过的文件一直可见；按 `message_id` 去重，不会重复。

排查「文件不显示」：
1. 确认文件是本 Bot 发的、且在 24 小时内 → 打开对应目录或刷新即可同步。
2. 查看 Bot 更新队列：`https://api.telegram.org/bot<TOKEN>/getUpdates`，返回里
   `channel_post.document.file_name` 应能看到文件名。看不到 = Bot 收不到这条消息。
3. 若需读取**全部历史文件**（不论谁传的、多久以前）：Bot API 做不到，需要 TelDrive 这类
   MTProto 用户账号方案，但需要 PostgreSQL + 常驻服务，不再是纯 Cloudflare。

## 四、注意事项

- 这是**未合并进上游的社区分支**，后续上游更新需自行手动合并。
- Bot Token、JWT_SECRET 等敏感信息不要写进 `wrangler.jsonc`，用 `wrangler secret put` 管理。
- 银杏 Cloudflare 账号下的其它 Worker / KV 与本项目无关，请勿误删。
