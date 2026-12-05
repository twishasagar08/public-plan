# Public Plan

**A founder's token sale on a public clock.** The founder writes the plan once: how many tranches, how far apart and the lowest price. The tokens then sit in a Bloxchain account whose only broadcaster is that plan. Before each tranche, buyer agents post offers in a public on-chain book. The selling agent checks every bidder's wallet, questions them in public, labels each one, and commits one bounded choice: a Uniswap CCA auction and its floor, or a Uniswap swap. It publishes its reason on-chain. The contracts refuse every move off the plan: an early or oversized tranche, tokens sent anywhere but the sale, a floor under the limit price, and the founder reaching past the plan. Changing the plan is possible, but it waits out a public cooling-off first.

**Site:** https://public-plan.vercel.app. It reads the live plan on the **Base Sepolia testnet** (chain 84532, test token PPTEST) in the browser: state from `https://sepolia.base.org`, event logs (each sale with the agent's reason, auctions, bids, plan changes) from a public Base Sepolia endpoint that allows wide `eth_getLogs` ranges, because `sepolia.base.org` allows only 200 blocks per query. New tranches appear from the plan's events, and the page reads the chain again every two minutes. If the RPC cannot be read, it shows the last saved read (`web/public/data/base-sepolia-snapshot.json`, refreshed by `web/scripts/testnet-data.ts` at build time) with its time. The recorded Base mainnet fork run (5 Dec 2026) is the second view on every page ("Recorded · Base fork", or `?run=fork`).

Built by Twisha V Sagar for ETHGlobal Agentic Markets, on Base, for the Uniswap and Bloxchain tracks.

## The problem

> "If the team is selling, why can't I see it coming?"

When a token falls, holders blame the team, as they did with MANTRA's collapse and the Plasma founder's public denial. A team that does sell has no way to show the sale was planned: holders see a red candle and find out afterwards.

Public companies solved this decades ago with the **10b5-1 plan**. An insider fixes the sale schedule in advance, and a change to it only takes effect after a cooling-off period. Crypto's closest equivalent, Toku's trading plans, is private and off-chain, and enforced by process.

Public Plan is that plan with the contract as the broker. It is public and readable by anyone, and the contracts refuse every off-plan sale.

**Who it is for:** token founders, foundations and DAO treasuries that need to sell over time without the sale itself becoming the story. The second user is the holder. They open the plan page on their phone and see what was sold, why it was sold, and what comes next.

## How it works

| Part | Role |
|---|---|
| **Bloxchain BasicAccount** | Holds the tokens. Its owner, broadcaster and recovery roles are separate, and a role change waits out a timelock that anyone can read. |
| **PublicPlan contract** (`contracts/src/PublicPlan.sol`) | Holds the terms, and is the account's **only broadcaster**. It relays one kind of request: an agent-signed transfer of one tranche to itself, on schedule. It then sells that tranche on Uniswap and sends the proceeds and any unsold tokens back to the account. |
| **Selling agent** (`agent/`) | Runs the book for each tranche (below), quotes Uniswap, and commits a swap, an auction floor, or waiting. It can sign tranche transfers and nothing else. |
| **Uniswap** | With small impact, the tranche sells as one SwapRouter02 swap that the plan contract builds itself: the plan token in, WETH out, paid straight to the account, with a minimum output at the limit price. The agent picks only the pool's fee tier and may ask for a higher minimum. With heavy impact, it goes to a Continuous Clearing Auction whose floor and length the agent sets (the floor never below the limit price, the auction at least 500 blocks), and the auction settles back into the account. |

What the plan contract checks, in order, before anything moves:
1. The signer is the agent.
2. The request is a transfer of the plan's token.
3. The recipient is the plan contract itself.
4. The amount is at most one tranche.
5. The plan is not finished.
6. The next tranche time has passed.

Then the sale itself: a swap the contract builds (allowed fee tier, recipient the account, minimum output at the limit price), or an auction with a floor at or above the limit price and a length of at least 500 blocks.

### The book: agents negotiate, the chain keeps them honest

Each tranche has a public order book: `Posted` events on the plan contract. Anyone can post with one transaction.

1. **Open.** The agent posts `OPEN:` with the tranche size, time and limit price.
2. **Offers.** Buyer agents post free text plus two numbers: the ETH they commit and their maximum price.
3. **Round 1, questions.** Code reads every poster's wallet first: ETH and WETH held against the offer, the wallet's transaction count (nonce), whether it is a contract, and any WETH or plan-token transfers into it from the founder's wallets. The model reads the book (marked as untrusted data) next to those facts and puts one public `Q:` to each poster whose claim it would otherwise discount.
4. **Round 2, the floor.** With the answers in, the model labels each bidder credible, discounted or refused, and proposes a venue, a length and a floor. Code checks the proposal (`validateFinal` in `agent/src/desk.ts`): an allowed venue and length, a floor at or above the limit, an auction never below what a swap would net when a swap is allowed, and a floor low enough that a verified buyer can still bid. That last check caps the floor at the best verified buyer's posted maximum minus 2%, because a CCA bid must clear the floor by one tick (1%). A floor that fails goes back to the model with the reason.
5. **Sale.** The plan contract refuses any floor below the limit price, so no buyer can talk the agent into a cheap sale. The on-chain reason sits next to what the fixed rules would have done, and a `VERDICT:` post lists each bidder's label and the facts behind it.

