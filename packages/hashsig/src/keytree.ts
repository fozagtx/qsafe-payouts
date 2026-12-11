import { bytesToHex, hexToBytes, type AbiParameterToPrimitiveType, type Hex } from "viem";
import { compressPk, deriveKeyPair, sign } from "./wots";
import { buildTree, leafNode, proof, type MerkleTree } from "./merkle";

export const LEAF_COUNT = 16;

/** Everything needed to sign. The master seed is secret; everything else is public. */
export interface KeyTree {
  masterSeed: Hex;
  pubSeed: Hex;
  root: Hex;
  /** Compressed WOTS+ public key of each leaf. */
  leaves: Hex[];
  tree: MerkleTree;
}

/** The on-chain shape of a WOTS+ approval: `WotsSig` in WotsPlus.sol. */
export interface WotsSig {
  leafIndex: number;
  chains: Hex[];
  proof: Hex[];
}

function randomBytes32(): Hex {
  const b = new Uint8Array(32);
  globalThis.crypto.getRandomValues(b);
  return bytesToHex(b);
}

/** Rebuilds the full tree from its two seeds. Takes a few hundred ms (16 x 67 x 15 hash chains). */
export function treeFromSeeds(masterSeed: Hex, pubSeed: Hex, leafCount = LEAF_COUNT): KeyTree {
  const ms = hexToBytes(masterSeed);
  const ps = hexToBytes(pubSeed);
  const leaves: Hex[] = [];
  for (let k = 0; k < leafCount; k++) leaves.push(compressPk(deriveKeyPair(ms, ps, k).pk));
  const tree = buildTree(leaves.map((l, k) => leafNode(k, l)));
  return { masterSeed, pubSeed, root: tree.root, leaves, tree };
}

/** Fresh random seeds (Web Crypto) and the tree built from them. */
export function generateTree(leafCount = LEAF_COUNT): KeyTree {
  return treeFromSeeds(randomBytes32(), randomBytes32(), leafCount);
}

/** Signs `digest` with leaf `leafIndex` and attaches its Merkle proof. Use each leaf once. */
export function signWithLeaf(kt: KeyTree, digest: Hex, leafIndex: number): WotsSig {
  if (leafIndex < 0 || leafIndex >= kt.leaves.length) throw new Error("leaf index out of range");
  return {
    leafIndex,
    chains: sign(digest, hexToBytes(kt.masterSeed), hexToBytes(kt.pubSeed), leafIndex),
    proof: proof(kt.tree, leafIndex),
  };
}

/**
 * A WOTS+ signature from a key that is NOT in the tree, with a proof that cannot match the root.
 * The Q-Day drill uses it to model an attacker who has the ECDSA key but not the hash keys.
 */
export function forgedSig(digest: Hex, leafIndex: number, pubSeed: Hex, depth = 4): WotsSig {
  const bogus = hexToBytes(randomBytes32());
  return {
    leafIndex,
    chains: sign(digest, bogus, hexToBytes(pubSeed), leafIndex),
    proof: Array.from({ length: depth }, () => randomBytes32()),
  };
}

/** `bytes32[67]` as viem types it: a fixed-length tuple. */
export type Chains67 = AbiParameterToPrimitiveType<{ type: "bytes32[67]" }>;

/** A WotsSig shaped for a viem contract call, with the length checked at runtime. */
export function wotsArg(q: WotsSig) {
  if (q.chains.length !== 67) throw new Error("a WOTS+ signature has exactly 67 values");
  return { leafIndex: q.leafIndex, chains: q.chains as unknown as Chains67, proof: q.proof };
}
