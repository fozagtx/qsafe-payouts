"use client";

import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { parseUnits, type Address, type Hash } from "viem";
import { useAccount, useConfig } from "wagmi";
import { readContract, waitForTransactionReceipt } from "wagmi/actions";
import { treasuryAbi } from "@aevum-kit/aevum";
import { TxLink } from "@/components/TxLink";
import { useToken } from "@/components/useToken";
import { explain } from "@/lib/errors";
import { payeesFrom, useTreasuryEvents } from "@/lib/events";
import { randomId, short, usd } from "@/lib/format";
import { clearPending, inSeconds, payoutJson, relay, savePending, signPayoutEcdsa, signPayoutWots } from "@/lib/hybrid";
import { loadKeys, treeFor } from "@/lib/keystore";
import { useNetwork } from "@/lib/network";
import { blockedReason, useTreasury } from "@/lib/treasury";
import { saveDrill, type AttackResult } from "@/lib/drills";

export default function DrillPage() {
  const { net, isDemo } = useNetwork();
  const config = useConfig();
  const { address, isConnected, chainId } = useAccount();
  const onChain = isConnected && chainId === net.chain.id;
  const { address: treasury, state: s, refetch } = useTreasury();
  const events = useTreasuryEvents();
  const payees = payeesFrom(events.data?.logs);
  const token = useToken();
  const isOwner = Boolean(s && address && s.owner.toLowerCase() === address.toLowerCase());

  const [payee, setPayee] = useState("");
  const [attack, setAttack] = useState<AttackResult | null>(null);
  const [attackBusy, setAttackBusy] = useState(false);
  const [attackErr, setAttackErr] = useState<string | null>(null);
  const [real, setReal] = useState<{ hash: Hash; status?: string; leaf: number; stage: string; before?: bigint; after?: bigint } | null>(null);
  const [realBusy, setRealBusy] = useState(false);
  const [realErr, setRealErr] = useState<string | null>(null);

  useEffect(() => {
    if (!payee && payees[0]) setPayee(payees[0]);
  }, [payee, payees]);

  const drill = useQuery({
    queryKey: ["drill-status", net.chain.id],
    queryFn: async () => (await fetch(`/api/drill?chainId=${net.chain.id}`)).json() as Promise<{ enabled: boolean; mine: boolean }>,
  });

  /** Server plays the thief on the demo treasury (it holds that owner key); on yours, your own wallet does. */
  const serverAttack = isDemo && Boolean(drill.data?.enabled);
  const canAttack = serverAttack || (!isDemo && Boolean(drill.data?.mine));

  async function attackWithWallet(): Promise<AttackResult> {
    if (!treasury || !s || !address) throw new Error("Connect the owner wallet first.");
    const amount = s.balance < s.perPayoutCap ? s.balance : s.perPayoutCap;
    if (amount === 0n) throw new Error("Deposit some tUSD8 first, so the test has something to move.");
    const p = { payoutId: randomId(), payee: payee as Address, amount, nonce: s.nonce, deadline: inSeconds(3600) };
    // Your wallet signs exactly what a thief holding your key would sign. The server adds a fake one-time key and sends it.
    const ecdsaSig = await signPayoutEcdsa(config, address, net.chain.id, treasury, p);
    const res = await fetch("/api/drill", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chainId: net.chain.id, treasury, payout: payoutJson(p), ecdsaSig }),
    });
    const body = (await res.json()) as AttackResult & { error?: string };
    if (!res.ok || !body.hash) throw new Error(body.error ?? "The test couldn’t run.");
    return body;
  }

  async function runAttack() {
    if (!treasury) return;
    setAttackBusy(true);
    setAttackErr(null);
    setAttack(null);
    try {
      let data: AttackResult;
      if (serverAttack) {
        const res = await fetch("/api/drill", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chainId: net.chain.id, payee }),
        });
        const body = (await res.json()) as AttackResult & { error?: string };
        if (!res.ok || !body.hash) throw new Error(body.error ?? "The test couldn’t run.");
        data = body;
      } else {
        data = await attackWithWallet();
      }
      setAttack(data);
      saveDrill(net.chain.id, treasury, data);
      refetch();
    } catch (e) {
      console.error("[drill] attack failed", e);
      setAttackErr(explain(e));
    } finally {
      setAttackBusy(false);
    }
  }

  async function runReal() {
    if (!treasury || !s || !address) return;
    setRealBusy(true);
    setRealErr(null);
    setReal(null);
    try {
      const p = { payoutId: randomId(), payee: payee as Address, amount: realAmount, nonce: s.nonce, deadline: inSeconds(3600) };
      const before = s.balance;
      const ecdsaSig = await signPayoutEcdsa(config, address, net.chain.id, treasury, p);
      const wots = signPayoutWots(net.chain.id, treasury, s, p);
      const req = { action: "executePayout" as const, chainId: net.chain.id, payout: payoutJson(p), ecdsaSig, wots };
      savePending(req, treasury);
      localStorage.setItem(`qsafe:memo:${p.payoutId}`, "Security test: payout with both keys");
      const hash = await relay(req, treasury);
      setReal({ hash, leaf: wots.leafIndex, stage: "Waiting for the block…" });
      const r = await waitForTransactionReceipt(config, { hash, chainId: net.chain.id });
      clearPending(net.chain.id, treasury);
      const after = await readContract(config, { address: treasury, abi: treasuryAbi, functionName: "balance", chainId: net.chain.id });
      setReal({ hash, leaf: wots.leafIndex, status: r.status, stage: r.status === "success" ? "Paid" : "Reverted", before, after });
      refetch();
      events.refetch();
    } catch (e) {
      setRealErr(explain(e));
    } finally {
      setRealBusy(false);
    }
  }

  const haveKeys = Boolean(treasury && s && typeof window !== "undefined" && treeFor(loadKeys(net.chain.id, treasury), s.merkleRoot));
  const blocked = s ? blockedReason(s) : null;
  const realProblem = !isConnected
    ? "Connect the owner wallet."
    : !onChain
      ? `Switch to ${net.chain.name}.`
      : !isOwner
        ? "Connect the owner wallet."
        : !haveKeys
          ? "Load the seed backup on Keys & policy first."
          : blocked;

  const realAmount = (() => {
    const small = parseUnits("0.01", token.decimals);
    if (!s) return small;
    return [small, s.perPayoutCap, s.balance].reduce((a, b) => (b < a ? b : a));
  })();
  const stealAmount = s ? (s.balance < s.perPayoutCap ? s.balance : s.perPayoutCap) : 0n;
  const blocked2 = attack?.status === "reverted";
  const sym = token.symbol;
  const fmt = (v?: string | bigint) => (v === undefined ? "…" : usd(BigInt(v), token.decimals));

  return (
    <div className="shell">
      <div className="page-head">
        <div>
          <h1>Quantum attack drill</h1>
          <p className="lede">A test run you can check yourself: what happens if a quantum computer cracks the owner&apos;s wallet key?</p>
        </div>
        {payees.length > 0 && (
          <label className="field drill-payee">
            Test payout to
            <select value={payee} onChange={(e) => setPayee(e.target.value)}>
              {payees.map((p) => (
                <option key={p} value={p}>
                  {short(p, 8, 6)}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {payees.length === 0 ? (
        <div className="card stack">
          <h2>Add a payee first</h2>
          <p className="sub">The test pays an approved address, so only the quantum-safe check can stop it.</p>
          <a className="btn small" href="/setup">Approve a payee →</a>
        </div>
      ) : (
        <div className="acts">
          <section className={`card act${attack ? (blocked2 ? " act--safe" : " act--lost") : ""}`} aria-label="Test 1: wallet key only">
            <p className="act-num">Test 1 · wallet key only</p>
            <h2>Pay {fmt(stealAmount)} {sym} with only the wallet key</h2>
            <p className="sub">
              {serverAttack
                ? "Signed with the owner's real wallet key, as if a quantum computer had cracked it. The one-time key is missing, so a wrong one is sent."
                : "Your wallet signs the payout, as if its key had been cracked. A wrong one-time key is attached. No gas needed."}
            </p>
            {!attack && (
              <button className="btn warn" disabled={attackBusy || !payee || !canAttack || (!serverAttack && !isOwner) || stealAmount === 0n} onClick={runAttack}>
                {attackBusy ? <span className="btn-busy">{serverAttack ? "Sending the test…" : "Sign the test in your wallet…"}</span> : serverAttack ? "Run the test" : "Test my treasury"}
              </button>
            )}
            {!serverAttack && !isOwner && !attack && <p className="fine">Connect the owner wallet of this treasury.</p>}
            {stealAmount === 0n && s && <p className="fine">The treasury is empty: deposit first so the test has something to move.</p>}
            {attackErr && <div className="notice bad" role="alert">{attackErr}</div>}
            {attack && (
              <div className="verdict-box" role="status">
                <span className={`verdict-big ${blocked2 ? "good" : "bad"}`}>{blocked2 ? "Blocked" : "Paid out"}</span>
                <span className="verdict-line">{blocked2 ? "The contract rejected the wrong one-time key." : attack.message}</span>
                <dl className="kv mini">
                  <dt>Balance</dt>
                  <dd className="mono">
                    {fmt(attack.balanceBefore)} → {fmt(attack.balanceAfter)} {sym}
                    {attack.balanceBefore === attack.balanceAfter && <b className="ok-tag">unchanged</b>}
                  </dd>
                  <dt>Reason</dt>
                  <dd className="mono">{attack.reason}</dd>
                  <dt>Proof</dt>
                  <dd>
                    <TxLink hash={attack.hash} /> · block {attack.blockNumber}
                  </dd>
                </dl>
                <button className="linklike fine" onClick={() => setAttack(null)}>Run it again</button>
              </div>
            )}
          </section>

          <section className={`card act${real?.status === "success" ? " act--safe" : ""}${!attack ? " act--waiting" : ""}`} aria-label="Test 2: both keys">
            <p className="act-num">Test 2 · both keys</p>
            <h2>Pay {fmt(realAmount)} {sym}</h2>
            <p className="sub">The owner signs with the wallet and the next one-time key. Our relayer pays the gas.</p>
            {!real?.status && (
              <button className="btn" disabled={realBusy || !payee || Boolean(realProblem)} onClick={runReal}>
                {realBusy ? <span className="btn-busy">{real ? "Waiting for the block…" : "Sign in your wallet…"}</span> : "Pay with both keys"}
              </button>
            )}
            {realProblem && !real && <p className="fine">{realProblem}</p>}
            {realErr && <div className="notice bad" role="alert">{realErr}</div>}
            {real?.status && (
              <div className="verdict-box" role="status">
                <span className={`verdict-big ${real.status === "success" ? "good" : "bad"}`}>{real.status === "success" ? "Paid" : "Failed"}</span>
                <span className="verdict-line">Both keys checked. One-time key #{real.leaf} is now used up.</span>
                <dl className="kv mini">
                  <dt>Balance</dt>
                  <dd className="mono">
                    {fmt(real.before)} → {fmt(real.after)} {sym}
                  </dd>
                  <dt>Proof</dt>
                  <dd>
                    <TxLink hash={real.hash} />
                  </dd>
                </dl>
              </div>
            )}
          </section>

          <aside className="card info act-why" aria-label="Why test 1 fails">
            <p className="act-num">Why test 1 fails</p>
            <ol className="why">
              <li><b>Wallet keys</b> can be cracked by a large quantum computer. Test 1&apos;s wallet signature is valid.</li>
              <li><b>One-time keys</b> are hash-based. Quantum computers can&apos;t reverse hashes, so a valid one can&apos;t be made without the owner&apos;s seed.</li>
              <li><b>The contract</b> needs both, so the payout reverts and every token stays put.</li>
            </ol>
          </aside>
        </div>
      )}
    </div>
  );
}
