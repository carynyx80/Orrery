import type { Metadata } from "next";
import { OtcDesk } from "@/components/otc/OtcDesk";

export const metadata: Metadata = { title: "OTC Desk" };

export default function OtcPage() {
  return (
    <main className="mx-auto w-full max-w-[1400px] px-4 py-8 md:px-6">
      <OtcDesk />
    </main>
  );
}
