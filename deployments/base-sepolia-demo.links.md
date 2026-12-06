# Live demo plan on Base Sepolia (chain 84532): base-sepolia-demo

A fresh governed account for the live demo of 6 Dec 2026, NOT the live plan's account (deployments/base-sepolia-2.*),
set up with scripts/testnet/halt-demo.sh (SIDE_NAME=base-sepolia-demo). Same side keys (side agent, reviewer, setup
broadcaster, recovery) and the same founder test wallet, which is the account's owner. It reuses the first side demo's
test token and Uniswap v3 pool. The plan is built from the current contracts/src/PublicPlan.sol, which has halt(): 3
tranches of 1,000 tokens, 150 s apart, the first due at 18:08 IST. The setup steps below are operator-run; the sales are
the seller agent's (agent/, DEPLOY_NAME=base-sepolia-demo) and are recorded by it in base-sepolia-demo.txs.

### Setup: the demo account
- demo governed account 0x55722AD11e130C736779Df8aA5148eef07228DE3 minted by the official BasicFactory (cloneBlox): owner the founder, broadcaster the side setup key, recovery 0x7D096FD1674A00dbCf91b5d8bBC6BAd19c053bAd, timelock 86400 s: https://sepolia.basescan.org/tx/0xde8dbe394e15a2a0f94f2d525a8cd882ea2e691df6225f9c113863f1786cd696
- founder deposits 5,000 side test tokens in the demo account: https://sepolia.basescan.org/tx/0x6393708835e6d072f361aed3447c6de0051403fe0fe76bc9192cf952c033fdb2
- role config (the side demos' shared setup): SIDE_HELD_AGENT and SIDE_REVIEWER roles, and the broadcaster may relay token transfers: https://sepolia.basescan.org/tx/0xee693dbcf26280d0d0b395f3294190d17593ba6d42004c5f767ab1744fc3faad
- guard whitelist: transfer may reach the side token only: https://sepolia.basescan.org/tx/0x85f85fef1dbf3bf43db78dc8f593bd4c71b47f1a8ccea46696a2e38a558dc421
- guard: WETH.withdraw registered as time-delayed, WETH its only target: https://sepolia.basescan.org/tx/0x72b199ea51eb77e23c7ac1290d6930ebc8bf62d0ece9bc10b67a52884f741a87
- role config: owner may withdraw proceeds (WETH unwrap, ETH transfer), only through the timelock: https://sepolia.basescan.org/tx/0x995319baa53b699eb9524f8b6d5ceae3a5d50ccc5cd84d4c91350bf6ed863eac

### The plan, with halt()
- role config: PLAN_AGENT for the side agent key (sign one-shot token transfers, which only the plan can relay once adopted): https://sepolia.basescan.org/tx/0xdc5896bf59bb2a9435d91ec02dabb357c28077c9472e14fb6c338859443b27e4
- demo PublicPlan 0xB4980734ABa66E3ef43E3229f30d542529bc9794 deployed from the current contracts/src/PublicPlan.sol (with halt()): 3 tranches of 1,000 tokens, at least 150 s apart, the first not before 1796560680, limit 0.079521991631 ETH per 1M (80% of spot): https://sepolia.basescan.org/tx/0x7ba9f37f8ba1c9290cf74e9cc7f58b50ce8ad93610609b4cbb582b6ec0ac11c1
- adoption requested (txId 6): https://sepolia.basescan.org/tx/0x25529e8d8672d64564b76928e800f11d738dc71e65612f68a62cbac28aee39c3
- plan adopted as the demo account's only broadcaster: the owner signs the meta-approval and the setup key relays it (the immediate meta-tx path): https://sepolia.basescan.org/tx/0x8314c74fb4b2f5701ca64562d8ecf35b33a3d8780f71913074c82089378c704b

### Addresses (chain 84532, side demo 3)
- demo governed account (BasicFactory clone): https://sepolia.basescan.org/address/0x55722AD11e130C736779Df8aA5148eef07228DE3
- demo PublicPlan (current source, with halt()): https://sepolia.basescan.org/address/0xB4980734ABa66E3ef43E3229f30d542529bc9794
- side test token: https://sepolia.basescan.org/address/0xb10F89083746e71935af605e62Cd719a14D59027
- side Uniswap v3 pool: https://sepolia.basescan.org/address/0xaDa03F3Bd7FDbBa4b5A8B8dc7D3f81C405F24Abe
- founder, the account's owner (the same test wallet as the other deployments): https://sepolia.basescan.org/address/0x5298057429611Bf5606dda6FbF07Cc7B73e602Bc
- side agent key: https://sepolia.basescan.org/address/0x271AC113564B389f3064dC363661c8Ab8b147C06
- side setup broadcaster: https://sepolia.basescan.org/address/0x544507243b159cace9026245985bcCE63B25540E
- side recovery: https://sepolia.basescan.org/address/0x7D096FD1674A00dbCf91b5d8bBC6BAd19c053bAd