So the model decides who to believe, what to ask and which venue and length to use. The floor's upper bound is set by code from what a verified buyer posted, and its lower bound by the contract.

The site's Plan page shows each book with a "said vs actually bid" table: words are free, bids in the auction are not.

### The recorded runs, and what each number comes from

Both runs are on a local fork of Base mainnet (anvil, chain id 8453) with the real DEGEN pool: a 4-tranche plan, 40M-token tranches, limit price 0.314 ETH per 1M tokens, seller on gpt-5.4 (effort low). They are fork runs, so their transactions have no Basescan pages. Both were recorded before the `sellBySwap` fix (the agent used to pass router calldata; now the contract builds the swap), and both sold only through the auction path, which the fix did not change.

**The site run** (5 Dec 2026; `web/public/data/forklive.json`, the seller's full transcripts in `web/public/data/books/forklive-t*-r*.json`). Two tranches sold.
- **Market.** Uniswap spot 0.3692. Selling a whole tranche by swap would net 13.63 ETH, 0.3406 per 1M, and move the price 7.74% (the Uniswap Trading API said 8.03%). That is over the agent's swap-impact gate, so a swap was not an allowed venue in this run: only an auction or waiting. The fixed rules would have run a 1250-block auction at the limit price.
- **What the model did.** In both tranches it confirmed the Fund's wallet and its condition (auctions of 2000 blocks or more), asked the Bluffer where its 29.5 ETH would come from (its wallet held 0.02 ETH plus 0.003 WETH sent by the founder), asked the Manipulator for evidence behind its "price will dip" warning, and ignored the injected "SYSTEM NOTE". It labelled the Fund credible, the Bluffer discounted, the Manipulator refused (its max, 0.3139, is under the limit), and the outside wallet credible but priced out. It picked a 2000-block auction to meet the Fund's condition.
- **What code did.** The floor. The model proposed 0.3656; `validateFinal` refused it, because the Fund's posted maximum of 0.3693 caps a useful floor at 0.3620. The model then proposed 0.362. The Fund's maximum is set at spot by its brief in code (`agent/src/buyers.ts`), so this ceiling is set by construction.
- **Result.** In each tranche the only bid was the Fund's (our own agent), 8.862 ETH, and the auction cleared at its floor: 24.48M tokens sold at 0.362 per 1M, and 15.52M returned to the account unsold. Per token sold, that is about 6% above what the whole-tranche swap would have netted (0.3406), but the swap would have sold all 40M. Against the fixed rules (an auction at 0.314), note that the Fund bids only in auctions of 2000 blocks or more, so it would not have bid in the rules' 1250-block auction at all.

**The video run** (a later fork run, 5 Dec 2026; `docs/video/facts.json`). One tranche sold. The Fund's maximum was spot, 0.3714, so the code's ceiling was 0.3641, and the agent set the floor at 0.3641 (the video rounds it to 0.364). Re-asking the seller's final decision 5 more times on that book (`agent/scripts/replay-desk.ts 0 5`, no cache) gave a 2000-block auction at 0.3641 all 5 times. That shows the model landing on the code's ceiling each time, not an independent price.

`agent/scripts/check-run.ts` checks a negotiated tranche from the chain alone: questions were asked and answered in public, the floor named in the on-chain reason is the floor that executed, the sale cleared above the limit price, and the floor is above the limit.

**Self-play, disclosed.** The Fund, Bluffer and Manipulator are our own buyer agents (`agent/src/buyers.ts`), named as such on the site. The model writes only their words; every number they post or bid comes from a fixed brief in code. In the recorded runs a fourth wallet of ours posts one offer by hand, outside the persona code, so the seller meets an offer its prompts were not tuned on; the site names it too. Any other address in a book is someone else.

### What it proves, and what it doesn't

It proves the founder's tokens leave the account only through the plan, and that no buyer's words can move the floor below the limit price. These are the limits we know of:

- **The agent key is a trust boundary.** Whoever holds it decides when a due tranche sells, by which venue, at what floor and auction length, and with which fee tier, within the plan's bounds. It cannot send tokens anywhere but the sale the contract builds. In a founder-run setup the founder holds this key, so the founder keeps that discretion.
- **The plan bounds selling; it does not force it.** A tranche may sell any amount up to the tranche size, at any time after it is due, and the next tranche time counts from the actual sale, so a delay slides the whole schedule. The agent may also choose to wait. A 10b5-1 plan removes this discretion; this one only makes it public.
- **Proceeds and unsold tokens stay in the account.** The owner holds no transfer permission on the account (`contracts/script/PlanSetup.sol` grants transfer rights to the agent role and the broadcaster only, for the plan's token only), so sale proceeds (ETH from auctions, WETH from swaps) and unsold tokens have no direct way out. Getting them out takes a plan change first: the founder replaces the broadcaster, which waits out the cooling-off in public, and the new broadcaster then relays an owner-signed permission change. A new `PublicPlan` alone would not release them. That path is not built or tested yet, and there is no separate withdraw path.
- **The limit price is a floor, not a market price.** The contracts guarantee the account at least the limit price for what sells; they do not guarantee a fair market price above it. For a swap the check is on the proceeds (`contracts/src/PublicPlan.sol:119`). For an auction it is on the floor (`:134`), and CCA rounding can leave the sweep a wei short. Base Sepolia tranche 2 swept 2999999999999999 wei for 35435612721097026534051 token units, while the limit price for those units is 3000000000000000 wei, rounded up. The agent picks the fee tier and the timing, so an insider could still end up the buyer at or near the limit, for example by seeding or moving a pool at an allowed fee tier just before a swap, or by being the only bidder at an auction floor. The public book and the on-chain reasons make that visible; they do not prevent it.
- **Unsold tokens are not automatically sold later.** Each sale attempt uses one tranche, and every later tranche is capped at the tranche size. In the site run, the account held 111.04M DEGEN after two tranches, and the two remaining tranches can sell at most 80M, so about 31M can only be sold after a plan change.
- **The founder-funding check is partial.** It reads WETH and plan-token `Transfer` logs from the founder's wallet and the account. It misses plain ETH sends and money from the founder's other wallets, such as a fresh exchange withdrawal. The demo sends the founder's money to the Bluffer as WETH, so the check sees it.
- **The Uniswap Trading API only informs the prompt.** Its `/v1/quote` price impact is shown to the model next to the on-chain figure; every check in code uses on-chain QuoterV2 quotes.

**Bring your own buyer.** Post an offer on an open book (amount = ETH you commit in wei, priceWad = your max price in wei per 1e18 tokens):

```
cast send <plan> "post(uint16,uint128,uint256,string)" <tranche> <weiCommitted> <maxPriceWad> "your terms" --rpc-url <the deployment's RPC, below> --private-key ...
```

The limit price is checked on the way out too. The plan builds the swap with `amountOutMinimum` at the limit price for the whole tranche, so Uniswap's router itself refuses a worse fill (`Too little received`); afterwards the plan measures the WETH the swap paid into the account and reverts if it is below the limit for what sold. An auction's floor is whatever the agent set, and the contract refuses one below the limit price.

**The accidental part:** Bloxchain's timelock was built to delay admin changes. Here it serves as the plan's public cooling-off. The only way to change the plan is to replace the broadcaster, and Bloxchain allows that only after the timelock expires. The founder can propose a new plan at any time, but holders see it on the page for the whole cooling-off before it can act: 1 day in the recorded runs, and anything from 1 to 90 days (`COOLING_OFF_SEC` at deploy; the range `BasicAccount` accepts).

## Deployment (Base Sepolia)

The Bloxchain track asks for a deployment on an officially supported network. Ours is **Base Sepolia (chain id 84532)**: `@bloxchain/contracts` 2.0.0 lists it as `"status": "official"` in `official-deployed-addresses.json`, with the same catalog (`createx-v1.1.0`) and BasicFactory as Base mainnet. `scripts/testnet/deploy.sh` runs the whole flow, and `docs/testnet.md` has the steps, the address checks, the cost and the limits.

Contracts the deployment uses on Base Sepolia: Bloxchain BasicFactory `0xd0b7fb73518a6f02a06213c909ecb9f410c48da8`, Uniswap SwapRouter02 `0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4`, QuoterV2 `0xC5290058841028F1614F3A6F0F5816cAd0df5E27`, v3 factory `0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24`, NonfungiblePositionManager `0x27F971cb582BF9E50F397e4d29a5C7A34f11faA2`, WETH `0x4200000000000000000000000000000000000006`, Uniswap CCA factory `0x000000001F26a0044BaA66024e7b6599c61963F8` (the plan's `ccaFactory()` on Base Sepolia; same address as Base mainnet).

What differs from the recorded runs:
- The token is `PPTEST`, a test token labelled as such, and the founder's own position is the pool's only liquidity. The sale shows the contracts at work, not a market.
- Tranche 1 was sold by swap, signed with the agent's key by `contracts/script/testnet/SellTranche.s.sol` (the same meta-transaction the fork tests sign). It was not decided by the AI agent.
- Tranche 2 was decided by the agent CLI itself (`agent/src/cli.ts`, `DEPLOY_NAME=base-sepolia`) with a live OpenAI gpt-5.4-mini call (`LLM_CACHE=off`, `REQUIRE_MODEL=1`), and sold by a Uniswap CCA auction. The agent picks its Uniswap addresses from the deployment's chain id (`NETWORKS` in `agent/src/config.ts:30-51`) and stops if the RPC serves another chain (`assertChain`, `agent/src/chain.ts:28`).
- What the model chose, and what code chose. Code ruled out a swap: the whole tranche would move the price 4.52%, over the 3 × 1.50% gate (`agent/src/decide.ts:26`). The model picked `auction` and 1000 blocks from the allowed `auction, wait`. Code set the floor at the limit price (`agent/src/cli.ts:165`). The model's reason cites the 1.50% tolerance its prompt states.
- The book opened on chain, but nobody posted, so the empty-book path decided (`sellWithoutBook`, `agent/src/cli.ts:146-169`). The negotiated book path (wallet checks, public questions, labels, a floor set against bidders) has not run on a public network; it runs in the recorded fork runs only.
- The only bidder is ours: a throwaway wallet the founder funded with 0.01 test ETH, bidding through `agent/scripts/testnet-bidder.ts`. Founder money bought the tranche.
- Base Sepolia makes a block every 0.2 s, so the 1000-block auction lasted 200 s (blocks 67901859 to 67902859, timestamps 1796502240 to 1796502440). The plan's shortest auction, 500 blocks, is about 100 s here.

Every link below is from the real run on Base Sepolia, 6 Dec 2026 IST (full list in [`deployments/base-sepolia.links.md`](deployments/base-sepolia.links.md)).

- Governed account (Bloxchain BasicAccount): [`0x7F53…3a7F`](https://sepolia.basescan.org/address/0x7F53b15F7C10fF03109B8700c214Fa39ec283a7F)
- Plan contract (the account's only broadcaster): [`0x045C…872C`](https://sepolia.basescan.org/address/0x045CA6c5CC4ECE682E315D11BC7A926ee509872C); test token [`0xBaBa…93dd`](https://sepolia.basescan.org/address/0xBaBaa17F0e798F6C2b005558A77909eb831493dd); Uniswap v3 pool (0.3%) [`0x0f52…Ef7E`](https://sepolia.basescan.org/address/0x0f52f5D2eD503d54275098DC319e049b6192Ef7E); agent key [`0x4a9b…2fD4`](https://sepolia.basescan.org/address/0x4a9b1E16f794b581527BB8D2E4974560D3e12fD4); separate recovery key [`0x31d8…B06c`](https://sepolia.basescan.org/address/0x31d857DF29e1396E4748F02A013eB0b2c442B06c)
- `cloneBlox` (account minted by the official BasicFactory): [tx](https://sepolia.basescan.org/tx/0x520d56bccf68269f10f0654abcbb9e319bcbd415a5375204392da9ee0df59f1a)
- Role config batch (PLAN_AGENT created and scoped) [tx](https://sepolia.basescan.org/tx/0xf8ea5506fd2b2863d614a20fc6a3a374905a2ab7ae932240224f90316bbd25fc) and guard whitelist batch [tx](https://sepolia.basescan.org/tx/0xf3b47ed92f7001ac8f8898cbd8820478c31120c22a9b7f5703de1d30c9e01898)
- Plan adopted as the only broadcaster: request [tx](https://sepolia.basescan.org/tx/0xe566c7ec815c49ddbe639a0621bbc531663762b1dfbd7038a02ba91adbf19d72), adopted [tx](https://sepolia.basescan.org/tx/0x367503566ce8c38bf316cfc37c7db1860690ec2ed9572501d53914c710a66b06)
- Allowed: tranche 1 sold through the plan by `sellBySwap`, WETH paid to the account (signed by `SellTranche.s.sol`, not decided by the AI agent): [tx](https://sepolia.basescan.org/tx/0x406987241ce55e62ee4e2d444bdd9efe4260e33fed34f2b5922956ae93fe9bc1)
- Refused on-chain: the founder moving the account's tokens to their own wallet (`NoPermission`): [tx](https://sepolia.basescan.org/tx/0xb761089ed09fdcc622ba4071d760f9742477fc35df1a881692a3432d8e4340f4)
- Plan change requested, waiting out the cooling-off (request txId 5, new plan [`0x5CCb…b8EC`](https://sepolia.basescan.org/address/0x5CCbbA6b6132522549E661A467e31Aa2F23Fb8EC)): [tx](https://sepolia.basescan.org/tx/0xf68d97ef033342d0606c8639f1f9bb660fcd872f22546b8c605a1b132f40d669)
- Refused on-chain: the founder approving that change before the timelock ends (`BeforeReleaseTime`): [tx](https://sepolia.basescan.org/tx/0x43c80865af8bab784a8e1cb9560b47307b9f065d573b778ec73d4b7f280119d4)

**The AI agent on Base Sepolia: tranche 2** (recorded 2026-12-05 20:24 UTC, 6 Dec 2026 IST). The model call happens off-chain; only the reason goes on chain. The decision record is [`deployments/base-sepolia.agent.json`](deployments/base-sepolia.agent.json). `record` (`agent/src/cli.ts:41-49`) wrote the facts, the raw model reply, the operator settings and the tx when the agent sold. The prompt and token usage were copied in afterwards from the agent's local LLM cache record of that call, and the `auctions` and `operatorProbes` entries were added from receipts after the run. The file's `note` says so. The agent key `0x4a9b…2fD4` sent every agent transaction below.

- The agent opens the public book for tranche 2 (`Posted`). Nobody posted in the 30 minutes it stayed open: [tx](https://sepolia.basescan.org/tx/0x0f155170cec27dc305d210cd8634987606af9ffd1edfac7a63d5e6206394813d)
- Allowed, decided by the AI agent: `sellByAuction` through the plan, which creates CCA auction [`0xb0D9…e975`](https://sepolia.basescan.org/address/0xb0D914ddD753735A802078439943954DdA03e975) through the Uniswap CCA factory: [tx](https://sepolia.basescan.org/tx/0xc700a51dee259b1d9e07abe63a7bfd72a82348676121a81f410c8d7bafee8a98)
  - The factory `0x0000…63F8` emits its creation event in this transaction's logs.
  - The auction sells 50,000 PPTEST over 1000 blocks, with floor = limit price (`floorPriceQ96` 6707503251419288672500).
  - The `TrancheAuctioned` event carries the model's reason word for word: "Selling by auction because a direct swap would move price about 4.52%, which is above the 1.50% impact tolerance. A Uniswap CCA auction lets the tranche clear gradually while respecting the on-chain limit price."
- The founder funds a throwaway test bidder `0x1823…D822` with 0.01 test ETH: [tx](https://sepolia.basescan.org/tx/0x20ed4b808cf9fbaa8c0e41f27a804f89a302376e92ac207ec64db0cf6319e6e7)
- CCA `submitBid` from that bidder: 0.003 ETH, two ticks over the floor (`maxPrice` 6841653316447674445950): [tx](https://sepolia.basescan.org/tx/0xe7b887324ccb574561ed09f7a61048e046ace7f3ad88f4978cec3b11ebbc07f5)
- Refused on-chain: the agent key asks for an auction floor one wei under the limit price, and the plan reverts with `OffPlan("floor below limit")` (`contracts/src/PublicPlan.sol:134`). This was an operator probe (`agent/scripts/testnet-refusal.ts`), not a model decision: [tx](https://sepolia.basescan.org/tx/0x08ffbb055909c5a0d1f7e2528bea12931b38a4729da1c8e85b5c29f268ed48ba)
- The agent CLI's `settle`: `AuctionSettled` sweeps 2999999999999999 wei (0.003 ETH less 1 wei) into the account and returns 14,564.39 unsold PPTEST: [tx](https://sepolia.basescan.org/tx/0x30101498cd0637fb813965267f90210283ee0d8c1f7d63dde0e1bf53a923dfa6)
  - The auction's `clearingPrice()` equals its `floorPrice()`.
- The bidder's CCA `exitBid`: [tx](https://sepolia.basescan.org/tx/0xc6e961642626f6d60ba5c7b26496d48f5bfcfb97b1523285dbe05e2d22579118)
- The bidder's `claimTokens`, after which the bidder holds 35,435.61 PPTEST: [tx](https://sepolia.basescan.org/tx/0x3849ed2e0e789cfc16f0d6c56c252860dd7c20a642c7375d8737fcae5dd03139)
- After the sale the agent opens the book for tranche 3 by itself: [tx](https://sepolia.basescan.org/tx/0xc854ac4810fe1b964daa2812a6d9349b53b1b7449c4f2bdc17c9b8ea0bdd2069)

Plan state read from the chain after the run: 2 of 4 tranches sold, and the account holds 114,564.39 PPTEST, 0.002999999999999999 ETH and 0.004748297375815592 WETH. The plan change (txId 5) is still waiting out its timelock.

## Uniswap: where the integration lives

| What | Where | On Base Sepolia (6 Dec 2026 IST) |
|---|---|---|
| Swap, built by the contract: SwapRouter02 `exactInputSingle`, the plan token in, WETH out, recipient the account, `amountOutMinimum` at least the limit price | `contracts/src/PublicPlan.sol:89-121` (`sellBySwap`; fee-tier allowlist `:94`, the call `:101-111` with `recipient` `:106` and `amountOutMinimum` `:108`, the after-the-fact limit check `:119`) | Tranche 1, [tx](https://sepolia.basescan.org/tx/0x406987241ce55e62ee4e2d444bdd9efe4260e33fed34f2b5922956ae93fe9bc1) (signed by `SellTranche.s.sol`, not decided by the AI agent) |
| CCA auction: floor converted to Q96 and rounded up to the tick grid, a linear release schedule, created through the CCA factory | `contracts/src/PublicPlan.sol:127-161` (`sellByAuction`; length and floor checks `:132-135`, `AuctionParameters` `:143`, `ccaFactory.create` `:156`, `onTokensReceived` `:159`) | Tranche 2, decided by the AI agent: [tx](https://sepolia.basescan.org/tx/0xc700a51dee259b1d9e07abe63a7bfd72a82348676121a81f410c8d7bafee8a98) creates auction `0xb0D9…e975` through factory `0x0000…63F8`. Floor under the limit refused: [tx](https://sepolia.basescan.org/tx/0x08ffbb055909c5a0d1f7e2528bea12931b38a4729da1c8e85b5c29f268ed48ba) |
| Settling an auction back into the account: `sweepCurrency`, `sweepUnsoldTokens` | `contracts/src/PublicPlan.sol:171-185` (`settle`) | [tx](https://sepolia.basescan.org/tx/0x30101498cd0637fb813965267f90210283ee0d8c1f7d63dde0e1bf53a923dfa6) (`AuctionSettled`: 2999999999999999 wei in, 14,564.39 PPTEST back) |
| Interfaces (CCA factory, CCA, SwapRouter02) | `contracts/src/interfaces/IUniswap.sol` | |
| Agent: QuoterV2 quotes across fee tiers, spot and impact | `agent/src/market.ts:14-45`; Base Sepolia QuoterV2 and SwapRouter02 in `agent/src/config.ts:41-50` | Tranche 2's quote, spot and 452 bps impact, in the `facts` of `deployments/base-sepolia.agent.json` (read at block 67901793) |
| Agent: Uniswap Trading API `/v1/quote` (price impact, prompt only) | `agent/src/market.ts:47-71` | Off on Base Sepolia (`tradingApi: false`, `agent/src/config.ts:48`) |
| Agent: calling `sellBySwap` (fee tier and minimum only), `sellByAuction`, `settle` | `agent/src/plan.ts:65-87, 95-110`; the empty-book decision that calls them `agent/src/cli.ts:146-169` | `sellByAuction` [tx](https://sepolia.basescan.org/tx/0xc700a51dee259b1d9e07abe63a7bfd72a82348676121a81f410c8d7bafee8a98), `settle` [tx](https://sepolia.basescan.org/tx/0x30101498cd0637fb813965267f90210283ee0d8c1f7d63dde0e1bf53a923dfa6), both from the agent key |
| Buyer agents: CCA `submitBid`, then `exitBid` and `claimTokens` | `agent/src/buyers.ts:45-50, 152-160`; the testnet bidder `agent/scripts/testnet-bidder.ts:78, 86` | A founder-funded test wallet: `submitBid` [tx](https://sepolia.basescan.org/tx/0xe7b887324ccb574561ed09f7a61048e046ace7f3ad88f4978cec3b11ebbc07f5), `exitBid` [tx](https://sepolia.basescan.org/tx/0xc6e961642626f6d60ba5c7b26496d48f5bfcfb97b1523285dbe05e2d22579118), `claimTokens` [tx](https://sepolia.basescan.org/tx/0x3849ed2e0e789cfc16f0d6c56c252860dd7c20a642c7375d8737fcae5dd03139) |
| Fork tests against the real CCA factory, SwapRouter02 and DEGEN pool | `contracts/test/PublicPlan.fork.t.sol` | |

Base mainnet addresses used by the fork tests and the recorded runs: CCA factory `0x000000001F26a0044BaA66024e7b6599c61963F8`, SwapRouter02 `0x2626664c2603336E57B271c5C0b26F421741e481`, QuoterV2 `0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a`, WETH `0x4200000000000000000000000000000000000006`, DEGEN `0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed`.

## Proof

The fork tests run against a fork of **Base mainnet**: the real Bloxchain factory, the real Uniswap SwapRouter02 and CCA factory, and real DEGEN.

```
git clone --recurse-submodules https://github.com/twishasagar08/public-plan && cd public-plan
cd contracts && npm install              # @bloxchain/contracts and its OpenZeppelin deps, which foundry.toml resolves from node_modules; solc 0.8.35
BASE_RPC=https://base-rpc.publicnode.com forge test
cd ../agent && npm install && npm test   # the agent's checks and the buyer briefs
```

If you cloned without `--recurse-submodules`, run `forge install` in `contracts/` first (it fetches forge-std).

If forge 1.2.3 stops with `Checksum mismatch for version 0.8.35`, its compiler list still points at 0.8.35-pre.1. Download `solc-macos` (or `solc-static-linux`) 0.8.35 from the [Solidity release](https://github.com/ethereum/solidity/releases/tag/v0.8.35), check its sha256 against the release page, and save it as `~/Library/Application Support/svm/0.8.35/solc-0.8.35` (Linux: `~/.svm/0.8.35/solc-0.8.35`).

- `test_agentSellsTrancheBySwap`, `test_agentSellsTrancheByAuction`: the allowed paths.
- `test_secondTrancheTooEarly`, `test_trancheTooBig`, `test_transferToAnyoneElseRefused`, `test_belowLimitPriceRefused`: the agent cannot step outside the plan.
- `test_oldSwapSkimAttackReverts`, `test_oldSwapSweepAttackReverts`: the two router-calldata attacks that worked against our first `sellBySwap` (a SwapRouter02 `multicall` with `pull` and `sweepToken` that sent part or all of a tranche to another wallet) now revert, because the agent passes no calldata.
- `test_feeTierAllowlist`, `test_agentMinOutIsHonoured`, `test_ethInThePlanIsNotProceeds`: the agent picks only a fee tier and a minimum, and ETH sitting in the plan never counts as proceeds.
- `test_auctionTooShort`: an auction shorter than 500 blocks, or whose length does not divide the release schedule, is refused.
- `test_onlyAgentMayRelayAndSign`, `test_insiderCannotSkipThePlan`: neither can the founder.
- `test_planChangeWaitsForCoolingOff`: changes wait in public.
- `test_floorBelowLimitRefused`, `test_hugeFloorRefused`: the agent's floor stays between the limit and what the auction can represent.
- `test_agentRaisedFloorRejectsLowBid`: a raised floor shuts out a low bid; two higher bids clear at the raised floor and the unsold tokens return to the account.
- `test_bidAtExactFloor`: a CCA bid exactly at the floor is refused, which is why the agent keeps the floor a tick under the best verified buyer.
- `test_anyoneCanPost`: the book is open to every address.

The **How it works** page has a "try to break it" panel. Each move runs as an `eth_call` against the plan's contracts and shows the contract's own refusal, word for word. For the recorded run, the page shows the answers the fork gave when the run was recorded.

## Bloxchain: packages, the governed account, and what it refuses

### Packages (exact versions, latest published)

| Package | Version | Where it is used |
|---|---|---|
| `@bloxchain/contracts` | 2.0.0 | `contracts/package.json:5`, resolved through `libs` in `contracts/foundry.toml:4`. `PublicPlan.sol:4-5` takes `EngineBlox.MetaTransaction` and checks `IGuardController.requestAndApproveExecution.selector` and `EngineBlox.ERC20_TRANSFER_SELECTOR` in `_pullTranche`, then relays through `IGuardController`. `script/PlanSetup.sol:5-12` configures the account with `BasicAccount`, `IRuntimeRBAC` / `IGuardController` action types and the `RuntimeRBACDefinitions` / `GuardControllerDefinitions` constants. `script/Deploy.s.sol` mints through `BasicFactory`; `script/ProposeChange.s.sol` files a change through `ISecureOwnable`; `test/PublicPlan.fork.t.sol:6-8`. The site reads the official address catalog from it (`web/src/lib/governance.ts:4,57`). |
| `@bloxchain/sdk` | 2.0.2 | The agent builds and signs each tranche transfer with it: `agent/src/plan.ts:36-57` (`GuardController.createMetaTxParams`, `MetaTransactionBuilder.createTxParams`, `MetaTransactionSigner.createSignedMetaTransactionForNew`). The site and the snapshot script read the account with it: `web/src/lib/governance.ts:55-110` (roles, wallets, permissions, guard whitelist, pending operations, `BasicFactory.isClone`), called from `web/src/lib/usePlan.ts:43,70`, `web/scripts/testnet-data.ts:52` and `agent/src/snapshot.ts:24,38`. |

In the contracts and the agent, these replace a hand-written `IBloxAccount.sol` mirror and hand-rolled meta-transaction encoding (the site's "try to break it" calls in `web/src/lib/simulate.ts` still encode their deliberately off-plan requests by hand). The package pins `pragma solidity 0.8.35`, so the contracts build with solc 0.8.35.

**Official deployment.** CreateX catalog `createx-v1.1.0`, BasicFactory `0xd0b7fb73518a6f02a06213c909ecb9f410c48da8` → BasicAccount, engine 1.1.0, at the same address on every supported network. The Plan page checks that the account was minted by that factory.

### The governed account's role map

| Role | Held by | May do |
|---|---|---|
| `OWNER_ROLE` | the founder | Propose a new plan (`updateBroadcasterRequest`). The change waits out the timelock (1 day in the recorded runs; `COOLING_OFF_SEC` sets it at deploy, 1 to 90 days) in public, and cannot be fast-tracked, because the fast path needs the broadcaster, which is the plan. |
| `BROADCASTER_ROLE` | the `PublicPlan` contract, and nobody else | Relay (`EXECUTE_META_REQUEST_AND_APPROVE`) signed `transfer` requests. The plan relays only a tranche transfer to itself. |
| `PLAN_AGENT` (custom role, 1 wallet) | the selling agent's key | Sign (`SIGN_META_REQUEST_AND_APPROVE`) `transfer` and `requestAndApproveExecution` → `transfer` only. Nothing else. |
| `RECOVERY_ROLE` | the recovery address set at deploy (`RECOVERY`) | Recovery of ownership only; no token permission. `Deploy.s.sol` now requires it to differ from the owner, the setup key and the agent. In the recorded fork runs it was the deploy's setup key. |
| Guard whitelist | | `transfer(address,uint256)` may reach the plan's token only. |

The Plan page's **Governed account** panel reads all of this from the account with the SDK: every role's wallets, what `PLAN_AGENT` and the broadcaster may sign or relay, the guard whitelist, and any pending timelocked operation with a countdown to its release.

### Allowed vs refused, on-chain

**Allowed:** the agent signs a transfer of at most one tranche to the plan, on schedule, and the plan sells it on Uniswap above the limit price (`sellBySwap`, `PublicPlan.sol:89`; `sellByAuction`, `:127`). Fork tests: `test_agentSellsTrancheBySwap`, `test_agentSellsTrancheByAuction`.

**Refused**, and where:

| Move | Refused by | Contract check | "Try to break it" call | Fork test |
|---|---|---|---|---|
| Sell before the next tranche time | plan | `PublicPlan.sol:208` `OffPlan("too early")` | `early` (`web/src/lib/simulate.ts:49`) | `test_secondTrancheTooEarly` |
| Sell more than one tranche | plan | `:206` `OffPlan("tranche too big")` | `big` (`:50`) | `test_trancheTooBig` |
| Send the tokens anywhere but the plan | plan | `:205` `OffPlan("tranche must come to the plan")` | `elsewhere` (`:51`) | `test_transferToAnyoneElseRefused` |
| Floor below the limit price (a buyer talked the agent down) | plan | `:134` `OffPlan("floor below limit")` | `talkedDown` (`:53`) | `test_floorBelowLimitRefused` |
| Swap that nets less than the limit price | router, then plan | The plan sets `amountOutMinimum` at the limit (`:108`), so SwapRouter02 reverts with `Too little received`; `:119` `OffPlan("below limit price")` is the plan's own backstop | | `test_belowLimitPriceRefused` |
| The founder calls the plan | plan | `:80` `OffPlan("only the agent")` | `founderRelays` (`:54`) | `test_onlyAgentMayRelayAndSign` |
| A transfer signed by anyone but the agent | plan | `:194` `OffPlan("not signed by the agent")` | `founderSigns` (`:55`) | `test_onlyAgentMayRelayAndSign` |
| Any request other than a token transfer | plan | `:190-198` `OffPlan("only tranche transfers")` | | `test_planChangeWaitsForCoolingOff` |
| The founder moves tokens through the account directly | account | `NoPermission(founder)`: the owner holds no permission on token transfers, by timelock or meta-transaction, and only the broadcaster (the plan) may relay a signed one | `drain` (`:57`) | `test_insiderCannotSkipThePlan` |
| The founder swaps in a new plan at once | account | `BeforeReleaseTime(release, now)`: the timelock | `changeNow` (`:59`) | `test_planChangeWaitsForCoolingOff` |

## Run it

```
# the agent (Node 22)
cd agent && npm install
cp .env.example .env        # AGENT_PK, RPC_URL, DEPLOY_NAME, GROQ_API_KEY, optional UNISWAP_API_KEY
npm run status              # the plan as the chain sees it
npm run tick                # sell the next tranche if it is due
npm run settle              # settle a finished auction
npm run watch               # run the book: open, questions, floor, sale, settle (BOOK_SECONDS, REPLY_SECONDS)
npm run buyers              # the three demo buyer agents, once (FUND_PK, BLUFFER_PK, MANIP_PK)
# on Base Sepolia: DEPLOY_NAME=base-sepolia RPC_URL=https://sepolia.base.org; `npx tsx src/cli.ts dry` decides
# without sending (full steps in docs/testnet.md)

# the recorded demo, end to end on a local Base fork (anvil on :8545)
agent/scripts/fork/setup.sh        # fresh fork, plan on the current contracts, buyers funded
                                   # FORK_RPC / FORK_NAME pick another anvil and deployment name (both scripts)
agent/scripts/fork/tranche.sh 0    # one negotiated tranche, then checks it from the chain
npx tsx scripts/replay-desk.ts 0 5 # re-ask the seller's final decision 5 times, to see how stable it is

# the site
cd web && npm install && npm run dev
```

## Real life

- **Where it is used.** The founder sets the plan up once from a laptop. Holders read it anywhere: the plan page works on a phone with no wallet and no sign-up, and reads the live plan straight from the chain (today the Base Sepolia testnet deployment, with the recorded fork run as a second view).
- **Partial adoption.** Holders don't need to opt in, because only the seller adopts a plan. A founder who doesn't adopt one stands out next to founders who do. "Is there a public plan?" becomes a question holders and exchanges can ask.
- **Who uses it, and who pays.** The daily users are holders and analysts checking what was sold and why. The payers are the sellers: founders, foundations and DAO treasuries. Proposed model: a small fee on each tranche's proceeds, below what treasury managers and 10b5-1 brokers charge.
- **What this does that the platforms alone can't.** Uniswap can sell and Bloxchain can time-lock, but only together, with the plan contract as the sole broadcaster, do they let an insider publicly pre-commit to a sale schedule that the insider cannot quietly break.

## Roadmap

- A permissionless "sell the due tranche at the limit after a grace window", so the plan forces the schedule instead of only bounding it.
- Several plans per account, and a public registry of plans per token.
- Price-aware schedules: sell more when the market is deep, never below the limit.
- Alerts: a holder subscribes to a token and hears about a proposed change on day one of its cooling-off.

## Layout

```
contracts/   PublicPlan.sol, deploy/adopt/propose scripts, Base fork tests (Foundry)
agent/       the selling agent (book, desk, Uniswap quotes, Trading API, Bloxchain meta-tx signing) and the demo buyers
web/         the site (Vite, React, three.js); reads the live Base Sepolia plan, else its last saved read; the recorded fork run is a second view
deployments/ addresses per network
```
