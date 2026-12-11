"use client";

import { txUrl } from "@aevum-kit/aevum";
import { useNetwork } from "@/lib/network";
import { short } from "@/lib/format";

/** A transaction hash, linked to the Aevum explorer when the app is on the real testnet. */
export function TxLink({ hash, full = false }: { hash: string; full?: boolean }) {
  const { net } = useNetwork();
  const label = full ? hash : short(hash, 10, 8);
  return net.hasExplorer ? (
    <a className="mono" href={txUrl(hash)} target="_blank" rel="noreferrer">
      {label} ↗
    </a>
  ) : (
    <span className="mono" title={hash}>
      {label}
    </span>
  );
}
