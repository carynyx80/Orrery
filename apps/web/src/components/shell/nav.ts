import type { ComponentType, SVGProps } from "react";
import {
  IconBurns,
  IconCredit,
  IconDocs,
  IconEarn,
  IconHow,
  IconLeaderboard,
  IconMarkets,
  IconOtc,
  IconPerps,
  IconPortfolio,
  IconRewards,
  IconSwap,
} from "@/components/icons";

export type NavItem = { href: string; label: string; short?: string; icon: ComponentType<SVGProps<SVGSVGElement> & { size?: number }>; match?: string };

/** Primary navigation, exact order per spec §11.4. */
export const PRIMARY_NAV: NavItem[] = [
  { href: "/perps", label: "Perps", icon: IconPerps },
  { href: "/swap", label: "Swap", icon: IconSwap },
  { href: "/credit", label: "Credit", icon: IconCredit },
  { href: "/earn", label: "Earn", icon: IconEarn },
  { href: "/otc", label: "OTC Desk", short: "OTC", icon: IconOtc },
  { href: "/burns", label: "Burns", icon: IconBurns },
  { href: "/rewards", label: "Rewards", icon: IconRewards },
  { href: "/portfolio", label: "Portfolio", icon: IconPortfolio },
];

export const SECONDARY_NAV: NavItem[] = [
  { href: "/markets", label: "Markets", icon: IconMarkets },
  { href: "/leaderboard", label: "Leaderboard", icon: IconLeaderboard },
  { href: "/how-it-works", label: "How it works", icon: IconHow },
  { href: "/docs/trust", label: "Docs", icon: IconDocs, match: "/docs" },
];

export const MOBILE_TABS = ["/perps", "/swap", "/credit", "/otc"];

export function isActive(pathname: string, item: NavItem): boolean {
  const base = item.match ?? item.href;
  return pathname === base || pathname.startsWith(`${base}/`);
}
