import type { Metadata } from "next";
import { CreditPage } from "@/components/credit/CreditPage";

export const metadata: Metadata = { title: "Credit" };

export default function Page() {
  return (
    <main className="mx-auto w-full max-w-[1400px] px-4 py-8 md:px-6">
      <CreditPage />
    </main>
  );
}
