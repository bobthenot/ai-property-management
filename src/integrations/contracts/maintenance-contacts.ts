import { z } from "zod";

/**
 * Maintenance contacts, version 1: the owner's own tradies and vendors, how
 * to reach them, and what they handle. Stored in Supabase
 * (supabase/migrations/20261203233000_maintenance_contacts.sql); the agents
 * read and write them only through the agent_* commands.
 *
 * Categories and urgencies are the ones the SMS maintenance sub-agent sets on
 * a request (src/intelligence/maintenance/intake.ts), so a request maps to
 * its contacts with no translation.
 */

export const CONTACT_CATEGORIES = [
  "appliance",
  "plumbing",
  "electrical",
  "heating_cooling",
  "structure",
  "pest",
  "safety",
  "other",
] as const;
export type ContactCategory = (typeof CONTACT_CATEGORIES)[number];

export const CONTACT_URGENCIES = ["routine", "urgent", "emergency"] as const;
export type ContactUrgency = (typeof CONTACT_URGENCIES)[number];

export const CONTACT_METHODS = ["phone_call", "sms", "email"] as const;
export type ContactMethodKind = (typeof CONTACT_METHODS)[number];

/** business_hours: Monday to Friday, 08:00 to 18:00 in the property's time zone. */
export const AVAILABILITIES = ["any_time", "business_hours", "after_hours"] as const;
export type Availability = (typeof AVAILABILITIES)[number];

const E164 = /^\+[1-9]\d{6,14}$/;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;

export const contactMethodInput = z
  .object({
    method: z.enum(CONTACT_METHODS),
    /** E.164 phone number for phone_call and sms, an email address for email. */
    address: z.string().trim().min(3).max(254),
    availability: z.enum(AVAILABILITIES).default("any_time"),
    label: z.string().trim().min(1).max(120).optional(),
  })
  .strict()
  .superRefine((m, ctx) => {
    const ok = m.method === "email" ? EMAIL.test(m.address) : E164.test(m.address);
    if (!ok) {
      ctx.addIssue({
        code: "custom",
        path: ["address"],
        message: m.method === "email" ? "not an email address" : "use E.164, like +12135550100",
      });
    }
  });
export type ContactMethodInput = z.input<typeof contactMethodInput>;

export const contactServiceInput = z
  .object({
    category: z.enum(CONTACT_CATEGORIES),
    /** Which urgencies they take for this category. Default: all three. */
    urgencies: z.array(z.enum(CONTACT_URGENCIES)).min(1).max(3).optional(),
    /** 1 = first call for this category. Default 1. */
    priority: z.number().int().min(1).max(20).optional(),
    notes: z.string().trim().min(1).max(500).optional(),
  })
  .strict();

/**
 * One contact to add or change. `methods` are in order of preference: the
 * first is how they prefer to be contacted.
 */
export const maintenanceContactInput = z
  .object({
    contactId: z.string().uuid().optional(),
    name: z.string().trim().min(1).max(120),
    kind: z.enum(["person", "organization"]).default("organization"),
    status: z.enum(["active", "paused", "archived"]).default("active"),
    /** true: covers every property in the workspace. */
    allProperties: z.boolean().default(false),
    /** Properties covered when allProperties is false. */
    propertyIds: z.array(z.string().uuid()).max(50).default([]),
    notes: z.string().trim().min(1).max(2000).optional(),
    methods: z.array(contactMethodInput).max(20).default([]),
    services: z.array(contactServiceInput).max(8).default([]),
  })
  .strict()
  .superRefine((c, ctx) => {
    if (c.status !== "archived" && c.methods.length === 0) {
      ctx.addIssue({ code: "custom", path: ["methods"], message: "add at least one way to reach them" });
    }
    const cats = c.services.map((s) => s.category);
    if (new Set(cats).size !== cats.length) {
      ctx.addIssue({ code: "custom", path: ["services"], message: "list each category once" });
    }
  });
export type MaintenanceContactInput = z.input<typeof maintenanceContactInput>;

const contactMethod = z.object({
  method: z.enum(CONTACT_METHODS),
  address: z.string(),
  rank: z.number().int(),
  availability: z.enum(AVAILABILITIES),
  label: z.string().nullable(),
});
export type ContactMethod = z.infer<typeof contactMethod>;

/** A contact as stored (agent_maintenance_contacts). */
export const maintenanceContactV1 = z.object({
  contactId: z.string().uuid(),
  partyId: z.string().uuid(),
  name: z.string(),
  kind: z.enum(["person", "organization"]),
  status: z.enum(["active", "paused", "archived"]),
  version: z.number().int(),
  allProperties: z.boolean(),
  notes: z.string().nullable(),
  methods: z.array(contactMethod),
  services: z.array(
    z.object({
      category: z.enum(CONTACT_CATEGORIES),
      urgencies: z.array(z.enum(CONTACT_URGENCIES)),
      priority: z.number().int(),
      notes: z.string().nullable(),
    }),
  ),
  propertyIds: z.array(z.string().uuid()),
});
export type MaintenanceContactV1 = z.infer<typeof maintenanceContactV1>;

/**
 * One match for a request (agent_maintenance_contacts_for), in the order to
 * try them. contactNow is the most preferred method that fits the time of
 * day at the property; null when none does (methods still lists them all).
 */
export const contactMatchV1 = maintenanceContactV1.extend({
  priority: z.number().int(),
  urgencies: z.array(z.enum(CONTACT_URGENCIES)),
  serviceNotes: z.string().nullable(),
  contactNow: contactMethod.omit({ rank: true }).nullable(),
});
export type ContactMatchV1 = z.infer<typeof contactMatchV1>;
