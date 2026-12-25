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
