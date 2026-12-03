import app from "./index"
import { OpenListDB } from "./durable-objects/OpenListDB"
import { getDb, saveDb } from "./internal/model/db"
import { DriverTelegram } from "./drivers/telegram/driver"
import { loadIndex, saveIndex } from "./drivers/telegram/store"
import type { IndexShape } from "./drivers/telegram/index"

// Durable Object 类（DB_DRIVER=do 时使用），需在 wrangler.toml 声明
// new_sqlite_classes = ["OpenListDB"] 与对应的 binding。
export { OpenListDB }

export default {
  fetch: app.fetch,

  /**
   * 每分钟后台同步一次 Telegram 存储：把 Bot 可见的新频道/群组文件补进索引。
   * 这样用户无需先手动打开目录触发列目录，也能看到新上传的文件。
   */
  async scheduled(_controller: any, env: any, _ctx: any) {
    let db: any
    try {
      db = await getDb(env)
    } catch {
      return
    }
    const storages = Array.isArray(db?.storages) ? db.storages : []
    let configChanged = false
    for (const storage of storages) {
      if (storage?.driver !== "Telegram") continue
      // Telegram 文件由后台任务补录，目录不能缓存 30 分钟，否则看不到新文件。
      // 在 Worker 内部规范化并落库，避免直接改 KV 被后端缓存写回。
      if (storage.cache_expiration !== 0) {
        storage.cache_expiration = 0
        configChanged = true
      }
    }
    if (configChanged) {
      try {
        // 必须先写回，再做同步：否则同步写入的索引会被这份旧 db 快照覆盖
        await saveDb(db, env)
      } catch {
        // 下一次定时任务会重试
      }
    }

    for (const storage of storages) {
      if (storage?.driver !== "Telegram" || storage?.disabled) continue
      let addition = storage.addition
      if (typeof addition === "string") {
        try {
          addition = JSON.parse(addition)
        } catch {
          continue
        }
      }
      if (!addition?.bot_token || !addition?.chat_id) continue
      const store = {
        load: (key: string): Promise<IndexShape> => loadIndex(key, env),
        save: (key: string, idx: IndexShape): Promise<void> => saveIndex(key, idx, env),
      }
      try {
        await new DriverTelegram(addition, store).sync()
      } catch {
        // 单个存储同步失败不影响其它存储与定时任务本身
      }
    }
  },
}
