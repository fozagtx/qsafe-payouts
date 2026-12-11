import { concat, keccak256, numberToHex, type Hex } from "viem";

/** keccak256(abi.encodePacked(bytes1(0x00), uint32 leafIndex, L)) */
export function leafNode(leafIndex: number, compressedPk: Hex): Hex {
  return keccak256(concat(["0x00", numberToHex(leafIndex, { size: 4 }), compressedPk]));
}

/** keccak256(abi.encodePacked(bytes1(0x01), left, right)) */
export function innerNode(left: Hex, right: Hex): Hex {
  return keccak256(concat(["0x01", left, right]));
}

/** levels[0] are the leaf nodes, the last level holds the root. Leaf count must be a power of two. */
export interface MerkleTree {
  levels: Hex[][];
  root: Hex;
}

export function buildTree(leafNodes: Hex[]): MerkleTree {
  const n = leafNodes.length;
  if (n === 0 || (n & (n - 1)) !== 0) throw new Error("leaf count must be a power of two");
  const levels: Hex[][] = [leafNodes];
  while (levels[levels.length - 1].length > 1) {
    const prev = levels[levels.length - 1];
    const next: Hex[] = [];
    for (let i = 0; i < prev.length; i += 2) next.push(innerNode(prev[i], prev[i + 1]));
    levels.push(next);
  }
  return { levels, root: levels[levels.length - 1][0] };
}

/** Sibling hashes from the leaf up to (not including) the root. */
export function proof(tree: MerkleTree, leafIndex: number): Hex[] {
  const out: Hex[] = [];
  let idx = leafIndex;
  for (let l = 0; l < tree.levels.length - 1; l++) {
    out.push(tree.levels[l][idx ^ 1]);
    idx >>= 1;
  }
  return out;
}

export function rootFromProof(leafIndex: number, node: Hex, siblings: Hex[]): Hex {
  let h = node;
  let idx = leafIndex;
  for (const s of siblings) {
    h = idx & 1 ? innerNode(s, h) : innerNode(h, s);
    idx >>= 1;
  }
  return h;
}
