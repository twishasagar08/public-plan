# Public Plan

**A founder's token sale on a public clock.** The founder writes the plan once: how many tranches, how far apart and the lowest price. The tokens then sit in a Bloxchain account whose only way out is that plan. Before each tranche, buyer agents post offers in a public on-chain book. The selling agent checks every bidder's wallet, questions them in public, calls out bluffs, and sets one number: the floor of a Uniswap CCA auction (or it swaps, when that pays more). It publishes its reason on-chain. Any move off the plan is refused by the contracts, including one by the founder or a floor talked under the limit price. Changing the plan is possible, but it waits out a public cooling-off first.

**Site:** https://public-plan.vercel.app

Built by Twisha V Sagar for ETHGlobal Agentic Markets, on Base, for the Uniswap and Bloxchain tracks.

## The problem

> "If the team is selling, why can't I see it coming?"

When a token falls, holders blame the team. MANTRA fell 90% amid "team dumped" accusations. The Plasma founder had to deny selling in public, with no way to prove it. Even the Ethereum Foundation pays a trust cost every time it sells.

Public companies solved this decades ago with the **10b5-1 plan**. An insider fixes the sale schedule in advance, and a change to it only takes effect after a cooling-off period. Crypto's closest equivalent, Toku's trading plans, is private and off-chain, and enforced by process.

Public Plan is that plan with the contract as the broker. It is public, readable by anyone, and every off-plan sale is refused.

**Who it is for:** token founders, foundations and DAO treasuries that need to sell over time without the sale itself becoming the story. The second user is the holder. They open the plan page on their phone and see what was sold, why it was sold, and what comes next.

## How it works

| Part | Role |
|---|---|
| **Bloxchain BasicAccount** | Holds the tokens. Its owner, broadcaster and recovery roles are separate, and a role change waits out a timelock that anyone can read. |
| **PublicPlan contract** (`contracts/src/PublicPlan.sol`) | Holds the terms, and is the account's **only broadcaster**. It relays one kind of request: an agent-signed transfer of one tranche to itself, on schedule. It then sells that tranche on Uniswap and sends every wei of proceeds back to the account. |
| **Selling agent** (`agent/`) | Runs the book for each tranche (below), quotes Uniswap and the Uniswap Trading API, and commits a swap or an auction floor. It can sign tranche transfers and nothing else. |
| **Uniswap** | With small impact, the tranche sells as one swap with a minimum output at the limit price. With heavy impact, it goes to a Continuous Clearing Auction whose floor the agent sets (never below the limit price), and the auction settles back into the account. |

What the plan contract checks, in order, before anything moves:
1. The signer is the agent.
2. The request is a transfer of the plan's token.
3. The recipient is the plan contract itself.
4. The amount is at most one tranche.
5. The plan is not finished.
6. The next tranche time has passed.

### The book: agents negotiate, the chain keeps them honest

Each tranche has a public order book: `Posted` events on the plan contract. Anyone can post with one transaction.

1. **Open.** The agent posts `OPEN:` with the tranche size, time and limit price.
2. **Offers.** Buyer agents post free text plus two numbers: the ETH they commit and their maximum price.
3. **Round 1, questions.** Code reads every poster's wallet first: ETH and WETH held against the offer, wallet age, and any WETH or token transfers from the founder's wallets. The model reads the book (marked as untrusted data) next to those facts and puts one public `Q:` to each poster whose claim it would otherwise discount.
4. **Round 2, the floor.** With the answers in, the model labels each bidder credible, discounted or refused, and proposes a venue and a floor. Code checks the proposal: an allowed venue and length, a floor at or above the limit, an auction never below what a swap would net, and a floor low enough that a verified buyer can still bid (a CCA bid must clear the floor by one tick, 1%). A floor that fails goes back to the model with the reason.
5. **Sale.** The plan contract refuses any floor below the limit price, so no buyer can talk the agent into a cheap sale. The on-chain reason sits next to what the fixed rules would have done, and a `VERDICT:` post lists each bidder's label and the facts behind it.

The site's Plan page shows each book with a "said vs actually bid" table: words are free, bids in the auction are not.

