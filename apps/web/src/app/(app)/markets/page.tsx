import type { Metadata } from "next";
import { MarketsView } from "@/components/info/MarketsView";

export const metadata: Metadata = { title: "Markets", description: "Live Chainlink oracle monitor, collateral caps and protocol analytics on Robinhood Chain." };

export default function MarketsPage() {
  return <MarketsView />;
}
