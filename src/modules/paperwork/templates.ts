import type { LeaseTopic } from "../../integrations/contracts/lease-rules";

export interface ConsentFormView {
  requestId: string;
  requestType: RequestType;
  status: "form_sent" | "signed" | "approved" | "declined";
  expired: boolean;
  language: "en" | "es";
  propertyLabel: string;
  title: string;
  templateVersion: number;
  questions: FormQuestion[];
  agreement: string;
  agreementSha256: string;
  formSentAt: string | null;
  decidedAt: string | null;
  signatures: { signerKind: "tenant" | "owner"; signerName: string; answers: Record<string, string>; signedAt: string; agreementSha256: string }[];
}

/**
 * Tenant paperwork (plan 7): things a tenant asks the landlord's OK for, and
 * the forms the owner publishes for them. The database
 * (migration 20261209200000) holds templates, requests and signatures.
 */

export const REQUEST_TYPES = ["pet", "sublet", "guest", "alteration"] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];

/** The lease topic each request type answers. */
export const TOPIC_REQUEST_TYPE: Partial<Record<LeaseTopic, RequestType>> = {
  pets: "pet",
  subletting_and_assignment: "sublet",
  guests_and_occupants: "guest",
  alterations_and_decor: "alteration",
};

export const REQUEST_LABEL: Record<RequestType, { en: string; es: string }> = {
  pet: { en: "pet", es: "mascota" },
  sublet: { en: "sublet", es: "subarriendo" },
  guest: { en: "long-stay guest", es: "invitado de larga estancia" },
  alteration: { en: "change to the home", es: "cambio en la vivienda" },
};

export const QUESTION_KINDS = ["text", "long_text", "number", "date", "yes_no"] as const;
export interface FormQuestion {
  key: string;
  label: string;
  kind: (typeof QUESTION_KINDS)[number];
  required?: boolean;
}

export interface StarterTemplate {
  title: string;
  questions: FormQuestion[];
  agreement: string;
}

/**
 * Starter forms the owner can publish as they are or edit first. Plain,
 * general wording; the owner (and their lawyer) decide what they sign up to.
 */
