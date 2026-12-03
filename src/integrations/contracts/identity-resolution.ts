/**
 * Identity resolution contract (contract §6, brief §51). The PLATFORM, not
 * the adapter or a model, binds an inbound event to workspace, property,
 * party, tenancy, spaces and authority. A handle (phone number, address)
 * alone is never sufficient; ambiguity is quarantined for human review.
 *
 * Interface only in M1: tenancies and occupancy arrive in M2, so a resolver
 * cannot yet return a tenancy. Implementations must not guess.
 */

export type ResolutionOutcome =
  | {
      status: "resolved";
      workspaceId: string;
      propertyId: string;
      partyId: string | null;
      /** Available from M2. Null means "not resolved", never "no tenancy". */
      tenancyId: null;
      relevantSpaceIds: string[];
      authorityVersionId: string;
      /** What the platform may do in reply. Always empty while external actions are disabled. */
      permittedReplies: [];
    }
  | {
      status: "quarantined";
      reason: "unknown_handle" | "ambiguous_handle" | "invalid_signature" | "no_authority" | "outside_scope";
      /** Candidate scopes for a human reviewer; never acted on automatically. */
      candidateCount: number;
    };

export interface IdentityResolver {
  resolve(input: {
    channel: string;
    provider: string;
    providerAccountId: string;
    senderHandleRef: string;
    recipientHandleRef: string;
  }): Promise<ResolutionOutcome>;
}

/** The only resolver available today: everything is quarantined for review. */
export const quarantineAllResolver: IdentityResolver = {
  async resolve() {
    return { status: "quarantined", reason: "unknown_handle", candidateCount: 0 };
  },
};
