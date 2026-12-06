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

`scripts/testnet/deploy.sh` runs these steps in order and stops at the first failure. Two plans were deployed with it:
the first plan (`TESTNET_NAME=base-sepolia`, 5 Dec 2026, source at git tag `v1-base-sepolia`, 4 tranches of 50k) and the
second plan (`TESTNET_NAME=base-sepolia-2`, 6 Dec 2026 00:22-00:25 UTC, current source, `SKIP_SELL=1`). The steps below
are the current script's.

1. **Token and pool** (`contracts/script/testnet/Pool.s.sol`).
   - The founder deploys `PPTEST`, a plain ERC20 labelled as a test token, and mints 10M of it.
   - The founder opens a 0.3% Uniswap v3 pool with 1M PPTEST and 0.1 WETH, full range. The pool opens at 0.1 ETH per 1M.
   - The limit price is set at 85% of the quoted spot price, as in `launch.sh`.
   - The script then quotes one whole tranche by swap, the way the agent's impact gate does (`agent/src/market.ts`), and
     stops if the price impact is 150 bps or more. On the second plan it was 98 bps.
2. **Governed account.**
   - `BasicFactory.cloneBlox(owner, setup, RECOVERY, 1 day)` is sent with `cast` at the catalog's `sendWithGasLimit` of 16,777,216.
   - `cast` is used so the transaction carries exactly that limit; forge sets its own gas limit from its estimate.
3. **Plan setup** (`contracts/script/testnet/DeployTestnet.s.sol`, then `contracts/script/Adopt.s.sol`).
   - The script first checks that the account came from the official factory and has the expected roles.
   - The founder deposits `DEPOSIT` PPTEST (default 60,000).
   - The `PLAN_AGENT` role and the token whitelist are configured (`PlanSetup._configureAccount`).
   - The owner's withdraw rights are configured (`PlanSetup._configureWithdraw`): `WETH.withdraw(uint256)` registered as
     time-delayed with WETH its only target, and `OWNER_ROLE` allowed to request and, after the timelock, approve that
     and a native ETH transfer. Bloxchain 2.0.0 does not whitelist native-transfer recipients, so the owner chooses the
     recipient after the timelock.
   - `PublicPlan` is deployed with `TRANCHES` tranches (default 6) of up to `TRANCHE_MAX` (default 10,000), at least
     `INTERVAL_SEC` apart (default 7200, 2 hours), starting now.
   - The plan is adopted as the account's only broadcaster.
4. **Allowed** (`contracts/script/testnet/SellTranche.s.sol`; skipped with `SKIP_SELL=1`, so the agent decides tranche 1).
   - The agent key signs a transfer of one tranche to the plan, and the plan sells it with `sellBySwap(metaTx, 3000, 0, reason)`.
5. **Refused, on chain.**
   - The founder calls `executeWithTimeLock` on the account to move all its PPTEST to their own wallet. This is the site's `drain` move.
   - The script first confirms with `eth_call` that the revert is `NoPermission`, then sends it as a real transaction
     with a 300,000 gas limit and checks that the receipt has status 0 and used less gas than the limit.
6. **Pending change and a second refusal.**
   - `contracts/script/ProposeChange.s.sol` files a new plan. The change waits out the 1-day timelock.
   - The founder then tries `updateBroadcasterDelayedApproval` at once. The call reverts on chain with `BeforeReleaseTime`.

At the end the script prints every address and transaction as Basescan links and writes
`deployments/$TESTNET_NAME.json`, `.txs` (the hashes of the transactions sent with `cast`) and `.links.md`. The full forge
output goes to `contracts/broadcast/$TESTNET_NAME.log`. `TESTNET_NAME` is required, `DEPLOY_NAME` from the env files is
ignored, and the script refuses to run if any of the three record files already exists, so an earlier deployment's
record is never overwritten.

## Run it

The script needs `OWNER_PK` (the funded founder wallet, which pays for the pool and funds the other two), `SETUP_PK`,
`AGENT_PK`, `RECOVERY` (an address that differs from all three keys; `DeployTestnet.s.sol` refuses otherwise) and
`TESTNET_NAME`.

