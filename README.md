# Public Plan

**A founder's token sale on a public clock.** The founder writes the plan once: how many tranches, how far apart and the lowest price. The tokens then sit in a Bloxchain account whose only way out is that plan. An AI agent sells each tranche on Uniswap when its hour comes, choosing a swap or a CCA auction, and publishes its reason on-chain. Any other move is refused by the contracts, including one by the founder. Changing the plan is possible, but it waits out a public cooling-off first.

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
| **Selling agent** (`agent/`) | Quotes the whole tranche on Uniswap, asks the Uniswap Trading API for the price impact, and asks a language model to pick within what the plan allows. It can sign tranche transfers and nothing else. |
| **Uniswap** | With small impact, the tranche sells as one swap with a minimum output at the limit price. With heavy impact, it goes to a Continuous Clearing Auction whose floor is the limit price, and the auction settles back into the account. |

What the plan contract checks, in order, before anything moves:
1. The signer is the agent.
2. The request is a transfer of the plan's token.
3. The recipient is the plan contract itself.
4. The amount is at most one tranche.
5. The plan is not finished.
6. The next tranche time has passed.

The limit price is checked on the way out too. After a swap, the plan measures the ETH that came back into the account and reverts if the price was below the limit. An auction's floor price is the limit price.

**The accidental part:** Bloxchain's timelock was built to delay admin changes. Here it serves as the legal cooling-off. The only way to change the plan is to replace the broadcaster, and Bloxchain allows that only after the timelock expires. The founder can propose a new plan at any time, but holders see it on the page for a full day before it can act.

## Proof

Nine fork tests run against **Base mainnet itself**: the real Bloxchain factory, the real Uniswap routers and CCA factory, and real DEGEN:

```
cd contracts
BASE_RPC=https://base-rpc.publicnode.com forge test
cd ../agent && npm install && npm test   # 5 tests for the agent's choices
```

- `test_agentSellsTrancheBySwap`, `test_agentSellsTrancheByAuction`: the allowed paths.
- `test_secondTrancheTooEarly`, `test_trancheTooBig`, `test_transferToAnyoneElseRefused`, `test_belowLimitPriceRefused`: the agent cannot step outside the plan.
- `test_onlyAgentMayRelayAndSign`, `test_insiderCannotSkipThePlan`: neither can the founder.
- `test_planChangeWaitsForCoolingOff`: changes wait in public.

The **How it works** page has a "try to break it" panel. Each move runs as an `eth_call` against the deployed contracts and shows the contract's own refusal, word for word.

## Run it

```
# the agent (Node 22)
cd agent && npm install
cp .env.example .env        # AGENT_PK, RPC_URL, DEPLOY_NAME, GROQ_API_KEY, optional UNISWAP_API_KEY
npm run status              # the plan as the chain sees it
npm run tick                # sell the next tranche if it is due
npm run settle              # settle a finished auction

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
agent/       the selling agent: Uniswap quotes, Trading API, model choice, Bloxchain meta-tx signing
web/         the site (Vite, React, three.js); reads plans from Base, with a recorded fork run as fallback
deployments/ addresses per network
```
