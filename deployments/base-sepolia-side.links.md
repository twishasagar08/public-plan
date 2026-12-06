# SIDE DEMO on Base Sepolia (chain 84532): review before settle, and a CCA auction on the current PublicPlan

A side demo on its own governed account, NOT the live plan's account (deployments/base-sepolia-2.*). Fresh keys:
a side agent key, a reviewer key, a setup broadcaster key and a recovery address. The founder is the same test wallet.
Contracts: the current contracts/src/PublicPlan.sol, unchanged. Base Sepolia makes a block every 0.2 s, so a 5000-block
auction runs about 17 minutes.

### Funding (the founder sends small test ETH to the side keys)
- founder funds the side setup broadcaster 0x544507243b159cace9026245985bcCE63B25540E with 0.005 test ETH: https://sepolia.basescan.org/tx/0x2e6ce0984677ec032d914a4f79f5bcf95c6130df680d4571c5908e570d6ea0bd
- founder funds the side agent key 0x271AC113564B389f3064dC363661c8Ab8b147C06 with 0.005 test ETH: https://sepolia.basescan.org/tx/0x16481ef8896e7b029324d098eaef13e41427bd1fbbcdbe93e8f65b539d286bae
- founder funds the side reviewer key 0x8E37a82A23289440267E389c3d78E4B9D1FAa29a with 0.002 test ETH: https://sepolia.basescan.org/tx/0xe3e2c785d6c850078145eb006d325770963d6b54fc75026d8a8d003641efa75f

### Setup: a fresh test token and its Uniswap v3 pool (founder)
- side test token deployed (PPTEST, new contract): https://sepolia.basescan.org/tx/0x601633c4f0aa4b557a2bf39f88632af2e8e138b28f4ec5a566226ee0203b5d0a
- founder wraps ETH for the pool: https://sepolia.basescan.org/tx/0x8568811ccdb5bd6da9b5fc01ed83887d8d5dd391b99ba3aa17764026839c8f1e
- Uniswap v3 pool created (0.3%): https://sepolia.basescan.org/tx/0xa892b4cb18e9baa1e4ceaf37a5d1b977d856d756a297ee664dd740dc71a6959f
- founder approves the position manager: https://sepolia.basescan.org/tx/0x3dcc190aafae31d14dc9910c171f5cf3d0f2fc557040998f9c830698a068afb1
- founder approves the position manager: https://sepolia.basescan.org/tx/0x1fcc2be39103cbb9e27326992bdaf0ba12c4c2aa17537ad0848278e8be59ef00
- liquidity added (full range): https://sepolia.basescan.org/tx/0x7a7d26e4df74b633327abe59755159b8c202994e96b7474f9c584075e4aaba9e

### Setup: the side account
- side governed account 0xf0C8610E0C8434b1Df58a25115a7a15CA0B62D5D minted by the official BasicFactory (cloneBlox): owner the founder, broadcaster the side setup key, recovery 0x7D096FD1674A00dbCf91b5d8bBC6BAd19c053bAd, timelock 86400 s: https://sepolia.basescan.org/tx/0xc9f456037ba584350cd8823aea49a2991f28752687619d5f66c2616629e0cbc5
- founder deposits 61,000 test tokens in the side account: https://sepolia.basescan.org/tx/0xee7f8433e2c8e5f57925d3f5074af1599a1fa05173eacf04f834b9cb56ce8d9a
- role config: SIDE_HELD_AGENT (side agent key: may only file a token transfer through the timelock, executeWithTimeLock) and SIDE_REVIEWER (reviewer key: may sign the meta-approval of a held transfer, or approve it directly after the timelock); the broadcaster may relay both: https://sepolia.basescan.org/tx/0xc58f33552e9490fc8b3e01967f9c17b38cf7bc872e96130bc2e7b3e7fc4a9bfe
- guard whitelist: transfer may reach the side token only: https://sepolia.basescan.org/tx/0xf1cf24702d5fbc6e561c09d5bc770e6cabe17c40df949a09276e1650dfdfbd3c
- guard: WETH.withdraw registered as time-delayed, WETH its only target: https://sepolia.basescan.org/tx/0x1c9bb221f5922de1ec597cf9f5851834d536c945df03cd7ebb5e0e154fa517a2
- role config: owner may withdraw proceeds (WETH unwrap, ETH transfer), only through the timelock: https://sepolia.basescan.org/tx/0x8f8200f6b91a663d594402ee2eeca0c69a1a98f4af2ec4edaa10d5db2116b463