```
# proof on a fork first (no real transactions)
anvil --fork-url https://sepolia.base.org --port 8562 &
RPC=http://127.0.0.1:8562 TESTNET_NAME=base-sepolia-fork SKIP_SELL=1 scripts/testnet/deploy.sh

# real run (the second plan was deployed this way)
RPC=https://sepolia.base.org TESTNET_NAME=<new name> SKIP_SELL=1 scripts/testnet/deploy.sh
contracts/script/verify-sourcify.sh <plan address> <plan creation tx>
```

The agent's own `AGENT_PK` must be the one in the plan (`connect()` in the agent refuses another key).

**Cost** of the first plan's run, measured on a fork of Base Sepolia (`scripts/testnet/fork-run.log` and `scripts/testnet/fork-gas.txt`; every address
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

## Limits of the testnet deployments

- **The token is a test token.** The pool's only liquidity is the founder's own, so the sales show the contracts at
  work, not a market.
- **Every buyer is ours.** The demo personas (Fund, Bluffer, Manipulator) and the first plan's test bidder are team
  wallets the founder funded with plain test ETH. No outside wallet has posted or bid yet.
- **First plan (`base-sepolia`, finished).** Tranche 1 was signed by a script (`SellTranche.s.sol`); tranches 2 to 4 were
  decided by the agent and sold by CCA auctions of 1000-2000 blocks (200-400 s at 0.2 s blocks; that contract's
  minimum was 500 blocks). Its plan change (txId 5) waits out its timelock until 1796583011 (6 Dec 2026 18:50:11 UTC);
  the founder can approve it after that with `updateBroadcasterDelayedApproval(5)` or cancel it with
  `updateBroadcasterCancellation(5)`. Its proceeds have no way out of the account.
- **Second plan (`base-sepolia-2`, live).** No script sold a tranche. Auctions must last 5,000 to 50,000 blocks (about
  17 minutes to 2.8 hours). Its plan change (txId 6) releases at 1796603111 (7 Dec 2026 00:25:11 UTC) and the owner's
  withdraw request (txId 8) at 1796605049 (7 Dec 2026 00:57:29 UTC). The agent runs on the founder's laptop; a tranche that
  falls due while it is not running waits.

Full accounts of every run are in [`runs.md`](runs.md).

## Running the agent on the second plan

```
cd agent
export DEPLOY_NAME=base-sepolia-2 RPC_URL=https://sepolia.base.org LOG_RPC_URL=https://base-sepolia-rpc.publicnode.com
# terminal 1, the demo buyers (team wallets; FUND_PK, BLUFFER_PK, MANIP_PK in .env, a Groq key)
BUYER_PROVIDER=groq LLM_CACHE=off npm run buyers -- watch
# terminal 2, the seller (an OpenAI or Groq key)
LLM_PROVIDER=openai SELLER_PROVIDER=openai REQUIRE_MODEL=1 LLM_CACHE=off npm run watch
```

Tranche 1 ran with `BOOK_SECONDS=600 REPLY_SECONDS=600`. Every transaction either process sends is appended to
`deployments/base-sepolia-2.txs` and `.links.md` (`agent/src/txlog.ts`). Run `watch` on one machine: holds and the
record live in the running process and the local files.

## The agent on the first plan (recorded 2026-12-06 IST, 2026-12-05 20:24 UTC)

Pointers and lengths in this section and the next are the first plan's (source at git tag `v1-base-sepolia`).

The agent CLI picks its Uniswap addresses from the deployment's `chainId` (`agent/src/config.ts`, `NETWORKS`) and stops
if the RPC serves another chain (`assertChain` in `agent/src/chain.ts`). Base Sepolia and Base mainnet both make a block
every 0.2 s (1000 blocks took 200 s), so the plan's shortest auction, 500 blocks, lasts about 100 s on both, not 17
minutes. The public RPC caps `eth_getLogs` at 200 blocks, so set `LOG_RPC_URL=https://base-sepolia-rpc.publicnode.com`
(50,000-block spans); the agent caches each scan, takes the newest 150 blocks from `RPC_URL`, and retries 429s
(`scanLogs` and `withRetry` in `agent/src/chain.ts`).

