import type { Context } from "hono"
import { getDb } from "../internal/model/db"
import { getUserFromContext } from "./middlewares"

/**
 * 站点入口级 Cloudflare Turnstile。
 *
 * 与登录页校验的区别：访客第一次访问站点（包括首页、深链、目录接口）时
 * 必须先通过验证，服务端签发一个短期的 HttpOnly Cookie；之后浏览器在这次
 * 会话中正常浏览，无需重复验证。Cookie 使用 HMAC 签名，客户端无法伪造。
 */

// 公开信息：Turnstile Site Key。生产可通过 Worker 变量 TURNSTILE_SITE_KEY
// 或数据库设置 turnstile_site_key 覆盖，不需要重新构建前端。
const DEFAULT_SITE_KEY = "0x4AAAAAAGea8HN-qg-jX-Ae"
const COOKIE_NAME = "wb_visitor"
const GATE_TTL_SECONDS = 12 * 60 * 60
const TURNSTILE_API = "https://challenges.cloudflare.com/turnstile/v0/api.js"
const SITEVERIFY_API =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify"

export const TURNSTILE_VERIFY_PATH = "/__wb_turnstile_verify"

function clientIp(c: Context): string {
  return (
    c.req.header("CF-Connecting-IP") ||
    c.req.header("x-real-ip") ||
    c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
    ""
  )
}

function requestHost(c: Context): string {
  try {
    return new URL(c.req.url).host.toLowerCase()
  } catch {
    return String(c.req.header("host") || "").toLowerCase()
  }
}

/** Secret 只从 Worker Secret / DB 私有设置读取，不写入前端或源码。 */
async function turnstileSecret(c: Context): Promise<string> {
  const envSecret = (c.env as any)?.TURNSTILE_SECRET_KEY
  if (envSecret) return String(envSecret).trim()
  try {
    const db = await getDb(c.env)
    const item = (db?.settings || []).find(
      (s: any) => s?.key === "turnstile_secret_key",
    )
    return String(item?.value || "").trim()
  } catch {
    return ""
  }
}

/** Cookie 签名密钥；可用独立 Secret 轮换，默认复用 Turnstile Secret。 */
async function visitorCookieSecret(c: Context): Promise<string> {
  const dedicated = (c.env as any)?.VISITOR_GATE_SECRET
  if (dedicated) return String(dedicated).trim()
  return turnstileSecret(c)
}

async function siteKey(c: Context): Promise<string> {
  const envKey = (c.env as any)?.TURNSTILE_SITE_KEY
  if (envKey) return String(envKey).trim()
  try {
    const db = await getDb(c.env)
    const item = (db?.settings || []).find(
      (s: any) => s?.key === "turnstile_site_key",
    )
    const value = String(item?.value || "").trim()
    if (value) return value
  } catch {
    // 使用公开默认值
  }
  return DEFAULT_SITE_KEY
}

/**
 * 调用 Cloudflare siteverify。未配置 Secret 时返回 ok=true，保持未初始化
 * 或迁移中的部署可用；一旦配置密钥，则缺少 token 一律拒绝。
 */
export async function verifyTurnstileToken(
  c: Context,
  token: string,
): Promise<{ ok: boolean; message?: string }> {
  const secret = await turnstileSecret(c)
  if (!secret) return { ok: true }
  if (!token) return { ok: false, message: "请完成人机验证" }

  try {
    const payload: Record<string, string> = {
      secret,
      response: token,
    }
    const ip = clientIp(c)
    if (ip) payload.remoteip = ip

    const resp = await fetch(SITEVERIFY_API, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
    })
    const data = (await resp.json()) as {
      success?: boolean
      hostname?: string
      "error-codes"?: string[]
    }
    if (!data.success) {
      return { ok: false, message: "人机验证失败，请重试" }
    }

    // 可选：只允许指定主机名签发的验证结果，避免测试密钥跨站复用。
    const expected = String(
      (c.env as any)?.TURNSTILE_HOSTNAME || "",
    ).trim()
    if (expected && data.hostname && data.hostname !== expected) {
      return { ok: false, message: "人机验证域名不匹配" }
    }
    return { ok: true }
  } catch {
    return { ok: false, message: "人机验证服务暂时不可用" }
  }
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
}

