"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { parseUnits, type Address, type Hash } from "viem";
import { useAccount, useConfig } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import { TxLink } from "@/components/TxLink";
import { useToken } from "@/components/useToken";
import { explain } from "@/lib/errors";
import { payeesFrom, useTreasuryEvents } from "@/lib/events";
import { randomId, short, usd } from "@/lib/format";
import { clearPending, inSeconds, payoutJson, relay, savePending, signPayoutEcdsa, signPayoutWots } from "@/lib/hybrid";
import { loadKeys, treeFor } from "@/lib/keystore";
import { useNetwork } from "@/lib/network";
import { blockedReason, useTreasury } from "@/lib/treasury";
import { saveDrill, type AttackResult } from "@/lib/drills";

export default function DrillPage() {
  const { net } = useNetwork();
  const config = useConfig();
  const { address, isConnected, chainId } = useAccount();
  const onChain = isConnected && chainId === net.chain.id;
  const { address: treasury, state: s, refetch } = useTreasury();
  const events = useTreasuryEvents();
  const payees = payeesFrom(events.data?.logs);
  const token = useToken();
  const isOwner = Boolean(s && address && s.owner.toLowerCase() === address.toLowerCase());

  const [payee, setPayee] = useState("");
  const [attack, setAttack] = useState<AttackResult | null>(null);
  const [attackBusy, setAttackBusy] = useState(false);
  const [attackErr, setAttackErr] = useState<string | null>(null);
  const [real, setReal] = useState<{ hash: Hash; status?: string; leaf: number; stage: string } | null>(null);
  const [realBusy, setRealBusy] = useState(false);
  const [realErr, setRealErr] = useState<string | null>(null);

  useEffect(() => {
    if (!payee && payees[0]) setPayee(payees[0]);
  }, [payee, payees]);

  const drill = useQuery({
    queryKey: ["drill-status", net.chain.id],
    queryFn: async () => (await fetch(`/api/drill?chainId=${net.chain.id}`)).json() as Promise<{ enabled: boolean }>,
  });

  async function runAttack() {
    if (!treasury) return;
    setAttackBusy(true);
    setAttackErr(null);
    setAttack(null);
    try {
      const res = await fetch("/api/drill", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ chainId: net.chain.id, payee }),
      });
      const data = (await res.json()) as AttackResult & { error?: string };
      if (!res.ok || !data.hash) throw new Error(data.error ?? "The drill failed to run.");
      setAttack(data);
      saveDrill(net.chain.id, treasury, data);
      refetch();
    } catch (e) {
      setAttackErr(explain(e));
    } finally {
      setAttackBusy(false);
    }
  }

  async function runReal() {
    if (!treasury || !s || !address) return;
    setRealBusy(true);
    setRealErr(null);
    setReal(null);
    try {
      const p = { payoutId: randomId(), payee: payee as Address, amount: parseUnits("1", token.decimals), nonce: s.nonce, deadline: inSeconds(3600) };
      const ecdsaSig = await signPayoutEcdsa(config, address, net.chain.id, treasury, p);
      const wots = signPayoutWots(net.chain.id, treasury, s, p);
      const req = { action: "executePayout" as const, chainId: net.chain.id, payout: payoutJson(p), ecdsaSig, wots };
      savePending(req, treasury);
      localStorage.setItem(`qsafe:memo:${p.payoutId}`, "Q-Day drill: hybrid payout");
      const hash = await relay(req);
      setReal({ hash, leaf: wots.leafIndex, stage: "Waiting for the block…" });
      const r = await waitForTransactionReceipt(config, { hash, chainId: net.chain.id });
      clearPending(net.chain.id, treasury);
      setReal({ hash, leaf: wots.leafIndex, status: r.status, stage: r.status === "success" ? "Paid" : "Reverted" });
      refetch();
      events.refetch();
    } catch (e) {
      setRealErr(explain(e));
    } finally {
      setRealBusy(false);
    }
  }

  const haveKeys = Boolean(treasury && s && typeof window !== "undefined" && treeFor(loadKeys(net.chain.id, treasury), s.merkleRoot));
  const blocked = s ? blockedReason(s) : null;
  const realProblem = !isConnected
    ? "Connect the owner wallet."
    : !onChain
      ? `Switch to ${net.chain.name}.`
      : !isOwner
        ? "Connect the owner wallet."
        : !haveKeys
          ? "Load the seed backup on Keys & policy first."
          : blocked;

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">Q-Day drill · two real transactions on {net.label}</p>
          <h1>A quantum computer just recovered the owner&apos;s key</h1>
          <p className="lede">
            The attacker can now produce a perfect ECDSA signature for the treasury owner. Watch what happens when they try to drain it, and
            then what happens when the real owner pays.
          </p>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <label className="field" style={{ maxWidth: 520 }}>
          Allowlisted payee both transactions pay
          <select value={payee} onChange={(e) => setPayee(e.target.value)}>
            {payees.length === 0 && <option value="">No payees yet</option>}
            {payees.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="duel">
        <section className="card stack" aria-label="Attacker">
          <div>
            <p className="eyebrow" style={{ color: "var(--bad)" }}>Attacker · stolen ECDSA key</p>
            <h2>Drain {s ? usd(s.balance < s.perPayoutCap ? s.balance : s.perPayoutCap) : "…"} {token.symbol}</h2>
            <p className="sub">
              Signs the payout with the owner&apos;s real private key. Has no one-time hash keys, so attaches a WOTS+ signature from a key tree
              they made up. Sent with a fixed gas limit so the attempt is mined, not just simulated.
            </p>
          </div>
          <button className="btn big warn block" disabled={attackBusy || !payee || !drill.data?.enabled} onClick={runAttack}>
            {attackBusy ? "Signing and sending the drain…" : "Simulate stolen ECDSA key"}
          </button>
          {drill.data && !drill.data.enabled && <p className="fine">The drill isn&apos;t configured on this server (DRILL_OWNER_KEY).</p>}
          {attackErr && <div className="notice bad">{attackErr}</div>}
          {attack && (
            <div className={`notice ${attack.status === "reverted" ? "good" : "bad"}`}>
              <span className={`headline ${attack.status === "reverted" ? "good" : "bad"}`}>
                {attack.status === "reverted" ? "Drain blocked on-chain" : "Drain went through"}
              </span>
              <span>{attack.message}</span>
              <dl className="kv" style={{ fontSize: 13 }}>
                <dt>Tx status</dt>
                <dd>{attack.status} · block {attack.blockNumber}</dd>
                <dt>Revert</dt>
                <dd className="mono">{attack.reason}()</dd>
                <dt>ECDSA signer</dt>
                <dd className="mono">{short(attack.ecdsaSigner)} (the owner)</dd>
                <dt>Tried key</dt>
                <dd>#{attack.leafIndex}, forged</dd>
              </dl>
              <TxLink hash={attack.hash} full />
            </div>
          )}
        </section>

        <section className="card stack" aria-label="Owner">
          <div>
            <p className="eyebrow" style={{ color: "var(--good)" }}>Owner · hybrid approval</p>
            <h2>Pay 1 {token.symbol}</h2>
            <p className="sub">
              Your wallet signs (ECDSA), then the next one-time key signs the same digest (WOTS+) with its Merkle proof. The relayer submits.
            </p>
          </div>
          <button className="btn big block" disabled={realBusy || !payee || Boolean(realProblem)} onClick={runReal}>
            {realBusy ? (real ? "Confirming…" : "Check your wallet…") : "Pay with hybrid approval"}
          </button>
          {realProblem && <p className="fine">{realProblem}</p>}
          {realErr && <div className="notice bad">{realErr}</div>}
          {real && (
            <div className={`notice ${real.status === "success" ? "good" : "warn"}`}>
              <span className={`headline ${real.status === "success" ? "good" : ""}`}>{real.status === "success" ? "Payout succeeded" : real.stage}</span>
              <dl className="kv" style={{ fontSize: 13 }}>
                <dt>One-time key</dt>
                <dd>#{real.leaf}, now spent</dd>
                <dt>To</dt>
                <dd className="mono">{short(payee)}</dd>
              </dl>
              <TxLink hash={real.hash} full />
            </div>
          )}
        </section>
      </div>

      <div className="card info" style={{ marginTop: 16 }}>
        <h2>Why the drain fails</h2>
        <ul>
          <li>ECDSA security rests on the discrete-log problem, which Shor&apos;s algorithm breaks. The attacker&apos;s ECDSA signature is valid.</li>
          <li>WOTS+ security rests only on hash preimage resistance. Without the owner&apos;s master seed there is no way to produce chain values that hash to a leaf under the stored Merkle root, so the contract reverts with <code>BadHashSignature</code>.</li>
          <li>The owner-only shortcuts can&apos;t help either: adding a payee, raising a cap or rotating keys with ECDSA alone reverts with <code>NeedsHybridApproval</code>.</li>
        </ul>
      </div>
    </main>
  );
}
