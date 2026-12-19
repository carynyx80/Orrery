import type { PrismaClient } from "@prisma/client";
import type { Abi } from "viem";
import type { UsdPricer } from "../chain/pricer.js";
import type { ContractMap } from "../chain/deployments.js";
import { withRetry } from "../lib/retry.js";
import { INDEXED_CONTRACTS, INDEXED_CONTRACT_NAMES, type IndexedContractName } from "./abis.js";
import { buildPayloads, projectEvent, resetProjections, type ProjectionLogger } from "./handlers.js";
import type { BlockHeader, ChainReader, EventPayload, StoredEvent } from "./types.js";

export const CHUNK_SIZE = 2_000n;
export const REORG_ROLLBACK_BLOCKS = 12n;

export interface IndexerLogger extends ProjectionLogger {
  info(obj: object, msg: string): void;
  error(obj: object, msg: string): void;
}

export interface IndexerStatus {
  state: "starting" | "idle_no_contracts" | "running" | "error" | "stopped";
  contracts: Array<{ name: IndexedContractName; address: `0x${string}`; lastBlock: string | null }>;
  headBlock: string | null;
  /** Lowest cursor across indexed contracts (the block every contract is indexed through). */
  indexedBlock: string | null;
  lastTickAt: string | null;
  /** Start time of the most recent successful pass (every event before it is indexed). */
  lastTickStartedAt: string | null;
  lastError: string | null;
  reorgsHandled: number;
}

export interface IndexerDeps {
  db: PrismaClient;
  chain: ChainReader;
  pricer: UsdPricer;
  /** Values LP NFT collateral at its lock block (OrreryLPCredit.lpValueUsdWad). */
  lpValueUsdWad?: (tokenId: bigint, blockNumber: bigint) => Promise<bigint | null>;
  chainId: number;
  contracts: ContractMap;
  log: IndexerLogger;
  chunkSize?: bigint;
  pollIntervalMs?: number;
  /** Retry policy for RPC calls (jittered exponential backoff). */
  retry?: { retries: number; baseDelayMs: number; maxDelayMs: number };
}

class ReorgDuringFetch extends Error {}

export class Indexer {
  readonly status: IndexerStatus;
  private readonly chunkSize: bigint;
  private readonly targets: Array<{ name: IndexedContractName; address: `0x${string}`; abi: Abi }>;
  private running = false;
  private loopPromise: Promise<void> | null = null;
  private wake: (() => void) | null = null;

  constructor(private readonly deps: IndexerDeps) {
    this.chunkSize = deps.chunkSize ?? CHUNK_SIZE;
    this.targets = INDEXED_CONTRACT_NAMES.flatMap((name) => {
      const address = deps.contracts[name];
      return address ? [{ name, address: address.toLowerCase() as `0x${string}`, abi: INDEXED_CONTRACTS[name] as Abi }] : [];
    });
    this.status = {
      state: this.targets.length === 0 ? "idle_no_contracts" : "starting",
      contracts: this.targets.map((t) => ({ name: t.name, address: t.address, lastBlock: null })),
      headBlock: null,
      indexedBlock: null,
      lastTickAt: null,
      lastTickStartedAt: null,
      lastError: null,
      reorgsHandled: 0,
    };
  }

  get hasTargets(): boolean {
    return this.targets.length > 0;
  }

  private rpc<T>(fn: () => Promise<T>): Promise<T> {
    const r = this.deps.retry ?? { retries: 5, baseDelayMs: 500, maxDelayMs: 30_000 };
    return withRetry(fn, {
      ...r,
      onRetry: (err, attempt, delayMs) =>
        this.deps.log.warn({ attempt, delayMs, err: err instanceof Error ? err.message : String(err) }, "RPC call failed; backing off"),
    });
  }

  /** Runs one full pass: every contract is advanced to the current head. */
  async tick(): Promise<void> {
    if (this.targets.length === 0) {
      this.status.state = "idle_no_contracts";
      this.status.lastTickAt = new Date().toISOString();
      return;
    }
    const startedAt = new Date().toISOString();
    const head = await this.rpc(() => this.deps.chain.getHeadBlockNumber());
    this.status.headBlock = head.toString();
    for (const target of this.targets) {
      await this.syncContract(target, head);
    }
    await this.refreshStatus();
    this.status.state = "running";
    this.status.lastError = null;
    this.status.lastTickAt = new Date().toISOString();
    this.status.lastTickStartedAt = startedAt;
  }

  private async refreshStatus(): Promise<void> {
    const cursors = await this.deps.db.indexerCursor.findMany({ where: { chainId: this.deps.chainId } });
    let min: bigint | null = null;
    for (const c of this.status.contracts) {
      const cur = cursors.find((x) => x.contractAddress === c.address);
      c.lastBlock = cur ? cur.lastBlock.toString() : null;
      if (!cur) {
        min = null;
        break;
      }
      min = min === null || cur.lastBlock < min ? cur.lastBlock : min;
    }
    this.status.indexedBlock = min === null ? null : min.toString();
  }

