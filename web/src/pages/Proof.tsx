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
  ["test_agentSellsTrancheBySwap", "the agent sells a due tranche with one Uniswap swap", 668945],
  ["test_agentSellsTrancheByAuction", "a tranche goes to a Uniswap CCA auction; bids clear; settle returns ETH and unsold tokens", 5011651],
  ["test_agentRaisedFloorRejectsLowBid", "the agent's raised floor shuts out a low bid; higher bids clear at that floor and unsold tokens return", 5385557],
  ["test_floorBelowLimitRefused", "an auction floor below the limit price is refused, however it was argued for", 70268],
  ["test_hugeFloorRefused", "a floor too large for the auction's price format is refused", 70212],
  ["test_floorRoundsUp", "the floor is converted to the auction's units rounding up, so the auction's floor is never under the limit", 6855220],
  ["test_bidAtExactFloor", "a CCA bid exactly at the floor is refused, so the agent keeps the floor a tick under its best buyer", 4969499],
  ["test_anyoneCanPost", "any address can post to a tranche's public book", 22119],
  ["test_secondTrancheTooEarly", "a second tranche before its time is refused", 704571],
  ["test_trancheTooBig", "more than one tranche at once is refused", 70874],
  ["test_transferToAnyoneElseRefused", "a transfer to any address but the plan is refused", 70896],
  ["test_belowLimitPriceRefused", "a swap paying below the limit price is refused", 3028208],
  ["test_onlyAgentMayRelayAndSign", "the founder can neither relay nor sign a tranche", 118670],
  ["test_insiderCannotSkipThePlan", "the founder and the agent cannot move tokens out directly", 130530],
  ["test_planChangeWaitsForCoolingOff", "a new plan waits out the cooling-off, and only then takes over", 2472777],
  ["test_ownerCannotShortenTimelockOrGrantRoles", "the owner cannot shorten the cooling-off or grant itself the agent role", 151514],
  ["test_oldSwapSkimAttackReverts", "a router multicall that sells part of the tranche and sweeps the rest to the agent is refused: the agent passes no calldata", 85273],
  ["test_oldSwapSweepAttackReverts", "a router multicall that sweeps the whole tranche to an insider is refused, and the insider gets nothing", 87231],
  ["test_feeTierAllowlist", "the agent can pick only a real Uniswap fee tier", 155686],
  ["test_ethInThePlanIsNotProceeds", "ETH sitting in the plan never counts as sale proceeds; only the WETH the swap paid the account does", 5857715],
  ["test_agentMinOutIsHonoured", "the agent's own minimum output is enforced by the router", 691886],
  ["test_auctionTooShort", "an auction shorter than 5000 blocks (about 17 minutes), or one whose length does not divide the release schedule, is refused", 158561],
  ["test_auctionTooLong", "an auction longer than 50,000 blocks (about 2.8 hours) is refused, so the agent cannot lock a tranche away", 4574964],
  ["test_planFinished", "once the plan's whole total has sold, another sale is refused as \"plan finished\", by swap and by auction", 2018505],
  ["test_overThePlanTotalRefused", "selling more than the plan has left is refused, even under the tranche size", 7936128],
  ["test_partSoldAuctionFreesItsTokens", "an auction that sells part of its tranche gives the rest back to the plan's total, to sell later", 22666208],
  ["test_oversubscribedAuctionSellsOut", "bids worth 3x the tranche at the floor: the auction sells out (to the CCA's rounding dust, which settle credits back), the account gets at least tranche x floor, and the plan keeps no tokens or ETH", 5433390],
  ["test_noBidAuctionSettles", "an auction nobody bids on still settles: every token goes back to the account and the plan's total", 4591269],
  ["test_strangerCannotPreSweep", "a stranger cannot sweep the plan's auction first; the plan's settle still works", 4972949],
  ["test_attachedPaymentsRefused", "a tranche transfer with a payee, ETH or WETH attached is refused, by swap and by auction", 185722],
  ["test_partialFillReturnsTheRest", "a thin pool fills part of a swap; the rest goes back to the account and only what sold counts", 28116588],
  ["test_settleTwiceRefused", "an auction settles once; settling early waits for the auction, settling again is refused", 4941008],
  ["test_recoveryKeyCannotTransfer", "the recovery key cannot move tokens, even after it takes ownership through the timelock", 687851],
  ["test_dustTranche", "an empty tranche is refused; the smallest sellable tranche still meets the limit but uses up a whole slot", 1260310],
  ["test_ccaRoundingAtTheLimit", "replays the first plan's Base Sepolia tranche 2: the CCA sweeps one wei under the bid, and this plan's floor margin still covers the tokens sold at the limit", 7349472],
  ["test_smallBidsStillMeetTheLimit", "two tiny bids (2e6 wei each) at a floor on the limit: proceeds still cover the tokens sold at the limit, to the wei", 5212388],
  ["testFuzz_sequenceKeepsTheBooks", "random runs of swaps, auctions (some over-subscribed and sold out) and refused moves: every token is accounted for and proceeds never fall below the limit, to the wei", null],
  ["test_ownerWithdrawsProceedsAfterTheTimelock", "the owner withdraws sale proceeds only after the public timelock", 761488],
  ["test_withdrawRightsDoNotReachThePlanToken", "the owner's withdraw rights cannot move the plan token, and the agent has none", 151081],
  ["test_withdrawReachesWethOnly", "the withdraw call reaches WETH only, and only the owner may ask for it", 96472],
];
const SPONSORS = (d: PlanData | null) => [
  ["Uniswap", `Every tranche is sold on Uniswap: SwapRouter02 for one swap, or a Continuous Clearing Auction from the CCA factory with a floor the agent sets from the public book. ${roundingDetail(d)} The contract builds the swap itself, paid straight to the account. The agent also shows the model the Uniswap Trading API's price impact; the checks in code use on-chain quotes. Separately, a Uniswap v4 hook (PlanGuardHook) makes a v4 pool itself refuse the plan side's off-plan sells, run by the operator on Base Sepolia.`],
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
          : "each agent run and governance step"} added after it. The demo buyer personas and the recovery key are the founder's own wallets, funded by the founder. The tranche 4 test bidder 0x3360…DCc9 is also the founder's: it got a public-faucet drip relayed through the team account 0x3AaA… (tx 0xd8f6453c…), not founder money. None of these are independent buyers.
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

