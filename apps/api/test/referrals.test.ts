import type { FastifyInstance } from "fastify";
import { privateKeyToAccount } from "viem/accounts";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../src/app.js";
import { buildReferralMessage, generateReferralNonce, type ReferralAction } from "../src/auth/referralMessage.js";
import { NonceStore, verifyReferralRequest } from "../src/auth/siwe.js";
import { HAS_DB, resetDb, testDb } from "./helpers/db.js";
import { stubChain, testConfig } from "./helpers/stubs.js";

// Deterministic throwaway keys (Anvil defaults) used only inside tests.
const alice = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const bob = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const carol = privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a");

const NOW = new Date("2026-12-19T10:00:00.000Z");

async function signed(account: typeof alice, action: ReferralAction, code: string, opts: { issuedAt?: string; nonce?: string } = {}) {
  const fields = { action, code, address: account.address, nonce: opts.nonce ?? generateReferralNonce(), issuedAt: opts.issuedAt ?? NOW.toISOString() };
  const message = buildReferralMessage(fields);
  return { address: account.address, code, nonce: fields.nonce, issuedAt: fields.issuedAt, message, signature: await account.signMessage({ message }) };
}

describe("referral message signing (EIP-191)", () => {
  it("builds the documented deterministic message", () => {
    expect(
      buildReferralMessage({ action: "bind", code: "alpha1", address: "0xAbCdEf0000000000000000000000000000000001", nonce: "abcdefgh12345678", issuedAt: "2026-12-19T10:00:00.000Z" }),
    ).toBe(
      "Orrery Referral\nAction: bind\nCode: ALPHA1\nAddress: 0xabcdef0000000000000000000000000000000001\nChain ID: 4663\nNonce: abcdefgh12345678\nIssued At: 2026-12-19T10:00:00.000Z",
    );
  });

  it("accepts a fresh signature and rejects stale, future, tampered, foreign and replayed ones", async () => {
    const nonces = new NonceStore();
    const base = await signed(alice, "create", "ALPHA");
    const req = { ...base, action: "create" as const, address: base.address.toLowerCase() as `0x${string}` };
    await expect(verifyReferralRequest(req, nonces, NOW)).resolves.toBeUndefined();
    await expect(verifyReferralRequest(req, nonces, NOW)).rejects.toMatchObject({ code: "NONCE_REUSED" });

    const stale = await signed(alice, "create", "ALPHA", { issuedAt: new Date(NOW.getTime() - 6 * 60_000).toISOString() });
    await expect(verifyReferralRequest({ ...stale, action: "create", address: stale.address.toLowerCase() as `0x${string}` }, nonces, NOW)).rejects.toMatchObject({ code: "MESSAGE_EXPIRED" });

    const future = await signed(alice, "create", "ALPHA", { issuedAt: new Date(NOW.getTime() + 2 * 60_000).toISOString() });
    await expect(verifyReferralRequest({ ...future, action: "create", address: future.address.toLowerCase() as `0x${string}` }, nonces, NOW)).rejects.toMatchObject({ code: "MESSAGE_FROM_FUTURE" });

    const other = await signed(alice, "create", "ALPHA");
    await expect(verifyReferralRequest({ ...other, action: "bind", address: other.address.toLowerCase() as `0x${string}` }, nonces, NOW)).rejects.toMatchObject({ code: "MESSAGE_MISMATCH" });

    const foreign = await signed(alice, "create", "ALPHA");
    const bobAddr = bob.address.toLowerCase() as `0x${string}`;
    const forged = { ...foreign, action: "create" as const, address: bobAddr, message: buildReferralMessage({ action: "create", code: "ALPHA", address: bobAddr, nonce: foreign.nonce, issuedAt: foreign.issuedAt }) };
    await expect(verifyReferralRequest(forged, nonces, NOW)).rejects.toMatchObject({ code: "INVALID_SIGNATURE" });
  });
});

describe.skipIf(!HAS_DB)("POST /v1/referrals (Postgres)", () => {
  const db = HAS_DB ? testDb() : (null as never);
  let app: FastifyInstance;
  beforeAll(async () => {
    app = await buildApp({ db, chain: stubChain(), pricer: { usdValueE6: async () => null }, config: testConfig, runtime: { indexer: null, jobs: null }, now: () => NOW, rateLimit: false, logger: false });
  });
  beforeEach(async () => resetDb(db));
  afterAll(async () => {
    await app?.close();
    await db?.$disconnect();
  });

  const post = async (path: string, payload: object) => {
    const res = await app.inject({ method: "POST", url: `/v1/referrals/${path}`, payload });
    return { status: res.statusCode, body: res.json() as { ok: boolean; data?: Record<string, unknown>; error?: { code: string } } };
  };

  it("creates a code (normalised upper-case) and enforces uniqueness", async () => {
    const r = await post("create", await signed(alice, "create", "alpha"));
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ code: "ALPHA", ownerAddress: alice.address.toLowerCase(), tier: 1, rebateBps: 1000 });
    expect((await post("create", await signed(alice, "create", "BETA"))).body.error?.code).toBe("ALREADY_HAS_CODE");
    expect((await post("create", await signed(bob, "create", "ALPHA"))).body.error?.code).toBe("CODE_TAKEN");
  });

  it("binds immutably, forbids self-referral, loops and unknown codes", async () => {
    await post("create", await signed(alice, "create", "ALPHA"));
    await post("create", await signed(bob, "create", "BOBBY"));
    expect((await post("bind", await signed(alice, "bind", "ALPHA"))).body.error?.code).toBe("SELF_REFERRAL");
    expect((await post("bind", await signed(carol, "bind", "NOPE1"))).status).toBe(404);

    const ok = await post("bind", await signed(bob, "bind", "ALPHA"));
    expect(ok.status).toBe(201);
    expect(ok.body.data).toMatchObject({ code: "ALPHA", referrer: alice.address.toLowerCase() });
    expect((await post("bind", await signed(bob, "bind", "ALPHA"))).body.error?.code).toBe("ALREADY_BOUND");
    expect((await post("bind", await signed(alice, "bind", "BOBBY"))).body.error?.code).toBe("CIRCULAR_REFERRAL");

    const binding = await db.referralBinding.findUniqueOrThrow({ where: { userAddress: bob.address.toLowerCase() } });
    expect(binding.signature).toMatch(/^0x[0-9a-f]{130}$/);
  });

  it("rejects requests whose signature does not match the address", async () => {
    const body = await signed(alice, "create", "ALPHA");
    const r = await post("create", { ...body, signature: (await signed(bob, "create", "ALPHA")).signature });
    expect(r.status).toBe(401);
    expect(r.body.error?.code).toBe("INVALID_SIGNATURE");
    const sameMsg = { ...body, signature: await bob.signMessage({ message: body.message }) };
    expect((await post("create", sameMsg)).body.error?.code).toBe("INVALID_SIGNATURE");
  });
});
