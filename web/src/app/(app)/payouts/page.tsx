"use client";

import { useQuery } from "@tanstack/react-query";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { formatUnits, isAddress, parseUnits, type Address, type Hash } from "viem";
import { useAccount, useConfig } from "wagmi";
import { waitForTransactionReceipt } from "wagmi/actions";
import type { Payout } from "@qsafe/hashsig";
import { CheckIcon } from "@/components/Icons";
import { Leaves } from "@/components/Leaves";
import { TxLink } from "@/components/TxLink";
import { useToken } from "@/components/useToken";
import { explain } from "@/lib/errors";
import { payeesFrom, useTreasuryEvents } from "@/lib/events";
import { idLabel, randomId, short, usd } from "@/lib/format";
import {
  clearPending, inSeconds, loadPending, payoutJson, pendingLeaf, relay, savePending, signPayoutEcdsa, signPayoutWots,
  type RelayRequest,
} from "@/lib/hybrid";
import { loadKeys, treeFor } from "@/lib/keystore";
import { useNetwork } from "@/lib/network";
import { blockedReason, useTreasury } from "@/lib/treasury";

type Phase = "edit" | "review" | "working" | "done" | "error";

const STEPS = [
  { title: "Owner signs with the wallet", who: "ECDSA · EIP-712 Payout message" },
  { title: "Owner signs with a one-time key", who: "WOTS+ · hash-based, quantum-safe · same digest" },
  { title: "Relayer submits", who: "executePayout · the relayer pays gas in tQDAY" },
  { title: "Confirmed on Aevum", who: "PayoutExecuted + LeafUsed events" },
];

export default function PayoutsPage() {
  return (
    <Suspense>
      <Payouts />
    </Suspense>
  );
}

