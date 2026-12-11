"use client";

import { ConnectButton, useConnectModal } from "@rainbow-me/rainbowkit";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { useAccount } from "wagmi";
import { Mark } from "@/components/Mark";
import { networks } from "@/lib/env";
import { useNetwork } from "@/lib/network";

const I = {
  home: "M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z",
  pay: "M4 12h13M13 7l5 5-5 5",
  drill: "M12 3 20 6.2v5.6c0 4.4-3.1 7.8-8 9.2-4.9-1.4-8-4.8-8-9.2V6.2zM9 12l2 2 4-4",
  key: "M14.5 9.5a4 4 0 1 1-1.2-2.8M13.3 6.7 20 13.4M17.5 11l-2 2M19.5 13l-1.5 1.5",
  list: "M4 6h16M4 12h16M4 18h10",
  docs: "M6 3h9l4 4v14H6zM14 3v5h5M9 13h7M9 17h5",
  collapse: "M15 6l-6 6 6 6",
  plus: "M12 5v14M5 12h14",
};

function Icon({ d }: { d: string }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

const GROUPS: { title: string; items: { href: string; label: string; icon: string; match?: string[] }[] }[] = [
  {
    title: "",
    items: [
      { href: "/dashboard", label: "Treasury", icon: I.home },
      { href: "/create", label: "Create treasury", icon: I.plus },
    ],
  },
  {
    title: "Operate",
    items: [
      { href: "/payouts", label: "Payouts", icon: I.pay, match: ["/payouts", "/receipts"] },
      { href: "/setup", label: "Keys & policy", icon: I.key },
    ],
  },
  {
    title: "Prove",
    items: [
      { href: "/drill", label: "Attack drill", icon: I.drill },
      { href: "/activity", label: "Activity", icon: I.list },
      { href: "/docs", label: "Docs", icon: I.docs },
    ],
  },
];

const TITLES: [string, string][] = [
  ["/dashboard", "Treasury"],
  ["/create", "Create treasury"],
  ["/payouts", "Payouts"],
  ["/receipts", "Receipt"],
  ["/setup", "Keys & policy"],
  ["/drill", "Quantum attack drill"],
  ["/activity", "Activity"],
  ["/docs", "Docs"],
];

const KEY = "qsafe.sidebar";

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "/";
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const { isConnected, chainId } = useAccount();
  const { net, select, switchingTo, switchError, demo, mine, chooseTreasury } = useNetwork();
  const choices = [...mine.map((a, i) => ({ a, label: `My treasury${mine.length > 1 ? ` ${i + 1}` : ""}` })), ...(demo ? [{ a: demo, label: "Demo treasury" }] : [])];
  const wrongNetwork = isConnected && chainId !== net.chain.id && !switchingTo;

  useEffect(() => setCollapsed(localStorage.getItem(KEY) === "1"), []);
  useEffect(() => setMobileOpen(false), [pathname]);

  const toggle = () => {
    if (window.matchMedia("(max-width: 880px)").matches) return setMobileOpen((o) => !o);
    setCollapsed((c) => {
      localStorage.setItem(KEY, c ? "0" : "1");
      return !c;
    });
  };

  const isActive = (href: string, match?: string[]) => (match ?? [href]).some((m) => pathname === m || pathname.startsWith(m + "/"));
  const title = TITLES.find(([p]) => pathname === p || pathname.startsWith(p + "/"))?.[1] ?? "QSafe Payouts";

  return (
    <div className={`app${collapsed ? " app--collapsed" : ""}${mobileOpen ? " app--mobile-open" : ""}`}>
      <aside className="side" aria-label="Main">
        <div className="side-top">
          <Link href="/" className="side-brand" aria-label="QSafe Payouts home">
            <Mark size={22} />
            <span>QSafe Payouts</span>
          </Link>
          <button className="side-toggle" onClick={toggle} aria-label={collapsed ? "Open sidebar" : "Close sidebar"} title={collapsed ? "Open sidebar" : "Close sidebar"}>
            <Icon d={I.collapse} />
          </button>
        </div>

        <nav className="side-nav">
          {GROUPS.map((g) => (
            <div key={g.title || "main"} className="side-group">
              {g.title && <p className="side-label">{g.title}</p>}
              {g.items.map((it) => (
                <Link key={it.href} href={it.href} className="side-link" aria-current={isActive(it.href, it.match) ? "page" : undefined} title={collapsed ? it.label : undefined}>
                  <Icon d={it.icon} />
                  <span>{it.label}</span>
                </Link>
              ))}
            </div>
          ))}
        </nav>

        <div className="side-foot">
          {choices.length > 1 && (
            <label className="side-pick">
              <span className="sr-only">Treasury shown</span>
              <select value={net.treasury ?? ""} onChange={(e) => chooseTreasury(e.target.value as `0x${string}`)} aria-label="Treasury shown">
                {choices.map((c) => (
                  <option key={c.a} value={c.a}>
                    {c.label} · {c.a.slice(0, 6)}…{c.a.slice(-4)}
                  </option>
                ))}
              </select>
            </label>
          )}
          {networks.length > 1 ? (
            networks.map((n) => (
              <button
                key={n.key}
                type="button"
                className="side-link"
                aria-current={n.key === net.key ? "page" : undefined}
                disabled={Boolean(switchingTo)}
                onClick={() => select(n.key)}
                title={`${n.chain.name} · chain ${n.chain.id}`}
              >
                <span className="side-net-dot" style={n.key === net.key ? undefined : { background: "var(--ink-3)", boxShadow: "none" }} />
                <span>{n.label}</span>
              </button>
            ))
          ) : (
            <div className="side-net">
              <span className="side-net-dot" />
              <span>{net.chain.name}</span>
            </div>
          )}
        </div>
      </aside>
      <div className="side-scrim" onClick={() => setMobileOpen(false)} aria-hidden />

      <div className="app-main">
        <header className="app-top">
          <button className="side-toggle side-toggle--top" onClick={toggle} aria-label="Toggle sidebar">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden>
              <rect x="3.5" y="4.5" width="17" height="15" rx="3" />
              <path d="M9.5 4.5v15" />
            </svg>
          </button>
          <p className="app-title">{title}</p>
          <ConnectButton chainStatus="icon" showBalance={false} accountStatus="address" />
        </header>
        {switchingTo && (
          <div className="banner info" role="status">
            <div>
              <span>
                Confirm the switch to <strong>{switchingTo.chain.name}</strong> in your wallet.
              </span>
            </div>
          </div>
        )}
        {switchError && !switchingTo && (
          <div className="banner" role="alert">
            <div>
              <span>{switchError}</span>
            </div>
          </div>
        )}
        {wrongNetwork && (
          <div className="banner" role="alert">
            <div>
              <span>
                Your wallet is on another network. This app is set to <strong>{net.chain.name} ({net.chain.id})</strong>.
              </span>
              <button type="button" className="btn sm" onClick={() => select(net.key)}>
                Switch network
              </button>
            </div>
          </div>
        )}
        <main className="app-body">{needsWallet(pathname) ? <WalletGate>{children}</WalletGate> : children}</main>
      </div>
    </div>
  );
}

