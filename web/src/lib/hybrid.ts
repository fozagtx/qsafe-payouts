"use client";

import {
  payoutDigest, payoutTypedData, policyDigest, policyTypedData, type Payout, type WotsSig,
} from "@qsafe/hashsig";
import type { Address, Hash, Hex } from "viem";
import type { Config } from "wagmi";
import { signTypedData } from "wagmi/actions";
import { loadKeys, treeFor, wotsSign } from "./keystore";
import type { TreasuryState } from "./treasury";

/** What /api/relay accepts. Amounts and other uint values travel as decimal strings. */
export type RelayRequest =
  | { action: "executePayout"; chainId: number; payout: Record<keyof Payout, string>; ecdsaSig: Hex; wots: WotsSig }
  | { action: "setPayee"; chainId: number; payee: Address; allowed: boolean; auth: AuthJson }
  | { action: "setLimits"; chainId: number; perPayoutCap: string; dailyCap: string; expiresAt: string; auth: AuthJson }
  | { action: "rotateRoot"; chainId: number; newRoot: Hex; newPubSeed: Hex; auth: AuthJson };

export interface AuthJson {
  nonce: string;
  deadline: string;
  ecdsaSig: Hex;
  q: WotsSig;
}

export const inSeconds = (s: number) => BigInt(Math.floor(Date.now() / 1000) + s);

function liveTree(chainId: number, treasury: Address, s: TreasuryState) {
  const kt = treeFor(loadKeys(chainId, treasury), s.merkleRoot);
  if (!kt) {
    throw new Error("This browser doesn't hold the one-time keys for this treasury. Load your seed backup on the Setup page.");
  }
  return kt;
}

/** Step 1: the wallet signs the EIP-712 Payout (ECDSA). */
export async function signPayoutEcdsa(config: Config, account: Address, chainId: number, treasury: Address, p: Payout) {
  return signTypedData(config, { account, ...payoutTypedData(chainId, treasury, p) });
}

/** Step 2: the next unused one-time key signs the same digest (WOTS+), with its Merkle proof. */
export function signPayoutWots(chainId: number, treasury: Address, s: TreasuryState, p: Payout): WotsSig {
  return wotsSign(chainId, treasury, liveTree(chainId, treasury, s), payoutDigest(chainId, treasury, p), s.nextLeaf);
}

/** Both signatures for a policy change or rotation. */
export async function signPolicy(
  config: Config, account: Address, chainId: number, treasury: Address, s: TreasuryState, action: Hex, data: Hex,
): Promise<AuthJson> {
  const kt = liveTree(chainId, treasury, s);
  const policy = { action, data, nonce: s.nonce, deadline: inSeconds(3600) };
  const ecdsaSig = await signTypedData(config, { account, ...policyTypedData(chainId, treasury, policy) });
  const q = wotsSign(chainId, treasury, kt, policyDigest(chainId, treasury, policy), s.nextLeaf);
  return { nonce: policy.nonce.toString(), deadline: policy.deadline.toString(), ecdsaSig, q };
}

export const payoutJson = (p: Payout): Record<keyof Payout, string> => ({
  payoutId: p.payoutId,
  payee: p.payee,
  amount: p.amount.toString(),
  nonce: p.nonce.toString(),
  deadline: p.deadline.toString(),
});

// A signed request that hasn't reached the chain yet. Kept so a failed submit can be retried with
// the SAME one-time signature instead of signing a new message with the same leaf.
const pendingKey = (chainId: number, treasury: Address) => `qsafe:pending:${chainId}:${treasury.toLowerCase()}`;

export function savePending(req: RelayRequest, treasury: Address) {
  localStorage.setItem(pendingKey(req.chainId, treasury), JSON.stringify(req));
}

export function loadPending(chainId: number, treasury: Address): RelayRequest | null {
  try {
    const raw = localStorage.getItem(pendingKey(chainId, treasury));
    return raw ? (JSON.parse(raw) as RelayRequest) : null;
  } catch {
    return null;
  }
}

export function clearPending(chainId: number, treasury: Address) {
  localStorage.removeItem(pendingKey(chainId, treasury));
}

/** The leaf a pending request signs with. */
export function pendingLeaf(req: RelayRequest): number {
  return req.action === "executePayout" ? req.wots.leafIndex : req.auth.q.leafIndex;
}

/** Hands a signed request to the relayer, which simulates it and pays the gas. */
export async function relay(req: RelayRequest, treasury: Address): Promise<Hash> {
  const res = await fetch("/api/relay", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...req, treasury }),
  });
  const data = (await res.json()) as { hash?: Hash; error?: string };
  if (!res.ok || !data.hash) throw new Error(data.error ?? "The relayer didn't accept the request.");
  return data.hash;
}