async function hmacHex(secret: string, data: string): Promise<string> {
  const enc = new TextEncoder()
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  )
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    enc.encode(data),
  )
  return toHex(new Uint8Array(signature))
}

/** 生成 `${exp}.${signature}` 形式的 Cookie 值，并把 Host 纳入签名。 */
export async function createVisitorToken(
  secret: string,
  host: string,
  nowMs = Date.now(),
  ttlSeconds = GATE_TTL_SECONDS,
): Promise<{ value: string; expiresAt: number }> {
  const expiresAt = nowMs + ttlSeconds * 1000
  const signature = await hmacHex(secret, `${host}:${expiresAt}`)
  return { value: `${expiresAt}.${signature}`, expiresAt }
}

/** 校验签名、有效期和 Host 绑定；任何异常都视为未验证。 */
export async function isValidVisitorToken(
  value: string,
  secret: string,
  host: string,
  nowMs = Date.now(),
): Promise<boolean> {
  if (!value || !secret || !host) return false
  const [expRaw, signature] = value.split(".")
  const expiresAt = Number(expRaw)
  if (
    !Number.isFinite(expiresAt) ||
    expiresAt <= nowMs ||
    expiresAt > nowMs + GATE_TTL_SECONDS * 1000 + 60_000 ||
    !/^[0-9a-f]{64}$/i.test(signature || "")
  ) {
    return false
  }
  const expected = await hmacHex(secret, `${host}:${expiresAt}`)
  return signature.toLowerCase() === expected.toLowerCase()
}

function cookieValue(c: Context): string {
  const raw = c.req.header("cookie") || ""
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=")
    if (idx < 0) continue
    if (part.slice(0, idx).trim() === COOKIE_NAME) {
      return part.slice(idx + 1).trim()
    }
  }
  return ""
}

/** 登录接口也可直接接受站点入口验证产生的 Cookie，避免访客二次验证。 */
export async function hasValidVisitorCookie(c: Context): Promise<boolean> {
  const value = cookieValue(c)
  if (!value) return false
  const secret = await visitorCookieSecret(c)
  return isValidVisitorToken(value, secret, requestHost(c))
}

