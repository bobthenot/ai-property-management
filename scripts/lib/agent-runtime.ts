/**
 * Shared start-up for the agent scripts: connect to Supabase with the secret
 * key and find the property they work on.
 *
 * The property comes from the database, never from a file:
 *   - the SMS test line resolves its own number (SMS_FROM_NUMBER) to the
 *     channel endpoint registered by `npm run agents:setup`;
 *   - AGENT_PROPERTY_ID overrides that (for example the seeded T35 property
 *     on a local stack: 00000000-0000-4000-8000-0000000000a1).
 */
import { call, createAgentClient, type AgentClient } from "../../src/integrations/supabase/agent-db.js";
import { loadAgentProperty, type AgentPropertySetup } from "../../src/intelligence/supabase-stores.js";

export const SMS_PROVIDER = "telnyx";

export interface AgentRuntime {
  db: AgentClient;
  propertyId: string;
  /** The SMS endpoint, when SMS_FROM_NUMBER is registered. */
  endpointId: string | null;
  property: AgentPropertySetup;
}

export async function startAgentRuntime(opts: { needEndpoint?: boolean } = {}): Promise<AgentRuntime> {
  const db = createAgentClient();
  const from = process.env.SMS_FROM_NUMBER;
  let endpointId: string | null = null;
  let propertyId = process.env.AGENT_PROPERTY_ID ?? null;
  if (from) {
    try {
      const ep = (await call(db, "agent_resolve_endpoint", { p_provider: SMS_PROVIDER, p_channel: "sms", p_address: from })) as {
        endpoint_id: string;
        property_id: string;
      };
      endpointId = ep.endpoint_id;
      if (propertyId && propertyId !== ep.property_id) {
        throw new Error(`SMS_FROM_NUMBER is registered to property ${ep.property_id}, not AGENT_PROPERTY_ID ${propertyId}`);
      }
      propertyId = ep.property_id;
    } catch (err) {
      if (!(err instanceof Error) || !/not_found/.test(err.message)) throw err;
    }
  }
  if (opts.needEndpoint && !endpointId) {
    throw new Error("SMS_FROM_NUMBER is not registered in Supabase. Run npm run agents:setup first.");
  }
  if (!propertyId) {
    throw new Error("No property: set SMS_FROM_NUMBER (registered by npm run agents:setup) or AGENT_PROPERTY_ID.");
  }
  const property = await loadAgentProperty(db, propertyId);
  return { db, propertyId, endpointId, property };
}
