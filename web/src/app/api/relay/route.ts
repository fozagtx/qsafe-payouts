import { NextResponse } from "next/server";
import { BaseError, createPublicClient, createWalletClient, http, isAddress, isHex, type Hash, type Hex } from "viem";
import { factoryAbi, treasuryAbi } from "@aevum-kit/aevum";
import { wotsArg, type WotsSig } from "@qsafe/hashsig";
import { defaultNetwork, networkByChainId, type Network } from "@/lib/env";
import { explain } from "@/lib/errors";
import {
  claimInFlight, clientIp, countSent, inFlight, isDev, limited, overDailyLimit, PER_IP_PER_MINUTE, relayer, usable,
} from "@/lib/server/rails";

/**
 * The relayer behind gasless payouts. The owner only signs (ECDSA + one-time WOTS+ key); this
 * route submits the call to QSafeTreasury and pays the gas from RELAYER_PRIVATE_KEY.
 *
 * It holds no authority of its own: every call it forwards is checked on-chain against the owner's
 * ECDSA signature AND a WOTS+ signature under the stored Merkle root. The rails only protect its gas:
 *  1. Only QSafe treasuries (the demo one, or one QSafeFactory created), only executePayout / setPayee / setLimits / rotateRoot. Never arbitrary calls.
 *  2. Well-formed signatures only (67 WOTS+ values, 4 proof hashes).
 *  3. One submission per treasury nonce at a time.
 *  4. Simulated first, so a bad signature or a policy breach costs nothing.
 *  5. Rate limit per IP and a daily cap on transactions.
 */
export const runtime = "nodejs";

const isUint = (v: unknown): v is string => typeof v === "string" && /^\d{1,78}$/.test(v);
const isB32 = (v: unknown): v is Hex => typeof v === "string" && isHex(v) && v.length === 66;
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

function networkFor(chainId: unknown): Network | undefined {
  if (chainId === undefined || chainId === null || chainId === "") return defaultNetwork;
  return networkByChainId(Number(chainId));
}

function parseWots(v: unknown): WotsSig | null {
  const q = v as Partial<WotsSig> | null;
  if (!q || !Number.isInteger(q.leafIndex) || (q.leafIndex as number) < 0 || (q.leafIndex as number) > 15) return null;
  if (!Array.isArray(q.chains) || q.chains.length !== 67 || !q.chains.every(isB32)) return null;
  if (!Array.isArray(q.proof) || q.proof.length !== 4 || !q.proof.every(isB32)) return null;
  return { leafIndex: q.leafIndex as number, chains: q.chains, proof: q.proof };
}

function parseAuth(v: unknown) {
  const a = v as { nonce?: unknown; deadline?: unknown; ecdsaSig?: unknown; q?: unknown } | null;
  const q = parseWots(a?.q);
  if (!a || !isUint(a.nonce) || !isUint(a.deadline) || !(typeof a.ecdsaSig === "string" && isHex(a.ecdsaSig)) || !q) return null;
  return { nonce: BigInt(a.nonce), deadline: BigInt(a.deadline), ecdsaSig: a.ecdsaSig, q: wotsArg(q) };
}

/** GET /api/relay?chainId=… tells the app whether gasless mode is available on that network. */
export async function GET(req: Request) {
  const net = networkFor(new URL(req.url).searchParams.get("chainId"));
  const account = net ? usable(relayer(), net) : undefined;
  return NextResponse.json({ enabled: Boolean(account && (net?.treasury || net?.factory)), relayer: account?.address ?? null });
}

