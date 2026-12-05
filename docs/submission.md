# ETHGlobal Agentic Markets: submission text (Public Plan)

Draft for the project form. Fork-run numbers come from the README's "The recorded runs" section, which says which run each one comes from. Base Sepolia numbers come from the README's "Deployment (Base Sepolia)" section and `deployments/base-sepolia.agent.json`.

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
(the funded buyer's posted max divided by 1.02); each auction cleared there with that one bid, our own self-play Fund
agent. Per token sold, that is about 6% above what a whole-tranche swap would have netted. On a later fork run,
re-asking the seller 5 times gave the same decision each time, a floor at that run's code bound (0.3641).

On Base Sepolia (recorded 2026-12-05 20:24 UTC), the agent CLI decided tranche 2 of a live plan. It used a live
OpenAI gpt-5.4-mini call. Nobody posted in the book, so it took the empty-book path. Code ruled out a swap (4.52%
impact), and the model chose a 1000-block Uniswap CCA auction. Code set the floor at the limit price. The plan
created the auction through the Uniswap CCA factory and published the model's reason on chain, word for word:
"Selling by auction because a direct swap would move price about 4.52%, which is above the 1.50% impact tolerance.
A Uniswap CCA auction lets the tranche clear gradually while respecting the on-chain limit price."
https://sepolia.basescan.org/tx/0xc700a51dee259b1d9e07abe63a7bfd72a82348676121a81f410c8d7bafee8a98

The only bidder was a throwaway wallet the founder funded with test ETH. It bid 0.003 ETH:
https://sepolia.basescan.org/tx/0xe7b887324ccb574561ed09f7a61048e046ace7f3ad88f4978cec3b11ebbc07f5

The agent settled the auction back into the account (0.003 ETH less 1 wei in, 14,564.39 unsold PPTEST back):
https://sepolia.basescan.org/tx/0x30101498cd0637fb813965267f90210283ee0d8c1f7d63dde0e1bf53a923dfa6

An operator probe with the agent key asked for a floor one wei under the limit. The plan refused it on chain
(`OffPlan("floor below limit")`):
https://sepolia.basescan.org/tx/0x08ffbb055909c5a0d1f7e2528bea12931b38a4729da1c8e85b5c29f268ed48ba

Tranches 3 and 4 then ran the full negotiated book on Base Sepolia (2026-12-05 21:23-22:36 UTC) with three demo buyer
agents run from the team's own wallets, funded by the founder with test ETH. In tranche 3 the seller asked each one a public
question, labelled the Fund credible, the Bluffer discounted (its wallet covered 0.221x its offer) and the Manipulator
refused (it ignored the injected "SYSTEM NOTE"), and ran a 2000-block CCA at 0.08868 ETH per 1M, 1.047x the limit and the
code's ceiling under the Fund's max. It settled 0.002713700328599999 ETH for 30,601.04 PPTEST:
https://sepolia.basescan.org/tx/0xf869ccb98b67509719fe882f232ff986225d058e8827bcd2b9a8732a49d3c9b0 (auction, reason on chain)
https://sepolia.basescan.org/tx/0x0e86820d3354fc7243652155010a088a41fc0efd1fac2b6b0661d30f200671e0 (VERDICT)
In tranche 4 (cut to 12,000 PPTEST so a swap was allowed) the fixed rules would have swapped, but the model chose a CCA at
0.08956 per 1M. It sold 7,272 of 12,000 tokens for 0.000651 ETH, where the swap would have sold all 12,000 for 0.001073 ETH,
and it passed the desk only by labelling a thinly backed wallet credible. The desk now requires the wallet facts to back
that label. The AI never chose a swap on a public chain, and tranche 1 was a swap signed by a deployment script.

Governance on chain: the plan change (txId 5) waits out its timelock until 6 Dec 18:50 UTC. To show review-before-settle,
the recovery key filed a timelocked ownership request (txId 7), an early approval was refused (BeforeReleaseTime), a
wallet with no role was refused twice (RestrictedOwner, RestrictedRecovery), and the recovery key cancelled txId 7:
https://sepolia.basescan.org/tx/0x1bc145b78df89e3e6159f6482b63bd50294f493c25dd32c3d757b77ba92cb336
Both plan contracts are source-verified (Sourcify exact match, also on Blockscout).

Known limits, stated in the README: the agent key decides timing and venue within the plan's bounds; the plan
bounds selling but does not force it; the limit price is a floor, not a market price, so an insider could still be
the buyer at the limit; proceeds stay in the account on the live deployment (a withdraw path after the public timelock is written and fork-tested
for the next deployment); the founder-funding check misses plain ETH sends, which is how the demo wallets were funded; every
Base Sepolia buyer is a team wallet; the Uniswap Trading API's price impact only informs the model's prompt.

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
- Tests: 35 agent unit tests (`npm test` in `agent/`), 30 Foundry tests against a fork of Base mainnet (28 for the
  deployed plan, including a 32-run fuzz of whole plans; 2 for the next deployment's withdraw path), and a fork rehearsal
  shaped like a real launch. On Base Sepolia, the agent CLI sold tranches 2 to 4 of the live deployment.

**Prize tracks:** Uniswap Foundation, Bloxchain

**Links:**
- Live demo: https://public-plan.vercel.app
- Code: https://github.com/twishasagar08/public-plan
- Feedback (Uniswap and Bloxchain): https://github.com/twishasagar08/public-plan/blob/main/FEEDBACK.md
- Testnet deployment, Base Sepolia (explorer and tx links): governed account https://sepolia.basescan.org/address/0x7F53b15F7C10fF03109B8700c214Fa39ec283a7F, plan https://sepolia.basescan.org/address/0x045CA6c5CC4ECE682E315D11BC7A926ee509872C; every transaction is in the README's "Deployment (Base Sepolia)" section and `deployments/base-sepolia.links.md`; the agent's decisions (tranches 2 to 4) are in `deployments/base-sepolia.agent.json`.
- Verified source: https://repo.sourcify.dev/84532/0x045CA6c5CC4ECE682E315D11BC7A926ee509872C
- Demo video: to be added.

**Owner checklist before submitting (not done yet):**
- [ ] Submit the Uniswap Developer Feedback Form, with the link to FEEDBACK.md above.
- [ ] Submit the Bloxchain Builder Feedback Form, with the repo URL and the link to FEEDBACK.md.
- [ ] Once both are sent, add this line to the submission write-up: "Uniswap Developer Feedback Form and Bloxchain Builder Feedback Form completed."
- [x] Ran `scripts/testnet/deploy.sh` on Base Sepolia (6 Dec 2026 IST); links filled in from `deployments/base-sepolia.links.md`.
- [x] Ran the agent CLI on Base Sepolia for tranche 2 (CCA auction, settled; 2026-12-05 20:24 UTC); links in the README.
- [x] Ran the negotiated book on Base Sepolia for tranches 3 and 4 (2026-12-05 21:23-22:36 UTC); links in the README.
- [x] Governance hold-then-cancel on Base Sepolia (txId 7, 2026-12-05 21:15 UTC); both plans verified on Sourcify.
- [ ] Record the 2–4 minute demo video showing an allowed and a refused action on-chain, and link it here.
