# Digital Property — local synthetic MVP prototype

Node 22.13+ (uses built-in experimental `node:sqlite`), no npm install. From the repository root:

```sh
node --test prototype/digital-property/test/*.test.mjs
node prototype/digital-property/server.mjs
```

Open http://127.0.0.1:8788. Seeded fictional property plus create property, upload text/PDF/image/document files, inspect stored originals, manually propose evidence-linked facts, accept/reject, inspect timeline. Data persists locally in a temporary directory printed at startup; use `PROPERTY_OS_DEMO_DIR=/path/outside/repo` to reuse it across starts. Delete the directory to reset. No external model/network calls; files remain local. Text excerpts are manually selected/entered; PDF/image parsing is not implemented. This is a loopback-only single-user demonstration, **not authenticated, not production, synthetic/redacted fixtures only**. It does not enforce production RLS, scanning, encryption, backups, legal rules, or real tenant communication. Do not expose it via a tunnel or upload real tenancy records. The actual application will use Next.js and PostgreSQL after founder agreement; this is a disposable UX and domain proof, not a change to ADR-0003. No secrets needed.
