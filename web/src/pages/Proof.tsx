import { useEffect, useState } from "react";
import gsap from "gsap";
import { Unlock } from "../components/motion";
import { short, when } from "../lib/format";
import RunSwitch from "../components/RunSwitch";
import { explorer, roundingDetail, type PlanData } from "../lib/planData";
import { getTestnet, usePlan, type Testnet } from "../lib/usePlan";
import "./proof.css";

const REPO = "https://github.com/twishasagar08/public-plan";
// from `forge test` against a fork of Base mainnet (block 66,517,000), 6 Dec 2026 UTC: 39 tests, all passing. Gas is the
// figure forge prints for each test (the fuzz test prints a mean per run, so none is shown). They test the current
// contracts/src, the second Base Sepolia plan's source; the first plan's source and tests are at git tag v1-base-sepolia.
const TESTS: [string, string, number | null][] = [
  ["test_agentSellsTrancheBySwap", "the agent sells a due tranche with one Uniswap swap", 668867],
  ["test_agentSellsTrancheByAuction", "a tranche goes to a Uniswap CCA auction; bids clear; settle returns ETH and unsold tokens", 5011527],
  ["test_agentRaisedFloorRejectsLowBid", "the agent's raised floor shuts out a low bid; higher bids clear at that floor and unsold tokens return", 5385504],
  ["test_floorBelowLimitRefused", "an auction floor below the limit price is refused, however it was argued for", 70190],
  ["test_hugeFloorRefused", "a floor too large for the auction's price format is refused", 70128],
  ["test_floorRoundsUp", "the floor is converted to the auction's units rounding up, so the auction's floor is never under the limit", 6854827],
  ["test_bidAtExactFloor", "a CCA bid exactly at the floor is refused, so the agent keeps the floor a tick under its best buyer", 4969450],
  ["test_anyoneCanPost", "any address can post to a tranche's public book", 21965],
  ["test_secondTrancheTooEarly", "a second tranche before its time is refused", 704520],
  ["test_trancheTooBig", "more than one tranche at once is refused", 70841],
  ["test_transferToAnyoneElseRefused", "a transfer to any address but the plan is refused", 70838],
  ["test_belowLimitPriceRefused", "a swap paying below the limit price is refused", 3028138],
  ["test_onlyAgentMayRelayAndSign", "the founder can neither relay nor sign a tranche", 118625],
  ["test_insiderCannotSkipThePlan", "the founder and the agent cannot move tokens out directly", 130480],
  ["test_planChangeWaitsForCoolingOff", "a new plan waits out the cooling-off, and only then takes over", 2472704],
  ["test_ownerCannotShortenTimelockOrGrantRoles", "the owner cannot shorten the cooling-off or grant itself the agent role", 151552],
  ["test_oldSwapSkimAttackReverts", "a router multicall that sells part of the tranche and sweeps the rest to the agent is refused: the agent passes no calldata", 85263],
  ["test_oldSwapSweepAttackReverts", "a router multicall that sweeps the whole tranche to an insider is refused, and the insider gets nothing", 87197],
  ["test_feeTierAllowlist", "the agent can pick only a real Uniswap fee tier", 155532],
  ["test_ethInThePlanIsNotProceeds", "ETH sitting in the plan never counts as sale proceeds; only the WETH the swap paid the account does", 5857696],
  ["test_agentMinOutIsHonoured", "the agent's own minimum output is enforced by the router", 691790],
  ["test_auctionTooShort", "an auction shorter than 5000 blocks (about 17 minutes), or one whose length does not divide the release schedule, is refused", 158423],
  ["test_auctionTooLong", "an auction longer than 50,000 blocks (about 2.8 hours) is refused, so the agent cannot lock a tranche away", 4574822],
  ["test_planFinished", "once the plan's whole total has sold, another sale is refused as \"plan finished\", by swap and by auction", 2018414],
  ["test_overThePlanTotalRefused", "selling more than the plan has left is refused, even under the tranche size", 7935992],
  ["test_partSoldAuctionFreesItsTokens", "an auction that sells part of its tranche gives the rest back to the plan's total, to sell later", 22665915],
  ["test_noBidAuctionSettles", "an auction nobody bids on still settles: every token goes back to the account and the plan's total", 4591202],
  ["test_strangerCannotPreSweep", "a stranger cannot sweep the plan's auction first; the plan's settle still works", 4972885],
  ["test_attachedPaymentsRefused", "a tranche transfer with a payee, ETH or WETH attached is refused, by swap and by auction", 185679],
  ["test_partialFillReturnsTheRest", "a thin pool fills part of a swap; the rest goes back to the account and only what sold counts", 28116434],
  ["test_settleTwiceRefused", "an auction settles once; settling early waits for the auction, settling again is refused", 4940966],
  ["test_recoveryKeyCannotTransfer", "the recovery key cannot move tokens, even after it takes ownership through the timelock", 687813],
  ["test_dustTranche", "an empty tranche is refused; the smallest sellable tranche still meets the limit but uses up a whole slot", 1260231],
  ["test_ccaRoundingAtTheLimit", "replays the first plan's Base Sepolia tranche 2: the CCA sweeps one wei under the bid, and this plan's floor margin still covers the tokens sold at the limit", 7349361],
  ["test_smallBidsStillMeetTheLimit", "two tiny bids (2e6 wei each) at a floor on the limit: proceeds still cover the tokens sold at the limit, to the wei", 5212176],
  ["testFuzz_sequenceKeepsTheBooks", "random runs of swaps, auctions and refused moves: every token is accounted for and proceeds never fall below the limit, to the wei", null],
  ["test_ownerWithdrawsProceedsAfterTheTimelock", "the owner withdraws sale proceeds only after the public timelock", 761488],
  ["test_withdrawRightsDoNotReachThePlanToken", "the owner's withdraw rights cannot move the plan token, and the agent has none", 151081],
  ["test_withdrawReachesWethOnly", "the withdraw call reaches WETH only, and only the owner may ask for it", 96472],
];
const SPONSORS = (d: PlanData | null) => [
  ["Uniswap", `Every tranche is sold on Uniswap: SwapRouter02 for one swap, or a Continuous Clearing Auction from the CCA factory with a floor the agent sets from the public book. ${roundingDetail(d)} The contract builds the swap itself, paid straight to the account. The agent also shows the model the Uniswap Trading API's price impact; the checks in code use on-chain quotes.`],
  ["Bloxchain", "The tokens sit in a Bloxchain BasicAccount. Role-based access gives the agent one permission, the plan contract is the only broadcaster, and the account's timelock is the public cooling-off for any change."],
];

