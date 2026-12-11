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
import { useNetwork } from "@/lib/network";
import { blockedReason, usableLeaves, useTreasury } from "@/lib/treasury";

type OwnerAction = "deposit" | "pause" | "unpause" | "withdraw" | "revoke";

export default function TreasuryPage() {
  const { net } = useNetwork();
  const config = useConfig();
  const { address, isConnected, chainId } = useAccount();
  const onChain = isConnected && chainId === net.chain.id;
  const { address: treasury, state: s, refetch, error } = useTreasury();
  const events = useTreasuryEvents();
  const payees = payeesFrom(events.data?.logs);
  const token = useToken();
  const isOwner = Boolean(s && address && s.owner.toLowerCase() === address.toLowerCase());

  const [amount, setAmount] = useState("50");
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
      <main className="shell">
        <div className="card empty">
          No treasury configured for {net.label}. Deploy one (<code>make keygen && make deploy-aevum</code>) and set{" "}
          <code>NEXT_PUBLIC_TREASURY_{net.key.toUpperCase()}</code> in <code>web/.env.local</code>.
        </div>
      </main>
    );
  }

  const blocked = s ? blockedReason(s) : null;
  const status = !s ? "…" : s.revoked ? "Revoked" : s.paused ? "Paused" : blocked ? "Blocked" : "Active";

  return (
    <main className="shell">
      <section className="page-head">
        <div>
          <p className="eyebrow">Treasury · {net.label}</p>
          <h1>Payouts a stolen key can&apos;t drain</h1>
          <p className="lede">
            Every payout from this tUSD8 treasury needs the owner&apos;s wallet signature <strong>and</strong> a one-time, hash-based
            signature that a quantum computer can&apos;t forge. <Link href="/drill">See it stop a Q-Day attack →</Link>
          </p>
        </div>
        <div className="score">
          <span className="score-num">{status}</span>
          <a className="fine mono" href={net.hasExplorer ? addressUrl(treasury) : undefined} target="_blank" rel="noreferrer">
            {short(treasury)}
          </a>
        </div>
      </section>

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
              <div className="stat-sub">of {usd(s.dailyCap, token.decimals)} daily cap · resets 00:00 UTC</div>
            </div>
            <div className="stat">
              <div className="stat-label">Per-payout cap</div>
              <div className="stat-value">{usd(s.perPayoutCap, token.decimals)}</div>
              <div className="stat-sub">{token.symbol}</div>
            </div>
            <div className="stat">
              <div className="stat-label">Policy expires</div>
              <div className="stat-value" style={{ fontSize: 16 }}>{dateTime(s.expiresAt)}</div>
              <div className="stat-sub">no payouts after this</div>
            </div>
            <div className="stat">
              <div className="stat-label">One-time keys</div>
              <div className="stat-value">{usableLeaves(s)} left</div>
              <Leaves nextLeaf={s.nextLeaf} />
              <div className="stat-sub">tree #{s.treeCount + 1} · last key reserved for rotation</div>
            </div>
          </div>

          {blocked && <div className="notice warn">{blocked}</div>}

          <div className="grid-2">
            <div className="card">
              <h2>Allowlisted payees</h2>
              <p className="sub">Payouts can only go here. Adding a payee needs hybrid approval on <Link href="/setup">Keys &amp; policy</Link>.</p>
              {events.isLoading ? (
                <p className="fine">Reading events…</p>
              ) : payees.length === 0 ? (
                <p className="fine">No payees yet.</p>
              ) : (
                <ul className="lines" style={{ listStyle: "none", padding: 0 }}>
                  {payees.map((p) => (
                    <li key={p} className="line mono">
                      <span>{p}</span>
                      <Link href={`/payouts?payee=${p}`}>Pay</Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="card stack">
              <div>
                <h2>Owner controls</h2>
                <p className="sub">
                  Plain wallet transactions. They can only stop payouts or send funds back to the owner, so a stolen key gains nothing from them.
                  {!isOwner && " Connect the owner wallet to use them; anyone can deposit."}
                </p>
              </div>
              <label className="field">
                Amount ({token.symbol}) · wallet balance {walletBal.data !== undefined ? usd(walletBal.data, token.decimals) : "—"}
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
              {!isConnected && <p className="fine">Connect a wallet to deposit or use the owner controls.</p>}
              {msg && (
                <div className={`notice ${msg.kind}`} role={msg.kind === "bad" ? "alert" : "status"}>
                  <span>{msg.text}</span>
                  {msg.hash && <TxLink hash={msg.hash} />}
                </div>
              )}
              <dl className="kv" style={{ fontSize: 13 }}>
                <dt>Owner</dt>
                <dd className="mono">{short(s.owner, 10, 8)}</dd>
                <dt>Key tree root</dt>
                <dd className="mono">{short(s.merkleRoot, 10, 8)}</dd>
                <dt>Approvals used</dt>
                <dd>{s.nonce.toString()}</dd>
              </dl>
            </div>
          </div>
        </section>
      )}
    </main>
  );
}
