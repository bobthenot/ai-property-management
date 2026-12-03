# cases module

Owns maintenance incidents, cases, affected spaces and assets, occupant impact, work orders, repair progress, safety incidents and (later) obligations. **Not implemented in M0/M1.** Planned for M5 (contract §2 P1-A, §7). Impact will be derived from space and occupancy relationships, and repair progress is tracked separately from cost and responsibility. Incoming maintenance proposals follow `src/integrations/contracts/maintenance-proposal.ts`.
