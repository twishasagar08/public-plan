# Feedback for the sponsors

Notes from building Public Plan on Base. They cover what worked and where we lost time.

## Uniswap

**What worked**
- SwapRouter02 is the simplest route for a contract that holds the tokens: one ERC20 approval, then `exactInputSingle` with `recipient` set to the account and `amountOutMinimum` set from the plan's limit price. The router then refuses a fill under that minimum (`Too little received`), and the plan contract also checks the WETH the account received afterwards, so a bad pool cannot sell below the limit.
- The Continuous Clearing Auction fit the "heavy impact" case well. The floor is the one number our agent commits after reading the public book, and the plan contract keeps it at or above the limit price. After the auction ends, one `settle` call on our side collects the ETH raised and the unsold tokens and sends both back to the account.
- The Trading API `/v1/quote` gave the agent a second price-impact figure with one POST. We only show it to the model next to our QuoterV2 figure; the checks in code use QuoterV2.

**Where we lost time**
- **Relaying router calldata from a contract is unsafe, and nothing warns about it.** Our first `sellBySwap` took router calldata from the agent (so it could come from the Trading API) and checked only that the account's ETH and WETH went up by the limit price. A reviewer showed on a fork that SwapRouter02's `multicall` with `pull` and `sweepToken` lets that calldata send part or all of the tranche to any wallet while the balance check still passes. We now build `exactInputSingle` in the contract and dropped the Universal Router path. A short note in the SwapRouter02 and Universal Router docs ("a contract that forwards caller-supplied calldata hands the caller `sweepToken` / `pull`; build the call yourself") would save the next team this mistake. It also means the Trading API's `/v1/swap` calldata can't be used safely from a contract that holds someone else's tokens; a documented way to get just the route (pool path and fee tiers) and encode the call on-chain would help.
- **Trading API `priceImpact` units.** The response gives `priceImpact` as a percent (for example `0.42`), not in basis points or as a fraction. We had to confirm it against our own on-chain quote. One line in the reference would save a debugging round.
- **CCA release schedule.** The supply schedule is in milli-basis-points that must total `1e7`, so a linear release over N blocks only works when N divides `1e7`. We hard-coded the auction lengths (500, 1000, 1250, 2000, 2500 blocks). A factory helper that builds a linear schedule for any length, or a clear error naming the rule, would help.
- **A bid exactly at the floor is refused.** A bid must clear the floor by at least one tick. We set the tick spacing to 1% of the floor (the floor rounded up to the 100-tick grid), so the agent keeps its floor a tick under the best verified buyer's maximum, or that buyer cannot bid at all. `test_bidAtExactFloor` shows it. A note in the docs ("maxPrice must be strictly above the floor") would have saved a run.
- **Prices are Q96 and the floor must sit on the tick grid.** Converting a wei-per-token price to Q96 with `<< 96` overflows silently past `uint128`, so the plan contract caps the floor (`test_hugeFloorRefused`). A factory-side check that `floorPrice` is a multiple of `tickSpacing`, with a named error, would help.
- **Rounding dust.** After `settle`, raised ETH plus returned tokens can be off by a wei from the tranche; our test allows 10 wei. Worth one line in the docs so integrators don't write exact-equality checks.
- **Partial fills at the clearing price cannot `exitBid`.** A bid priced exactly at the clearing price that was only partly filled reverts with `CannotExitBid`; the partial-exit path is separate. Our buyer agents now bid a tick above the floor and call `exitBid` then `claimTokens` after the auction ends.

## Bloxchain

**What worked**
- Splitting **owner, broadcaster and recovery** into separate roles is what made this project possible. A contract can hold the broadcaster role. Every meta-transaction then has to pass through it, so the plan contract becomes the account's only way out.
- The **timelock on role changes** doubled as the plan's public cooling-off. To change a plan you replace the broadcaster, which the account allows only after the timelock (`BasicAccount` accepts 1 to 90 days). We wrote no timelock code of our own.
- Custom errors such as `NoPermission(address)` and `BeforeReleaseTime(uint256,uint256)` let the site show precise refusals to users: who was refused, and when the release time is.

**Where we lost time**
- **Which route an owner may use for which operation.** Our first "founder drains the account" test reverted with `NotSupported()` rather than a permission error, because we had picked a route the account doesn't offer for that call. `executeWithTimeLock` gave the expected `NoPermission`. A table of operation types against the routes that accept them (direct, timelocked, meta-transaction) and the roles allowed on each would make this quick.
- **How proceeds get out was not obvious.** With the plan as the only broadcaster and the owner holding no transfer permission, ETH and WETH that a sale pays into the account have no direct way out: the owner calling `executeWithTimeLock` for a native or WETH transfer reverts with `NoPermission(owner)`. That is a safe default, but a reviewer found it on a fork before we had thought it through. A worked example of "the owner may withdraw ETH and one ERC20 only through a time-delayed request" (the permission, the guard whitelist entry, and the request and approve calls) would make the choice explicit.
- **We first built meta-transactions by hand.** Before moving to the SDK, the agent signed `MetaTransaction` structs with a hand-copied tuple string and selector, and the Solidity side kept a mirror of the EngineBlox structs. The packages now cover both (below).

