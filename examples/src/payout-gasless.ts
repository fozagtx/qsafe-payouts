/**
 * A hybrid-approved payout, end to end:
 *   1. OWNER_KEY signs the EIP-712 Payout (ECDSA).
 *   2. The next unused WOTS+ leaf signs the same digest; its Merkle proof is attached.
 *   3. The relayer submits executePayout and pays the gas (RELAY_URL = the web app's /api/relay,
 *      or RELAYER_KEY directly when RELAY_URL is not set).
 *
 *   PAYEE=0x... AMOUNT=5 pnpm example payout-gasless
 */
import { createWalletClient, formatUnits, http, parseUnits, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevumTestnet, TUSD8_DECIMALS, treasuryAbi, txUrl } from "@aevum-kit/aevum";
import { connect, requiredAddress, requiredKey } from "./env";
import { inSeconds, signPayoutHybrid, wotsArg } from "./qsafe";

const { client, chain, rpcUrl } = await connect();
const treasury = requiredAddress("TREASURY_ADDRESS");
const payee = requiredAddress("PAYEE");
const owner = privateKeyToAccount(requiredKey("OWNER_KEY"));
const amount = parseUnits(process.env.AMOUNT ?? "1", TUSD8_DECIMALS);
const payoutId = toHex(crypto.getRandomValues(new Uint8Array(32)));

const { payout, ecdsaSig, wots } = await signPayoutHybrid(client, owner, treasury, {
  payoutId, payee, amount, deadline: inSeconds(3600),
});
console.log(`Signed payout ${payoutId}: ${formatUnits(amount, TUSD8_DECIMALS)} tUSD8 to ${payee}, leaf ${wots.leafIndex}`);

let hash: `0x${string}`;
const relayUrl = process.env.RELAY_URL?.trim();
if (relayUrl) {
  const res = await fetch(relayUrl, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      action: "executePayout",
      chainId: chain.id,
      payout: { ...payout, amount: payout.amount.toString(), nonce: payout.nonce.toString(), deadline: payout.deadline.toString() },
      ecdsaSig,
      wots,
    }),
  });
  const body = (await res.json()) as { hash?: `0x${string}`; error?: string };
  if (!res.ok || !body.hash) throw new Error(body.error ?? `relay HTTP ${res.status}`);
  hash = body.hash;
} else {
  const relayer = createWalletClient({ account: privateKeyToAccount(requiredKey("RELAYER_KEY")), chain, transport: http(rpcUrl) });
  const call = {
    account: relayer.account,
    address: treasury,
    abi: treasuryAbi,
    functionName: "executePayout",
    args: [payout, ecdsaSig, wotsArg(wots)],
  } as const;
  await client.simulateContract(call);
  hash = await relayer.writeContract({ ...call, type: "legacy" });
}
const r = await client.waitForTransactionReceipt({ hash });
console.log(`executePayout: ${r.status} in block ${r.blockNumber}, gas ${r.gasUsed}`);
console.log(chain.id === aevumTestnet.id ? txUrl(hash) : `tx ${hash}`);
