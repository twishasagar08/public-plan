import { useEffect, useState } from "react";
import gsap from "gsap";
import { Unlock } from "../components/motion";
import { short } from "../lib/format";
import RunSwitch from "../components/RunSwitch";
import { explorer, type PlanData } from "../lib/planData";
import { getTestnet, usePlan, type Testnet } from "../lib/usePlan";
import "./proof.css";

const REPO = "https://github.com/twishasagar08/public-plan";
// from `forge test` against a fork of Base mainnet (block 66,517,000), 6 Dec 2026 IST; gas is the figure forge prints for
// each test (the fuzz test prints a mean per run, so none is shown). The last two are for the next deployment only.
const TESTS: [string, string, number | null][] = [
  ["test_agentSellsTrancheBySwap", "the agent sells a due tranche with one Uniswap swap", 663294],
  ["test_agentSellsTrancheByAuction", "a tranche goes to a Uniswap CCA auction; bids clear; settle returns ETH and unsold tokens", 5003073],
  ["test_agentRaisedFloorRejectsLowBid", "the agent's raised floor shuts out a low bid; higher bids clear at that floor and unsold tokens return", 5377243],
  ["test_floorBelowLimitRefused", "an auction floor below the limit price is refused, however it was argued for", 69970],
  ["test_hugeFloorRefused", "a floor too large for the auction's price format is refused", 69930],
  ["test_bidAtExactFloor", "a CCA bid exactly at the floor is refused, so the agent keeps the floor a tick under its best buyer", 4941795],
  ["test_anyoneCanPost", "any address can post to a tranche's public book", 21602],
  ["test_secondTrancheTooEarly", "a second tranche before its hour is refused", 698709],
  ["test_trancheTooBig", "more than one tranche at once is refused", 70744],
  ["test_transferToAnyoneElseRefused", "a transfer to any address but the plan is refused", 70706],
  ["test_belowLimitPriceRefused", "a swap paying below the limit price is refused", 2909431],
  ["test_onlyAgentMayRelayAndSign", "the founder can neither relay nor sign a tranche", 118405],
  ["test_insiderCannotSkipThePlan", "the founder and the agent cannot move tokens out directly", 130401],
  ["test_planChangeWaitsForCoolingOff", "a new plan waits out the cooling-off, and only then takes over", 2354253],
  ["test_oldSwapSkimAttackReverts", "a router multicall that sells part of the tranche and sweeps the rest to the agent is refused: the agent passes no calldata", 85168],
  ["test_oldSwapSweepAttackReverts", "a router multicall that sweeps the whole tranche to an insider is refused, and the insider gets nothing", 87080],
  ["test_feeTierAllowlist", "the agent can pick only a real Uniswap fee tier", 155051],
  ["test_ethInThePlanIsNotProceeds", "ETH sitting in the plan never counts as sale proceeds; only the WETH the swap paid the account does", 5620051],
  ["test_agentMinOutIsHonoured", "the agent's own minimum output is enforced by the router", 686529],
  ["test_auctionTooShort", "an auction shorter than 500 blocks, or one whose length does not divide the release schedule, is refused", 155012],
  ["test_planFinished", "after the last tranche, a fifth sale is refused as \"plan finished\", by swap and by auction", 2014626],
  ["test_attachedPaymentsRefused", "a tranche transfer with a payee, ETH or WETH attached is refused, by swap and by auction", 185160],
  ["test_partialFillReturnsTheRest", "a thin pool fills part of a swap; the rest goes back to the account and only what sold counts", 27996643],
  ["test_settleTwiceRefused", "an auction settles once; settling early waits for the auction, settling again is refused", 4951809],
  ["test_recoveryKeyCannotTransfer", "the recovery key cannot move tokens, even after it takes ownership through the timelock", 687747],
  ["test_dustTranche", "an empty or one-unit tranche is refused; a dust tranche sells but uses up a whole slot (fixed next deployment)", 1248444],
  ["test_ccaRoundingAtTheLimit", "replays Base Sepolia tranche 2: the floor sits above the limit and the sweep is one wei short, from the auction's own rounding", 7227255],
  ["testFuzz_sequenceKeepsTheBooks", "32 random four-tranche runs of swaps, auctions and refused moves: every token is accounted for and proceeds never fall below the limit (less 1 wei of CCA rounding per bid)", null],
  ["test_ownerWithdrawsProceedsAfterTheTimelock", "next deployment: the owner withdraws sale proceeds only after the public timelock", 761488],
  ["test_withdrawRightsDoNotReachThePlanToken", "next deployment: the owner's withdraw rights cannot move the plan token, and the agent has none", 151015],
];
const SPONSORS = [
  ["Uniswap", "Every tranche is sold on Uniswap: SwapRouter02 for one swap, or a Continuous Clearing Auction from the CCA factory with a floor the agent sets from the public book, never below the plan's limit, to the wei, after CCA rounding. The contract builds the swap itself, paid straight to the account. The agent also shows the model the Uniswap Trading API's price impact; the checks in code use on-chain quotes."],
  ["Bloxchain", "The tokens sit in a Bloxchain BasicAccount. Role-based access gives the agent one permission, the plan contract is the only broadcaster, and the account's timelock is the public cooling-off for any change."],
];