### 1. Review before settle
- HELD: the side agent key files a transfer of 1,000 side tokens to 0x18238B0Ac0e59da84bf95c82D451BBcD81E5D822 (the team's bidder wallet) with executeWithTimeLock; Bloxchain holds it as txId 5, PENDING until releaseTime 1796617931 (unix), 86400 s later: https://sepolia.basescan.org/tx/0x4f973d9f46f52b2b837138861ac23aedfbfadb4b12b37c187f9fff4490744da4
- REFUSED: the reviewer key approves held txId 5 directly (approveTimeLockExecution) before its release time (BeforeReleaseTime(uint256,uint256): 1796617949 1796531551; gas used 93789 of 300000): https://sepolia.basescan.org/tx/0xb40cbd7e2157e7be430b1dd41d3a9e71052284fd88678eaa89971ba62fe90145
- SETTLED: the reviewer key signs the meta-approval of txId 5 and the side setup broadcaster relays it (approveTimeLockExecutionWithMetaTx); status COMPLETED and the 1,000 tokens arrived, 86393 s before the release time. The meta-tx approval path skips the release time by design (EngineBlox _txApprovalWithMetaTx); the direct path above enforces it: https://sepolia.basescan.org/tx/0xd1e71e6447849610d4df3b9abd55f19ba9eb892dc84eb5ab695e2056ac023282

### 2. A CCA auction on the current PublicPlan: setup
- role config: PLAN_AGENT for the side agent key (sign one-shot token transfers, which only the plan can relay once adopted): https://sepolia.basescan.org/tx/0xc21ffbc2164f67253dc652cac936df289777a20d8d6d5fefcdec2656be13175a
- side PublicPlan deployed from the current contracts/src/PublicPlan.sol: 6 tranches of 10,000 tokens, one every 2 h from now, limit 0.084660593387 ETH per 1M (85% of spot): https://sepolia.basescan.org/tx/0x0fc33890a525c36ab241ef81377fd0f816196086e6c252ef0c0bdd39f2bba124
- adoption requested (txId 7): https://sepolia.basescan.org/tx/0x34e0ecc091b1e6faef2db5560b1263eb541e994d3386bebbaa5d73497b75bd6a
- plan adopted as the side account's only broadcaster (from here no meta-approval can be relayed on this account: the plan relays only tranche transfers): https://sepolia.basescan.org/tx/0x5a84e39fe4b268008417cf11b46444cc94ee82b2a6ef78e77b87e40c32467243

### 2. A CCA auction on the current PublicPlan: the sale
- operator-run, not a model decision: the side agent key sells tranche 1 (10,000 tokens) through the plan by a 5000-block Uniswap CCA auction 0x0c656e46798f28eee09f61406aa1444dd46ce1e1, floor 0.08974022899 ETH per 1M (6% above the limit), ends at block 68054056 (TrancheAuctioned): https://sepolia.basescan.org/tx/0xdd3452f909bd1fa4416af7da57c1105b87bf7b1862a26f6034217245382f4119

### 2. The team's bidder wallet bids
- BID (the team's own bidder wallet 0x18238B0Ac0e59da84bf95c82D451BBcD81E5D822, a team wallet, not an independent buyer): 0.0006 ETH in the side plan's CCA auction, 50 ticks over the floor (max 0.134610478095 ETH per 1M): https://sepolia.basescan.org/tx/0xbced6847a939fe7183d66544554b5f1d7d6db661275f60f75078f3176372ab5c

### 2. Settlement
- auction for tranche 1 settled through the plan by the founder wallet (anyone may settle; AuctionSettled): 599999999999999 wei (0.000599999999999999 ETH) to the account, 3314042021583658102989 token units unsold and returned; tokens sold x limit = 566037169813275 wei, proceeds >= that: yes: https://sepolia.basescan.org/tx/0x735e0de5e7fc95fee1494653ded321875796472e9b6daf54c16ef3b027151fd7

### 2. The bidder exits and claims
- the team's bidder wallet exits its bid 0 (exitBid): unspent ETH back: https://sepolia.basescan.org/tx/0x7aabed9099254669da429347c35015a7b6bdb2cd6cfca8cee561cff1db65bfdd
- the team's bidder wallet claims its tokens for bid 0 (claimTokens): https://sepolia.basescan.org/tx/0xe73fac7a217edbedb6d7aa78ce3907c35226c32d7b79a1a25bafc67ef60a7569

### Addresses (chain 84532, side demo)
- side governed account (BasicFactory clone): https://sepolia.basescan.org/address/0xf0C8610E0C8434b1Df58a25115a7a15CA0B62D5D
- side PublicPlan (current source): https://sepolia.basescan.org/address/0x061464a0229417e81aD28B33fbc56AC9BFA619fa
- side test token: https://sepolia.basescan.org/address/0xb10F89083746e71935af605e62Cd719a14D59027
- side Uniswap v3 pool: https://sepolia.basescan.org/address/0xaDa03F3Bd7FDbBa4b5A8B8dc7D3f81C405F24Abe
- CCA auction for tranche 1: https://sepolia.basescan.org/address/0x0c656E46798f28EEE09f61406aA1444dd46ce1E1
- founder (the same test wallet as the other deployments): https://sepolia.basescan.org/address/0x5298057429611Bf5606dda6FbF07Cc7B73e602Bc
- side agent key: https://sepolia.basescan.org/address/0x271AC113564B389f3064dC363661c8Ab8b147C06
- side reviewer key: https://sepolia.basescan.org/address/0x8E37a82A23289440267E389c3d78E4B9D1FAa29a
- side setup broadcaster: https://sepolia.basescan.org/address/0x544507243b159cace9026245985bcCE63B25540E
- side recovery: https://sepolia.basescan.org/address/0x7D096FD1674A00dbCf91b5d8bBC6BAd19c053bAd
- the team's bidder wallet (a team wallet): https://sepolia.basescan.org/address/0x18238B0Ac0e59da84bf95c82D451BBcD81E5D822
