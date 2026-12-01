# ADR-0003: Stack and runtime

**Status:** Proposed

## Decision

- One TypeScript modular monolith (Next.js and React, server-side domain services) on PostgreSQL in an Australian region. Five modules: records, oversight, cases, governance, money.
- **Jobs and timers in Postgres.** An outbox written in the same transaction as the domain change; a Postgres-backed job queue claiming with `FOR UPDATE SKIP LOCKED`; a `due_at` sweeper every minute. No external workflow engine at first.
- RLS on every table; request handlers use a per-request scoped role so RLS applies server-side. The service role is limited to migrations and named admin jobs.
- Model access only through a gateway. Agents use read-only, scoped tools and return typed proposals ([ADR-0007](ADR-0007-agents.md)).

## Spike before accepting (1–2 days)

- **Database host:** Supabase vs Neon in an Australian region. Choose on RLS ergonomics with a scoped server role, backups, and data-processing terms.
- **Queue:** 10× expected load; kill the worker mid-timer, mid-retry and mid-send; replay webhooks. Pass = no lost timers and no duplicate side effects.
- **Inbound email provider:** signed webhooks, per-address routing, attachment limits, and Australian data handling.

## Revisit when

Median timers per open case exceed about 10, or 95th-percentile queue latency exceeds the shortest deadline warning the product promises.

## Accepted by

- Founder: _name, date_
- Founder: _name, date_
