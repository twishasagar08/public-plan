import { lazy, Suspense, useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { Go, Unlock, reduced } from "../components/motion";
import { duration, eth, tokens, when } from "../lib/format";
import { nextWords, slots } from "../lib/planData";
import { useClock, usePlan } from "../lib/usePlan";
import RunSwitch from "../components/RunSwitch";
import { vault, type Hud } from "../three/store";
import "./home.css";

const scene = import("../three/Vault"); // fetch the 3D chunk while the page hydrates
const Vault = lazy(() => scene);

const CHAPTERS = [
  ["The plan is locked in", "The founder sets the sale once: how many tranches, how far apart, and the lowest price. The tokens sit in a Bloxchain account whose only broadcaster is that plan, so every transfer out has to pass through it."],
  ["On its hour, one bolt opens", "Buyer agents bid for the tranche in a public book. The selling agent checks each wallet, calls out bluffs, picks a Uniswap swap or a CCA auction, and publishes why. The ETH flows straight back into the account."],
  ["Everything else sparks off the steel", "Too early, too big, sent elsewhere, a floor talked under the limit price, signed by another key: refused. The founder cannot skip the plan either."],
  ["Changes wait in the open", "A new plan can be proposed at any time, but the account's time lock holds it for the cooling-off. Holders see it coming for the whole cooling-off, one day or more, before it can act."],
];

export default function Home() {
  const story = useRef<HTMLElement>(null);
  const d = usePlan();
  // the illustration has as many bolts as the plan shown has tranches (kept while a view switch reloads the data)
  const [n, setN] = useState<number | null>(null);
  useEffect(() => { if (d) setN(Math.min(16, Math.max(2, slots(d)))); }, [d]);
  const [hud, setHud] = useState<Hud | null>(null);
  const [ch, setCh] = useState(0);

  useEffect(() => {
    let lastY = scrollY, raf = 0;
    const frame = () => { vault.velocity = Math.max(vault.velocity, Math.abs(scrollY - lastY) * 60); lastY = scrollY; raf = requestAnimationFrame(frame); };
    raf = requestAnimationFrame(frame);
    const move = (e: PointerEvent) => { vault.px = e.clientX / innerWidth - 0.5; vault.py = e.clientY / innerHeight - 0.5; };
    addEventListener("pointermove", move);
    const ctx = gsap.context(() => {
      gsap.timeline({
        scrollTrigger: {
          trigger: story.current, start: "top top", end: "bottom bottom", scrub: reduced() ? true : 0.8,
          onUpdate: (st) => setCh(Math.min(3, Math.floor(st.progress * 4 * 0.999))),
        },
      })
        .fromTo(vault, { storyMix: 0 }, { storyMix: 1, duration: 0.25, ease: "none" }, 0)
        .fromTo(vault, { chapter: 0 }, { chapter: 4, duration: 4, ease: "none" }, 0);
      gsap.to(".vault-wrap", { opacity: 0, ease: "none", scrollTrigger: { trigger: ".after", start: "top bottom", end: "top 25%", scrub: true } });
      gsap.utils.toArray<HTMLElement>(".sched .bar i").forEach((el, i) =>
        gsap.fromTo(el, { scaleY: 0 }, { scaleY: 1, ease: "none", scrollTrigger: { trigger: ".sched", start: `top ${85 - i * 4}%`, end: `top ${55 - i * 4}%`, scrub: true } }));
      gsap.utils.toArray<HTMLElement>(".count").forEach((el) => {
        const to = Number(el.dataset.to), dp = Number(el.dataset.dp ?? 0), o = { v: 0 };
        gsap.to(o, { v: to, ease: "none", onUpdate: () => (el.textContent = o.v.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp })),
          scrollTrigger: { trigger: el, start: "top 92%", end: "top 55%", scrub: true } });
      });
    });
    return () => { cancelAnimationFrame(raf); removeEventListener("pointermove", move); ctx.revert(); vault.storyMix = 0; vault.chapter = 0; };
  }, [d]);

  const raised = d ? d.sales.reduce((s, x) => s + BigInt(x.proceeds ?? "0"), 0n) : 0n;
  const now = useClock(d);
  const due = d ? d.nextAt - now : 0;
  // a saved read whose next tranche time has passed may predate a sale: say so until the live read lands
  const refreshing = d?.source === "snapshot" && d.loading && due <= 0;
  return (
    <div className="home">
      <div className="vault-wrap">{n && <Suspense fallback={null}><Vault onHud={setHud} n={n} /></Suspense>}</div>

      <section className="hero">
        <div className="sim-hud">
          <span className="label">illustration · {n ? `a ${n}-tranche plan, not live` : "not live data"}</span>
          <b>{hud?.title ?? (n ? `Tranche 1 of ${n}` : "")}</b>
          <span>{hud?.line ?? "locked until its hour"}</span>
        </div>
        <div className="hero-copy">
          <Unlock text="Agents bargain. The chain keeps them honest." />
          <p>
            Public Plan locks an insider's tokens in a Bloxchain account that only one plan can open. Before each tranche, buyer
            agents post offers on-chain; the selling agent checks their wallets, questions them in public, then picks a Uniswap swap or
            a CCA auction. Every move off the plan is refused.
          </p>
          <div className="ctas">
            <Go to="/plan" className="btn">Watch the plan <span className="arrow">→</span></Go>
            <Go to="/how" className="btn ghost">Try to break it</Go>
          </div>
        </div>
        {d && (
          <aside className="console" aria-label="The plan right now">
            <span className={`chip ${d.source}`}><span className="dot" />{d.testnet ? (d.source === "live" ? "live · Base Sepolia testnet" : d.source === "recorded" ? "recorded · first Base Sepolia plan" : `saved read, ${d.readAt ? when(d.readAt) : "time unknown"} · Base Sepolia testnet`) : d.source === "live" ? (d.fork ? "live on a fork" : "live on Base") : "recorded fork run"}</span>
            <div className="row"><span>Tranches sold</span><b>{d.sold}<small>/{d.tranches}</small></b></div>
            <div className="row"><span>ETH raised</span><b className="mint">{eth(raised, 4)}</b></div>
            <div className="row"><span>Next tranche</span><b className={`brass ${nextWords(d, now)?.includes("waiting") ? "late" : ""}`}>{refreshing ? "refreshing…" : nextWords(d, now, true) ?? duration(due)}</b></div>
            {nextWords(d, now)?.includes("waiting") && <div className="row late"><span>waiting for the agent (runs on the founder's laptop)</span></div>}
          </aside>
        )}
      </section>

      <section className="story" ref={story} aria-label="How a Public Plan runs">
        <div className={`pin side-${ch === 2 ? "right" : "left"}`}>
          <div className="card">
            <div className="ticks" aria-hidden="true">{CHAPTERS.map((_, i) => <i key={i} className={i <= ch ? "on" : ""} />)}</div>
            {CHAPTERS.map(([h, p], i) => (
              <div key={i} className={`chapter ${i === ch ? "on" : ""}`} aria-hidden={i !== ch}>
                <h2>{h}</h2>
                <p>{p}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="after">
        <div className="wrap section">
          <div className="who">
            <h2 className="reveal">Holders, told before it happens</h2>
            <div className="reveal">
              <p>
                Today a founder's sale shows up as a red candle, and holders find out afterwards. With Public Plan the founder commits
                first: the size, the pace and the floor price are on-chain, and the account can only do what the plan says.
              </p>
              <p className="muted">
                Founders get a credible way to take liquidity without spooking the market. Holders get a page like this one, with
                every tranche, price and reason in the open, and every change before it can act.
              </p>
            </div>
          </div>

          {d && (
            <div className="run panel reveal">
              <div className="run-head">
                <span className={`chip ${d.source}`}><span className="dot" />{d.label}</span>
                <Go to="/plan" className="btn ghost">Every sale <span className="arrow">→</span></Go>
              </div>
              <div className="run-src"><RunSwitch d={d} /></div>
              <div className="figures">
                <div><b className="count" data-to={d.sold}>0</b><span className="label">tranches sold of {d.tranches}</span></div>
                <div><b className="count mint" data-to={Number(raised) / 1e18} data-dp="4">0</b><span className="label">ETH back in the account</span></div>
                <div><b className="count pink" data-to={d.sales.filter((s) => s.kind === "auction").length}>0</b><span className="label">sold by CCA auction</span></div>
                <div><b>{tokens(d.balances.token)}</b><span className="label">{d.symbol} still locked</span></div>
              </div>
              <div className="sched" aria-label="Release schedule">
                {Array.from({ length: slots(d) }, (_, i) => {
                  const s = d.sales.find((x) => x.index === i);
                  return (
                    <div key={i} className={`bar ${s ? s.kind : i === d.sold ? "next" : "later"}`}>
                      <i />
                      <span className="label">{s ? (s.kind === "swap" ? "swap" : "auction") : i === d.sold ? "next" : "locked"}</span>
                    </div>
                  );
                })}
              </div>
              <div className="sched-key" aria-hidden="true"><span className="swap">swap</span><span className="auction">auction</span><span className="next">next</span><span className="later">locked</span></div>
            </div>
          )}

          <div className="close reveal">
            <Unlock as="h2" text="Sell in daylight." />
            <div className="ctas">
              <Go to="/plan" className="btn">Watch the plan <span className="arrow">→</span></Go>
              <Go to="/proof" className="btn ghost">See the proof</Go>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
