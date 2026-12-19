import type { Metadata } from "next";
import { BurnsView } from "@/components/info/BurnsView";

export const metadata: Metadata = { title: "Burns", description: "Permissionless buyback-and-burn and live transparency ledger." };

export default function BurnsPage() {
  return <BurnsView />;
}
