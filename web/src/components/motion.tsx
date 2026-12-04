import { createContext, useContext, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import Lenis from "lenis";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";

gsap.registerPlugin(ScrollTrigger);
export const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/* ---------- smooth scroll on gsap's ticker ---------- */
let lenis: Lenis | null = null;
export function useSmoothScroll() {
  useEffect(() => {
    if (reduced()) return;
    lenis = new Lenis({ duration: 1.1, smoothWheel: true });
    lenis.on("scroll", ScrollTrigger.update);
    const tick = (t: number) => lenis?.raf(t * 1000);
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);
    return () => { gsap.ticker.remove(tick); lenis?.destroy(); lenis = null; };
  }, []);
}

/* ---------- page transition: a vault door rolls shut, its wheel turns and bolts throw, then it swings open ---------- */
const NAMES: Record<string, [string, string]> = {
  "/": ["Public Plan", "the vault"],
  "/plan": ["The plan", "every tranche, every reason"],
  "/how": ["How it works", "try to break it"],
  "/proof": ["Proof", "tests and data"],
};
const Ctx = createContext<(to: string) => void>(() => {});
const BOLTS = Array.from({ length: 18 }, (_, i) => (i / 18) * 360);

function DoorSvg() {
  return (
    <svg viewBox="-100 -100 200 200" aria-hidden="true">
      <defs>
        <radialGradient id="dr-face" cx="40%" cy="35%" r="75%">
          <stop offset="0" stopColor="#2b313d" /><stop offset="0.6" stopColor="#151922" /><stop offset="1" stopColor="#0a0c12" />
        </radialGradient>
        <linearGradient id="dr-steel" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#c9d0dc" /><stop offset="0.5" stopColor="#6b7384" /><stop offset="1" stopColor="#2a2f3a" />
        </linearGradient>
      </defs>
      <circle r="99" fill="url(#dr-face)" />
      <g className="bolts">{BOLTS.map((a) => <rect key={a} className="bolt" x="84" y="-2.2" width="12" height="4.4" rx="1" fill="url(#dr-steel)" transform={`rotate(${a})`} />)}</g>
      <circle r="80" fill="none" stroke="#2c323e" strokeWidth="1.2" />
      <circle r="62" fill="none" stroke="rgba(245,194,107,.5)" strokeWidth=".35" strokeDasharray=".4 2.75" />
      <circle r="40" fill="none" stroke="#252a35" strokeWidth="6" />
      <g className="wheel">
        {[0, 120, 240].map((a) => <rect key={a} x="-1.6" y="-30" width="3.2" height="30" rx="1.6" fill="url(#dr-steel)" transform={`rotate(${a})`} />)}
        <circle r="7" fill="url(#dr-steel)" />
        <circle r="2.4" fill="#ff3fa4" />
      </g>
    </svg>
  );
}

export function Transitions({ children }: { children: ReactNode }) {
  const nav = useNavigate();
  const { pathname } = useLocation();
  const el = useRef<HTMLDivElement>(null);
  const [dest, setDest] = useState<[string, string]>(["", ""]);
  const busy = useRef(false);

  const go = async (to: string) => {
    if (busy.current || to === pathname) return;
    if (reduced()) { nav(to); window.scrollTo(0, 0); return; }
    busy.current = true;
    setDest(NAMES[to] ?? [to, ""]);
    const root = el.current!, svg = root.querySelector("svg")!, label = root.querySelector(".dest")!;
    const bolts = root.querySelectorAll(".bolt"), wheel = root.querySelector(".wheel")!;
    root.classList.add("busy");
    gsap.set(svg, { scale: 0, rotate: -110, opacity: 1 });
    gsap.set(bolts, { x: 8 });
    gsap.set(wheel, { rotate: 0, svgOrigin: "0 0" });
    await gsap.timeline()
      .to(svg, { scale: 1, rotate: 0, duration: 0.6, ease: "power3.inOut" })
      .to(bolts, { x: -6, duration: 0.18, ease: "power2.in", stagger: 0.008 }, ">-0.06")
      .to(wheel, { rotate: 120, duration: 0.45, ease: "power2.inOut" }, "<")
      .to(label, { opacity: 1, duration: 0.25 }, "<0.05")
      .then();
    nav(to);
    lenis?.scrollTo(0, { immediate: true }); window.scrollTo(0, 0);
    await gsap.timeline({ delay: 0.12 })
      .to(wheel, { rotate: 0, duration: 0.4, ease: "power2.inOut" })
      .to(bolts, { x: 8, duration: 0.18, stagger: 0.006 }, "<0.1")
      .to(label, { opacity: 0, duration: 0.2 }, "<")
      .to(svg, { scale: 2.4, rotate: 70, opacity: 0, duration: 0.75, ease: "power3.in" }, ">-0.05")
      .then();
    root.classList.remove("busy");
    busy.current = false;
    ScrollTrigger.refresh();
  };

  return (
    <Ctx.Provider value={go}>
      {children}
      <div className="vaultdoor" ref={el} aria-hidden="true">
        <DoorSvg />
        <div className="dest"><div style={{ marginTop: "38vh" }}><b>{dest[0]}</b><small>{dest[1]}</small></div></div>
      </div>
    </Ctx.Provider>
  );
}

