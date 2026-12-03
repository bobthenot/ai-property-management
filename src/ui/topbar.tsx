import Link from "next/link";

export function Topbar({
  userEmail,
  nav,
  context,
}: {
  userEmail: string | null;
  nav?: { href: string; label: string; current?: boolean }[];
  context?: { href: string; label: string };
}) {
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <Link href="/workspaces" className="brand">
          <span className="brand-mark" aria-hidden="true" /> Property OS
        </Link>
        {context && (
          <Link href={context.href} className="muted">
            {context.label}
          </Link>
        )}
        {nav && (
          <nav aria-label="Workspace" className="topbar-nav">
            {nav.map((item) => (
              <Link key={item.href} href={item.href} aria-current={item.current ? "page" : undefined}>
                {item.label}
              </Link>
            ))}
          </nav>
        )}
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