function Addr({ d, id, children }: { d: PlanData; id: string; children?: React.ReactNode }) {
  const x = explorer(d);
  return x ? <a className="addr" href={`${x}/address/${id}`} target="_blank" rel="noreferrer">{children ?? id}</a> : <span className="addr">{children ?? id}</span>;
}

/** Every transaction the testnet deployment sent, from deployments/base-sepolia.links.md (copied at build time). */
function DeployTxs({ x }: { x: string }) {
  const [net, setNet] = useState<Testnet | null>(null);
  useEffect(() => { getTestnet().then(setNet).catch(() => undefined); }, []);
  if (!net) return null;
  return (
    <div className="panel reveal deploy-txs">
      <h3>Every transaction the deployment and the agent run sent</h3>
      <p className="muted small">From deployments/base-sepolia.links.md: written by scripts/testnet/deploy.sh, then the AI agent's runs for tranches 2 to 4 and the governance hold-then-cancel (5 Dec 2026 UTC) added after it. Demo buyers, the test bidder and the recovery key are the team's own wallets.</p>
      <ol>
        {net.txs.map((t) => (
          <li key={t.hash} className={t.kind}>
            <span className="tag label">{t.kind === "step" ? "setup" : t.kind}</span>
            <span>{t.label}</span>
            <a className="addr" href={`${x}/tx/${t.hash}`} target="_blank" rel="noreferrer">{short(t.hash)}</a>
          </li>
        ))}
      </ol>
    </div>
  );
}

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
        <Unlock text="Tested on a fork of Base" />
        <p className="lede muted">
          The contracts are tested on a fork of Base mainnet: the real Bloxchain account factory, the real Uniswap SwapRouter02 and CCA
          factory, and a real token (DEGEN). Every refusal on the How it works page is one of these tests.
        </p>

        <div className="tests panel">
          <div className="passed"><b>{TESTS.length}</b><span className="label">of {TESTS.length} tests pass · forge, Base fork</span></div>
          {TESTS.map(([name, what, gas]) => (
            <div className="test" key={name}>
              <span className="mark" aria-label="passed" />
              <div><code>{name}</code><p className="muted">{what}</p></div>
              {gas !== null && <span className="gas label">{gas.toLocaleString("en-US")} gas</span>}
            </div>
          ))}
        </div>

        <h2 className="sub reveal">Run it yourself</h2>
        <pre className="cmd panel reveal">{`git clone --recurse-submodules ${REPO}
cd public-plan/contracts
npm install    # @bloxchain/contracts, resolved from node_modules
BASE_RPC=https://base-rpc.publicnode.com forge test

cd ../agent && npm install && npm test   # the agent's checks and the buyer briefs`}</pre>

        <h2 className="sub reveal">Where each sponsor's tech does the work</h2>
        <div className="sponsors">
          {SPONSORS.map(([n, b]) => (
            <div key={n} className="panel reveal"><h3>{n}</h3><p className="muted">{b}</p></div>
          ))}
        </div>

        <h2 className="sub reveal">The run on the Plan page</h2>
        <div className="proof-run"><RunSwitch d={d} /></div>
        {d && (
          <>
            <div className="panel reveal addrs">
              <p className="muted">
                {d.testnet
                  ? "The Plan page shows the plan deployed on Base Sepolia, a public testnet (chain 84532), selling PPTEST, a test token. Your browser reads it: the plan's state, balances and the account's roles from sepolia.base.org, and the plan's events (each sale with the agent's reason, auctions, bids, plan changes) from a public Base Sepolia endpoint that allows wide eth_getLogs ranges (sepolia.base.org allows 200 blocks). New tranches show up as their events land. If the chain cannot be read, the page shows the last read saved when the site was built, with its time. Every address and transaction links to sepolia.basescan.org."
                  : `${d.label}. These addresses exist on the fork, not on a public chain, so they have no explorer pages. The live testnet deployment is under "Live · Base Sepolia".`}
              </p>
              <dl>
                <div><dt className="label">Bloxchain account</dt><dd><Addr d={d} id={d.account} /></dd></div>
                <div><dt className="label">Plan contract</dt><dd><Addr d={d} id={d.plan} /></dd></div>
                <div><dt className="label">Agent key</dt><dd><Addr d={d} id={d.agent} /></dd></div>
                <div><dt className="label">Token</dt><dd><Addr d={d} id={d.token}>{d.symbol} {short(d.token)}</Addr></dd></div>
              </dl>
              <div className="raw">
                {d.testnet && <a className="btn ghost" href="/data/base-sepolia.json" target="_blank" rel="noreferrer">The deployment record, as JSON</a>}
                {d.testnet && <a className="btn ghost" href="/data/base-sepolia-snapshot.json" target="_blank" rel="noreferrer">The last saved read, as JSON</a>}
                {d.snapshot && !d.testnet && <a className="btn ghost" href={d.snapshot} target="_blank" rel="noreferrer">The raw data, as JSON</a>}
              </div>
            </div>
            {d.testnet && explorer(d) && <DeployTxs x={explorer(d)!} />}
          </>
        )}
      </div>
    </section>
  );
}
