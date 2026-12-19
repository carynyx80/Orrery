import type { Metadata } from "next";
import { RewardsView } from "@/components/info/RewardsView";

export const metadata: Metadata = { title: "Rewards", description: "Open-access referrals, weekly points epochs and the transparent points formula." };

export default function RewardsPage() {
  return <RewardsView />;
}
