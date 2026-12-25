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

test('answers the health check', async () => {
  const response = await fetch(`${url}/health`)
  assert.equal(response.status, 200)
  assert.deepEqual(await response.json(), { ok: true })
})

test('answers 404 for anything else', async () => {
  assert.equal((await fetch(`${url}/nope`)).status, 404)
})

async function startLimited(t, options) {
  const app = createApp({ secret: SECRET, ...options })
  await new Promise((resolve) => app.listen(0, '127.0.0.1', resolve))
  t.after(() => app.close())
  const base = `http://127.0.0.1:${app.address().port}`
  return {
    base,
    send: (body = '{}', headers = {}) =>
      fetch(`${base}/webhook`, { method: 'POST', headers: { 'x-signature': sign(body), ...headers }, body }),
  }
}

test('answers 429 with Retry-After over the limit and does not store the event', async (t) => {
  let time = 0
  const { base, send } = await startLimited(t, { rateLimit: { limit: 2, windowMs: 10_000 }, now: () => time })
  assert.equal((await send()).status, 202)
  assert.equal((await send()).status, 202)

  time = 2_500
  const rejected = await send(undefined, { 'x-forwarded-for': '203.0.113.7' })
  assert.equal(rejected.status, 429)
  assert.equal(rejected.headers.get('retry-after'), '8')
  assert.deepEqual(await rejected.json(), { error: 'too many requests' })
  assert.equal((await (await fetch(`${base}/events`)).json()).length, 2)

  time = 9_999
  assert.equal((await send()).headers.get('retry-after'), '1')
  time = 10_000
  assert.equal((await send()).status, 202)
})

test('does not count requests with a bad signature against the limit', async (t) => {
  const { send } = await startLimited(t, { rateLimit: { limit: 1 } })
  for (let i = 0; i < 3; i++) assert.equal((await send('{}', { 'x-signature': 'sha256=00' })).status, 401)
  assert.equal((await send()).status, 202)
  assert.equal((await send()).status, 429)
  assert.equal((await send('{}', { 'x-signature': 'sha256=00' })).status, 401)
})

test('allows 100 requests a minute by default', async (t) => {
  let time = 0
  const { send } = await startLimited(t, { now: () => time })
  for (let i = 0; i < 100; i++) assert.equal((await send()).status, 202)
  assert.equal((await send()).headers.get('retry-after'), '60')
})

test('refuses a limit or window that is not a positive integer', () => {
  for (const value of [0, -1, 1.5, NaN]) {
    assert.throws(() => createApp({ secret: SECRET, rateLimit: { limit: value } }), /limit must be/)
    assert.throws(() => createApp({ secret: SECRET, rateLimit: { windowMs: value } }), /windowMs must be/)
  }
})
