import { occupancy } from "@/modules/records";

import { Badge, Card, EmptyState } from "../primitives";

/**
 * OPTIONAL room-level view for co-living properties (e.g. Triana): who has
 * a right to each room, who actually lives there, and agreed capacity.
 * Presentational and data-source agnostic: today it is fed by the fixture
 * adapter; after consolidation by the persisted occupancy records.
 */
export function RoomOccupancyPanel({ model, date, source }: { model: occupancy.OccupancyModel; date: string; source: "fixture" | "persisted" }) {
  const rows = occupancy.spaceSummariesAt(model, date).filter((r) => r.space.kind !== "floor" && r.space.kind !== "building");
  const stateTone = { vacant: "neutral", occupied: "success", full: "accent", over_capacity: "danger" } as const;
  return (
    <Card
      title="Rooms and shared spaces (optional)"
      actions={source === "fixture" ? <Badge tone="warning">Synthetic fixture</Badge> : undefined}
    >
      <p className="faint">Rights come from agreements; occupancy is who actually lives there. Only verified rights are shown.</p>
      {rows.length === 0 ? (
        <EmptyState title="No rooms recorded">Room-level detail is optional. Tenancies work without it.</EmptyState>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th scope="col">Space</th>
                <th scope="col">Rights on {date}</th>
                <th scope="col">Occupants</th>
                <th scope="col">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.space.id}>
                  <td>{r.space.label}</td>
                  <td>
                    {r.rights.length === 0 ? (
                      <span className="muted">None verified</span>
                    ) : (
                      r.rights.map((x) => (
                        <div key={x.tenancyId + x.rightKind}>
                          {x.tenancyLabel} <Badge tone={x.rightKind === "exclusive" ? "accent" : "success"}>{x.rightKind}</Badge>
                          {x.inherited && <span className="faint"> (via enclosing room)</span>}
                        </div>
                      ))
                    )}
                  </td>
                  <td>{r.occupants.map((o) => o.participant.displayName).join(", ") || <span className="muted">—</span>}</td>
                  <td>
                    <Badge tone={stateTone[r.state]}>
                      {r.state.replace("_", " ")}
                      {r.capacity !== null ? ` · capacity ${r.capacity}` : ""}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

export function OccupancyTimeline({ model, tenancyId }: { model: occupancy.OccupancyModel; tenancyId: string | null }) {
  const events = occupancy.occupancyTimeline(model, tenancyId);
  return (
    <ul className="feed" aria-label="Occupancy timeline">
      {events.map((e) => (
        <li key={`${e.refId}-${e.kind}-${e.date}`}>
          <span>
            {e.label} {!e.verified && <Badge tone="warning">Not verified</Badge>}
          </span>
          <span className="faint">{e.date}</span>
        </li>
      ))}
    </ul>
  );
}
