import { decodeEventLog, encodeAbiParameters, encodeEventTopics, keccak256, toHex, type Abi, type AbiEvent } from "viem";
import type { BlockHeader, ChainReader, RawDecodedLog } from "../../src/indexer/types.js";

export interface FakeLogSpec {
  eventName: string;
  args: Record<string, unknown>;
  logIndex?: number;
  txSalt?: string;
}

/**
 * Encodes a log spec with the contract's real event ABI and decodes it back, exactly as viem's
 * getLogs would: an unknown event name, a missing argument or a wrongly typed value throws.
 */
export function roundTripLog(abi: Abi, spec: Pick<FakeLogSpec, "eventName" | "args">): { eventName: string; args: Record<string, unknown> } {
  const event = abi.find((e): e is AbiEvent => e.type === "event" && e.name === spec.eventName);
  if (!event) throw new Error(`event ${spec.eventName} is not in the contract ABI`);
  for (const input of event.inputs) {
    if (!(input.name! in spec.args)) throw new Error(`${spec.eventName}: missing arg "${input.name}"`);
  }
  const indexedArgs = Object.fromEntries(event.inputs.filter((i) => i.indexed).map((i) => [i.name!, spec.args[i.name!]]));
  const dataInputs = event.inputs.filter((i) => !i.indexed);
  const topics = encodeEventTopics({ abi: [event], eventName: event.name, args: indexedArgs } as never);
  const data = encodeAbiParameters(dataInputs, dataInputs.map((i) => spec.args[i.name!]));
  const decoded = decodeEventLog({ abi, data, topics: topics as [`0x${string}`, ...`0x${string}`[]] }) as unknown as { eventName: string; args: Record<string, unknown> };
  return { eventName: decoded.eventName, args: decoded.args };
}

/**
 * In-memory chain with fork-aware block hashes. `reorgFrom(n, fork)` replaces every block >= n
 * with a new fork (new hashes) and lets the test supply different logs for the new branch.
 */
export class FakeChain implements ChainReader {
  private forkOf = new Map<bigint, string>();
  private logs = new Map<string, Map<bigint, FakeLogSpec[]>>();
  head: bigint;
  deployBlock: bigint;
  getLogsCalls: Array<{ from: bigint; to: bigint }> = [];

  constructor(head: bigint, deployBlock = 0n) {
    this.head = head;
    this.deployBlock = deployBlock;
  }

  private fork(n: bigint): string {
    let f = "main";
    for (const [start, name] of [...this.forkOf.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) if (n >= start) f = name;
    return f;
  }

  hashOf(n: bigint): `0x${string}` {
    if (n < 0n) return `0x${"0".repeat(64)}`;
    return keccak256(toHex(`${this.fork(n)}:${n}`));
  }

  setLogs(address: string, block: bigint, logs: FakeLogSpec[], fork = "main"): void {
    const key = `${fork}:${address.toLowerCase()}`;
    if (!this.logs.has(key)) this.logs.set(key, new Map());
    this.logs.get(key)!.set(block, logs);
  }

  reorgFrom(block: bigint, fork: string): void {
    this.forkOf.set(block, fork);
  }

  async getHeadBlockNumber(): Promise<bigint> {
    return this.head;
  }

  async getBlockHeader(n: bigint): Promise<BlockHeader> {
    if (n > this.head) throw new Error(`block ${n} beyond head`);
    return { number: n, hash: this.hashOf(n), parentHash: this.hashOf(n - 1n), timestamp: 1_797_000_000n + n * 2n };
  }

  async getLogs(address: `0x${string}`, abi: Abi, from: bigint, to: bigint): Promise<RawDecodedLog[]> {
    this.getLogsCalls.push({ from, to });
    const out: RawDecodedLog[] = [];
    for (let n = from; n <= to; n++) {
      const specs = this.logs.get(`${this.fork(n)}:${address.toLowerCase()}`)?.get(n) ?? [];
      specs.forEach((s, i) =>
        out.push({
          ...roundTripLog(abi, s),
          blockNumber: n,
          blockHash: this.hashOf(n),
          transactionHash: keccak256(toHex(`${this.fork(n)}:${n}:${s.txSalt ?? i}`)),
          logIndex: s.logIndex ?? i,
        }),
      );
    }
    return out;
  }

  async hasCodeAt(_address: `0x${string}`, n: bigint): Promise<boolean> {
    return n >= this.deployBlock;
  }
}
