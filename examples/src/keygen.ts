/**
 * Generates a fresh 16-leaf WOTS+ key tree, saves the seeds to the key file and writes
 * contracts/deploy-params.json for `make deploy-*`.
 *
 *   make keygen                                   # caps 100 / 250 tUSD8, expires in 30 days
 *   PER_PAYOUT_CAP=50 DAILY_CAP=200 EXPIRES_DAYS=14 make keygen
 */
import { writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseUnits } from "viem";
import { TUSD8_DECIMALS } from "@aevum-kit/aevum";
import { generateTree } from "@qsafe/hashsig";
import { KEY_FILE, loadKeys, saveKeys } from "./qsafe";

const perPayoutCap = parseUnits(process.env.PER_PAYOUT_CAP ?? "100", TUSD8_DECIMALS);
const dailyCap = parseUnits(process.env.DAILY_CAP ?? "250", TUSD8_DECIMALS);
const expiresAt = Math.floor(Date.now() / 1000) + Number(process.env.EXPIRES_DAYS ?? "30") * 86400;

const t0 = Date.now();
const kt = generateTree();
const keys = loadKeys();
keys.trees.push({ masterSeed: kt.masterSeed, pubSeed: kt.pubSeed, root: kt.root });
saveKeys(keys);

const params = resolve(dirname(fileURLToPath(import.meta.url)), "../../contracts/deploy-params.json");
writeFileSync(
  params,
  JSON.stringify(
    { root: kt.root, pubSeed: kt.pubSeed, perPayoutCap: Number(perPayoutCap), dailyCap: Number(dailyCap), expiresAt },
    null,
    2,
  ) + "\n",
);

console.log(`Key tree generated in ${Date.now() - t0} ms`);
console.log(`root     ${kt.root}`);
console.log(`pubSeed  ${kt.pubSeed}`);
console.log(`seeds    ${KEY_FILE}   (SECRET: back it up, never commit it)`);
console.log(`params   ${params}`);
console.log(`Next: make deploy-aevum ACCOUNT=<keystore>  (or deploy-fork / deploy-local)`);
