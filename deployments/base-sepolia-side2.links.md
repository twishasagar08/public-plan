# SIDE DEMO 2 on Base Sepolia (chain 84532): a model-decided sale held for review, then approved or cancelled

A second side account, NOT the live plan's account (deployments/base-sepolia-2.*) and not the first side account
(deployments/base-sepolia-side.*). Its broadcaster stays the side setup key: no plan is adopted here. Same side keys
(side agent, reviewer, setup broadcaster, recovery) and the same founder test wallet; it reuses the first side demo's
test token and Uniswap v3 pool. The sale decision is the model's (OpenAI gpt-5.4-mini, agent/src/held.ts); the hold is
a fixed rule in code; the operator chose the buyer (the team's own bidder wallet), the tranche sizes, the offered prices,
the rule's thresholds, and which case the reviewer approves and which it cancels. The buyer's "offer" is an operator
input written into the prompt: that wallet posted no offer on chain and paid nothing. The reviewer key is a team key.
This is the token leg only: no payment is part of it.

### Setup: the side-2 account
- side-2 governed account 0xAa9479EA87586D84EEF96f7e80b6baE9B043D5B6 minted by the official BasicFactory (cloneBlox): owner the founder, broadcaster the side setup key, recovery 0x7D096FD1674A00dbCf91b5d8bBC6BAd19c053bAd, timelock 86400 s: https://sepolia.basescan.org/tx/0x5946027ba3bd98f1b2032363bca2ab930e7fbb73105ab540c390ed6ef990c4d2
- founder deposits 30,000 side test tokens in the side-2 account: https://sepolia.basescan.org/tx/0xfe87716f8e6d40fe168d533967067b4663377de15794484fae7448f3755c8271
- role config: SIDE_HELD_AGENT (side agent key: may only file a token transfer through the timelock, executeWithTimeLock) and SIDE_REVIEWER (reviewer key: may sign the meta-approval of a held transfer, or approve it directly after the timelock); the broadcaster may relay both: https://sepolia.basescan.org/tx/0x8d87b0700991b00b785c37d89233a204e6766dea05f978d8603e32acf5029c45
- guard whitelist: transfer may reach the side token only: https://sepolia.basescan.org/tx/0x5774a09bcb9ba45948260548acf8f2d06e4fe16048925db57f42b69683542d92
- guard: WETH.withdraw registered as time-delayed, WETH its only target: https://sepolia.basescan.org/tx/0x8b52768749030afe362444aa81494e726a9220db972fb4f1a0167466b24f455e
- role config: owner may withdraw proceeds (WETH unwrap, ETH transfer), only through the timelock: https://sepolia.basescan.org/tx/0xeb0e93a7d4ab67beefed498eae8427567c02a69356709c8dc2761e035422e631
- role config, signed by the founder (owner): new role SIDE_REVIEW_CANCEL for the reviewer key, which may cancel a held token transfer during its hold (cancelTimeLockExecution; EXECUTE_TIME_DELAY_CANCEL on transfer and on the cancel handler): https://sepolia.basescan.org/tx/0x3e4c8caad8357888a5f667a147cf5bf8377a3f8a85e4ee6eae8724f1d8874ba5

The limit the agent applies on this account (operator-set, 95% of the spot price at setup): 0.094620663197 ETH per 1M tokens.

### Case A: the model decides, the rule holds it
- MODEL-DECIDED SALE, HELD: OpenAI gpt-5.4-mini decided to sell 15,000 tokens to 0x18238B0Ac0e59da84bf95c82D451BBcD81E5D822 (the team's own bidder wallet) at 0.1 ETH per 1M; the rule held it (the tranche is 1.50% of the pool's token depth, above the 1% the rule allows without review); the side agent key filed the transfer with executeWithTimeLock, PENDING as txId 6 until releaseTime 1796622405 (unix): https://sepolia.basescan.org/tx/0xb5ffb779be9777e28ad1e7a13b08754daee7eea477645fbe05cb803f2d555460
- the model's reason on chain (UTF-8 calldata of a memo from the side agent key to itself, naming txId 6): "The buyer’s block offer is above the current spot price and above the founder’s minimum, so it secures a better outcome than waiting. Accepting it also avoids the price impact and uncertainty of selling the tranche through the pool.": https://sepolia.basescan.org/tx/0x4a628b59ce452aeb55c891ad14625f81023288269aeab0005c301fc8f350e7ef

### Case A: the reviewer tries to approve directly before the release
- REFUSED: the reviewer key approves held txId 6 directly (approveTimeLockExecution) before its release time (BeforeReleaseTime(uint256,uint256): 1796622405 1796536014; gas used 93789 of 300000): https://sepolia.basescan.org/tx/0xdfe3e4574fb448c8d0842f2a98c48e4c66f27793bfac118ffa1bcfea36d9caef

### Case A: the reviewer approves
- REVIEWER APPROVED: the reviewer key signs the meta-approval of txId 6 and the side setup broadcaster relays it (approveTimeLockExecutionWithMetaTx); COMPLETED and the tokens arrived, 86386 s before the release time. Bloxchain 2.0.0's meta-tx approval path skips the release time by design (EngineBlox _txApprovalWithMetaTx); the direct early approval above was refused: https://sepolia.basescan.org/tx/0xa443e277e2764aebdc16469d5d74c3fca7952f4f4f6cfa3cbd3742ab5c59baab

### Case B: the model decides, the rule holds it
- MODEL-DECIDED SALE, HELD: OpenAI gpt-5.4-mini decided to sell 12,000 tokens to 0x18238B0Ac0e59da84bf95c82D451BBcD81E5D822 (the team's own bidder wallet) at 0.099 ETH per 1M; the rule held it (the tranche is 1.20% of the pool's token depth, above the 1% the rule allows without review; the price is 4.63% above the limit, within the 5% margin the rule holds for review); the side agent key filed the transfer with executeWithTimeLock, PENDING as txId 7 until releaseTime 1796622448 (unix): https://sepolia.basescan.org/tx/0x9680e2535cf6a14e84b25e5db86690ac948df2fa56618f3cdaaccfe0b9d63ca1
- the model's reason on chain (UTF-8 calldata of a memo from the side agent key to itself, naming txId 7): "The offer is above the founder’s minimum price and is better than the expected net from selling the tranche into the pool right now. Accepting it locks in the sale price for token holders without pushing the market down.": https://sepolia.basescan.org/tx/0x026f99bddff2ad6eb50e0535e5ff5f86d380c93836650e68556001c5fae793b1

### Case B: the reviewer cancels
- REVIEWER CANCELLED: the reviewer key cancels held txId 7 during its hold (cancelTimeLockExecution), 86390 s before the release time; status CANCELLED, the account still holds 15,000 tokens and the buyer received nothing: https://sepolia.basescan.org/tx/0x74384e2ac2a5631a58867188ba489d27e17a4fc3df52726839895025f939e285

### Addresses (chain 84532, side demo 2)
- side-2 governed account (BasicFactory clone): https://sepolia.basescan.org/address/0xAa9479EA87586D84EEF96f7e80b6baE9B043D5B6
- side test token (from the first side demo): https://sepolia.basescan.org/address/0xb10F89083746e71935af605e62Cd719a14D59027
- side Uniswap v3 pool (from the first side demo): https://sepolia.basescan.org/address/0xaDa03F3Bd7FDbBa4b5A8B8dc7D3f81C405F24Abe
- founder (the same test wallet as the other deployments): https://sepolia.basescan.org/address/0x5298057429611Bf5606dda6FbF07Cc7B73e602Bc
- side agent key: https://sepolia.basescan.org/address/0x271AC113564B389f3064dC363661c8Ab8b147C06
- side reviewer key (a team key): https://sepolia.basescan.org/address/0x8E37a82A23289440267E389c3d78E4B9D1FAa29a
- side setup broadcaster: https://sepolia.basescan.org/address/0x544507243b159cace9026245985bcCE63B25540E
- side recovery: https://sepolia.basescan.org/address/0x7D096FD1674A00dbCf91b5d8bBC6BAd19c053bAd
- named buyer: the team's bidder wallet (a team wallet): https://sepolia.basescan.org/address/0x18238B0Ac0e59da84bf95c82D451BBcD81E5D822

### Case C: the model decides, the rule holds it
- MODEL-DECIDED SALE, HELD: OpenAI gpt-5.4-mini decided to sell 15,000 tokens to 0x962faA7698119CC12c38C04CAcC6FdAeb5733371 at 0.106 ETH per 1M (buyer and price read by held.ts from that wallet's Posted offer in the live plan's book, https://sepolia.basescan.org/tx/0x0e14d54ba99545b5da5295abc7bd94709c172b7a95b8a3c18b4347e44c27d576); the rule held it (the tranche is 1.50% of the pool's token depth, above the 1% the rule allows without review); the side agent key filed the transfer with executeWithTimeLock, PENDING as txId 8 until releaseTime 1796643784 (unix): https://sepolia.basescan.org/tx/0x0712c698deeb88503811add2d2c27c74c1cd4b413708049b02b6b7d15b618ab9
- the model's reason on chain (UTF-8 calldata of a memo from the side agent key to itself, naming txId 8): "This buyer’s standing offer is above both the founder’s floor price and the current pool execution value, so accepting it protects token holders from unnecessary slippage. The tranche can clear at 0.1060 ETH per 1M now instead of waiting for uncertain market execution.": https://sepolia.basescan.org/tx/0x4f332b2c8a5acf99c4619a10b9f7205e374e561c9a0f64fb847dd00bccefeaa8

### Case C: the reviewer cancels
- REVIEWER CANCELLED: the reviewer key cancels held txId 8 during its hold (cancelTimeLockExecution), 86392 s before the release time; status CANCELLED, the account still holds 15,000 tokens and the buyer received nothing: https://sepolia.basescan.org/tx/0xc90636ab22081fd46f04d5f6a080ed31012794b9519a14ecbe64c1c3f070c28f

### Case C: what is real and what is not
- The buyer and price are not operator-typed: held.ts read them from one real Posted event in the live plan's public book
  (plan 0xE5F73123DCeEA89280eBB4157f553c0E1C4E73Ca, tranche 6), sent by 0x962faA7698119CC12c38C04CAcC6FdAeb5733371.
  That wallet is a team test wallet, funded by the founder (the live plan's page labels it so). Its post offered 0.106
  ETH per 1M for up to 0.003 ETH of the live plan's token, and its text prefers an auction; tranche 6 has since settled.
  The side token here is a different token, so the post is replayed as input: the operator chose that post and the
  tranche size (15,000 tokens, 0.00159 ETH at its price, inside its 0.003 ETH cap). The header's "posted no offer on
  chain" applies to cases A and B.
- No payment leg: the buyer would have paid nothing; only the token transfer was held, then cancelled.
- The hold is 1 day (86400 s). The reviewer cancelled it 86392 s before the release time; a hold run out to its end
  was not shown.
