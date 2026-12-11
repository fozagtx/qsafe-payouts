"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { TxLink } from "@/components/TxLink";
import { useToken } from "@/components/useToken";
import { loadDrills, type AttackResult } from "@/lib/drills";
import { useTreasuryEvents, type TreasuryLog } from "@/lib/events";
import { idLabel, short, usd } from "@/lib/format";
import { useNetwork } from "@/lib/network";

interface Row {
  key: string;
  block: bigint;
  kind: "good" | "bad" | "warn" | "info";
  label: string;
  detail: React.ReactNode;
  hash?: string;
}

function describe(l: TreasuryLog, sym: string): Omit<Row, "key" | "block" | "hash"> | null {
  switch (l.eventName) {
    case "PayoutExecuted":
      return {
        kind: "good",
        label: "Payout",
        detail: (
          <>
            {usd(l.args.amount)} {sym} to <span className="mono">{short(l.args.payee)}</span> · key #{l.args.leafIndex} ·{" "}
            <Link href={`/receipts/${l.args.payoutId}?tx=${l.transactionHash}`}>{idLabel(l.args.payoutId)}</Link>
          </>
        ),
      };
    case "LeafUsed":
      return { kind: "info", label: "One-time key used", detail: <>Key #{l.args.leafIndex} of tree #{l.args.treeCount + 1}</> };
    case "Deposited":
      return { kind: "good", label: "Deposit", detail: <>{usd(l.args.amount)} {sym} from <span className="mono">{short(l.args.from)}</span></> };
    case "PayeeSet":
      return { kind: "warn", label: l.args.allowed ? "Payee added" : "Payee removed", detail: <span className="mono">{l.args.payee}</span> };
    case "LimitsSet":
      return {
        kind: "warn",
        label: "Policy set",
        detail: <>Cap {usd(l.args.perPayoutCap)} / payout, {usd(l.args.dailyCap)} / day, expires {new Date(Number(l.args.expiresAt) * 1000).toLocaleDateString()}</>,
      };
    case "RootRotated":
      return { kind: "warn", label: l.args.treeCount === 0 ? "Key tree installed" : "Keys rotated", detail: <span className="mono">root {short(l.args.newRoot, 10, 8)}</span> };
    case "Paused":
      return { kind: l.args.paused ? "bad" : "good", label: l.args.paused ? "Paused" : "Unpaused", detail: "Owner kill switch" };
    case "Revoked":
      return { kind: "bad", label: "Revoked", detail: <>{usd(l.args.returned)} {sym} returned to the owner</> };
    case "Withdrawn":
      return { kind: "info", label: "Withdrawn", detail: <>{usd(l.args.amount)} {sym} to the owner</> };
    default:
      return null;
  }
}

export default function ActivityPage() {
  const { net } = useNetwork();
  const events = useTreasuryEvents();
  const token = useToken();
  const [drills, setDrills] = useState<(AttackResult & { at: number })[]>([]);

  useEffect(() => {
    if (net.treasury) setDrills(loadDrills(net.chain.id, net.treasury));
  }, [net, events.dataUpdatedAt]);

  const rows: Row[] = [];
  for (const l of events.data?.logs ?? []) {
    const d = describe(l, token.symbol);
    if (d) rows.push({ ...d, key: `${l.transactionHash}-${l.logIndex}`, block: l.blockNumber ?? 0n, hash: l.transactionHash ?? undefined });
  }
  for (const d of drills) {
    rows.push({
      key: d.hash,
      block: BigInt(d.blockNumber),
      kind: "bad",
      label: d.status === "reverted" ? "Blocked drain" : "Drill",
      detail: <>Attack drill: payout of {usd(BigInt(d.amount))} {token.symbol} with only the wallet key reverted: <code>{d.reason}</code> (kept in this browser; reverts emit no events)</>,
      hash: d.hash,
    });
  }
  rows.sort((a, b) => (a.block === b.block ? 0 : a.block > b.block ? -1 : 1));

  return (
    <div className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">Audit trail</p>
          <h1>Activity</h1>
          <p className="lede">Payouts, deposits, key uses and blocked attempts, newest first.</p>
        </div>
        {events.data && (
          <div className="score">
            <span className="score-num">{rows.length}</span>
            <span className="fine">
              entries · blocks {events.data.from.toString()}–{events.data.head.toString()}
            </span>
          </div>
        )}
      </div>
      {!net.treasury ? (
        <div className="card empty">No treasury configured for {net.label}.</div>
      ) : (
        <section className="card flush">
          {events.isLoading && <p className="empty">Reading events in 1,000-block chunks…</p>}
          {events.error && <p className="empty">Couldn&apos;t read events: {(events.error as Error).message}</p>}
          {events.data && rows.length === 0 && <p className="empty">Nothing yet.</p>}
          {rows.length > 0 && (
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Event</th>
                    <th>Details</th>
                    <th className="right">Block</th>
                    <th>Tx</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.key}>
                      <td>
                        <span className={`status-pill ${r.kind}`}>{r.label}</span>
                      </td>
                      <td>{r.detail}</td>
                      <td className="right num">{r.block.toString()}</td>
                      <td>{r.hash && <TxLink hash={r.hash} />}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
