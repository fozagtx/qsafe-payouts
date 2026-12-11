"use client";

import { MAX_LOG_RANGE, treasuryAbi } from "@aevum-kit/aevum";
import { useQuery } from "@tanstack/react-query";
import { parseEventLogs, type Address, type PublicClient } from "viem";
import { usePublicClient } from "wagmi";
import { useNetwork } from "./network";

export type TreasuryLog = ReturnType<typeof parseEventLogs<typeof treasuryAbi>>[number];

/** Without NEXT_PUBLIC_DEPLOY_BLOCK_* the scan covers this many recent blocks. */
const FALLBACK_WINDOW = 20_000n;

/**
 * Every QSafeTreasury event since the deploy block, oldest first. Aevum serves at most 1,000 blocks
 * per eth_getLogs call, so the range is read in chunks (like the kit's getLogsChunked), all events at once.
 */
export function useTreasuryEvents() {
  const { net } = useNetwork();
  const client = usePublicClient({ chainId: net.chain.id }) as PublicClient | undefined;
  const address = net.treasury;
  return useQuery({
    queryKey: ["treasury-events", net.chain.id, address],
    enabled: Boolean(client && address),
    refetchInterval: 15_000,
    queryFn: async () => {
      const head = await client!.getBlockNumber();
      const from = net.deployBlock ?? (head > FALLBACK_WINDOW ? head - FALLBACK_WINDOW : 0n);
      const raw = [];
      for (let start = from; start <= head; start += MAX_LOG_RANGE) {
        const stop = start + MAX_LOG_RANGE - 1n > head ? head : start + MAX_LOG_RANGE - 1n;
        raw.push(...(await client!.getLogs({ address: address as Address, fromBlock: start, toBlock: stop })));
      }
      return { from, head, logs: parseEventLogs({ abi: treasuryAbi, logs: raw }) };
    },
  });
}

/** Current allowlist, replayed from PayeeSet events. */
export function payeesFrom(logs: TreasuryLog[] | undefined): Address[] {
  const set = new Map<string, Address>();
  for (const l of logs ?? []) {
    if (l.eventName !== "PayeeSet") continue;
    if (l.args.allowed) set.set(l.args.payee.toLowerCase(), l.args.payee);
    else set.delete(l.args.payee.toLowerCase());
  }
  return [...set.values()];
}
