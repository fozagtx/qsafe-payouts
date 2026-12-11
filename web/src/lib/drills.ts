"use client";

import type { Address, Hash } from "viem";

export interface AttackResult {
  hash: Hash;
  status: "success" | "reverted";
  blockNumber: string;
  reason: string;
  message: string;
  amount: string;
  ecdsaSigner: Address;
  leafIndex: number;
  /** Treasury balance (raw token units) read before sending and after the block. Proof nothing moved. */
  balanceBefore?: string;
  balanceAfter?: string;
}

const drillsKey = (chainId: number, treasury: string) => `qsafe:drills:${chainId}:${treasury.toLowerCase()}`;

/** Reverted drill transactions emit no events, so this browser keeps their hashes for the Activity page. */
export function loadDrills(chainId: number, treasury: string): (AttackResult & { at: number })[] {
  try {
    return JSON.parse(localStorage.getItem(drillsKey(chainId, treasury)) ?? "[]");
  } catch {
    return [];
  }
}

export function saveDrill(chainId: number, treasury: string, r: AttackResult) {
  localStorage.setItem(drillsKey(chainId, treasury), JSON.stringify([{ ...r, at: Date.now() }, ...loadDrills(chainId, treasury)].slice(0, 50)));
}
