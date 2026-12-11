"use client";

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { factoryAbi } from "@aevum-kit/aevum";
import type { Address } from "viem";
import { useAccount, useReadContract, useSwitchChain } from "wagmi";
import { defaultNetwork, networkByChainId, networkByKey, type Network, type NetworkKey } from "./env";
import { explain } from "./errors";

const STORAGE_KEY = "aevum-kit:network";

interface NetworkState {
  /** The network every page reads from and sends to. */
  net: Network;
  /** Pick a network. If a wallet is connected, it is asked to switch first. */
  select: (key: NetworkKey) => void;
  /** The network we asked the wallet to switch to, while it's waiting for the user. */
  switchingTo: Network | null;
  /** Why the last switch failed, in plain words. */
  switchError: string | null;
  /** The shared demo treasury from the deploy (env), if any. */
  demo?: Address;
  /** Treasuries the connected wallet created with the factory on this network. */
  mine: Address[];
  /** True while the app shows the shared demo treasury rather than one of yours. */
  isDemo: boolean;
  /** Show this treasury everywhere (null = the demo). Remembered per network. */
  chooseTreasury: (a: Address | null) => void;
}

const NetworkContext = createContext<NetworkState | null>(null);

function remember(key: NetworkKey) {
  try {
    localStorage.setItem(STORAGE_KEY, key);
  } catch {
    // Storage can be blocked (private mode, previews). Not remembering the choice is fine.
  }
}

/**
 * Which network the app is on.
 *  - Wallet connected and on a configured network: the app follows the wallet.
 *  - Otherwise: the last choice from the switcher (or the first network in NEXT_PUBLIC_NETWORKS).
 * With a wallet connected, picking a network asks the wallet to switch, and the app only moves once
 * the wallet has actually switched. That way the app never reads one chain while the wallet signs on another.
 */
export function NetworkProvider({ children }: { children: ReactNode }) {
  const { chainId, isConnected } = useAccount();
  const { switchChainAsync } = useSwitchChain();
  const [key, setKey] = useState<NetworkKey>(defaultNetwork.key);
  const [switchingTo, setSwitchingTo] = useState<Network | null>(null);
  const [switchError, setSwitchError] = useState<string | null>(null);

  useEffect(() => {
    try {
      const saved = networkByKey(localStorage.getItem(STORAGE_KEY));
      if (saved) setKey(saved.key);
    } catch {
      // See remember().
    }
  }, []);

  useEffect(() => {
    const walletNet = isConnected ? networkByChainId(chainId) : undefined;
    if (!walletNet) return;
    setKey(walletNet.key);
    remember(walletNet.key);
    setSwitchingTo(null);
    setSwitchError(null);
  }, [chainId, isConnected]);

  const select = useCallback(
    async (next: NetworkKey) => {
      const target = networkByKey(next);
      if (!target) return;
      setSwitchError(null);
      if (!isConnected || chainId === target.chain.id) {
        setKey(target.key);
        remember(target.key);
        return;
      }
      setSwitchingTo(target);
      try {
        // Adds the network to the wallet first if it doesn't know it yet.
        await switchChainAsync({ chainId: target.chain.id });
      } catch (e) {
        console.error("[network] switch failed", target.chain.id, e);
        setSwitchError(`Couldn't switch to ${target.label}: ${explain(e)}`);
      } finally {
        setSwitchingTo(null);
      }
    },
    [chainId, isConnected, switchChainAsync],
  );

  const base = networkByKey(key) ?? defaultNetwork;
  const { address } = useAccount();
  const owned = useReadContract({
    address: base.factory, abi: factoryAbi, functionName: "treasuriesOf", args: address ? [address] : undefined, chainId: base.chain.id,
    query: { enabled: Boolean(base.factory && address), refetchInterval: 15_000 },
  });
  const mine = (owned.data ?? []) as Address[];

  const activeKey = `qsafe:active:${base.chain.id}`;
  const [chosen, setChosen] = useState<Address | null>(null);
  useEffect(() => {
    try {
      setChosen((localStorage.getItem(activeKey) as Address | null) || null);
    } catch {
      setChosen(null);
    }
  }, [activeKey]);
  const chooseTreasury = useCallback(
    (a: Address | null) => {
      setChosen(a);
      try {
        if (a) localStorage.setItem(activeKey, a);
        else localStorage.removeItem(activeKey);
      } catch {
        // Not remembering is fine.
      }
    },
    [activeKey],
  );

  // Your own treasury wins once you have one; otherwise the shared demo.
  const active = chosen ?? (mine.length ? mine[mine.length - 1] : undefined) ?? base.treasury;
  const net: Network = { ...base, treasury: active };
  const isDemo = Boolean(active && base.treasury && active.toLowerCase() === base.treasury.toLowerCase());
  return (
    <NetworkContext.Provider
      value={{ net, select: (k) => void select(k), switchingTo, switchError, demo: base.treasury, mine, isDemo, chooseTreasury }}
    >
      {children}
    </NetworkContext.Provider>
  );
}

export function useNetwork(): NetworkState {
  const ctx = useContext(NetworkContext);
  if (!ctx) throw new Error("useNetwork must be used inside <NetworkProvider>");
  return ctx;
}
