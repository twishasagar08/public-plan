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
    lenis = new Lenis({ duration: 1.15, smoothWheel: true });
    lenis.on("scroll", ScrollTrigger.update);
    const tick = (t: number) => lenis?.raf(t * 1000);
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);
    return () => { gsap.ticker.remove(tick); lenis?.destroy(); lenis = null; };
  }, []);
}

/* ---------- page transition: the gnomon's shadow sweeps over, the page changes under it, the shadow moves on ---------- */
const NAMES: Record<string, [string, string]> = {
  "/": ["Public Plan", "the plaza"],
  "/plan": ["The Plan", "every sale, every reason"],
  "/how": ["How it works", "what the account allows"],
  "/proof": ["Proof", "what was tested and where"],
};
const Ctx = createContext<(to: string) => void>(() => {});

export function Transitions({ children }: { children: ReactNode }) {
  const nav = useNavigate();
  const { pathname } = useLocation();
  const el = useRef<HTMLDivElement>(null);
  const [dest, setDest] = useState<[string, string] | null>(null);
  const busy = useRef(false);

  const animate = (prop: "--a" | "--b", ms: number) =>
    new Promise<void>((done) => {
      const t0 = performance.now();
      const step = (t: number) => {
        const k = Math.min(1, (t - t0) / ms);
        const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
        el.current!.style.setProperty(prop, `${e * 180}deg`);
        if (k < 1) requestAnimationFrame(step); else done();
      };
      requestAnimationFrame(step);
    });

  const go = async (to: string) => {
    if (busy.current || to === pathname) return;
    if (reduced()) { nav(to); window.scrollTo(0, 0); return; }
    busy.current = true;
    const s = el.current!.style;
    s.setProperty("--a", "0deg"); s.setProperty("--b", "0deg");
    el.current!.classList.add("busy");
    setDest(NAMES[to] ?? [to, ""]);
    await animate("--b", 620);
    nav(to);
    lenis?.scrollTo(0, { immediate: true }); window.scrollTo(0, 0);
    await new Promise((r) => setTimeout(r, 160));
    setDest(null);
    await animate("--a", 720);
    s.setProperty("--a", "0deg"); s.setProperty("--b", "0deg");
    el.current!.classList.remove("busy");
    busy.current = false;
    ScrollTrigger.refresh();
  };

  return (
    <Ctx.Provider value={go}>
      {children}
      <div className="sweep" ref={el} aria-hidden="true">
        <div className={`dest ${dest ? "on" : ""}`}>{dest?.[0]}<small>{dest?.[1]}</small></div>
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

/* ---------- cursor: a gnomon whose shadow falls away from a low sun at the top left ---------- */
export function Gnomon() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!window.matchMedia("(hover: hover) and (min-width: 721px)").matches) return;
    document.body.classList.add("has-gnomon");
    const r = root.current!, pin = r.querySelector<HTMLDivElement>(".pin")!, shade = r.querySelector<HTMLDivElement>(".shade")!;
    const label = r.querySelector<HTMLDivElement>(".label")!;
    let x = innerWidth / 2, y = innerHeight / 2, sx = x, sy = y, raf = 0;
    const move = (e: PointerEvent) => {
      x = e.clientX; y = e.clientY;
      r.classList.add("seen");
      const t = (e.target as HTMLElement).closest<HTMLElement>("a,button,[data-cursor]");
      r.classList.toggle("over", !!t);
      label.textContent = t?.dataset.cursor ?? "";
    };
    const frame = () => {
      sx += (x - sx) * 0.28; sy += (y - sy) * 0.28;
      pin.style.transform = `translate(${sx}px, ${sy}px)`;
      // the sun sits off-screen at the top left; the further from it, the longer and lower the shadow
      const dx = sx + 200, dy = sy + 260, ang = Math.atan2(dy, dx), len = 18 + Math.hypot(dx, dy) * 0.05;
      shade.style.transform = `translate(${sx}px, ${sy}px) rotate(${ang}rad)`;
      shade.style.width = `${len}px`;
      label.style.transform = `translate(${sx}px, ${sy}px)`;
      raf = requestAnimationFrame(frame);
    };
    addEventListener("pointermove", move);
    raf = requestAnimationFrame(frame);
    return () => { removeEventListener("pointermove", move); cancelAnimationFrame(raf); document.body.classList.remove("has-gnomon"); };
  }, []);
  return (
    <div className="gnomon" ref={root} aria-hidden="true">
      <div className="shade" /><div className="pin" /><div className="label" />
    </div>
  );
}

/* ---------- kinetic headline: words rise out of the stone and a raking light passes over them ---------- */
export function Rake({ text, as: Tag = "h1", className }: { text: string; as?: "h1" | "h2"; className?: string }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { el.classList.add("in"); io.disconnect(); } }, { threshold: 0.2 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const words = text.split(" ");
  return (
    <Tag ref={ref} className={`rake ${className ?? ""}`} aria-label={text}>
      {words.map((w, i) => (
        <span key={i} aria-hidden="true">
          <span className="w"><span style={{ ["--i" as string]: i }}>{w}</span></span>{i < words.length - 1 ? " " : ""}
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
export function useStoneButtons() {
  useEffect(() => {
    const move = (e: PointerEvent) => {
      document.querySelectorAll<HTMLElement>(".btn").forEach((b) => {
        const r = b.getBoundingClientRect(), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const d = Math.hypot(e.clientX - cx, e.clientY - cy);
        const pull = d < 110 ? (110 - d) / 110 : 0;
        b.style.setProperty("--mx", `${(e.clientX - cx) * 0.18 * pull}px`);
        b.style.setProperty("--my", `${(e.clientY - cy) * 0.25 * pull}px`);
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
