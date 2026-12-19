#!/usr/bin/env node
// Verifies apps/web/src/lib/referralMessage.ts produces byte-identical referral messages to the API verifier
// (apps/api/src/auth/referralMessage.ts). Uses Node >= 22.18 built-in TypeScript type stripping.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const web = await import(path.join(here, "../src/lib/referralMessage.ts"));
const api = await import(path.join(here, "../../api/src/auth/referralMessage.ts"));

const cases = [
  { action: "create", code: "orry123", address: "0xAbCdEf0123456789aBcDeF0123456789AbCdEf01", nonce: "8f3k2j9d1m0q", issuedAt: "2026-12-19T10:00:00.000Z" },
  { action: "bind", code: "  Mixed9 ", address: "0x0000000000000000000000000000000000000001", nonce: "ABCDEFGHabcdefgh0123", issuedAt: "2027-01-01T00:00:00.000Z" },
  { action: "create", code: "ZZZ", address: "0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF", nonce: web.generateReferralNonce(), issuedAt: new Date(0).toISOString(), chainId: 4663 },
];
for (const c of cases) assert.equal(web.buildReferralMessage(c), api.buildReferralMessage(c), `message mismatch for ${JSON.stringify(c)}`);
assert.equal(web.REFERRAL_MESSAGE_HEADER, api.REFERRAL_MESSAGE_HEADER);
assert.equal(web.REFERRAL_CHAIN_ID, api.REFERRAL_CHAIN_ID);
assert.equal(String(web.REFERRAL_CODE_RE), String(api.REFERRAL_CODE_RE));
const nonce = web.generateReferralNonce();
assert.match(nonce, api.REFERRAL_NONCE_RE, "web nonce must satisfy the API nonce regex");
console.log(`referral message: ${cases.length} cases byte-identical to apps/api`);