export function Go({ to, children, className, ...rest }: { to: string; children: ReactNode; className?: string; "aria-label"?: string }) {
  const go = useContext(Ctx);
  const { pathname } = useLocation();
  const click = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    go(to);
  };
  return <a href={to} onClick={click} className={`${className ?? ""} ${pathname === to ? "on" : ""}`} {...rest}>{children}</a>;
}

/* ---------- cursor: an arrow with a tiny order-book depth histogram; pointer speed raises the bars ---------- */
export function DepthCursor() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!window.matchMedia("(hover: hover) and (min-width: 721px)").matches) return;
    document.body.classList.add("has-depth");
    const r = root.current!, bars = [...r.querySelectorAll<HTMLElement>(".bars i")], label = r.querySelector<HTMLElement>(".label")!;
    let x = -100, y = -100, px = x, py = y, speed = 0, over = false, raf = 0;
    const hist = new Array(bars.length).fill(0);
    const move = (e: PointerEvent) => {
      x = e.clientX; y = e.clientY;
      r.classList.add("seen");
      const t = (e.target as HTMLElement).closest<HTMLElement>("a,button,[data-cursor]");
      over = !!t;
      r.classList.toggle("over", over);
      label.textContent = t?.dataset.cursor ?? "";
    };
    const frame = () => {
      speed = speed * 0.85 + Math.hypot(x - px, y - py) * 0.15;
      px = x; py = y;
      hist.shift(); hist.push(over ? 1 : Math.min(1, speed / 28));
      bars.forEach((b, i) => (b.style.height = `${3 + hist[i] * 13}px`));
      r.style.transform = `translate(${x}px, ${y}px)`;
      raf = requestAnimationFrame(frame);
    };
    addEventListener("pointermove", move);
    raf = requestAnimationFrame(frame);
    return () => { removeEventListener("pointermove", move); cancelAnimationFrame(raf); document.body.classList.remove("has-depth"); };
  }, []);
  return (
    <div className="depth" ref={root} aria-hidden="true">
      <div className="tip" /><div className="bars">{Array.from({ length: 7 }, (_, i) => <i key={i} />)}</div><div className="label" />
    </div>
  );
}

/* ---------- kinetic headline: the text unlocks in tranches, a steel shutter sliding off each chunk on a fixed beat ---------- */
export function Unlock({ text, as: Tag = "h1", className, beat = 160 }: { text: string; as?: "h1" | "h2"; className?: string; beat?: number }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { el.classList.add("in"); io.disconnect(); } }, { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  // tranches of roughly two words, so the reveal reads as a schedule rather than a typewriter
  const words = text.split(" "), chunks: string[] = [];
  for (let i = 0; i < words.length; i += words[i].length > 6 ? 1 : 2) chunks.push(words.slice(i, i + (words[i].length > 6 ? 1 : 2)).join(" "));
  return (
    <Tag ref={ref} className={`unlock ${className ?? ""}`} aria-label={text}>
      {chunks.map((c, i) => (
        <span key={i} aria-hidden="true">
          <span className="chunk" style={{ ["--d" as string]: `${i * beat}ms` }}><span>{c}</span></span>{i < chunks.length - 1 ? " " : ""}
        </span>
      ))}
    </Tag>
  );
}

/** Fades children up when they enter the viewport. */
export function useReveal() {
  useEffect(() => {
    const io = new IntersectionObserver((es) => es.forEach((e) => e.isIntersecting && (e.target.classList.add("in"), io.unobserve(e.target))), { threshold: 0.12 });
    const scan = () => document.querySelectorAll(".reveal:not(.in)").forEach((el) => io.observe(el));
    scan();
    const mo = new MutationObserver(scan);
    mo.observe(document.body, { childList: true, subtree: true });
    return () => { io.disconnect(); mo.disconnect(); };
  }, []);
}

/** Buttons lean toward the pointer and leave a ripple where pressed. */
export function useMagneticButtons() {
  useEffect(() => {
    const move = (e: PointerEvent) => {
      document.querySelectorAll<HTMLElement>(".btn").forEach((b) => {
        const r = b.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const d = Math.hypot(e.clientX - cx, e.clientY - cy);
        const pull = d < 110 ? (110 - d) / 110 : 0;
        b.style.setProperty("--mx", `${(e.clientX - cx) * 0.16 * pull}px`);
        b.style.setProperty("--my", `${(e.clientY - cy) * 0.22 * pull}px`);
      });
    };
    const down = (e: PointerEvent) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>(".btn");
      if (!b) return;
      const r = b.getBoundingClientRect(), s = Math.max(r.width, r.height) * 2.2, dot = document.createElement("span");
      dot.className = "ripple";
      Object.assign(dot.style, { width: `${s}px`, height: `${s}px`, left: `${e.clientX - r.left - s / 2}px`, top: `${e.clientY - r.top - s / 2}px` });
      b.appendChild(dot);
      setTimeout(() => dot.remove(), 750);
    };
    if (window.matchMedia("(hover: hover)").matches) addEventListener("pointermove", move);
    addEventListener("pointerdown", down);
    return () => { removeEventListener("pointermove", move); removeEventListener("pointerdown", down); };
  }, []);
}
