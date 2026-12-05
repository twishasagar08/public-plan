# ETHGlobal Agentic Markets: submission text (Public Plan)

Draft for the project form. Numbers come from the README's "The recorded runs" section, which says which run each one comes from; update them if the testnet run adds new ones.

**Project name:** Public Plan

**Short description (≤100 chars):**
A founder's token sale on a public clock: AI agents bargain in an on-chain book, contracts enforce the plan.

**Description:**
When a token falls, holders blame the team, and a founder who sells has no way to prove the sale was planned.
Public companies solved this with the 10b5-1 plan: an insider fixes the sale schedule in advance, and any change
waits out a cooling-off period. Public Plan does the same on-chain. The founder writes the plan once (tranches,
spacing, lowest price), and the tokens sit in a Bloxchain account whose only broadcaster is the plan contract.

Before each tranche, buyer agents post offers in a public on-chain order book. Code reads every bidder's wallet
first (ETH and WETH held against the offer, transaction count, WETH or token transfers from the founder). The
selling agent asks each doubtful bidder one public question, labels every bidder credible, discounted or refused,
and picks the venue: a Uniswap swap the contract builds itself, or a Uniswap CCA auction with a floor it sets.
Code caps that floor at what the best verified buyer posted, and the contract refuses one below the limit price.
The reason goes on-chain next to what fixed rules would have done. The contracts refuse anything off-plan: a floor
below the limit, an early tranche, a bigger amount, tokens sent anywhere but the sale, and the founder
reaching past the plan.

In our recorded run on a Base mainnet fork (real DEGEN pool, about 7.7% swap impact, so no swap was allowed), the
agent confirmed the one funded buyer's terms, asked a bluffer where its 29.5 ETH would come from (its wallet held
0.02 ETH plus 0.003 WETH from the founder), ignored a manipulator's prompt injection, and ran
2000-block auctions to meet the funded buyer's condition. The floor, 0.362 ETH per 1M tokens, is the code's bound
(the funded buyer's posted max minus 2%); each auction cleared there with that one bid, our own self-play Fund
agent. Per token sold, that is about 6% above what a whole-tranche swap would have netted. On a later fork run,
re-asking the seller 5 times gave the same decision each time, a floor at that run's code bound (0.3641).

Known limits, stated in the README: the agent key decides timing and venue within the plan's bounds; the plan
bounds selling but does not force it; the limit price is a floor, not a market price, so an insider could still be
the buyer at the limit; proceeds stay in the account, with no withdraw path built yet (getting them out would need a timelocked broadcaster change first); the
founder-funding check misses plain ETH sends; the Uniswap Trading API's price impact only informs the model's prompt.

**How it's made:**
- Contracts (Solidity, Foundry): `PublicPlan.sol` is the only broadcaster of a Bloxchain BasicAccount. It relays
  one agent-signed request type (transfer one tranche to itself, on schedule), sells it, and returns the proceeds
  and unsold tokens to the account. Changing the plan uses Bloxchain's timelocked broadcaster change, so the
  cooling-off is public.
- Uniswap: v3 QuoterV2 quotes across fee tiers, the Uniswap Trading API `/v1/quote` as a second impact figure for
  the model, a SwapRouter02 `exactInputSingle` that the contract builds itself (recipient the account, minimum
  output at the limit; the agent picks only the fee tier), and Continuous Clearing Auctions (CCA) for heavy-impact
  tranches, settled back into the account. FEEDBACK.md lists what we hit (relaying router calldata is unsafe,
  exact-floor bids refused, Q96 tick grid, partial-fill exits).
- Agent (TypeScript, viem): a two-round negotiation loop with tools (quote, whatif, ask, final). The model only
  proposes; code validates every number (venue, length, floor vs limit, floor vs swap, a verified bidder must be
  able to bid) and sends refusals back with the reason. Founder-funded wallets (by WETH or token transfer) never
  justify a floor.
- Buyer agents: three self-play personas (Fund, Bluffer, Manipulator) whose words come from a model and whose
  numbers come from fixed briefs in code, plus one hand-posted offer from a fourth wallet of ours; all disclosed on
  the site.
- Site: Vite + React, reads the chain (or the recorded run) and shows each book, the "said vs actually bid" table,
  the floors and the reasons. "Try to break it" puts each off-plan move to the contracts with eth_call and shows
  the refusal word for word (for the recorded fork run, the answers the fork gave when it was recorded).
- Tests: agent unit tests (`npm test` in `agent/`), Foundry fork tests against a fork of Base mainnet, and a fork rehearsal
  shaped like a real launch.

**Prize tracks:** Uniswap Foundation, Bloxchain

**Links:**
- Live demo: https://public-plan.vercel.app
- Code: https://github.com/twishasagar08/public-plan
- Feedback (Uniswap and Bloxchain): https://github.com/twishasagar08/public-plan/blob/main/FEEDBACK.md
- Testnet deployment, Base Sepolia (explorer and tx links): governed account https://sepolia.basescan.org/address/0x7F53b15F7C10fF03109B8700c214Fa39ec283a7F, plan https://sepolia.basescan.org/address/0x045CA6c5CC4ECE682E315D11BC7A926ee509872C; every transaction is in the README's "Deployment (Base Sepolia)" section and `deployments/base-sepolia.links.md`.

**Owner checklist before submitting (not done yet):**
- [ ] Submit the Uniswap Developer Feedback Form, with the link to FEEDBACK.md above.
- [ ] Submit the Bloxchain Builder Feedback Form, with the repo URL and the link to FEEDBACK.md.
- [ ] Once both are sent, add this line to the submission write-up: "Uniswap Developer Feedback Form and Bloxchain Builder Feedback Form completed."
- [x] Ran `scripts/testnet/deploy.sh` on Base Sepolia (6 Dec 2026); links filled in from `deployments/base-sepolia.links.md`.
- [ ] Record the 2–4 minute demo video showing an allowed and a refused action on-chain, and link it here.
