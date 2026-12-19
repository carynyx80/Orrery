import type { Metadata, Viewport } from "next";
import { Instrument_Serif, Plus_Jakarta_Sans, JetBrains_Mono } from "next/font/google";
import type { ReactNode } from "react";
import { BRAND } from "@/config/brand";
import { Providers } from "./providers";
import "./globals.css";

const display = Instrument_Serif({ subsets: ["latin"], weight: "400", style: ["normal", "italic"], variable: "--font-instrument-serif" });
const sans = Plus_Jakarta_Sans({ subsets: ["latin"], weight: ["400", "500", "600", "700"], variable: "--font-jakarta" });
const mono = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-jetbrains" });

export const metadata: Metadata = {
  title: { default: `${BRAND.name} — ${BRAND.tagline}`, template: `%s · ${BRAND.name}` },
  description: BRAND.description,
  metadataBase: new URL(BRAND.url),
  applicationName: BRAND.name,
  openGraph: { title: BRAND.name, description: BRAND.description, siteName: BRAND.name, type: "website" },
  twitter: { card: "summary_large_image", title: BRAND.name, description: BRAND.description },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: dark)", color: "#090a0c" },
    { media: "(prefers-color-scheme: light)", color: "#f6f4ef" },
  ],
};

// Zero-flash theme + intro cover: runs before first paint. The intro cover auto-fades via CSS as a safety net.
const themeScript = `(function(){var d=document.documentElement;try{var t=localStorage.getItem("orrery_theme");d.dataset.theme=t==="light"?"light":"dark";if(localStorage.getItem("orrery_intro_seen")!=="1")d.dataset.intro="pending"}catch(e){d.dataset.theme="dark"}})()`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning className={`${display.variable} ${sans.variable} ${mono.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
