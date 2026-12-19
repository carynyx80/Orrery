import { BRAND } from "@/config/brand";

/** Inline, theme-aware version of public/brand/orrery-mark.svg (concentric rings + planet). */
export function OrreryMark({ size = 28, className, title }: { size?: number; className?: string; title?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      className={className}
      role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      {title && <title>{title}</title>}
      <circle cx="32" cy="32" r="29" stroke="var(--orrery-accent)" strokeWidth="1.75" opacity="0.4" />
      <circle cx="32" cy="32" r="20" stroke="var(--orrery-accent)" strokeWidth="1.75" opacity="0.7" />
      <circle cx="32" cy="32" r="11" stroke="var(--orrery-accent)" strokeWidth="1.75" />
      <circle cx="32" cy="32" r="4" fill="var(--orrery-fg)" />
      <circle cx="46.14" cy="17.86" r="3.4" fill="var(--orrery-accent)" />
      <circle cx="11" cy="40" r="2.1" fill="var(--orrery-accent-2)" />
    </svg>
  );
}

export function Wordmark({ size = 26 }: { size?: number }) {
  return (
    <span className="inline-flex items-center gap-2.5">
      <OrreryMark size={size} />
      <span className="font-display text-[1.45rem] leading-none tracking-tight text-fg">{BRAND.name}</span>
    </span>
  );
}