  /** Binary-searches the first block with bytecode at `address` (the deployment block). */
  async findDeploymentBlock(address: `0x${string}`, head: bigint): Promise<bigint> {
    if (!(await this.rpc(() => this.deps.chain.hasCodeAt(address, head)))) {
      throw new Error(`No bytecode at ${address} on chain ${this.deps.chainId}; deployments file does not match chain`);
    }
    let lo = 0n;
    let hi = head;
    while (lo < hi) {
      const mid = (lo + hi) / 2n;
      if (await this.rpc(() => this.deps.chain.hasCodeAt(address, mid))) hi = mid;
      else lo = mid + 1n;
    }
    return lo;
  }

  private async getCursor(address: `0x${string}`, head: bigint) {
    const existing = await this.deps.db.indexerCursor.findUnique({
      where: { chainId_contractAddress: { chainId: this.deps.chainId, contractAddress: address } },
    });
    if (existing) return { lastBlock: existing.lastBlock, lastBlockHash: existing.lastBlockHash };
    const deployBlock = await this.findDeploymentBlock(address, head);
    const startFrom = deployBlock > 0n ? deployBlock - 1n : 0n;
    const header = await this.rpc(() => this.deps.chain.getBlockHeader(startFrom));
    await this.deps.db.indexerCursor.create({
      data: { chainId: this.deps.chainId, contractAddress: address, lastBlock: startFrom, lastBlockHash: header.hash },
    });
    this.deps.log.info({ address, deployBlock: deployBlock.toString() }, "Indexer cursor initialised at deployment block");
    return { lastBlock: startFrom, lastBlockHash: header.hash as string };
  }

  private async syncContract(target: { name: IndexedContractName; address: `0x${string}`; abi: Abi }, head: bigint): Promise<void> {
    let cursor = await this.getCursor(target.address, head);
    while (cursor.lastBlock < head) {
      const from = cursor.lastBlock + 1n;
      const to = from + this.chunkSize - 1n < head ? from + this.chunkSize - 1n : head;
      const fromHeader = await this.rpc(() => this.deps.chain.getBlockHeader(from));

      // Reorg guard (§9.1): block N+1 must build on the hash we stored for block N.
      if (fromHeader.parentHash.toLowerCase() !== cursor.lastBlockHash.toLowerCase()) {
        cursor = await this.rollback(target, cursor.lastBlock);
        continue;
      }

      try {
        await this.indexRange(target, from, to, fromHeader);
      } catch (err) {
        if (err instanceof ReorgDuringFetch) {
          this.deps.log.warn({ contract: target.name, from: from.toString(), to: to.toString() }, "Block hash changed mid-fetch; retrying range");
          continue;
        }
        throw err;
      }
      const updated = await this.deps.db.indexerCursor.findUniqueOrThrow({
        where: { chainId_contractAddress: { chainId: this.deps.chainId, contractAddress: target.address } },
      });
      cursor = { lastBlock: updated.lastBlock, lastBlockHash: updated.lastBlockHash };
    }
  }

  private async indexRange(
    target: { name: IndexedContractName; address: `0x${string}`; abi: Abi },
    from: bigint,
    to: bigint,
    fromHeader: BlockHeader,
  ): Promise<void> {
    const { chain, db, chainId } = this.deps;
    const logs = (await this.rpc(() => chain.getLogs(target.address, target.abi, from, to))).sort((a, b) =>
      a.blockNumber === b.blockNumber ? a.logIndex - b.logIndex : a.blockNumber < b.blockNumber ? -1 : 1,
    );

    const headers = new Map<bigint, BlockHeader>([[from, fromHeader]]);
    const header = async (n: bigint) => {
      let h = headers.get(n);
      if (!h) {
        h = await this.rpc(() => chain.getBlockHeader(n));
        headers.set(n, h);
      }
      return h;
    };
    for (const l of logs) {
      const h = await header(l.blockNumber);
      if (h.hash.toLowerCase() !== l.blockHash.toLowerCase()) throw new ReorgDuringFetch();
    }
    const toHeader = await header(to);

    const payloads = await buildPayloads(target.name, logs, {
      pricer: this.deps.pricer,
      findDealBuyToken: async (dealId) =>
        (await db.otcDeal.findUnique({ where: { dealId }, select: { buyToken: true } }))?.buyToken ?? null,
      ...(this.deps.lpValueUsdWad ? { lpValueUsdWad: this.deps.lpValueUsdWad } : {}),
    });

    const events: StoredEvent[] = logs.map((l, i) => ({
      chainId,
      contract: target.address,
      eventName: l.eventName,
      txHash: l.transactionHash.toLowerCase() as `0x${string}`,
      logIndex: l.logIndex,
      blockNumber: l.blockNumber,
      blockTime: new Date(Number(headers.get(l.blockNumber)!.timestamp) * 1000),
      payload: payloads[i]!,
    }));

    await db.$transaction(
      async (tx) => {
        if (events.length > 0) {
          await tx.protocolEvent.createMany({
            data: events.map((e) => ({
              chainId: e.chainId,
              txHash: e.txHash,
              logIndex: e.logIndex,
              blockNumber: e.blockNumber,
              blockTime: e.blockTime,
              contract: e.contract,
              eventName: e.eventName,
              payloadJson: e.payload as object,
            })),
            skipDuplicates: true,
          });
          for (const event of events) await projectEvent({ tx, event, log: this.deps.log });
        }
        // Cursor advances in the same transaction as the events it covers.
        await tx.indexerCursor.update({
          where: { chainId_contractAddress: { chainId, contractAddress: target.address } },
          data: { lastBlock: to, lastBlockHash: toHeader.hash },
        });
      },
      { timeout: 120_000, maxWait: 10_000 },
    );
    if (events.length > 0) {
      this.deps.log.info({ contract: target.name, from: from.toString(), to: to.toString(), events: events.length }, "Indexed range");
    }
  }

