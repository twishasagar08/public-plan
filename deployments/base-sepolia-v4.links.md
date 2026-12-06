# Uniswap v4 hook on Base Sepolia (chain 84532): PlanGuardHook makes a v4 pool respect the public plan

A v4 pool (native ETH / a fresh test token, 0.3%, tick spacing 60) whose hook reads a real PublicPlan, deployed from the
current contracts/src/PublicPlan.sol for a fresh side account (a BasicFactory clone, owner the founder). This plan is
NOT adopted as that account's broadcaster and is not the live plan (deployments/base-sepolia-2.*). The plan's agent
here is the founder test key, so the founder's sells are the plan's side. Every swap under Swaps is operator-run: the
operator chose each size and order. The one exception is at the end (Model-decided sale): OpenAI gpt-5.4-mini chose
the size of one plan-side sale, sent with the same founder key; the refused repeat after it is an operator probe.

The hook (contracts/src/PlanGuardHook.sol) lets everyone trade, except that a plan-side sell of the token must be
exact-input, at most one tranche (trancheMax), not before the plan's nextAt or sooner than the plan's interval after
the last plan-side sell, and must leave the pool price at or above the plan's limit (minPriceWad), with an average
price at or above it too, and the plan-side total stays within tranches * trancheMax. Plan-side means: the caller of
the PoolManager is the plan or its account, or the transaction comes from the plan's agent key (tx.origin, any
router). hookData is ignored (a declared seller cannot be verified).
What it cannot check: who pays a router's swap. Tokens moved to a fresh wallet, or sold from another key or through a
relayer, trade as an ordinary trader's; sales in any other pool or venue (v3, another v4 pool, OTC) never reach this
hook; it does not update the plan's own state (sold, nextAt, remaining), so the timing shown is the hook's own
interval clock. The plan's design closes the wallet gap upstream (the account's tokens leave only through the plan,
its only broadcaster), but this PublicPlan has no v4 sell path yet and is not adopted: the plan side in this demo is
the founder key acting as the plan's agent, operator-run (one sale, at the end, sized by the model).

Uniswap v4 addresses from docs.uniswap.org (v4 deployments, Base Sepolia): PoolManager
0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408, PoolSwapTest 0x8B5bcC363ddE2614281aD875bad385E0A785D3B9, PoolModifyLiquidityTest
0x37429cD17Cb1454C34E7F50b09725202Fd533039. The hook is deployed through the canonical CREATE2 deployer
0x4e59b44847b379578588920cA78FbF26c0B4956C at a mined salt so its address grants beforeSwap and afterSwap only.

### Setup
- side account 0xDDcADdad61C0f3F7eF94F453561B3F7A58f8DEEb minted by the official BasicFactory (cloneBlox): owner the founder, broadcaster the side setup key, timelock 86400 s: https://sepolia.basescan.org/tx/0x3317a8044cd7b2d7b462616ea1156a30bd6dd6f5ab4a6e2d58f3f20ce2a9a2cc
- test token deployed (PPTEST, 1,000,000 to the founder): https://sepolia.basescan.org/tx/0xe1230415c7a606cdd66944d8a43895c856a4853394fe55d7be1045dc9b8aad5c
- PublicPlan deployed from the current contracts/src for the side account: agent the founder key, 3 tranches of at most 6,000 tokens, 600 s apart, limit 0.8e-6 ETH per token (minPriceWad 800000000000): https://sepolia.basescan.org/tx/0x174574f87673f54765550106426db3e10f14a1c601b518d600b9ad150cf0fe12
- PlanGuardHook deployed through the CREATE2 deployer at the mined salt (address low bits 0xC0: beforeSwap + afterSwap): https://sepolia.basescan.org/tx/0xd84aa7f1c4744a92e9be784190166a270cfef785d6ca90395be8f45f08fe5ad2
- v4 pool initialized with the hook at 1,000,000 tokens per ETH (1e-6 ETH per token): https://sepolia.basescan.org/tx/0x2f4331d436bddbc6e33735f2d7780d98a6aba1d178d88dd405056432538b0479
- founder approves PoolModifyLiquidityTest for the token: https://sepolia.basescan.org/tx/0xc315fc785376de70d259993892e1d1d57b7504911affd71c09835beaf33c48d6
- founder approves PoolSwapTest for the token: https://sepolia.basescan.org/tx/0x9626c353a509ab623709f4c255660f96833009cac9d2dff9dba46b22c7aba174
- liquidity added in ticks 132120..144180 (about 0.0098 ETH and 9,900 tokens): https://sepolia.basescan.org/tx/0x030f4c6d88db9be14a1b71c2c428e920a1bb407ca1e2cdf6a6814e337a0204fe

Hook 0xD67817000E16aC960023B10018Fe649AAe1D40C0, plan 0xa201E2D16A820506DeC8aD2152430af24915AB0c, token 0xB97A7e1a3631489b0825b484129B4623b9D53aA9, side account 0xDDcADdad61C0f3F7eF94F453561B3F7A58f8DEEb; pool id 0x0a415dd44f9cc9642bedeaccbf0048be2445d377af57f68528a2735689f3e8c6.

