# Public Plan on Base Sepolia

Base Sepolia (chain 84532) is an official Bloxchain network: `@bloxchain/contracts` 2.0.0 lists it in
`official-deployed-addresses.json` (`"base-sepolia"`, `"status": "official"`, catalog `createx-v1.1.0`). The testnet
deployment uses the same BasicFactory as Base mainnet and the same flow as `contracts/script/Deploy.s.sol`, with a test
token in place of DEGEN.

## What is on Base Sepolia already

Each address was checked with `eth_getCode` on https://sepolia.base.org. The Bloxchain and CCA rows were also compared
with Base mainnet by runtime code hash. The Uniswap v3 rows were checked by calling `factory()` and `WETH9()`.

| Contract | Address | Check |
|---|---|---|
| Bloxchain BasicFactory (createx-v1.1.0) | `0xd0b7fb73518a6f02a06213c909ecb9f410c48da8` | code present, same code hash as Base mainnet |
| Bloxchain BasicAccount template | `0xcd82b509a099b69e612ebc8c20bbe9f900b17402` | code present, same code hash as Base mainnet |
| Bloxchain EngineBlox | `0x3500b5a7b73d691b32cec7bb7346dc16e78808a3` | code present |
| CreateX | `0xba5ed099633d3b313e4d5f7bdc1305d3c28ba5ed` | code present |
| Uniswap v3 factory | `0x4752ba5DBc23f44D87826276BF6Fd6b1C372aD24` | code present, `feeAmountTickSpacing(3000)` = 60 |
| Uniswap SwapRouter02 | `0x94cC0AaC535CCDB3C01d6787D6413C739ae12bc4` | `factory()` is the v3 factory, `WETH9()` is WETH |
| Uniswap QuoterV2 | `0xC5290058841028F1614F3A6F0F5816cAd0df5E27` | `factory()` is the v3 factory, `WETH9()` is WETH |
| Uniswap NonfungiblePositionManager | `0x27F971cb582BF9E50F397e4d29a5C7A34f11faA2` | `factory()` is the v3 factory, `WETH9()` is WETH |
| Uniswap CCA factory | `0x000000001F26a0044BaA66024e7b6599c61963F8` | code present, same code hash as Base mainnet |
| WETH | `0x4200000000000000000000000000000000000006` | code present, symbol `WETH` |

The Base mainnet SwapRouter02 (`0x2626…e481`) has no code on Base Sepolia, so `Deploy.s.sol` cannot be used here as it
stands. It also requires chain 8453.

## What the run does

`scripts/testnet/deploy.sh` runs these steps in order and stops at the first failure:

1. **Token and pool** (`contracts/script/testnet/Pool.s.sol`).
   - The founder deploys `PPTEST`, a plain ERC20 labelled as a test token, and mints 10M of it.
   - The founder opens a 0.3% Uniswap v3 pool with 1M PPTEST and 0.1 WETH, full range. The pool opens at 0.1 ETH per 1M.
   - The limit price is set at 85% of the quoted spot price, as in `launch.sh`.
2. **Governed account.**
   - `BasicFactory.cloneBlox(owner, setup, RECOVERY, 1 day)` is sent with `cast` at the catalog's `sendWithGasLimit` of 16,777,216.
   - `cast` is used so the transaction carries exactly that limit; forge sets its own gas limit from its estimate.
   - The mint used 16,152,497 gas on the fork.
3. **Plan setup** (`contracts/script/testnet/DeployTestnet.s.sol`, then `contracts/script/Adopt.s.sol`).
   - The script first checks that the account came from the official factory and has the expected roles.
   - The founder deposits 200k PPTEST.
   - The `PLAN_AGENT` role and the token whitelist are configured (`PlanSetup._configureAccount`).
   - `PublicPlan` is deployed with 4 tranches of 50k, at least 1 hour apart.
   - The plan is adopted as the account's only broadcaster.
4. **Allowed** (`contracts/script/testnet/SellTranche.s.sol`).
   - The agent signs a transfer of one tranche to the plan.
   - The plan relays it through the account and sells it with `sellBySwap(metaTx, 3000, 0, reason)`.
   - WETH goes straight to the account.
