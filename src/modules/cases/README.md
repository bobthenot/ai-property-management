# cases module

Maintenance cases, owner approvals, the owner inbox, deadlines and the "required actions" list (Priority 4). Pure TypeScript with fixtures: **not persisted yet**. See [docs/platform/operations.md](../../../docs/platform/operations.md).

Builds above Liam's intake: logged `maintenance_requests` and `maintenanceProposalV1` become reports on a case; `maintenance_dispatches` statuses are read as input. Nothing in this module sends, dispatches, pays or decides responsibility.
