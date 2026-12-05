import { useEffect } from "react";
import gsap from "gsap";
import { Unlock } from "../components/motion";
import { short } from "../lib/format";
import { onBase } from "../lib/planData";
import { usePlan } from "../lib/usePlan";
import "./proof.css";

const REPO = "https://github.com/twishasagar08/public-plan";
// from `forge test` against a fork of Base mainnet, 5 Dec 2026
const TESTS: [string, string, number][] = [
  ["test_agentSellsTrancheBySwap", "the agent sells a due tranche with one Uniswap swap", 635805],
  ["test_agentSellsTrancheByAuction", "a tranche goes to a Uniswap CCA auction; bids clear; settle returns ETH and unsold tokens", 5005515],
  ["test_agentRaisedFloorRejectsLowBid", "the agent's raised floor shuts out a low bid; higher bids clear at that floor and unsold tokens return", 5379469],
  ["test_floorBelowLimitRefused", "an auction floor below the limit price is refused, however it was argued for", 70652],
  ["test_hugeFloorRefused", "a floor too large for the auction's price format is refused", 70639],
  ["test_bidAtExactFloor", "a CCA bid exactly at the floor is refused, so the agent keeps the floor a tick under its best buyer", 4592383],
  ["test_anyoneCanPost", "any address can post to a tranche's public book", 21531],
  ["test_secondTrancheTooEarly", "a second tranche before its hour is refused", 676318],
  ["test_trancheTooBig", "more than one tranche at once is refused", 73270],
  ["test_transferToAnyoneElseRefused", "a transfer to any address but the plan is refused", 73244],
  ["test_belowLimitPriceRefused", "a swap paying below the limit price is refused", 3092106],
  ["test_onlyAgentMayRelayAndSign", "the founder can neither relay nor sign a tranche", 122144],
  ["test_insiderCannotSkipThePlan", "the founder and the agent cannot move tokens out directly", 130067],
  ["test_planChangeWaitsForCoolingOff", "a new plan waits out the cooling-off, and only then takes over", 2602341],
];
const SPONSORS = [
  ["Uniswap", "Every tranche is sold on Uniswap: SwapRouter02 for one swap, or a Continuous Clearing Auction from the CCA factory with a floor the agent sets from the public book, never below the plan's limit price. The agent also asks the Uniswap Trading API for price impact."],
  ["Bloxchain", "The tokens sit in a Bloxchain BasicAccount. Role-based access gives the agent one permission, the plan contract is the only broadcaster, and the account's timelock is the public cooling-off for any change."],
];

export default function Proof() {
  const d = usePlan();
  useEffect(() => {
    const ctx = gsap.context(() => {
      gsap.utils.toArray<HTMLElement>(".test").forEach((row) =>
        gsap.fromTo(row, { "--fill": 0 }, { "--fill": 1, ease: "none", scrollTrigger: { trigger: row, start: "top 88%", end: "top 62%", scrub: true } }));
    });
    return () => ctx.revert();
  }, []);
  return (
    <section className="page proof">
      <div className="wrap">
        <span className="label">proof</span>
        <Unlock text="Tested against Base itself" />
        <p className="lede muted">
          The contracts are tested on a fork of Base mainnet: the real Bloxchain account factory, the real Uniswap routers and CCA
          factory, and a real token (DEGEN). Every refusal on the How it works page is one of these tests.
        </p>

        <div className="tests panel">
          <div className="passed"><b>{TESTS.length}</b><span className="label">of {TESTS.length} tests pass · forge, Base fork</span></div>
          {TESTS.map(([name, what, gas]) => (
            <div className="test" key={name}>
              <span className="mark" aria-label="passed" />
              <div><code>{name}</code><p className="muted">{what}</p></div>
              <span className="gas label">{gas.toLocaleString("en-US")} gas</span>
            </div>
          ))}
        </div>

        <h2 className="sub reveal">Run it yourself</h2>
        <pre className="cmd panel reveal">{`git clone ${REPO}
cd public-plan/contracts && forge install
BASE_RPC=https://base-rpc.publicnode.com forge test

cd ../agent && npm install && npm test   # 5 tests for the agent's choices`}</pre>

        <h2 className="sub reveal">Where each sponsor's tech does the work</h2>
        <div className="sponsors">
          {SPONSORS.map(([n, b]) => (
            <div key={n} className="panel reveal"><h3>{n}</h3><p className="muted">{b}</p></div>
          ))}
        </div>

        {d && (
          <>
            <h2 className="sub reveal">The run on the Plan page</h2>
            <div className="panel reveal addrs">
              <p className="muted">{d.label}. {onBase(d) ? "Every address links to Basescan." : "These addresses exist on the fork, not on Base itself; the mainnet deployment replaces this run."}</p>
              <dl>
                <div><dt className="label">Bloxchain account</dt><dd className="addr">{d.account}</dd></div>
                <div><dt className="label">Plan contract</dt><dd className="addr">{d.plan}</dd></div>
                <div><dt className="label">Agent key</dt><dd className="addr">{d.agent}</dd></div>
                <div><dt className="label">Token</dt><dd className="addr">{d.symbol} {short(d.token)}</dd></div>
              </dl>
              {!d.fork && <a className="btn ghost" href={`/data/${onBase(d) ? "base" : "fork"}.json`} target="_blank" rel="noreferrer">The raw data, as JSON</a>}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
