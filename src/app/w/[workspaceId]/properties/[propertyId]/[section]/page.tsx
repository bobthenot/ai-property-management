import { notFound } from "next/navigation";

import { Card, EmptyState } from "@/ui/primitives";

/**
 * Modules that do not exist yet are visible and clearly labelled, never
 * simulated with placeholder data (brief §39).
 */
const SECTIONS: Record<string, { title: string; milestone: string; description: string }> = {
  occupancy: {
    title: "Occupancy and agreements",
    milestone: "M2",
    description:
      "Tenancies, the people on each agreement, exclusive and shared rights to rooms and facilities, and dated occupancy. Multiple concurrent agreements per property are supported by design.",
  },
  documents: {
    title: "Documents",
    milestone: "M3",
    description:
      "Private uploads of leases, condition reports, invoices and statements, with content hashing, duplicate detection and authorised download.",
  },
  review: {
    title: "Facts and review",
    milestone: "M3",
    description:
      "Proposed facts with the exact evidence beside each value. Nothing becomes a verified fact without review, and corrections keep history.",
  },
  maintenance: {
    title: "Maintenance",
    milestone: "M5",
    description:
      "Cases linked to the affected spaces and assets, with occupant impact derived from rights and occupancy. Repair progress is tracked separately from cost and responsibility.",
  },
  finances: {
    title: "Finances",
    milestone: "M5",
    description:
      "Expenses, responsibility assessments and draft charge proposals. No charges, payments or collections are created automatically.",
  },
};

export default async function UnavailableSection({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  const info = SECTIONS[section];
  if (!info) notFound();
  return (
    <Card title={info.title}>
      <EmptyState title={`Not available yet — planned for milestone ${info.milestone}`}>
        <p>{info.description}</p>
        <p className="faint">No information is shown here until the module exists and holds real records.</p>
      </EmptyState>
    </Card>
  );
}
