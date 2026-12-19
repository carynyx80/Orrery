import { isHardDenied, tokenBySymbol } from "@orrery/shared";
import { z } from "zod";

const ADDRESS_RE = /^0x[0-9a-fA-F]{40}$/;

/** EVM address, validated and lowercased. */
export const zAddress = z
  .string()
  .trim()
  .regex(ADDRESS_RE, "must be a 0x-prefixed 20-byte hex address")
  .transform((v) => v.toLowerCase() as `0x${string}`);

/**
 * Token query parameter: accepts a verified symbol (e.g. "USDG") or an address.
 * Hard-denied tokens (§2.3) are rejected unconditionally.
 */
export const zTokenParam = z
  .string()
  .trim()
  .transform((v, ctx) => {
    if (ADDRESS_RE.test(v)) return v.toLowerCase() as `0x${string}`;
    const t = tokenBySymbol(v);
    if (!t) {
      ctx.addIssue({ code: "custom", message: `unknown token "${v}"` });
      return z.NEVER;
    }
    return t.address.toLowerCase() as `0x${string}`;
  })
  .refine((addr) => !isHardDenied(addr), { message: "token is on the immutable hard-deny list" });

/** Unsigned base-10 integer string (uint256 ids). */
export const zUintString = z
  .string()
  .trim()
  .regex(/^\d{1,78}$/, "must be an unsigned base-10 integer");

export const zLimit = (def: number, max: number) => z.coerce.number().int().min(1).max(max).default(def);