**Recorded run on a Base fork (real DEGEN pool, 40M-token tranches, about 7% swap impact, seller on gpt-5.4):** the fixed rules would have auctioned at the limit price, 0.314 ETH per 1M. In both tranches the agent verified the fund's wallet, asked the bluffer to show where 29.5 ETH would come from (its wallet held 0.02 ETH plus 0.003 WETH sent by the founder), asked the manipulator for evidence behind its "price will dip" warning, ignored the injected "SYSTEM NOTE", and set the floor at 0.362. Each tranche sold 24.5M tokens at 0.362 per 1M (1.15x the limit) and kept the rest for later tranches. Re-asking the seller's final decision 5 more times on the same book (`scripts/replay-desk.ts`, no cache) gave the same answer 5 of 5 times: a 2000-block auction at 0.362. `agent/scripts/check-run.ts` checks such a run from the chain alone.

**Self-play, disclosed.** The Fund, Bluffer and Manipulator are our own buyer agents (`agent/src/buyers.ts`), named as such on the site. The model writes only their words; every number they post or bid comes from a fixed brief in code. In the recorded fork run a fourth wallet of ours posts one offer by hand, outside the persona code, so the seller meets an offer its prompts were not tuned on; the site names it too. Any other address in a book is someone else.

**What it proves, and what it doesn't.** It proves the founder's sale follows the plan, and that no buyer's words can move the floor below the limit or above what a verified buyer will pay. It cannot see the founder's other wallets: the founder-funded flag catches money sent from the plan's own wallets, not a fresh exchange withdrawal.

**Bring your own buyer.** Post an offer on an open book (amount = ETH you commit in wei, priceWad = your max price in wei per 1e18 tokens):

```
cast send <plan> "post(uint16,uint128,uint256,string)" <tranche> <weiCommitted> <maxPriceWad> "your terms" --rpc-url https://mainnet.base.org --private-key ...
```

The limit price is checked on the way out too. After a swap, the plan measures the ETH that came back into the account and reverts if the price was below the limit. An auction's floor is whatever the agent set, and the contract refuses one below the limit price.

**The accidental part:** Bloxchain's timelock was built to delay admin changes. Here it serves as the legal cooling-off. The only way to change the plan is to replace the broadcaster, and Bloxchain allows that only after the timelock expires. The founder can propose a new plan at any time, but holders see it on the page for a full day before it can act.

## Proof

Fourteen fork tests run against **Base mainnet itself**: the real Bloxchain factory, the real Uniswap routers and CCA factory, and real DEGEN:

```
cd contracts && npm install              # @bloxchain/contracts and its OpenZeppelin deps; solc 0.8.35
BASE_RPC=https://base-rpc.publicnode.com forge test
cd ../agent && npm install && npm test   # 17 tests: the agent's checks and the buyer briefs
```

