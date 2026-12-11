"use client";

import type Lenis from "lenis";
import Link from "next/link";
import { useEffect, useRef } from "react";
import { Mark } from "@/components/Mark";
import { OpenAppButton } from "@/components/OpenAppButton";

export interface StageData {
  live: boolean;
  network: string;
  treasuryUrl?: string;
  balance: string;
  payouts: number;
  paidOut: string;
  keysUsed: number;
  perPayoutCap: string;
  dailyCap: string;
  payees: number;
  expires: string;
  attack?: { amount: string; block: string; tx: string; url?: string; reverted: boolean };
  lastPayout?: { amount: string; to: string; leaf: number; url?: string };
  repo: string;
}

/* ───────────────────────── timeline (in screens; 1 = 100svh) ───────────────────────── */

interface Scene { id: string; in: number; hold: [number, number]; out: number }

const SCENES: Scene[] = [
  { id: "hero", in: 0, hold: [0, 0.45], out: 0.7 },
  { id: "s1", in: 0.85, hold: [1.1, 2.3], out: 2.55 },
  { id: "s2", in: 3.2, hold: [3.45, 4.65], out: 4.9 },
  { id: "chapter", in: 5.45, hold: [5.7, 6.7], out: 6.95 },
  { id: "scrub", in: 7.1, hold: [7.4, 12.0], out: 12.3 },
  { id: "beats", in: 12.6, hold: [12.9, 18.9], out: 19.2 },
  { id: "device", in: 19.5, hold: [19.8, 24], out: 25 },
];
/** Screens of pinned timeline on desktop. Phones and tall windows get 64% of it (holds trimmed, scenes kept). */
const LENGTH = 23;
const MOBILE = 0.64;

/** Ribbon path along the timeline: [screen, centre (fraction of height), amplitude, speed]. It moves out of the way of text. */
const RIBBON: [number, number, number, number][] = [
  [0, 0.6, 1.0, 1],
  [2, 0.56, 1.0, 1],
  [4, 0.52, 1.3, 1.8],
  [6, 0.84, 0.45, 1],
  [9, 0.64, 0.55, 1],
  [13.5, 0.5, 1.0, 1],
  [17.5, 0.5, 1.0, 1],
  [21, 0.55, 0.9, 1],
];
/** Ribbon colours (from the twisting-ribbon component): face, then three fold colours it cycles through. */
const FACE = [255, 60, 10];
const FOLDS = [[180, 255, 0], [60, 80, 255], [0, 220, 255]];
const PAPER = "#f3f1eb";

const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const map = (v: number, a: number, b: number) => (b <= a ? (v >= a ? 1 : 0) : clamp((v - a) / (b - a)));
const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const lerpRgb = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(lerp(v, b[i], t)));

const BEATS = [
  {
    title: "Your wallet signs.",
    body: "The same signature every crypto wallet makes today: ECDSA, over an EIP-712 payout. On Q-Day, this is the half a quantum computer can forge.",
    num: "1",
    unit: "of 2 signatures",
    pill: "forgeable on Q-Day",
    chips: ["ECDSA", "EIP-712", "payee + amount + deadline"],
  },
  {
    title: "A one-time key signs the same payout.",
    body: "Built only from hash functions. The best known quantum attack on a hash, Grover’s algorithm, only halves its strength: 256 bits becomes 128, still far out of reach.",
    num: "2",
    unit: "of 2 signatures",
    pill: "quantum-safe",
    chips: ["WOTS+", "keccak256", "used exactly once"],
  },
  {
    title: "The contract checks both.",
    body: "On QDay Aevum, today, with no new precompile. Payee, per-payout cap, daily cap and expiry are checked too. Miss either signature and nothing moves.",
    num: "390k",
    unit: "gas per payout",
    pill: "on-chain",
    chips: ["67 hash chains", "Merkle proof", "gasless for the owner"],
  },
];

/* ─────────────────────────────────────── component ─────────────────────────────────────── */

