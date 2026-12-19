import type { Metadata } from "next";
import { PerpsTerminal } from "@/components/perps/PerpsTerminal";

export const metadata: Metadata = { title: "Perps" };

export default function PerpsPage() {
  return (
    <main className="mx-auto w-full max-w-[1600px] px-4 py-6 md:px-6">
      <h1 className="sr-only">Hyperliquid perps terminal</h1>
      <PerpsTerminal />
    </main>
  );
}
