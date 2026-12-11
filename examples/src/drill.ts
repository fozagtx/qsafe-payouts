/**
 * Q-Day drill. Two real transactions:
 *   A. The attacker holds the owner's ECDSA key (OWNER_KEY) and signs a drain of up to the
 *      per-payout cap, with a WOTS+ signature from a key tree they made themselves.
 *      Sent with a fixed gas limit so the revert is mined on-chain: expect BadHashSignature.
 *   B. The real owner pays AMOUNT with hybrid approval: expect success.
 *
 *   PAYEE=0x... AMOUNT=1 pnpm example drill
 */
import { BaseError, ContractFunctionRevertedError, createWalletClient, formatUnits, http, parseUnits, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevumTestnet, TUSD8_DECIMALS, treasuryAbi, txUrl } from "@aevum-kit/aevum";
import { forgedSig, payoutDigest, payoutTypedData } from "@qsafe/hashsig";
import { connect, requiredAddress, requiredKey } from "./env";
import { inSeconds, signPayoutHybrid, wotsArg } from "./qsafe";

const { client, chain, rpcUrl } = await connect();
const treasury = requiredAddress("TREASURY_ADDRESS");
const payee = requiredAddress("PAYEE");
const stolen = privateKeyToAccount(requiredKey("OWNER_KEY"));
const relayer = createWalletClient({ account: privateKeyToAccount(requiredKey("RELAYER_KEY")), chain, transport: http(rpcUrl) });
const link = (h: string) => (chain.id === aevumTestnet.id ? txUrl(h) : `tx ${h}`);

// ---- A. attacker
const [bal, cap, nonce, nextLeaf, pubSeed] = await Promise.all(
  (["balance", "perPayoutCap", "nonce", "nextLeaf", "pubSeed"] as const).map((fn) =>
    client.readContract({ address: treasury, abi: treasuryAbi, functionName: fn }),
  ),
) as [bigint, bigint, bigint, number, `0x${string}`];
const drainAmount = bal < cap ? bal : cap;
const drain = { payoutId: toHex(crypto.getRandomValues(new Uint8Array(32))), payee, amount: drainAmount, nonce, deadline: inSeconds(3600) };
const drainSig = await stolen.signTypedData(payoutTypedData(chain.id, treasury, drain));
const fake = forgedSig(payoutDigest(chain.id, treasury, drain), Number(nextLeaf), pubSeed);
const attack = {
  account: relayer.account,
  address: treasury,
  abi: treasuryAbi,
  functionName: "executePayout",
  args: [drain, drainSig, wotsArg(fake)],
} as const;

let reason = "unknown";
try {
  await client.simulateContract(attack);
  reason = "simulation passed (unexpected)";
} catch (e) {
  const rev = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
  reason = rev instanceof ContractFunctionRevertedError ? (rev.data?.errorName ?? rev.shortMessage) : String(e);
}
console.log(`A. Attacker with the stolen ECDSA key tries to drain ${formatUnits(drainAmount, TUSD8_DECIMALS)} tUSD8 (simulated: ${reason})`);
const attackHash = await relayer.writeContract({ ...attack, type: "legacy", gas: 3_000_000n });
const ar = await client.waitForTransactionReceipt({ hash: attackHash });
console.log(`   mined: ${ar.status} (${ar.status === "reverted" ? "drain BLOCKED" : "!!"})`);
console.log(`   ${link(attackHash)}`);

// ---- B. real owner
const amount = parseUnits(process.env.AMOUNT ?? "1", TUSD8_DECIMALS);
const { payout, ecdsaSig, wots } = await signPayoutHybrid(client, stolen, treasury, {
  payoutId: toHex(crypto.getRandomValues(new Uint8Array(32))), payee, amount, deadline: inSeconds(3600),
});
const call = { account: relayer.account, address: treasury, abi: treasuryAbi, functionName: "executePayout", args: [payout, ecdsaSig, wotsArg(wots)] } as const;
await client.simulateContract(call);
const okHash = await relayer.writeContract({ ...call, type: "legacy" });
const okr = await client.waitForTransactionReceipt({ hash: okHash });
console.log(`B. Owner pays ${formatUnits(amount, TUSD8_DECIMALS)} tUSD8 with hybrid approval (leaf ${wots.leafIndex}): ${okr.status}`);
console.log(`   ${link(okHash)}`);
