import type { Abi } from "viem";
import type { IndexedContractName } from "./abis.js";

export interface BlockHeader {
  number: bigint;
  hash: `0x${string}`;
  parentHash: `0x${string}`;
  timestamp: bigint;
}

export interface RawDecodedLog {
  eventName: string;
  args: Record<string, unknown>;
  blockNumber: bigint;
  blockHash: `0x${string}`;
  transactionHash: `0x${string}`;
  logIndex: number;
}

/** Minimal chain surface the indexer needs; implemented with viem and by an in-memory fake in tests. */
export interface ChainReader {
  getHeadBlockNumber(): Promise<bigint>;
  getBlockHeader(blockNumber: bigint): Promise<BlockHeader>;
  getLogs(address: `0x${string}`, abi: Abi, fromBlock: bigint, toBlock: bigint): Promise<RawDecodedLog[]>;
  hasCodeAt(address: `0x${string}`, blockNumber: bigint): Promise<boolean>;
}

/** JSON-safe event payload persisted in ProtocolEvent.payloadJson and replayed by projections. */
export interface EventPayload {
  contractName: IndexedContractName;
  args: Record<string, string | number | boolean>;
  /** USD value (6 decimals) computed at the event block where meaningful; null when unpriced. */
  usdValueE6?: string | null;
  /** Hard-denied token addresses referenced by the event; such events are never projected. */
  hardDenied?: string[];
}

export interface StoredEvent {
  chainId: number;
  contract: `0x${string}`;
  eventName: string;
  txHash: `0x${string}`;
  logIndex: number;
  blockNumber: bigint;
  blockTime: Date;
  payload: EventPayload;
}
