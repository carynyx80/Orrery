import { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  REFERRAL_CODE_RE,
  REFERRAL_NONCE_RE,

  normalizeReferralCode,
} from "../auth/referralMessage.js";
import { verifyReferralRequest } from "../auth/siwe.js";
import { ok } from "../lib/envelope.js";
import { badRequest, conflict, notFound } from "../lib/errors.js";
import { zAddress } from "../lib/validation.js";
import { rebateBpsForTier } from "../points/referralTiers.js";
import type { ZApp } from "./types.js";

const SignedBody = z.object({
  address: zAddress,
  code: z
    .string()
    .trim()
    .transform(normalizeReferralCode)
    .pipe(z.string().regex(REFERRAL_CODE_RE, "code must be 3-16 alphanumeric characters")),
  nonce: z.string().regex(REFERRAL_NONCE_RE, "nonce must be 8-64 alphanumeric characters"),
  issuedAt: z.string().min(20).max(30),
  message: z.string().min(1).max(1024),
  signature: z
    .string()
    .regex(/^0x[0-9a-fA-F]+$/, "signature must be 0x-hex")
    .transform((s) => s as `0x${string}`),
});

const isUniqueViolation = (e: unknown) => e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002";

export async function referralRoutes(app: ZApp): Promise<void> {
  app.post(
    "/referrals/create",
    {
      schema: {
        tags: ["referrals"],
        summary: "Create a referral code (EIP-191 signed). Sign buildReferralMessage({ action: 'create', ... }).",
        description:
          "Message format (\\n-joined): 'Orrery Referral' / 'Action: create' / 'Code: <CODE>' / 'Address: <lowercase address>' / 'Chain ID: 4663' / 'Nonce: <nonce>' / 'Issued At: <ISO-8601>'. Valid for 5 minutes; nonce single-use.",
        body: SignedBody,
      },
    },
    async (req, reply) => {
      const { db, nonces, now } = app.ctx;
      const b = req.body;
      await verifyReferralRequest({ action: "create", ...b }, nonces, now());

      const existingOwner = await db.referralCode.findUnique({ where: { ownerAddress: b.address } });
      if (existingOwner) throw conflict("ALREADY_HAS_CODE", `Address already owns referral code ${existingOwner.code}`);
      try {
        const created = await db.referralCode.create({ data: { code: b.code, ownerAddress: b.address } });
        reply.status(201);
        return ok({
          code: created.code,
          ownerAddress: created.ownerAddress,
          tier: created.tier,
          rebateBps: rebateBpsForTier(created.tier),
          createdAt: created.createdAt.toISOString(),
        });
      } catch (e) {
        if (isUniqueViolation(e)) throw conflict("CODE_TAKEN", `Referral code ${b.code} is already taken`);
        throw e;
      }
    },
  );

  app.post(
    "/referrals/bind",
    {
      schema: {
        tags: ["referrals"],
        summary: "Bind the signer to a referral code (EIP-191 signed, immutable, no self-referral).",
        description: "Same message format as /referrals/create with 'Action: bind'.",
        body: SignedBody,
      },
    },
    async (req, reply) => {
      const { db, nonces, now } = app.ctx;
      const b = req.body;
      await verifyReferralRequest({ action: "bind", ...b }, nonces, now());

      const code = await db.referralCode.findUnique({ where: { code: b.code } });
      if (!code) throw notFound(`Referral code ${b.code} does not exist`);
      if (code.ownerAddress === b.address) throw badRequest("SELF_REFERRAL", "Cannot bind to your own referral code");
      const existing = await db.referralBinding.findUnique({ where: { userAddress: b.address } });
      if (existing) throw conflict("ALREADY_BOUND", `Address is already bound to referral code ${existing.code}`);
      // Prevent two-way loops: the code owner must not already be referred by this user.
      const ownerBinding = await db.referralBinding.findUnique({ where: { userAddress: code.ownerAddress }, include: { referralCode: true } });
      if (ownerBinding?.referralCode.ownerAddress === b.address) {
        throw badRequest("CIRCULAR_REFERRAL", "The code owner is already referred by this address");
      }
      try {
        const binding = await db.referralBinding.create({ data: { userAddress: b.address, code: b.code, signature: b.signature } });
        reply.status(201);
        return ok({ userAddress: binding.userAddress, code: binding.code, referrer: code.ownerAddress, boundAt: binding.boundAt.toISOString() });
      } catch (e) {
        if (isUniqueViolation(e)) throw conflict("ALREADY_BOUND", "Address is already bound to a referral code");
        throw e;
      }
    },
  );
}

