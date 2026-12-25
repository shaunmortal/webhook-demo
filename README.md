# webhook-service

A small service that receives signed webhooks. It is the practice target for the agent network's demo:
`scripts/make-demo-repo.sh` copies it into a git repository of its own.

- `POST /webhook` with header `x-signature: sha256=<hex HMAC of the body>` stores the event and answers `202`.
- `GET /events` lists the stored events.
- `GET /health` answers `200` with `{"ok": true}`.

Run `npm test`. Set `WEBHOOK_SECRET` and run `npm start` to serve on port 3000.

## Rate limiting

`POST /webhook` accepts a limited number of correctly signed requests per fixed time window. Past the limit it
answers `429` with a `Retry-After` header (in seconds) and does not store the event.

| Environment variable | Default | Meaning |
| --- | --- | --- |
| `RATE_LIMIT_MAX` | `100` | Signed requests accepted per window |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Window length in milliseconds |

Both must be positive integers, or the service does not start.

Requests are counted after the signature check, so unsigned or forged traffic cannot use up the quota. There is
one counter for the whole service, because there is one secret. Client addresses and `X-Forwarded-For` are not
read, so a proxy in front needs no configuration.

Limitations:

- The count is per process. It resets on restart, and each replica allows the full limit.
- Up to twice the limit can pass in a short burst around a window boundary.
- Requests with a bad signature are not limited. Each still costs a body read (up to 64 KB) and an HMAC, so
  protect against floods at a proxy or the network edge.
- The signature has no timestamp, so anyone holding a captured request can replay it and use up the quota.
- A sender that does not retry after `429` loses the event.
