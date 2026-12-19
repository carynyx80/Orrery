"use client";

import { useCallback, useState } from "react";
import { useAccount, usePublicClient, useWriteContract } from "wagmi";
import { BaseError, ContractFunctionRevertedError, maxUint256, type Abi, type ContractFunctionArgs, type ContractFunctionName } from "viem";
import { erc20Abi, positionManagerAbi } from "@/lib/abis";
import { activeChain } from "@/config/chains";
import { playConfirmationChime, playMechanicalTick } from "@/lib/audio/orreryAudio";
import type { Addr } from "@/lib/rbh/tokens";

export type TxPhase = "idle" | "approving" | "signing" | "confirming" | "success" | "error";

export interface TxState {
  phase: TxPhase;
  hash?: `0x${string}`;
  error?: string;
  label?: string;
}

export interface ApprovalNeed {
  token: Addr;
  spender: Addr;
  amount: bigint;
  /** Approve exactly `amount` (default) or unlimited. */
  unlimited?: boolean;
}

type Mutability = "nonpayable" | "payable";

/**
 * A contract write, type-checked against the ABI: `functionName` must be a state-changing function of
 * `abi` and `args` must match its exact input tuple (viem strict ABI typing).
 */
export interface WriteCall<TAbi extends Abi = Abi, TFn extends ContractFunctionName<TAbi, Mutability> = ContractFunctionName<TAbi, Mutability>> {
  address: Addr;
  abi: TAbi;
  functionName: TFn;
  args: ContractFunctionArgs<TAbi, Mutability, TFn>;
  label: string;
}

/** Loosely-typed view used internally once a call has been checked at its construction site. */
interface UntypedWriteCall {
  address: Addr;
  abi: Abi;
  functionName: string;
  args: readonly unknown[];
  label: string;
}

export function describeError(e: unknown): string {
  if (e instanceof BaseError) {
    const revert = e.walk((err) => err instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      const name = revert.data?.errorName;
      if (name) return `Reverted: ${name}${revert.data?.args?.length ? `(${revert.data.args.map(String).join(", ")})` : ""}`;
      if (revert.reason) return `Reverted: ${revert.reason}`;
    }
    if (/User rejected|User denied/i.test(e.message)) return "Request rejected in wallet.";
    return e.shortMessage || e.message;
  }
  if (e instanceof Error) return e.message;
  return String(e);
}

/**
 * Executes ERC20 approvals (only when allowance is insufficient), then the contract write,
 * waiting for each receipt on Robinhood Chain.
 */
export function useTxFlow() {
  const { address } = useAccount();
  const client = usePublicClient({ chainId: activeChain.id });
  const { writeContractAsync } = useWriteContract();
  const [state, setState] = useState<TxState>({ phase: "idle" });

  const run = useCallback(
    async <const TAbi extends Abi, TFn extends ContractFunctionName<TAbi, Mutability>>(
      typedCall: WriteCall<TAbi, TFn>,
      approvals: ApprovalNeed[] = [], nftApproval?: { nft: Addr; spender: Addr; tokenId: bigint }): Promise<false | { hash: `0x${string}`; result: unknown }> => {
      const call = typedCall as unknown as UntypedWriteCall;
      if (!address || !client) {
        setState({ phase: "error", error: "Connect a wallet first." });
        return false;
      }
      try {
        for (const a of approvals) {
          if (a.amount === 0n) continue;
          const allowance = await client.readContract({ address: a.token, abi: erc20Abi, functionName: "allowance", args: [address, a.spender] });
          if (allowance >= a.amount) continue;
          setState({ phase: "approving", label: "Approve token" });
          const h = await writeContractAsync({
            address: a.token,
            abi: erc20Abi,
            functionName: "approve",
            args: [a.spender, a.unlimited ? maxUint256 : a.amount],
            chainId: activeChain.id,
          });
          setState({ phase: "approving", hash: h, label: "Waiting for approval" });
          const r = await client.waitForTransactionReceipt({ hash: h });
          if (r.status !== "success") throw new Error("Approval transaction reverted.");
        }
        if (nftApproval) {
          const approved = await client.readContract({ address: nftApproval.nft, abi: positionManagerAbi, functionName: "getApproved", args: [nftApproval.tokenId] });
          if (approved.toLowerCase() !== nftApproval.spender.toLowerCase()) {
            setState({ phase: "approving", label: "Approve LP NFT" });
            const h = await writeContractAsync({
              address: nftApproval.nft,
              abi: positionManagerAbi,
              functionName: "approve",
              args: [nftApproval.spender, nftApproval.tokenId],
              chainId: activeChain.id,
            });
            await client.waitForTransactionReceipt({ hash: h });
          }
        }
        setState({ phase: "signing", label: call.label });
        // Surface reverts before the wallet prompt; keep the simulated return value (e.g. a new deal id).
        const sim = await client.simulateContract({ address: call.address, abi: call.abi, functionName: call.functionName, args: call.args, account: address });
        playMechanicalTick();
        const hash = await writeContractAsync({
          address: call.address,
          abi: call.abi,
          functionName: call.functionName,
          args: call.args,
          chainId: activeChain.id,
        } as Parameters<typeof writeContractAsync>[0]);
        setState({ phase: "confirming", hash, label: call.label });
        const receipt = await client.waitForTransactionReceipt({ hash });
        if (receipt.status !== "success") throw new Error("Transaction reverted on-chain.");
        setState({ phase: "success", hash, label: call.label });
        playConfirmationChime();
        return { hash, result: sim.result as unknown };
      } catch (e) {
        setState((s) => ({ phase: "error", hash: s.hash, error: describeError(e), label: call.label }));
        return false;
      }
    },
    [address, client, writeContractAsync],
  );

  const reset = useCallback(() => setState({ phase: "idle" }), []);
  const busy = state.phase === "approving" || state.phase === "signing" || state.phase === "confirming";
  return { state, run, reset, busy };
}
