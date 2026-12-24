import { createApp } from './app.js'

const port = Number(process.env.PORT ?? 3000)
createApp({ secret: process.env.WEBHOOK_SECRET }).listen(port, () => console.log(`listening on ${port}`))