const SIDE_X = "https://sepolia.basescan.org";
/** The side demo (deployments/base-sepolia-side.*): its own Bloxchain account, fresh keys, operator-run, not model decisions. */
const SIDE: [kind: "held" | "refused" | "allowed" | "step", label: string, hash: string][] = [
  ["held", "The side agent key files a 1,000-token transfer with executeWithTimeLock; Bloxchain holds it as txId 5 until a release 1 day later", "0x4f973d9f46f52b2b837138861ac23aedfbfadb4b12b37c187f9fff4490744da4"],
  ["refused", "The reviewer key approves txId 5 directly before its release: BeforeReleaseTime", "0xb40cbd7e2157e7be430b1dd41d3a9e71052284fd88678eaa89971ba62fe90145"],
  ["allowed", "Held, then approved by the reviewer's signed meta-approval (Bloxchain's documented delegated approval path; the direct early approval is refused): the setup broadcaster relays it and txId 5 settles about a day before the release, not after a completed 1-day wait; a token transfer only, so the 1,000 tokens left with no payment", "0xd1e71e6447849610d4df3b9abd55f19ba9eb892dc84eb5ab695e2056ac023282"],
  ["step", "A plan from the current PublicPlan.sol is deployed: 6 tranches of 10,000 tokens, limit 85% of spot", "0x0fc33890a525c36ab241ef81377fd0f816196086e6c252ef0c0bdd39f2bba124"],
  ["step", "The plan is adopted as the side account's only broadcaster", "0x5a84e39fe4b268008417cf11b46444cc94ee82b2a6ef78e77b87e40c32467243"],
  ["allowed", "Tranche 1 goes to a 5,000-block Uniswap CCA auction through the plan, floor 6% above the limit (operator-run)", "0xdd3452f909bd1fa4416af7da57c1105b87bf7b1862a26f6034217245382f4119"],
  ["step", "The founder's own test bidder wallet bids 0.0006 ETH (one of the founder's test wallets, not an independent buyer)", "0xbced6847a939fe7183d66544554b5f1d7d6db661275f60f75078f3176372ab5c"],
  ["allowed", "Anyone settles the auction through the plan (here the founder wallet): 0.0006 ETH to the account, 6,686 tokens sold, 3,314 unsold returned, proceeds above tokens sold x limit", "0x735e0de5e7fc95fee1494653ded321875796472e9b6daf54c16ef3b027151fd7"],
  ["step", "The bidder exits its bid and claims its tokens", "0xe73fac7a217edbedb6d7aa78ce3907c35226c32d7b79a1a25bafc67ef60a7569"],
];

