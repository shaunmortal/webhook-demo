import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { after, before, test } from 'node:test'
import { createApp } from '../src/app.js'

const SECRET = 'test-secret'
let server
let url

before(async () => {
  server = createApp({ secret: SECRET })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${server.address().port}`
})
after(() => server.close())

const sign = (body) => `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`
const post = (body, signature = sign(body)) =>
  fetch(`${url}/webhook`, { method: 'POST', headers: { 'x-signature': signature }, body })

test('stores a correctly signed event', async () => {
  const response = await post(JSON.stringify({ type: 'ping' }))
  assert.equal(response.status, 202)
  const events = await (await fetch(`${url}/events`)).json()
  assert.deepEqual(events.at(-1).payload, { type: 'ping' })
})

test('rejects a wrong or missing signature', async () => {
  assert.equal((await post('{}', 'sha256=00')).status, 401)
  assert.equal((await fetch(`${url}/webhook`, { method: 'POST', body: '{}' })).status, 401)
})

test('rejects a body that is not JSON', async () => {
  assert.equal((await post('not json')).status, 400)
})

test('answers a health check', async () => {
  const response = await fetch(`${url}/health`)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true })
})

test('answers 404 for anything else', async () => {
  assert.equal((await fetch(`${url}/nope`)).status, 404)
})

// A server of its own, so each test starts with a fresh allowance and can move the clock.
async function limitedApp(t, options) {
  const clock = { time: 0 }
  const app = createApp({ secret: SECRET, now: () => clock.time, ...options })
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve))
  t.after(() => app.close())
  const base = `http://127.0.0.1:${app.address().port}`
  const send = (body = '{}', headers = {}) =>
    fetch(`${base}/webhook`, { method: 'POST', headers: { 'x-signature': sign(body), ...headers }, body })
  const stored = async () => (await (await fetch(`${base}/events`)).json()).length
  return { clock, send, stored }
}

test('accepts requests up to the limit, then answers 429 with Retry-After and stores nothing', async (t) => {
  const { clock, send, stored } = await limitedApp(t, { rateLimitMax: 2, rateLimitWindowMs: 10_000 })
  assert.equal((await send()).status, 202)
  assert.equal((await send()).status, 202)
  clock.time = 2_500
  const response = await send()
  assert.equal(response.status, 429)
  assert.equal(response.headers.get('retry-after'), '8')
  assert.deepEqual(await response.json(), { error: 'too many requests' })
  assert.equal(await stored(), 2)
})

test('accepts requests again once the window has passed', async (t) => {
  const { clock, send } = await limitedApp(t, { rateLimitMax: 1, rateLimitWindowMs: 10_000 })
  assert.equal((await send()).status, 202)
  clock.time = 9_999
  const response = await send()
  assert.equal(response.status, 429)
  assert.equal(response.headers.get('retry-after'), '1')
  clock.time = 10_000
  assert.equal((await send()).status, 202)
  assert.equal((await send()).status, 429)
})

test('does not count unsigned or forged requests', async (t) => {
  const { send } = await limitedApp(t, { rateLimitMax: 1 })
  for (const signature of ['', 'sha256=00', sign('other body')]) {
    assert.equal((await send('{}', { 'x-signature': signature })).status, 401)
  }
  assert.equal((await send()).status, 202)
  assert.equal((await send('{}', { 'x-signature': 'sha256=00' })).status, 401)
})

test('shares one allowance whatever X-Forwarded-For says', async (t) => {
  const { send } = await limitedApp(t, { rateLimitMax: 1 })
  assert.equal((await send('{}', { 'x-forwarded-for': '192.0.2.1' })).status, 202)
  assert.equal((await send('{}', { 'x-forwarded-for': '192.0.2.2' })).status, 429)
})

test('allows 100 requests a minute by default', async (t) => {
  const { clock, send } = await limitedApp(t)
  for (let i = 0; i < 100; i += 1) assert.equal((await send()).status, 202)
  const response = await send()
  assert.equal(response.status, 429)
  assert.equal(response.headers.get('retry-after'), '60')
  clock.time = 60_000
  assert.equal((await send()).status, 202)
})

test('refuses limits that are not positive integers', () => {
  for (const value of [0, -1, 1.5, NaN, Infinity, '10']) {
    assert.throws(() => createApp({ secret: SECRET, rateLimitMax: value }), /rateLimitMax/)
    assert.throws(() => createApp({ secret: SECRET, rateLimitWindowMs: value }), /rateLimitWindowMs/)
  }
})
