
### Addresses (chain 84532)
- account: https://sepolia.basescan.org/address/0x7F53b15F7C10fF03109B8700c214Fa39ec283a7F
- plan: https://sepolia.basescan.org/address/0x045CA6c5CC4ECE682E315D11BC7A926ee509872C
- token: https://sepolia.basescan.org/address/0xBaBaa17F0e798F6C2b005558A77909eb831493dd
- pool: https://sepolia.basescan.org/address/0x0f52f5D2eD503d54275098DC319e049b6192Ef7E
- owner: https://sepolia.basescan.org/address/0x5298057429611Bf5606dda6FbF07Cc7B73e602Bc
- agent: https://sepolia.basescan.org/address/0x4a9b1E16f794b581527BB8D2E4974560D3e12fD4
- recovery: https://sepolia.basescan.org/address/0x31d857DF29e1396E4748F02A013eB0b2c442B06c

### Transactions
- test token deployed: https://sepolia.basescan.org/tx/0xdaf17d9d6ecb03b4a56b1b9951c5fbdb0d1fd6b68e23c08bdd2f4ca6506d4875
- founder wraps ETH for the pool: https://sepolia.basescan.org/tx/0xb40a7f12ba29ec9caa4c748301a821346efa19d0a962c1e568e9460f77c8b1cb
- Uniswap v3 pool created: https://sepolia.basescan.org/tx/0xdb438391bfe957a77c514ce60c84247e39594ffad390e40a155e9800560c5958
- founder approves the position manager: https://sepolia.basescan.org/tx/0x95df2ab0c33057b3f52814f929011e3c95b3b0b72e87055f60a04c9d91d4ee49
- founder approves the position manager: https://sepolia.basescan.org/tx/0xdf625d1f29733689e7787a0e544b4e263ed3e44c20bd8501405e1072ff359876
- liquidity added: https://sepolia.basescan.org/tx/0xf72288ecea9c5ebfef1c97d79730c908f6109c3eea3033de22768774d2feee92
- governed account minted by the official BasicFactory (cloneBlox): https://sepolia.basescan.org/tx/0x520d56bccf68269f10f0654abcbb9e319bcbd415a5375204392da9ee0df59f1a
- founder deposits tokens in the account: https://sepolia.basescan.org/tx/0x8dedb1c1b70b3fa81ae86cbe14ca69ba8453641e6c1ffdc436b6c251a5720b54
- role config: PLAN_AGENT created and scoped: https://sepolia.basescan.org/tx/0xf8ea5506fd2b2863d614a20fc6a3a374905a2ab7ae932240224f90316bbd25fc
- guard whitelist: transfer may reach the token only: https://sepolia.basescan.org/tx/0xf3b47ed92f7001ac8f8898cbd8820478c31120c22a9b7f5703de1d30c9e01898
- plan contract deployed: https://sepolia.basescan.org/tx/0xbdcdc9a19c81eb19af61bd6fdc3bd02feb11356b22a0aca94d70207f629a973b
- adoption requested: https://sepolia.basescan.org/tx/0xe566c7ec815c49ddbe639a0621bbc531663762b1dfbd7038a02ba91adbf19d72
- plan adopted as the only broadcaster: https://sepolia.basescan.org/tx/0x367503566ce8c38bf316cfc37c7db1860690ec2ed9572501d53914c710a66b06
- ALLOWED: agent-signed tranche sold through the plan: https://sepolia.basescan.org/tx/0x406987241ce55e62ee4e2d444bdd9efe4260e33fed34f2b5922956ae93fe9bc1
- REFUSED: founder tries to move the account's tokens to their own wallet (NoPermission): https://sepolia.basescan.org/tx/0xb761089ed09fdcc622ba4071d760f9742477fc35df1a881692a3432d8e4340f4
- proposed new plan deployed: https://sepolia.basescan.org/tx/0x03b2ce990fa6aa41ad8cd9f895787247bc6753ea7834b9853c257c95ab08cea1
- plan change filed (pending on the timelock): https://sepolia.basescan.org/tx/0xf68d97ef033342d0606c8639f1f9bb660fcd872f22546b8c605a1b132f40d669
- REFUSED: founder approves the plan change before the timelock (BeforeReleaseTime): https://sepolia.basescan.org/tx/0x43c80865af8bab784a8e1cb9560b47307b9f065d573b778ec73d4b7f280119d4

### The AI agent on Base Sepolia (recorded 2026-12-06 IST, 2026-12-05 20:24 UTC)
Tranche 2 decided by the agent CLI (`DEPLOY_NAME=base-sepolia`), model OpenAI gpt-5.4-mini (`LLM_CACHE=off`, `REQUIRE_MODEL=1`), sold by a Uniswap CCA auction. Decision and reason: `base-sepolia.agent.json`.
- agent opens the public book for tranche 2 (no one posted in the 30 min it stayed open): https://sepolia.basescan.org/tx/0x0f155170cec27dc305d210cd8634987606af9ffd1edfac7a63d5e6206394813d
- founder funds a throwaway test bidder with 0.01 test ETH: https://sepolia.basescan.org/tx/0x20ed4b808cf9fbaa8c0e41f27a804f89a302376e92ac207ec64db0cf6319e6e7
- ALLOWED: the agent's model picks a 1000-block CCA auction and the plan creates it through the Uniswap CCA factory, reason on chain (TrancheAuctioned): https://sepolia.basescan.org/tx/0xc700a51dee259b1d9e07abe63a7bfd72a82348676121a81f410c8d7bafee8a98
- CCA auction: https://sepolia.basescan.org/address/0xb0D914ddD753735A802078439943954DdA03e975
- agent opens the book for tranche 3: https://sepolia.basescan.org/tx/0xc854ac4810fe1b964daa2812a6d9349b53b1b7449c4f2bdc17c9b8ea0bdd2069
- test bidder bids 0.003 ETH in the CCA, two ticks over the floor: https://sepolia.basescan.org/tx/0xe7b887324ccb574561ed09f7a61048e046ace7f3ad88f4978cec3b11ebbc07f5
- REFUSED: the agent key asks for an auction floor one wei under the limit price (OffPlan "floor below limit"; operator probe, not a model decision): https://sepolia.basescan.org/tx/0x08ffbb055909c5a0d1f7e2528bea12931b38a4729da1c8e85b5c29f268ed48ba
- auction settled through the plan: 0.002999999999999999 ETH to the account, 14,564.39 unsold PPTEST returned (AuctionSettled): https://sepolia.basescan.org/tx/0x30101498cd0637fb813965267f90210283ee0d8c1f7d63dde0e1bf53a923dfa6
- bidder exits its bid: https://sepolia.basescan.org/tx/0xc6e961642626f6d60ba5c7b26496d48f5bfcfb97b1523285dbe05e2d22579118
- bidder claims 35,435.61 PPTEST: https://sepolia.basescan.org/tx/0x3849ed2e0e789cfc16f0d6c56c252860dd7c20a642c7375d8737fcae5dd03139
- REFUSED: the agent key asks for tranche 3 before it is due (OffPlan "too early"; operator probe, not a model decision): https://sepolia.basescan.org/tx/0xb7a1779fd01d53331cfa798994262ea66734dc154b1d98859579613c5f3200ce
