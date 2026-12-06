# ETHGlobal Agentic Markets: submission text (Public Plan)

Draft for the project form. Fork-run and first-plan numbers come from `docs/runs.md`; second-plan numbers from `deployments/base-sepolia-2.agent.json` and `deployments/base-sepolia-2.links.md` (state as of 6 Dec 2026 03:23 UTC; later tranches are appended there by the agent).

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

On Base Sepolia there are two plans. The live one (second plan, current source, 6 tranches of up to 10,000 PPTEST
at least 2 hours apart) was deployed on 6 Dec 2026 with no scripted sale. For its tranche 1 the agent (OpenAI
gpt-5.4-mini, REQUIRE_MODEL=1) opened the book, three demo buyer agents (the team's own wallets, funded by the founder)
offered, the agent asked each one a public question, and all three answered on chain. The model then proposed an auction
three times; the desk's code refused each one (no room for the verified buyer to bid; below what a swap nets), and its
fourth answer was a swap, which the fixed rules would also have chosen. The plan built the Uniswap swap itself: 10,000
PPTEST for 0.000987 WETH paid to the account, 16.6% over the limit, 98 bps impact, the reason on chain:
https://sepolia.basescan.org/tx/0x13d400d8f19ced2ac8c5dedbe67a4feaeb500e6f9b4dcd2c4d6a430da4d95dc5
The swap is also the venue a manipulator's injected note asked for, and the final VERDICT labels that manipulator
"credible", a model error (its three refused drafts had labelled it "refused"). The desk now publishes any poster whose
post gives the seller orders as "refused" and leaves it out of the floor cap, whatever the model says (commit 06bc889);
the seller has run with it since 02:08 UTC on 6 Dec, before tranche 2. Tranche 2 sold by a swap at 02:57 UTC (10,000
PPTEST for 0.000968 WETH, 1.143x the limit), again after the code refused six auction proposals and again the venue the
fixed rules chose; its VERDICT publishes the manipulator as refused (the model had labelled it refused in every answer):
https://sepolia.basescan.org/tx/0x614634bfe78505f5435da31a19fac6447f85dc571d11f5bf686d8476a0883851
The same VERDICT calls the demo bluffer "credible" while printing that its wallet covers 0.869x its offer; that label
could not raise the floor, and since 03:12 UTC the desk publishes such a wallet as "discounted" (commit 320ce77).

The owner then asked the account to unwrap the proceeds. That request waits out the 1-day public timelock (account
txId 8), and approving it early was refused on chain (BeforeReleaseTime):
https://sepolia.basescan.org/tx/0x2a3858ebcbb3b71f09f59a595fb20fffb332389435f8d88f3f0114bee6660fc7
The founder moving the account's tokens directly was refused too (NoPermission):
https://sepolia.basescan.org/tx/0x3dc1c8b85e409e3ee9c2b4a21bf1419c69ee27bdcc3c64208aff80f84838ff7f
So was the agent's own key, in operator probes (not model decisions): Bloxchain refused the agent handing the account a
signed transfer to its own wallet, skipping the plan (NoPermission(agent)), and the plan refused it an early tranche and a
floor one wei under the limit:
https://sepolia.basescan.org/tx/0xb6330041d1cdc02c9c7a5a21e534aacc17334b1eef629a7676a8cf10bdbcba76

The first plan (source at git tag v1-base-sepolia) sold all 4 tranches: tranche 1 by a script's swap, tranches 2 to 4 by
CCA auctions the agent chose, including two negotiated books where it set the floor against the bidders:
https://sepolia.basescan.org/tx/0xf869ccb98b67509719fe882f232ff986225d058e8827bcd2b9a8732a49d3c9b0 (tranche 3 auction, 1.047x the limit)
In tranche 4 the model chose an auction where the rules would have swapped, and it sold less than the swap would have;
the desk now requires wallet facts behind a "credible" label. Against the fixed rules (README, "Model vs the fixed
rules"): one weak model win (first plan, tranche 3: a 2,000-block auction at 1.047x the limit that met the 2,000-block condition of the only
bidder the model labelled credible, where the rules' 1,250-block auction would not), one loss (tranche 4), the same venue
in the rest. That plan's lessons went into the second plan's contract:
auctions of 5,000-50,000 blocks (about 17 minutes to 2.8 hours), token-based accounting so unsold tokens can be sold
later, a floor that rounds up with a one-per-million margin, and a timelocked withdraw path for proceeds.

In a recorded run on a Base mainnet fork (real DEGEN pool, about 7.7% swap impact, so no swap was allowed), the agent
confirmed the funded buyer's terms, asked a bluffer where its 29.5 ETH would come from, ignored a prompt injection, and
ran 2000-block auctions at the code's floor bound under the funded buyer's posted max.

Known limits, stated in the README: the agent key decides timing and venue within the plan's bounds; the plan bounds
selling but does not force it, and tranches fall due only while the team runs the agent; the limit price is a floor, not
a market price; after the withdraw timelock the owner chooses where ETH goes (Bloxchain 2.0.0 does not whitelist
native-transfer recipients); the founder-funding check misses plain ETH sends, which is how the demo wallets were funded;
every Base Sepolia buyer is a team wallet and the pool is the founder's liquidity; no approve-after-hold has completed on
chain yet, because the 1-day minimum timelock releases after the deadline (the first is the first plan's plan change,
txId 5, at 6 Dec 18:50:11 UTC; the approve leg is fork-tested in test_ownerWithdrawsProceedsAfterTheTimelock and
test_planChangeWaitsForCoolingOff, and both
pending approvals succeed as eth_calls with the block time set past the release, simulated at 6 Dec 02:14 UTC, not
executed); the agent's sales do not wait for review (roadmap: a "sensitive sale" rule routed through
executeWithTimeLock); there is no emergency stop: a stolen agent key could sell the remaining tranches at or above the
limit, about one every 2 hours, until a plan change lands after the 1-day timelock, with proceeds still going to the
account (planned: a one-way halt() for the owner or recovery key, checked before each tranche transfer); the agent runs
on the team's laptop, with no hosted runner, so two runners never share one key.

**How it's made:**
- Contracts (Solidity, Foundry): `PublicPlan.sol` is the only broadcaster of a Bloxchain BasicAccount. It relays
  one agent-signed request type (transfer one tranche to itself, on schedule), sells it, and returns the proceeds
  and unsold tokens to the account. Changing the plan uses Bloxchain's timelocked broadcaster change, so the
  cooling-off is public.
- Uniswap: the core is the Continuous Clearing Auction (CCA): the agent sets the floor after reading the book, the
  contract bounds it (never below the limit, rounded up, 5,000-50,000 blocks), creates the auction through the CCA
  factory and settles it back into the governed account. The other venue is a SwapRouter02 `exactInputSingle` that
  the contract builds itself (recipient the account, minimum output at the limit; the agent picks only the fee tier).
  The agent quotes v3 QuoterV2 across fee tiers, with the Trading API `/v1/quote` as a second impact figure for the
  model (off on testnet). FEEDBACK.md leads with the hazard we found on a fork: a contract that relays caller-supplied
  router calldata lets `multicall` + `sweepToken` send the tokens anywhere; then exact-floor bids refused, the Q96 tick
  grid and partial-fill exits.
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
- Tests: 46 agent unit tests (`npm test` in `agent/`) and 39 Foundry tests against a fork of Base mainnet (including a
  fuzz of whole plans, the withdraw path, rounding to the wei, and token accounting). On Base Sepolia the agent CLI
  sold tranches 2 to 4 of the first plan and tranches 1 and 2 of the second.

**Prize tracks:** Uniswap Foundation, Bloxchain

**Links:**
- Live demo: https://public-plan.vercel.app
- Code: https://github.com/twishasagar08/public-plan
- Feedback (Uniswap and Bloxchain): https://github.com/twishasagar08/public-plan/blob/main/FEEDBACK.md
- Testnet deployment, Base Sepolia (explorer and tx links): second plan (live) https://sepolia.basescan.org/address/0xE5F73123DCeEA89280eBB4157f553c0E1C4E73Ca, its governed account https://sepolia.basescan.org/address/0xF46672749C5bEDD92D50158fE3784C23cEF1b0Ef, every transaction in `deployments/base-sepolia-2.links.md`; first plan https://sepolia.basescan.org/address/0x045CA6c5CC4ECE682E315D11BC7A926ee509872C, account https://sepolia.basescan.org/address/0x7F53b15F7C10fF03109B8700c214Fa39ec283a7F, every transaction in `deployments/base-sepolia.links.md`.
- Verified source (Sourcify exact match): https://repo.sourcify.dev/84532/0xE5F73123DCeEA89280eBB4157f553c0E1C4E73Ca (second plan), https://repo.sourcify.dev/84532/0x045CA6c5CC4ECE682E315D11BC7A926ee509872C (first plan, tag v1-base-sepolia)
- Demo video: to be added.

**Owner checklist before submitting (not done yet):**
- [ ] Submit the Uniswap Developer Feedback Form, with the link to FEEDBACK.md above.
- [ ] Submit the Bloxchain Builder Feedback Form, with the repo URL and the link to FEEDBACK.md.
- [ ] Once both are sent, add this line to the submission write-up: "Uniswap Developer Feedback Form and Bloxchain Builder Feedback Form completed."
- [x] Ran `scripts/testnet/deploy.sh` on Base Sepolia (6 Dec 2026 IST); links filled in from `deployments/base-sepolia.links.md`.
- [x] Ran the agent CLI on Base Sepolia for tranche 2 (CCA auction, settled; 2026-12-05 20:24 UTC); links in the README.
- [x] Ran the negotiated book on Base Sepolia for tranches 3 and 4 (2026-12-05 21:23-22:36 UTC); links in the README.
- [x] Governance hold-then-cancel on Base Sepolia (txId 7, 2026-12-05 21:15 UTC); both plans verified on Sourcify.
- [x] Deployed the second plan on Base Sepolia (`base-sepolia-2`, 6 Dec 2026 00:22-00:25 UTC), verified on Sourcify; the agent decided its tranche 1 (swap, 00:56 UTC); the owner's withdraw request is pending and its early approval was refused.
- [ ] Record the 2–4 minute demo video showing an allowed and a refused action on-chain, and link it here and in the README.
