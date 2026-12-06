"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export interface TopbarNavItem {
  href: string;
  label: string;
  /** Exact match only (for the Overview root). */
  exact?: boolean;
  /** Visible and labelled, never simulated. */
  unavailable?: boolean;
}

export function TopbarNav({ items }: { items: TopbarNavItem[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Workspace" className="topbar-nav">
      {items.map((item) => {
        const active = item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link key={item.href} href={item.href} aria-current={active ? "page" : undefined} className={item.unavailable ? "tab-unavailable" : undefined} title={item.unavailable ? "Not available yet" : undefined}>
            {item.label}
            {item.unavailable && <span className="visually-hidden"> (not available yet)</span>}
          </Link>
        );
      })}
    </nav>
  );
}
