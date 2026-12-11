"use client";

import "@rainbow-me/rainbowkit/styles.css";
import { RainbowKitProvider, lightTheme } from "@rainbow-me/rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { WagmiProvider } from "wagmi";
import { NetworkProvider, useNetwork } from "@/lib/network";
import { wagmiConfig } from "@/lib/wagmi";

// RainbowKit in the paper/ink palette: ink buttons, pill radius, Geist.
const theme = lightTheme({ accentColor: "#191919", accentColorForeground: "#fbfaf5", borderRadius: "large", fontStack: "system" });
theme.fonts.body = "var(--font-geist-sans), ui-sans-serif, system-ui, sans-serif";
theme.colors.connectButtonBackground = "#ffffff";
theme.colors.modalBackground = "#ffffff";
theme.shadows.connectButton = "0 1px 2px rgba(25, 25, 25, 0.06)";

/** Connect the wallet straight to the network picked in the header, not always the first one. */
function RainbowKit({ children }: { children: ReactNode }) {
  const { net } = useNetwork();
  return (
    <RainbowKitProvider initialChain={net.chain} locale="en-US" theme={theme} appInfo={{ appName: "QSafe Payouts" }}>
      {children}
    </RainbowKitProvider>
  );
}

export function Providers({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient());
  return (
    <WagmiProvider config={wagmiConfig}>
      <QueryClientProvider client={queryClient}>
        <NetworkProvider>
          <RainbowKit>{children}</RainbowKit>
        </NetworkProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
