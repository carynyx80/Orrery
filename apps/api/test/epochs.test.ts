import { Prisma } from "@prisma/client";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { emptyActivity, type UserActivity } from "../src/points/calculator.js";
import { recomputeReferralTiers, runEpoch } from "../src/points/engine.js";
import { epochBounds, epochIdAt } from "../src/points/epoch.js";
import { processProof, solidityLeaf, type MerkleProofRecord } from "../src/points/merkle.js";
import { HAS_DB, resetDb, testDb } from "./helpers/db.js";

const A = "0x1111111111111111111111111111111111111111";
const B = "0x2222222222222222222222222222222222222222";
const R = "0x3333333333333333333333333333333333333333";
const USD = (n: number) => BigInt(n) * 1_000_000n;

describe.skipIf(!HAS_DB)("weekly epochs, Merkle proofs and referral tiers (Postgres)", () => {
  const db = HAS_DB ? testDb() : (null as never);
  beforeEach(async () => resetDb(db));
  afterAll(async () => db?.$disconnect());

  const now = new Date("2026-12-19T10:00:00Z");
  const closed = epochIdAt(now) - 1;

  it("finalizes a closed epoch: pro-rata rewards, stored proofs verifiable like the distributor", async () => {
    await db.referralCode.create({ data: { code: "REFR", ownerAddress: R } });
    await db.referralBinding.create({ data: { userAddress: A, code: "REFR", signature: "0x00", boundAt: new Date("2026-12-01T00:00:00Z") } });
    const activity = new Map<string, UserActivity>([
      [A, { ...emptyActivity(), perpsVolE6: USD(10_000), swapVolE6: USD(2_000) }],
      [B, { ...emptyActivity(), otcVolE6: USD(1_000), creditEarnUsdSecondsE6: USD(1_000) * 86_400n * 7n }],
    ]);
    const allocation = 100_000n * 10n ** 18n;
    const res = await runEpoch({ db, gather: async () => activity, epochAllocation: async () => allocation, now: () => now }, closed, true);
    expect(res.finalized).toBe(true);
    expect(res.users).toBe(3);
    expect(res.merkleRoot).toMatch(/^0x[0-9a-f]{64}$/);

    const epoch = await db.pointsEpoch.findUniqueOrThrow({ where: { epochId: closed }, include: { entries: true } });
    expect(epoch.startTime).toEqual(epochBounds(closed).start);
    expect(epoch.publishedAt).not.toBeNull();
    expect(BigInt(epoch.totalOrryAllocated.toFixed(0))).toBeLessThanOrEqual(allocation);

    const a = epoch.entries.find((e) => e.userAddress === A)!;
    expect(a.perpsPts.toFixed(6)).toBe("1000.000000");
    expect(a.swapPts.toFixed(6)).toBe("300.000000");
    const r = epoch.entries.find((e) => e.userAddress === R)!;
    expect(r.referralPts.toFixed(6)).toBe("130.000000"); // 10% of A's 1,300 base points

    for (const e of epoch.entries) {
      const proof = e.merkleProofJson as unknown as MerkleProofRecord;
      const leaf = solidityLeaf(BigInt(closed), e.userAddress as `0x${string}`, BigInt(e.orryRewardRaw.toFixed(0)));
      expect(proof.leaf).toBe(leaf);
      expect(processProof(leaf, proof.proof)).toBe(epoch.merkleRoot);
    }

    // Published epochs are immutable.
    const again = await runEpoch({ db, gather: async () => new Map(), epochAllocation: async () => 1n, now: () => now }, closed, true);
    expect(again.skipped).toBe("already_published");
  });

  it("stores points without a root when the distributor is not deployed, and never finalizes open epochs", async () => {
    const activity = new Map([[A, { ...emptyActivity(), swapVolE6: USD(100) }]]);
    const res = await runEpoch({ db, gather: async () => activity, epochAllocation: async () => null, now: () => now }, closed, true);
    expect(res.merkleRoot).toBeNull();
    const row = await db.userEpochPoints.findFirstOrThrow({ where: { epochId: closed } });
    expect(row.orryRewardRaw.toFixed(0)).toBe("0");
    expect(row.merkleProofJson).toBeNull();

    const { end } = epochBounds(closed + 1);
    const inGrace = await runEpoch({ db, gather: async () => activity, epochAllocation: async () => 1n, now: () => new Date(end.getTime() + 60_000) }, closed + 1, true);
    expect(inGrace.skipped).toBe("not_closed");
    const lagging = await runEpoch(
      { db, gather: async () => activity, epochAllocation: async () => 1n, indexedThrough: () => false, now: () => new Date(end.getTime() + 2 * 3_600_000) },
      closed + 1,
      true,
    );
    expect(lagging.skipped).toBe("awaiting_indexer");

    const open = await runEpoch({ db, gather: async () => activity, epochAllocation: async () => 1n, now: () => now }, closed + 1, true);
    expect(open.skipped).toBe("not_closed");
    const live = await runEpoch({ db, gather: async () => activity, epochAllocation: async () => 1n, now: () => now }, closed + 1, false);
    expect(live.finalized).toBe(false);
    expect((await db.pointsEpoch.findUniqueOrThrow({ where: { epochId: closed + 1 } })).publishedAt).toBeNull();
  });

  it("upgrades referral tiers at $500k and $5M of referred volume (idempotent)", async () => {
    await db.referralCode.create({ data: { code: "TIER", ownerAddress: R } });
    await db.referralBinding.create({ data: { userAddress: A, code: "TIER", signature: "0x00", boundAt: new Date("2026-01-01T00:00:00Z") } });
    const e1 = closed - 1;
    for (const id of [e1, closed]) {
      const { start, end } = epochBounds(id);
      await db.pointsEpoch.create({ data: { epochId: id, startTime: start, endTime: end, totalOrryAllocated: new Prisma.Decimal(0), publishedAt: end } });
    }
    // $400k perps (40,000 pts) in e1 -> tier 1
    await db.userEpochPoints.create({ data: { epochId: e1, userAddress: A, perpsPts: new Prisma.Decimal("40000"), totalPts: new Prisma.Decimal("40000") } });
    expect((await recomputeReferralTiers(db))[0]).toMatchObject({ tier: 1, volumeE6: USD(400_000).toString() });

    // + $150k swap (22,500 pts) -> $550k -> tier 2
    await db.userEpochPoints.create({ data: { epochId: closed, userAddress: A, swapPts: new Prisma.Decimal("22500"), totalPts: new Prisma.Decimal("22500") } });
    expect((await recomputeReferralTiers(db))[0]).toMatchObject({ tier: 2, volumeE6: USD(550_000).toString() });
    expect((await recomputeReferralTiers(db))[0]).toMatchObject({ tier: 2, volumeE6: USD(550_000).toString() });

    // + $4.5M OTC -> $5.05M -> tier 3
    await db.userEpochPoints.update({
      where: { epochId_userAddress: { epochId: closed, userAddress: A } },
      data: { otcPts: new Prisma.Decimal("675000") },
    });
    await recomputeReferralTiers(db);
    const code = await db.referralCode.findUniqueOrThrow({ where: { code: "TIER" } });
    expect(code.tier).toBe(3);
    expect(code.totalReferredVolUsdg.toFixed(0)).toBe(USD(5_050_000).toString());
  });
});