export async function POST(req: Request) {
  if (limited(`ip:${clientIp(req)}`, PER_IP_PER_MINUTE)) return fail("Too many requests. Wait a minute.", 429);

  let body: Record<string, unknown>;
  try {
    body = await req.json();
  } catch {
    return fail("Invalid JSON.");
  }

  const net = networkFor(body.chainId);
  if (!net) return fail("This network isn't enabled in the app.");
  const account = usable(relayer(), net);
  if (!account || !(net.treasury || net.factory)) {
    return fail(
      isDev
        ? `Gasless mode is off on ${net.label}. Set RELAYER_PRIVATE_KEY (not an anvil key, except on local chains) and NEXT_PUBLIC_FACTORY_${net.key.toUpperCase()} in web/.env.local.`
        : "Gasless payouts aren't available right now.",
      503,
    );
  }

  const transport = http();
  const client = createPublicClient({ chain: net.chain, transport });

  // Only QSafe treasuries: the demo one from the deploy, or one our factory created. Never an arbitrary contract.
  const wanted = typeof body.treasury === "string" && isAddress(body.treasury) ? body.treasury : net.treasury;
  if (!wanted) return fail("Which treasury? None was given.");
  const isDemo = Boolean(net.treasury && wanted.toLowerCase() === net.treasury.toLowerCase());
  const fromFactory =
    !isDemo && net.factory
      ? await client.readContract({ address: net.factory, abi: factoryAbi, functionName: "isTreasury", args: [wanted] }).catch(() => false)
      : false;
  if (!isDemo && !fromFactory) return fail("That address isn't a QSafe treasury, so the relayer won't pay gas for it.", 403);
  const treasury = wanted;
  const wallet = createWalletClient({ account, chain: net.chain, transport });
  const base = { account, address: treasury, abi: treasuryAbi } as const;

  // Build exactly one of the four allowed calls, fully typed against the ABI. Anything else is refused.
  let simulate: () => Promise<unknown>;
  let send: () => Promise<Hash>;
  let nonce: bigint;
  switch (body.action) {
    case "executePayout": {
      const p = body.payout as Record<string, unknown> | undefined;
      const q = parseWots(body.wots);
      if (
        !p || !isB32(p.payoutId) || !(typeof p.payee === "string" && isAddress(p.payee)) ||
        !isUint(p.amount) || !isUint(p.nonce) || !isUint(p.deadline) ||
        !(typeof body.ecdsaSig === "string" && isHex(body.ecdsaSig)) || !q
      ) {
        return fail("Malformed payout request.");
      }
      nonce = BigInt(p.nonce);
      const payout = { payoutId: p.payoutId, payee: p.payee, amount: BigInt(p.amount), nonce, deadline: BigInt(p.deadline) };
      const req = { ...base, functionName: "executePayout", args: [payout, body.ecdsaSig, wotsArg(q)] } as const;
      simulate = () => client.simulateContract(req);
      send = () => wallet.writeContract({ ...req, type: "legacy" });
      break;
    }
    case "setPayee": {
      const a = parseAuth(body.auth);
      if (!(typeof body.payee === "string" && isAddress(body.payee)) || typeof body.allowed !== "boolean" || !a) {
        return fail("Malformed allowlist request.");
      }
      nonce = a.nonce;
      const req = { ...base, functionName: "setPayee", args: [body.payee, body.allowed, a] } as const;
      simulate = () => client.simulateContract(req);
      send = () => wallet.writeContract({ ...req, type: "legacy" });
      break;
    }
    case "setLimits": {
      const a = parseAuth(body.auth);
      if (!isUint(body.perPayoutCap) || !isUint(body.dailyCap) || !isUint(body.expiresAt) || !a) return fail("Malformed limits request.");
      nonce = a.nonce;
      const req = { ...base, functionName: "setLimits", args: [BigInt(body.perPayoutCap), BigInt(body.dailyCap), BigInt(body.expiresAt), a] } as const;
      simulate = () => client.simulateContract(req);
      send = () => wallet.writeContract({ ...req, type: "legacy" });
      break;
    }
    case "rotateRoot": {
      const a = parseAuth(body.auth);
      if (!isB32(body.newRoot) || !isB32(body.newPubSeed) || !a) return fail("Malformed rotation request.");
      nonce = a.nonce;
      const req = { ...base, functionName: "rotateRoot", args: [body.newRoot, body.newPubSeed, a] } as const;
      simulate = () => client.simulateContract(req);
      send = () => wallet.writeContract({ ...req, type: "legacy" });
      break;
    }
    default:
      return fail("Unknown action.");
  }

  const flightKey = `${net.chain.id}:${treasury.toLowerCase()}:${nonce}`;
  if (!claimInFlight(flightKey)) return fail("A request with this approval is already being submitted.", 409);
  try {
    if (overDailyLimit()) {
      inFlight.delete(flightKey);
      return fail("The relayer reached its daily limit. Try again tomorrow.", 503);
    }
    await simulate();
    const hash = await send();
    countSent();
    return NextResponse.json({ hash });
  } catch (e) {
    inFlight.delete(flightKey);
    if (e instanceof BaseError && /insufficient funds/i.test(e.message)) {
      console.error("[relay] relayer is out of gas", account.address);
      return fail("The relayer is out of gas. Top it up with tQDAY.", 503);
    }
    return fail(explain(e));
  }
}
