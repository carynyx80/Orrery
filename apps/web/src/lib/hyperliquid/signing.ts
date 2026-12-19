/**
 * Hyperliquid signing per the official docs / Python SDK:
 *  - L1 actions (orders, cancels, updateLeverage): keccak256(msgpack(action) || nonce(u64 BE) || vaultFlag[+vault] || [0x00 || expiresAfter(u64 BE)])
 *    signed as the EIP-712 "phantom agent" { source: "a" | "b", connectionId } on domain Exchange/1/1337/0x0.
 *  - User-signed actions (approveAgent, approveBuilderFee): EIP-712 on domain HyperliquidSignTransaction/1/signatureChainId/0x0
 *    with primaryType "HyperliquidTransaction:<Action>".
 */
import { encode } from "@msgpack/msgpack";
import { concat, hexToBytes, keccak256, parseSignature, toHex, type Hex, type LocalAccount } from "viem";
import { HL_IS_TESTNET, hlPost } from "./info";

export interface HlSignature {
  r: Hex;
  s: Hex;
  v: number;
}

const ZERO = "0x0000000000000000000000000000000000000000" as const;

function u64(n: number | bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, BigInt(n));
  return b;
}

export function actionHash(action: Record<string, unknown>, nonce: number, vaultAddress: Hex | null, expiresAfter?: number): Hex {
  const parts: Uint8Array[] = [encode(action, { ignoreUndefined: true }), u64(nonce)];
  if (vaultAddress) parts.push(Uint8Array.of(1), hexToBytes(vaultAddress));
  else parts.push(Uint8Array.of(0));
  if (expiresAfter !== undefined) parts.push(Uint8Array.of(0), u64(expiresAfter));
  return keccak256(concat(parts.map((p) => toHex(p))));
}

export function toHlSignature(sig: Hex): HlSignature {
  const p = parseSignature(sig);
  const v = p.v !== undefined ? Number(p.v) : 27 + (p.yParity ?? 0);
  return { r: p.r, s: p.s, v };
}

export async function signL1Action(agent: LocalAccount, action: Record<string, unknown>, nonce: number, vaultAddress: Hex | null = null): Promise<HlSignature> {
  const connectionId = actionHash(action, nonce, vaultAddress);
  const sig = await agent.signTypedData({
    domain: { name: "Exchange", version: "1", chainId: 1337, verifyingContract: ZERO },
    types: { Agent: [{ name: "source", type: "string" }, { name: "connectionId", type: "bytes32" }] },
    primaryType: "Agent",
    message: { source: HL_IS_TESTNET ? "b" : "a", connectionId },
  });
  return toHlSignature(sig);
}

export const USER_SIGNED_TYPES = {
  "HyperliquidTransaction:ApproveAgent": [
    { name: "hyperliquidChain", type: "string" },
    { name: "agentAddress", type: "address" },
    { name: "agentName", type: "string" },
    { name: "nonce", type: "uint64" },
  ],
  "HyperliquidTransaction:ApproveBuilderFee": [
    { name: "hyperliquidChain", type: "string" },
    { name: "maxFeeRate", type: "string" },
    { name: "builder", type: "address" },
    { name: "nonce", type: "uint64" },
  ],
} as const;

export type UserSignedPrimaryType = keyof typeof USER_SIGNED_TYPES;

/** Typed-data payload for the user's wallet (wagmi signTypedData). */
export function userSignedTypedData(primaryType: UserSignedPrimaryType, message: Record<string, unknown>, signatureChainId: number) {
  return {
    domain: { name: "HyperliquidSignTransaction", version: "1", chainId: signatureChainId, verifyingContract: ZERO },
    types: { [primaryType]: USER_SIGNED_TYPES[primaryType] } as Record<string, ReadonlyArray<{ name: string; type: string }>>,
    primaryType,
    message,
  };
}

export const hyperliquidChain = () => (HL_IS_TESTNET ? "Testnet" : "Mainnet");

export interface ExchangeOk<T = unknown> {
  status: "ok";
  response: { type: string; data?: T };
}
export interface ExchangeErr {
  status: "err";
  response: string;
}
export type ExchangeResponse<T = unknown> = ExchangeOk<T> | ExchangeErr;

export class HlExchangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HlExchangeError";
  }
}

export async function postExchange<T = unknown>(body: { action: Record<string, unknown>; nonce: number; signature: HlSignature; vaultAddress?: Hex | null }): Promise<ExchangeOk<T>> {
  const res = await hlPost<ExchangeResponse<T>>("/exchange", { ...body, vaultAddress: body.vaultAddress ?? null }, 15_000);
  if (res.status !== "ok") throw new HlExchangeError(typeof res.response === "string" ? res.response : "Hyperliquid rejected the request");
  return res;
}

/** Monotonic millisecond nonces (Hyperliquid requires unique, recent nonces per signer). */
let lastNonce = 0;
export function nextNonce(): number {
  const n = Math.max(Date.now(), lastNonce + 1);
  lastNonce = n;
  return n;
}