function Addr({ d, id, children }: { d: PlanData; id: string; children?: React.ReactNode }) {
  const x = explorer(d);
  return x ? <a className="addr" href={`${x}/address/${id}`} target="_blank" rel="noreferrer">{children ?? id}</a> : <span className="addr">{children ?? id}</span>;
}

/** Every transaction a testnet deployment sent, from deployments/<run>.links.md (copied at build time). */
function DeployTxs({ x, run }: { x: string; run: string }) {
  const [net, setNet] = useState<Testnet | null>(null);
  useEffect(() => { setNet(null); getTestnet(run).then(setNet).catch(() => undefined); }, [run]);
  if (!net) return null;
  return (
    <div className="panel reveal deploy-txs">
      <h3>Every transaction the deployment and the agent runs sent</h3>
      <p className="muted small">
        From deployments/{run}.links.md: written by scripts/testnet/deploy.sh, then {run === "base-sepolia"
          ? "the AI agent's runs for tranches 2 to 4 and the governance hold-then-cancel (5 Dec 2026 UTC)"
          : "each agent run and governance step"} added after it. Demo buyers, the test bidder and the recovery key are the team's own wallets, funded by the founder; they are not independent buyers.
      </p>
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
          {SPONSORS(d).map(([n, b]) => (
            <div key={n} className="panel reveal"><h3>{n}</h3><p className="muted">{b}</p></div>
          ))}
        </div>

        <h2 className="sub reveal">The run on the Plan page</h2>
        <div className="proof-run"><RunSwitch d={d} /></div>
        {d && (
          <>
            <div className="panel reveal addrs">
              <p className="muted">
                {d.testnet && d.source === "recorded"
                  ? `This is the first plan deployed on Base Sepolia (chain 84532), selling ${d.symbol}, a test token. It sold ${d.sold} of its ${d.tranches} tranches, so it is shown as last read, ${d.readAt ? when(d.readAt) : "time unknown"}; the newer plan is under "Live · Base Sepolia". Every address and transaction links to sepolia.basescan.org.`
                  : d.testnet
                  ? `The Plan page shows the plan deployed on Base Sepolia, a public testnet (chain 84532), selling ${d.symbol}, a test token. Your browser reads it: the plan's state, balances and the account's roles from sepolia.base.org, and the plan's events (each sale with the agent's reason, auctions, bids, plan changes) from a public Base Sepolia endpoint that allows wide eth_getLogs ranges (sepolia.base.org allows 200 blocks). Events up to the saved read's block come from that read, since logs never change; only newer blocks are scanned. New tranches show up as their events land. If the chain cannot be read, the page shows the last read saved when the site was built, with its time. Every address and transaction links to sepolia.basescan.org.`
                  : `${d.label}. These addresses exist on the fork, not on a public chain, so they have no explorer pages. The live testnet deployment is under "Live · Base Sepolia".`}
              </p>
              <dl>
                <div><dt className="label">Bloxchain account</dt><dd><Addr d={d} id={d.account} /></dd></div>
                <div><dt className="label">Plan contract</dt><dd><Addr d={d} id={d.plan} /></dd></div>
                <div><dt className="label">Agent key</dt><dd><Addr d={d} id={d.agent} /></dd></div>
                <div><dt className="label">Token</dt><dd><Addr d={d} id={d.token}>{d.symbol} {short(d.token)}</Addr></dd></div>
              </dl>
              <div className="raw">
                {d.testnet && d.run && <a className="btn ghost" href={`/data/${d.run}.json`} target="_blank" rel="noreferrer">The deployment record, as JSON</a>}
                {d.testnet && d.snapshot && <a className="btn ghost" href={d.snapshot} target="_blank" rel="noreferrer">The last saved read, as JSON</a>}
                {d.snapshot && !d.testnet && <a className="btn ghost" href={d.snapshot} target="_blank" rel="noreferrer">The raw data, as JSON</a>}
              </div>
            </div>
            {d.testnet && d.run && explorer(d) && <DeployTxs x={explorer(d)!} run={d.run} />}
          </>
        )}
      </div>
    </section>
  );
}
