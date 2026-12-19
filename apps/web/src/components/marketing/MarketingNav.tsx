"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { GitHubIconLink } from "@/components/brand/GitHubLink";
import { Wordmark } from "@/components/brand/OrreryMark";
import { IconArrowRight, IconClose, IconGitHub, IconMenu } from "@/components/icons";
import { ThemeToggle } from "@/components/shell/Controls";
import { cx } from "@/components/ui";
import { BRAND } from "@/config/brand";

const LINKS = [
  { href: "/how-it-works", label: "How it works" },
  { href: "/docs/trust", label: "Docs" },
  { href: "/burns", label: "Burns" },
  { href: "/markets", label: "Markets" },
];

export function MarketingNav() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 8);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  useEffect(() => setOpen(false), [pathname]);

  return (
    <header
      className={cx(
        "sticky top-0 z-40 border-b transition-colors",
        scrolled || open ? "border-border bg-bg/90 backdrop-blur supports-[backdrop-filter]:bg-bg/75" : "border-transparent bg-transparent",
      )}
    >
      <div className="mx-auto flex h-16 max-w-7xl items-center gap-6 px-5 sm:px-8">
        <Link href="/" aria-label={`${BRAND.name} home`} className="rounded-md">
          <Wordmark />
        </Link>
        <nav aria-label="Site" className="ml-6 hidden items-center gap-1 md:flex">
          {LINKS.map((l) => (
            <Link
              key={l.href}
              href={l.href}
              aria-current={pathname === l.href ? "page" : undefined}
              className={cx(
                "inline-flex min-h-[44px] items-center rounded-md px-3 text-sm transition",
                pathname === l.href ? "text-fg" : "text-muted hover:text-fg",
              )}
            >
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1.5">
          <GitHubIconLink className="hidden sm:inline-flex" />
          <ThemeToggle />
          <Link
            href="/perps"
            className="hidden min-h-[44px] items-center gap-2 rounded-full bg-accent px-5 text-sm font-semibold text-accent-fg transition hover:brightness-110 sm:inline-flex"
          >
            Launch app <IconArrowRight size={16} />
          </Link>
          <button
            type="button"
            className="inline-flex h-11 w-11 items-center justify-center rounded-md text-muted hover:bg-surface-2 hover:text-fg md:hidden"
            aria-label={open ? "Close menu" : "Open menu"}
            aria-expanded={open}
            aria-controls="marketing-menu"
            onClick={() => setOpen((o) => !o)}
          >
            {open ? <IconClose size={20} /> : <IconMenu size={20} />}
          </button>
        </div>
      </div>
      {open && (
        <nav id="marketing-menu" aria-label="Site mobile" className="border-t border-border px-5 pb-5 pt-2 md:hidden">
          <ul className="flex flex-col">
            {LINKS.map((l) => (
              <li key={l.href}>
                <Link href={l.href} className="flex min-h-[48px] items-center border-b border-border/60 text-base text-fg">
                  {l.label}
                </Link>
              </li>
            ))}
            {BRAND.socials.github && (
              <li>
                <a
                  href={BRAND.socials.github}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="flex min-h-[48px] items-center gap-2 border-b border-border/60 text-base text-fg"
                >
                  <IconGitHub size={18} /> GitHub
                </a>
              </li>
            )}
          </ul>
          <Link
            href="/perps"
            className="mt-4 flex min-h-[48px] items-center justify-center gap-2 rounded-full bg-accent text-sm font-semibold text-accent-fg"
          >
            Launch app <IconArrowRight size={16} />
          </Link>
        </nav>
      )}
    </header>
  );
}
