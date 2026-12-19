"use client";

import { AnimatePresence, motion, useReducedMotion } from "framer-motion";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { IconClose, IconMore } from "@/components/icons";
import { cx } from "@/components/ui";
import { replayIntro } from "@/components/intro/introState";
import { isActive, MOBILE_TABS, PRIMARY_NAV, SECONDARY_NAV } from "./nav";
import { TokenStatus } from "./TopTelemetryStrip";

const TABS = PRIMARY_NAV.filter((n) => MOBILE_TABS.includes(n.href));
const SHEET = [...PRIMARY_NAV.filter((n) => !MOBILE_TABS.includes(n.href)), ...SECONDARY_NAV];

export function MobileNav() {
  const pathname = usePathname() ?? "/";
  const [open, setOpen] = useState(false);
  const reduce = useReducedMotion();
  const closeRef = useRef<HTMLButtonElement>(null);
  const moreActive = SHEET.some((n) => isActive(pathname, n));

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <nav
        aria-label="Mobile"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-border bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
      >
        {TABS.map((item) => {
          const active = isActive(pathname, item);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={cx("flex min-h-[56px] flex-col items-center justify-center gap-1 text-[11px] font-medium", active ? "text-accent" : "text-muted")}
            >
              <Icon size={20} />
              {item.short ?? item.label}
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={open}
          className={cx("flex min-h-[56px] flex-col items-center justify-center gap-1 text-[11px] font-medium", moreActive ? "text-accent" : "text-muted")}
        >
          <IconMore size={20} />
          More
        </button>
      </nav>
      <AnimatePresence>
        {open && (
          <>
            <motion.div
              key="scrim"
              className="fixed inset-0 z-50 bg-black/50 lg:hidden"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setOpen(false)}
              aria-hidden
            />
            <motion.div
              key="sheet"
              role="dialog"
              aria-modal="true"
              aria-label="More navigation"
              className="fixed inset-x-0 bottom-0 z-50 rounded-t-2xl border-t border-border bg-surface px-4 pb-[calc(1.25rem+env(safe-area-inset-bottom))] pt-3 lg:hidden"
              initial={reduce ? { opacity: 0 } : { y: "100%" }}
              animate={reduce ? { opacity: 1 } : { y: 0 }}
              exit={reduce ? { opacity: 0 } : { y: "100%" }}
              transition={{ type: "tween", duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
            >
              <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border" aria-hidden />
              <div className="mb-2 flex items-center justify-between">
                <TokenStatus />
                <button
                  ref={closeRef}
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close menu"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-fg"
                >
                  <IconClose size={18} />
                </button>
              </div>
              <ul className="grid grid-cols-2 gap-2">
                {SHEET.map((item) => {
                  const Icon = item.icon;
                  const active = isActive(pathname, item);
                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        aria-current={active ? "page" : undefined}
                        className={cx(
                          "flex min-h-[52px] items-center gap-3 rounded-lg border px-3 text-sm",
                          active ? "border-accent/50 bg-surface-2 text-fg" : "border-border text-muted hover:text-fg",
                        )}
                      >
                        <Icon size={18} className={active ? "text-accent" : undefined} />
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
              <button type="button" onClick={replayIntro} className="mt-3 min-h-[44px] w-full rounded-md text-xs text-muted hover:text-fg">
                Replay intro
              </button>
            </motion.div>
          </>
        )}
      </AnimatePresence>
    </>
  );
}