export const STARTER_TEMPLATES: Record<RequestType, Record<"en" | "es", StarterTemplate>> = {
  pet: {
    en: {
      title: "Pet agreement",
      questions: [
        { key: "pet_name", label: "Pet's name", kind: "text", required: true },
        { key: "species_breed", label: "Type and breed (for example dog, Labrador)", kind: "text", required: true },
        { key: "weight_kg", label: "Weight in kg", kind: "number" },
        { key: "vaccinated", label: "Vaccinations up to date?", kind: "yes_no", required: true },
        { key: "notes", label: "Anything else the landlord should know", kind: "long_text" },
      ],
      agreement: [
        "1. The tenant may keep the pet described above at the property once the landlord approves this request.",
        "2. The tenant is responsible for any damage the pet causes to the property, including floors, doors, walls, furniture and the garden, and will pay for repair or replacement.",
        "3. The tenant will keep the pet under control, clean up after it, and make sure it does not disturb neighbours. Repeated complaints may lead the landlord to withdraw this permission.",
        "4. The tenant will pay for professional cleaning, including pest treatment if needed, when they move out.",
        "5. This permission covers only the pet described above. Another or a replacement pet needs a new request.",
        "6. Everything else in the lease stays the same.",
      ].join("\n"),
    },
    es: {
      title: "Acuerdo de mascota",
      questions: [
        { key: "pet_name", label: "Nombre de la mascota", kind: "text", required: true },
        { key: "species_breed", label: "Tipo y raza (por ejemplo perro, labrador)", kind: "text", required: true },
        { key: "weight_kg", label: "Peso en kg", kind: "number" },
        { key: "vaccinated", label: "¿Vacunas al día?", kind: "yes_no", required: true },
        { key: "notes", label: "Algo más que deba saber el propietario", kind: "long_text" },
      ],
      agreement: [
        "1. El inquilino puede tener en la vivienda la mascota descrita arriba una vez que el propietario apruebe esta solicitud.",
        "2. El inquilino es responsable de cualquier daño que cause la mascota en la vivienda, incluidos suelos, puertas, paredes, muebles y jardín, y pagará su reparación o sustitución.",
        "3. El inquilino mantendrá a la mascota bajo control, recogerá sus excrementos y evitará molestias a los vecinos. Las quejas repetidas pueden llevar al propietario a retirar este permiso.",
        "4. El inquilino pagará una limpieza profesional, incluido el tratamiento contra plagas si hace falta, al dejar la vivienda.",
        "5. Este permiso cubre solo la mascota descrita arriba. Otra mascota, o una que la sustituya, necesita una nueva solicitud.",
        "6. El resto del contrato no cambia.",
      ].join("\n"),
    },
  },
  sublet: {
    en: {
      title: "Sublet request",
      questions: [
        { key: "subtenant_name", label: "Full name of the person moving in", kind: "text", required: true },
        { key: "subtenant_contact", label: "Their phone or email", kind: "text", required: true },
        { key: "start_date", label: "Start date", kind: "date", required: true },
        { key: "end_date", label: "End date", kind: "date", required: true },
        { key: "rooms", label: "Which room or part of the home", kind: "text" },
      ],
      agreement: [
        "1. The tenant asks the landlord's permission to sublet as described above, for the dates given.",
        "2. The tenant stays fully responsible for the rent, for any damage and for everything else in the lease during the sublet, including anything the subtenant does.",
        "3. The subtenant may need to pass the landlord's usual checks before the sublet starts.",
        "4. The sublet ends on the end date given. Any extension needs a new request.",
        "5. Everything else in the lease stays the same.",
      ].join("\n"),
    },
    es: {
      title: "Solicitud de subarriendo",
      questions: [
        { key: "subtenant_name", label: "Nombre completo de la persona que entra", kind: "text", required: true },
        { key: "subtenant_contact", label: "Su teléfono o email", kind: "text", required: true },
        { key: "start_date", label: "Fecha de inicio", kind: "date", required: true },
        { key: "end_date", label: "Fecha de fin", kind: "date", required: true },
        { key: "rooms", label: "Qué habitación o parte de la vivienda", kind: "text" },
      ],
      agreement: [
        "1. El inquilino pide permiso al propietario para subarrendar como se describe arriba, en las fechas indicadas.",
        "2. El inquilino sigue siendo responsable de la renta, de cualquier daño y de todo lo demás del contrato durante el subarriendo, incluido lo que haga el subarrendatario.",
        "3. Es posible que el subarrendatario tenga que pasar las comprobaciones habituales del propietario antes de empezar.",
        "4. El subarriendo termina en la fecha de fin indicada. Cualquier prórroga necesita una nueva solicitud.",
        "5. El resto del contrato no cambia.",
      ].join("\n"),
    },
  },
  guest: {
    en: {
      title: "Long-stay guest request",
      questions: [
        { key: "guest_name", label: "Guest's full name", kind: "text", required: true },
        { key: "arrival", label: "Arrival date", kind: "date", required: true },
        { key: "departure", label: "Departure date", kind: "date", required: true },
        { key: "relationship", label: "How you know them", kind: "text" },
      ],
      agreement: [
        "1. The tenant asks the landlord's permission for the guest named above to stay for the dates given.",
        "2. The tenant is responsible for the guest's behaviour and for any damage they cause.",
        "3. The guest will follow the house rules and will leave by the departure date. A longer stay needs a new request.",
        "4. The guest does not become a tenant and gets no rights under the lease.",
        "5. Everything else in the lease stays the same.",
      ].join("\n"),
    },
    es: {
      title: "Solicitud de invitado de larga estancia",
      questions: [
        { key: "guest_name", label: "Nombre completo del invitado", kind: "text", required: true },
        { key: "arrival", label: "Fecha de llegada", kind: "date", required: true },
        { key: "departure", label: "Fecha de salida", kind: "date", required: true },
        { key: "relationship", label: "De qué lo conoces", kind: "text" },
      ],
      agreement: [
        "1. El inquilino pide permiso al propietario para que el invitado indicado arriba se quede en las fechas indicadas.",
        "2. El inquilino es responsable del comportamiento del invitado y de cualquier daño que cause.",
        "3. El invitado seguirá las normas de la casa y se irá en la fecha de salida. Una estancia más larga necesita una nueva solicitud.",
        "4. El invitado no pasa a ser inquilino ni adquiere derechos por el contrato.",
        "5. El resto del contrato no cambia.",
      ].join("\n"),
    },
  },
  alteration: {
    en: {
      title: "Change to the home",
      questions: [
        { key: "what", label: "What you want to change (for example paint, shelves, TV mount)", kind: "long_text", required: true },
        { key: "where", label: "Where in the home", kind: "text", required: true },
        { key: "who", label: "Who will do the work", kind: "text" },
        { key: "when", label: "When", kind: "date" },
      ],
      agreement: [
        "1. The tenant asks the landlord's permission to make the change described above.",
        "2. The work will be done carefully and safely, at the tenant's cost, by the tenant or a competent person.",
        "3. The tenant is responsible for any damage caused by the work.",
        "4. When they move out, the tenant will put the home back as it was, at their cost, unless the landlord agrees in writing that the change can stay.",
        "5. Everything else in the lease stays the same.",
      ].join("\n"),
    },
    es: {
      title: "Cambio en la vivienda",
      questions: [
        { key: "what", label: "Qué quieres cambiar (por ejemplo pintura, estantes, soporte de TV)", kind: "long_text", required: true },
        { key: "where", label: "En qué parte de la vivienda", kind: "text", required: true },
        { key: "who", label: "Quién hará el trabajo", kind: "text" },
        { key: "when", label: "Cuándo", kind: "date" },
      ],
      agreement: [
        "1. El inquilino pide permiso al propietario para hacer el cambio descrito arriba.",
        "2. El trabajo se hará con cuidado y de forma segura, a cargo del inquilino, por él mismo o por una persona competente.",
        "3. El inquilino es responsable de cualquier daño que cause el trabajo.",
        "4. Al dejar la vivienda, el inquilino la devolverá a su estado original, a su cargo, salvo que el propietario acepte por escrito que el cambio se quede.",
        "5. El resto del contrato no cambia.",
      ].join("\n"),
    },
  },
};
