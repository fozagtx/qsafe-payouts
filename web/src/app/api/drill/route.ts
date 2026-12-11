import { NextResponse } from "next/server";
import {
  BaseError, ContractFunctionRevertedError, createPublicClient, createWalletClient, http, isAddress, isHex, recoverTypedDataAddress,
  type Address, type Hex,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { factoryAbi, treasuryAbi } from "@aevum-kit/aevum";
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
  // demo: the server can play the thief on the demo treasury. mine: it can relay the theft you sign on your own.
  const relay = Boolean(net && usable(relayer(), net));
  return NextResponse.json({ enabled: Boolean(relay && net?.treasury && drillOwner()), mine: Boolean(relay && net?.factory) });
}

export async function POST(req: Request) {
  if (limited(`drill:${clientIp(req)}`, 3)) return fail("Too many drills. Wait a minute.", 429);
  let body: { chainId?: unknown; payee?: unknown; treasury?: unknown; payout?: Record<string, unknown>; ecdsaSig?: unknown };
  try {
    body = await req.json();
  } catch {
    return fail("Invalid JSON.");
  }
  const net = body.chainId ? networkByChainId(Number(body.chainId)) : defaultNetwork;
  if (!net) return fail("This network isn't enabled.");
  const account = usable(relayer(), net);
  if (!account) return fail("The relayer isn't available right now.", 503);

  const transport = http();
  const client = createPublicClient({ chain: net.chain, transport });
  const wallet = createWalletClient({ account, chain: net.chain, transport });

  // Two modes. Demo treasury: the server plays the thief with the demo owner's test key.
  // Your treasury: YOUR wallet signed the theft (standing in for a stolen key); the server only adds the fake one-time key.
  const userMode = typeof body.treasury === "string" && isAddress(body.treasury) && !(net.treasury && body.treasury.toLowerCase() === net.treasury.toLowerCase());
  const treasury = (userMode ? body.treasury : net.treasury) as Address | undefined;
  if (!treasury) return fail("No treasury on this network.");
  if (userMode) {
    const ok = net.factory
      ? await client.readContract({ address: net.factory, abi: factoryAbi, functionName: "isTreasury", args: [treasury] }).catch(() => false)
      : false;
    if (!ok) return fail("That address isn't a QSafe treasury.", 403);
  }
  const read = <T,>(functionName: string, args?: readonly unknown[]) =>
    client.readContract({ address: treasury, abi: treasuryAbi, functionName, args } as never) as Promise<T>;

  const [owner, balance, cap, nonce, nextLeaf, pubSeed] = await Promise.all([
    read<Address>("owner"), read<bigint>("balance"), read<bigint>("perPayoutCap"), read<bigint>("nonce"), read<number>("nextLeaf"), read<Hex>("pubSeed"),
  ]);

  let drain: { payoutId: Hex; payee: Address; amount: bigint; nonce: bigint; deadline: bigint };
  let ecdsaSig: Hex;
  if (userMode) {
    const p = body.payout;
    const isUint = (v: unknown) => typeof v === "string" && /^\d{1,78}$/.test(v);
    if (
      !p || !(typeof p.payoutId === "string" && /^0x[0-9a-fA-F]{64}$/.test(p.payoutId)) || !(typeof p.payee === "string" && isAddress(p.payee)) ||
      !isUint(p.amount) || !isUint(p.nonce) || !isUint(p.deadline) || !(typeof body.ecdsaSig === "string" && isHex(body.ecdsaSig))
    ) {
      return fail("Malformed drill request.");
    }
    drain = { payoutId: p.payoutId as Hex, payee: p.payee as Address, amount: BigInt(p.amount as string), nonce: BigInt(p.nonce as string), deadline: BigInt(p.deadline as string) };
    ecdsaSig = body.ecdsaSig as Hex;
    // The point is a valid OWNER signature: anything else would fail for the wrong reason.
    const signer = await recoverTypedDataAddress({ ...payoutTypedData(net.chain.id, treasury, drain), signature: ecdsaSig });
    if (signer.toLowerCase() !== owner.toLowerCase()) return fail("Sign with this treasury's owner wallet: the drill models a stolen owner key.");
  } else {
    const attacker = drillOwner();
    if (!attacker) return fail("The demo drill isn't configured on this server.", 503);
    if (owner.toLowerCase() !== attacker.address.toLowerCase()) return fail("DRILL_OWNER_KEY is not the demo treasury's owner.", 503);
    if (!(typeof body.payee === "string" && isAddress(body.payee))) return fail("Pick an allowlisted payee.");
    const amount = balance < cap ? balance : cap;
    if (amount === 0n) return fail("The treasury is empty. Deposit tUSD8 first so there is something to steal.");
    drain = {
      payoutId: `0x${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex")}` as Hex,
      payee: body.payee, amount, nonce, deadline: BigInt(Math.floor(Date.now() / 1000) + 3600),
    };
    ecdsaSig = await attacker.signTypedData(payoutTypedData(net.chain.id, treasury, drain));
  }
  if (!(await read<boolean>("allowed", [drain.payee]))) return fail("That payee isn't approved. The thief must use an approved payee, so only the quantum-safe check can stop them.");

  // The fake one-time key is always made here, from random seeds: this route can never send a valid approval.
  const fake = forgedSig(payoutDigest(net.chain.id, treasury, drain), Number(nextLeaf), pubSeed);
  const request = { account, address: treasury, abi: treasuryAbi, functionName: "executePayout", args: [drain, ecdsaSig, wotsArg(fake)] } as const;

  // Simulate to learn the revert reason, and refuse outright if it would succeed.
  let reason = "unknown";
  try {
    await client.simulateContract(request);
    return fail("The theft simulated as successful. Not sending it.", 500);
  } catch (e) {
    const rev = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
    reason = rev instanceof ContractFunctionRevertedError ? (rev.data?.errorName ?? rev.shortMessage) : explain(e);
  }

  const flightKey = `drill:${net.chain.id}:${treasury.toLowerCase()}`;
  if (!claimInFlight(flightKey)) return fail("A drill is already running on this treasury.", 409);
  try {
    if (overDailyLimit()) return fail("The relayer reached its daily limit.", 503);
    // Fixed gas limit, no estimate: the failed theft must be mined so anyone can check it on the explorer.
    const hash = await wallet.writeContract({ ...request, type: "legacy", gas: 3_000_000n });
    countSent();
    const receipt = await client.waitForTransactionReceipt({ hash, timeout: 50_000 });
    const balanceAfter = await read<bigint>("balance");
    return NextResponse.json({
      hash,
      status: receipt.status,
      blockNumber: receipt.blockNumber.toString(),
      reason,
      message: CONTRACT_ERRORS[reason] ?? reason,
      amount: drain.amount.toString(),
      payee: drain.payee,
      ecdsaSigner: owner,
      leafIndex: Number(nextLeaf),
      balanceBefore: balance.toString(),
      balanceAfter: balanceAfter.toString(),
    });
  } catch (e) {
    return fail(explain(e));
  } finally {
    inFlight.delete(flightKey);
  }
}
