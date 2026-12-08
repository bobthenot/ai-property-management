import Link from "next/link";

import { TopbarNav, type TopbarNavItem } from "./topbar-nav";

export function Topbar({
  userEmail,
  nav,
  context,
}: {
  userEmail: string | null;
  nav?: TopbarNavItem[];
  context?: { href: string; label: string };
}) {
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link href="/workspaces" className="brand">
          <span className="brand-mark" aria-hidden="true" /> Property OS
        </Link>
        {context && (
          <Link href={context.href} className="muted topbar-context">
            {context.label}
          </Link>
        )}
        {nav && <TopbarNav items={nav} />}
        <span className="topbar-spacer" />
        <div className="topbar-user">
          {userEmail && <span>{userEmail}</span>}
          <form action="/auth/signout" method="post">
            <button type="submit" className="btn btn-ghost btn-small">
              Sign out
            </button>
          </form>
        </div>
      </div>
    </header>
  );
}
