"use client";

import "@rainbow-me/rainbowkit/styles.css";
import { RainbowKitProvider, darkTheme, lightTheme } from "@rainbow-me/rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { WagmiProvider } from "wagmi";
import { useState, type ReactNode } from "react";
import { ReferralPrompt } from "@/components/referral/ReferralPrompt";
import { wagmiConfig } from "@/config/wagmi";
import { useTheme } from "@/hooks/useTheme";

const rkDark = darkTheme({ accentColor: "#d48a47", accentColorForeground: "#090a0c", borderRadius: "small" });
const rkLight = lightTheme({ accentColor: "#b86b27", accentColorForeground: "#ffffff", borderRadius: "small" });

export function Providers({ children }: { children: ReactNode }) {
  const { theme } = useTheme();
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, retry: 2 } } }));
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider theme={theme === "light" ? rkLight : rkDark}>
          {children}
          <ReferralPrompt />
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
