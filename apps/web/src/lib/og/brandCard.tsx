import { ImageResponse } from "next/og";
import { BRAND } from "@/config/brand";

/** 1200x630 link-preview card shared by app/opengraph-image.tsx and app/twitter-image.tsx. */
export const OG_SIZE = { width: 1200, height: 630 };
export const OG_ALT = `${BRAND.name} (${BRAND.ticker}): ${BRAND.tagline}`;

// Dark-theme tokens from src/styles/theme.css. Uses next/og's bundled default font (no network fetch at build time).
const BG = "#090a0c";
const FG = "#f4f1ea";
const MUTED = "#939aa8";
const BORDER = "#242934";
const ACCENT = "#d48a47";
const ACCENT_2 = "#58b4ff";
const GRID = "#14171d";

/** Mirrors public/brand/orrery-mark.svg, inlined so rendering never reads from disk or network. */
function Mark({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
      <circle cx="32" cy="32" r="29" stroke={ACCENT} strokeWidth="1.5" opacity="0.45" />
      <circle cx="32" cy="32" r="20" stroke={ACCENT} strokeWidth="1.5" opacity="0.75" />
      <circle cx="32" cy="32" r="11" stroke={ACCENT} strokeWidth="1.5" />
      <circle cx="32" cy="32" r="4" fill={FG} />
      <circle cx="46.14" cy="17.86" r="3.2" fill={ACCENT} />
      <circle cx="11" cy="40" r="2" fill={ACCENT_2} />
      <path d="M32 1v4M32 59v4M1 32h4M59 32h4" stroke={ACCENT} strokeWidth="1.5" strokeLinecap="round" opacity="0.6" />
    </svg>
  );
}

export function brandCard(): ImageResponse {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          padding: "72px 80px",
          background: BG,
          color: FG,
          backgroundImage: `linear-gradient(to right, ${GRID} 1px, transparent 1px), linear-gradient(to bottom, ${GRID} 1px, transparent 1px)`,
          backgroundSize: "64px 64px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 28 }}>
          <Mark size={120} />
          <div style={{ display: "flex", flexDirection: "column" }}>
            <div style={{ fontSize: 88, lineHeight: 1, letterSpacing: -2, color: FG }}>{BRAND.name}</div>
            <div style={{ fontSize: 28, marginTop: 12, letterSpacing: 4, color: ACCENT }}>{BRAND.ticker}</div>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
          <div style={{ fontSize: 40, lineHeight: 1.25, color: FG, maxWidth: 1000 }}>{BRAND.tagline}</div>
          <div style={{ fontSize: 24, lineHeight: 1.45, color: MUTED, maxWidth: 1040 }}>{BRAND.description}</div>
        </div>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", borderTop: `1px solid ${BORDER}`, paddingTop: 24 }}>
          <div style={{ fontSize: 24, color: FG }}>{BRAND.domain}</div>
          <div style={{ fontSize: 22, color: MUTED, letterSpacing: 3 }}>ROBINHOOD CHAIN</div>
        </div>
      </div>
    ),
    OG_SIZE,
  );
}
