"use client";

import { addressUrl, erc20Abi, treasuryAbi } from "@aevum-kit/aevum";
import Link from "next/link";
import { useState } from "react";
import { parseUnits, type Hash } from "viem";
import { useAccount, useConfig, useReadContract } from "wagmi";
import { readContract, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { Leaves } from "@/components/Leaves";
import { TxLink } from "@/components/TxLink";
import { useToken } from "@/components/useToken";
import { explain } from "@/lib/errors";
import { payeesFrom, useTreasuryEvents } from "@/lib/events";
import { dateTime, short, usd } from "@/lib/format";
import { loadDrills } from "@/lib/drills";
import { useNetwork } from "@/lib/network";
import { blockedReason, usableLeaves, useTreasury } from "@/lib/treasury";

type OwnerAction = "deposit" | "pause" | "unpause" | "withdraw" | "revoke";

export default function TreasuryPage() {
  const { net, isDemo } = useNetwork();
  const config = useConfig();
  const { address, isConnected, chainId } = useAccount();
  const onChain = isConnected && chainId === net.chain.id;
  const { address: treasury, state: s, refetch, error } = useTreasury();
  const events = useTreasuryEvents();
  const payees = payeesFrom(events.data?.logs);
  const token = useToken();
  const isOwner = Boolean(s && address && s.owner.toLowerCase() === address.toLowerCase());

  const [amount, setAmount] = useState("0.5");
  const [busy, setBusy] = useState<OwnerAction | null>(null);
  const [msg, setMsg] = useState<{ kind: "good" | "bad"; text: string; hash?: Hash } | null>(null);

  const walletBal = useReadContract({
    address: token.address, abi: erc20Abi, functionName: "balanceOf", args: address ? [address] : undefined,
    chainId: net.chain.id, query: { enabled: onChain && Boolean(token.address) },
  });

  async function run(action: OwnerAction) {
    if (!treasury || !address || !token.address) return;
    if (action === "revoke" && !window.confirm("Revoke disables payouts permanently and sends the whole balance to the owner. Continue?")) return;
    setBusy(action);
    setMsg(null);
    try {
      let hash: Hash;
      const value = parseUnits(amount || "0", token.decimals);
      if (action === "deposit") {
        const allowance = await readContract(config, { address: token.address, abi: erc20Abi, functionName: "allowance", args: [address, treasury], chainId: net.chain.id });
        if (allowance < value) {
          const ah = await writeContract(config, { address: token.address, abi: erc20Abi, functionName: "approve", args: [treasury, value], chainId: net.chain.id, type: "legacy" });
          await waitForTransactionReceipt(config, { hash: ah, chainId: net.chain.id });
        }
        hash = await writeContract(config, { address: treasury, abi: treasuryAbi, functionName: "deposit", args: [value], chainId: net.chain.id, type: "legacy" });
      } else if (action === "withdraw") {
        hash = await writeContract(config, { address: treasury, abi: treasuryAbi, functionName: "withdraw", args: [value], chainId: net.chain.id, type: "legacy" });
      } else {
        hash = await writeContract(config, { address: treasury, abi: treasuryAbi, functionName: action, chainId: net.chain.id, type: "legacy" });
      }
      const r = await waitForTransactionReceipt(config, { hash, chainId: net.chain.id });
      if (r.status !== "success") throw new Error("The transaction reverted on chain.");
      const done = { deposit: `Deposited ${amount} ${token.symbol}.`, withdraw: `Withdrew ${amount} ${token.symbol} to the owner.`, pause: "Payouts paused.", unpause: "Payouts resumed.", revoke: "Treasury revoked. The balance went back to the owner." }[action];
      setMsg({ kind: "good", text: done, hash });
      refetch();
      walletBal.refetch();
      events.refetch();
    } catch (e) {
      setMsg({ kind: "bad", text: explain(e) });
    } finally {
      setBusy(null);
    }
  }

  if (!treasury) {
    return (
      <div className="shell">
        <div className="page-head">
          <div>
            <h1>Welcome to QSafe</h1>
            <p className="lede">A treasury whose payouts need your wallet and a quantum-safe one-time key.</p>
          </div>
        </div>
        <div className="grid-2">
          <Link href="/create" className="card start-card">
            <span className="start-tag">2 minutes</span>
            <h2>Create your treasury</h2>
            <p className="sub">Connect a wallet, make your keys, set limits. You own it.</p>
            <span className="btn small">Start →</span>
          </Link>
          <Link href="/docs" className="card start-card">
            <span className="start-tag">Read</span>
            <h2>How it works</h2>
            <p className="sub">Why two keys stop a quantum attacker, in plain words.</p>
            <span className="btn small secondary">Open docs →</span>
          </Link>
        </div>
      </div>
    );
  }

  const payoutCount = (events.data?.logs ?? []).filter((l) => l.eventName === "PayoutExecuted").length;
  const drillCount = typeof window !== "undefined" ? loadDrills(net.chain.id, treasury).length : 0;
  const blocked = s ? blockedReason(s) : null;
  const status = !s ? "…" : s.revoked ? "Revoked" : s.paused ? "Paused" : blocked ? "Blocked" : "Active";

  return (
    <div className="shell">
      <section className="page-head">
        <div>
          <p className="eyebrow">Treasury · {net.label}</p>
          <h1>Treasury</h1>
          <p className="lede">
            Each payout needs your wallet and a one-time quantum-safe key. <Link href="/drill">Try the attack drill →</Link>
          </p>
        </div>
        <div className="score">
          <span className="score-num">{status}</span>
          <a className="fine mono" href={net.hasExplorer ? addressUrl(treasury) : undefined} target="_blank" rel="noreferrer">
            {short(treasury)}
          </a>
        </div>
      </section>

      {isDemo && (
        <div className="notice info demo-note" role="note">
          <span>
            This is the shared <b>demo treasury</b>: you can watch it and run the attack drill, but only its owner can pay.
          </span>
          <Link className="btn small" href="/create">
            Create your own →
          </Link>
        </div>
      )}
      {s && isOwner && !isDemo && <Checklist balance={s.balance} payees={payees.length} payouts={payoutCount} drills={drillCount} />}

      {error && <div className="notice bad">Couldn&apos;t read the treasury: {error.message}</div>}

      {s && (
        <section className="stack">
          <div className="stats">
            <div className="stat">
              <div className="stat-label">Balance</div>
              <div className="stat-value">{usd(s.balance, token.decimals)}</div>
              <div className="stat-sub">{token.symbol}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Available today</div>
              <div className="stat-value">{usd(s.availableToday, token.decimals)}</div>
              <div className="stat-sub">of {usd(s.dailyCap, token.decimals)} · resets 00:00 UTC</div>
            </div>
            <div className="stat">
              <div className="stat-label">Per-payout cap</div>
              <div className="stat-value">{usd(s.perPayoutCap, token.decimals)}</div>
              <div className="stat-sub">{token.symbol}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Policy expires</div>
              <div className="stat-value" style={{ fontSize: 16 }}>{dateTime(s.expiresAt)}</div>
              <div className="stat-sub">payouts stop after</div>
            </div>
            <div className="stat">
              <div className="stat-label">One-time keys</div>
              <div className="stat-value">{usableLeaves(s)} left</div>
              <Leaves nextLeaf={s.nextLeaf} />
              <div className="stat-sub">tree #{s.treeCount + 1} · last one rotates</div>
            </div>
          </div>

          {blocked && <div className="notice warn">{blocked}</div>}

          <div className="grid-2">
            <div className="card">
              <h2>Allowlisted payees</h2>
              <p className="sub">The only addresses payouts can reach. <Link href="/setup">Add a payee</Link></p>
              {events.isLoading ? (
                <p className="fine">Reading events…</p>
              ) : payees.length === 0 ? (
                <p className="fine">No payees yet.</p>
              ) : (
                <ul className="lines" style={{ listStyle: "none", padding: 0 }}>
                  {payees.map((p) => (
                    <li key={p} className="line mono">
                      <span title={p}>{short(p, 10, 8)}</span>
                      <Link href={`/payouts?payee=${p}`} aria-label={`Pay ${p}`}>Pay</Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="card stack">
              <div>
                <h2>Owner controls</h2>
                <p className="sub">These only stop payouts or return funds to the owner. {!isOwner && "Owner wallet only; anyone can deposit."}</p>
              </div>
              <label className="field">
                Amount ({token.symbol}) · you have {walletBal.data !== undefined ? usd(walletBal.data, token.decimals) : "—"}
                <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
              </label>
              <div className="actions">
                <button className="btn small" disabled={!onChain || Boolean(busy)} onClick={() => run("deposit")}>
                  {busy === "deposit" ? "Depositing…" : "Deposit"}
                </button>
                <button className="btn small secondary" disabled={!onChain || !isOwner || Boolean(busy)} onClick={() => run("withdraw")}>
                  {busy === "withdraw" ? "Withdrawing…" : "Withdraw to owner"}
                </button>
                {s.paused ? (
                  <button className="btn small secondary" disabled={!onChain || !isOwner || Boolean(busy) || s.revoked} onClick={() => run("unpause")}>
                    {busy === "unpause" ? "Resuming…" : "Unpause"}
                  </button>
                ) : (
                  <button className="btn small warn" disabled={!onChain || !isOwner || Boolean(busy) || s.revoked} onClick={() => run("pause")}>
                    {busy === "pause" ? "Pausing…" : "Pause payouts"}
                  </button>
                )}
                <button className="btn small ghost" disabled={!onChain || !isOwner || Boolean(busy) || s.revoked} onClick={() => run("revoke")}>
                  {busy === "revoke" ? "Revoking…" : "Revoke for good"}
                </button>
              </div>
              {msg && (
                <div className={`notice ${msg.kind}`} role={msg.kind === "bad" ? "alert" : "status"}>
                  <span>{msg.text}</span>
                  {msg.hash && <TxLink hash={msg.hash} />}
                </div>
              )}
              <p className="fine mono">
                owner {short(s.owner)} · root {short(s.merkleRoot)} · {s.nonce.toString()} approvals used
              </p>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

/** First-run checklist for a new owner. Every tick comes from the chain (or this browser's drill log), never from clicks. */
function Checklist({ balance, payees, payouts, drills }: { balance: bigint; payees: number; payouts: number; drills: number }) {
  const items: [boolean, string, string, string][] = [
    [true, "Create your treasury", "", ""],
    [balance > 0n, "Deposit tUSD8 below", "", ""],
    [payees > 0, "Approve a payee", "Keys & policy", "/setup"],
    [payouts > 0, "Make a gasless payout", "New payout", "/payouts"],
    [drills > 0, "Attack your own treasury", "Attack drill", "/drill"],
  ];
  const left = items.filter(([d]) => !d).length;
  if (left === 0) return null;
  return (
    <section className="card checklist" aria-label="Get started">
      <div className="checklist-head">
        <b>Get started</b>
        <div className="checklist-bar" aria-hidden>
          <span style={{ width: `${((items.length - left) / items.length) * 100}%` }} />
        </div>
        <span className="fine mono">{items.length - left}/{items.length}</span>
      </div>
      <ol className="checklist-items">
        {items.map(([d, label, cta, href]) => (
          <li key={label} className={d ? "is-done" : ""}>
            <span className="jr-dot" aria-hidden>{d ? "✓" : ""}</span>
            {!d && href ? (
              <Link href={href}>{label} →</Link>
            ) : (
              <span>{label}<span className="sr-only">{d ? " (done)" : ""}</span></span>
            )}
          </li>
        ))}
      </ol>
    </section>
  );
}
