"use client";

import { aevumTestnet, erc20Abi, factoryAbi } from "@aevum-kit/aevum";
import { generateTree, type KeyTree } from "@qsafe/hashsig";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { formatEther, parseEventLogs, parseUnits, type Address, type Hash, type Hex } from "viem";
import { useAccount, useBalance, useConfig, useReadContract } from "wagmi";
import { waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { TxLink } from "@/components/TxLink";
import { explain } from "@/lib/errors";
import { usd } from "@/lib/format";
import { downloadJson, saveKeys } from "@/lib/keystore";
import { useNetwork } from "@/lib/network";

const FAUCET = "https://faucet.qday.info/en";
const DRAFT = "qsafe:create-draft";

type Seeds = { masterSeed: Hex; pubSeed: Hex; root: Hex };
type Phase = "idle" | "wallet" | "mining" | "done";

function Step({ n, done, active, busy, title, children }: { n: number; done: boolean; active: boolean; busy?: boolean; title: string; children: ReactNode }) {
  return (
    <li className={`jr-step${done ? " is-done" : ""}${active ? " is-active" : ""}`} aria-current={active ? "step" : undefined}>
      <span className="jr-dot" aria-hidden>
        {busy ? <span className="jr-spin" /> : done ? "✓" : n}
      </span>
      <div className="jr-body">
        <p className="jr-title">
          {title}
          <span className="sr-only">{done ? " (done)" : active ? " (current step)" : ""}</span>
        </p>
        {(active || done) && <div className="jr-content">{children}</div>}
      </div>
    </li>
  );
}

export default function CreatePage() {
  const { net, chooseTreasury } = useNetwork();
  const config = useConfig();
  const router = useRouter();
  const { openConnectModal } = useConnectModal();
  const { address, isConnected, chainId } = useAccount();
  const onChain = isConnected && chainId === net.chain.id;

  const token = useReadContract({ address: net.factory, abi: factoryAbi, functionName: "token", chainId: net.chain.id, query: { enabled: Boolean(net.factory) } });
  const decimals = useReadContract({ address: token.data, abi: erc20Abi, functionName: "decimals", chainId: net.chain.id, query: { enabled: Boolean(token.data) } });
  const gas = useBalance({ address, chainId: net.chain.id, query: { enabled: onChain, refetchInterval: 6_000 } });
  const usd8 = useReadContract({
    address: token.data, abi: erc20Abi, functionName: "balanceOf", args: address ? [address] : undefined, chainId: net.chain.id,
    query: { enabled: onChain && Boolean(token.data), refetchInterval: 6_000 },
  });
  const dec = decimals.data ?? 6;

  const [seeds, setSeeds] = useState<Seeds | null>(null);
  const [making, setMaking] = useState(false);
  const [saved, setSaved] = useState(false);
  const [cap, setCap] = useState("0.1");
  const [daily, setDaily] = useState("0.5");
  const [days, setDays] = useState("90");
  const [phase, setPhase] = useState<Phase>("idle");
  const [hash, setHash] = useState<Hash | null>(null);
  const [made, setMade] = useState<Address | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [drip, setDrip] = useState<{ busy: boolean; msg?: string; bad?: boolean; tx?: Hash }>({ busy: false });
  const [dripOn, setDripOn] = useState(false);
  useEffect(() => {
    fetch(`/api/drip?chainId=${net.chain.id}`).then((r) => r.json()).then((b: { enabled?: boolean }) => setDripOn(Boolean(b.enabled))).catch(() => setDripOn(false));
  }, [net.chain.id]);

  async function getStarter() {
    if (!address) return;
    setDrip({ busy: true });
    try {
      const res = await fetch("/api/drip", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ chainId: net.chain.id, address }) });
      const b = (await res.json()) as { error?: string; sent?: boolean; message?: string; gasTx?: Hash; tokenTx?: Hash; token?: string; gas?: string };
      if (!res.ok) throw new Error(b.error ?? "Couldn't send the starter tokens.");
      if (!b.sent) return setDrip({ busy: false, msg: b.message });
      for (const h of [b.gasTx, b.tokenTx]) if (h) await waitForTransactionReceipt(config, { hash: h, chainId: net.chain.id });
      gas.refetch();
      usd8.refetch();
      setDrip({ busy: false, msg: `Sent ${b.token} tUSD8 and ${b.gas} tQDAY to your wallet.`, tx: b.tokenTx ?? b.gasTx });
    } catch (e) {
      setDrip({ busy: false, bad: true, msg: e instanceof Error ? e.message : String(e) });
    }
  }

  // A half-finished setup survives a reload: keys made and backed up are never thrown away.
  useEffect(() => {
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT) ?? "null") as { seeds: Seeds; saved: boolean } | null;
      if (d?.seeds) {
        setSeeds(d.seeds);
        setSaved(d.saved);
      }
    } catch {
      // No draft.
    }
  }, []);
  useEffect(() => {
    if (seeds) localStorage.setItem(DRAFT, JSON.stringify({ seeds, saved }));
  }, [seeds, saved]);

  const hasGas = (gas.data?.value ?? 0n) > 0n;
  const limitsOk = (() => {
    try {
      const c = parseUnits(cap || "0", dec), d = parseUnits(daily || "0", dec);
      return c > 0n && d >= c && Number(days) >= 1 && Number(days) <= 365;
    } catch {
      return false;
    }
  })();

  const done = [onChain, hasGas, Boolean(seeds && saved), limitsOk, phase === "done"];
  const current = done.findIndex((d) => !d);

  function makeKeys() {
    setMaking(true);
    // Let the spinner paint: building 16 keys takes a few hundred ms.
    setTimeout(() => {
      const kt: KeyTree = generateTree();
      setSeeds({ masterSeed: kt.masterSeed, pubSeed: kt.pubSeed, root: kt.root });
      setSaved(false);
      setMaking(false);
    }, 30);
  }

  function saveBackup() {
    if (!seeds) return;
    downloadJson(`qsafe-keys-${seeds.root.slice(2, 10)}.json`, { version: 1, trees: [seeds], signed: {} });
    setSaved(true);
  }

  async function create() {
    if (!seeds || !net.factory || !address) return;
    setError(null);
    setPhase("wallet");
    try {
      const expiresAt = BigInt(Math.floor(Date.now() / 1000) + Number(days) * 86_400);
      const h = await writeContract(config, {
        address: net.factory, abi: factoryAbi, functionName: "create",
        args: [seeds.root, seeds.pubSeed, parseUnits(cap, dec), parseUnits(daily, dec), expiresAt],
        chainId: net.chain.id, type: "legacy",
      });
      setHash(h);
      setPhase("mining");
      const r = await waitForTransactionReceipt(config, { hash: h, chainId: net.chain.id });
      if (r.status !== "success") throw new Error("The create transaction reverted. Nothing was made; try again.");
      const ev = parseEventLogs({ abi: factoryAbi, logs: r.logs, eventName: "TreasuryCreated" })[0];
      if (!ev) throw new Error("Created, but the receipt had no TreasuryCreated event.");
      const t = ev.args.treasury;
      saveKeys(net.chain.id, t, { version: 1, trees: [seeds], signed: {} });
      localStorage.removeItem(DRAFT);
      chooseTreasury(t);
      setMade(t);
      setPhase("done");
    } catch (e) {
      setPhase("idle");
      setError(explain(e));
    }
  }

  if (!net.factory) {
    return (
      <div className="shell">
        <div className="page-head">
          <div>
            <h1>Create your treasury</h1>
            <p className="lede">Treasury creation isn&apos;t open on {net.label} yet. Try the attack drill on the demo treasury meanwhile.</p>
          </div>
        </div>
        <Link className="btn" href="/drill">
          Open the attack drill
        </Link>
      </div>
    );
  }

  return (
    <div className="shell">
      <div className="page-head">
        <div>
          <h1>Create your treasury</h1>
          <p className="lede">About two minutes. You own it; we never see your keys.</p>
        </div>
      </div>

      <div className="create-grid">
        <ol className="card journey" aria-label="Create your treasury">
          <Step n={1} done={done[0]} active={current === 0} title="Connect your wallet">
            {!isConnected ? (
              <button className="btn small" onClick={openConnectModal}>
                Connect wallet
              </button>
            ) : !onChain ? (
              <p className="fine">Switch your wallet to {net.chain.name} (the banner above does it in one click).</p>
            ) : (
              <p className="fine mono">Connected</p>
            )}
          </Step>

          <Step n={2} done={done[1]} active={current === 1} title="Get free test tokens">
            <p className="fine">
              tQDAY pays gas, tUSD8 is what you pay out. {gas.data ? `You have ${Number(formatEther(gas.data.value)).toFixed(3)} tQDAY` : ""}
              {usd8.data !== undefined ? ` · ${usd(usd8.data, dec)} tUSD8` : ""}
            </p>
            {!done[1] && (
              <div className="inline-form">
                {dripOn && (
                  <button className="btn small" disabled={!onChain || drip.busy} onClick={getStarter}>
                    {drip.busy ? <span className="btn-busy">Sending…</span> : "Send me starter tokens"}
                  </button>
                )}
                <a className={`btn small ${dripOn ? "ghost" : "secondary"}`} href={FAUCET} target="_blank" rel="noreferrer">
                  QDay faucet ↗
                </a>
              </div>
            )}
            {drip.msg && (
              <p className={`fine${drip.bad ? " bad" : ""}`} role={drip.bad ? "alert" : "status"}>
                {drip.msg} {drip.tx && <TxLink hash={drip.tx} />}
              </p>
            )}
          </Step>

          <Step n={3} done={done[2]} active={current === 2} busy={making} title="Make your one-time keys">
            {!seeds ? (
              <>
                <p className="fine">16 quantum-safe keys, made in this browser. Each approves one action.</p>
                <button className="btn small" onClick={makeKeys} disabled={making}>
                  {making ? "Making keys…" : "Make 16 keys"}
                </button>
              </>
            ) : (
              <>
                <p className="fine">
                  {saved ? "Backup saved. Keep that file offline." : "Save the backup now: without it, a cleared browser means lost keys."}
                </p>
                {!saved && (
                  <button className="btn small" onClick={saveBackup}>
                    Save backup file
                  </button>
                )}
              </>
            )}
          </Step>

          <Step n={4} done={done[3] && (current > 3 || current === -1)} active={current === 3 || (current > 3 && phase !== "done")} title="Set your limits">
            <div className="form-row three">
              <label className="field">
                Per payout
                <input inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value.replace(/[^\d.]/g, ""))} disabled={phase !== "idle"} />
              </label>
              <label className="field">
                Per day
                <input inputMode="decimal" value={daily} onChange={(e) => setDaily(e.target.value.replace(/[^\d.]/g, ""))} disabled={phase !== "idle"} />
              </label>
              <label className="field">
                Valid for (days)
                <input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))} disabled={phase !== "idle"} />
              </label>
            </div>
            {!limitsOk && <p className="fine" role="alert">The daily limit must be at least the per-payout limit, and 1–365 days.</p>}
          </Step>

          <Step n={5} done={done[4]} active={current === 4} busy={phase === "wallet" || phase === "mining"} title="Create it on QDay Aevum">
            {phase === "done" && made ? (
              <div className="notice good celebrate" role="status">
                <span className="headline good">Your treasury is live</span>
                <span>Payouts from it now need your wallet and a one-time key.</span>
                {hash && <TxLink hash={hash} />}
                <button className="btn small" onClick={() => router.push("/dashboard")}>
                  Open my treasury →
                </button>
              </div>
            ) : (
              <>
                <button className="btn" onClick={create} disabled={current !== 4 || phase !== "idle"}>
                  {phase === "wallet" ? "Confirm in your wallet…" : phase === "mining" ? "Creating on Aevum…" : "Create treasury"}
                </button>
                {hash && phase === "mining" && <TxLink hash={hash} />}
              </>
            )}
            {error && (
              <div className="notice bad" role="alert">
                {error}
              </div>
            )}
          </Step>
        </ol>

        <aside className="card info stack" aria-label="What you are making">
          <h2>What you get</h2>
          <ul className="perks">
            <li>
              <b>Two keys per payout.</b> Your wallet plus a one-time key a quantum computer can&apos;t forge.
            </li>
            <li>
              <b>Hard limits.</b> {cap || "0"} tUSD8 per payout, {daily || "0"} per day, for {days || "0"} days. Raising them needs a one-time key.
            </li>
            <li>
              <b>Allowlist only.</b> Money can only go to payees you approve.
            </li>
            <li>
              <b>No gas for payouts.</b> Our relayer submits them.
            </li>
            <li>
              <b>Instant off switch.</b> Pause or revoke any time.
            </li>
          </ul>
          <p className="fine">
            Testnet only ({net.chain.id === aevumTestnet.id ? "QDay Aevum" : net.label}). Test tokens have no value.
          </p>
        </aside>
      </div>
    </div>
  );
}