function SideDemo() {
  return (
    <div className="panel reveal deploy-txs side-demo" id="side-demo">
      <h3>Side demo: a held transfer, a reviewer's meta-approval, and a CCA auction on the current contract</h3>
      <p className="muted small">
        A separate Bloxchain account on Base Sepolia with fresh keys (a side agent key, a reviewer key, a setup broadcaster), run by
        the operator: these are not model decisions and not the live plan's account. Read with care: the settle came about a day
        before the release time. The transfer was held, then approved by the reviewer's signed meta-approval (Bloxchain's
        documented delegated approval path: EngineBlox 2.0.0 states the meta-approval path does not enforce the release time);
        the direct early approval is refused. So it is a signed early approval, not a completed 1-day wait. Every transaction is in deployments/base-sepolia-side.links.md.
      </p>
      <ol>
        {SIDE.map(([kind, label, hash]) => (
          <li key={hash} className={kind}>
            <span className="tag label">{kind === "step" ? "setup" : kind}</span>
            <span>{label}</span>
            <a className="addr" href={`${SIDE_X}/tx/${hash}`} target="_blank" rel="noreferrer">{short(hash)}</a>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** The Uniswap v4 hook demo (deployments/base-sepolia-v4.*): PlanGuardHook on Uniswap's Base Sepolia PoolManager, reading a
 * side PublicPlan that is not adopted. Operator-run except one model-sized sale; the plan side is the founder key acting as the plan's agent. */
const V4: [kind: "refused" | "allowed" | "step", label: string, hash: string][] = [
  ["step", "PlanGuardHook is deployed through the CREATE2 deployer at a mined salt, so its address grants beforeSwap and afterSwap only (Sourcify exact match)", "0xd84aa7f1c4744a92e9be784190166a270cfef785d6ca90395be8f45f08fe5ad2"],
  ["step", "A v4 pool, native ETH / a fresh test token, is initialized with the hook at 1,000,000 tokens per ETH", "0x2f4331d436bddbc6e33735f2d7780d98a6aba1d178d88dd405056432538b0479"],
  ["step", "Liquidity is added: about 0.0098 ETH and 9,900 tokens", "0x030f4c6d88db9be14a1b71c2c428e920a1bb407ca1e2cdf6a6814e337a0204fe"],
  ["allowed", "An ordinary trader (a founder's key) buys tokens for 0.0005 ETH: the hook does not restrict other traders", "0x90aca085995f698057b829786b7506324876df11cf067e4bc60cfcbdd1793f2e"],
  ["refused", "The plan side sells 7,000 tokens, over the 6,000 tranche: OffPlan(\"tranche too big\")", "0x4a475a487eb179bc8b6903c69901a8e3a5e1b487001e11513c7235b2bcfb60cb"],
  ["refused", "The plan side sells 5,000 tokens, which would push the pool under the plan's limit: OffPlan(\"below limit price\"), refused after the swap", "0xc5b929a2610b3508181dcf2d2905ec57673ca5d1535b0d8fa3026d89fcc49b2b"],
  ["allowed", "The plan side sells 500 tokens inside the plan: PlanSale, about 1.01e-6 ETH per token, above the 0.8e-6 limit", "0x24e0d54563fb3b36ceedb16877853acffee8839f53ee838ea6282db023e93ae9"],
  ["refused", "The plan side sells 500 tokens again right after, sooner than the plan's 600 s interval: OffPlan(\"too early: interval\")", "0x121ad9469173a99d550bbb079c97eea40ecbb6d944a2e22f0e7ef307672da408"],
  ["allowed", "The model (gpt-5.4-mini) sizes a sale from eth_call quotes: 4,000 tokens, the largest quote the hook accepts; PlanSale, about 0.9e-6 ETH per token", "0xdbfe91c66808ac8b11e4ab6f129e25d7f2e7916b120d4856611571d61af862b2"],
  ["refused", "Operator probe: the model's 4,000-token sale sent again at once: OffPlan(\"too early: interval\")", "0x3b6579af95586db2a6598dfcef976687e06eac2839ce3c4cc14d211e85b788d3"],
];

function V4Hook() {
  return (
    <div className="panel reveal deploy-txs side-demo" id="v4-hook">
      <h3>Uniswap v4: a hook that holds the insider to the plan</h3>
      <p className="muted small">
        PlanGuardHook reads a PublicPlan and makes the v4 pool refuse the plan side's off-plan sells: more than one tranche,
        before the plan's time or interval, or below its limit price. Everyone else trades normally. The plan side is a sell
        whose PoolManager caller is the plan or its account, or whose transaction comes from the plan's agent key (tx.origin). It is a
        standalone demo, not on the plan's sale path and not one of the plan's guarantees. Run by the
        operator on Uniswap's Base Sepolia PoolManager, except one sale whose size the model chose; the plan side is the founder key acting
        as this plan's agent, and the trader is a team key. The hook cannot see who pays a router's swap, so tokens moved to
        another wallet trade freely, and sales in other venues never reach it; it does not update the plan's own state. This
        plan is not adopted by its account and is not the live plan, which sells through the v3 swap and the CCA. Every
        transaction is in deployments/base-sepolia-v4.links.md.
      </p>
      <ol>
        {V4.map(([kind, label, hash]) => (
          <li key={hash} className={kind}>
            <span className="tag label">{kind === "step" ? "setup" : kind}</span>
            <span>{label}</span>
            <a className="addr" href={`${SIDE_X}/tx/${hash}`} target="_blank" rel="noreferrer">{short(hash)}</a>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Side demo 2 (deployments/base-sepolia-side2.*): the model decides a sale, a fixed rule in agent/src/held.ts holds it,
 * the reviewer key approves one and cancels the other. Operator-chosen: buyer (one of the founder's test wallets), sizes, prices, thresholds,
 * and which one is approved or cancelled. */
const HELD: [kind: "held" | "reason" | "refused" | "allowed" | "cancelled" | "step", label: string, hash: string][] = [
  ["step", "A second side account is minted by the official BasicFactory; its broadcaster stays the side setup key", "0x5946027ba3bd98f1b2032363bca2ab930e7fbb73105ab540c390ed6ef990c4d2"],
  ["step", "The founder signs one role batch: the reviewer key may also cancel a held transfer (SIDE_REVIEW_CANCEL)", "0x3e4c8caad8357888a5f667a147cf5bf8377a3f8a85e4ee6eae8724f1d8874ba5"],
  ["held", "Model-decided sale, held: gpt-5.4-mini decides to sell 15,000 tokens at 0.1 ETH per 1M; the rule trips (1.5% of pool depth), so the side agent key files it with executeWithTimeLock as txId 6", "0xb5ffb779be9777e28ad1e7a13b08754daee7eea477645fbe05cb803f2d555460"],
  ["reason", "The model's reason for txId 6, on chain as the calldata of a memo from the side agent key", "0x4a628b59ce452aeb55c891ad14625f81023288269aeab0005c301fc8f350e7ef"],
  ["refused", "The reviewer key approves txId 6 directly before its release: BeforeReleaseTime", "0xdfe3e4574fb448c8d0842f2a98c48e4c66f27793bfac118ffa1bcfea36d9caef"],
  ["allowed", "Not a review approval: the reviewer's signed meta-approval (Bloxchain's documented delegated approval path; the direct early approval is refused) settles txId 6 about a day before the release; it is a token transfer only, so 15,000 tokens went to the founder's bidder wallet and nothing was paid for them", "0xa443e277e2764aebdc16469d5d74c3fca7952f4f4f6cfa3cbd3742ab5c59baab"],
  ["held", "Model-decided sale, held: gpt-5.4-mini decides to sell 12,000 tokens at 0.099 ETH per 1M; the rule trips (1.2% of pool depth, 4.63% above the limit), filed as txId 7", "0x9680e2535cf6a14e84b25e5db86690ac948df2fa56618f3cdaaccfe0b9d63ca1"],
  ["reason", "The model's reason for txId 7, on chain as the calldata of a memo from the side agent key", "0x026f99bddff2ad6eb50e0535e5ff5f86d380c93836650e68556001c5fae793b1"],
  ["cancelled", "Reviewer cancelled: the reviewer key cancels txId 7 during its hold; CANCELLED, the buyer gets nothing, the tokens stay in the account", "0x74384e2ac2a5631a58867188ba489d27e17a4fc3df52726839895025f939e285"],
];
const HELD_TAG = { held: "held", reason: "reason", refused: "refused", allowed: "settled early", cancelled: "cancelled", step: "setup" } as const;

function HeldSale() {
  return (
    <div className="panel reveal deploy-txs side-demo" id="held-sale">
      <h3>A model-decided sale held, then cancelled by the reviewer during the hold</h3>
      <p className="muted small">
        A second side account, not the live plan's. The model (OpenAI gpt-5.4-mini) decides whether to sell a tranche to a named
        buyer. A fixed rule in code (more than 1% of the pool's depth, or a price within 5% of the limit) holds the sale: the side
        agent key files it through Bloxchain's executeWithTimeLock, and the model's reason goes on chain. The operator chose the
        buyer (the founder's own bidder wallet), the sizes, the prices, the thresholds, and which sale the reviewer (a founder's key)
        approves or cancels. The buyer's offer is an operator input written into the prompt: that wallet posted no offer on
        chain and paid nothing. Only the token leg runs. The review evidence is the cancel (txId 7, and a second cancel, case C,
        in deployments/base-sepolia-side2.links.md) and the refused direct early approval (BeforeReleaseTime). Case A is not a
        review approval: the reviewer's signed meta-approval (Bloxchain's documented delegated approval path, which does not
        enforce the release time) settled it about a day early, and with no payment leg its 15,000 tokens left for nothing. The live plan's sales still go
        straight through its plan. Every transaction is in deployments/base-sepolia-side2.links.md.
      </p>
      <ol>
        {HELD.map(([kind, label, hash]) => (
          <li key={hash} className={kind}>
            <span className="tag label">{HELD_TAG[kind]}</span>
            <span>{label}</span>
            <a className="addr" href={`${SIDE_X}/tx/${hash}`} target="_blank" rel="noreferrer">{short(hash)}</a>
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

        <h2 className="sub reveal">Review before settle, and the current contract's auction</h2>
        <SideDemo />
        <HeldSale />

        <h2 className="sub reveal">Uniswap v4: the pool refuses an off-plan sell</h2>
        <V4Hook />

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
