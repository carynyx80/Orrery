import type { Metadata } from "next";
import { DealDetail } from "@/components/otc/DealDetail";

export async function generateMetadata({ params }: { params: Promise<{ dealId: string }> }): Promise<Metadata> {
  const { dealId } = await params;
  return { title: `OTC deal #${dealId}` };
}

export default async function DealPage({ params }: { params: Promise<{ dealId: string }> }) {
  const { dealId } = await params;
  return (
    <main className="mx-auto w-full max-w-[1400px] px-4 py-8 md:px-6">
      <DealDetail dealIdParam={dealId} />
    </main>
  );
}