  /**
   * Rolls back the last 12 blocks of ProtocolEvent rows for a contract, rebuilds the contract's
   * domain projections by replaying the surviving events from Postgres (deterministic, no RPC),
   * and rewinds the cursor to the canonical hash of the new tip.
   */
  async rollback(
    target: { name: IndexedContractName; address: `0x${string}` },
    lastBlock: bigint,
  ): Promise<{ lastBlock: bigint; lastBlockHash: string }> {
    const { db, chainId } = this.deps;
    const rewindTo = lastBlock > REORG_ROLLBACK_BLOCKS ? lastBlock - REORG_ROLLBACK_BLOCKS : 0n;
    const header = await this.rpc(() => this.deps.chain.getBlockHeader(rewindTo));
    this.deps.log.warn(
      { contract: target.name, lastBlock: lastBlock.toString(), rewindTo: rewindTo.toString() },
      "Reorg detected (parentHash mismatch); rolling back",
    );
    await db.$transaction(
      async (tx) => {
        await tx.protocolEvent.deleteMany({ where: { chainId, contract: target.address, blockNumber: { gt: rewindTo } } });
        await resetProjections(tx, target.name);
        const surviving = await tx.protocolEvent.findMany({
          where: { chainId, contract: target.address },
          orderBy: [{ blockNumber: "asc" }, { logIndex: "asc" }],
        });
        for (const row of surviving) {
          const event: StoredEvent = {
            chainId: row.chainId,
            contract: row.contract as `0x${string}`,
            eventName: row.eventName,
            txHash: row.txHash as `0x${string}`,
            logIndex: row.logIndex,
            blockNumber: row.blockNumber,
            blockTime: row.blockTime,
            payload: row.payloadJson as unknown as EventPayload,
          };
          await projectEvent({ tx, event, log: this.deps.log });
        }
        await tx.indexerCursor.update({
          where: { chainId_contractAddress: { chainId, contractAddress: target.address } },
          data: { lastBlock: rewindTo, lastBlockHash: header.hash },
        });
      },
      { timeout: 300_000, maxWait: 10_000 },
    );
    this.status.reorgsHandled += 1;
    return { lastBlock: rewindTo, lastBlockHash: header.hash };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    if (this.targets.length === 0) {
      this.status.state = "idle_no_contracts";
      this.deps.log.info({ chainId: this.deps.chainId }, "No Orrery contracts in deployments file; indexer idle");
      return;
    }
    const interval = this.deps.pollIntervalMs ?? 4_000;
    this.loopPromise = (async () => {
      let failures = 0;
      while (this.running) {
        try {
          await this.tick();
          failures = 0;
        } catch (err) {
          failures += 1;
          this.status.state = "error";
          this.status.lastError = err instanceof Error ? err.message : String(err);
          this.deps.log.error({ err: this.status.lastError, failures }, "Indexer tick failed");
        }
        if (!this.running) break;
        const delay = failures === 0 ? interval : Math.min(60_000, interval * 2 ** Math.min(failures, 4)) * (0.5 + Math.random() / 2);
        await new Promise<void>((resolve) => {
          const t = setTimeout(resolve, delay);
          this.wake = () => {
            clearTimeout(t);
            resolve();
          };
        });
      }
    })();
  }

  async stop(): Promise<void> {
    this.running = false;
    this.wake?.();
    await this.loopPromise;
    this.status.state = "stopped";
  }
}

