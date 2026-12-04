import { lazy, Suspense, useEffect, useRef, useState } from "react";
import gsap from "gsap";
import { Go, Rake, reduced } from "../components/motion";
import { eth, tokens } from "../lib/format";
import { usePlan } from "../lib/usePlan";
import { plaza, type Hud } from "../three/store";
import "./home.css";

const scene = import("../three/Plaza"); // start fetching the 3D chunk while the page hydrates
const Plaza = lazy(() => scene);

const CHAPTERS = [
  ["The plan is set in stone", "The founder writes the sale once: how many tranches, how far apart, and the lowest price. It lives in a contract the account trusts, not in a promise on a blog."],
  ["When the hour comes, an agent sells", "An AI agent reads Uniswap and picks a swap or a CCA auction for that tranche, and its reason is published on-chain with the sale. The ETH goes back to the account."],
  ["Anything else bounces off", "Too early, too big, sent somewhere else, below the limit price, signed by another key: the account refuses it. The founder cannot skip the plan either."],
  ["Changes wait in the open", "A new plan can be proposed at any time, but Bloxchain holds it for the cooling-off. Holders see the change a full day before it can act."],
];

export default function Home() {
  const story = useRef<HTMLElement>(null);
  const [hud, setHud] = useState<Hud>({ title: "Tranche 1 of 4", line: "waiting for its hour" });
  const [ch, setCh] = useState(0);
  const d = usePlan();

  useEffect(() => {
    // scroll speed and pointer feed the scene
    let lastY = scrollY, raf = 0;
    const frame = () => { plaza.velocity = Math.max(plaza.velocity, Math.abs(scrollY - lastY) * 60); lastY = scrollY; raf = requestAnimationFrame(frame); };
    raf = requestAnimationFrame(frame);
    const move = (e: PointerEvent) => { plaza.px = e.clientX / innerWidth - 0.5; plaza.py = e.clientY / innerHeight - 0.5; };
    addEventListener("pointermove", move);

    const ctx = gsap.context(() => {
      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: story.current, start: "top top", end: "bottom bottom", scrub: reduced() ? true : 0.8,
          onUpdate: (st) => setCh(Math.min(3, Math.floor(st.progress * 4 * 0.999))),
        },
      });
      tl.fromTo(plaza, { storyMix: 0 }, { storyMix: 1, duration: 0.25, ease: "none" }, 0)
        .fromTo(plaza, { chapter: 0 }, { chapter: 4, duration: 4, ease: "none" }, 0);
      gsap.to(".plaza-wrap", { opacity: 0.0, ease: "none", scrollTrigger: { trigger: ".after", start: "top bottom", end: "top 30%", scrub: true } });
      gsap.utils.toArray<HTMLElement>(".count").forEach((el) => {
        const to = Number(el.dataset.to), dp = Number(el.dataset.dp ?? 0), o = { v: 0 };
        gsap.to(o, { v: to, ease: "none", onUpdate: () => (el.textContent = o.v.toLocaleString("en-US", { minimumFractionDigits: dp, maximumFractionDigits: dp })),
          scrollTrigger: { trigger: el, start: "top 90%", end: "top 45%", scrub: true } });
      });
    });
    return () => { cancelAnimationFrame(raf); removeEventListener("pointermove", move); ctx.revert(); plaza.storyMix = 0; plaza.chapter = 0; };
  }, [d]);

  const raised = d ? d.sales.reduce((s, x) => s + Number(x.proceeds ?? 0) / 1e18, 0) : 0;
  return (
    <div className="home">
      <div className="plaza-wrap"><Suspense fallback={null}><Plaza onHud={setHud} /></Suspense></div>

      <section className="hero">
        <div className="sim-hud" aria-live="off">
          <span className="label">Simulation</span>
          <b>{hud.title}</b>
          <span>{hud.line}</span>
        </div>
        <div className="plaque">
          <Rake text="A founder's sale on a public clock" />
          <p>
            Public Plan locks an insider's tokens into a schedule anyone can read. An agent sells each tranche on Uniswap when its hour comes,
            explains why on-chain, and the account refuses every other move.
          </p>
          <div className="ctas">
            <Go to="/plan" className="btn">Read the plan</Go>
            <Go to="/how" className="btn ghost">How it works</Go>
          </div>
        </div>
        <div className="scroll-cue label" aria-hidden="true">scroll, and the shadow moves</div>
      </section>

      <section className="story" ref={story} aria-label="How a Public Plan runs, in four steps">
        <div className={`pin side-${ch === 0 || ch === 2 ? "right" : "left"}`}>
          <div className="tablet">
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
            <div className="reveal">
              <span className="label">who it is for</span>
              <h2>Holders, finally told in advance</h2>
            </div>
            <div className="reveal">
              <p>
                Today a founder's sale shows up as a red candle, and holders read about it afterwards. With Public Plan the founder
                commits first: the size, the pace and the floor are public, and the account can only do what the plan says.
              </p>
              <p className="muted">
                For founders it is a credible way to take liquidity without spooking the market. For holders it is a page like this one,
                where every tranche, price and reason is in the open, and every change shows up a day early.
              </p>
            </div>
          </div>

          {d && (
            <div className="run slab reveal">
              <div className="run-head">
                <span className={`chip ${d.source}`}><span className="dot" />{d.label}</span>
                <Go to="/plan" className="btn ghost">See every sale</Go>
              </div>
              <div className="figures">
                <div><b className="count" data-to={d.sold}>0</b><span className="label">tranches sold of {d.tranches}</span></div>
                <div><b className="count" data-to={raised} data-dp="3">0</b><span className="label">ETH raised for the account</span></div>
                <div><b className="count" data-to={d.sales.filter((s) => s.kind === "auction").length}>0</b><span className="label">sold by CCA auction</span></div>
                <div><b>{tokens(d.balances.token)}</b><span className="label">{d.symbol} still held, waiting</span></div>
              </div>
              <p className="muted small">
                {d.source === "live"
                  ? "Read live from Base mainnet."
                  : `Real transactions against Base mainnet state, run on a fork. The latest swap returned ${eth(d.sales.at(-1)?.proceeds ?? "0")} ETH to the account, and a proposed plan change is still cooling off.`}
              </p>
            </div>
          )}

          <div className="close reveal">
            <Rake as="h2" text="Sell in daylight" />
            <div className="ctas">
              <Go to="/plan" className="btn">Read the plan</Go>
              <Go to="/proof" className="btn ghost">See the proof</Go>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