export function Stage({ d }: { d: StageData }) {
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const html = document.documentElement;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    html.classList.add("st-on", "rv-on");

    const q = <T extends HTMLElement>(s: string) => el.querySelector<T>(s)!;
    const qa = <T extends HTMLElement>(s: string) => Array.from(el.querySelectorAll<T>(s));
    const layers = Object.fromEntries(SCENES.map((s) => [s.id, q(`[data-scene="${s.id}"]`)]));
    const scroller = q<HTMLElement>(".st-scroll");
    const canvas = q<HTMLCanvasElement>(".st-canvas");
    const ctx = canvas.getContext("2d")!;
    const nav = q<HTMLElement>(".st-fnav");
    const ruler = q<HTMLElement>(".st-ruler");
    const scrubSteps = qa<HTMLElement>("[data-scrub-step]");
    const beatCopies = qa<HTMLElement>("[data-beat]");
    const beatCard = q<HTMLElement>(".st-beat-card");
    const beatFaces = qa<HTMLElement>("[data-beat-face]");
    const device = q<HTMLElement>(".st-device");
    const deviceInner = q<HTMLElement>(".st-device-inner");
    const msgs = qa<HTMLElement>("[data-msg]");
    const typing = q<HTMLElement>(".st-typing");

    // Layout values are read on resize only, never inside the frame loop.
    let f = 1, vh = innerHeight, vw = innerWidth, rulerW = 0, dpr = 1, scrollerTop = 0;
    const measure = () => {
      vh = innerHeight;
      vw = innerWidth;
      f = vw <= 700 || vw / vh <= 1.1 ? MOBILE : 1;
      el.style.setProperty("--st-length", String(LENGTH * f + 1));
      rulerW = ruler.scrollWidth;
      dpr = Math.min(2, devicePixelRatio || 1);
      const r = canvas.getBoundingClientRect();
      canvas.width = Math.round(r.width * dpr);
      canvas.height = Math.round(r.height * dpr);
      scrollerTop = scroller.getBoundingClientRect().top + scrollY;
    };
    measure();
    addEventListener("resize", measure);

    // Smooth scrolling comes from the site-wide Lenis instance (SmoothScroll); this only steers it.
    const getLenis = () => (window as unknown as { __lenis?: Lenis }).__lenis;

    // Magnetic settle: drift to the nearest scene's hold, only when already close.
    let idle: ReturnType<typeof setTimeout> | undefined;
    const settle = () => {
      clearTimeout(idle);
      idle = setTimeout(() => {
        const y = scrollY;
        const anchors = SCENES.map((s) => scrollerTop + s.hold[0] * f * vh);
        const near = anchors.reduce((p, c) => (Math.abs(c - y) < Math.abs(p - y) ? c : p));
        if (y > scrollerTop && y < scrollerTop + LENGTH * f * vh && Math.abs(near - y) < vh * 0.28 && Math.abs(near - y) > 2) {
          getLenis()?.scrollTo(near, { duration: 0.6, easing: (t) => 1 - Math.pow(1 - t, 3) });
        }
      }, 140);
    };
    if (!reduce) addEventListener("scroll", settle, { passive: true });

    // Reveal system for the blocks after the stage.
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && e.target.classList.add("in")), {
      rootMargin: "0px 0px -12% 0px", threshold: 0.01,
    });
    qa("[data-rv]").forEach((n) => io.observe(n));

    // Frame breakout: once, at the final CTA.
    const cta = q<HTMLElement>(".st-cta-pin");
    const ctaIo = new IntersectionObserver(([e]) => cta.classList.toggle("docked", e.intersectionRatio > 0.55), { threshold: [0, 0.55, 1] });
    ctaIo.observe(cta);

    // Twisting ribbon (ported from VengeanceUI's twisting-ribbon): a flat band whose width follows
    // cos(twist), so it shows its face, folds edge-on, and turns over. Scroll advances the twist.
    let clock = 0, lastT = 0;
    const paint = (s: number, t: number) => {
      const w = canvas.width / dpr, h = canvas.height / dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = PAPER;
      ctx.fillRect(0, 0, w, h);

      let i = 0;
      while (i < RIBBON.length - 2 && s / f >= RIBBON[i + 1][0]) i++;
      const [s0, c0, a0, v0] = RIBBON[i];
      const [s1, c1, a1, v1] = RIBBON[i + 1];
      const k = ease(map(s / f, s0, s1));
      const cy = lerp(c0, c1, k) * h, amp = lerp(a0, a1, k) * Math.min(1, h / 760), speed = lerp(v0, v1, k);
      if (!reduce) clock += Math.min(50, t - lastT) * 0.0011 * speed;
      lastT = t;
      const time = clock + s * 0.9;

      const n = w < 700 ? 220 : 380;
      const half = w < 700 ? 13 : 20;
      const tops: number[] = [], bots: number[] = [], twists: number[] = [], xs: number[] = [], ys: number[] = [];
      for (let j = 0; j <= n; j++) {
        const p = j / n;
        xs.push(p * w * 1.4 - w * 0.2);
        ys.push(cy + Math.sin(p * Math.PI * 3.5 + time * 0.7) * 110 * amp + Math.sin(p * Math.PI * 7 + time * 1.1) * 30 * amp);
      }
      for (let j = 0; j <= n; j++) {
        const a = Math.max(0, j - 1), b = Math.min(n, j + 1);
        const dx = xs[b] - xs[a], dy = ys[b] - ys[a], len = Math.hypot(dx, dy) || 1;
        const tw = Math.cos((j / n) * Math.PI * 6 + time * 0.5);
        const ww = half * tw; // sign flips with the twist
        twists.push(tw);
        tops.push(xs[j] - (dy / len) * ww, ys[j] + (dx / len) * ww);
        bots.push(xs[j] + (dy / len) * ww, ys[j] - (dx / len) * ww);
      }
      const quad = (j: number, ox: number, oy: number) => {
        ctx.beginPath();
        ctx.moveTo(tops[j * 2] + ox, tops[j * 2 + 1] + oy);
        ctx.lineTo(tops[j * 2 + 2] + ox, tops[j * 2 + 3] + oy);
        ctx.lineTo(bots[j * 2 + 2] + ox, bots[j * 2 + 3] + oy);
        ctx.lineTo(bots[j * 2] + ox, bots[j * 2 + 1] + oy);
        ctx.closePath();
        ctx.fill();
      };
      ctx.fillStyle = "rgba(80, 60, 40, 0.06)";
      for (let j = 0; j < n; j++) quad(j, 4, 7);
      ctx.lineWidth = 0.5;
      ctx.strokeStyle = "rgba(0, 0, 0, 0.09)";
      for (let j = 0; j < n; j++) {
        const cyc = ((((j / n) * 2 + time * 0.3) % 1) + 1) % 1;
        const seg = Math.min(2, Math.floor(cyc * 3));
        const fold = lerpRgb(FOLDS[seg], FOLDS[(seg + 1) % 3], cyc * 3 - seg);
        const [r, g, b] = lerpRgb(fold, FACE, Math.pow(Math.abs(twists[j]), 1.2));
        ctx.fillStyle = `rgb(${r}, ${g}, ${b})`;
        quad(j, 0, 0);
        if (Math.abs(twists[j]) > 0.08) {
          ctx.beginPath();
          ctx.moveTo(tops[j * 2], tops[j * 2 + 1]);
          ctx.lineTo(tops[j * 2 + 2], tops[j * 2 + 3]);
          ctx.moveTo(bots[j * 2], bots[j * 2 + 1]);
          ctx.lineTo(bots[j * 2 + 2], bots[j * 2 + 3]);
          ctx.stroke();
        }
      }
    };

    let lastY = scrollY, shown = false, raf = 0;
    const frame = (t: number) => {
      const y = scrollY;
      const s = Math.max(0, (y - scrollerTop) / vh);

      for (const sc of SCENES) {
        const node = layers[sc.id];
        const a = map(s, sc.in * f, sc.hold[0] * f);
        const b = 1 - map(s, sc.hold[1] * f, sc.out * f);
        const o = Math.min(a, b);
        node.style.opacity = o.toFixed(3);
        node.style.visibility = o < 0.01 ? "hidden" : "visible";
        node.style.translate = reduce ? "0px 0px" : `0px ${((1 - a) * 28 - (1 - b) * 28).toFixed(1)}px`;
        node.style.setProperty("--k", ease(map(s, sc.in * f, sc.out * f)).toFixed(4));
      }

      // Scrub: the key ruler slides left, eases to a stop, parks, then drops to a baseline.
      const sc = SCENES[4];
      const p = map(s, sc.hold[0] * f, sc.hold[1] * f);
      const travel = Math.max(0, rulerW - vw * 0.4);
      const x = vw * 0.5 - ease(map(p, 0, 0.62)) * travel;
      const drop = ease(map(p, 0.72, 0.84)) * vh * 0.42;
      ruler.style.translate = `${x.toFixed(1)}px ${drop.toFixed(1)}px`;
      scrubSteps.forEach((n, i) => {
        const o = map(p, 0.74 + i * 0.05, 0.8 + i * 0.05);
        n.style.opacity = o.toFixed(3);
        n.style.visibility = o < 0.01 ? "hidden" : "inherit";
        n.style.translate = reduce ? "0px 0px" : `0px ${((1 - o) * 18).toFixed(1)}px`;
      });

      // Beats: three states of one scene. The card dips to 0.4 (never 0) while its contents swap.
      const bs = SCENES[5];
      const bp = map(s, bs.hold[0] * f, bs.hold[1] * f) * 3;
      const bi = Math.min(2, Math.floor(bp));
      const bt = bi === 2 ? Math.min(1, bp - 2) : bp - bi;
      const inT = bi === 0 ? 1 : map(bt, 0, 0.12);
      const outT = bi === 2 ? 1 : 1 - map(bt, 0.88, 1);
      beatCard.style.opacity = (0.4 + 0.6 * Math.min(inT, outT)).toFixed(3);
      beatCopies.forEach((n, i) => {
        const o = i === bi ? Math.min(inT, outT) : 0;
        n.style.opacity = o.toFixed(3);
        n.style.visibility = o < 0.01 ? "hidden" : "inherit";
        n.style.translate = reduce ? "0px 0px" : `0px ${((1 - inT) * 28 - (1 - outT) * 28).toFixed(1)}px`;
      });
      beatFaces.forEach((n, i) => {
        const on = i === bi;
        n.style.visibility = on ? "inherit" : "hidden";
        n.style.opacity = on ? "1" : "0";
        n.querySelectorAll<HTMLElement>(".st-chip").forEach((c, j) => {
          const o = on ? Math.min(map(bt, 0.1 + j * 0.06, 0.2 + j * 0.06), outT) : 0;
          c.style.opacity = (bi === 0 && bt < 0.1 ? 1 : o).toFixed(3);
        });
      });

      // Device: straightens as you scroll in; the log plays inside it.
      const ds = SCENES[6];
      const dp = map(s, ds.in * f, ds.hold[1] * f * 0.94);
      const flat = vw <= 700 || reduce;
      const settleK = ease(map(dp, 0, 0.3));
      device.style.transform = flat
        ? "none"
        : `perspective(1800px) translateY(${((1 - settleK) * 120).toFixed(1)}px) rotateX(${(16 - settleK * 16).toFixed(2)}deg) scale(${(0.94 + settleK * 0.06).toFixed(3)})`;
      const steps = [0.18, 0.3, 0.42, 0.62, 0.74];
      let shownMsgs = 0;
      msgs.forEach((m, i) => {
        const o = map(dp, steps[i], steps[i] + 0.05);
        if (o > 0.5) shownMsgs++;
        m.style.opacity = o.toFixed(3);
        m.style.translate = reduce ? "0px 0px" : `0px ${((1 - o) * 12).toFixed(1)}px`;
      });
      typing.style.opacity = dp > 0.5 && dp < 0.62 ? "1" : "0";
      deviceInner.style.translate = `0px ${(-Math.max(0, shownMsgs - 3) * 64).toFixed(0)}px`;

      paint(Math.min(s, LENGTH * f), t);

      // Floating nav: mounts past the hero, tucks while scrolling down, returns on scroll up.
      if (!shown && y > vh * 0.6) { nav.classList.add("show"); shown = true; }
      if (shown && y < vh * 0.3) { nav.classList.remove("show"); shown = false; }
      if (Math.abs(y - lastY) > 2) nav.classList.toggle("tuck", y > lastY && y > vh * 0.6);
      lastY = y;

      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);

    return () => {
      cancelAnimationFrame(raf);
      clearTimeout(idle);
      removeEventListener("resize", measure);
      io.disconnect();
      ctaIo.disconnect();
      removeEventListener("scroll", settle);
      html.classList.remove("st-on", "rv-on");
    };
  }, []);

  const spent = Math.min(d.keysUsed, 15);

  return (
    <div className="qs" ref={root}>
      {/* floating nav pill */}
      <nav className="st-fnav" aria-label="Site">
        <div className="st-fnav-bar">
          <Link href="/drill" className="st-fnav-link">Attack drill</Link>
          <Link href="/" className="st-fnav-logo" aria-label="QSafe Payouts home">
            <Mark size={22} /> QSafe
          </Link>
          <OpenAppButton className="st-btn st-btn--sm">Open app</OpenAppButton>
        </div>
      </nav>

      <section className="st-scroll" aria-label="How QSafe protects payouts from quantum computers">
        <div className="st-stage">
          <div className="st-stage-inner">
            <canvas className="st-canvas" aria-hidden />

            {/* 1 · hero */}
            <div className="st-layer st-hero" data-scene="hero">
              <div className="st-scrim" />
              <header className="st-topbar">
                <Link href="/" className="st-brand"><Mark size={24} /> QSafe Payouts</Link>
                <nav className="st-toplinks" aria-label="Main">
                  <Link href="/drill">Attack drill</Link>
                  <Link href="/docs">How it works</Link>
                  <a href={d.repo} target="_blank" rel="noreferrer">GitHub</a>
                </nav>
                <OpenAppButton className="st-btn st-btn--sm">Open app</OpenAppButton>
              </header>
              <div className="st-hero-body">
                <p className="st-eyebrow">Quantum-safe treasury · {d.live ? `live on ${d.network}` : "QDay Aevum testnet"}</p>
                <h1 className="st-hero-title">Payouts a quantum computer can&apos;t steal.</h1>
                <p className="st-lede">
                  A stablecoin treasury where every payout needs your wallet <em>and</em> a one-time key made only of hashes, the kind of
                  math quantum computers can&apos;t shortcut.
                </p>
                <div className="st-hero-cta">
                  <OpenAppButton className="st-btn">Open app</OpenAppButton>
                  <Link href="/create" className="st-btn st-btn--ghost">Create your treasury</Link>
                </div>
                {d.live && (
                  <dl className="st-badges">
                    <div><dt>held in the demo treasury</dt><dd>{d.balance}<small> tUSD8</small></dd></div>
                    <div><dt>payouts with two signatures</dt><dd>{d.payouts}</dd></div>
                    <div><dt>one-time keys spent</dt><dd>{d.keysUsed}<small> / 16</small></dd></div>
                  </dl>
                )}
                <p className="st-backed">Built on QDay Aevum · tUSD8 · WOTS+ · keccak256</p>
              </div>
              <div className="st-cue" aria-hidden>Scroll<i /></div>
            </div>

            {/* 2 · statement: today */}
            <div className="st-layer st-statement" data-scene="s1">
              <div className="st-scrim" />
              <div className="st-statement-copy">
                <p className="st-eyebrow">Today</p>
                <h2 className="st-card-title">Every crypto wallet is one secret key.</h2>
                <p className="st-body">
                  Every transaction you sign also publishes the matching public key. On today&apos;s computers, working backwards from it would take
                  longer than the age of the universe.
                </p>
              </div>
            </div>

            {/* 3 · statement: Q-Day */}
            <div className="st-layer st-statement" data-scene="s2">
              <div className="st-scrim" />
              <div className="st-statement-copy">
                <p className="st-eyebrow st-eyebrow--alert">Q-Day</p>
                <h2 className="st-card-title">Q-Day is the day that stops being true.</h2>
                <p className="st-body">
                  A large enough quantum computer running Shor&apos;s algorithm turns a public key back into its private key. Whoever holds it signs
                  as you, and can empty anything that key controls, in one transaction.
                </p>
              </div>
            </div>

            {/* 4 · chapter break */}
            <div className="st-layer st-chapter" data-scene="chapter">
              <h2>So every payout needs a second key, built from math quantum computers can&apos;t shortcut.</h2>
              <Link href="/docs">How it works →</Link>
            </div>

            {/* 5 · scrub: the sixteen one-time keys */}
            <div className="st-layer st-scrub" data-scene="scrub">
              <div className="st-scrub-head">
                <p className="st-eyebrow">One-time keys · WOTS+</p>
                <h2 className="st-scene-title">Sixteen keys. Each one signs exactly once, then it&apos;s spent.</h2>
              </div>
              <div className="st-ruler" aria-hidden>
                {Array.from({ length: 16 }, (_, i) => (
                  <div key={i} className={`st-key${i < spent ? " is-spent" : ""}${i === 15 ? " is-rot" : ""}`}>
                    <span className="st-key-ticks">
                      <i className="major" />
                      {Array.from({ length: 9 }, (_, j) => <i key={j} />)}
                    </span>
                    <b>KEY {String(i).padStart(2, "0")}</b>
                    <small>{i === 15 ? "rotation" : i < spent ? "spent" : "ready"}</small>
                  </div>
                ))}
              </div>
              <div className="st-scrub-foot">
                <div className="st-data-card" data-scrub-step>
                  <p className="st-card-eyebrow">One-time keys spent{d.live ? " · demo treasury" : ""}</p>
                  {d.live && <span className="st-pill">live</span>}
                  <p className="st-num">{d.live ? d.keysUsed : "—"}<small> / 16</small></p>
                  <p className="st-card-line">Signing reveals part of the key, so reusing it would leak it. The contract refuses any key twice.</p>
                </div>
                <ul className="st-details" data-scrub-step>
                  <li>67 hash chains per key</li>
                  <li>Only the Merkle root goes on-chain</li>
                  <li>Keys never leave your browser</li>
                  <li>Last key rotates in a fresh set</li>
                </ul>
              </div>
            </div>

            {/* 6 · beats: how one payout is approved */}
            <div className="st-layer st-beats" data-scene="beats">
              <div className="st-scrim" />
              <div className="st-beat-copies">
                {BEATS.map((b, i) => (
                  <div key={b.title} className="st-beat-copy" data-beat={i}>
                    <p className="st-eyebrow">Step {i + 1} of 3</p>
                    <h2 className="st-scene-title">{b.title}</h2>
                    <p className="st-body">{b.body}</p>
                  </div>
                ))}
              </div>
              <div className="st-data-card st-beat-card">
                {BEATS.map((b, i) => (
                  <div key={b.title} className="st-beat-face" data-beat-face={i}>
                    <p className="st-card-eyebrow">One payout</p>
                    <span className="st-pill">{b.pill}</span>
                    <p className="st-num">{b.num}<small> {b.unit}</small></p>
                    <div className="st-chips">
                      {b.chips.map((c) => <span key={c} className="st-chip">{c}</span>)}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* 7 · device: the attack, played back from the chain */}
            <div className="st-layer st-device-scene" data-scene="device">
              <div className="st-scrim" />
              <div className="st-device-copy">
                <p className="st-eyebrow">Quantum attack drill · a test run</p>
                <h2 className="st-scene-title">Even with the real wallet key, the payout is rejected.</h2>
                <p className="st-body">
                  We test the Q-Day case on-chain: a payout signed with the owner&apos;s real wallet key, but without the one-time key. The contract rejects it and nothing moves. Run the test yourself and check every step on the explorer. No wallet needed.
                </p>
                <Link href="/drill" className="st-btn">Run the test yourself</Link>
              </div>
              <div className="st-device">
                <div className="st-device-bar"><span>Attack drill · test run</span><span>{d.live ? d.network : "testnet"}</span></div>
                <div className="st-device-view">
                  <div className="st-device-inner">
                    {d.attack ? (
                      <>
                        <p className="st-msg st-msg--thief" data-msg>Test: what if the wallet key were cracked?</p>
                        <p className="st-msg st-msg--thief" data-msg>Payout of {d.attack.amount} tUSD8, signed with the real wallet key. Valid.</p>
                        <p className="st-msg st-msg--thief" data-msg>One-time key: missing, so a wrong one is sent.</p>
                        <p className={`st-msg st-msg--chain${d.attack.reverted ? "" : " is-bad"}`} data-msg>
                          <b>{d.attack.reverted ? "Rejected · BadHashSignature" : "Succeeded"}</b>
                          <span>
                            block {d.attack.block} ·{" "}
                            {d.attack.url ? <a href={d.attack.url} target="_blank" rel="noreferrer">{d.attack.tx} ↗</a> : d.attack.tx}
                          </span>
                        </p>
                        <p className="st-msg st-msg--chain" data-msg>
                          <b>Treasury balance: {d.balance} tUSD8</b>
                          <span>{d.attack.reverted ? "Nothing moved." : ""}</span>
                        </p>
                      </>
                    ) : (
                      <>
                        {Array.from({ length: 5 }, (_, i) => (
                          <p key={i} className="st-msg st-msg--chain" data-msg>{i === 0 ? "No test on record yet. Run the first one." : ""}</p>
                        ))}
                      </>
                    )}
                    <p className="st-typing" aria-hidden><i /><i /><i /></p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* short pin: the limits */}
      <section className="st-pin-short">
        <div className="st-pin-inner">
          <div data-rv>
            <p className="st-eyebrow">Treasury limits</p>
            <h2 className="st-scene-title">Limits no one can loosen with the wallet alone.</h2>
            <p className="st-body">
              Raising a cap, adding a payee or extending the expiry needs the one-time key too. Lowering them, pausing or shutting the treasury
              takes one wallet click, so a cracked wallet key could pause payouts but never redirect them.
            </p>
          </div>
          {d.live && (
            <div className="st-data-card st-limits" data-rv style={{ ["--rvd" as string]: "0.36s" }}>
              <p className="st-card-eyebrow">Demo treasury · read live</p>
              <span className="st-pill">on-chain</span>
              <dl>
                <div><dt>Per payout</dt><dd>{d.perPayoutCap} tUSD8</dd></div>
                <div><dt>Per day</dt><dd>{d.dailyCap} tUSD8</dd></div>
                <div><dt>Approved payees</dt><dd>{d.payees}</dd></div>
                <div><dt>Expires</dt><dd>{d.expires}</dd></div>
                {d.lastPayout && (
                  <div>
                    <dt>Last payout</dt>
                    <dd>
                      {d.lastPayout.url ? (
                        <a href={d.lastPayout.url} target="_blank" rel="noreferrer">{d.lastPayout.amount} tUSD8 · key #{d.lastPayout.leaf} ↗</a>
                      ) : (
                        `${d.lastPayout.amount} tUSD8 · key #${d.lastPayout.leaf}`
                      )}
                    </dd>
                  </div>
                )}
              </dl>
            </div>
          )}
        </div>
      </section>

      {/* CTA: the one frame breakout, then the footer */}
      <div className="st-cta-track">
        <div className="st-cta-pin">
          <div className="st-cta">
            <span className="st-cta-mark"><Mark size={44} /></span>
            <h2 className="st-cta-title">Safe past Q-Day.</h2>
            <div className="st-cta-pair">
              <div>
                <Link href="/drill" className="st-btn st-btn--lg">Run the attack drill</Link>
                <p>a test run anyone can check · no wallet needed</p>
              </div>
              <div>
                <Link href="/create" className="st-btn st-btn--lg">Create your treasury</Link>
                <p>for owners · about 2 minutes</p>
              </div>
            </div>
          </div>
          <div className="st-marquee" aria-label="Built with">
            <p className="st-card-eyebrow">Built with</p>
            <div className="st-marquee-mask">
              <div className="st-marquee-track">
                {[0, 1].map((k) => (
                  <div key={k} className="st-marquee-set" aria-hidden={k === 1}>
                    {["QDay Aevum", "tUSD8", "WOTS+", "keccak256", "Merkle trees", "EIP-712", "EIP-3009", "Foundry", "viem", "wagmi"].map((t) => (
                      <span key={t}>{t}</span>
                    ))}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
        <footer className="st-foot">
          <div className="st-foot-top">
            <div>
              <Link href="/" className="st-brand"><Mark size={22} /> QSafe Payouts</Link>
              <p>Stablecoin payouts that survive Q-Day. Built for QDay Aevum.</p>
            </div>
            <nav className="st-foot-cols" aria-label="Footer">
              <div><b>Product</b><Link href="/dashboard">Treasury app</Link><Link href="/create">Create treasury</Link><Link href="/drill">Attack drill</Link></div>
              <div><b>Proof</b><Link href="/activity">Activity</Link><Link href="/docs">How it works</Link><a href={d.repo} target="_blank" rel="noreferrer">Source code</a></div>
              <div>
                <b>Network</b>
                {d.treasuryUrl && <a href={d.treasuryUrl} target="_blank" rel="noreferrer">Demo treasury</a>}
                <a href="https://explorer-test.qday.info" target="_blank" rel="noreferrer">Aevum explorer</a>
                <a href="https://faucet.qday.info/en" target="_blank" rel="noreferrer">Test token faucet</a>
              </div>
            </nav>
          </div>
          <p className="st-legal">MIT licensed · Testnet only: tUSD8 here has no real-world value.</p>
          <p className="st-giant" aria-hidden>QSafe</p>
        </footer>
      </div>
    </div>
  );
}
