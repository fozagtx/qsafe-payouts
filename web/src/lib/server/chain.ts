import { MAX_LOG_RANGE, treasuryAbi } from "@aevum-kit/aevum";
import { createPublicClient, decodeFunctionData, http, parseEventLogs, type Address, type Hex } from "viem";
import { defaultNetwork } from "@/lib/env";

export interface LandingRow {
  kind: "payout" | "deposit" | "payee" | "rotation" | "limits" | "pause";
  label: string;
  amount?: bigint;
  who?: Address;
  leaf?: number;
  block: bigint;
  tx: Hex;
}

export interface LandingData {
  /** True only when the figures were read from the real QDay Aevum testnet. Local forks never count. */
  live: boolean;
  network: string;
  chainId: number;
  treasury?: Address;
  hasExplorer: boolean;
  balance: bigint;
  payouts: number;
  paidOut: bigint;
  keysUsed: number;
  payees: number;
  perPayoutCap: bigint;
  dailyCap: bigint;
  expiresAt: bigint;
  rows: LandingRow[];
  /** The newest real payout, read from its event. */
  lastPayout?: LandingRow;
  /** A real attack transaction on this treasury: mined, reverted, read back from the chain. */
  attack?: { tx: Hex; block: bigint; amount: bigint; reverted: boolean };
}

/** Attack-drill transactions sent to the demo treasury on Aevum. Reverted transactions emit no events, so they are listed here and their receipts are read live. */
const ATTACK_TXS: Record<number, Hex[]> = {
  44005: ["0xf8d56c8fce1a276c28c571cd1136155e40976bc5412618ee1c3a663ec781fd04"],
};

async function readAttack(client: ReturnType<typeof createPublicClient>, chainId: number, treasury: Address) {
  const hash = ATTACK_TXS[chainId]?.[0];
  if (!hash) return undefined;
  const [tx, receipt] = await Promise.all([client.getTransaction({ hash }), client.getTransactionReceipt({ hash })]);
  if (tx.to?.toLowerCase() !== treasury.toLowerCase()) return undefined;
  const { functionName, args } = decodeFunctionData({ abi: treasuryAbi, data: tx.input });
  if (functionName !== "executePayout") return undefined;
  return { tx: hash, block: receipt.blockNumber, amount: args[0].amount, reverted: receipt.status === "reverted" };
}

/** Live figures for the landing page, read from the default network's treasury. Never throws. */
export async function landingData(): Promise<LandingData> {
  const net = defaultNetwork;
  const empty: LandingData = {
    live: false,
    network: net.chain.name, chainId: net.chain.id, treasury: net.treasury, hasExplorer: net.hasExplorer,
    balance: 0n, payouts: 0, paidOut: 0n, keysUsed: 0, payees: 0, perPayoutCap: 0n, dailyCap: 0n, expiresAt: 0n, rows: [],
  };
  // Numbers from a local fork are test runs on this machine, not public data: never show them on the landing page.
  if (net.key !== "aevum" || !net.treasury) return empty;
  try {
    const client = createPublicClient({ chain: net.chain, transport: http(undefined, { timeout: 8_000 }) });
    const address = net.treasury;
    const [balance, perPayoutCap, dailyCap, expiresAt, head, attack] = await Promise.all([
      client.readContract({ address, abi: treasuryAbi, functionName: "balance" }),
      client.readContract({ address, abi: treasuryAbi, functionName: "perPayoutCap" }),
      client.readContract({ address, abi: treasuryAbi, functionName: "dailyCap" }),
      client.readContract({ address, abi: treasuryAbi, functionName: "expiresAt" }),
      client.getBlockNumber(),
      readAttack(client, net.chain.id, address).catch(() => undefined),
    ]);
    const floor = head > 20_000n ? head - 20_000n : 0n;
    const from = net.deployBlock && net.deployBlock > floor ? net.deployBlock : floor;
    const ranges: [bigint, bigint][] = [];
    for (let s = from; s <= head; s += MAX_LOG_RANGE) ranges.push([s, s + MAX_LOG_RANGE - 1n > head ? head : s + MAX_LOG_RANGE - 1n]);
    const raw = (await Promise.all(ranges.map(([a, b]) => client.getLogs({ address, fromBlock: a, toBlock: b })))).flat();
    const logs = parseEventLogs({ abi: treasuryAbi, logs: raw });

    const allowed = new Map<string, boolean>();
    const rows: LandingRow[] = [];
    let payouts = 0;
    let paidOut = 0n;
    let keysUsed = 0;
    for (const l of logs) {
      const base = { block: l.blockNumber, tx: l.transactionHash };
      switch (l.eventName) {
        case "PayoutExecuted":
          payouts++;
          paidOut += l.args.amount;
          rows.push({ ...base, kind: "payout", label: "Hybrid payout", amount: l.args.amount, who: l.args.payee, leaf: l.args.leafIndex });
          break;
        case "LeafUsed":
          keysUsed++;
          break;
        case "Deposited":
          rows.push({ ...base, kind: "deposit", label: "Deposit", amount: l.args.amount, who: l.args.from });
          break;
        case "PayeeSet":
          allowed.set(l.args.payee.toLowerCase(), l.args.allowed);
          rows.push({ ...base, kind: "payee", label: l.args.allowed ? "Payee added" : "Payee removed", who: l.args.payee });
          break;
        case "RootRotated":
          rows.push({ ...base, kind: "rotation", label: l.args.treeCount === 0 ? "Key tree installed" : "Keys rotated" });
          break;
        case "LimitsSet":
          rows.push({ ...base, kind: "limits", label: "Policy set", amount: l.args.perPayoutCap });
          break;
        case "Paused":
          rows.push({ ...base, kind: "pause", label: l.args.paused ? "Paused" : "Unpaused" });
          break;
      }
    }
    return {
      ...empty, live: true, balance, perPayoutCap, dailyCap, expiresAt: BigInt(expiresAt), payouts, paidOut, keysUsed, attack,
      payees: [...allowed.values()].filter(Boolean).length,
      rows: rows.reverse(),
      lastPayout: [...rows].find((r) => r.kind === "payout"),
    };
  } catch (e) {
    console.error("[landing] couldn't read the treasury", e);
    return empty;
  }
}
