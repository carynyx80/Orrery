import { defineChain } from "viem";
import { RBH_MAINNET, RBH_TESTNET, MULTICALL3 } from "@orrery/shared";

const rpc = process.env.NEXT_PUBLIC_RBH_RPC_URL || RBH_MAINNET.rpcUrl;

export const robinhoodChain = defineChain({
  id: RBH_MAINNET.id,
  name: RBH_MAINNET.name,
  nativeCurrency: RBH_MAINNET.nativeCurrency,
  rpcUrls: { default: { http: [rpc] } },
  blockExplorers: { default: { name: "Blockscout", url: RBH_MAINNET.explorerUrl } },
  contracts: { multicall3: { address: MULTICALL3 } },
});

export const robinhoodTestnet = defineChain({
  id: RBH_TESTNET.id,
  name: RBH_TESTNET.name,
  nativeCurrency: RBH_TESTNET.nativeCurrency,
  rpcUrls: { default: { http: [RBH_TESTNET.rpcUrl] } },
  blockExplorers: { default: { name: "Blockscout", url: RBH_TESTNET.explorerUrl } },
  testnet: true,
});

export const ACTIVE_CHAIN_ID = Number(process.env.NEXT_PUBLIC_CHAIN_ID || RBH_MAINNET.id);
export const activeChain = ACTIVE_CHAIN_ID === RBH_TESTNET.id ? robinhoodTestnet : robinhoodChain;
export const explorerTx = (hash: string) => `${activeChain.blockExplorers.default.url}/tx/${hash}`;
export const explorerAddress = (addr: string) => `${activeChain.blockExplorers.default.url}/address/${addr}`;
