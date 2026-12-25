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

const json = (res, status, body) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))

export function createApp({ secret }) {
  if (!secret) throw new Error('a webhook secret is required')
  const events = []

  return createServer(async (req, res) => {
    try {
      if (req.method === 'GET' && req.url === '/health') return json(res, 200, { ok: true })
      if (req.method === 'GET' && req.url === '/events') return json(res, 200, events)
      if (req.method !== 'POST' || req.url !== '/webhook') return json(res, 404, { error: 'not found' })
      const body = await readBody(req)
      if (!signatureIsValid(secret, body, req.headers['x-signature'])) return json(res, 401, { error: 'bad signature' })
      events.push({ receivedAt: Date.now(), payload: JSON.parse(body.toString('utf8')) })
      return json(res, 202, { accepted: true })
    } catch (error) {
      const status = error.status ?? (error instanceof SyntaxError ? 400 : 500)
      return json(res, status, { error: status === 500 ? 'internal error' : error.message })
    }
  })
}
