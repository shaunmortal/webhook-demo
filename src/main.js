import { createApp } from './app.js'

const port = Number(process.env.PORT ?? 3000)
// Unset leaves the default in place; anything else must be a positive integer or createApp refuses to start.
const setting = (name) => (process.env[name] === undefined ? undefined : Number(process.env[name]))

createApp({
  secret: process.env.WEBHOOK_SECRET,
  rateLimitMax: setting('RATE_LIMIT_MAX'),
  rateLimitWindowMs: setting('RATE_LIMIT_WINDOW_MS'),
}).listen(port, () => console.log(`listening on ${port}`))
