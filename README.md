# webhook-service

A small service that receives signed webhooks. It is the practice target for the agent network's demo:
`scripts/make-demo-repo.sh` copies it into a git repository of its own.

- `POST /webhook` with header `x-signature: sha256=<hex HMAC of the body>` stores the event and answers `202`.
- `GET /events` lists the stored events.
- `GET /health` answers `200` with `{"ok": true}`.

Run `npm test`. Set `WEBHOOK_SECRET` and run `npm start` to serve on port 3000.

## Rate limiting

`POST /webhook` accepts a limited number of correctly signed requests per window. Over the limit it answers `429`
with a `Retry-After` header (whole seconds) and does not store the event.

| Variable | Default | Meaning |
| --- | --- | --- |
| `RATE_LIMIT_MAX` | `100` | Signed requests accepted per window |
| `RATE_LIMIT_WINDOW_MS` | `60000` | Window length in milliseconds |

Both must be positive integers, or the service refuses to start.

- The limit is for the whole service, not per client address. `X-Forwarded-For` is never read.
- Unsigned and wrongly signed requests are not counted, and are not limited either: handle floods at a proxy or
  firewall in front of the service.
- Every signed request counts, including retries, replays of a captured request and bodies that are not JSON.
- A fixed window allows up to twice the limit in a short burst around the window boundary.
- The counter is in memory and per process: a restart resets it, and each replica allows the full limit.
