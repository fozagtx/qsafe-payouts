/**
 * Writes contracts/test/fixtures/hashsig.json. The Solidity tests load it and check that
 * WotsPlus.sol and the Solidity test signer agree with this TypeScript implementation.
 */
import { writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { keccak256, toHex } from "viem";
import { signWithLeaf, treeFromSeeds } from "../src/index";
import { FIXED } from "./vectors";

const kt = treeFromSeeds(FIXED.masterSeed, FIXED.pubSeed);
const digest = keccak256(toHex("QSafe fixture digest"));
const leafIndex = 5;
const sig = signWithLeaf(kt, digest, leafIndex);
const out = resolve(dirname(fileURLToPath(import.meta.url)), "../../../contracts/test/fixtures/hashsig.json");
mkdirSync(dirname(out), { recursive: true });
writeFileSync(
  out,
  JSON.stringify(
    { masterSeed: kt.masterSeed, pubSeed: kt.pubSeed, root: kt.root, leaves: kt.leaves, digest, leafIndex, chains: sig.chains, proof: sig.proof },
    null,
    2,
  ) + "\n",
);
console.log(`wrote ${out}\nroot ${kt.root}`);
