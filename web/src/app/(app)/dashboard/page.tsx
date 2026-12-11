"use client";

import { addressUrl, erc20Abi, treasuryAbi, txUrl } from "@aevum-kit/aevum";
import Link from "next/link";
import { useState } from "react";
import { parseUnits, type Hash } from "viem";
import { useAccount, useConfig, useReadContract } from "wagmi";
import { readContract, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { Leaves } from "@/components/Leaves";
import { TxLink } from "@/components/TxLink";
import { useToken } from "@/components/useToken";
import { explain } from "@/lib/errors";
import { payeesFrom, useTreasuryEvents, type TreasuryLog } from "@/lib/events";
import { short, usd } from "@/lib/format";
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
      <div className="shell dash">
        <div className="dash-head">
          <h1>Treasury</h1>
        </div>
        <div className="grid-2">
          <Link href="/create" className="card start-card">
            <h2>Create your treasury</h2>
            <span className="btn small">Start →</span>
          </Link>
          <Link href="/docs" className="card start-card">
            <h2>How it works</h2>
            <span className="btn small secondary">Open docs →</span>
          </Link>
        </div>
      </div>
    );
  }

  const logs = events.data?.logs ?? [];
  const payoutCount = logs.filter((l) => l.eventName === "PayoutExecuted").length;
  const drillCount = typeof window !== "undefined" ? loadDrills(net.chain.id, treasury).length : 0;
  const blocked = s ? blockedReason(s) : null;
  const status = !s ? "…" : s.revoked ? "Revoked" : s.paused ? "Paused" : blocked ? "Blocked" : "Active";
  const recent = logs.map(activityRow).filter((r): r is ActivityRow => r !== null).reverse();

  return (
    <div className="shell dash">
      <section className="dash-head">
        <h1 className="sr-only">Treasury</h1>
        <span className={`dash-status dash-status--${status.toLowerCase()}`}>{status}</span>
        {isDemo && <span className="dash-status">Demo</span>}
        <a className="fine mono" href={net.hasExplorer ? addressUrl(treasury) : undefined} target="_blank" rel="noreferrer">
          {short(treasury)}
        </a>
        {isDemo && (
          <Link className="btn small dash-head-cta" href="/create">
            Create your own
          </Link>
        )}
      </section>

      {s && isOwner && !isDemo && <Checklist balance={s.balance} payees={payees.length} payouts={payoutCount} drills={drillCount} />}
      {error && <div className="notice bad">Couldn&apos;t read the treasury: {error.message}</div>}

      {s && (
        <>
          <div className="stats dash-stats">
            <div className="stat">
              <div className="stat-label">Balance</div>
              <div className="stat-value">{usd(s.balance, token.decimals)}</div>
              <div className="stat-sub">{token.symbol}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Available today</div>
              <div className="stat-value">{usd(s.availableToday, token.decimals)}</div>
              <div className="stat-sub">of {usd(s.dailyCap, token.decimals)}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Per payout</div>
              <div className="stat-value">{usd(s.perPayoutCap, token.decimals)}</div>
              <div className="stat-sub">max</div>
            </div>
            <div className="stat">
              <div className="stat-label">One-time keys</div>
              <div className="stat-value">{usableLeaves(s)}</div>
              <Leaves nextLeaf={s.nextLeaf} />
            </div>
            <div className="stat">
              <div className="stat-label">Expires</div>
              <div className="stat-value">{new Date(Number(s.expiresAt) * 1000).toISOString().slice(0, 10)}</div>
            </div>
          </div>

          <div className="dash-main">
            <div className="card dash-card">
              <div className="dash-card-head">
                <h2>Payees <span className="fine mono">{payees.length}</span></h2>
                <Link href="/setup" className="fine">Add</Link>
              </div>
              <ul className="lines dash-list">
                {payees.map((p) => (
                  <li key={p} className="line mono">
                    <span title={p}>{short(p, 8, 6)}</span>
                    <Link href={`/payouts?payee=${p}`} aria-label={`Pay ${p}`}>Pay</Link>
                  </li>
                ))}
                {!events.isLoading && payees.length === 0 && <li className="line fine">None yet</li>}
              </ul>
            </div>

            <div className="card dash-card">
              <div className="dash-card-head">
                <h2>Activity <span className="fine mono">{recent.length}</span></h2>
                <Link href="/activity" className="fine">All</Link>
              </div>
              <ul className="lines dash-list">
                {recent.map((r) => (
                  <li key={`${r.tx}-${r.label}`} className="line">
                    <span>{r.label}</span>
                    <span className="mono">
                      {r.amount !== undefined ? usd(r.amount, token.decimals) : ""}{" "}
                      {net.hasExplorer && (
                        <a href={txUrl(r.tx)} target="_blank" rel="noreferrer" aria-label={`${r.label} on the explorer`}>↗</a>
                      )}
                    </span>
                  </li>
                ))}
                {!events.isLoading && recent.length === 0 && <li className="line fine">None yet</li>}
              </ul>
            </div>

            <div className="card dash-card">
              <div className="dash-card-head">
                <h2>Controls</h2>
                <span className="fine mono">wallet {walletBal.data !== undefined ? usd(walletBal.data, token.decimals) : "—"}</span>
              </div>
              <label className="field">
                <span className="stat-label">Amount · {token.symbol}</span>
                <input inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
              </label>
              <div className="dash-actions">
                <button className="btn small" disabled={!onChain || Boolean(busy)} onClick={() => run("deposit")}>
                  {busy === "deposit" ? "Depositing…" : "Deposit"}
                </button>
                <button className="btn small secondary" disabled={!onChain || !isOwner || Boolean(busy)} onClick={() => run("withdraw")}>
                  {busy === "withdraw" ? "Withdrawing…" : "Withdraw"}
                </button>
                {s.paused ? (
                  <button className="btn small secondary" disabled={!onChain || !isOwner || Boolean(busy) || s.revoked} onClick={() => run("unpause")}>
                    {busy === "unpause" ? "Resuming…" : "Unpause"}
                  </button>
                ) : (
                  <button className="btn small warn" disabled={!onChain || !isOwner || Boolean(busy) || s.revoked} onClick={() => run("pause")}>
                    {busy === "pause" ? "Pausing…" : "Pause"}
                  </button>
                )}
                <button className="btn small ghost" disabled={!onChain || !isOwner || Boolean(busy) || s.revoked} onClick={() => run("revoke")}>
                  {busy === "revoke" ? "Revoking…" : "Revoke"}
                </button>
              </div>
              {blocked && <div className="notice warn">{blocked}</div>}
              {msg && (
                <div className={`notice ${msg.kind}`} role={msg.kind === "bad" ? "alert" : "status"}>
                  <span>{msg.text}</span>
                  {msg.hash && <TxLink hash={msg.hash} />}
                </div>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

interface ActivityRow { label: string; amount?: bigint; tx: Hash }

function activityRow(l: TreasuryLog): ActivityRow | null {
  const tx = l.transactionHash;
  switch (l.eventName) {
    case "PayoutExecuted": return { label: "Payout", amount: l.args.amount, tx };
    case "Deposited": return { label: "Deposit", amount: l.args.amount, tx };
    case "Withdrawn": return { label: "Withdraw", amount: l.args.amount, tx };
    case "PayeeSet": return { label: l.args.allowed ? "Payee added" : "Payee removed", tx };
    case "LimitsSet": return { label: "Limits changed", tx };
    case "RootRotated": return { label: l.args.treeCount === 0 ? "Keys installed" : "Keys rotated", tx };
    case "Paused": return { label: l.args.paused ? "Paused" : "Unpaused", tx };
    case "Revoked": return { label: "Revoked", amount: l.args.returned, tx };
    default: return null;
  }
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
        <b>Setup</b>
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
