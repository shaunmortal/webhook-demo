# webhook-service

A small service that receives signed webhooks. It is the practice target for the agent network's demo:
`scripts/make-demo-repo.sh` copies it into a git repository of its own.

- `POST /webhook` with header `x-signature: sha256=<hex HMAC of the body>` stores the event and answers `202`.
- `GET /events` lists the stored events.
- `GET /health` answers `200` with `{"ok": true}`.

Run `npm test`. Set `WEBHOOK_SECRET` and run `npm start` to serve on port 3000.
