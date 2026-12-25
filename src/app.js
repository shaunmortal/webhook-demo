import { createHmac, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'

const MAX_BODY_BYTES = 64 * 1024

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(Object.assign(new Error('body too large'), { status: 413 }))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks)))
    req.on('error', reject)
  })
}

function signatureIsValid(secret, body, header) {
  const expected = Buffer.from(`sha256=${createHmac('sha256', secret).update(body).digest('hex')}`)
  const given = Buffer.from(String(header ?? ''))
  return given.length === expected.length && timingSafeEqual(given, expected)
}

// Fixed window: a single counter, so memory use is constant. Returns 0 if the request is
// allowed, otherwise the number of seconds until the window ends.
function createRateLimiter({ limit, windowMs }, now) {
  for (const [name, value] of Object.entries({ limit, windowMs })) {
    if (!Number.isSafeInteger(value) || value < 1) throw new Error(`rate limit ${name} must be a positive integer`)
  }
  let windowStart = -Infinity
  let count = 0

  return () => {
    const time = now()
    if (time - windowStart >= windowMs) {
      windowStart = time
      count = 0
    }
    if (count >= limit) return Math.ceil((windowStart + windowMs - time) / 1000)
    count++
    return 0
  }
}

const json = (res, status, body, headers) =>
  res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body))

export function createApp({ secret, rateLimit: { limit = 100, windowMs = 60_000 } = {}, now = () => performance.now() }) {
  if (!secret) throw new Error('a webhook secret is required')
  const retryAfter = createRateLimiter({ limit, windowMs }, now)
  const events = []

  return createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/health') return json(res, 200, { ok: true })
      if (req.method === 'GET' && req.url === '/events') return json(res, 200, events)
      if (req.method !== 'POST' || req.url !== '/webhook') return json(res, 404, { error: 'not found' })
      const body = await readBody(req)
      if (!signatureIsValid(secret, body, req.headers['x-signature'])) return json(res, 401, { error: 'bad signature' })
      // Counted only after the signature check, so unauthenticated requests cannot use up the quota.
      const wait = retryAfter()
      if (wait) return json(res, 429, { error: 'too many requests' }, { 'retry-after': String(wait) })
      events.push({ receivedAt: Date.now(), payload: JSON.parse(body.toString('utf8')) })
      return json(res, 202, { accepted: true })
    } catch (error) {
      const status = error.status ?? (error instanceof SyntaxError ? 400 : 500)
      return json(res, status, { error: status === 500 ? 'internal error' : error.message })
    }
  })
}
