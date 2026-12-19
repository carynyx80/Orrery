import type { ReactNode } from "react";
import { cx } from "@/lib/cx";

export function Section({ id, eyebrow, title, intro, children, className }: { id?: string; eyebrow?: string; title: ReactNode; intro?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section id={id} className={cx("mx-auto max-w-7xl scroll-mt-20 px-5 py-20 sm:px-8 lg:py-28", className)} aria-labelledby={id ? `${id}-title` : undefined}>
      <div className="max-w-3xl">
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h2 id={id ? `${id}-title` : undefined} className="mt-3 font-display text-4xl leading-[1.05] tracking-tight text-fg sm:text-5xl">
          {title}
        </h2>
        {intro && <div className="mt-5 text-base leading-relaxed text-muted sm:text-lg">{intro}</div>}
      </div>
      <div className="mt-12">{children}</div>
    </section>
  );
}

export function MarketingFrame({ children }: { children: ReactNode }) {
  return <div className="min-h-dvh bg-bg">{children}</div>;
}
