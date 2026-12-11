"use client";

import { treasuryAbi } from "@aevum-kit/aevum";
import type { Address, Hex } from "viem";
import { useReadContracts } from "wagmi";
import { useNetwork } from "./network";

const FIELDS = [
  "owner", "balance", "perPayoutCap", "dailyCap", "availableToday", "expiresAt", "paused", "revoked",
  "nextLeaf", "remainingLeaves", "treeCount", "nonce", "merkleRoot", "pubSeed",
] as const;

export interface TreasuryState {
  owner: Address;
  balance: bigint;
  perPayoutCap: bigint;
  dailyCap: bigint;
  availableToday: bigint;
  expiresAt: bigint;
  paused: boolean;
  revoked: boolean;
  nextLeaf: number;
  remainingLeaves: number;
  treeCount: number;
  nonce: bigint;
  merkleRoot: Hex;
  pubSeed: Hex;
}

/** Leaves a payout or policy change may use: the last leaf of each tree is kept for rotation. */
export const usableLeaves = (s: TreasuryState) => Math.max(0, s.remainingLeaves - 1);

/** Live treasury state, polled every 6 seconds (Aevum has no WebSocket RPC). */
export function useTreasury() {
  const { net } = useNetwork();
  const address = net.treasury;
  const q = useReadContracts({
    contracts: address ? FIELDS.map((functionName) => ({ address, abi: treasuryAbi, functionName, chainId: net.chain.id })) : [],
    query: { enabled: Boolean(address), refetchInterval: 6_000 },
  });
  let state: TreasuryState | undefined;
  if (q.data && q.data.every((r) => r.status === "success")) {
    const v = Object.fromEntries(FIELDS.map((f, i) => [f, q.data![i].result])) as Record<(typeof FIELDS)[number], unknown>;
    state = {
      ...(v as unknown as TreasuryState),
      expiresAt: BigInt(v.expiresAt as bigint),
      nextLeaf: Number(v.nextLeaf),
      remainingLeaves: Number(v.remainingLeaves),
      treeCount: Number(v.treeCount),
    };
  }
  return { address, state, refetch: q.refetch, isLoading: q.isLoading, error: q.error };
}

/** Why payouts can't run right now, in plain words, or null if they can. */
export function blockedReason(s: TreasuryState): string | null {
  if (s.revoked) return "The treasury is revoked. Payouts are off for good.";
  if (s.paused) return "Payouts are paused. The owner can unpause on the Treasury page.";
  if (BigInt(Math.floor(Date.now() / 1000)) > s.expiresAt) return "The payout policy has expired. Extend it with hybrid approval on Setup.";
  if (usableLeaves(s) === 0) return "No one-time keys left. Rotate to a new key tree on Setup.";
  return null;
}
