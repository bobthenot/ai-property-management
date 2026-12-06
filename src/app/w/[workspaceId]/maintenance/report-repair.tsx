"use client";

import { useState } from "react";

import { SimpleForm } from "@/ui/simple-form";

export function ReportRepair({ workspaceId, properties }: { workspaceId: string; properties: { id: string; label: string }[] }) {
  const [propertyId, setPropertyId] = useState(properties[0]?.id ?? "");
  return (
    <div className="stack">
      <div className="field">
        <label htmlFor="repair-property">Property</label>
        <select id="repair-property" className="select" value={propertyId} onChange={(e) => setPropertyId(e.target.value)}>
          {properties.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </div>
      <SimpleForm
        key={propertyId}
        url={`/api/v1/workspaces/${workspaceId}/properties/${propertyId}/cases`}
        submitLabel="Open a case"
        fields={[
          { name: "title", label: "What is wrong", required: true },
          { name: "category", label: "Kind of work", type: "select", options: ["appliance", "plumbing", "electrical", "heating_cooling", "structure", "pest", "safety", "other"].map((c) => ({ value: c, label: c.replace("_", " ") })) },
          { name: "urgency", label: "Urgency", type: "select", options: [{ value: "routine", label: "Routine" }, { value: "urgent", label: "Urgent" }, { value: "emergency", label: "Emergency" }] },
        ]}
      />
    </div>
  );
}
