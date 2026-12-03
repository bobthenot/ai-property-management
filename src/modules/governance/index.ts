/**
 * Governance module (architecture.md §4): authorization boundaries, audit
 * events, the error contract and, later, actions, approvals, policy versions
 * and the controlled executor. M1 implements the error contract and audit
 * read models; audit events are written only inside database commands.
 */
export { DomainError, fromDatabaseError, isVersionConflict } from "./errors";
export type { ApiErrorStatus, PostgrestLikeError } from "./errors";
export { listActivity, getChangeCursor } from "./activity";
export type { ActivityEntry } from "./activity";
export { describeActivity } from "./describe";
