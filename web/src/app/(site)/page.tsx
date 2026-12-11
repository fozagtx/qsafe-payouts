import { addressUrl, txUrl } from "@aevum-kit/aevum";
import { Stage, type StageData } from "@/components/stage/Stage";
import { repoUrl } from "@/lib/env";
import { short, usd } from "@/lib/format";
import { landingData } from "@/lib/server/chain";

export const dynamic = "force-dynamic";

/** Landing page: one pinned stage driven by scroll. Every figure on it is read from QDay Aevum testnet. */
export default async function Landing() {
  const d = await landingData();
  const link = (tx: `0x${string}`) => (d.hasExplorer ? txUrl(tx) : undefined);
  const data: StageData = {
    live: d.live,
    network: d.network,
    treasuryUrl: d.live && d.treasury && d.hasExplorer ? addressUrl(d.treasury) : undefined,
    balance: usd(d.balance),
    payouts: d.payouts,
    paidOut: usd(d.paidOut),
    keysUsed: d.keysUsed,
    perPayoutCap: usd(d.perPayoutCap),
    dailyCap: usd(d.dailyCap),
    payees: d.payees,
    expires: d.expiresAt > 0n ? new Date(Number(d.expiresAt) * 1000).toISOString().slice(0, 10) : "",
    attack: d.attack && {
      amount: usd(d.attack.amount),
      block: d.attack.block.toString(),
      tx: short(d.attack.tx, 8, 6),
      url: link(d.attack.tx),
      reverted: d.attack.reverted,
    },
    lastPayout: d.lastPayout && {
      amount: usd(d.lastPayout.amount ?? 0n),
      to: d.lastPayout.who ? short(d.lastPayout.who) : "",
      leaf: d.lastPayout.leaf ?? 0,
      url: link(d.lastPayout.tx),
    },
    repo: repoUrl,
  };
  return <Stage d={data} />;
}
