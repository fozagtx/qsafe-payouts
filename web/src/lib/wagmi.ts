import { connectorsForWallets } from "@rainbow-me/rainbowkit";
import {
  injectedWallet,
  metaMaskWallet,
  rabbyWallet,
  walletConnectWallet,
} from "@rainbow-me/rainbowkit/wallets";
import type { Chain } from "viem";
import { createConfig, http, type Transport } from "wagmi";
import { mock } from "wagmi/connectors";
import { networks, walletConnectProjectId } from "./env";

const appName = "QSafe Payouts";

// With a WalletConnect project id: extension wallets + QR for mobile wallets.
// Without one: any injected browser wallet (MetaMask, Rabby, …) still works.
const connectors = connectorsForWallets(
  walletConnectProjectId
    ? [
        { groupName: "Popular", wallets: [metaMaskWallet, rabbyWallet, walletConnectWallet] },
        { groupName: "More", wallets: [injectedWallet] },
      ]
    : [{ groupName: "Browser wallet", wallets: [injectedWallet] }],
  { appName, projectId: walletConnectProjectId ?? "not-set" },
);

const chains = networks.map((n) => n.chain) as [Chain, ...Chain[]];

/**
 * Browser tests only: NEXT_PUBLIC_E2E_ACCOUNT adds a "mock" wallet that signs through the node
 * (an unlocked anvil account). Refused unless every enabled network is a local chain.
 */
const e2eAccount = process.env.NEXT_PUBLIC_E2E_ACCOUNT as `0x${string}` | undefined;
export const e2e = Boolean(e2eAccount && networks.every((n) => n.key !== "aevum"));

export const wagmiConfig = createConfig({
  chains,
  connectors: e2e ? [...connectors, mock({ accounts: [e2eAccount!], features: { reconnect: true } })] : connectors,
  transports: Object.fromEntries(chains.map((c) => [c.id, http()])) as Record<number, Transport>,
  ssr: true,
});
