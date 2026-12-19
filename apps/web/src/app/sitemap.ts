import type { MetadataRoute } from "next";
import { DOCS } from "@/components/info/docsContent";
import { BRAND } from "@/config/brand";

/** Public, indexable routes. Dynamic OTC deal pages (/otc/[dealId]) are on-chain state and are not listed. */
const ROUTES: Array<{ path: string; priority: number; changeFrequency: MetadataRoute.Sitemap[number]["changeFrequency"] }> = [
  { path: "/", priority: 1, changeFrequency: "weekly" },
  { path: "/how-it-works", priority: 0.8, changeFrequency: "monthly" },
  { path: "/perps", priority: 0.9, changeFrequency: "daily" },
  { path: "/swap", priority: 0.9, changeFrequency: "daily" },
  { path: "/credit", priority: 0.9, changeFrequency: "daily" },
  { path: "/earn", priority: 0.8, changeFrequency: "daily" },
  { path: "/otc", priority: 0.8, changeFrequency: "daily" },
  { path: "/markets", priority: 0.7, changeFrequency: "daily" },
  { path: "/burns", priority: 0.7, changeFrequency: "daily" },
  { path: "/leaderboard", priority: 0.6, changeFrequency: "daily" },
  { path: "/rewards", priority: 0.6, changeFrequency: "weekly" },
  { path: "/portfolio", priority: 0.5, changeFrequency: "weekly" },
];

export default function sitemap(): MetadataRoute.Sitemap {
  const base = BRAND.url.replace(/\/$/, "");
  const lastModified = new Date();
  return [
    ...ROUTES.map((r) => ({ url: `${base}${r.path === "/" ? "" : r.path}`, lastModified, changeFrequency: r.changeFrequency, priority: r.priority })),
    ...DOCS.map((d) => ({ url: `${base}/docs/${d.slug}`, lastModified, changeFrequency: "monthly" as const, priority: 0.6 })),
  ];
}
