/**
 * Funds the treasury gaslessly: OWNER_KEY signs an EIP-3009 ReceiveWithAuthorization to the
 * treasury, RELAYER_KEY submits depositWithAuthorization and pays the gas.
 *
 *   AMOUNT=50 pnpm example deposit-gasless
 */
import { createWalletClient, http, parseSignature, parseUnits, toHex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { aevumTestnet, authorizationWindow, receiveAuthTypedData, TUSD8_DECIMALS, treasuryAbi, txUrl } from "@aevum-kit/aevum";
import { connect, requiredAddress, requiredKey } from "./env";

const { client, chain, rpcUrl } = await connect();
const treasury = requiredAddress("TREASURY_ADDRESS");
const owner = privateKeyToAccount(requiredKey("OWNER_KEY"));
const relayer = createWalletClient({ account: privateKeyToAccount(requiredKey("RELAYER_KEY")), chain, transport: http(rpcUrl) });

const token = await client.readContract({ address: treasury, abi: treasuryAbi, functionName: "token" });
const amount = parseUnits(process.env.AMOUNT ?? "50", TUSD8_DECIMALS);
const nonce = toHex(crypto.getRandomValues(new Uint8Array(32)));
const { validAfter, validBefore } = authorizationWindow(600);
const sig = await owner.signTypedData(
  receiveAuthTypedData(chain.id, token, { from: owner.address, to: treasury, value: amount, validAfter, validBefore, nonce }),
);
const { v, r, s, yParity } = parseSignature(sig);
const call = {
  account: relayer.account,
  address: treasury,
  abi: treasuryAbi,
  functionName: "depositWithAuthorization",
  args: [owner.address, amount, validAfter, validBefore, nonce, v !== undefined ? Number(v) : 27 + (yParity ?? 0), r, s],
} as const;
await client.simulateContract(call);
const hash = await relayer.writeContract({ ...call, type: "legacy" });
const rc = await client.waitForTransactionReceipt({ hash });
console.log(`Deposited ${process.env.AMOUNT ?? "50"} tUSD8 from ${owner.address}: ${rc.status}`);
console.log(chain.id === aevumTestnet.id ? txUrl(hash) : `tx ${hash}`);
