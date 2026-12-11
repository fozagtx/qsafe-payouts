"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { isHex } from "viem";
import { useBlock } from "wagmi";
import { TxLink } from "@/components/TxLink";
import { useToken } from "@/components/useToken";
import { useTreasuryEvents } from "@/lib/events";
import { dateTime, idLabel, short, usd } from "@/lib/format";
import { useNetwork } from "@/lib/network";

export default function ReceiptPage() {
  const { net } = useNetwork();
  const { payoutId } = useParams<{ payoutId: string }>();
  const valid = isHex(payoutId) && payoutId.length === 66;
  const events = useTreasuryEvents();
  const token = useToken();
  const [memo, setMemo] = useState<string | null>(null);

  const log = events.data?.logs.find((l) => l.eventName === "PayoutExecuted" && l.args.payoutId.toLowerCase() === payoutId.toLowerCase());
  const leaf = events.data?.logs.find((l) => l.eventName === "LeafUsed" && l.transactionHash === log?.transactionHash);
  const block = useBlock({ blockNumber: log?.blockNumber ?? undefined, chainId: net.chain.id, query: { enabled: Boolean(log) } });

  useEffect(() => {
    if (valid) setMemo(localStorage.getItem(`qsafe:memo:${payoutId}`));
  }, [payoutId, valid]);

  return (
    <main className="shell" style={{ maxWidth: 720 }}>
      <div className="page-head">
        <div>
          <p className="eyebrow">Receipt</p>
          <h1>Payout {valid ? idLabel(payoutId) : ""}</h1>
        </div>
      </div>
      {!valid ? (
        <div className="card empty">That isn&apos;t a payout id.</div>
      ) : events.isLoading ? (
        <div className="card empty">Reading the treasury&apos;s events…</div>
      ) : !log || log.eventName !== "PayoutExecuted" ? (
        <div className="card empty">
          No payout with this id on {net.label} yet. If you just submitted it, give it a few seconds. <Link href="/activity">Activity</Link>
        </div>
      ) : (
        <section className="card stack">
          <div className="notice good">
            <span className="headline good">
              Paid {usd(log.args.amount, token.decimals)} {token.symbol}
            </span>
            <span>Approved by the owner&apos;s wallet and one-time key #{log.args.leafIndex}, both checked on-chain.</span>
          </div>
          <dl className="kv">
            <dt>Payee</dt>
            <dd className="mono">{log.args.payee}</dd>
            {memo && (
              <>
                <dt>Memo</dt>
                <dd>{memo}</dd>
              </>
            )}
            <dt>When</dt>
            <dd>{block.data ? dateTime(block.data.timestamp) : "…"}</dd>
            <dt>Block</dt>
            <dd>{log.blockNumber?.toString()}</dd>
            <dt>One-time key</dt>
            <dd>
              #{log.args.leafIndex}
              {leaf?.eventName === "LeafUsed" ? ` of tree #${leaf.args.treeCount + 1}` : ""}
            </dd>
            {leaf?.eventName === "LeafUsed" && (
              <>
                <dt>Signed digest</dt>
                <dd className="hash">{leaf.args.digest}</dd>
              </>
            )}
            <dt>Submitted by</dt>
            <dd className="mono">{short(log.args.submitter, 10, 8)} (relayer)</dd>
            <dt>Payout id</dt>
            <dd className="hash">{payoutId}</dd>
            <dt>Transaction</dt>
            <dd>{log.transactionHash && <TxLink hash={log.transactionHash} full />}</dd>
          </dl>
          {memo && <p className="fine">The memo is kept in this browser only; it is not on-chain.</p>}
        </section>
      )}
    </main>
  );
}
