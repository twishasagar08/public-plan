import { Route, Routes } from "react-router-dom";
import { DepthCursor, Go, Transitions, useMagneticButtons, useReveal, useSmoothScroll } from "./components/motion";
import Home from "./pages/Home";
import Plan from "./pages/Plan";
import How from "./pages/How";
import Proof from "./pages/Proof";

const REPO = "https://github.com/twishasagar08/public-plan";

function Nav() {
  return (
    <nav className="nav" aria-label="Main">
      <Go to="/" className="brand" aria-label="Public Plan home">
        <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
          <circle cx="14" cy="14" r="12.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((a, i) => (
            <circle key={a} cx={14 + Math.sin((a * Math.PI) / 180) * 9} cy={14 - Math.cos((a * Math.PI) / 180) * 9} r="1.6" fill={i < 3 ? "#ff3fa4" : "#5b6377"} />
          ))}
          <path d="M14 14 L14 7" stroke="#f5c26b" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
        <span>Public Plan</span>
      </Go>
      <div className="links">
        <Go to="/plan">The plan</Go>
        <Go to="/how">How it works</Go>
        <Go to="/proof">Proof</Go>
      </div>
      <a className="gh" href={REPO} target="_blank" rel="noreferrer" aria-label="GitHub repository" data-cursor="source">
        <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
          <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
        </svg>
      </a>
    </nav>
  );
}

function Foot() {
  return (
    <footer className="foot">
      <div className="wrap">
        <span>Public Plan, by Twisha V Sagar. Built for ETHGlobal Agentic Markets on Base, Uniswap and Bloxchain.</span>
        <a href={REPO} target="_blank" rel="noreferrer">Source on GitHub</a>
      </div>
    </footer>
  );
}

export default function App() {
  useSmoothScroll();
  useReveal();
  useMagneticButtons();
  return (
    <Transitions>
      <Nav />
      <main>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/plan" element={<Plan />} />
          <Route path="/how" element={<How />} />
          <Route path="/proof" element={<Proof />} />
          <Route path="*" element={<Home />} />
        </Routes>
      </main>
      <Foot />
      <DepthCursor />
    </Transitions>
  );
}
