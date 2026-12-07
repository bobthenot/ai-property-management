/**
 * Records module (architecture.md §4): workspaces, memberships, properties,
 * authority, parties, spaces and assets in M0/M1. Tenancies, occupancy,
 * documents, evidence and verified facts join in M2/M3.
 *
 * Other modules use this public index only (enforced by ESLint).
 */
export * from "./schemas";
export * from "./types";
export * from "./tree";
export * from "./service";
export * from "./documents";
export * as tenancy from "./tenancy";
export * as occupancy from "./occupancy";
export * as portability from "./portability";
export * from "./tenancies";
export * from "./formatting";
