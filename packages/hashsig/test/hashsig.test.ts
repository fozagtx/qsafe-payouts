import assert from "node:assert/strict";
import { keccak256, toHex, type Hex } from "viem";
import {
  baseW, forgedSig, leafNode, publicKeyFromSignature, rootFromProof, signWithLeaf, treeFromSeeds,
} from "../src/index";
import { FIXED } from "./vectors";

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ok  ${name}`);
}

const kt = treeFromSeeds(FIXED.masterSeed, FIXED.pubSeed);
const digest = keccak256(toHex("QSafe test digest"));

test("baseW gives 67 nibbles with a correct checksum", () => {
  const b = baseW(digest);
  assert.equal(b.length, 67);
  const csum = b.slice(0, 64).reduce((s, x) => s + (15 - x), 0);
  assert.equal((b[64] << 8) | (b[65] << 4) | b[66], csum);
});

test("tree is deterministic for fixed seeds", () => {
  assert.equal(treeFromSeeds(FIXED.masterSeed, FIXED.pubSeed).root, kt.root);
});

test("root matches the pinned test vector", () => {
  assert.equal(kt.root, FIXED.expectedRoot);
});

test("signature verifies for every leaf", () => {
  for (let k = 0; k < kt.leaves.length; k++) {
    const sig = signWithLeaf(kt, digest, k);
    const L = publicKeyFromSignature(digest, sig.chains, Buffer.from(FIXED.pubSeed.slice(2), "hex"), k);
    assert.equal(L, kt.leaves[k]);
    assert.equal(rootFromProof(k, leafNode(k, L), sig.proof), kt.root);
  }
});

test("signature on a different digest does not verify", () => {
  const sig = signWithLeaf(kt, digest, 0);
  const other = keccak256(toHex("other")) as Hex;
  const L = publicKeyFromSignature(other, sig.chains, Buffer.from(FIXED.pubSeed.slice(2), "hex"), 0);
  assert.notEqual(L, kt.leaves[0]);
});

test("forged signature from a key outside the tree does not reach the root", () => {
  const sig = forgedSig(digest, 0, FIXED.pubSeed);
  const L = publicKeyFromSignature(digest, sig.chains, Buffer.from(FIXED.pubSeed.slice(2), "hex"), 0);
  assert.notEqual(rootFromProof(0, leafNode(0, L), signWithLeaf(kt, digest, 0).proof), kt.root);
});

console.log(`${passed} passed`);
