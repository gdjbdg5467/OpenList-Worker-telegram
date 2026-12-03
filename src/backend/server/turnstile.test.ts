import test from "node:test"
import assert from "node:assert/strict"
import {
  createVisitorToken,
  isValidVisitorToken,
  TURNSTILE_VERIFY_PATH,
  verifyVisitor,
  visitorTurnstileMiddleware,
} from "./turnstile"

const HOST = "alisl.us.ci"
const SECRET = "test-turnstile-secret"

function fakeContext(options: {
  url?: string
  method?: string
  headers?: Record<string, string>
  body?: unknown
  env?: Record<string, string>
} = {}) {
  const headers = options.headers || {}
  const responseHeaders = new Headers()
  let bodyResult: any = null
  const c: any = {
    env: options.env || {
      TURNSTILE_SECRET_KEY: SECRET,
      TURNSTILE_SITE_KEY: "0x-test-site-key",
    },
    req: {
      url: options.url || `https://${HOST}/`,
      method: options.method || "GET",
      header(name: string) {
        const key = name.toLowerCase()
        return Object.entries(headers).find(
          ([k]) => k.toLowerCase() === key,
        )?.[1]
      },
      query(name: string) {
        try {
          return new URL(options.url || `https://${HOST}/`).searchParams.get(name)
        } catch {
          return null
        }
      },
      async json() {
        return options.body || {}
      },
    },
    header(name: string, value: string) {
      responseHeaders.set(name, value)
    },
    html(html: string, status = 200) {
      bodyResult = { html, status }
      return new Response(html, {
        status,
        headers: { "content-type": "text/html; charset=utf-8" },
      })
    },
    json(data: unknown, status = 200) {
      bodyResult = { json: data, status }
      return new Response(JSON.stringify(data), {
        status,
        headers: { "content-type": "application/json" },
      })
    },
    redirect(url: string, status = 302) {
      bodyResult = { redirect: url, status }
      return new Response(null, { status, headers: { location: url } })
    },
  }
  return { c, responseHeaders, result: () => bodyResult }
}

test("visitor token signature is bound to host and expiry", async () => {
  const now = 1_800_000_000_000
  const { value, expiresAt } = await createVisitorToken(
    SECRET,
    HOST,
    now,
    3600,
  )
  assert.equal(
    await isValidVisitorToken(value, SECRET, HOST, now + 1000),
    true,
  )
  assert.equal(
    await isValidVisitorToken(value, SECRET, "other.example", now + 1000),
    false,
  )
  assert.equal(
    await isValidVisitorToken(value, "wrong-secret", HOST, now + 1000),
    false,
  )
  assert.equal(
    await isValidVisitorToken(value, SECRET, HOST, expiresAt + 1),
    false,
  )
})

test("root request without cookie receives standalone challenge", async () => {
  const { c } = fakeContext({
    url: `https://${HOST}/?from=test`,
    headers: { accept: "text/html" },
  })
  const response = await visitorTurnstileMiddleware(c, async () => {})
  assert.ok(response)
  assert.equal(response.status, 403)
  const html = await response.text()
  assert.match(html, /安全验证/)
  assert.match(html, /challenges\.cloudflare\.com/)
  assert.match(html, /0x-test-site-key/)
})

test("valid visitor cookie passes gate; invalid cookie does not", async () => {
  const now = Date.now()
  const { value } = await createVisitorToken(SECRET, HOST, now)
  let nextCalled = 0
  const valid = fakeContext({
    headers: { cookie: `wb_visitor=${value}` },
  })
  const validResponse = await visitorTurnstileMiddleware(valid.c, async () => {
    nextCalled += 1
  })
  assert.equal(validResponse, undefined)
  assert.equal(nextCalled, 1)

  const invalid = fakeContext({
    headers: { cookie: "wb_visitor=9999999999999.deadbeef" },
  })
  const invalidResponse = await visitorTurnstileMiddleware(
    invalid.c,
    async () => {},
  )
  assert.ok(invalidResponse)
  assert.equal(invalidResponse.status, 403)
})

test("browsing API without cookie is rejected before storage handlers", async () => {
  const { c, result } = fakeContext({
    url: `https://${HOST}/api/fs/list`,
    method: "POST",
  })
  const response = await visitorTurnstileMiddleware(c, async () => {})
  assert.ok(response)
  assert.equal(response.status, 403)
  assert.equal(result().json.code, 403)
  assert.equal(result().json.data.turnstile_required, true)
})

test("successful siteverify issues HttpOnly visitor cookie", async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ success: true }), {
      status: 200,
      headers: { "content-type": "application/json" },
    })) as typeof fetch
  try {
    const { c, responseHeaders, result } = fakeContext({
      url: `https://${HOST}${TURNSTILE_VERIFY_PATH}`,
      method: "POST",
      body: { token: "valid-token" },
    })
    const response = await verifyVisitor(c)
    assert.equal(response.status, 200)
    assert.equal(result().json.data.verified, true)
    const cookie = responseHeaders.get("set-cookie") || ""
    assert.match(cookie, /^wb_visitor=/)
    assert.match(cookie, /HttpOnly/)
    assert.match(cookie, /Secure/)
    assert.match(cookie, /SameSite=Lax/)
  } finally {
    globalThis.fetch = originalFetch
  }
})
