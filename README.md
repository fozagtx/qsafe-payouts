# QSafe Payouts

**Even if a quantum computer steals your ECDSA key, your tUSD8 treasury cannot be drained, because every payout also needs a one-time hash-based signature.**

A business treasury on QDay Aevum testnet that pays tUSD8 to allowlisted payees within per-payout and daily caps. Every payout carries two approvals: the owner's ECDSA EIP-712 signature and a one-time WOTS+ signature checked on-chain against a stored Merkle root. Payouts are gasless for the owner (a relayer submits them). A Q-Day drill shows an attacker holding the stolen ECDSA key fail on-chain while the real hybrid payout succeeds.

- **Live app:** _LIVE_URL_
- **Demo video:** _VIDEO_URL_
- **Contract on Aevum testnet:** see [Deployment](#deployment-on-aevum-testnet)

Based on [Aevum Starter Kit](https://github.com/qday-io/aevum-starter-kit) (MIT, PQA Labs). See [NOTICE.md](NOTICE.md).

## The problem

- Every EVM account is controlled by an ECDSA key. A cryptographically relevant quantum computer can derive that private key from its public key, which every past transaction exposes.
- Whoever holds the derived key signs as the owner and can drain a treasury in one transaction.
- Spend caps and allowlists don't help if the same key can change them.
- QDay's roadmap moves Aevum from ECDSA to hybrid ECDSA + ML-DSA and then native post-quantum signing. Until that lands at the protocol level, contracts holding funds have no quantum-safe authorization.

## The solution

1. The owner generates 16 one-time **WOTS+** key pairs in the browser. Only the **Merkle root** of their public keys goes on-chain.
2. A payout is valid only with the owner's **ECDSA** signature **and** a WOTS+ signature from the **next unused leaf**, with its Merkle proof, over the same EIP-712 digest.
3. WOTS+ security rests on hash preimage resistance (keccak256), not on discrete logs, so a quantum attacker who forges ECDSA still can't forge it.
4. Treasury controls bound every payout: allowlist, per-payout cap, daily cap, expiry, pause, revoke. **Loosening** any of them also needs the hash signature; **tightening** needs only the wallet.

| Action | Needs | Why |
|---|---|---|
| Payout | ECDSA + WOTS+ | Moves funds to a third party |
| Add payee, raise caps, extend expiry | ECDSA + WOTS+ | Loosens the policy |
| Rotate key tree | ECDSA + WOTS+ (current tree) | Replaces the second factor |
| Remove payee, lower caps, shorten expiry | ECDSA only | Only tightens |
| Pause, unpause, withdraw, revoke | ECDSA only | Only stops payouts or returns funds to the owner address |
| Deposit | anyone (approve, or EIP-3009 gasless) | Adds funds |

## Architecture

```mermaid
flowchart TB
  subgraph Browser["Owner browser: Next.js, wagmi, viem"]
    direction LR
    UI["Pages: Treasury, Payouts, Q-Day drill, Keys & policy, Activity, Receipts"]
    W["Wallet: ECDSA EIP-712 signature"]
    K["Key store: master seed, 16 WOTS+ leaves, Merkle tree"]
    UI --> W
    UI --> K
  end
  subgraph Server["Next.js server routes"]
    direction LR
    R["/api/relay<br/>gasless submit"]
    D["/api/drill<br/>attacker drain, mined even though it reverts"]
  end
  subgraph Aevum["Aevum testnet, chain 44005"]
    direction LR
    T["QSafeTreasury.sol<br/>funds, policy, hybrid check"]
    H["WotsPlus.sol<br/>WOTS+ and Merkle proof, keccak256"]
    U["tUSD8<br/>0x4565...3483"]
    T -- "verify" --> H
    T -- "transfer tUSD8" --> U
  end
  X["Explorer: explorer-test.qday.info"]

  W -- "ECDSA signature" --> R
  K -- "WOTS+ signature + proof" --> R
  R -- "executePayout, relayer pays tQDAY" --> T
  D -- "drain: valid ECDSA, forged WOTS+, reverts" --> T
  UI -. "deposit, pause, revoke, withdraw: owner tx" .-> T
  T -- "events" --> X
```

| Path | What |
|---|---|
| [`contracts/src/QSafeTreasury.sol`](contracts/src/QSafeTreasury.sol) | Funds, policy, hybrid check, rotation, kill switches, events |
| [`contracts/src/lib/WotsPlus.sol`](contracts/src/lib/WotsPlus.sol) | WOTS+ (n=32, w=16, len=67) and Merkle verification, keccak256 only |
| [`contracts/test/`](contracts/test) | 25 unit tests, a TypeScript↔Solidity fixture test, a fork test against the real tUSD8 |
| [`packages/hashsig`](packages/hashsig) | TypeScript WOTS+, Merkle tree, key tree, EIP-712 typed data (shared by web and scripts) |
| [`packages/aevum`](packages/aevum) | From the kit: chain config, tUSD8 ABI, EIP-3009 typed data; plus the generated treasury ABI |
| [`web/`](web) | Next.js app, `/api/relay` and `/api/drill` |
| [`examples/`](examples) | CLI: `keygen`, `deposit-gasless`, `allow-payee`, `payout-gasless`, `drill` |

### How a payout is checked (`executePayout`)

1. Not revoked, not paused, before `expiresAt`, before the payout's `deadline`.
2. `nonce` matches, `payoutId` unused, amount > 0.
3. Payee allowlisted, amount ≤ per-payout cap, today's spend + amount ≤ daily cap, balance suffices.
4. `leafIndex == nextLeaf` (leaves are used strictly in order; the last leaf is reserved for rotation).
5. `ECDSA.recover(digest, sig) == owner`.
6. `WotsPlus.verify(digest, q, pubSeed, merkleRoot)`: walk the 67 chains to their ends, hash them into the leaf, walk the 4-hash proof to the root.
7. Consume the leaf and nonce, record the spend, transfer tUSD8, emit `LeafUsed` and `PayoutExecuted`.

Cost: **~360k gas** per hybrid payout on Aevum (block gas limit 30M).

### WOTS+ details

- Chain step `j` of chain `i` for leaf `k`: `key = keccak(pubSeed‖k‖i‖j‖0x01)`, `mask = keccak(pubSeed‖k‖i‖j‖0x02)`, `x = keccak(key‖(x ⊕ mask))`.
- Secret chain start: `sk[k][i] = keccak(masterSeed‖k‖i)`. Leaf: `keccak(0x00‖k‖keccak(pk[0..66]))`. Inner node: `keccak(0x01‖left‖right)`.
- **A leaf must sign only one message.** The app and the scripts record the digest each leaf signed and refuse to sign a different one; a failed submission is resubmitted as signed.

## Core workflows

1. **Set up:** `make keygen` (or *Keys & policy → Generate key tree*) creates the 16-leaf tree and the seed backup; `make deploy-aevum` deploys with the root, caps and expiry; deposit tUSD8; add a payee with hybrid approval.
2. **Pay:** *Payouts* → pick payee, amount, memo → review → wallet signs (ECDSA) → next one-time key signs (WOTS+) → relayer submits → receipt with explorer link and the `LeafUsed` event.
3. **Q-Day drill:** *Simulate stolen ECDSA key* sends a drain signed with the owner's real ECDSA key and a forged WOTS+ signature; it is mined and reverts with `BadHashSignature`. *Pay with hybrid approval* succeeds. Both hashes link to the explorer.
4. **Control:** pause, unpause, withdraw, revoke (owner wallet); tighten limits (wallet) or loosen them (hybrid); rotate keys when they run low.

## Deployment on Aevum testnet

| What | Value |
|---|---|
| QSafeTreasury | _TREASURY_ |
| Deploy block | _DEPLOY_BLOCK_ |
| Owner | _OWNER_ |
| Relayer | _RELAYER_ |
| tUSD8 | [`0x456569838f1d43009A91ebA4263147Afd7233483`](https://explorer-test.qday.info/address/0x456569838f1d43009A91ebA4263147Afd7233483) |
| Deployed commit | _COMMIT_ |

Explorer contract verification isn't available on Aevum yet; the source at the commit above is what was deployed (`solc 0.8.24`, `evm_version shanghai`, optimizer 200 runs).

### Transactions showing the app working

| Step | Transaction | Result |
|---|---|---|
_TX_TABLE_

## Run it

Requirements: Foundry, Node ≥ 22, pnpm 10.

```bash
git clone --recurse-submodules <this repo> && cd qsafe-payouts
make install
make check          # build + Shanghai opcode check + unit tests + TS signer tests + fork tests + typecheck
```

### Local, against a fork of Aevum (real tUSD8, no funds needed)

```bash
make fork                                   # terminal 1: Aevum copy on 127.0.0.1:8555, chain 440050
make keygen && make deploy-fork             # terminal 2: prints the QSafeTreasury address
make deal TO=0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266 AMOUNT=500   # anvil #0 is the fork owner
cp examples/.env.example examples/.env      # RPC_URL=http://127.0.0.1:8555, TREASURY_ADDRESS, OWNER_KEY (anvil #0), RELAYER_KEY (anvil #1), PAYEE
pnpm example deposit-gasless                # owner signs EIP-3009, relayer deposits
pnpm example allow-payee                    # hybrid approval, leaf 0
pnpm example payout-gasless                 # hybrid payout, leaf 1
pnpm example drill                          # stolen-key drain reverts on-chain, real payout succeeds
```

Web app: copy `web/.env.example` to `web/.env.local`, set `NEXT_PUBLIC_NETWORKS=fork`, `NEXT_PUBLIC_TREASURY_FORK`, `NEXT_PUBLIC_DEPLOY_BLOCK_FORK`, `RELAYER_PRIVATE_KEY`, `DRILL_OWNER_KEY`, then `make dev`. Load `examples/keys/qsafe-keys.json` on *Keys & policy*, and import the owner key into your wallet.

### Aevum testnet

```bash
cast wallet import owner --interactive      # a fresh TEST key with tQDAY (gas) and tUSD8
make keygen PER_PAYOUT_CAP=100 DAILY_CAP=250 EXPIRES_DAYS=30
make deploy-aevum ACCOUNT=owner
```

Get tQDAY and tUSD8 from the [faucet](https://faucet.qday.info/en).

## Environment variables

**web** (`web/.env.local`, or Vercel project settings with Root Directory `web`)

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_NETWORKS` | `aevum` online; `fork` or `fork,aevum` locally |
| `NEXT_PUBLIC_TREASURY_AEVUM` / `_FORK` / `_LOCAL` | QSafeTreasury address per network |
| `NEXT_PUBLIC_DEPLOY_BLOCK_AEVUM` / `_FORK` | Deploy block, start of event scans |
| `NEXT_PUBLIC_WC_PROJECT_ID` | Optional, WalletConnect |
| `NEXT_PUBLIC_REPO_URL` | Optional, source link |
| `RELAYER_PRIVATE_KEY` | Server only. Test wallet with a little tQDAY; pays gas for payouts and the drill |
| `DRILL_OWNER_KEY` | Server only. The owner's **test** key, used only by `/api/drill` to play the attacker |
| `RELAYER_DAILY_TX_LIMIT` | Optional, default 500 |
| `TRUSTED_IP_HEADER` | `x-vercel-forwarded-for` on Vercel |

**examples** (`examples/.env`): `RPC_URL`, `TREASURY_ADDRESS`, `OWNER_KEY`, `RELAYER_KEY`, `PAYEE`, optional `RELAY_URL` (submit through the web relayer), `KEY_FILE`.

**deploy:** `OWNER` (optional, defaults to the deployer). `contracts/deploy-params.json` is written by `make keygen`.

## Relayer API

`GET /api/relay?chainId=44005` → `{ "enabled": true, "relayer": "0x…" }`

`POST /api/relay` with one of `executePayout`, `setPayee`, `setLimits`, `rotateRoot`:

```json
{
  "action": "executePayout",
  "chainId": 44005,
  "payout": { "payoutId": "0x…32 bytes", "payee": "0x…", "amount": "5000000", "nonce": "3", "deadline": "1765500000" },
  "ecdsaSig": "0x…65 bytes",
  "wots": { "leafIndex": 3, "chains": ["0x…", "… 67 values"], "proof": ["0x…", "0x…", "0x…", "0x…"] }
}
```

→ `{ "hash": "0x…" }` or `{ "error": "Quantum-safe signature invalid: payout blocked." }`

The relayer has no authority: the contract checks both signatures. Its rails only protect its gas: this treasury only, four functions only, well-formed signatures only, simulate before sending, one submission per nonce, per-IP and daily limits.

`POST /api/drill` `{ "chainId": 44005, "payee": "0x…" }` → `{ "hash", "status": "reverted", "reason": "BadHashSignature", … }`

## Threat model

- **Stolen ECDSA key (Q-Day):** cannot pay out, add payees, raise caps, extend expiry or rotate keys. Reverts with `BadHashSignature` or `NeedsHybridApproval`. Tested in `QSafeTreasury.t.sol` (`test_attack_*`) and shown on-chain by the drill.
- **Replay:** every approval binds the treasury nonce, a deadline, the chain and the contract (EIP-712 domain); each leaf and each payout id is usable once. Reusing a revealed leaf signature reverts with `WrongLeaf` or `BadHashSignature`.
- **What a stolen ECDSA key can still do:** pause, revoke, withdraw or tighten the policy. All of these only stop payouts or send funds to the owner address: denial of service, not theft. A production version would put the owner itself behind a post-quantum account.
- **Malicious relayer:** can withhold, not alter: the digest binds payee and amount.
- **Seed custody:** the master seed plus the ECDSA key can approve payouts. The seed lives in browser localStorage and in an offline backup file.
- **Drill key:** the demo server holds the owner's test key to play the attacker. Never do this with a real key.

## Known constraints

- 16 leaves per tree: 15 for payouts and policy changes, 1 reserved for rotation.
- Aevum: Shanghai EVM (no `MCOPY`/`TSTORE`), legacy transactions, `eth_getLogs` ≤ 1,000 blocks per call (scans are chunked), no WebSocket RPC (the app polls), no explorer verification yet.
- Relayer rate limits are in server memory; on serverless they reset per instance.
- Memos are kept in the browser, not on-chain.

## Roadmap

- ML-DSA-65 verification as a second post-quantum mode, matching QDay's hybrid roadmap, once gas allows.
- Multiple approvers (k-of-n hybrid) for payroll and DAO treasuries.
- Larger trees (XMSS-style hypertrees) for high-volume payouts.
- Post-quantum owner account, so even pause and withdraw need the hash signature.
- Monetization: hosted relayer and policy dashboard for stablecoin treasuries, priced per payout.

## License

MIT. Based on Aevum Starter Kit (MIT, PQA Labs). See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).
