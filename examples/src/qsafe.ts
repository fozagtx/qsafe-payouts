/**
 * Shared helpers for the QSafe scripts: the key file, hybrid signing and the leaf-reuse guard.
 *
 * The key file (examples/keys/qsafe-keys.json, git-ignored) uses the same format as the web app's
 * "Download seed backup", so a file made here can be loaded on the Setup page and vice versa.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Address, Hex, PublicClient } from "viem";
import type { PrivateKeyAccount } from "viem/accounts";
import { treasuryAbi } from "@aevum-kit/aevum";
import {
  payoutDigest, payoutTypedData, policyDigest, policyTypedData, signWithLeaf, treeFromSeeds,
  wotsArg, type KeyTree, type Payout, type Policy, type WotsSig,
} from "@qsafe/hashsig";

export const KEY_FILE = process.env.KEY_FILE
  ? resolve(process.env.KEY_FILE)
  : resolve(dirname(fileURLToPath(import.meta.url)), "../keys/qsafe-keys.json");

export interface SeedBackup {
  version: 1;
  trees: { masterSeed: Hex; pubSeed: Hex; root: Hex }[];
  /** `${root}:${leaf}` -> digest that leaf signed. A leaf must never sign two digests. */
  signed: Record<string, Hex>;
}

export function loadKeys(): SeedBackup {
  if (!existsSync(KEY_FILE)) return { version: 1, trees: [], signed: {} };
  return JSON.parse(readFileSync(KEY_FILE, "utf8")) as SeedBackup;
}

export function saveKeys(k: SeedBackup) {
  mkdirSync(dirname(KEY_FILE), { recursive: true });
  writeFileSync(KEY_FILE, JSON.stringify(k, null, 2) + "\n", { mode: 0o600 });
}

/** The key tree whose root is live on the treasury now. */
export async function liveTree(client: PublicClient, treasury: Address) {
  const [root, nextLeaf, nonce] = await Promise.all([
    client.readContract({ address: treasury, abi: treasuryAbi, functionName: "merkleRoot" }),
    client.readContract({ address: treasury, abi: treasuryAbi, functionName: "nextLeaf" }),
    client.readContract({ address: treasury, abi: treasuryAbi, functionName: "nonce" }),
  ]);
  const keys = loadKeys();
  const entry = keys.trees.find((t) => t.root.toLowerCase() === root.toLowerCase());
  if (!entry) throw new Error(`No key tree in ${KEY_FILE} matches the treasury root ${root}.`);
  return { keys, tree: treeFromSeeds(entry.masterSeed, entry.pubSeed), nextLeaf: Number(nextLeaf), nonce };
}

/** WOTS+ signs `digest` with `leaf`, refusing to sign a second, different digest with the same leaf. */
export function wotsSign(keys: SeedBackup, tree: KeyTree, digest: Hex, leaf: number): WotsSig {
  const slot = `${tree.root}:${leaf}`;
  const prev = keys.signed[slot];
  if (prev && prev.toLowerCase() !== digest.toLowerCase()) {
    throw new Error(
      `Leaf ${leaf} already signed a different message (${prev}). Signing again would weaken it. ` +
        `Resubmit that payout, or rotate to a new key tree.`,
    );
  }
  keys.signed[slot] = digest;
  saveKeys(keys);
  return signWithLeaf(tree, digest, leaf);
}

export async function signPayoutHybrid(
  client: PublicClient, owner: PrivateKeyAccount, treasury: Address, payout: Omit<Payout, "nonce">,
) {
  const chainId = await client.getChainId();
  const { keys, tree, nextLeaf, nonce } = await liveTree(client, treasury);
  const p: Payout = { ...payout, nonce };
  const ecdsaSig = await owner.signTypedData(payoutTypedData(chainId, treasury, p));
  const wots = wotsSign(keys, tree, payoutDigest(chainId, treasury, p), nextLeaf);
  return { payout: p, ecdsaSig, wots };
}

export async function signPolicyHybrid(
  client: PublicClient, owner: PrivateKeyAccount, treasury: Address, action: Hex, data: Hex, deadline: bigint,
) {
  const chainId = await client.getChainId();
  const { keys, tree, nextLeaf, nonce } = await liveTree(client, treasury);
  const policy: Policy = { action, data, nonce, deadline };
  const ecdsaSig = await owner.signTypedData(policyTypedData(chainId, treasury, policy));
  const q = wotsSign(keys, tree, policyDigest(chainId, treasury, policy), nextLeaf);
  return { nonce, deadline, ecdsaSig, q };
}

export { wotsArg };

export const inSeconds = (s: number) => BigInt(Math.floor(Date.now() / 1000) + s);