### Swaps
- ordinary trader (side reviewer key 0x8E37a82A23289440267E389c3d78E4B9D1FAa29a) buys tokens for 0.0005 ETH: passes, the hook does not restrict non-plan swaps: https://sepolia.basescan.org/tx/0x90aca085995f698057b829786b7506324876df11cf067e4bc60cfcbdd1793f2e
- REFUSED by the hook: plan side (the founder, the plan's agent key) sells 7,000 tokens, over the 6,000 trancheMax (PoolManager WrappedError around PlanGuardHook OffPlan("tranche too big"); gas used 58460 of 500000): https://sepolia.basescan.org/tx/0x4a475a487eb179bc8b6903c69901a8e3a5e1b487001e11513c7235b2bcfb60cb
- REFUSED by the hook: plan side sells 5,000 tokens, which would push the pool price under the plan's 0.8e-6 ETH limit (PoolManager WrappedError around PlanGuardHook OffPlan("below limit price"); gas used 116613 of 500000): https://sepolia.basescan.org/tx/0xc5b929a2610b3508181dcf2d2905ec57673ca5d1535b0d8fa3026d89fcc49b2b
- plan side sells 500 tokens, inside the plan: passes; the hook emits PlanSale (amount, proceeds, price) in the pool's own hook: https://sepolia.basescan.org/tx/0x24e0d54563fb3b36ceedb16877853acffee8839f53ee838ea6282db023e93ae9
- REFUSED by the hook: plan side sells 500 tokens again right after, sooner than the plan's 600 s interval (PoolManager WrappedError around PlanGuardHook OffPlan("too early: interval"); gas used 64276 of 500000): https://sepolia.basescan.org/tx/0x121ad9469173a99d550bbb079c97eea40ecbb6d944a2e22f0e7ef307672da408

After the plan-side sell, the hook's own counters read planSold 500 tokens and planProceeds 0.000504953759118665 ETH
(about 1.01e-6 ETH per token, above the 0.8e-6 limit).

### Contracts
- PlanGuardHook (Sourcify exact match): https://sepolia.basescan.org/address/0xD67817000E16aC960023B10018Fe649AAe1D40C0 , https://repo.sourcify.dev/84532/0xD67817000E16aC960023B10018Fe649AAe1D40C0
- side PublicPlan (current source): https://sepolia.basescan.org/address/0xa201E2D16A820506DeC8aD2152430af24915AB0c , https://repo.sourcify.dev/84532/0xa201E2D16A820506DeC8aD2152430af24915AB0c
- test token: https://sepolia.basescan.org/address/0xB97A7e1a3631489b0825b484129B4623b9D53aA9
- side account (BasicFactory clone): https://sepolia.basescan.org/address/0xDDcADdad61C0f3F7eF94F453561B3F7A58f8DEEb

### Model-decided sale (agent/scripts/v4-model-sale.ts)
The model (openai gpt-5.4-mini, reasoning effort low) was given the side plan's public terms, the hook's counters, the pool price and
eth_call quotes, and chose the size; the script checks it against trancheMax and an eth_call, then sends it with the
plan's agent key. The plan side is still the founder key acting as this side plan's agent (not the live plan's agent).
What the model saw:
> Plan (public, on chain): tranches 3 of at most 6,000 tokens each, at least 600 s apart, limit price 8e-7 ETH per token, next sale allowed from unix 1796538379.
> Sold so far through this pool's hook: 500 tokens for 0.000504953759118665 ETH; last plan-side sell at unix 1796538431; now is unix 1796557343.
> Pool (Uniswap v4, ETH / token, 0.3% fee, about 0.01 ETH of liquidity): current price 9.9966e-7 ETH per token.
> Quotes for a sell now (eth_call against the live pool and hook):
> - sell 250 tokens: 0.000247541940119471 ETH out, average 9.9017e-7 ETH per token
> - sell 500 tokens: 0.000491879106785423 ETH out, average 9.8376e-7 ETH per token
> - sell 1,000 tokens: 0.000971184879457667 ETH out, average 9.7118e-7 ETH per token
> - sell 2,000 tokens: 0.001893956743197392 ETH out, average 9.4698e-7 ETH per token
> - sell 3,000 tokens: 0.002771847599011441 ETH out, average 9.2395e-7 ETH per token
> - sell 4,000 tokens: 0.003608054037858502 ETH out, average 9.0201e-7 ETH per token
> - sell 5,000 tokens: the hook refuses (OffPlan "below limit price")
> - sell 6,000 tokens: the hook refuses (OffPlan "below limit price")

Model answer: sell 4000 tokens. Reason: "The plan window is open and 4,000 tokens is still accepted by the hook, while 5,000+ is refused for falling below the limit price. Selling 4,000 maximizes ETH now without violating the plan."
- the model's sale: plan side (founder key, this side plan's agent) sells 4000 tokens through PoolSwapTest; passes, the hook emits PlanSale: https://sepolia.basescan.org/tx/0xdbfe91c66808ac8b11e4ab6f129e25d7f2e7916b120d4856611571d61af862b2
- REFUSED by the hook: operator probe (not a model decision), the model's 4000-token sale sent again right after, sooner than the plan's 600 s interval (PoolManager WrappedError around PlanGuardHook OffPlan("too early: interval"); gas used 64276 of 500000): https://sepolia.basescan.org/tx/0x3b6579af95586db2a6598dfcef976687e06eac2839ce3c4cc14d211e85b788d3

After the model's sale the hook's counters read planSold 4,500 tokens and planProceeds 0.004113007796977167 ETH.
