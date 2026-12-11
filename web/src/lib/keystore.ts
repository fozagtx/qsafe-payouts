"use client";

import { generateTree, signWithLeaf, treeFromSeeds, type KeyTree, type WotsSig } from "@qsafe/hashsig";
import type { Address, Hex } from "viem";

/**
 * The owner's one-time WOTS+ keys, kept in this browser only.
 *
 * Stored per treasury in localStorage. The JSON backup has the same format as the CLI key file
 * (examples/keys/qsafe-keys.json), so either can be loaded into the other.
 *
 * The one rule that keeps WOTS+ safe: a leaf signs ONE message, ever. `wotsSign` records the digest
 * each leaf signed and refuses a second, different one. Retrying the same payout is fine.
 */
export interface SeedBackup {
  version: 1;
  trees: { masterSeed: Hex; pubSeed: Hex; root: Hex }[];
  /** `${root}:${leaf}` -> digest that leaf signed. */
  signed: Record<string, Hex>;
}

const PENDING = "qsafe:pending-tree";
const keyFor = (chainId: number, treasury: Address) => `qsafe:keys:${chainId}:${treasury.toLowerCase()}`;
const empty = (): SeedBackup => ({ version: 1, trees: [], signed: {} });

export function loadKeys(chainId: number, treasury: Address): SeedBackup {
  try {
    const raw = localStorage.getItem(keyFor(chainId, treasury));
    return raw ? (JSON.parse(raw) as SeedBackup) : empty();
  } catch {
    return empty();
  }
}

export function saveKeys(chainId: number, treasury: Address, k: SeedBackup) {
  localStorage.setItem(keyFor(chainId, treasury), JSON.stringify(k));
}

/** Merges a backup file into this browser's keys. Returns the merged set. */
export function importBackup(chainId: number, treasury: Address, json: string): SeedBackup {
  const incoming = JSON.parse(json) as Partial<SeedBackup>;
  if (!Array.isArray(incoming.trees)) throw new Error("This file is not a QSafe seed backup.");
  const cur = loadKeys(chainId, treasury);
  for (const t of incoming.trees) {
    if (!/^0x[0-9a-fA-F]{64}$/.test(t.masterSeed ?? "") || !/^0x[0-9a-fA-F]{64}$/.test(t.pubSeed ?? "")) {
      throw new Error("A key tree in this file is malformed.");
    }
    if (!cur.trees.some((x) => x.root.toLowerCase() === t.root.toLowerCase())) cur.trees.push(t);
  }
  cur.signed = { ...(incoming.signed ?? {}), ...cur.signed };
  saveKeys(chainId, treasury, cur);
  return cur;
}

export function downloadJson(filename: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  a.click();
  URL.revokeObjectURL(url);
}

/** A tree generated before its treasury exists (deploy happens from the CLI). */
export function newPendingTree(): KeyTree {
  const kt = generateTree();
  sessionStorage.setItem(PENDING, JSON.stringify({ masterSeed: kt.masterSeed, pubSeed: kt.pubSeed, root: kt.root }));
  return kt;
}

/** Adds a freshly generated tree to a treasury's key set (after a rotation is approved). */
export function addTree(chainId: number, treasury: Address, kt: KeyTree) {
  const cur = loadKeys(chainId, treasury);
  if (!cur.trees.some((t) => t.root === kt.root)) cur.trees.push({ masterSeed: kt.masterSeed, pubSeed: kt.pubSeed, root: kt.root });
  saveKeys(chainId, treasury, cur);
}

const treeCache = new Map<string, KeyTree>();

/** The key tree for `root`, rebuilt from its seeds (cached; ~200 ms the first time). */
export function treeFor(keys: SeedBackup, root: Hex): KeyTree | undefined {
  const entry = keys.trees.find((t) => t.root.toLowerCase() === root.toLowerCase());
  if (!entry) return undefined;
  const hit = treeCache.get(entry.root);
  if (hit) return hit;
  const kt = treeFromSeeds(entry.masterSeed, entry.pubSeed);
  if (kt.root.toLowerCase() !== entry.root.toLowerCase()) throw new Error("Stored seeds don't rebuild their root. The backup is corrupted.");
  treeCache.set(entry.root, kt);
  return kt;
}

export class LeafReuseError extends Error {}

/** WOTS+ signs `digest` with `leaf`, refusing to sign a second, different message with the same leaf. */
export function wotsSign(chainId: number, treasury: Address, kt: KeyTree, digest: Hex, leaf: number): WotsSig {
  const keys = loadKeys(chainId, treasury);
  const slot = `${kt.root}:${leaf}`;
  const prev = keys.signed[slot];
  if (prev && prev.toLowerCase() !== digest.toLowerCase()) {
    throw new LeafReuseError(
      `One-time key #${leaf} already signed a different request that never reached the chain. ` +
        "Signing a second message with it would weaken it. Retry that request, or rotate to a new key tree.",
    );
  }
  keys.signed[slot] = digest;
  saveKeys(chainId, treasury, keys);
  return signWithLeaf(kt, digest, leaf);
}
