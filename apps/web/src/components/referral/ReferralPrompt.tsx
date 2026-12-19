"use client";

import { useEffect, useState } from "react";
import { useAccount, useSignMessage } from "wagmi";
import { Button } from "@/components/ui";
import { ApiError, apiConfigured, apiFetch, useApi } from "@/hooks/useApi";
import { REFERRAL_CHAIN_ID, buildReferralMessage, generateReferralNonce } from "@/lib/referralMessage";
import { REF_DISMISSED_KEY, captureRefCode, clearStoredRefCode, getStoredRefCode, parseRefParam, storeReferrerAddress } from "@/lib/referralStorage";

/** Subset of GET /v1/rewards/user/:address used here (same query key as RewardsView, so the cache is shared). */
type ReferralInfo = { referral: { code: string | null; boundToCode: string | null } };
type BindResult = { userAddress: string; code: string; referrer: string; boundAt: string };

/** API error codes after which the stored code can never be applied by this wallet, so it is discarded. */
const PERMANENT = new Set(["NOT_FOUND", "SELF_REFERRAL", "CIRCULAR_REFERRAL", "ALREADY_BOUND"]);

function friendly(e: unknown, code: string): { message: string; permanent: boolean } {
  if (e instanceof ApiError) {
    switch (e.code) {
      case "NOT_FOUND":
        return { message: `Referral code ${code} does not exist.`, permanent: true };
      case "SELF_REFERRAL":
        return { message: "That is your own referral code, so it cannot be applied to this wallet.", permanent: true };
      case "CIRCULAR_REFERRAL":
        return { message: "The owner of this code is already referred by your wallet.", permanent: true };
      case "ALREADY_BOUND":
        return { message: "This wallet is already bound to a referral code.", permanent: true };
      case "RATE_LIMITED":
        return { message: "Too many requests. Try again in a minute.", permanent: false };
      default:
        return { message: e.message, permanent: e.code !== undefined && PERMANENT.has(e.code) };
    }
  }
  const err = e as { name?: string; shortMessage?: string; message?: string } | undefined;
  if (err?.name === "UserRejectedRequestError" || /reject|denied/i.test(err?.shortMessage ?? err?.message ?? "")) {
    return { message: "Signature cancelled.", permanent: false };
  }
  return { message: (err?.shortMessage ?? err?.message ?? "Something went wrong.").split("\n")[0]!, permanent: false };
}

/**
 * Captures `?ref=CODE` on every page and, once a wallet is connected that is not yet bound, offers a small,
 * dismissible prompt to bind it (gas-free EIP-191 signature + POST /v1/referrals/bind). Never blocks the app.
 */
export function ReferralPrompt() {
  const { address } = useAccount();
  const { signMessageAsync } = useSignMessage();
  const [code, setCode] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [status, setStatus] = useState<"idle" | "signing" | "submitting" | "done" | "error">("idle");
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const fromUrl = parseRefParam(window.location.search);
    setCode(fromUrl ? captureRefCode(fromUrl) : getStoredRefCode());
    try {
      setDismissed(sessionStorage.getItem(REF_DISMISSED_KEY) === "1");
    } catch {
      /* storage unavailable */
    }
  }, []);

  const info = useApi<ReferralInfo>(address && code ? `/v1/rewards/user/${address}` : null, { refetchInterval: 60_000 });
  const boundTo = info.data?.referral.boundToCode ?? null;
  const ownCode = info.data?.referral.code ?? null;

  // Already bound (to this or another code) or it is the wallet's own code: nothing to apply, drop the stored code.
  useEffect(() => {
    if (!code || status === "done") return;
    if (boundTo || (ownCode && ownCode === code)) {
      clearStoredRefCode();
      setCode(null);
    }
  }, [boundTo, ownCode, code, status]);

  async function apply() {
    if (!address || !code) return;
    setMessage(null);
    try {
      setStatus("signing");
      const nonce = generateReferralNonce();
      const issuedAt = new Date().toISOString();
      const msg = buildReferralMessage({ action: "bind", code, address, nonce, issuedAt, chainId: REFERRAL_CHAIN_ID });
      const signature = await signMessageAsync({ message: msg });
      setStatus("submitting");
      const res = await apiFetch<BindResult>("/v1/referrals/bind", {
        method: "POST",
        body: JSON.stringify({ address: address.toLowerCase(), code, nonce, issuedAt, message: msg, signature }),
      });
      if (res?.referrer) storeReferrerAddress(res.referrer);
      clearStoredRefCode();
      setStatus("done");
      setMessage(`Referral ${code} applied.`);
      info.refetch();
      window.setTimeout(() => setCode(null), 4000);
    } catch (e) {
      const f = friendly(e, code);
      setStatus("error");
      setMessage(f.message);
      if (f.permanent) {
        clearStoredRefCode();
        window.setTimeout(() => setCode(null), 5000);
      }
    }
  }

  function notNow() {
    setDismissed(true);
    try {
      sessionStorage.setItem(REF_DISMISSED_KEY, "1");
    } catch {
      /* storage unavailable */
    }
  }

  const waitingForInfo = !info.data && status === "idle";
  if (!apiConfigured || !address || !code || dismissed || waitingForInfo) return null;
  if (status === "idle" && (boundTo || ownCode === code)) return null;
  const busy = status === "signing" || status === "submitting";

  return (
    <div
      role="region"
      aria-label="Referral"
      className="fixed inset-x-3 bottom-24 z-40 rounded-lg border border-border bg-surface p-4 shadow-lg sm:left-auto sm:right-4 sm:w-[360px] lg:bottom-4"
    >
      <div className="text-sm font-medium text-fg">
        Apply referral <span className="font-mono-num text-accent">{code}</span>
      </div>
      <p className="mt-1 text-xs text-muted">Optional: binds your wallet for fee rebates and points boosts. Gas-free signature; nothing is gated.</p>
      {message && (
        <p className={`mt-2 text-xs ${status === "done" ? "text-positive" : "text-negative"}`} role={status === "done" ? "status" : "alert"}>
          {message}
        </p>
      )}
      {status !== "done" && (
        <div className="mt-3 flex gap-2">
          <Button onClick={() => void apply()} disabled={busy} className="flex-1">
            {status === "signing" ? "Sign in wallet…" : status === "submitting" ? "Applying…" : status === "error" ? "Try again" : "Apply"}
          </Button>
          <Button variant="ghost" onClick={notNow} disabled={busy}>
            Not now
          </Button>
        </div>
      )}
    </div>
  );
}
