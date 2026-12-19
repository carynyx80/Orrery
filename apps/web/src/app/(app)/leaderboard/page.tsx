import type { Metadata } from "next";
import { LeaderboardView } from "@/components/info/LeaderboardView";

export const metadata: Metadata = { title: "Leaderboard", description: "Verifiable PnL, volume and points leaderboard." };

export default function LeaderboardPage() {
  return <LeaderboardView />;
}