```
cd agent
set -a; . ./.env; set +a   # AGENT_PK; also set OPENAI_API_KEY
export DEPLOY_NAME=base-sepolia RPC_URL=https://sepolia.base.org LOG_RPC_URL=https://base-sepolia-rpc.publicnode.com
export LLM_PROVIDER=openai LLM_CACHE=off REQUIRE_MODEL=1
npx tsx src/cli.ts dry     # the model's decision for the next tranche, nothing sent
npx tsx src/cli.ts tick    # opens the book; after BOOK_SECONDS (default 1800) with no offers, decides and sells
npx tsx src/cli.ts settle  # after the auction's end block
```

What happened for tranche 2 (every transaction is in `deployments/base-sepolia.links.md`):

1. The agent opened the book. Nobody posted in the 30 minutes it stayed open.
2. The agent read the pool: the whole tranche would move the price 4.52%, above the 3x 1.50% a swap may cause, so the
   allowed venues were auction and wait. gpt-5.4-mini chose a 1000-block auction; the plan created it through the
   Uniswap CCA factory with the floor at the limit price, and the model's reason is in the `TrancheAuctioned` event.
3. A founder-funded test wallet bid 0.003 ETH two ticks over the floor. The auction cleared at the floor
   (`clearingPrice()` equals the floor). The sweep came to 1 wei under 0.003 ETH, so proceeds per token sold work out
   one wei per 1e18 units under the limit price (84660593386 vs 84660593387), from the CCA's rounding.
4. `settle` swept 0.002999999999999999 ETH to the account and returned 14,564.39 unsold PPTEST; the bidder exited and
   claimed 35,435.61 PPTEST.
5. Operator probe (not a model decision): the agent key asked for an auction one wei under the limit price. The plan
   reverted it with `OffPlan("floor below limit")`.

Why the empty-book path: in a rehearsal on an anvil fork of Base Sepolia, the same bidder posted an offer in the book
and said the founder funded it. The desk (gpt-oss-20b on Groq) asked it to prove outside funding, then chose `wait`, so
nothing sold. For the live run the bidder stayed out of the book and bid only in the public auction. A Groq dry run
(`cli.ts dry`, gpt-oss-20b) on the live chain also chose an auction, 1000 blocks. Neither the rehearsal nor the
dry run was saved, so this paragraph is the operator's account, not a recorded artifact.

`REQUIRE_MODEL=1` stops a sale when the model gives no allowed decision, instead of letting the fixed rules sell.

## The negotiated book on the first plan (tranches 3 and 4, 2026-12-05 21:23-22:36 UTC)

```
cd agent
# terminal 1, the demo buyers (team wallets; FUND_PK, BLUFFER_PK, MANIP_PK and a Groq or OpenAI key in .env)
set -a; . ./.env; set +a
export DEPLOY_NAME=base-sepolia RPC_URL=https://sepolia.base.org LOG_RPC_URL=https://base-sepolia-rpc.publicnode.com
BUYER_PROVIDER=groq TICK_SECONDS=15 npx tsx src/buyers-run.ts watch
# terminal 2, the seller, started once the offers are on chain
LLM_PROVIDER=openai SELLER_PROVIDER=openai REQUIRE_MODEL=1 LLM_CACHE=off \
  BOOK_SECONDS=240 REPLY_SECONDS=180 TICK_SECONDS=20 npx tsx src/cli.ts watch
# afterwards, from the chain alone (read-only)
npx tsx scripts/check-run.ts 2
```

Tranche 4 also ran with `AMOUNT=12000 AMOUNT_TRANCHE=4`, so a swap passed the impact gate. Every transaction, with what
it shows, is in `deployments/base-sepolia.links.md`; the decisions are in `deployments/base-sepolia.agent.json` and the
model's replies in `web/public/data/books/base-sepolia-t2-*.json` and `-t3-*.json`. `runs.md`, "Tranches 3 and 4",
gives the results and the tranche 4 caveat.
