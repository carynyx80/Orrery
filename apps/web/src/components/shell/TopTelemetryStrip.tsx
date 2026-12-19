"use client";

import { ConnectButton } from "@rainbow-me/rainbowkit";
import Link from "next/link";
import { GitHubIconLink } from "@/components/brand/GitHubLink";
import { OrreryMark } from "@/components/brand/OrreryMark";
import { Badge } from "@/components/ui";
import { BRAND } from "@/config/brand";
import { orryTokenAddress } from "@/lib/contracts";
import { AudioToggle, BlockHeartbeat, ThemeToggle } from "./Controls";

export function TokenStatus() {
  const token = orryTokenAddress();
  if (!token) {
    return (
      <Link href="/burns" className="rounded" title={`${BRAND.ticker} is launching on Pons, the Robinhood Chain token launchpad; burns activate after launch`}>
        <Badge tone="accent">
          {BRAND.ticker} · launching on Pons
        </Badge>
      </Link>
    );
  }
  return (
    <Link href="/burns" className="rounded">
      <Badge tone="positive">{BRAND.ticker} live</Badge>
    </Link>
  );
}

export function TopTelemetryStrip() {
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-border bg-bg/85 px-3 backdrop-blur supports-[backdrop-filter]:bg-bg/70 sm:px-5">
      <Link href="/" aria-label={`${BRAND.name} home`} className="rounded-md lg:hidden">
        <OrreryMark size={26} />
      </Link>
      <BlockHeartbeat />
      <div className="hidden sm:block">
        <TokenStatus />
      </div>
      <div className="ml-auto flex items-center gap-1">
        <GitHubIconLink className="hidden md:inline-flex" />
        <ThemeToggle />
        <AudioToggle />
        <div className="ml-1 hidden sm:block">
          <ConnectButton chainStatus="icon" accountStatus={{ smallScreen: "avatar", largeScreen: "full" }} showBalance={false} />
        </div>
        <div className="ml-1 sm:hidden">
          <ConnectButton label="Connect" chainStatus="none" accountStatus="avatar" showBalance={false} />
        </div>
      </div>
    </header>
  );
}
