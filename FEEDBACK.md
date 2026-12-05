# Feedback for the sponsors

Notes from building Public Plan on Base. They cover what worked and where we lost time.

## Uniswap

**What worked**
- SwapRouter02 is the simplest route for a contract that holds the tokens: one ERC20 approval, then `exactInputSingle` with `amountOutMinimum` set from the plan's limit price. The plan contract checks the ETH that came back afterwards as well, so a bad route cannot sell below the limit.
- The Continuous Clearing Auction fit the "heavy impact" case well. The floor is the one number our agent commits after reading the public book, and the plan contract keeps it at or above the limit price. After the auction ends, one `settle` call on our side collects the ETH raised and the unsold tokens and sends both back to the account.
- The Trading API `/v1/quote` gave the agent a second price-impact opinion with one POST.

**Where we lost time**
- **Trading API `priceImpact` units.** The response gives `priceImpact` as a percent (for example `0.42`), not in basis points or as a fraction. We had to confirm it against our own on-chain quote. One line in the reference would save a debugging round.
- **CCA release schedule.** The supply schedule is in milli-basis-points that must total `1e7`, so a linear release over N blocks only works when N divides `1e7`. We hard-coded the auction lengths (500, 1000, 1250, 2000, 2500 blocks). A factory helper that builds a linear schedule for any length, or a clear error naming the rule, would help.
- **A bid exactly at the floor is refused.** A bid must clear the floor by at least one tick. We set the tick spacing to 1% of the floor (the floor rounded up to the 100-tick grid), so the agent keeps its floor a tick under the best verified buyer's maximum, or that buyer cannot bid at all. `test_bidAtExactFloor` shows it. A note in the docs ("maxPrice must be strictly above the floor") would have saved a run.
- **Prices are Q96 and the floor must sit on the tick grid.** Converting a wei-per-token price to Q96 with `<< 96` overflows silently past `uint128`, so the plan contract caps the floor (`test_hugeFloorRefused`). A factory-side check that `floorPrice` is a multiple of `tickSpacing`, with a named error, would help.
- **Rounding dust.** After `settle`, raised ETH plus returned tokens can be off by a wei from the tranche; our test allows 10 wei. Worth one line in the docs so integrators don't write exact-equality checks.
- **Partial fills at the clearing price cannot `exitBid`.** A bid priced exactly at the clearing price that was only partly filled reverts with `CannotExitBid`; the partial-exit path is separate. Our buyer agents now bid a tick above the floor and call `exitBid` then `claimTokens` after the auction ends.

## Bloxchain

**What worked**
- Splitting **owner, broadcaster and recovery** into separate roles is what made this project possible. A contract can hold the broadcaster role. Every meta-transaction then has to pass through it, so the plan contract becomes the account's only way out.
- The **timelock on role changes** doubled as a legal cooling-off. To change a plan you replace the broadcaster, which the account allows only after the timelock. We wrote no timelock code of our own.
- Custom errors such as `NoPermission(address)` and `BeforeReleaseTime(uint256,uint256)` let the site show precise refusals to users: who was refused, and when the release time is.

**Where we lost time**
- **Which route an owner may use for which operation.** Our first "founder drains the account" test reverted with `NotSupported()` rather than a permission error, because we had picked a route the account doesn't offer for that call. `executeWithTimeLock` gave the expected `NoPermission`. A table of operation types against the routes that accept them (direct, timelocked, meta-transaction) and the roles allowed on each would make this quick.
- **Building meta-transactions by hand.** The agent signs `MetaTransaction` structs off-chain with viem. A small TypeScript helper that builds and signs one for a given operation type would cut most of that code.