### Moving to the published packages (@bloxchain/contracts 2.0.0, @bloxchain/sdk 2.0.2)

We replaced our own interface file and meta-transaction code with the npm packages. Notes from that move:

**What was smooth**
- **The real types dropped straight in.** `EngineBlox.MetaTransaction`, `IGuardController.requestAndApproveExecution.selector`, `EngineBlox.ERC20_TRANSFER_SELECTOR` and the `RuntimeRBACDefinitions` / `GuardControllerDefinitions` constants replaced our hand-written mirror, including a 200-character tuple string we had used to compute selectors. PublicPlan's ABI and method ids came out identical, and it needs no library linking, because it only uses types and constants. All 14 Base-fork tests passed without changes.
- **The SDK signs exactly what we signed.** `GuardController.createMetaTxParams` → `MetaTransactionBuilder.createTxParams` → `MetaTransactionSigner.createSignedMetaTransactionForNew` returned the same meta-transaction at the same fork block as our old code, byte for byte and signature included.
- **The same addresses on every chain, and they hold across fork resets.** BasicFactory `0xd0b7…8da8` comes from `official-deployed-addresses.json`, and `getOfficialBasicMint` + `BasicFactory.isClone` let the site show "minted by the official factory" without a hard-coded address. On a fresh Base fork, the same keys give the same account and plan addresses every time, which let us replay a recorded run's setup exactly.
- **`readAs` fixed role-gated reads.** Without it, a wallet-less client gets `NoPermission(0x0000000000000000000000000000000000000000)` from `getSupportedRoles`. With the owner as `readAs`, the site reads the whole role map, the guard whitelist and the pending operations with no wallet.

**What was confusing, or cost time**
- **`pragma solidity 0.8.35`, exact.** Importing a single type forces the consumer's whole build onto 0.8.35 (we were on 0.8.30). Foundry 1.2.3 then failed to install it: `Checksum mismatch for version 0.8.35: expected: 822b74ff…cd90, actual: 6e432580…9159`. The solc list carries both `0.8.35-pre.1` and `0.8.35` under version `0.8.35`, and that forge version checks the download against the prerelease hash. We checked the binary's sha256 against the release entry and installed it by hand. A floating `^0.8.x` pragma on the interfaces and `EngineBlox` would spare integrators this.
- **Foundry setup is one line, but it is not in the README.** "No remapping needed" holds once `node_modules` is in `libs` (forge then derives `@bloxchain/` and `@openzeppelin/` itself). The README never says to add it, and without it the imports do not resolve.
- **The interfaces leave gaps.** `IBaseStateMachine` has no `owner()`, `getBroadcasters()` or `getRecovery()`. `IGuardController` has no `guardConfigBatchRequestAndApprove` or `getFunctionWhitelistTargets`, and there is no factory interface. We used the `BasicAccount` and `BasicFactory` contracts themselves as types. That works, but it compiles the full account into our build (about 11 s with via-IR).
- **`getRole` types and values disagree (SDK 2.0.2).** It is typed `Promise<{ roleName, roleHashReturn, maxWallets, walletCount, isProtected }>` but returns viem's positional tuple (`['OWNER_ROLE', '0xb195…', 1n, 1n, true]`), so `role.roleName` is `undefined`. We destructure the tuple.
- **Two `createMetaTxParams` with different units.** The instance method passes a *duration* to the on-chain view. The static `MetaTransactionBuilder.createMetaTxParams` takes an *absolute* deadline and defaults the nonce to 0. Same name and parameter order, so it is easy to pick the wrong one; the JSDoc does warn about it.
- **Role views are gated, but an `eth_call` can claim any `from`.** For a product whose whole point is that holders can read the rules, a plain public read of roles, permissions and pending operations would be clearer than reading "as the owner".
- **SDK gaps we filled ourselves.** There is no one-call "sign a `requestAndApproveExecution` for this target and call". Decoding a pending operation's `executionParams` (for example the new broadcaster of a `BROADCASTER_UPDATE`) is left to us. Naming a permission's selector takes one `getFunctionSchema` call per selector. The Solidity side has no typed encoders for role-config action data (`CREATE_ROLE` is `abi.encode(string, uint256)`), although the SDK has `encodeCreateRole`.
- **Bundle size.** In a Vite build, the SDK chunk that reads the account is 390 kB minified (35 kB gzipped), mostly ABI JSON. We load it only when the site reads a live plan.

**Gas (Base fork, our receipts)**
- `cloneBlox`: **16,130,597 gas**, sent with the catalog's 16,777,216 (2^24) limit. That is 96% of the EIP-7825 per-transaction cap, so the mint only fits as a direct EOA call (as the catalog notes say). A wrapper contract or a multisig adds overhead, and it no longer fits.
- Owner-signed role config batch (create PLAN_AGENT, add the agent, three permissions): 2,217,767 gas. Guard whitelist batch: 610,623. Broadcaster change request: 439,665.
- One tranche transfer relayed through the plan is part of a swap sale of about 0.66M gas in total (`test_agentSellsTrancheBySwap`, the whole test as `forge test` reports it).
