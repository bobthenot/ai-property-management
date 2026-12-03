import { redirect } from "next/navigation";

import { getAppConfig } from "@/lib/env";
import { Notice } from "@/ui/primitives";

export default function Home() {
  const config = getAppConfig();
  if (config.status === "ready") redirect("/workspaces");
  return (
    <main id="main" className="page">
      <Notice tone="info" title="This deployment has no data backend">
        <p>{config.reason} Property records are available only in local development and the shared staging environment.</p>
      </Notice>
    </main>
  );
}
