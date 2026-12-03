import type { Metadata } from "next";

import { loadOrNotFound, requirePageSession } from "@/lib/page-session";
import { describeActivity, listActivity } from "@/modules/governance";
import { LocalTime } from "@/ui/local-time";
import { Badge, Card, EmptyState } from "@/ui/primitives";

export const metadata: Metadata = { title: "Activity" };

export default async function ActivityPage({ params }: { params: Promise<{ workspaceId: string; propertyId: string }> }) {
  const { workspaceId, propertyId } = await params;
  const { supabase } = await requirePageSession();
  const activity = await loadOrNotFound(() => listActivity(supabase, { workspaceId, propertyId, limit: 200 }));

  return (
    <Card title="Activity">
      <p className="faint">
        Every change is recorded with the person who made it. The history cannot be edited. It stores references and field
        names, not document or personal text.
      </p>
      {activity.length === 0 ? (
        <EmptyState title="No activity recorded yet" />
      ) : (
        <ul className="feed" aria-label="Property activity">
          {activity.map((event) => {
            const d = describeActivity(event);
            return (
              <li key={event.id}>
                <span>
                  {d.summary}{" "}
                  {event.actorKind !== "user" && <Badge>{event.actorKind === "system" ? "System" : "Admin operation"}</Badge>}
                </span>
                <span className="faint">
                  <LocalTime iso={event.occurredAt} />
                  {d.detail ? ` · ${d.detail}` : ""}
                  {event.entityVersion ? ` · version ${event.entityVersion}` : ""}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