/** 已登录的程序化客户端（WebDAV / API token / Bearer JWT）无需浏览器验证。 */
async function hasExplicitCredential(c: Context): Promise<boolean> {
  const hasHeader = Boolean(
    c.req.header("authorization") ||
      c.req.query("token") ||
      c.req.query("access_token"),
  )
  if (!hasHeader) return false
  try {
    const user = await getUserFromContext(c)
    return Boolean(user && !user.disabled && user.username !== "guest")
  } catch {
    return false
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
}

function safeReturnTo(c: Context): string {
  try {
    const url = new URL(c.req.url)
    const value = `${url.pathname}${url.search}`
    // 只允许站内相对路径；拒绝 //evil.com 与协议/控制字符。
    if (!value.startsWith("/") || value.startsWith("//")) return "/"
    if (/[\r\n\0]/.test(value)) return "/"
    return value
  } catch {
    return "/"
  }
}

/** 独立验证页：不加载 OpenList 前端，静态资源与 SPA 壳均不会绕过它。 */
export async function turnstileChallenge(c: Context): Promise<Response> {
  const key = await siteKey(c)
  const returnTo = safeReturnTo(c)
  if (returnTo === TURNSTILE_VERIFY_PATH) return c.redirect("/", 302)

  const jsString = (v: string) =>
    JSON.stringify(v).replace(/</g, "\\u003c").replace(/>/g, "\\u003e")

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <title>安全验证 · 梦鱼资源</title>
  <style>
    :root { color-scheme: light; font-family: "LXGW WenKai","Microsoft YaHei",system-ui,sans-serif; }
    * { box-sizing: border-box; }
    body {
      min-height: 100vh; margin: 0; display: grid; place-items: center; padding: 24px;
      background: url("https://bin.iucv.eu.cc") center/cover fixed no-repeat, #f4efff;
      color: #312e5f;
    }
    body::before { content:""; position:fixed; inset:0; background:rgba(255,255,255,.28); backdrop-filter:blur(7px); }
    .card {
      position: relative; width: min(420px,100%); padding: 34px 30px 30px;
      border:1px solid rgba(255,255,255,.72); border-radius:24px;
      background:rgba(255,255,255,.68); box-shadow:0 22px 60px rgba(79,48,145,.18);
      backdrop-filter:blur(18px); text-align:center;
    }
    .icon {
      width:54px; height:54px; margin:0 auto 16px; border-radius:18px;
      display:grid; place-items:center; color:#fff; font-size:27px; font-weight:700;
      background:linear-gradient(135deg,#8b5cf6,#c084fc); box-shadow:0 10px 24px rgba(139,92,246,.3);
    }
    h1 { margin:0 0 8px; font-size:24px; letter-spacing:.04em; }
    p { margin:0 0 24px; font-size:14px; line-height:1.7; color:#625d80; }
    #widget { min-height:68px; display:flex; justify-content:center; align-items:center; }
    .msg { min-height:22px; margin-top:15px; font-size:13px; color:#b4233e; }
    .tip { margin-top:18px; font-size:12px; color:#7b7695; }
    @media (prefers-color-scheme:dark) {
      :root { color-scheme:dark; color:#f1edff; }
      body::before { background:rgba(18,14,36,.48); }
      .card { background:rgba(32,26,56,.7); border-color:rgba(255,255,255,.16); }
      p,.tip { color:#c8c0e3; }
    }
  </style>
</head>
<body>
  <main class="card">
    <div class="icon">✓</div>
    <h1>安全验证</h1>
    <p>为了保护资源，请先完成一次人机验证。<br>验证通过后即可浏览本站内容。</p>
    <div id="widget"></div>
    <div class="msg" id="msg" role="status"></div>
    <div class="tip">如果验证框没有出现，请刷新页面或稍后再试。</div>
  </main>
  <script>
    window.__WB_RETURN__ = ${jsString(returnTo)};
    window.__WB_VERIFY_PATH__ = ${jsString(TURNSTILE_VERIFY_PATH)};
    window.__WB_SITEKEY__ = ${jsString(key)};
    window.__wbMessage = function (text) {
      document.getElementById('msg').textContent = text || '';
    };
    window.__wbSubmit = function (token) {
      window.__wbMessage('');
      fetch(window.__WB_VERIFY_PATH__, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: token })
      }).then(function (r) {
        return r.json().then(function (d) { return { ok: r.ok && d.code === 200, data: d }; });
      }).then(function (result) {
        if (result.ok) {
          location.replace(window.__WB_RETURN__ || '/');
        } else {
          window.__wbMessage((result.data && result.data.message) || '验证失败，请重试');
          if (window.turnstile) window.turnstile.reset();
        }
      }).catch(function () {
        window.__wbMessage('验证服务暂时不可用，请稍后重试');
        if (window.turnstile) window.turnstile.reset();
      });
    };
    window.__wbRender = function () {
      if (!window.turnstile) return window.__wbMessage('验证组件加载失败，请刷新页面');
      window.turnstile.render('#widget', {
        sitekey: window.__WB_SITEKEY__,
        theme: 'auto',
        callback: window.__wbSubmit,
        'expired-callback': function () { window.__wbMessage('验证已过期，请重新验证'); },
        'error-callback': function () { window.__wbMessage('验证组件加载失败，请刷新页面'); }
      });
    };
  </script>
  <script src="${TURNSTILE_API}?onload=__wbRender&render=explicit" async defer></script>
</body>
</html>`

  c.header("Cache-Control", "no-store, no-cache, must-revalidate")
  c.header("Pragma", "no-cache")
  c.header("X-Frame-Options", "DENY")
  c.header("X-Content-Type-Options", "nosniff")
  c.header("Referrer-Policy", "no-referrer")
  c.header(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; connect-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; frame-ancestors 'none'",
  )
  return c.html(html, 403)
}

/** POST token → siteverify → 签发短期 Cookie。 */
export async function verifyVisitor(c: Context): Promise<Response> {
  const body = await c.req.json().catch(() => ({}))
  const token = String(
    body.token ||
      body.turnstile_token ||
      body["cf-turnstile-response"] ||
      "",
  )
  const result = await verifyTurnstileToken(c, token)
  if (!result.ok) {
    return c.json(
      { code: 403, message: result.message, data: null },
      403,
    )
  }

  const secret = await visitorCookieSecret(c)
  if (!secret) {
    // 未配置密钥：不启用站点门禁，也不设置无意义 Cookie。
    return c.json({ code: 200, message: "success", data: { verified: false } })
  }
  const host = requestHost(c)
  const { value } = await createVisitorToken(secret, host)
  let cookie = `${COOKIE_NAME}=${value}; Path=/; Max-Age=${GATE_TTL_SECONDS}; HttpOnly; SameSite=Lax`
  try {
    if (new URL(c.req.url).protocol === "https:") cookie += "; Secure"
  } catch {
    cookie += "; Secure"
  }
  c.header("Set-Cookie", cookie)
  c.header("Cache-Control", "no-store")
  return c.json({ code: 200, message: "success", data: { verified: true } })
}

/** 站点引导 / 健康检查 / 协议客户端 / 静态资源必须放行。 */
function isGateExempt(pathname: string): boolean {
  if (pathname === TURNSTILE_VERIFY_PATH) return true
  if (
    pathname === "/api/public/settings" ||
    pathname === "/api/public/init_status" ||
    pathname === "/api/public/env_check" ||
    pathname === "/api/health" ||
    pathname === "/api/healthz" ||
    pathname === "/health" ||
    pathname === "/healthz" ||
    pathname === "/robots.txt" ||
    pathname === "/favicon.ico"
  ) {
    return true
  }
  // WebDAV / S3 是程序化协议客户端，不适合 Cookie 挑战。
  if (pathname === "/dav" || pathname.startsWith("/dav/")) return true
  if (pathname === "/s3" || pathname.startsWith("/s3/")) return true
  // 带扩展名的静态文件；index.html 属于页面入口，仍要验证。
  if (pathname !== "/index.html" && /\.[a-zA-Z0-9]+$/.test(pathname)) {
    return true
  }
  return false
}

function isApiLike(pathname: string): boolean {
  return (
    pathname.startsWith("/api/") ||
    pathname === "/d" ||
    pathname.startsWith("/d/") ||
    pathname === "/p" ||
    pathname.startsWith("/p/") ||
    pathname === "/sd" ||
    pathname.startsWith("/sd/")
  )
}

export async function visitorTurnstileMiddleware(
  c: Context,
  next: () => Promise<void>,
): Promise<Response | void> {
  const url = new URL(c.req.url)
  const pathname = url.pathname
  if (isGateExempt(pathname)) return next()

  const secret = await visitorCookieSecret(c)
  if (!secret) return next() // 未配置 Secret → 门禁关闭

  if (await hasValidVisitorCookie(c)) return next()
  if (await hasExplicitCredential(c)) return next()

  const method = c.req.method.toUpperCase()
  const isPageRequest =
    (method === "GET" || method === "HEAD") && !isApiLike(pathname)
  if (isPageRequest) return turnstileChallenge(c)

  return c.json(
    {
      code: 403,
      message: "请先完成人机验证",
      data: { turnstile_required: true, verify_path: TURNSTILE_VERIFY_PATH },
    },
    403,
  )
}
