import type { Metadata } from "next";
import { Portfolio } from "@/components/portfolio/Portfolio";

export const metadata: Metadata = { title: "Portfolio" };

export default function PortfolioPage() {
  return (
    <main className="mx-auto w-full max-w-[1400px] px-4 py-8 md:px-6">
      <Portfolio />
    </main>
  );
}
