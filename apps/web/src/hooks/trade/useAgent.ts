"use client";

import { useCallback, useEffect, useState } from "react";
import { useAccount, useSignTypedData } from "wagmi";
import { activeChain } from "@/config/chains";
import type { PrivateKeyAccount } from "viem/accounts";
import { createAgent, forgetAgent, loadAgent, saveAgent, unlockAgent, type StoredAgent } from "@/lib/hyperliquid/agentKey";
import { fetchExtraAgents, fetchMaxBuilderFee } from "@/lib/hyperliquid/info";
import { hyperliquidChain, nextNonce, postExchange, toHlSignature, userSignedTypedData } from "@/lib/hyperliquid/signing";
import { BUILDER_MAX_FEE_RATE, ORRERY_BUILDER } from "@/lib/hyperliquid/exchange";
import { HL_BUILDER_ADDRESS } from "@/config/env";

const AGENT_NAME = "Orrery";
/** In-memory unlocked agent accounts, keyed by user address (cleared on reload). */
const unlocked = new Map<string, PrivateKeyAccount>();

export type AgentStatus = "disconnected" | "loading" | "none" | "locked" | "ready" | "error";

export function useAgent() {
  const { address, chainId: walletChainId } = useAccount();
  // EIP-712 domain chainId must match the wallet's active chain; Hyperliquid accepts any signatureChainId.
  const chainId = walletChainId ?? activeChain.id;
  const { signTypedDataAsync } = useSignTypedData();
  const [record, setRecord] = useState<StoredAgent | undefined>();
  const [account, setAccount] = useState<PrivateKeyAccount | undefined>();
  const [status, setStatus] = useState<AgentStatus>("disconnected");
  const [error, setError] = useState<string | null>(null);
  const [builderOk, setBuilderOk] = useState<boolean | null>(null);

  const refresh = useCallback(async () => {
    if (!address) {
      setStatus("disconnected");
      setRecord(undefined);
      setAccount(undefined);
      return;
    }
    setStatus("loading");
    try {
      const rec = await loadAgent(address);
      setRecord(rec);
      const mem = unlocked.get(address.toLowerCase());
      if (!rec) {
        setStatus("none");
      } else if (mem && mem.address.toLowerCase() === rec.agentAddress.toLowerCase()) {
        setAccount(mem);
        setStatus("ready");
      } else if (!rec.passphrase) {
        const acc = await unlockAgent(rec);
        unlocked.set(address.toLowerCase(), acc);
        setAccount(acc);
        setStatus("ready");
      } else {
        setStatus("locked");
      }
      // Verify approvals against Hyperliquid itself (source of truth), best-effort.
      fetchMaxBuilderFee(address, HL_BUILDER_ADDRESS)
        .then((fee) => setBuilderOk(fee >= ORRERY_BUILDER.f))
        .catch(() => setBuilderOk(null));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus("error");
    }
  }, [address]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const unlock = useCallback(
    async (passphrase: string) => {
      if (!record || !address) return;
      const acc = await unlockAgent(record, passphrase);
      unlocked.set(address.toLowerCase(), acc);
      setAccount(acc);
      setStatus("ready");
    },
    [record, address],
  );

  /** Step A: generate + encrypt the key, then the user's wallet signs ApproveAgent. */
  const setupAgent = useCallback(
    async (passphrase?: string) => {
      if (!address) throw new Error("Connect a wallet first.");
      const { record: rec, account: acc } = await createAgent(address, passphrase || undefined);
      const nonce = nextNonce();
      const signatureChainId = `0x${chainId.toString(16)}`;
      const message = { hyperliquidChain: hyperliquidChain(), agentAddress: acc.address, agentName: AGENT_NAME, nonce };
      const td = userSignedTypedData("HyperliquidTransaction:ApproveAgent", message, chainId);
      const sig = await signTypedDataAsync(td as Parameters<typeof signTypedDataAsync>[0]);
      await postExchange({
        action: { type: "approveAgent", hyperliquidChain: message.hyperliquidChain, signatureChainId, agentAddress: acc.address, agentName: AGENT_NAME, nonce },
        nonce,
        signature: toHlSignature(sig),
      });
      const updated = { ...rec, agentApproved: true };
      await saveAgent(updated);
      unlocked.set(address.toLowerCase(), acc);
      setRecord(updated);
      setAccount(acc);
      setStatus("ready");
    },
    [address, chainId, signTypedDataAsync],
  );

  /** Step B: the user's wallet signs ApproveBuilderFee for the Orrery builder up to 0.015%. */
  const approveBuilder = useCallback(async () => {
    if (!address) throw new Error("Connect a wallet first.");
    const nonce = nextNonce();
    const signatureChainId = `0x${chainId.toString(16)}`;
    const message = { hyperliquidChain: hyperliquidChain(), maxFeeRate: BUILDER_MAX_FEE_RATE, builder: HL_BUILDER_ADDRESS, nonce };
    const td = userSignedTypedData("HyperliquidTransaction:ApproveBuilderFee", message, chainId);
    const sig = await signTypedDataAsync(td as Parameters<typeof signTypedDataAsync>[0]);
    await postExchange({
      action: { type: "approveBuilderFee", hyperliquidChain: message.hyperliquidChain, signatureChainId, maxFeeRate: BUILDER_MAX_FEE_RATE, builder: HL_BUILDER_ADDRESS, nonce },
      nonce,
      signature: toHlSignature(sig),
    });
    setBuilderOk(true);
    const rec = await loadAgent(address);
    if (rec) {
      const updated = { ...rec, builderApproved: true };
      await saveAgent(updated);
      setRecord(updated);
    }
  }, [address, chainId, signTypedDataAsync]);

  const forget = useCallback(async () => {
    if (!address) return;
    await forgetAgent(address);
    unlocked.delete(address.toLowerCase());
    setRecord(undefined);
    setAccount(undefined);
    setStatus("none");
  }, [address]);

  const verifyAgentOnChain = useCallback(async () => {
    if (!address || !record) return null;
    const agents = await fetchExtraAgents(address);
    return agents.some((a) => a.address.toLowerCase() === record.agentAddress.toLowerCase());
  }, [address, record]);

  const builderApproved = builderOk ?? record?.builderApproved ?? false;
  const needsSetup = status === "none" || (record !== undefined && (!record.agentApproved || !builderApproved));
  return { address, status, record, account, error, builderApproved, needsSetup, unlock, setupAgent, approveBuilder, forget, refresh, verifyAgentOnChain };
}
