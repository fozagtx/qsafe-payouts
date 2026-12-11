import { txUrl } from "@aevum-kit/aevum";
import Link from "next/link";
import { AuroraHero } from "@/components/AuroraHero";
import { Mark } from "@/components/Mark";
import { NotchNavbar } from "@/components/NotchNavbar";
import { OpenAppButton } from "@/components/OpenAppButton";
import { RevealObserver } from "@/components/Reveal";
import { short, usd } from "@/lib/format";
import { repoUrl } from "@/lib/env";
import { landingData, type LandingData } from "@/lib/server/chain";

export const dynamic = "force-dynamic";

const BUILT_ON = ["QDay Aevum", "tUSD8", "WOTS+", "keccak256", "EIP-712", "EIP-3009", "Foundry", "viem · wagmi"];

function Check({ children }: { children: React.ReactNode }) {
  return (
    <li>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden>
        <path d="M3 8.5l3 3 7-7" stroke="currentColor" strokeWidth="1.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      {children}
    </li>
  );
}

/** Two-tone headline: the tail fades to grey. */
function Split({ lead, tail }: { lead: string; tail: string }) {
  return (
    <>
      {lead} <span className="lp-fade">{tail}</span>
    </>
  );
}

function LiveBoard({ d }: { d: LandingData }) {
  return (
    <div className="lp-board">
      <div className="lp-board-head">
        <span>
          {d.live && <span className="lp-ticker-dot" aria-hidden />} {d.live ? "Live from QSafeTreasury" : "QSafeTreasury activity"}
        </span>
        <Link href="/activity">All activity →</Link>
      </div>
      <table className="lp-table">
        <thead>
          <tr>
            <th>Event</th>
            <th>Amount</th>
            <th>Who</th>
            <th>One-time key</th>
            <th>Block</th>
            <th>Tx</th>
          </tr>
        </thead>
        <tbody>
          {d.rows.length === 0 && (
            <tr>
              <td colSpan={6} className="lp-empty">
                {d.live ? "No activity yet. The first payout will show up here, read from the chain." : "Not deployed to QDay Aevum testnet yet. Real transactions will show up here once it is."}
              </td>
            </tr>
          )}
          {d.rows.slice(0, 6).map((r) => (
            <tr key={`${r.tx}-${r.label}`}>
              <td>
                <span className="lp-tok">
                  <span className="lp-ava">{r.kind === "payout" ? "PO" : r.kind === "deposit" ? "DE" : r.kind === "payee" ? "AL" : "KY"}</span>
                  <span>
                    <b>{r.label}</b>
                  </span>
                </span>
              </td>
              <td className="lp-num">{r.amount !== undefined ? `${usd(r.amount)} tUSD8` : "—"}</td>
              <td className="lp-num lp-dim">{r.who ? short(r.who) : "—"}</td>
              <td>
                {r.leaf !== undefined ? <span className="lp-chip lp-chip--good">#{r.leaf} spent</span> : <span className="lp-chip">—</span>}
              </td>
              <td className="lp-num lp-dim">{r.block.toString()}</td>
              <td className="lp-num">
                {d.hasExplorer ? (
                  <a href={txUrl(r.tx)} target="_blank" rel="noreferrer">
                    {short(r.tx, 6, 4)} ↗
                  </a>
                ) : (
                  short(r.tx, 6, 4)
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TxRef({ d, tx }: { d: LandingData; tx: `0x${string}` }) {
  return d.hasExplorer ? (
    <a href={txUrl(tx)} target="_blank" rel="noreferrer">
      {short(tx, 6, 4)} ↗
    </a>
  ) : (
    <>{short(tx, 6, 4)}</>
  );
}

/** Shown in place of a card when there is nothing real to show yet. */
function NotYet({ title }: { title: string }) {
  return (
    <div className="lp-mock">
      <div className="lp-mock-head">
        <span>{title}</span>
      </div>
      <p className="lp-receipt-note">This fills in from QDay Aevum testnet once the treasury has real activity.</p>
    </div>
  );
}

function PayoutCard({ d }: { d: LandingData }) {
  const p = d.lastPayout;
  if (!d.live || !p) return <NotYet title="Latest payout" />;
  const rows: [string, React.ReactNode][] = [
    ["Wallet signed", "ECDSA · EIP-712"],
    [`One-time key #${p.leaf} signed`, "WOTS+ · 67 hash chains"],
    ["Relayer paid the gas", "owner paid nothing"],
    ["Contract checked both", <TxRef key="tx" d={d} tx={p.tx} />],
  ];
  return (
    <div className="lp-mock">
      <div className="lp-mock-head">
        <span>
          Latest payout · {usd(p.amount ?? 0n)} tUSD8 → {p.who ? short(p.who) : "—"}
        </span>
        <span className="lp-chip lp-chip--good">on-chain</span>
      </div>
      <div className="lp-receipt">
        {rows.map(([k, v]) => (
          <div key={k}>
            <span>✓ {k}</span>
            <span className="lp-num">{v}</span>
          </div>
        ))}
      </div>
      <p className="lp-receipt-note">Block {p.block.toString()}. Both signatures cover the payee, amount, nonce, deadline, chain and contract.</p>
    </div>
  );
}

function AttackCard({ d }: { d: LandingData }) {
  const a = d.attack;
  if (!d.live || !a) return <NotYet title="Attack drill" />;
  return (
    <div className="lp-mock">
      <div className="lp-mock-head">
        <span>Attack drill · block {a.block.toString()}</span>
        <span className="lp-chip lp-chip--good">on-chain</span>
      </div>
      <div className="lp-claim">
        <span className="lp-claim-mark">
          <Mark size={34} />
        </span>
        <b>{a.reverted ? "Theft blocked" : "Theft went through"}</b>
        <p>Real owner wallet signature, fake one-time key. The transaction was mined and {a.reverted ? "reverted" : "succeeded"}.</p>
        <div className="lp-claim-row">
          <span>Tried to take {usd(a.amount)} tUSD8</span>
          <span className="lp-num">
            <TxRef d={d} tx={a.tx} />
          </span>
        </div>
        <div className="lp-claim-row">
          <span>Treasury balance now</span>
          <span className="lp-num">{usd(d.balance)} tUSD8</span>
        </div>
        <Link href="/drill" className="lp-btn lp-btn--ink lp-btn--sm" style={{ alignSelf: "stretch", justifyContent: "center" }}>
          Run the attack yourself
        </Link>
      </div>
    </div>
  );
}

function PolicyCard({ d }: { d: LandingData }) {
  if (!d.live) return <NotYet title="Treasury limits" />;
  const expires = new Date(Number(d.expiresAt) * 1000).toISOString().slice(0, 10);
  const rows: [string, string][] = [
    ["Per payout", `${usd(d.perPayoutCap)} tUSD8`],
    ["Per day", `${usd(d.dailyCap)} tUSD8 · resets 00:00 UTC`],
    ["Payees", `${d.payees} approved`],
    ["Expires", expires],
    ["Loosen any of these", "wallet + one-time key"],
  ];
  return (
    <div className="lp-mock">
      <div className="lp-mock-head">
        <span>Demo treasury limits</span>
        <span className="lp-chip lp-chip--good">read live</span>
      </div>
      <div className="lp-receipt">
        {rows.map(([k, v]) => (
          <div key={k}>
            <span>{k}</span>
            <span className="lp-num">{v}</span>
          </div>
        ))}
      </div>
      <p className="lp-receipt-note">Tightening (lower caps, remove a payee, pause, revoke) needs only the wallet: it can never help a thief.</p>
    </div>
  );
}

const TIMELINE: { when: string; bad: [string, string, string]; good: [string, string, string] }[] = [
  {
    when: "Today · normal payouts",
    bad: ["One ECDSA key runs the treasury", "Every transaction it signs publishes the public key.", "auth: ECDSA"],
    good: ["Two approvals per payout", "The wallet and a one-time hash-based key sign the same digest.", "auth: ECDSA + WOTS+"],
  },
  {
    when: "Q-Day",
    bad: ["The key is recovered", "Shor's algorithm turns the public key into the private key.", "attacker = owner"],
    good: ["The key is recovered too", "The attacker can forge the wallet signature. That's all.", "attacker ≠ owner"],
  },
  {
    when: "Q-Day + 1 block",
    bad: ["Caps raised, treasury drained", "The same key that set the limits removes them.", "balance: 0"],
    good: ["Drain reverts", "No hash preimage, no one-time signature: BadHashSignature.", "balance: unchanged"],
  },
  {
    when: "After",
    bad: ["Nothing to check", "The theft looks like a normal owner transaction.", "proof: none"],
    good: ["Pause, rotate, carry on", "The blocked attempt is on the explorer next to the real payouts.", "proof: tx hash"],
  },
];

export default async function LandingPage() {
  const d = await landingData();

  return (
    <>
      <RevealObserver />
      <NotchNavbar />

      <AuroraHero className="lp-hero" id="top">
        <div className="lp-hero-center">
          <Link href="/drill" className="lp-badge lp-rise">
            <span className="lp-badge-tag">{d.live ? "Live" : "Testnet"}</span>
            {d.live ? `${d.payouts} hybrid payout${d.payouts === 1 ? "" : "s"} on ${d.network}` : "Built for QDay Aevum testnet"}
            <span aria-hidden>→</span>
          </Link>
          <h1 className="lp-rise d1">
            <Split lead="Stablecoin payouts" tail="a quantum computer can&apos;t steal." />
          </h1>
          <p className="lp-sub lp-rise d2">
            Quantum computers will one day crack normal wallet keys. That day is called Q-Day. QSafe makes every payout also need a
            one-time quantum-safe key, so a cracked wallet alone can&apos;t move funds.
          </p>
          <div className="lp-actions lp-rise d3">
            <OpenAppButton className="lp-btn lp-btn--ink" />
            <Link className="lp-btn lp-btn--outline" href="/drill">
              Try the attack drill
            </Link>
          </div>
        </div>
        <div className="lp-hero-board lp-rise d3">
          <LiveBoard d={d} />
        </div>
      </AuroraHero>

      <div className="lp-rails">
        <section className="lp-built" aria-label="Built on">
          <p>Built on and verified with</p>
          <div className="lp-built-track">
            <div className="lp-built-run">
              {[...BUILT_ON, ...BUILT_ON].map((b, i) => (
                <span key={i}>
                  <span aria-hidden style={{ display: "inline-flex", color: "var(--ink-3)" }}>
                    <Mark size={18} />
                  </span>
                  {b}
                </span>
              ))}
            </div>
          </div>
        </section>

        {d.live && (
        <section className="lp-stats" aria-label="On chain now">
          <div>
            <b>{usd(d.balance)}</b>
            <span>tUSD8 held by the treasury</span>
          </div>
          <div>
            <b>{d.payouts}</b>
            <span>payouts with two approvals</span>
          </div>
          <div>
            <b>{usd(d.paidOut)}</b>
            <span>tUSD8 paid out</span>
          </div>
          <div>
            <b>{d.keysUsed}</b>
            <span>one-time keys spent, each exactly once</span>
          </div>
        </section>
        )}

        <section className="lp-sect lp-reveal" id="how">
          <p className="lp-kicker">The problem, told plainly</p>
          <h2 className="lp-h2 lp-center">
            <Split lead="Every treasury today" tail="is one stolen key from empty." />
          </h2>
          <p className="lp-lead lp-center">
            Q-Day is the day a quantum computer can work out a wallet&apos;s private key from its public key. Here is the same treasury on
            that day, twice.
          </p>
          <div className="lp-versus">
            <div className="lp-versus-head">
              <span>ECDSA only</span>
              <span />
              <span>QSafe hybrid approval</span>
            </div>
            {TIMELINE.map((t, i) => (
              <div className="lp-versus-row" key={t.when}>
                <div className="lp-bad">
                  <h3>– {t.bad[0]}</h3>
                  <p>{t.bad[1]}</p>
                  <code>{t.bad[2]}</code>
                </div>
                <div className="lp-when">
                  <small>0{i + 1}</small>
                  {t.when}
                </div>
                <div className="lp-good-col">
                  <h3>✓ {t.good[0]}</h3>
                  <p>{t.good[1]}</p>
                  <code>{t.good[2]}</code>
                </div>
              </div>
            ))}
            <div className="lp-versus-row lp-versus-sum">
              <div className="lp-bad">
                <b className="lp-big lp-big--bad">−100%</b>
                <p>of the treasury, in one owner-signed transaction</p>
              </div>
              <div className="lp-when">→</div>
              <div className="lp-good-col">
                <b className="lp-big lp-big--good">0 tUSD8</b>
                <p>moved by the attacker: the contract rejects the drain</p>
              </div>
            </div>
          </div>
          <p className="lp-footnote">The QSafe column is exactly what QSafeTreasury enforces. The drill page reproduces it on-chain.</p>
        </section>

        <section className="lp-sect lp-split lp-reveal" id="products">
          <div>
            <p className="lp-kicker">Hybrid approval</p>
            <h2 className="lp-h2">
              <Split lead="Two signatures," tail="zero gas for the owner." />
            </h2>
            <p className="lp-lead">
              Review a payout, sign it with your wallet, and the browser signs the same digest with the next one-time key. The relayer
              submits and pays the gas in tQDAY.
            </p>
            <ul className="lp-checks">
              <Check>ECDSA EIP-712 plus WOTS+ over the same digest</Check>
              <Check>16 one-time keys per tree, each usable once, logged on-chain</Check>
              <Check>Receipts with the key used and an explorer link</Check>
            </ul>
            <Link href="/payouts" className="lp-try">
              Make a payout →
            </Link>
          </div>
          <PayoutCard d={d} />
        </section>

        <section className="lp-sect lp-split lp-split--flip lp-reveal">
          <div>
            <p className="lp-kicker">Q-Day drill</p>
            <h2 className="lp-h2">
              <Split lead="Watch a stolen key" tail="fail on-chain." />
            </h2>
            <p className="lp-lead">
              We give a thief the owner&apos;s real wallet key and send their theft to the chain for real. It is mined and reverts.
              Then the real owner pays, and it succeeds.
            </p>
            <ul className="lp-checks">
              <Check>Two transactions, side by side, both on the explorer</Check>
              <Check>Revert reason decoded: BadHashSignature</Check>
              <Check>Blocked attempts listed in the activity trail</Check>
            </ul>
            <Link href="/drill" className="lp-try">
              Run the drill →
            </Link>
          </div>
          <AttackCard d={d} />
        </section>

        <section className="lp-sect lp-split lp-reveal">
          <div>
            <p className="lp-kicker">Treasury controls</p>
            <h2 className="lp-h2">
              <Split lead="Limits a thief" tail="can't loosen." />
            </h2>
            <p className="lp-lead">
              Allowlist, per-payout cap, daily cap and expiry bound every payout. Raising any of them needs a one-time key; lowering them,
              pausing or revoking takes one wallet click.
            </p>
            <ul className="lp-checks">
              <Check>Pause and revoke instantly</Check>
              <Check>Revoke returns the whole balance to the owner</Check>
              <Check>Key rotation approved by the current tree</Check>
            </ul>
            <Link href="/setup" className="lp-try">
              Set the policy →
            </Link>
          </div>
          <PolicyCard d={d} />
        </section>

        <section className="lp-tiers lp-reveal">
          <Link href="/payouts">
            <span className="lp-tier-tag">PAY</span>
            <b>Gasless hybrid payouts</b>
            <p>Allowlisted payees, caps checked before you sign, so a failed payout never wastes a one-time key.</p>
          </Link>
          <Link href="/drill">
            <span className="lp-tier-tag">DRILL</span>
            <b>Q-Day, on demand</b>
            <p>An attacker with the owner key, a real reverted transaction, and the real payout right after.</p>
          </Link>
          <Link href="/activity">
            <span className="lp-tier-tag">AUDIT</span>
            <b>Every key, every payout</b>
            <p>Payouts, deposits, key uses, policy changes and blocked attempts, with explorer links.</p>
          </Link>
        </section>
      </div>

      <section className="lp-ink">
        <div className="lp-ink-inner lp-reveal">
          <h2 className="lp-h2 lp-center">
            <Split lead="A treasury a quantum computer" tail="can't drain." />
          </h2>
          <div className="lp-ink-grid">
            <div>
              <b>2</b>
              <span>independent signatures on every payout and every loosened rule</span>
            </div>
            <div>
              <b>67</b>
              <span>keccak256 hash chains in each one-time signature</span>
            </div>
            <div>
              <b>16</b>
              <span>one-time keys per tree, the last one kept for rotation</span>
            </div>
            <div>
              <b>~360k</b>
              <span>gas per hybrid payout, measured in our fork tests</span>
            </div>
          </div>
        </div>
      </section>

      <div className="lp-rails">
        <section className="lp-sect lp-faq lp-reveal" id="faq">
          <h2 className="lp-h2">FAQs</h2>
          <div className="lp-faq-item">
            <strong>What is Q-Day?</strong>
            <span>
              The day a quantum computer becomes strong enough to break ECDSA, the signature scheme behind almost every crypto wallet. From
              then on, anyone who has seen your public key can sign as you.
            </span>
          </div>
          <div className="lp-faq-item">
            <strong>What is QSafe Payouts?</strong>
            <span>
              A tUSD8 treasury contract on QDay Aevum plus an app to run it. Payouts go to allowlisted payees within caps, and each one needs
              the owner&apos;s ECDSA signature and a one-time WOTS+ hash-based signature.
            </span>
          </div>
          <div className="lp-faq-item">
            <strong>Why hash-based signatures?</strong>
            <span>
              Their security rests only on keccak256 preimage resistance, which quantum computers barely dent. ECDSA rests on discrete
              logarithms, which Shor&apos;s algorithm breaks.
            </span>
          </div>
          <div className="lp-faq-item">
            <strong>Where do the one-time keys live?</strong>
            <span>
              They are derived from a master seed generated in your browser and saved to a backup file. Only the Merkle root of their public
              keys is on-chain.
            </span>
          </div>
          <div className="lp-faq-item">
            <strong>What can a stolen wallet key still do?</strong>
            <span>
              Pause, revoke, withdraw to the owner address or tighten limits. All of these stop payouts or return funds to the owner: denial
              of service, never theft.
            </span>
          </div>
          <div className="lp-faq-item">
            <strong>Is it on mainnet?</strong>
            <span>Not yet. It runs on QDay Aevum testnet (chain 44005) with test tUSD8.</span>
          </div>
        </section>

        <section className="lp-sect lp-reveal" style={{ paddingTop: 0 }}>
          <div className="lp-band">
            <div>
              <h2>Make your treasury safe before Q-Day.</h2>
              <p>Two signatures per payout, caps a thief can&apos;t raise, and a drill that proves it on-chain.</p>
            </div>
            <div className="lp-actions">
              <OpenAppButton className="lp-btn lp-btn--ink" />
              <Link className="lp-btn lp-btn--outline" href="/docs">
                Read the docs
              </Link>
            </div>
          </div>
        </section>
      </div>

      <footer className="lp-foot">
        <span>QSafe Payouts · hybrid post-quantum approval for tUSD8 on QDay Aevum · testnet</span>
        <span>
          <Link href="/drill">Attack drill</Link> · <Link href="/docs">Docs</Link> ·{" "}
          <a href={repoUrl} target="_blank" rel="noreferrer">
            GitHub
          </a>
        </span>
      </footer>
    </>
  );
}
