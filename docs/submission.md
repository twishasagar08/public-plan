# ETHGlobal Agentic Markets: submission text (Public Plan)

Draft for the project form. Numbers come from the README's recorded run; update them if a mainnet run adds new ones.

**Project name:** Public Plan

**Short description (≤100 chars):**
A founder's token sale on a public clock: AI agents bargain in an on-chain book, contracts enforce the plan.

**Description:**
When a token falls, holders blame the team, and a founder who sells has no way to prove the sale was planned.
Public companies solved this with the 10b5-1 plan: an insider fixes the sale schedule in advance, and any change
waits out a cooling-off period. Public Plan does the same on-chain. The founder writes the plan once (tranches,
spacing, lowest price), and the tokens sit in a Bloxchain account whose only broadcaster is the plan contract.

Before each tranche, buyer agents post offers in a public on-chain order book. The selling agent reads every
bidder's wallet first (ETH and WETH held against the offer, wallet age, money sent by the founder), asks each
doubtful bidder one public question, and then picks the venue and price: a Uniswap swap, or a Uniswap CCA auction
with a floor it sets. It publishes its reason on-chain next to what fixed rules would have done. The contract
refuses anything off-plan: a floor below the limit, an early tranche, a bigger amount, even the founder.

In our recorded run on a Base fork (real DEGEN pool, about 7% swap impact), fixed rules would have auctioned
at the limit, 0.314 ETH per 1M tokens. The agent questioned a bluffer whose wallet could not back its claim,
ignored a manipulator's prompt injection, and set the floor at 0.362: 1.15x the limit, the same answer 5 of 5 times.

**How it's made:**
- Contracts (Solidity, Foundry): `PublicPlan.sol` is the only broadcaster of a Bloxchain BasicAccount. It relays
  one agent-signed request type (transfer one tranche to itself, on schedule), sells it, and returns every wei
  to the account. Changing the plan uses Bloxchain's timelocked broadcaster change, so the cooling-off is public.
- Uniswap: v3 pool spot and QuoterV2 quotes across fee tiers, the Uniswap Trading API as a second impact
  estimate, swaps through SwapRouter02 with a minimum output at the limit (the contract also accepts the
  Universal Router via Permit2), and Continuous Clearing Auctions (CCA) for heavy-impact tranches, settled back
  into the account. FEEDBACK.md lists what we hit (exact-floor bids refused,
  Q96 tick grid, partial-fill exits).
- Agent (TypeScript, viem): a two-round negotiation loop with tools (quote, whatif, ask, final). The model only
  proposes; code validates every number (venue, length, floor vs limit, floor vs swap, a credible bidder must be
  able to bid) and sends refusals back with the reason. Founder-funded wallets never justify a floor.
- Buyer agents: three self-play personas (Fund, Bluffer, Manipulator) whose words come from a model and whose
  numbers come from fixed briefs in code, disclosed on the site.
- Site: Vite + React, reads the chain (or the recorded run) and shows each book, the "said vs actually bid" table,
  the floors and the reasons. "Try to break it" sends real eth_calls that the contracts refuse.
- Tests: 17 agent tests, Foundry fork tests, a fork rehearsal shaped like mainnet, and a 24-check browser e2e.

**Prize tracks:** Uniswap Foundation, Bloxchain

**Links:**
- Live demo: https://public-plan.vercel.app
- Code: https://github.com/twishasagar08/public-plan
- Uniswap feedback: https://github.com/twishasagar08/public-plan/blob/main/FEEDBACK.md
