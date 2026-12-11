/**
 * Adds PAYEE to the allowlist with hybrid approval (ECDSA + one WOTS+ leaf), submitted by RELAYER_KEY.
 *
 *   PAYEE=0x... pnpm example allow-payee
 */
import { createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevumTestnet, treasuryAbi, txUrl } from "@aevum-kit/aevum";
import { ACTIONS, policyData } from "@qsafe/hashsig";
import { connect, requiredAddress, requiredKey } from "./env";
import { inSeconds, signPolicyHybrid, wotsArg } from "./qsafe";

const { client, chain, rpcUrl } = await connect();
const treasury = requiredAddress("TREASURY_ADDRESS");
const payee = requiredAddress("PAYEE");
const owner = privateKeyToAccount(requiredKey("OWNER_KEY"));
const relayer = createWalletClient({ account: privateKeyToAccount(requiredKey("RELAYER_KEY")), chain, transport: http(rpcUrl) });

const a = await signPolicyHybrid(client, owner, treasury, ACTIONS.SET_PAYEE, policyData.setPayee(payee, true), inSeconds(3600));
const call = {
  account: relayer.account,
  address: treasury,
  abi: treasuryAbi,
  functionName: "setPayee",
  args: [payee, true, { nonce: a.nonce, deadline: a.deadline, ecdsaSig: a.ecdsaSig, q: wotsArg(a.q) }],
} as const;
await client.simulateContract(call);
const hash = await relayer.writeContract({ ...call, type: "legacy" });
const r = await client.waitForTransactionReceipt({ hash });
console.log(`setPayee(${payee}, true) with leaf ${a.q.leafIndex}: ${r.status}`);
console.log(chain.id === aevumTestnet.id ? txUrl(hash) : `tx ${hash}`);
