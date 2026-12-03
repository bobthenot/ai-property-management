"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export interface TabItem {
  href: string;
  label: string;
  unavailable?: string;
  exact?: boolean;
}

/** Section navigation with aria-current. Unavailable sections stay visible and labelled, never faked. */
export function NavTabs({ items, label }: { items: TabItem[]; label: string }) {
  const pathname = usePathname();
  return (
    <nav aria-label={label} className="tabs">
      {items.map((item) => {
        const active = item.exact ? pathname === item.href : pathname === item.href || pathname.startsWith(`${item.href}/`);
        return (
          <Link
            key={item.href}
            href={item.href}
            aria-current={active ? "page" : undefined}
            className={item.unavailable ? "tab-unavailable" : undefined}
            title={item.unavailable ? `Not available yet (${item.unavailable})` : undefined}
          >
            {item.label}
            {item.unavailable && <span className="visually-hidden"> (not available yet)</span>}
          </Link>
        );
      })}
    </nav>
  );
}
