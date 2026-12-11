import { NextResponse } from "next/server";
import {
  BaseError, ContractFunctionRevertedError, createPublicClient, createWalletClient, http, isAddress, isHex, type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { treasuryAbi } from "@aevum-kit/aevum";
import { forgedSig, payoutDigest, payoutTypedData, wotsArg } from "@qsafe/hashsig";
import { defaultNetwork, networkByChainId } from "@/lib/env";
import { CONTRACT_ERRORS, explain } from "@/lib/errors";
import { claimInFlight, clientIp, countSent, inFlight, limited, overDailyLimit, relayer, usable } from "@/lib/server/rails";

/**
 * Q-Day drill: plays an attacker who has recovered the owner's ECDSA private key.
 *
 * DRILL_OWNER_KEY is the treasury owner's TEST key. The attacker signs a drain (up to the per-payout
 * cap, to an allowlisted payee) with it, which passes the ECDSA check, and attaches a WOTS+ signature
 * from a key tree they generated themselves. The transaction is sent with a fixed gas limit so the
 * revert is mined and visible on the explorer. Expected result: BadHashSignature.
 *
 * Only for a testnet demo with a throwaway owner key. Never put a real owner key on a server.
 */
export const runtime = "nodejs";
export const maxDuration = 60;

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

function drillOwner() {
  const raw = process.env.DRILL_OWNER_KEY?.trim();
  const key = (raw?.startsWith("0x") ? raw : `0x${raw ?? ""}`) as Hex;
  return raw && isHex(key) && key.length === 66 ? privateKeyToAccount(key) : undefined;
}

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("chainId");
  const net = id ? networkByChainId(Number(id)) : defaultNetwork;
  return NextResponse.json({ enabled: Boolean(net?.treasury && drillOwner() && usable(relayer(), net!)) });
}

export async function POST(req: Request) {
  if (limited(`drill:${clientIp(req)}`, 3)) return fail("Too many drills. Wait a minute.", 429);
  let body: { chainId?: unknown; payee?: unknown };
  try {
    body = await req.json();
  } catch {
    return fail("Invalid JSON.");
  }
  const net = body.chainId ? networkByChainId(Number(body.chainId)) : defaultNetwork;
  if (!net?.treasury) return fail("No treasury on this network.");
  const attacker = drillOwner();
  const account = usable(relayer(), net);
  if (!attacker || !account) return fail("The drill isn't configured on this server (DRILL_OWNER_KEY and RELAYER_PRIVATE_KEY).", 503);
  if (!(typeof body.payee === "string" && isAddress(body.payee))) return fail("Pick an allowlisted payee.");
  const payee = body.payee;
  const treasury = net.treasury;

  const transport = http();
  const client = createPublicClient({ chain: net.chain, transport });
  const wallet = createWalletClient({ account, chain: net.chain, transport });
  const read = <T,>(functionName: string, args?: readonly unknown[]) =>
    client.readContract({ address: treasury, abi: treasuryAbi, functionName, args } as never) as Promise<T>;

  const [owner, balance, cap, nonce, nextLeaf, pubSeed, allowed] = await Promise.all([
    read<string>("owner"), read<bigint>("balance"), read<bigint>("perPayoutCap"), read<bigint>("nonce"),
    read<number>("nextLeaf"), read<Hex>("pubSeed"), read<boolean>("allowed", [payee]),
  ]);
  if (owner.toLowerCase() !== attacker.address.toLowerCase()) {
    return fail("DRILL_OWNER_KEY is not this treasury's owner, so the drill would not show a stolen key.", 503);
  }
  if (!allowed) return fail("That payee isn't allowlisted. The drill drains to an allowlisted payee so only the quantum-safe check can stop it.");
  const amount = balance < cap ? balance : cap;
  if (amount === 0n) return fail("The treasury is empty. Deposit tUSD8 first so there is something to drain.");

  const drain = {
    payoutId: `0x${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex")}` as Hex,
    payee,
    amount,
    nonce,
    deadline: BigInt(Math.floor(Date.now() / 1000) + 3600),
  };
  const ecdsaSig = await attacker.signTypedData(payoutTypedData(net.chain.id, treasury, drain));
  const fake = forgedSig(payoutDigest(net.chain.id, treasury, drain), Number(nextLeaf), pubSeed);
  const request = {
    account,
    address: treasury,
    abi: treasuryAbi,
    functionName: "executePayout",
    args: [drain, ecdsaSig, wotsArg(fake)],
  } as const;

  // Simulate only to learn the revert reason; then send it anyway so the attempt is on-chain.
  let reason = "unknown";
  try {
    await client.simulateContract(request);
    return fail("The drain simulated as successful. Not sending it.", 500);
  } catch (e) {
    const rev = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
    reason = rev instanceof ContractFunctionRevertedError ? (rev.data?.errorName ?? rev.shortMessage) : explain(e);
  }

  const flightKey = `drill:${net.chain.id}:${treasury.toLowerCase()}`;
  if (!claimInFlight(flightKey)) return fail("A drill is already running.", 409);
  try {
    if (overDailyLimit()) return fail("The relayer reached its daily limit.", 503);
    const hash = await wallet.writeContract({ ...request, type: "legacy", gas: 3_000_000n });
    countSent();
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 50_000 });
    return NextResponse.json({
      hash,
      status: receipt.status,
      blockNumber: receipt.blockNumber.toString(),
      reason,
      message: CONTRACT_ERRORS[reason] ?? reason,
      amount: amount.toString(),
      payee,
      ecdsaSigner: attacker.address,
      leafIndex: Number(nextLeaf),
    });
  } catch (e) {
    return fail(explain(e));
  } finally {
    inFlight.delete(flightKey);
  }
}
