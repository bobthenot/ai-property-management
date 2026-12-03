import Link from "next/link";

import { EmptyState } from "@/ui/primitives";

export default function NotFound() {
  return (
    <main id="main" className="page">
      <EmptyState title="Not found" action={<Link href="/workspaces">Go to your workspaces</Link>}>
        This page does not exist, or you do not have access to it.
      </EmptyState>
    </main>
  );
}
