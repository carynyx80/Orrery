import type { Abi, PublicClient } from "viem";
import type { BlockHeader, ChainReader, RawDecodedLog } from "./types.js";

/** viem-backed ChainReader over the primary+fallback Robinhood Chain transport. */
export class ViemChainReader implements ChainReader {
  constructor(private readonly client: PublicClient) {}

  getHeadBlockNumber(): Promise<bigint> {
    return this.client.getBlockNumber({ cacheTime: 0 });
  }

  async getBlockHeader(blockNumber: bigint): Promise<BlockHeader> {
    const b = await this.client.getBlock({ blockNumber, includeTransactions: false });
    if (b.hash === null || b.number === null) throw new Error(`Block ${blockNumber} is pending`);
    return { number: b.number, hash: b.hash, parentHash: b.parentHash, timestamp: b.timestamp };
  }

  async getLogs(address: `0x${string}`, abi: Abi, fromBlock: bigint, toBlock: bigint): Promise<RawDecodedLog[]> {
    const events = abi.filter((item) => item.type === "event");
    const logs = await this.client.getLogs({ address, events, fromBlock, toBlock, strict: true });
    const out: RawDecodedLog[] = [];
    for (const l of logs) {
      const log = l as unknown as {
        eventName?: string;
        args?: Record<string, unknown>;
        blockNumber: bigint | null;
        blockHash: `0x${string}` | null;
        transactionHash: `0x${string}` | null;
        logIndex: number | null;
        removed?: boolean;
      };
      if (log.removed || !log.eventName || !log.args) continue;
      if (log.blockNumber === null || log.blockHash === null || log.transactionHash === null || log.logIndex === null) continue;
      out.push({
        eventName: log.eventName,
        args: log.args,
        blockNumber: log.blockNumber,
        blockHash: log.blockHash,
        transactionHash: log.transactionHash,
        logIndex: log.logIndex,
      });
    }
    return out;
  }

  async hasCodeAt(address: `0x${string}`, blockNumber: bigint): Promise<boolean> {
    const code = await this.client.getCode({ address, blockNumber });
    return code !== undefined && code !== "0x";
  }
}
