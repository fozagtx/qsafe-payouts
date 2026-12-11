import { NextResponse } from "next/server";
import { createPublicClient, createWalletClient, http, isAddress, isHex, parseEther, parseUnits, type Address, type Hex } from "viem";
import { nonceManager, privateKeyToAccount } from "viem/accounts";
import { erc20Abi, factoryAbi, TUSD8_ADDRESS } from "@aevum-kit/aevum";
import { defaultNetwork, networkByChainId } from "@/lib/env";
import { claimInFlight, clientIp, countSent, inFlight, limited, overDailyLimit, usable } from "@/lib/server/rails";

/**
 * Starter tokens: one click gives a new wallet enough to try QSafe (0.25 tUSD8 plus 0.01 tQDAY for gas),
 * sent from the demo owner's TEST wallet. Only what's missing is sent, once per wallet per server instance,
 * with per-IP and daily limits. Testnet only: these tokens have no value.
 */
export const runtime = "nodejs";
export const maxDuration = 60;

const TOKEN_AMOUNT = "0.25";
const GAS_AMOUNT = "0.01";
const MAX_PER_DAY = 40;

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const given = new Set<string>();
let day = "";
let today = 0;

let cached: ReturnType<typeof privateKeyToAccount> | null | undefined;
function faucet() {
  if (cached !== undefined) return cached ?? undefined;
  const raw = (process.env.FAUCET_PRIVATE_KEY ?? process.env.DRILL_OWNER_KEY)?.trim();
  const key = (raw?.startsWith("0x") ? raw : `0x${raw ?? ""}`) as Hex;
  cached = raw && isHex(key) && key.length === 66 ? privateKeyToAccount(key, { nonceManager }) : null;
  return cached ?? undefined;
}

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("chainId");
  const net = id ? networkByChainId(Number(id)) : defaultNetwork;
  return NextResponse.json({ enabled: Boolean(net && usable(faucet(), net)), token: TOKEN_AMOUNT, gas: GAS_AMOUNT });
}

export async function POST(req: Request) {
  if (limited(`drip:${clientIp(req)}`, 2)) return fail("Too many requests. Wait a minute.", 429);
  let body: { chainId?: unknown; address?: unknown };
  try {
    body = await req.json();
  } catch {
    return fail("Invalid JSON.");
  }
  const net = body.chainId ? networkByChainId(Number(body.chainId)) : defaultNetwork;
  if (!net) return fail("This network isn't enabled.");
  if (typeof body.address !== "string" || !isAddress(body.address)) return fail("That isn't a wallet address.");
  const to = body.address as Address;
  const account = usable(faucet(), net);
  if (!account) return fail("Starter tokens aren't available right now. Use the QDay faucet instead.", 503);
  if (account.address.toLowerCase() === to.toLowerCase()) return fail("That's the faucet's own wallet.");
  if (given.has(to.toLowerCase())) return fail("Starter tokens were already sent to this wallet.", 409);

  const d = new Date().toISOString().slice(0, 10);
  if (d !== day) [day, today] = [d, 0];
  if (today >= MAX_PER_DAY || overDailyLimit()) return fail("Today's starter tokens are gone. Use the QDay faucet instead.", 429);

  const key = `drip:${net.chain.id}:${to.toLowerCase()}`;
  if (!claimInFlight(key)) return fail("Already sending to this wallet. Wait a moment.", 409);
  try {
    const transport = http(undefined, { timeout: 20_000 });
    const client = createPublicClient({ chain: net.chain, transport });
    const wallet = createWalletClient({ account, chain: net.chain, transport });
    const token = net.factory
      ? await client.readContract({ address: net.factory, abi: factoryAbi, functionName: "token" }).catch(() => TUSD8_ADDRESS)
      : TUSD8_ADDRESS;
    const decimals = await client.readContract({ address: token, abi: erc20Abi, functionName: "decimals" });
    const tokenAmount = parseUnits(TOKEN_AMOUNT, decimals);
    const gasAmount = parseEther(GAS_AMOUNT);

    const [theirToken, theirGas, ourToken, ourGas] = await Promise.all([
      client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [to] }),
      client.getBalance({ address: to }),
      client.readContract({ address: token, abi: erc20Abi, functionName: "balanceOf", args: [account.address] }),
      client.getBalance({ address: account.address }),
    ]);
    const needToken = theirToken < tokenAmount;
    const needGas = theirGas < gasAmount / 2n;
    if (!needToken && !needGas) return NextResponse.json({ sent: false, message: "You already have enough to try it." });
    if ((needToken && ourToken < tokenAmount) || ourGas < gasAmount * 3n) {
      return fail("The starter tokens have run out. Use the QDay faucet instead.", 503);
    }

    const gasPrice = await client.getGasPrice();
    let gasTx: Hex | undefined;
    let tokenTx: Hex | undefined;
    if (needGas) gasTx = await wallet.sendTransaction({ to, value: gasAmount, type: "legacy", gasPrice });
    if (needToken) {
      tokenTx = await wallet.writeContract({ address: token, abi: erc20Abi, functionName: "transfer", args: [to, tokenAmount], type: "legacy", gasPrice });
    }
    given.add(to.toLowerCase());
    today++;
    countSent();
    return NextResponse.json({ sent: true, gasTx, tokenTx, token: needToken ? TOKEN_AMOUNT : "0", gas: needGas ? GAS_AMOUNT : "0" });
  } catch (e) {
    console.error("[drip] failed", e);
    return fail("Couldn't send the starter tokens. Try again in a minute.", 502);
  } finally {
    inFlight.delete(key);
  }
}