function Payouts() {
  const { net } = useNetwork();
  const config = useConfig();
  const search = useSearchParams();
  const { address, isConnected, chainId } = useAccount();
  const onChain = isConnected && chainId === net.chain.id;
  const { address: treasury, state: s, refetch } = useTreasury();
  // Start with the most this treasury allows right now, so the first payout never trips a limit.
  const suggested = s ? [s.perPayoutCap, s.availableToday, s.balance].reduce((a, b) => (b < a ? b : a)) : 0n;
  const events = useTreasuryEvents();
  const payees = payeesFrom(events.data?.logs);
  const token = useToken();
  const isOwner = Boolean(s && address && s.owner.toLowerCase() === address.toLowerCase());

  const [payee, setPayee] = useState<string>("");
  const [amount, setAmount] = useState("");
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (!touched && suggested > 0n) setAmount(formatUnits(suggested, token.decimals));
  }, [touched, suggested, token.decimals]);

  const [memo, setMemo] = useState("");
  const [payout, setPayout] = useState<Payout | null>(null);
  const [phase, setPhase] = useState<Phase>("edit");
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [hash, setHash] = useState<Hash | null>(null);
  const [leafUsed, setLeafUsed] = useState<number | null>(null);
  const [pending, setPending] = useState<RelayRequest | null>(null);

  const relayStatus = useQuery({
    queryKey: ["relay-status", net.chain.id],
    queryFn: async () => (await fetch(`/api/relay?chainId=${net.chain.id}`)).json() as Promise<{ enabled: boolean }>,
  });

  useEffect(() => {
    const p = search.get("payee");
    if (p && isAddress(p)) setPayee(p);
  }, [search]);
  useEffect(() => {
    if (!payee && payees[0]) setPayee(payees[0]);
  }, [payee, payees]);

  // A request signed earlier that never reached the chain: offer to resubmit it (never re-sign that key).
  useEffect(() => {
    if (!treasury || !s) return;
    const p = loadPending(net.chain.id, treasury);
    if (p && pendingLeaf(p) < s.nextLeaf) {
      clearPending(net.chain.id, treasury);
      setPending(null);
    } else setPending(p);
  }, [treasury, s, net.chain.id]);

  const haveKeys = Boolean(treasury && s && typeof window !== "undefined" && treeFor(loadKeys(net.chain.id, treasury), s.merkleRoot));
  const value = (() => {
    try {
      return parseUnits(amount || "0", token.decimals);
    } catch {
      return 0n;
    }
  })();

  // Checked BEFORE signing, so a payout that would revert never spends a one-time key.
  const problem = (() => {
    if (!s || !treasury) return "Loading the treasury…";
    const b = blockedReason(s);
    if (b) return b;
    if (!isConnected) return "Connect the owner wallet.";
    if (!onChain) return `Switch your wallet to ${net.chain.name}.`;
    if (!isOwner) return `Only the treasury owner (${short(s.owner)}) can sign payouts.`;
    if (!haveKeys) return "This browser doesn't hold the one-time keys. Load your seed backup on Keys & policy.";
    if (!relayStatus.data?.enabled) return "The relayer is off, so payouts can't be submitted gaslessly right now.";
    if (!isAddress(payee) || !payees.some((p) => p.toLowerCase() === payee.toLowerCase())) return "Pick an allowlisted payee.";
    if (value <= 0n) return "Enter an amount.";
    if (value > s.perPayoutCap) return `Over the per-payout cap of ${usd(s.perPayoutCap)} ${token.symbol}.`;
    if (value > s.availableToday) return `Over what's left of today's cap (${usd(s.availableToday)} ${token.symbol}).`;
    if (value > s.balance) return `The treasury only holds ${usd(s.balance)} ${token.symbol}.`;
    return null;
  })();

  function review() {
    if (!s) return;
    setPayout({ payoutId: randomId(), payee: payee as Address, amount: value, nonce: s.nonce, deadline: inSeconds(3600) });
    setPhase("review");
    setError(null);
  }

  async function submit(req: RelayRequest) {
    setStep(2);
    const h = await relay(req, treasury!);
    setHash(h);
    setStep(3);
    const r = await waitForTransactionReceipt(config, { hash: h, chainId: net.chain.id });
    if (r.status !== "success") throw new Error("The transaction reverted on chain. Nothing was paid.");
    clearPending(net.chain.id, treasury!);
    setPending(null);
    setStep(4);
    setPhase("done");
    refetch();
    events.refetch();
  }

  async function approveAndPay() {
    if (!payout || !treasury || !s || !address) return;
    setPhase("working");
    setError(null);
    setStep(0);
    try {
      const fresh = { ...payout, nonce: s.nonce };
      const ecdsaSig = await signPayoutEcdsa(config, address, net.chain.id, treasury, fresh);
      setStep(1);
      const wots = signPayoutWots(net.chain.id, treasury, s, fresh);
      setLeafUsed(wots.leafIndex);
      const req: RelayRequest = { action: "executePayout", chainId: net.chain.id, payout: payoutJson(fresh), ecdsaSig, wots };
      savePending(req, treasury);
      if (memo.trim()) localStorage.setItem(`qsafe:memo:${fresh.payoutId}`, memo.trim().slice(0, 140));
      setPayout(fresh);
      await submit(req);
    } catch (e) {
      setError(explain(e));
      setPhase("error");
    }
  }

  async function retryPending() {
    if (!pending) return;
    setPhase("working");
    setError(null);
    if (pending.action === "executePayout") {
      setPayout({ ...pending.payout, amount: BigInt(pending.payout.amount), nonce: BigInt(pending.payout.nonce), deadline: BigInt(pending.payout.deadline) } as Payout);
      setLeafUsed(pending.wots.leafIndex);
    }
    try {
      await submit(pending);
    } catch (e) {
      setError(explain(e));
      setPhase("error");
    }
  }

  function startOver() {
    setPhase("edit");
    setStep(0);
    setPayout(null);
    setHash(null);
    setError(null);
    setLeafUsed(null);
  }

  return (
    <div className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">Payouts · hybrid approval</p>
          <h1>New payout</h1>
          <p className="lede">Two signatures from you, no gas.</p>
        </div>
        {s && (
          <div className="score">
            <span className="score-num">
              {usd(s.availableToday)}
              <small> {token.symbol}</small>
            </span>
            <span className="fine">left today · cap {usd(s.perPayoutCap)} per payout</span>
          </div>
        )}
      </div>

      {pending && phase !== "working" && phase !== "done" && (
        <div className="notice warn" style={{ marginBottom: 16 }}>
          <span>
            A request signed with one-time key #{pendingLeaf(pending)} hasn&apos;t reached the chain. Resubmit it as signed: signing a different
            message with the same key would weaken it.
          </span>
          <div className="actions">
            <button className="btn small warn" onClick={retryPending}>
              Resubmit signed request
            </button>
          </div>
        </div>
      )}

      <div className="split">
        <section className="card stack" aria-label="Payout" style={{ flex: "1 1 360px" }}>
          <h2>Payout</h2>
          <label className="field">
            Payee (allowlisted)
            <select value={payee} onChange={(e) => setPayee(e.target.value)} disabled={phase !== "edit"}>
              {payees.length === 0 && <option value="">No payees yet: add one on Keys &amp; policy</option>}
              {payees.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </label>
          <div className="form-row">
            <label className="field">
              Amount ({token.symbol})
              <input inputMode="decimal" value={amount} disabled={phase !== "edit"} onChange={(e) => {
                  setTouched(true);
                  setAmount(e.target.value.replace(/[^\d.]/g, ""));
                }} />
            </label>
            <label className="field">
              Memo (kept in this browser)
              <input value={memo} maxLength={140} disabled={phase !== "edit"} placeholder="Invoice #1042" onChange={(e) => setMemo(e.target.value)} />
            </label>
          </div>

          {phase === "edit" ? (
            <>
              {problem && <div className="notice warn">{problem}</div>}
              <button className="btn big block" disabled={Boolean(problem)} onClick={review}>
                Review payout
              </button>
            </>
          ) : (
            payout && (
              <div className="stack">
                <dl className="kv" style={{ fontSize: 14 }}>
                  <dt>Payout</dt>
                  <dd className="mono">{idLabel(payout.payoutId)}</dd>
                  <dt>Pay</dt>
                  <dd>
                    <strong>
                      {usd(payout.amount)} {token.symbol}
                    </strong>
                  </dd>
                  <dt>To</dt>
                  <dd className="mono">{payout.payee}</dd>
                  <dt>Approval #</dt>
                  <dd>{payout.nonce.toString()}</dd>
                  <dt>Valid until</dt>
                  <dd>{new Date(Number(payout.deadline) * 1000).toLocaleTimeString()}</dd>
                  <dt>One-time key</dt>
                  <dd>#{leafUsed ?? s?.nextLeaf} of 16</dd>
                </dl>
                {phase === "review" && (
                  <div className="actions">
                    <button className="btn big" style={{ flex: 1 }} onClick={approveAndPay}>
                      Approve &amp; pay
                    </button>
                    <button className="btn big secondary" onClick={startOver}>
                      Edit
                    </button>
                  </div>
                )}
              </div>
            )
          )}
        </section>

        <section className="card stack" aria-label="Progress" style={{ flex: "1.2 1 420px" }}>
          <h2>Approval</h2>
          <ol className="steps">
            {STEPS.map((st, i) => {
              const done = step > i;
              const active = phase === "working" && step === i;
              return (
                <li key={st.title} className={`step ${done ? "done" : active ? "active" : ""}`}>
                  <div className="step-dot">{done ? <CheckIcon /> : i + 1}</div>
                  <div className="step-body">
                    <div className="step-top">
                      <span className="step-title">{st.title}</span>
                      <span className="step-state">{done ? "Done" : active ? (i === 0 ? "Check your wallet…" : "In progress…") : "Waiting"}</span>
                    </div>
                    <p className="step-who">{st.who}</p>
                  </div>
                </li>
              );
            })}
          </ol>

          {error && (
            <div className="notice bad" role="alert">
              <span>{error}</span>
              <div className="actions">
                {pending && (
                  <button className="btn small" onClick={retryPending}>
                    Resubmit signed request
                  </button>
                )}
                <button className="btn small secondary" onClick={startOver}>
                  Start over
                </button>
              </div>
            </div>
          )}

          {hash && (
            <div className={`notice ${phase === "done" ? "good" : "warn"}`} role="status">
              <span>{phase === "done" ? `Paid. One-time key #${leafUsed} is now spent.` : "Submitted. Waiting for the block…"}</span>
              <TxLink hash={hash} />
              {phase === "done" && payout && (
                <div className="actions">
                  <Link className="btn small" href={`/receipts/${payout.payoutId}?tx=${hash}`}>
                    Open receipt
                  </Link>
                  <button className="btn small secondary" onClick={startOver}>
                    New payout
                  </button>
                </div>
              )}
            </div>
          )}

          {s && (
            <div>
              <p className="fine">One-time keys in the current tree</p>
              <Leaves nextLeaf={s.nextLeaf} />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
