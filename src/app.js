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

// Fixed window with one counter for the whole service: there is one secret, so there is one legitimate sender to key on.
// Returns 0 if the request is allowed, otherwise the seconds until the window ends.
function createRateLimiter(max, windowMs, now) {
  let windowStart = -Infinity
  let count = 0
  return () => {
    const time = now()
    if (time - windowStart >= windowMs) {
      windowStart = time
      count = 0
    }
    if (count >= max) return Math.ceil((windowStart + windowMs - time) / 1000)
    count += 1
    return 0
  }
}

const json = (res, status, body, headers) =>
  res.writeHead(status, { 'content-type': 'application/json', ...headers }).end(JSON.stringify(body))

export function createApp({ secret, rateLimitMax = 100, rateLimitWindowMs = 60_000, now = () => performance.now() }) {
  if (!secret) throw new Error('a webhook secret is required')
  for (const [name, value] of Object.entries({ rateLimitMax, rateLimitWindowMs })) {
    if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`)
  }
  const retryAfter = createRateLimiter(rateLimitMax, rateLimitWindowMs, now)
  const events = []

  return createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/health') return json(res, 200, { ok: true })
      if (req.method === 'GET' && req.url === '/events') return json(res, 200, events)
      if (req.method !== 'POST' || req.url !== '/webhook') return json(res, 404, { error: 'not found' })
      const body = await readBody(req)
      if (!signatureIsValid(secret, body, req.headers['x-signature'])) return json(res, 401, { error: 'bad signature' })
      // Only signed requests are counted, so unsigned or forged traffic cannot use up the allowance.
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