5. **Refused, on chain.**
   - The founder calls `executeWithTimeLock` on the account to move all its PPTEST to their own wallet. This is the site's `drain` move.
   - The script first confirms with `eth_call` that the revert is `NoPermission`.
   - It then sends the call as a real transaction with a 300,000 gas limit, and checks that the receipt has status 0 and used less gas than the limit.
6. **Pending change and a second refusal.**
   - `contracts/script/ProposeChange.s.sol` files a new plan. The change waits out the 1-day timelock.
   - The founder then tries `updateBroadcasterDelayedApproval` at once. The call reverts on chain with `BeforeReleaseTime`.
   - The script prints the pending request's release time.

At the end the script prints every address and transaction as Basescan links. It also writes
`deployments/$TESTNET_NAME.json` (default `base-sepolia`; `DEPLOY_NAME` from the env files is ignored), `.txs` (the hashes of the transactions sent with `cast`) and
`.links.md`. The full forge output goes to `contracts/broadcast/$TESTNET_NAME.log`.

## Run it

The script needs four values: `OWNER_PK` (the funded founder wallet, which pays for the pool and funds the other two),
`SETUP_PK`, `AGENT_PK`, and `RECOVERY`. `RECOVERY` is an address that differs from all three keys;
`DeployTestnet.s.sol` refuses to run otherwise.

```
# proof on a fork first (no real transactions)
anvil --fork-url https://sepolia.base.org --port 8560 &
RPC=http://127.0.0.1:8560 TESTNET_NAME=base-sepolia-fork scripts/testnet/deploy.sh

# real run
RPC=https://sepolia.base.org scripts/testnet/deploy.sh
```

**Cost**, measured on a fork of Base Sepolia (`scripts/testnet/fork-run.log` and `scripts/testnet/fork-gas.txt`; every address
and hash in them is fork-only):

- **Gas.** 20 transactions used 30,602,716 gas in all. At Base Sepolia's gas price of 0.006 gwei, the fees come to about
  0.00018 ETH. The L1 data fee, read from the GasPriceOracle's upper bound, was below 1e-9 ETH per transaction.
- **ETH the founder sends out.** 0.1 ETH becomes pool liquidity. 0.005 ETH each goes to the setup and agent wallets,
  only when they hold less than that.
- **Total.** The founder needs about 0.11 ETH. On the fork, which charges anvil's 1 gwei priority fee, a founder starting
  with 0.2 ETH finished with 0.0899 ETH.

**Faucets for Base Sepolia**, from https://docs.base.org/base-chain/tools/network-faucets (each limits claims, usually to
one per 24 hours):

- Coinbase Developer Platform (up to 0.1 ETH a day): https://portal.cdp.coinbase.com/onchain-tools/faucet
- thirdweb: https://thirdweb.com/base-sepolia-testnet
- Alchemy (free account): https://www.alchemy.com/faucets/base-sepolia
- QuickNode: https://faucet.quicknode.com/base/sepolia
- Chainstack (API key): https://faucet.chainstack.com/
- ethfaucet.com: https://ethfaucet.com/networks/base

## Limits of the testnet deployment

- **The token is a test token.** The pool's only liquidity is the founder's own, so the sale shows the contracts at
  work, not a market.
- **The sale is signed by a script, not the agent.** `SellTranche.s.sol` signs the agent's meta-transaction with
  `PlanSetup._signedTransfer`, as the fork tests do. The agent CLI (`agent/src/chain.ts`, `agent/src/config.ts`) is
  wired to Base mainnet, so it does not run against this deployment as it stands. The site's "try to break it" calls
  (`web/src/lib/simulate.ts`) now run against this deployment on Base Sepolia (`web/src/pages/How.tsx:114`).
- **No book and no auction on testnet.** There is no book, no buyer agents and no auction here: one tranche is sold by
  swap.
- **The plan change stays pending.** The proposed change waits out its 1-day timelock. The founder can approve it with
  `updateBroadcasterDelayedApproval(txId)` after the release time, or cancel it with `updateBroadcasterCancellation(txId)`.
