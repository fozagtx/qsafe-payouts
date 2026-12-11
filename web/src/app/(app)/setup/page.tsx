"use client";

import { treasuryAbi } from "@aevum-kit/aevum";
import { ACTIONS, policyData, type KeyTree } from "@qsafe/hashsig";
import { useEffect, useState, type ChangeEvent } from "react";
import { isAddress, parseUnits, type Address, type Hash } from "viem";
import { useAccount, useConfig } from "wagmi";
import { waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { Leaves } from "@/components/Leaves";
import { TxLink } from "@/components/TxLink";
import { useToken } from "@/components/useToken";
import { explain } from "@/lib/errors";
import { payeesFrom, useTreasuryEvents } from "@/lib/events";
import { short, usd } from "@/lib/format";
import { clearPending, relay, savePending, signPolicy, type RelayRequest } from "@/lib/hybrid";
import { addTree, downloadJson, importBackup, loadKeys, newPendingTree, treeFor } from "@/lib/keystore";
import { useNetwork } from "@/lib/network";
import { usableLeaves, useTreasury } from "@/lib/treasury";

type Msg = { kind: "good" | "bad" | "warn"; text: string; hash?: Hash } | null;

function Result({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return (
    <div className={`notice ${msg.kind}`} role={msg.kind === "bad" ? "alert" : "status"}>
      <span>{msg.text}</span>
      {msg.hash && <TxLink hash={msg.hash} />}
    </div>
  );
}

export default function SetupPage() {
  const { net } = useNetwork();
  const config = useConfig();
  const { address, isConnected, chainId } = useAccount();
  const onChain = isConnected && chainId === net.chain.id;
  const { address: treasury, state: s, refetch } = useTreasury();
  const events = useTreasuryEvents();
  const payees = payeesFrom(events.data?.logs);
  const token = useToken();
  const isOwner = Boolean(s && address && s.owner.toLowerCase() === address.toLowerCase());

  const [keysVersion, setKeysVersion] = useState(0);
  const [haveKeys, setHaveKeys] = useState(false);
  const [keyMsg, setKeyMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [payeeMsg, setPayeeMsg] = useState<Msg>(null);
  const [limitMsg, setLimitMsg] = useState<Msg>(null);
  const [rotMsg, setRotMsg] = useState<Msg>(null);
  const [newPayee, setNewPayee] = useState("");
  const [cap, setCap] = useState("");
  const [daily, setDaily] = useState("");
  const [days, setDays] = useState("30");
  const [fresh, setFresh] = useState<KeyTree | null>(null);

  useEffect(() => {
    if (!treasury || !s) return;
    try {
      setHaveKeys(Boolean(treeFor(loadKeys(net.chain.id, treasury), s.merkleRoot)));
    } catch (e) {
      setKeyMsg({ kind: "bad", text: explain(e) });
    }
  }, [treasury, s, net.chain.id, keysVersion]);

  useEffect(() => {
    if (s && !cap) {
      setCap(usd(s.perPayoutCap).replace(/,/g, ""));
      setDaily(usd(s.dailyCap).replace(/,/g, ""));
    }
  }, [s, cap]);

  const canHybrid = Boolean(onChain && isOwner && haveKeys && s && !s.revoked);
  const hybridHint = !isConnected
    ? "Connect the owner wallet."
    : !onChain
      ? `Switch to ${net.chain.name}.`
      : !isOwner
        ? "Only the treasury owner can approve changes."
        : !haveKeys
          ? "Load your seed backup first (section 1)."
          : null;

  async function onBackup(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !treasury) return;
    try {
      importBackup(net.chain.id, treasury, await file.text());
      setKeysVersion((v) => v + 1);
      setKeyMsg({ kind: "good", text: "Seed backup loaded into this browser." });
    } catch (err) {
      setKeyMsg({ kind: "bad", text: explain(err) });
    }
    e.target.value = "";
  }

  /** Signs a policy change with both keys and hands it to the relayer. Leaves are consumed on success. */
  async function hybrid(tag: string, build: () => Promise<RelayRequest>, setMsg: (m: Msg) => void, okText: string) {
    if (!treasury) return false;
    setBusy(tag);
    setMsg(null);
    try {
      const req = await build();
      savePending(req, treasury);
      const hash = await relay(req);
      setMsg({ kind: "warn", text: "Submitted. Waiting for the block…", hash });
      const r = await waitForTransactionReceipt(config, { hash, chainId: net.chain.id });
      if (r.status !== "success") throw new Error("The transaction reverted on chain.");
      clearPending(net.chain.id, treasury);
      setMsg({ kind: "good", text: okText, hash });
      refetch();
      events.refetch();
      return true;
    } catch (e) {
      setMsg({ kind: "bad", text: explain(e) });
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function ownerTx(tag: string, fn: () => Promise<Hash>, setMsg: (m: Msg) => void, okText: string) {
    setBusy(tag);
    setMsg(null);
    try {
      const hash = await fn();
      const r = await waitForTransactionReceipt(config, { hash, chainId: net.chain.id });
      if (r.status !== "success") throw new Error("The transaction reverted on chain.");
      setMsg({ kind: "good", text: okText, hash });
      refetch();
      events.refetch();
    } catch (e) {
      setMsg({ kind: "bad", text: explain(e) });
    } finally {
      setBusy(null);
    }
  }

  function addPayee() {
    if (!treasury || !s || !address || !isAddress(newPayee)) return;
    const payee = newPayee as Address;
    void hybrid(
      "payee",
      async () => ({
        action: "setPayee", chainId: net.chain.id, payee, allowed: true,
        auth: await signPolicy(config, address, net.chain.id, treasury, s, ACTIONS.SET_PAYEE, policyData.setPayee(payee, true)),
      }),
      setPayeeMsg,
      `${short(payee)} can now receive payouts.`,
    ).then((ok) => ok && setNewPayee(""));
  }

  function removePayee(payee: Address) {
    if (!treasury) return;
    void ownerTx(
      `rm:${payee}`,
      () => writeContract(config, { address: treasury, abi: treasuryAbi, functionName: "setPayee", args: [payee, false], chainId: net.chain.id, type: "legacy" }),
      setPayeeMsg,
      `${short(payee)} removed. Removing needs only the wallet: it can only tighten the policy.`,
    );
  }

  function saveLimits() {
    if (!treasury || !s || !address) return;
    let c: bigint, d: bigint;
    try {
      c = parseUnits(cap, token.decimals);
      d = parseUnits(daily, token.decimals);
    } catch {
      setLimitMsg({ kind: "bad", text: "Enter the caps as numbers." });
      return;
    }
    const exp = BigInt(Math.floor(Date.now() / 1000) + Math.round(Number(days) * 86400));
    const tighter = c <= s.perPayoutCap && d <= s.dailyCap && exp <= s.expiresAt;
    if (tighter) {
      void ownerTx(
        "limits",
        () => writeContract(config, { address: treasury, abi: treasuryAbi, functionName: "setLimits", args: [c, d, exp], chainId: net.chain.id, type: "legacy" }),
        setLimitMsg,
        "Policy tightened with your wallet alone.",
      );
    } else {
      void hybrid(
        "limits",
        async () => ({
          action: "setLimits", chainId: net.chain.id, perPayoutCap: c.toString(), dailyCap: d.toString(), expiresAt: exp.toString(),
          auth: await signPolicy(config, address, net.chain.id, treasury, s, ACTIONS.SET_LIMITS, policyData.setLimits(c, d, exp)),
        }),
        setLimitMsg,
        "Policy updated with hybrid approval.",
      );
    }
  }

  function rotate() {
    if (!treasury || !s || !address) return;
    const kt = fresh ?? newPendingTree();
    setFresh(kt);
    // Back up the new tree BEFORE it goes live, so a closed tab can't lock the owner out.
    addTree(net.chain.id, treasury, kt);
    downloadJson(`qsafe-seed-backup-${short(treasury, 6, 0)}-tree${s.treeCount + 2}.json`, loadKeys(net.chain.id, treasury));
    void hybrid(
      "rotate",
      async () => ({
        action: "rotateRoot", chainId: net.chain.id, newRoot: kt.root, newPubSeed: kt.pubSeed,
        auth: await signPolicy(config, address, net.chain.id, treasury, s, ACTIONS.ROTATE_ROOT, policyData.rotateRoot(kt.root, kt.pubSeed)),
      }),
      setRotMsg,
      "New key tree is live: 16 fresh one-time keys.",
    ).then((ok) => {
      if (ok) {
        setFresh(null);
        setKeysVersion((v) => v + 1);
      }
    });
  }

  function generateForDeploy() {
    const kt = newPendingTree();
    setFresh(kt);
    downloadJson(`qsafe-seed-backup-${kt.root.slice(2, 10)}.json`, { version: 1, trees: [{ masterSeed: kt.masterSeed, pubSeed: kt.pubSeed, root: kt.root }], signed: {} });
  }

  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">Keys &amp; policy</p>
          <h1>One-time keys and the rules they guard</h1>
          <p className="lede">
            Your one-time WOTS+ keys live in this browser and in your backup file. Only their Merkle root is on-chain. Loosening any rule
            needs one of them, so a stolen wallet key can&apos;t.
          </p>
        </div>
      </div>

      {!treasury ? (
        <div className="card stack">
          <h2>Create a key tree for a new treasury</h2>
          <p className="sub">Generates 16 one-time keys in this browser and downloads the seed backup. Deploy with the root below.</p>
          <button className="btn" onClick={generateForDeploy}>
            Generate key tree
          </button>
          {fresh && (
            <dl className="kv">
              <dt>Root</dt>
              <dd className="hash">{fresh.root}</dd>
              <dt>Public seed</dt>
              <dd className="hash">{fresh.pubSeed}</dd>
            </dl>
          )}
          <p className="fine">
            Then run <code>make keygen</code> (or put this root and seed in <code>contracts/deploy-params.json</code>) and{" "}
            <code>make deploy-aevum ACCOUNT=&lt;keystore&gt;</code>.
          </p>
        </div>
      ) : (
        <div className="stack">
          <section className="card stack">
            <h2>1 · Keys in this browser</h2>
            {s && (
              <div className={`notice ${haveKeys ? "good" : "warn"}`}>
                <span>
                  {haveKeys
                    ? `Loaded. They match the on-chain root ${short(s.merkleRoot, 10, 8)}. ${usableLeaves(s)} one-time keys left for payouts and changes.`
                    : `This browser has no keys for root ${short(s.merkleRoot, 10, 8)}. Load the seed backup made at deploy (examples/keys/qsafe-keys.json or a downloaded backup).`}
                </span>
                <Leaves nextLeaf={s.nextLeaf} />
              </div>
            )}
            <div className="actions">
              <label className="btn small secondary" style={{ cursor: "pointer" }}>
                Load seed backup…
                <input type="file" accept="application/json,.json" onChange={onBackup} hidden />
              </label>
              <button
                className="btn small secondary"
                disabled={!haveKeys}
                onClick={() => downloadJson(`qsafe-seed-backup-${short(treasury, 6, 0)}.json`, loadKeys(net.chain.id, treasury))}
              >
                Download backup
              </button>
            </div>
            <p className="fine">The backup holds your secret master seed. Anyone with it AND your wallet key can approve payouts. Keep it offline.</p>
            <Result msg={keyMsg} />
          </section>

          <div className="grid-2">
            <section className="card stack">
              <h2>2 · Payee allowlist</h2>
              <p className="sub">Adding a payee uses one one-time key. Removing one only needs your wallet.</p>
              <label className="field">
                New payee address
                <input value={newPayee} placeholder="0x…" onChange={(e) => setNewPayee(e.target.value.trim())} />
              </label>
              <button className="btn" disabled={!canHybrid || !isAddress(newPayee) || Boolean(busy)} onClick={addPayee}>
                {busy === "payee" ? "Approving…" : "Add with hybrid approval"}
              </button>
              {hybridHint && <p className="fine">{hybridHint}</p>}
              <ul className="lines" style={{ listStyle: "none", padding: 0 }}>
                {payees.map((p) => (
                  <li key={p} className="line mono">
                    <span>{short(p, 10, 8)}</span>
                    <button className="btn small ghost" disabled={!onChain || !isOwner || Boolean(busy)} onClick={() => removePayee(p)}>
                      {busy === `rm:${p}` ? "Removing…" : "Remove"}
                    </button>
                  </li>
                ))}
              </ul>
              <Result msg={payeeMsg} />
            </section>

            <section className="card stack">
              <h2>3 · Caps and expiry</h2>
              <p className="sub">Lowering caps or shortening expiry needs only your wallet. Any increase needs a one-time key.</p>
              <div className="form-row">
                <label className="field">
                  Per payout ({token.symbol})
                  <input inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value.replace(/[^\d.]/g, ""))} />
                </label>
                <label className="field">
                  Per day ({token.symbol})
                  <input inputMode="decimal" value={daily} onChange={(e) => setDaily(e.target.value.replace(/[^\d.]/g, ""))} />
                </label>
                <label className="field">
                  Expires in (days)
                  <input inputMode="numeric" value={days} onChange={(e) => setDays(e.target.value.replace(/[^\d.]/g, ""))} />
                </label>
              </div>
              <button className="btn" disabled={!onChain || !isOwner || Boolean(busy) || !s || s.revoked} onClick={saveLimits}>
                {busy === "limits" ? "Saving…" : "Save policy"}
              </button>
              <Result msg={limitMsg} />
            </section>
          </div>

          <section className="card stack">
            <h2>4 · Rotate to a new key tree</h2>
            <p className="sub">
              When keys run low, generate 16 new ones. The current tree approves the switch with its reserved last key, so you can never get
              locked out. The new backup downloads before anything is sent.
            </p>
            <button className="btn" disabled={!canHybrid || Boolean(busy)} onClick={rotate}>
              {busy === "rotate" ? "Rotating…" : "Generate and rotate"}
            </button>
            {fresh && <p className="fine mono">New root {fresh.root}</p>}
            <Result msg={rotMsg} />
          </section>
        </div>
      )}
    </main>
  );
}
