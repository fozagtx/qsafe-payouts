import type { Metadata } from "next";
import { addressUrl, links, TUSD8_ADDRESS } from "@aevum-kit/aevum";
import { GitHubIcon } from "@/components/Icons";
import { networks, repoUrl } from "@/lib/env";

export const metadata: Metadata = { title: "Docs" };

const sections = [
  { id: "why", label: "Why" },
  { id: "how", label: "How hybrid approval works" },
  { id: "wots", label: "The one-time keys" },
  { id: "controls", label: "Treasury controls" },
  { id: "threats", label: "Threat model" },
  { id: "addresses", label: "Addresses" },
  { id: "run", label: "Run it yourself" },
  { id: "limits", label: "Known limits" },
];

function Code({ children }: { children: string }) {
  return (
    <pre className="code">
      <code>{children.trim()}</code>
    </pre>
  );
}

export default function DocsPage() {
  return (
    <main className="shell">
      <div className="page-head">
        <div>
          <p className="eyebrow">Docs</p>
          <h1>How QSafe Payouts works</h1>
          <p className="lede">A tUSD8 treasury on QDay Aevum that a quantum attacker holding the owner&apos;s ECDSA key still can&apos;t drain.</p>
        </div>
        <a className="btn secondary" href={repoUrl} target="_blank" rel="noreferrer">
          <GitHubIcon />
          Source on GitHub
        </a>
      </div>

      <div className="docs">
        <nav className="docs-toc" aria-label="On this page">
          <p className="docs-toc-title">On this page</p>
          {sections.map((s) => (
            <a key={s.id} href={`#${s.id}`}>
              {s.label}
            </a>
          ))}
        </nav>

        <article className="docs-body">
          <section id="why">
            <h2>Why</h2>
            <p>
              Every EVM account is an ECDSA key. A large enough quantum computer can derive that private key from the public key, which is
              exposed by every transaction the account has ever sent. Whoever holds the derived key can sign as the owner. Caps and allowlists
              don&apos;t help if the same key can change them.
            </p>
            <p>
              QDay&apos;s roadmap moves Aevum from ECDSA to hybrid ECDSA + ML-DSA and then to native post-quantum signatures. QSafe Payouts
              brings that hybrid idea to the application layer today: the funds in the contract are protected even if the owner&apos;s ECDSA
              key is not.
            </p>
          </section>

          <section id="how">
            <h2>How hybrid approval works</h2>
            <ol>
              <li>The owner builds an EIP-712 <code>Payout(payoutId, payee, amount, nonce, deadline)</code> and signs it with the wallet (ECDSA).</li>
              <li>The browser signs the <em>same digest</em> with the next unused one-time WOTS+ key and attaches its Merkle proof.</li>
              <li>
                The relayer (<code>/api/relay</code>) simulates and submits <code>executePayout</code>, paying gas in tQDAY. It has no authority:
                it only forwards what the owner signed.
              </li>
              <li>
                The contract checks the policy (not paused or revoked, not expired, allowlisted payee, per-payout and daily caps), then that
                the key index is the next one, the ECDSA signer is the owner, and the WOTS+ signature leads to the stored Merkle root. Only then
                does tUSD8 move.
              </li>
            </ol>
            <p>Adding a payee, raising a cap, extending expiry and rotating keys use the same two signatures over an EIP-712 <code>Policy</code> message.</p>
          </section>

          <section id="wots">
            <h2>The one-time keys</h2>
            <p>
              WOTS+ with keccak256: n = 32 bytes, w = 16, 64 message digits plus 3 checksum digits, 67 hash chains. A signature reveals each
              chain at the position given by the digest; the verifier walks every chain to its end and hashes the 67 ends into the leaf
              public key. Forging needs a keccak256 preimage, which quantum computers only speed up quadratically (Grover), leaving about
              128-bit security.
            </p>
            <p>
              16 key pairs are derived from a random 32-byte master seed in the browser. Their public keys are the leaves of a 4-level Merkle
              tree; only the root and a public seed go on-chain. The contract consumes keys strictly in order and logs each use (
              <code>LeafUsed</code>). The 16th key is reserved for <code>rotateRoot</code>, so a tree can always approve its successor.
            </p>
            <p>
              A WOTS+ key must sign only one message. The app records the digest each key signed and refuses to sign a different one with the
              same key; a failed submission is resubmitted as signed instead. Verification costs about 350k gas per payout on Aevum.
            </p>
          </section>

          <section id="controls">
            <h2>Treasury controls</h2>
            <table className="docs-table">
              <thead>
                <tr>
                  <th>Action</th>
                  <th>Needs</th>
                  <th>Why</th>
                </tr>
              </thead>
              <tbody>
                <tr><td>Payout</td><td>ECDSA + WOTS+</td><td>Moves funds to a third party</td></tr>
                <tr><td>Add payee, raise caps, extend expiry</td><td>ECDSA + WOTS+</td><td>Loosens the policy</td></tr>
                <tr><td>Rotate key tree</td><td>ECDSA + WOTS+ (current tree)</td><td>Replaces the second factor</td></tr>
                <tr><td>Remove payee, lower caps, shorten expiry</td><td>ECDSA only</td><td>Only tightens</td></tr>
                <tr><td>Pause, unpause, withdraw, revoke</td><td>ECDSA only</td><td>Only stops payouts or returns funds to the owner address</td></tr>
                <tr><td>Deposit</td><td>Anyone (approve, or EIP-3009 gasless)</td><td>Adds funds</td></tr>
              </tbody>
            </table>
          </section>

          <section id="threats">
            <h2>Threat model</h2>
            <ul>
              <li><strong>Stolen ECDSA key (Q-Day):</strong> cannot pay out, add payees, raise caps or rotate keys. Every such call reverts with <code>BadHashSignature</code> or <code>NeedsHybridApproval</code>. The Q-Day drill shows this on-chain.</li>
              <li><strong>Replayed signatures:</strong> each approval carries the treasury nonce and a deadline; each key index is used once; each payout id once.</li>
              <li><strong>Malicious relayer:</strong> can only submit or withhold what the owner signed. Withholding is a denial of service; it cannot change payee or amount, which the digest binds.</li>
              <li><strong>What a stolen ECDSA key can still do:</strong> pause, revoke or withdraw, all of which only stop payouts or send funds to the owner address. That is denial of service, not theft. A real deployment would make the owner a post-quantum smart account too.</li>
              <li><strong>Seed backup:</strong> the master seed plus the ECDSA key together can approve payouts. Keep the backup offline. The browser copy is in localStorage.</li>
              <li><strong>Drill key:</strong> the demo server holds the owner&apos;s <em>test</em> key (<code>DRILL_OWNER_KEY</code>) to play the attacker. Never do this with a real key.</li>
            </ul>
          </section>

          <section id="addresses">
            <h2>Addresses</h2>
            <table className="docs-table">
              <tbody>
                {networks.map((n) => (
                  <tr key={n.key}>
                    <td>QSafeTreasury · {n.label}</td>
                    <td className="mono">
                      {n.treasury ? (n.hasExplorer ? <a href={addressUrl(n.treasury)} target="_blank" rel="noreferrer">{n.treasury}</a> : n.treasury) : "not deployed"}
                    </td>
                  </tr>
                ))}
                <tr>
                  <td>tUSD8 · Aevum testnet</td>
                  <td className="mono">
                    <a href={addressUrl(TUSD8_ADDRESS)} target="_blank" rel="noreferrer">{TUSD8_ADDRESS}</a>
                  </td>
                </tr>
                <tr>
                  <td>Explorer</td>
                  <td><a href={links.explorer} target="_blank" rel="noreferrer">{links.explorer}</a></td>
                </tr>
              </tbody>
            </table>
          </section>

          <section id="run">
            <h2>Run it yourself</h2>
            <Code>{`
git clone --recurse-submodules ${repoUrl}
cd ${repoUrl.split("/").pop()}
make install && make check     # build, Shanghai check, unit + fork tests

make fork                       # terminal 1: local copy of Aevum (real tUSD8)
make keygen && make deploy-fork # terminal 2
make deal TO=<owner address>
cp examples/.env.example examples/.env   # fill in TREASURY_ADDRESS, keys, PAYEE
pnpm example deposit-gasless && pnpm example allow-payee
pnpm example payout-gasless && pnpm example drill
`}</Code>
            <p>The README covers Aevum deployment, web env vars and the Vercel setup.</p>
          </section>

          <section id="limits">
            <h2>Known limits</h2>
            <ul>
              <li>16 keys per tree (15 for payouts and policy changes, 1 for rotation). Rotation is one click on Keys &amp; policy.</li>
              <li>Relayer rate limits live in server memory; on serverless they reset per instance.</li>
              <li>Memos stay in the browser; only the payout id goes on-chain.</li>
              <li>Explorer contract verification isn&apos;t available on Aevum yet; the README links the exact deployed commit.</li>
              <li>Roadmap: ML-DSA verification as a second post-quantum mode once gas allows, multiple approvers, a post-quantum owner account.</li>
            </ul>
          </section>
        </article>
      </div>
    </main>
  );
}
