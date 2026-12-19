"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Wordmark, OrreryMark } from "@/components/brand/OrreryMark";
import { IconChevronLeft, IconChevronRight } from "@/components/icons";
import { cx } from "@/components/ui";
import { BRAND } from "@/config/brand";
import { replayIntro } from "@/components/intro/introState";
import { isActive, PRIMARY_NAV, SECONDARY_NAV, type NavItem } from "./nav";

export const SIDEBAR_KEY = "orrery_sidebar_collapsed";

function NavLink({ item, collapsed, pathname, small }: { item: NavItem; collapsed: boolean; pathname: string; small?: boolean }) {
  const active = isActive(pathname, item);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      aria-label={collapsed ? item.label : undefined}
      className={cx(
        "group relative flex min-h-[44px] items-center gap-3 rounded-md px-3 transition",
        small ? "text-[13px]" : "text-sm font-medium",
        active ? "bg-surface-2 text-fg" : "text-muted hover:bg-surface-2/60 hover:text-fg",
        collapsed && "justify-center px-0",
      )}
    >
      {active && <span aria-hidden className="absolute inset-y-2 left-0 w-[2px] rounded-full bg-accent" />}
      <Icon size={small ? 17 : 19} className={cx("shrink-0", active && "text-accent")} />
      {!collapsed && <span className="truncate">{item.label}</span>}
      {collapsed && (
        <span
          role="tooltip"
          className="pointer-events-none absolute left-full z-50 ml-3 whitespace-nowrap rounded border border-border bg-surface px-2 py-1 text-xs text-fg opacity-0 shadow-lg transition group-hover:opacity-100 group-focus-visible:opacity-100"
        >
          {item.label}
        </span>
      )}
    </Link>
  );
}

export function Sidebar() {
  const pathname = usePathname() ?? "/";
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(SIDEBAR_KEY) === "1");
    } catch {
      /* default expanded */
    }
  }, []);

  const toggle = () => {
    setCollapsed((c) => {
      try {
        localStorage.setItem(SIDEBAR_KEY, c ? "0" : "1");
      } catch {
        /* ignore */
      }
      return !c;
    });
  };

  return (
    <aside
      className={cx(
        "sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-border bg-surface transition-[width] duration-200 lg:flex",
        collapsed ? "w-[68px]" : "w-[240px]",
      )}
      aria-label="Primary"
    >
      <div className={cx("flex h-14 items-center border-b border-border", collapsed ? "justify-center" : "px-4")}>
        <Link href="/" aria-label={`${BRAND.name} home`} className="rounded-md">
          {collapsed ? <OrreryMark size={26} /> : <Wordmark size={24} />}
        </Link>
      </div>
      <nav className="flex flex-1 flex-col gap-0.5 overflow-y-auto p-2.5" aria-label="App">
        {PRIMARY_NAV.map((item) => (
          <NavLink key={item.href} item={item} collapsed={collapsed} pathname={pathname} />
        ))}
        <div className="my-3 h-px bg-border" aria-hidden />
        {SECONDARY_NAV.map((item) => (
          <NavLink key={item.href} item={item} collapsed={collapsed} pathname={pathname} small />
        ))}
      </nav>
      <div className={cx("flex items-center border-t border-border p-2.5", collapsed ? "flex-col gap-1" : "justify-between")}>
        {!collapsed && (
          <button type="button" onClick={replayIntro} className="min-h-[44px] rounded-md px-3 text-xs text-muted hover:text-fg">
            Replay intro
          </button>
        )}
        <button
          type="button"
          onClick={toggle}
          aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!collapsed}
          className="inline-flex h-11 w-11 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"
        >
          {collapsed ? <IconChevronRight size={18} /> : <IconChevronLeft size={18} />}
        </button>
      </div>
    </aside>
  );
}