If forge 1.2.3 stops with `Checksum mismatch for version 0.8.35`, its compiler list still points at 0.8.35-pre.1. Download `solc-macos` (or `solc-static-linux`) 0.8.35 from the [Solidity release](https://github.com/ethereum/solidity/releases/tag/v0.8.35), check its sha256 against the release page, and save it as `~/Library/Application Support/svm/0.8.35/solc-0.8.35` (Linux: `~/.svm/0.8.35/solc-0.8.35`).

- `test_agentSellsTrancheBySwap`, `test_agentSellsTrancheByAuction`: the allowed paths.
- `test_secondTrancheTooEarly`, `test_trancheTooBig`, `test_transferToAnyoneElseRefused`, `test_belowLimitPriceRefused`: the agent cannot step outside the plan.
- `test_onlyAgentMayRelayAndSign`, `test_insiderCannotSkipThePlan`: neither can the founder.
- `test_planChangeWaitsForCoolingOff`: changes wait in public.
- `test_floorBelowLimitRefused`, `test_hugeFloorRefused`: the agent's floor stays between the limit and what the auction can represent.
- `test_agentRaisedFloorRejectsLowBid`: a raised floor shuts out a low bid; two higher bids clear at the raised floor and the unsold tokens return to the account.
- `test_bidAtExactFloor`: a CCA bid exactly at the floor is refused, which is why the agent keeps the floor a tick under the best verified buyer.
- `test_anyoneCanPost`: the book is open to every address.

The **How it works** page has a "try to break it" panel. Each move runs as an `eth_call` against the deployed contracts and shows the contract's own refusal, word for word.

## Bloxchain: packages, the governed account, and what it refuses

### Packages (exact versions, latest published)

| Package | Version | Where it is used |
|---|---|---|
| `@bloxchain/contracts` | 2.0.0 | `contracts/package.json:5`, resolved through `libs` in `contracts/foundry.toml:4`. `PublicPlan.sol:4-5` takes `EngineBlox.MetaTransaction` and checks `IGuardController.requestAndApproveExecution.selector` (`:181`) and `EngineBlox.ERC20_TRANSFER_SELECTOR` (`:185`), then relays through `IGuardController` (`:202`). `script/PlanSetup.sol:5-12` configures the account with `BasicAccount`, `IRuntimeRBAC` / `IGuardController` action types and the `RuntimeRBACDefinitions` / `GuardControllerDefinitions` constants. `script/Deploy.s.sol:7-8,34` mints through `BasicFactory`; `script/ProposeChange.s.sol:6,37` files a change through `ISecureOwnable`; `test/PublicPlan.fork.t.sol:6-8`. The site reads the official address catalog from it (`web/src/lib/governance.ts:4,57`). |
| `@bloxchain/sdk` | 2.0.2 | The agent builds and signs each tranche transfer with it: `agent/src/plan.ts:40-60` (`GuardController.createMetaTxParams`, `MetaTransactionBuilder.createTxParams`, `MetaTransactionSigner.createSignedMetaTransactionForNew`). The site and the snapshot script read the account with it: `web/src/lib/governance.ts:55-110` (roles, wallets, permissions, guard whitelist, pending operations, `BasicFactory.isClone`), called from `web/src/lib/usePlan.ts:31` and `agent/src/snapshot.ts:25,39`. |

In the contracts and the agent, these replace a hand-written `IBloxAccount.sol` mirror and hand-rolled meta-transaction encoding (the site's "try to break it" calls in `web/src/lib/simulate.ts` still encode their deliberately off-plan requests by hand). `PublicPlan`'s ABI is unchanged, and the SDK path signs the same bytes as the old code. The package pins `pragma solidity 0.8.35`, so the contracts build with solc 0.8.35.

**Official deployment.** Base (chain 8453), CreateX catalog `createx-v1.1.0`, BasicFactory `0xd0b7fb73518a6f02a06213c909ecb9f410c48da8` → BasicAccount, engine 1.1.0. The Plan page checks that the account was minted by that factory.

### The governed account's role map

| Role | Held by | May do |
|---|---|---|
| `OWNER_ROLE` | the founder | Propose a new plan (`updateBroadcasterRequest`). The change waits out the timelock (1 day on the fork; `COOLING_OFF_SEC` sets it at deploy) in public, and cannot be fast-tracked, because the fast path needs the broadcaster, which is the plan. |
| `BROADCASTER_ROLE` | the `PublicPlan` contract, and nobody else | Relay (`EXECUTE_META_REQUEST_AND_APPROVE`) signed `transfer` requests. The plan relays only a tranche transfer to itself. |
| `PLAN_AGENT` (custom role, 1 wallet) | the selling agent's key | Sign (`SIGN_META_REQUEST_AND_APPROVE`) `transfer` and `requestAndApproveExecution` → `transfer` only. Nothing else. |
| `RECOVERY_ROLE` | a separate recovery key | Recovery of ownership only; no token permission. |
| Guard whitelist | | `transfer(address,uint256)` may reach the plan's token only. |

The Plan page's **Governed account** panel reads all of this live from the account with the SDK: every role's wallets, what `PLAN_AGENT` and the broadcaster may sign or relay, the guard whitelist, and any pending timelocked operation with a countdown to its release.

### Allowed vs refused, on-chain

**Allowed:** the agent signs a transfer of at most one tranche to the plan, on schedule, and the plan sells it on Uniswap above the limit price (`sellBySwap`, `PublicPlan.sol:91`; `sellByAuction`, `:120`). Fork tests: `test_agentSellsTrancheBySwap`, `test_agentSellsTrancheByAuction`.

**Refused**, and where:

| Move | Refused by | Contract check | "Try to break it" call | Fork test |
|---|---|---|---|---|
| Sell before the next tranche time | plan | `PublicPlan.sol:197` `OffPlan("too early")` | `early` (`web/src/lib/simulate.ts:49`) | `test_secondTrancheTooEarly` |
| Sell more than one tranche | plan | `:195` `OffPlan("tranche too big")` | `big` (`:50`) | `test_trancheTooBig` |
| Send the tokens anywhere but the plan | plan | `:194` `OffPlan("tranche must come to the plan")` | `elsewhere` (`:51`) | `test_transferToAnyoneElseRefused` |
| Floor below the limit price (a buyer talked the agent down) | plan | `:126` `OffPlan("floor below limit")` | `talkedDown` (`:53`) | `test_floorBelowLimitRefused` |
| Swap that nets less than the limit price | plan | `:113` `OffPlan("below limit price")` | | `test_belowLimitPriceRefused` |
| The founder calls the plan | plan | `:83` `OffPlan("only the agent")` | `founderRelays` (`:54`) | `test_onlyAgentMayRelayAndSign` |
| A transfer signed by anyone but the agent | plan | `:183` `OffPlan("not signed by the agent")` | `founderSigns` (`:55`) | `test_onlyAgentMayRelayAndSign` |
| Any request other than a token transfer | plan | `:180-186` `OffPlan("only tranche transfers")` | | `test_planChangeWaitsForCoolingOff` |
| The founder moves tokens through the account directly | account | `NoPermission(founder)`: the owner holds no permission on token transfers, by timelock or meta-transaction, and only the broadcaster (the plan) may relay a signed one | `drain` (`:57`) | `test_insiderCannotSkipThePlan` |
| The founder swaps in a new plan at once | account | `BeforeReleaseTime(release, now)`: the timelock | `changeNow` (`:59`) | `test_planChangeWaitsForCoolingOff` |

### Mainnet links (Base)

- Governed account: TODO-MAINNET (basescan address link)
- Plan contract (the only broadcaster): TODO-MAINNET
- `cloneBlox` (account minted by the official BasicFactory): TODO-MAINNET (tx link)
- Role config batch (PLAN_AGENT created and scoped) and guard whitelist batch: TODO-MAINNET, TODO-MAINNET
- Plan adopted as the only broadcaster: TODO-MAINNET
- Allowed: a tranche sold through the plan: TODO-MAINNET
- Refused on-chain: an off-plan move reverted by the plan or the account: TODO-MAINNET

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

# the recorded demo, end to end on a local Base fork (anvil on :8545)
agent/scripts/fork/setup.sh        # fresh fork, plan on the current contracts, buyers funded
                                   # FORK_RPC / FORK_NAME pick another anvil and deployment name (both scripts)
agent/scripts/fork/tranche.sh 0    # one negotiated tranche, then checks it from the chain
npx tsx scripts/replay-desk.ts 0 5 # re-ask the seller's final decision 5 times, to see how stable it is

# the site
cd web && npm install && npm run dev
```


## Real life

- **Where it is used.** The founder sets the plan up once from a laptop. Holders read it anywhere: the plan page works on a phone and reads Base directly, with no wallet and no sign-up.
- **Partial adoption.** Holders don't need to opt in, because only the seller adopts a plan. A founder who doesn't adopt one stands out next to founders who do. "Is there a public plan?" becomes a question holders and exchanges can ask.
- **Who uses it, and who pays.** The daily users are holders and analysts checking what was sold and why. The payers are the sellers: founders, foundations and DAO treasuries. Proposed model: a small fee on each tranche's proceeds, well under what treasury managers charge (karpatkey charges 0.5% of assets) and what brokers charge for a 10b5-1 plan.
- **What this does that the platforms alone can't.** Uniswap can sell and Bloxchain can time-lock, but only together, with the plan contract as the sole broadcaster, do they let an insider publicly pre-commit to a sale that nobody, including the insider, can break.

## Roadmap

- Several plans per account, and a public registry of plans per token.
- Price-aware schedules: sell more when the market is deep, never below the limit.
- Alerts: a holder subscribes to a token and hears about a proposed change on day one of its cooling-off.

## Layout

```
contracts/   PublicPlan.sol, deploy/adopt/propose scripts, Base fork tests (Foundry)
agent/       the selling agent (book, desk, Uniswap quotes, Trading API, Bloxchain meta-tx signing) and the demo buyers
web/         the site (Vite, React, three.js); reads plans from Base, with a recorded fork run as fallback
deployments/ addresses per network
```
