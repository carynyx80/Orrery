import { getDefaultConfig } from "@rainbow-me/rainbowkit";
import { http } from "wagmi";
import { BRAND } from "./brand";
import { activeChain } from "./chains";

export const wagmiConfig = getDefaultConfig({
  appName: BRAND.name,
  // Reown/WalletConnect project id is provided by Carynyx at deploy time (V10).
  projectId: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID || "orrery-walletconnect-unset",
  chains: [activeChain],
  transports: { [activeChain.id]: http(activeChain.rpcUrls.default.http[0]) },
  ssr: true,
});