/** Pages that act on the user's own treasury. Public proof (security test, activity, receipts, docs) stays open. */
const GATED = ["/dashboard", "/payouts", "/setup"];
const needsWallet = (path: string) => GATED.some((p) => path === p || path.startsWith(p + "/"));

/** Shows the page only with a connected wallet; otherwise one card to connect. */
function WalletGate({ children }: { children: ReactNode }) {
  const { status } = useAccount();
  const { openConnectModal } = useConnectModal();
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const asked = useRef(false);
  useEffect(() => {
    if (mounted && status === "disconnected" && openConnectModal && !asked.current) {
      asked.current = true;
      openConnectModal();
    }
  }, [mounted, status, openConnectModal]);
  if (!mounted || status === "reconnecting" || status === "connecting") return <div className="gate" aria-busy="true" />;
  if (status === "connected") return <>{children}</>;
  return (
    <div className="gate">
      <section className="card gate-card">
        <span className="gate-mark"><Mark size={28} /></span>
        <h1>Connect your wallet</h1>
        <p className="sub">Your treasury opens after you connect.</p>
        <button type="button" className="btn" onClick={() => openConnectModal?.()}>Connect wallet</button>
        <Link href="/drill" className="fine">Or run the attack drill, a test run with no wallet needed →</Link>
      </section>
    </div>
  );
}
