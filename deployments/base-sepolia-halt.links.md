# SIDE DEMO 3 on Base Sepolia (chain 84532): the emergency stop, halt()

A third side account, NOT the live plan's account (deployments/base-sepolia-2.*). Same side keys (side agent, reviewer,
setup broadcaster, recovery) and the same founder test wallet, which is the account's owner. It reuses the first side
demo's test token and Uniswap v3 pool. The plan is built from the current contracts/src/PublicPlan.sol, which has
halt(); the live plan 0xE5F73123DCeEA89280eBB4157f553c0E1C4E73Ca predates it (its source is at git tag v2-base-sepolia-2).
Every step here is operator-run: no model decision.

### Setup: the side-3 account
- side-3 governed account 0xd28FC57FD23050dDde3e3fe9c08D60F53aD7e9CE minted by the official BasicFactory (cloneBlox): owner the founder, broadcaster the side setup key, recovery 0x7D096FD1674A00dbCf91b5d8bBC6BAd19c053bAd, timelock 86400 s: https://sepolia.basescan.org/tx/0x768c1e453beb21717ee355c154233328fa6ec381c96baa84cf099a525dbd85e1
- founder deposits 5,000 side test tokens in the side-3 account: https://sepolia.basescan.org/tx/0xf4d182663e5b7e0cedc11eb3453bf3fb4a99d88d26043bbc272d0f2baf16eef1
- role config (the side demos' shared setup): SIDE_HELD_AGENT and SIDE_REVIEWER roles, and the broadcaster may relay token transfers: https://sepolia.basescan.org/tx/0x96689221a21c9e7f3df94b1d89cf0a771d009fec9e1e4b8461414fba9d313801
- guard whitelist: transfer may reach the side token only: https://sepolia.basescan.org/tx/0xdb886c07a457920e9abbf19e2d809f137d760c23c5e260047b7fc15b2fe512a3
- guard: WETH.withdraw registered as time-delayed, WETH its only target: https://sepolia.basescan.org/tx/0xca26f2cbca3df1ff467ace12b5405109a24e4cb202d044dd88032d5ee42c765c
- role config: owner may withdraw proceeds (WETH unwrap, ETH transfer), only through the timelock: https://sepolia.basescan.org/tx/0xcfadbda6f050709d1a2e59d2986cd004e122e9296d7983feacb24fd3ef3a6cc7

### The plan, with halt()
- role config: PLAN_AGENT for the side agent key (sign one-shot token transfers, which only the plan can relay once adopted): https://sepolia.basescan.org/tx/0xa9001c7f006ea154584bc98308d6c31bc8b43abba2abe0ba0f078510e899be6c
- side-3 PublicPlan 0x27A3DAC1e8ba0319919a9bEf3542cc705D965943 deployed from the current contracts/src/PublicPlan.sol (with halt()): 3 tranches of 1,000 tokens, at least 60 s apart, limit 0.079680558483 ETH per 1M (80% of spot): https://sepolia.basescan.org/tx/0xe4c00642198edc757c34d3f5f1b77fcd58e906595e41c4c722872b6f25747caa
- adoption requested (txId 6): https://sepolia.basescan.org/tx/0xb07efa8932aadd144182530adc7ed5889011e9635e9a9e1f9ea209ed35dcef9c
- plan adopted as the side-3 account's only broadcaster: the owner signs the meta-approval and the setup key relays it (the immediate meta-tx path): https://sepolia.basescan.org/tx/0x0959f81dec26bc6b2befae26fb07cc53d5ba2329081b58e24b7757f14d3ba60e

### Before the stop: one tranche sold
- operator-run, not a model decision: the side agent key sells tranche 1 (1,000 tokens) through the plan by a Uniswap v3 swap (sellBySwap, TrancheSwapped); WETH to the account: https://sepolia.basescan.org/tx/0xf572dc7f2c7ec274075937db81ba7b5e9f24a5949e3e3424541799d051b50aef

### The emergency stop
- HALTED: the founder, the account's owner (read from the account at call time), calls halt() on the plan (Halted(by)): https://sepolia.basescan.org/tx/0x66ad85214fdcd8c7178ff9d1bdc788e90beb95e7ff65774aa1de7845ab73766d
- REFUSED: the side agent key, not the owner or recovery, calls halt() (OffPlan(string): "only the owner or recovery"; gas used 44998 of 300000): https://sepolia.basescan.org/tx/0x073bca237b4e9d6e12034e8613d7bc781b9bc3af2fcd06c7ba9642823726e377
- REFUSED: the side agent key tries tranche 2 through the plan after halt(), with tranche 2 due (nextAt 1796551045) and a valid agent-signed transfer (OffPlan(string): "halted"; gas used 47950 of 300000): https://sepolia.basescan.org/tx/0xb4d43ab1e06b8d4b11f1e40f82610489fec159a3f6257d76747a0fda4cb517ab

### Addresses (chain 84532, side demo 3)
- side-3 governed account (BasicFactory clone): https://sepolia.basescan.org/address/0xd28FC57FD23050dDde3e3fe9c08D60F53aD7e9CE
- side-3 PublicPlan (current source, with halt()): https://sepolia.basescan.org/address/0x27A3DAC1e8ba0319919a9bEf3542cc705D965943
- side test token: https://sepolia.basescan.org/address/0xb10F89083746e71935af605e62Cd719a14D59027
- side Uniswap v3 pool: https://sepolia.basescan.org/address/0xaDa03F3Bd7FDbBa4b5A8B8dc7D3f81C405F24Abe
- founder, the account's owner (the same test wallet as the other deployments): https://sepolia.basescan.org/address/0x5298057429611Bf5606dda6FbF07Cc7B73e602Bc
- side agent key: https://sepolia.basescan.org/address/0x271AC113564B389f3064dC363661c8Ab8b147C06
- side setup broadcaster: https://sepolia.basescan.org/address/0x544507243b159cace9026245985bcCE63B25540E
- side recovery: https://sepolia.basescan.org/address/0x7D096FD1674A00dbCf91b5d8bBC6BAd19c053bAd

### Verified source
- side-3 PublicPlan, Sourcify exact match (creation and runtime): https://repo.sourcify.dev/84532/0x27A3DAC1e8ba0319919a9bEf3542cc705D965943
