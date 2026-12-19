import type { ReactNode } from "react";
import { OrreryIntro } from "@/components/intro/OrreryIntro";
import { MobileNav } from "./MobileNav";
import { Sidebar } from "./Sidebar";
import { TopTelemetryStrip } from "./TopTelemetryStrip";

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh bg-bg">
      <a href="#main" className="sr-only z-[100] rounded bg-accent px-3 py-2 text-accent-fg focus:not-sr-only focus:fixed focus:left-3 focus:top-3">
        Skip to content
      </a>
      <Sidebar />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopTelemetryStrip />
        <main id="main" className="min-w-0 flex-1 pb-24 lg:pb-0">
          {children}
        </main>
      </div>
      <MobileNav />
      <OrreryIntro />
    </div>
  );
}
