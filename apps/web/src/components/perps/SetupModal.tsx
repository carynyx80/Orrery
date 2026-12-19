"use client";

import { useState } from "react";
import { Modal } from "@/components/trade/Modal";
import { Badge, Button } from "@/components/ui";
import { shortAddress } from "@/lib/format/address";
import { HL_BUILDER_ADDRESS } from "@/config/env";
import { BUILDER_MAX_FEE_RATE } from "@/lib/hyperliquid/exchange";
import { describeError } from "@/hooks/trade/useTxFlow";
import type { useAgent } from "@/hooks/trade/useAgent";

type Agent = ReturnType<typeof useAgent>;

export function SetupModal({ open, onClose, agent }: { open: boolean; onClose: () => void; agent: Agent }) {
  const [usePass, setUsePass] = useState(false);
  const [pass, setPass] = useState("");
  const [pass2, setPass2] = useState("");
  const [busy, setBusy] = useState<"agent" | "builder" | "unlock" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const agentDone = agent.record?.agentApproved === true && agent.status === "ready";
  const builderDone = agent.builderApproved;
  const passInvalid = usePass && (pass.length < 8 || pass !== pass2);

  async function step(kind: "agent" | "builder" | "unlock") {
    setError(null);
    setBusy(kind);
    try {
      if (kind === "agent") await agent.setupAgent(usePass ? pass : undefined);
      else if (kind === "builder") await agent.approveBuilder();
      else await agent.unlock(pass);
      setPass2("");
    } catch (e) {
      setError(describeError(e));
    } finally {
      setBusy(null);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Enable Hyperliquid trading">
      <p className="mb-5 text-sm text-muted">
        Orrery never custodies perps margin. You trade from your own Hyperliquid account using a browser-generated agent key that Hyperliquid restricts to trading only: it cannot withdraw or transfer funds.
      </p>

      {agent.status === "locked" && (
        <section className="mb-5 rounded-md border border-border p-4">
          <h3 className="mb-2 text-sm font-semibold">Unlock your trading key</h3>
          <label htmlFor="unlock-pass" className="mb-1 block text-xs text-muted">
            Passphrase
          </label>
          <input
            id="unlock-pass"
            type="password"
            value={pass}
            onChange={(e) => setPass(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void step("unlock")}
            className="mb-3 min-h-[44px] w-full rounded-md border border-border bg-bg px-3 text-sm outline-none focus:border-accent"
          />
          <Button onClick={() => void step("unlock")} disabled={!pass || busy !== null} className="w-full">
            {busy === "unlock" ? "Unlocking…" : "Unlock"}
          </Button>
        </section>
      )}

      <ol className="space-y-4">
        <li className="rounded-md border border-border p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Step A · Trade-only agent key</h3>
            {agentDone ? <Badge tone="positive">Approved</Badge> : <Badge>Pending</Badge>}
          </div>
          <p className="mb-3 text-xs text-muted">
            A new secp256k1 key is generated with crypto.getRandomValues and encrypted with AES-GCM in this browser&apos;s IndexedDB. Your wallet signs one EIP-712 ApproveAgent message.
          </p>
          {agent.record && (
            <p className="font-mono-num mb-3 text-xs text-muted">
              Agent {shortAddress(agent.record.agentAddress, 6)} {agent.record.passphrase && "· passphrase-locked"}
            </p>
          )}
          {!agentDone && agent.status !== "locked" && (
            <>
              <label className="mb-2 flex items-center gap-2 text-sm">
                <input type="checkbox" checked={usePass} onChange={(e) => setUsePass(e.target.checked)} className="h-4 w-4 accent-[var(--orrery-accent)]" />
                Lock the key with a passphrase (asked once per browser session)
              </label>
              {usePass && (
                <div className="mb-3 grid gap-2 sm:grid-cols-2">
                  <div>
                    <label htmlFor="new-pass" className="mb-1 block text-xs text-muted">
                      Passphrase (min 8 characters)
                    </label>
                    <input id="new-pass" type="password" value={pass} onChange={(e) => setPass(e.target.value)} className="min-h-[40px] w-full rounded-md border border-border bg-bg px-3 text-sm outline-none focus:border-accent" />
                  </div>
                  <div>
                    <label htmlFor="new-pass2" className="mb-1 block text-xs text-muted">
                      Confirm
                    </label>
                    <input id="new-pass2" type="password" value={pass2} onChange={(e) => setPass2(e.target.value)} className="min-h-[40px] w-full rounded-md border border-border bg-bg px-3 text-sm outline-none focus:border-accent" />
                  </div>
                </div>
              )}
              <Button onClick={() => void step("agent")} disabled={busy !== null || passInvalid} className="w-full">
                {busy === "agent" ? "Waiting for wallet signature…" : "Generate key & sign ApproveAgent"}
              </Button>
            </>
          )}
        </li>
        <li className="rounded-md border border-border p-4">
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">Step B · Builder fee approval</h3>
            {builderDone ? <Badge tone="positive">Approved</Badge> : <Badge>Pending</Badge>}
          </div>
          <p className="mb-3 text-xs text-muted">
            Authorizes builder <span className="font-mono-num">{shortAddress(HL_BUILDER_ADDRESS, 6)}</span> to charge up to <span className="font-mono-num">{BUILDER_MAX_FEE_RATE}</span> per order, routed 100% to the $ORRY buyback-and-burn.
          </p>
          {!builderDone && (
            <Button variant={agentDone ? "primary" : "secondary"} onClick={() => void step("builder")} disabled={busy !== null || agent.status === "disconnected"} className="w-full">
              {busy === "builder" ? "Waiting for wallet signature…" : "Sign ApproveBuilderFee"}
            </Button>
          )}
        </li>
      </ol>

      {error && (
        <div role="alert" className="mt-4 rounded-md border border-negative/40 bg-negative/5 p-3 text-sm text-negative">
          {error}
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        {agent.record ? (
          <Button
            variant="ghost"
            onClick={() => {
              if (window.confirm("Delete the stored trading key from this browser? You will need to approve a new agent to trade.")) void agent.forget();
            }}
          >
            Forget key on this device
          </Button>
        ) : (
          <span />
        )}
        <Button variant="secondary" onClick={onClose}>
          {agentDone && builderDone ? "Done" : "Close"}
        </Button>
      </div>
    </Modal>
  );
}
