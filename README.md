# Public Plan

**A founder's token sale on a public clock.** The founder fixes the sale plan once, the tokens sit in a Bloxchain account whose only broadcaster is that plan, and before each tranche an AI agent questions buyers in a public on-chain book, then sells on Uniswap (a swap or a CCA auction) inside limits the contracts enforce.

Built by Twisha V Sagar for ETHGlobal Agentic Markets, on Base, for the Uniswap and Bloxchain tracks. Everything below is on the **Base Sepolia testnet** (chain 84532) with a test token, PPTEST.

## Verify in 60 seconds

| What | Link |
|---|---|
| Live site (reads the live plan in the browser; Plan page: book, sales, governed account; How page: "Try to break it") | https://public-plan.vercel.app |
| The AI agent's own decision, sold by a Uniswap swap (second plan, tranche 1), with its reason in the `TrancheSwapped` event, and its public [VERDICT](https://sepolia.basescan.org/tx/0x080d4aae7644415db9692279f96230f60774db4758202b769495271e0589c00c) | [0x13d4…5dc5](https://sepolia.basescan.org/tx/0x13d400d8f19ced2ac8c5dedbe67a4feaeb500e6f9b4dcd2c4d6a430da4d95dc5) |
| The AI agent's own decision, sold by a Uniswap CCA auction (first plan, tranche 3) | [0xf869…b0](https://sepolia.basescan.org/tx/0xf869ccb98b67509719fe882f232ff986225d058e8827bcd2b9a8732a49d3c9b0) |
| Refused on chain: the founder moving the account's tokens to itself (`NoPermission`) | [0x3dc1…f7f](https://sepolia.basescan.org/tx/0x3dc1c8b85e409e3ee9c2b4a21bf1419c69ee27bdcc3c64208aff80f84838ff7f) |
| Refused on chain: the owner approving its own proceeds withdraw before the timelock (`BeforeReleaseTime`) | [0x2a38…fc7](https://sepolia.basescan.org/tx/0x2a3858ebcbb3b71f09f59a595fb20fffb332389435f8d88f3f0114bee6660fc7) |
| Verified source, Sourcify exact match (creation and runtime) | second plan [`0xE5F7…73Ca`](https://repo.sourcify.dev/84532/0xE5F73123DCeEA89280eBB4157f553c0E1C4E73Ca), its proposed replacement [`0x9D22…0f58`](https://repo.sourcify.dev/84532/0x9D22Abb928546e77043809Bf061FcB68126E0f58), test token [`0xD012…Fda3A`](https://repo.sourcify.dev/84532/0xD012ACBD225D137390e78e526dE9B580651Fda3A); first plan [`0x045C…872C`](https://repo.sourcify.dev/84532/0x045CA6c5CC4ECE682E315D11BC7A926ee509872C) and its proposed replacement [`0x5CCb…b8EC`](https://repo.sourcify.dev/84532/0x5CCbbA6b6132522549E661A467e31Aa2F23Fb8EC) (source at tag [`v1-base-sepolia`](https://github.com/twishasagar08/public-plan/tree/v1-base-sepolia)) |
| Tests | `cd contracts && BASE_RPC=https://base-rpc.publicnode.com forge test` (39 pass, on a Base mainnet fork) · `cd agent && npm test` (44 pass) ([Proof](#proof)) |
| Every transaction | [`deployments/base-sepolia-2.links.md`](deployments/base-sepolia-2.links.md) (second plan), [`deployments/base-sepolia.links.md`](deployments/base-sepolia.links.md) (first plan); long accounts in [`docs/runs.md`](docs/runs.md) |

**Read with care.** Every buyer and bidder on Base Sepolia is the team's own wallet, funded by the founder with test ETH, and labelled so on the site; no outside wallet has posted or bid yet. The pool holds only the founder's liquidity. In the second plan's tranche 1, the model proposed an auction three times; code refused each one, and its fourth answer was the swap, which the fixed rules would also have chosen ([details](docs/runs.md#tranche-1-decided-by-the-agent-sold-by-a-uniswap-swap)).

## Prize requirements and where the evidence is

### Uniswap Foundation, "Build with Uniswap"

| Requirement | Status | Evidence |
|---|---|---|
| Public repo, open-source licence | met | this repo, [MIT](LICENSE) |
| Uniswap integration in the product | met | The plan contract builds a SwapRouter02 `exactInputSingle` itself (`contracts/src/PublicPlan.sol:98-131`) and creates CCA auctions through the CCA factory (`:137-177`); the agent quotes QuoterV2 (`agent/src/market.ts:14-45`). On chain: an agent-decided swap ([tx](https://sepolia.basescan.org/tx/0x13d400d8f19ced2ac8c5dedbe67a4feaeb500e6f9b4dcd2c4d6a430da4d95dc5)), three agent-decided CCA auctions on the first plan, settled back into the account ([table](#uniswap-where-the-integration-lives)). |
| Root `FEEDBACK.md` with a Uniswap section | met | [FEEDBACK.md](FEEDBACK.md#uniswap) |
| README points to the exact integration lines | met | [Uniswap: where the integration lives](#uniswap-where-the-integration-lives) |
| Fork tests against the real Uniswap contracts | met | `contracts/test/PublicPlan.fork.t.sol` on a Base mainnet fork: SwapRouter02, the CCA factory, the DEGEN pools |
| Uniswap Developer Feedback Form | owner item | to be submitted by the team with the FEEDBACK.md link |
| Real market | partly | the pool is the founder's own liquidity, and every bidder is a team wallet; the Trading API is off on testnet (`agent/src/config.ts:48`) |

### Bloxchain (ParticleCS), "Best Governed Agentic App with Bloxchain Protocol"

| Requirement | Status | Evidence |
|---|---|---|
| Latest Bloxchain packages | met | `@bloxchain/contracts` 2.0.0 (`contracts/package.json:5`), `@bloxchain/sdk` 2.0.2 (`agent/package.json:15`, `web/package.json:15`) |
| Account minted by the official factory | met | BasicFactory `0xd0b7…8da8` [cloneBlox](https://sepolia.basescan.org/tx/0xb6ef7a7ea56a2236af330903210bc15440560c3dbcfa9259d97b652ac22b4db5); `isClone` is checked on the Plan page (`web/src/lib/governance.ts:64`) |
| Officially supported network, a governed account | met | Base Sepolia is `"status": "official"` in `@bloxchain/contracts` 2.0.0; account [`0xF466…b0Ef`](https://sepolia.basescan.org/address/0xF46672749C5bEDD92D50158fE3784C23cEF1b0Ef) |
| Agent actions governed by roles | met | the plan is the only broadcaster; the agent's `PLAN_AGENT` role may sign a token transfer and nothing else; the owner has no token right; a separate recovery key ([role map](#the-governed-accounts-role-map)) |
| Allowed and refused actions enforced on chain, with explorer links | met | [allowed vs refused](#allowed-vs-refused-on-chain): each refusal with a Base Sepolia link is a real reverted transaction (10 across both plans, 3 on the second and 7 on the first; all are in the `links.md` files); the rest are live `eth_call` answers on the How page and fork tests |
| Review before settle (timelock) | partly | A plan change (txId 6) and an owner withdraw (txId 8) wait out the 1-day timelock on the second plan, and early approvals are refused on chain. No approve-after-hold has completed on chain yet: Bloxchain's minimum timelock is 1 day, so the first releases are 7 Dec 00:25 and 00:57 UTC; the approve leg is tested in `test_planChangeWaitsForCoolingOff` and `test_ownerWithdrawsProceedsAfterTheTimelock`. The agent's sales do not wait for review; their limits live in `PublicPlan.sol` ([Review before settle](#review-before-settle-on-chain)). |
| Root `FEEDBACK.md` | met | [FEEDBACK.md](FEEDBACK.md#bloxchain) |
| 2-4 minute demo video (one allowed and one refused action) | owner item | not linked yet |
| Builder Feedback Form, and a line in the write-up saying it was sent | owner item | checklist in [`docs/submission.md`](docs/submission.md) |

## Two plans on Base Sepolia

| | First plan, `base-sepolia` | Second plan, `base-sepolia-2` (live) |
|---|---|---|
| Plan, account | [`0x045C…872C`](https://sepolia.basescan.org/address/0x045CA6c5CC4ECE682E315D11BC7A926ee509872C), [`0x7F53…3a7F`](https://sepolia.basescan.org/address/0x7F53b15F7C10fF03109B8700c214Fa39ec283a7F) | [`0xE5F7…73Ca`](https://sepolia.basescan.org/address/0xE5F73123DCeEA89280eBB4157f553c0E1C4E73Ca), [`0xF466…b0Ef`](https://sepolia.basescan.org/address/0xF46672749C5bEDD92D50158fE3784C23cEF1b0Ef) |
| Source | git tag [`v1-base-sepolia`](https://github.com/twishasagar08/public-plan/tree/v1-base-sepolia) | `contracts/src` on `main` |
| Terms | 4 tranches of 50,000 PPTEST, at least 1 h apart | 6 tranches of up to 10,000 PPTEST, at least 2 h apart; limit 0.084660593387 ETH per 1M tokens |
| State | finished, sold 4 of 4 (tranche 1 by a script's swap, tranches 2-4 by the agent's CCA auctions) | as of 6 Dec 2026 01:10 UTC: 1 sale (the agent's swap), 50,000 PPTEST left, tranche 2 due 02:56:35 UTC |
| Record | [`base-sepolia.links.md`](deployments/base-sepolia.links.md), [`base-sepolia.agent.json`](deployments/base-sepolia.agent.json) | [`base-sepolia-2.links.md`](deployments/base-sepolia-2.links.md), [`base-sepolia-2.agent.json`](deployments/base-sepolia-2.agent.json) |

**What changed in the second plan's contract**, after the judges' review of the first:
- Auctions last 5,000 to 50,000 blocks, about 17 minutes to 2.8 hours at Base's 0.2 s blocks (`PublicPlan.sol:20-22`, `:142-144`). The first plan's minimum, 500 blocks, was about 100 s, and it had no maximum.
- The plan counts tokens, not sales: `remaining` starts at tranches × tranche size, each sale uses up a whole tranche, and what a swap or an auction returns unsold is credited back (`:39-42`, `:127`, `:203`, `:233`). So a part-sold auction no longer strands tokens, and there can be more sales than tranches, never more tokens.
- The auction floor is converted rounding up and raised by one part per million (`:149-155`), so proceeds cover tokens sold × limit to the wei in the fork tests, where the first plan's auctions swept 1 wei under. This holds for auctions that raise a few million wei or more, and the second plan has not run an auction on chain yet.
- The owner may take proceeds out, only through the public timelock (`contracts/script/PlanSetup.sol:99-164`, [below](#the-governed-accounts-role-map)).

**Who runs the agent.** The second plan's seller and the three demo buyers run on the team's laptop (`npm run watch`, `npm run buyers -- watch` in `agent/`). Tranches fall due every 2 hours or more after the previous sale; while the laptop runs, the agent opens each book, questions the posters and sells. A tranche that falls due while nobody runs the agent just waits: the plan bounds selling, it does not force it. Later sales are appended to the record files by the agent itself.

## The problem

> "If the team is selling, why can't I see it coming?"

When a token falls, holders blame the team. A team that does sell has no way to show the sale was planned. Public companies solved this with the **10b5-1 plan**: an insider fixes the sale schedule in advance, and a change only takes effect after a cooling-off period. Public Plan is that plan with the contract as the broker: public, readable by anyone, and the contracts refuse every off-plan sale.

**Who it is for:** token founders, foundations and DAO treasuries that sell over time, and the holders who want to see what was sold, why, and what comes next, on a phone with no wallet.

## How it works

| Part | Role |
|---|---|
| **Bloxchain BasicAccount** | Holds the tokens. Its owner, broadcaster and recovery roles are separate, and a role change waits out a timelock anyone can read. |
| **PublicPlan contract** (`contracts/src/PublicPlan.sol`) | Holds the terms and is the account's **only broadcaster**. It relays one kind of request: an agent-signed transfer of one tranche to itself, on schedule. It sells that tranche on Uniswap and returns the proceeds and unsold tokens to the account. |
| **Selling agent** (`agent/`) | Runs the book for each tranche, quotes Uniswap, and commits a swap, an auction (length and floor), or waiting. Its key can sign tranche transfers and nothing else. |
| **Uniswap** | A swap the plan builds itself (SwapRouter02, the plan token in, WETH out, paid to the account, minimum output at the limit price), or a Continuous Clearing Auction with the agent's floor (never below the limit) and length, settled back into the account. |

What the plan checks before anything moves (`_pullTranche`, `PublicPlan.sol:209-237`): the caller is the agent (`:89`); the request is a transfer of the plan's token with no attached payment (`:210-222`), signed by the agent (`:214`); the recipient is the plan (`:225`); the amount is at most one tranche (`:226`); the plan has tokens left (`:227-228`); the next tranche time has passed (`:229`).

### The book: agents negotiate, the chain keeps them honest

Each tranche has a public order book: `Posted` events on the plan contract (`post`, `:181-184`). Anyone can post with one transaction.

1. **Open.** The agent posts `OPEN:` with the tranche size, time and limit price.
2. **Offers.** Buyer agents post free text plus two numbers: the ETH they commit and their maximum price.
3. **Round 1, questions.** Code reads every poster's wallet first: ETH and WETH held against the offer, nonce, whether it is a contract, and WETH or plan-token transfers into it from the founder's wallets. The model reads the book (marked as untrusted data) next to those facts and puts one public `Q:` to each poster whose claim it would otherwise discount. Questions must be in plain Latin script (`checkAsk`, `agent/src/desk.ts:110`).
4. **Round 2, the decision.** The model labels each bidder credible, discounted or refused, and proposes a venue, length and floor. Code checks it (`validateFinal`, `agent/src/desk.ts:124`): an allowed venue and length; a floor at or above the limit; an auction never below what a swap would net when a swap is allowed; and a floor low enough that a verified buyer can still bid, so at most the best verified buyer's posted maximum divided by 1.02, because a CCA bid must clear the floor by one tick. "Verified" means labelled credible by the model, holding at least what it offered, and not funded by the founder (`backed` and `credibleMax`, `:82-91`). The floor is also capped at 15% over the market (`MARKET_CAP_PCT`, `:121`). A refused proposal goes back to the model with the reason.
5. **Sale.** The plan refuses a floor below the limit, so no buyer can talk the agent into a cheap sale. The reason goes on chain next to what the fixed rules would have done, and a `VERDICT:` post lists each bidder's label and the facts behind it.

So the model decides whom to believe, what to ask and which venue and length to use; code bounds the floor from above, and the contract from below. The Plan page shows each book with a "said vs actually bid" table.

**Bring your own buyer.** Anyone may post in the second plan's book. The tranche number is 0-based, the number of sales so far (`sold()`), so tranche 2's book is `1`. Amount is the ETH you commit in wei; the price is your maximum in wei per 1e18 tokens:

```
cast send 0xE5F73123DCeEA89280eBB4157f553c0E1C4E73Ca "post(uint16,uint128,uint256,string)" <sold()> <weiCommitted> <maxPriceWad> "your terms" \
  --rpc-url https://sepolia.base.org --private-key <a Base Sepolia test key>
```

If the agent runs an auction, bid in it with the CCA's `submitBid` at a price above the `floorPriceQ96` in the `TrancheAuctioned` event.

### What it proves, and what it doesn't

It proves that the founder's tokens leave the account only through the plan, and that no buyer's words move the floor below the limit price. The limits we know of:

- **The agent key is a trust boundary.** Whoever holds it decides when a due tranche sells, the venue, the floor, the auction length (5,000-50,000 blocks) and the fee tier, within the plan's bounds. It cannot send tokens anywhere but the sale the contract builds. In a founder-run setup the founder holds this key.
- **The plan bounds selling; it does not force it.** A due tranche may sell any amount up to the tranche size, at any time after it is due, and the next time counts from the actual sale. Each sale uses up a whole tranche of the plan's total, whatever its size; only unsold tokens come back.
- **Proceeds leave only through the timelock, and the owner picks where ETH goes.** On the second plan, the owner may request `WETH.withdraw` (WETH is its only target) and a native ETH transfer, and each waits out the 1-day timelock in public (`PlanSetup.sol:99-164`). Bloxchain 2.0.0 refuses to whitelist native-transfer recipients, so after the timelock the owner chooses the recipient. The owner has no ERC20 transfer right, so it can never move the plan token. On the first plan, proceeds have no way out.
- **The limit price is a floor, not a market price.** An insider could still be the buyer at or near the limit, for example by being the only bidder at an auction floor, or by moving a pool just before a swap. The public book and on-chain reasons make that visible; they do not prevent it.
- **The founder-funding check is partial.** It reads WETH and plan-token transfers from the founder's wallet and the account. It misses plain ETH sends, which is how the demo wallets were funded, so read every Base Sepolia persona as the team's own wallet.
- **The Uniswap Trading API only informs the prompt**, and it is off on Base Sepolia. Every check in code uses on-chain QuoterV2 quotes.
- **A stray non-Latin word.** On the first plan, tranche 3, an on-chain question from the agent carried an Arabic word ("...is that a hard شرط...", [tx](https://sepolia.basescan.org/tx/0x043cc73b4f679d4d2806635df29bcb94f1fe9eb8cf777ef8b8ec6f95b5d134ab)). Posts are permanent, so the desk now refuses questions and final notes outside the Latin script (`nonLatin`, `agent/src/desk.ts:106`).

**The accidental part:** Bloxchain's timelock was built to delay admin changes. Here it is the plan's public cooling-off: the only way to change the plan is to replace the broadcaster, which Bloxchain allows only after the timelock (1 day here; `BasicAccount` accepts 1 to 90 days).

## Uniswap: where the integration lives

Pointers are to the current source, the second plan's. The first plan's are at tag `v1-base-sepolia`.

| What | Where | On Base Sepolia |
|---|---|---|
| Swap built by the contract: SwapRouter02 `exactInputSingle`, the plan token in, WETH out, recipient the account, `amountOutMinimum` at least the limit price | `contracts/src/PublicPlan.sol:98-131` (`sellBySwap`; fee-tier allowlist `:103`, the call `:110-120` with `recipient` `:115` and `amountOutMinimum` `:117`, the after-the-fact limit check `:129`) | Second plan, tranche 1, decided by the agent: [tx](https://sepolia.basescan.org/tx/0x13d400d8f19ced2ac8c5dedbe67a4feaeb500e6f9b4dcd2c4d6a430da4d95dc5) (10,000 PPTEST for 0.000987 WETH, 16.6% over the limit, 98 bps impact). First plan, tranche 1, signed by a script: [tx](https://sepolia.basescan.org/tx/0x406987241ce55e62ee4e2d444bdd9efe4260e33fed34f2b5922956ae93fe9bc1) |
| CCA auction: length checks, the floor converted to Q96 rounding up, a linear release schedule, created through the CCA factory | `PublicPlan.sol:137-177` (`sellByAuction`; checks `:142-146`, floor `:153-155`, `AuctionParameters` `:158-170`, `ccaFactory.create` `:171`, `onTokensReceived` `:175`) | First plan, decided by the agent: tranche 2 [tx](https://sepolia.basescan.org/tx/0xc700a51dee259b1d9e07abe63a7bfd72a82348676121a81f410c8d7bafee8a98), tranche 3 [tx](https://sepolia.basescan.org/tx/0xf869ccb98b67509719fe882f232ff986225d058e8827bcd2b9a8732a49d3c9b0) (1.047x the limit), tranche 4 [tx](https://sepolia.basescan.org/tx/0x14671279e6138aaa258a663051b0458420ba2134fa859b2cf7f0e2b35bbf29b9) (1.058x); a floor under the limit refused [tx](https://sepolia.basescan.org/tx/0x08ffbb055909c5a0d1f7e2528bea12931b38a4729da1c8e85b5c29f268ed48ba) |
| Settling an auction into the account: `sweepCurrency`, `sweepUnsoldTokens` | `PublicPlan.sol:187-205` (`settle`) | First plan: [tx](https://sepolia.basescan.org/tx/0x30101498cd0637fb813965267f90210283ee0d8c1f7d63dde0e1bf53a923dfa6), [tx](https://sepolia.basescan.org/tx/0x7cecb2ca91c4473cbf626bb836e973738d69b29a9ac789b9fbad372f01cf9e31), [tx](https://sepolia.basescan.org/tx/0x1c3ce721be7c85b3b236694d6d07692814de62ff7cf856c2b29d9e2899d28e40) |
| Interfaces (CCA factory, CCA, SwapRouter02) | `contracts/src/interfaces/IUniswap.sol` | |
| Agent: QuoterV2 quotes across fee tiers, spot and impact | `agent/src/market.ts:14-45`; Base Sepolia addresses `agent/src/config.ts:41-50` | the facts in each decision in `deployments/*.agent.json` |
| Agent: Uniswap Trading API `/v1/quote` (price impact, prompt only) | `agent/src/market.ts:48-71` | off on Base Sepolia (`agent/src/config.ts:48`) |
| Agent: signing the tranche transfer and calling `sellBySwap`, `sellByAuction`, `settle` | `agent/src/plan.ts:97-118` (`signTranche`), `:129`, `:142`, `:162`; the decision `agent/src/desk.ts:124, 189` (`validateFinal`, `runDesk`), executed by `agent/src/cli.ts:144` | all sales above came from the agent key `0x4a9b…2fD4` except the first plan's tranche 1 |
| Buyer agents: CCA `submitBid`, then `exitBid` and `claimTokens` once | `agent/src/buyers.ts:169`, `afterAuction` `:199` | the demo Fund's bids on the first plan (in its `links.md`) |
| Fork tests against the real CCA factory, SwapRouter02 and DEGEN pools | `contracts/test/PublicPlan.fork.t.sol` (36 tests) | |

## Proof

The fork tests run against **Base mainnet** at block 66,517,000: the real Bloxchain factory, Uniswap SwapRouter02 and CCA factory, and real DEGEN. `forge test` runs **39 tests, all passing**: 36 in `contracts/test/PublicPlan.fork.t.sol` and 3 in `contracts/test/NextWithdraw.fork.t.sol` (the owner's withdraw path). `npm test` in `agent/` runs **44 tests, all passing**, and `npx tsc -p .` is clean.

```
git clone --recurse-submodules https://github.com/twishasagar08/public-plan && cd public-plan
cd contracts && npm install              # @bloxchain/contracts and its OpenZeppelin deps; solc 0.8.35
BASE_RPC=https://base-rpc.publicnode.com forge test
cd ../agent && npm install && npm test   # desk checks, log scanning, network config, buyer briefs, the tx record
```

If you cloned without `--recurse-submodules`, run `forge install` in `contracts/` first. If forge 1.2.3 stops with `Checksum mismatch for version 0.8.35`, download `solc-macos` (or `solc-static-linux`) 0.8.35 from the [Solidity release](https://github.com/ethereum/solidity/releases/tag/v0.8.35), check its sha256, and save it as `~/Library/Application Support/svm/0.8.35/solc-0.8.35` (Linux: `~/.svm/0.8.35/solc-0.8.35`).

- Allowed paths: `test_agentSellsTrancheBySwap`, `test_agentSellsTrancheByAuction`, `test_agentRaisedFloorRejectsLowBid`.
- The agent cannot step outside the plan: `test_secondTrancheTooEarly`, `test_trancheTooBig`, `test_transferToAnyoneElseRefused`, `test_belowLimitPriceRefused`, `test_attachedPaymentsRefused`, `test_feeTierAllowlist`, `test_agentMinOutIsHonoured`, `test_ethInThePlanIsNotProceeds`.
- Router-calldata attacks that worked against our first `sellBySwap` now revert: `test_oldSwapSkimAttackReverts`, `test_oldSwapSweepAttackReverts`.
- Auction bounds: `test_auctionTooShort` (under 5,000 blocks, or not a divisor of 1e7), `test_auctionTooLong` (over 50,000), `test_floorBelowLimitRefused`, `test_hugeFloorRefused`, `test_bidAtExactFloor`.
- Rounding: `test_floorRoundsUp`; `test_ccaRoundingAtTheLimit` replays the first plan's tranche 2 (the CCA sweeps 1 wei under the bid, 2999999999999999 wei) and shows this plan's floor margin covers the tokens sold at the limit; `test_smallBidsStillMeetTheLimit` does the same for two 2e6-wei bids.
- Token accounting: `test_planFinished`, `test_overThePlanTotalRefused`, `test_partSoldAuctionFreesItsTokens`, `test_noBidAuctionSettles`, `test_partialFillReturnsTheRest`, `test_dustTranche` (the smallest sellable tranche still uses up a whole tranche), `test_settleTwiceRefused`, `test_strangerCannotPreSweep`.
- Neither the founder nor the recovery key can skip the plan: `test_onlyAgentMayRelayAndSign`, `test_insiderCannotSkipThePlan`, `test_recoveryKeyCannotTransfer`, `test_ownerCannotShortenTimelockOrGrantRoles`.
- Changes wait in public: `test_planChangeWaitsForCoolingOff` (refused before the timelock, approved after it).
- The withdraw path: `test_ownerWithdrawsProceedsAfterTheTimelock`, `test_withdrawRightsDoNotReachThePlanToken`, `test_withdrawReachesWethOnly`.
- `testFuzz_sequenceKeepsTheBooks`: random sequences of swaps, auctions and refused moves; after every step all tokens are accounted for, the plan, agent and owner hold none, and proceeds are at least tokens sold × the limit price, to the wei.
- `test_anyoneCanPost`: the book is open to every address.

The How page's "Try to break it" panel runs each off-plan move as an `eth_call` against the live plan and shows the contract's own refusal word for word (`web/src/lib/simulate.ts:88-99`).

## Bloxchain: packages, the governed account, and what it refuses

### Packages (exact versions, latest published)

| Package | Version | Where it is used |
|---|---|---|
| `@bloxchain/contracts` | 2.0.0 | `contracts/package.json:5`. `PublicPlan.sol:4-5` takes `EngineBlox.MetaTransaction` and checks `IGuardController.requestAndApproveExecution.selector` and `EngineBlox.ERC20_TRANSFER_SELECTOR` in `_pullTranche`, then relays through `IGuardController`. `contracts/script/PlanSetup.sol:5-12` configures the account with `BasicAccount`, `IRuntimeRBAC`, `IGuardController` and their definitions; `script/Deploy.s.sol` mints through `BasicFactory`; `script/ProposeChange.s.sol` files a change through `ISecureOwnable`. The site reads the official address catalog from it (`web/src/lib/governance.ts`). |
| `@bloxchain/sdk` | 2.0.2 | The agent builds and signs each tranche transfer with it (`agent/src/plan.ts:97-118`: `GuardController.createMetaTxParams`, `MetaTransactionBuilder.createTxParams`, `MetaTransactionSigner.createSignedMetaTransactionForNew`). The site and the snapshot script read the account with it (`readGovernance`, `web/src/lib/governance.ts:64`: roles, wallets, permissions, guard whitelists, pending operations, `BasicFactory.isClone`). |

**Official deployment.** CreateX catalog `createx-v1.1.0`, BasicFactory `0xd0b7fb73518a6f02a06213c909ecb9f410c48da8` → BasicAccount, engine 1.1.0. Base Sepolia contracts the plans use: SwapRouter02 `0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4`, QuoterV2 `0xC5290058841028F1614F3A6F0F5816cAd0df5E27`, v3 factory `0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24`, WETH `0x4200000000000000000000000000000000000006`, CCA factory `0x000000001F26a0044BaA66024e7b6599c61963F8` (address checks in [`docs/testnet.md`](docs/testnet.md)).

### The governed account's role map

Second plan's account; the Plan page reads all of it live with the SDK.

| Role | Held by | May do |
|---|---|---|
| `OWNER_ROLE` | the founder `0x5298…02Bc` | Propose a new plan (`updateBroadcasterRequest`), which waits out the 1-day timelock in public and cannot be fast-tracked, because the fast path needs the broadcaster, which is the plan. Request and, after the timelock, approve `WETH.withdraw` (target WETH only) and a native ETH transfer (`PlanSetup.sol:99-164`). No token transfer right. |
| `BROADCASTER_ROLE` | the `PublicPlan` contract, and nobody else | Relay (`EXECUTE_META_REQUEST_AND_APPROVE`) signed `transfer` requests. The plan relays only a tranche transfer to itself. |
| `PLAN_AGENT` (custom role, 1 wallet) | the selling agent's key `0x4a9b…2fD4` | Sign `transfer` and `requestAndApproveExecution` → `transfer` only. |
| `RECOVERY_ROLE` | a separate team key `0x31d8…B06c` | Recover ownership only; no token permission. |
| Guard whitelists | | `transfer(address,uint256)` may reach the plan's token only (`PlanSetup.sol:77`); `withdraw(uint256)` may reach WETH only (`:129`). |

### Allowed vs refused, on chain

**Allowed:** the agent signs a transfer of at most one tranche to the plan, on schedule, and the plan sells it on Uniswap at or above the limit price ([swap](https://sepolia.basescan.org/tx/0x13d400d8f19ced2ac8c5dedbe67a4feaeb500e6f9b4dcd2c4d6a430da4d95dc5), [auction](https://sepolia.basescan.org/tx/0xf869ccb98b67509719fe882f232ff986225d058e8827bcd2b9a8732a49d3c9b0)).

**Refused**, and where. Contract lines are the current source's; "first plan" transactions ran the v1 source, whose checks are the same apart from the changes listed under [Two plans](#two-plans-on-base-sepolia).

| Move | Refused by | Check | Fork test | Refused on Base Sepolia |
|---|---|---|---|---|
| Sell before the next tranche time | plan | `PublicPlan.sol:229` `OffPlan("too early")` | `test_secondTrancheTooEarly` | first plan [tx](https://sepolia.basescan.org/tx/0xb7a1779fd01d53331cfa798994262ea66734dc154b1d98859579613c5f3200ce) |
| Sell more than one tranche, or more than the plan has left | plan | `:226` `"tranche too big"`, `:227` `"plan finished"`, `:228` `"over the plan total"` | `test_trancheTooBig`, `test_planFinished`, `test_overThePlanTotalRefused` | "tranche too big" as a live `eth_call` on the How page |
| Send the tokens anywhere but the plan | plan | `:225` `"tranche must come to the plan"` | `test_transferToAnyoneElseRefused` | live `eth_call` |
| Floor below the limit price (a buyer talked the agent down) | plan | `:145` `"floor below limit"` | `test_floorBelowLimitRefused` | first plan [tx](https://sepolia.basescan.org/tx/0x08ffbb055909c5a0d1f7e2528bea12931b38a4729da1c8e85b5c29f268ed48ba) |
| Auction too short or too long | plan | `:142-143` | `test_auctionTooShort`, `test_auctionTooLong` | |
| Swap that nets less than the limit | router, then plan | `amountOutMinimum` at the limit (`:117`), so SwapRouter02 reverts `Too little received`; `:129` `"below limit price"` as backstop | `test_belowLimitPriceRefused` | |
| The founder calls the plan, or signs a tranche | plan | `:89` `"only the agent"`, `:214` `"not signed by the agent"` | `test_onlyAgentMayRelayAndSign` | live `eth_call` |
| Any request other than a token transfer | plan | `:210-218` `"only tranche transfers"` | `test_ownerCannotShortenTimelockOrGrantRoles` | |
| The founder moves tokens through the account directly | account | `NoPermission(founder)` | `test_insiderCannotSkipThePlan` | second plan [tx](https://sepolia.basescan.org/tx/0x3dc1c8b85e409e3ee9c2b4a21bf1419c69ee27bdcc3c64208aff80f84838ff7f), first plan [tx](https://sepolia.basescan.org/tx/0xb761089ed09fdcc622ba4071d760f9742477fc35df1a881692a3432d8e4340f4) |
| The founder swaps in a new plan at once | account | `BeforeReleaseTime(release, now)` | `test_planChangeWaitsForCoolingOff` | second plan [tx](https://sepolia.basescan.org/tx/0xa27ea58bd62638bfa0681a14aa899c6ec858fabbad2956955587dd85fd86ca1c), first plan [tx](https://sepolia.basescan.org/tx/0x43c80865af8bab784a8e1cb9560b47307b9f065d573b778ec73d4b7f280119d4) |
| The owner approves its own proceeds withdraw early | account | `BeforeReleaseTime(1796605049, 1796518661)` | `test_ownerWithdrawsProceedsAfterTheTimelock` | second plan [tx](https://sepolia.basescan.org/tx/0x2a3858ebcbb3b71f09f59a595fb20fffb332389435f8d88f3f0114bee6660fc7) |
| The owner's withdraw right used on the plan token | account | `TargetNotWhitelisted` / `NoPermission` | `test_withdrawRightsDoNotReachThePlanToken`, `test_withdrawReachesWethOnly` | |
| A wallet with no role cancels a plan change | account | `RestrictedOwner(caller, owner)` | | first plan [tx](https://sepolia.basescan.org/tx/0x755e552b098c58a7f8a4111680f5703c9d6f77a4eba6e272fbea049f7291786c) |
| Anyone but the recovery key cancels an ownership request | account | `RestrictedRecovery(caller, recovery)` | | first plan [tx](https://sepolia.basescan.org/tx/0x1e8273da30354479752c01a87efbc67fec4040255f424068c44138bbc14919d9) |
| The recovery key settles its ownership request early | account | `BeforeReleaseTime(release, now)` | `test_recoveryKeyCannotTransfer` | first plan [tx](https://sepolia.basescan.org/tx/0xeeab1cbf215e2609bcbf9a45f25344c0e04dcaa5423e07db8a2597cb8a0b55d8) |

### Review before settle, on chain

Bloxchain's timelock lets a role file a request, makes everyone wait out the hold, and lets the right role cancel it during the hold.

- **Second plan, pending now.** Account txId 6 is a plan change to [`0x9D22…0f58`](https://sepolia.basescan.org/address/0x9D22Abb928546e77043809Bf061FcB68126E0f58) (same terms, a fresh start), releasing 7 Dec 2026 00:25:11 UTC. Account txId 8 is the owner's request to unwrap tranche 1's WETH proceeds, releasing 7 Dec 2026 00:57:29 UTC. Early approval of each was refused on chain (links above). The Plan page shows both with a countdown, and for the plan change it reads the proposed contract's code, Sourcify record and terms next to the plan in force. (Second plan txIds: 5 adoption, 6 plan change, 7 the agent's tranche 1 transfer, 8 withdraw.)
- **First plan.** Its plan change (txId 5, to `0x5CCb…b8EC`) releases 6 Dec 2026 18:50:11 UTC; after that, approving it would go through. The recovery key filed an ownership request (txId 7), was refused when it approved early, and cancelled it during the hold ([details](docs/runs.md#review-before-settle-on-chain-first-plan)).
- **Approve after the hold.** Not done on chain: Bloxchain's minimum timelock is 1 day, so nothing filed during the hackathon releases before the deadline. The approve leg is tested on a Base fork in `test_planChangeWaitsForCoolingOff` (refused, then approved after the timelock, and the new plan takes over) and `test_ownerWithdrawsProceedsAfterTheTimelock`.
- **Adoption used the meta-transaction fast path.** On both plans the adoption was approved with `updateBroadcasterApprovalWithMetaTx`, sent by the setup key while it was still the broadcaster (second plan: [tx](https://sepolia.basescan.org/tx/0x394b4b404fd05831fdf6108ec9d7c39fe8ed13f891549a19bf29a2c2a5ac1aec), 116 blocks after the request). Once the plan is the only broadcaster that path is closed, because the plan relays tranche transfers only.
- **The agent's sales do not wait for review.** Their limits are enforced by `PublicPlan.sol` at the moment of sale, not by a Bloxchain hold. A hold on each sale is on the roadmap.

## Run it

```
# the agent (Node 22)
cd agent && npm install
cp .env.example .env        # AGENT_PK, RPC_URL, DEPLOY_NAME, and one model key (OpenAI or Groq)
export DEPLOY_NAME=base-sepolia-2 RPC_URL=https://sepolia.base.org LOG_RPC_URL=https://base-sepolia-rpc.publicnode.com
npm run status              # the plan as the chain sees it
npx tsx src/cli.ts dry      # the decision for the next tranche, nothing sent
npm run watch               # run the book: open, questions, decision, sale, settle (BOOK_SECONDS, REPLY_SECONDS, WAIT_SECONDS)
npm run buyers -- watch     # the three demo buyer agents (FUND_PK, BLUFFER_PK, MANIP_PK; BUYER_PROVIDER=groq|openai)
# every transaction the agent sends is appended to deployments/<DEPLOY_NAME>.txs and .links.md (agent/src/txlog.ts)
# check a negotiated tranche from the chain alone (0-based, read-only):
npx tsx scripts/check-run.ts 0

# a fresh deployment on Base Sepolia (steps, checks and cost: docs/testnet.md)
TESTNET_NAME=<new name> RPC=https://sepolia.base.org scripts/testnet/deploy.sh

# the recorded demo on a local Base fork (anvil on :8545)
agent/scripts/fork/setup.sh && agent/scripts/fork/tranche.sh 0

# the site
cd web && npm install && npm run dev
```

## Real life

- **Where it is used.** The founder sets the plan up once from a laptop. Holders read it anywhere: the plan page works on a phone with no wallet and no sign-up.
- **Partial adoption.** Only the seller adopts a plan, so holders need not opt in. "Is there a public plan?" becomes a question holders and exchanges can ask.
- **Who pays.** Sellers: founders, foundations and DAO treasuries. Proposed model: a small fee on each tranche's proceeds.
- **Why both platforms.** Uniswap can sell and Bloxchain can time-lock, but only together, with the plan as the sole broadcaster, do they let an insider pre-commit in public to a sale schedule it cannot quietly break.

## Roadmap

- Agent sales that wait for review: a short Bloxchain hold on each sale, so holders can see it before it settles.
- A permissionless "sell the due tranche at the limit after a grace window", so the plan forces the schedule instead of only bounding it, without anyone running an agent.
- Several plans per account, and a public registry of plans per token.
- Alerts: a holder hears about a proposed change on day one of its cooling-off.

## Layout

```
contracts/   PublicPlan.sol, deploy/adopt/propose scripts, Base fork tests (Foundry)
agent/       the selling agent (book, desk, Uniswap quotes, Bloxchain meta-tx signing, tx record) and the demo buyers
web/         the site (Vite, React, three.js); reads the live plan, else its last saved read; the first plan and a recorded fork run are other views
deployments/ addresses and transaction records per deployment
docs/        runs.md (every run in full), testnet.md (deploying on Base Sepolia), submission.md
```
