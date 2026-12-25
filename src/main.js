import { createApp } from './app.js'

const port = Number(process.env.PORT ?? 3000)
// An unset variable leaves the default in createApp; anything else must be a positive integer.
const number = (value) => (value === undefined ? undefined : Number(value))
const rateLimit = { limit: number(process.env.RATE_LIMIT_MAX), windowMs: number(process.env.RATE_LIMIT_WINDOW_MS) }

createApp({ secret: process.env.WEBHOOK_SECRET, rateLimit }).listen(port, () => console.log(`listening on ${port}`))
