#!/bin/zsh
# A fresh Base fork with a plan on the current contracts and the demo buyers funded. Needs anvil on :8545
# (anvil --fork-url https://base-rpc.publicnode.com --block-time 2), contracts/.env.forklive and agent/.env.forklive.
# FORK_RPC and FORK_NAME point it at another fork and deployment file (defaults :8545 and forklive).
set -e
export PATH=$HOME/.foundry/bin:$PATH
R=${FORK_RPC:-http://127.0.0.1:8545}
cd ${0:A:h}/../../../contracts
cast rpc anvil_reset '{"forking":{"jsonRpcUrl":"https://base-rpc.publicnode.com"}}' --rpc-url $R >/dev/null
set -a; . ./.env.forklive; . ../agent/.env.forklive; set +a
export DEPLOY_NAME=${FORK_NAME:-forklive}
bal(){ cast rpc anvil_setBalance $(cast wallet address $1) $2 --rpc-url $R >/dev/null; }
for k in $OWNER_PK $SETUP_PK $AGENT_PK $BIDDER_PK; do bal $k 0x56BC75E2D63100000; done
# fork only: recovery goes to anvil's well-known test account 9, a key distinct from every plan key
export RECOVERY=${RECOVERY:-0xa0Ee7A142d267C1f36714E4a8F75612F20a79720}
# the founder holds 160M DEGEN (written to storage, so the pool price is untouched); a 40M tranche moves the pool about 7%
D=0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed
cast rpc anvil_setStorageAt $D $(cast index address $(cast wallet address $OWNER_PK) 0) 0x$(python3 -c 'print(format(160_000_000*10**18,"064x"))') --rpc-url $R >/dev/null
START=$(( $(cast block latest -f timestamp --rpc-url $R) + ${LEAD:-240} )) BUY_WEI=0 TRANCHES=${TRANCHES:-4} INTERVAL_SEC=${INTERVAL_SEC:-900} \
  TRANCHE_BPS=2500 MIN_PRICE_WAD=${MIN_PRICE_WAD:-314000000000} forge script script/Deploy.s.sol --rpc-url $R --broadcast --slow 2>&1 | grep -E "^  (account|plan)|Error"
forge script script/Adopt.s.sol --rpc-url $R --broadcast --slow 2>&1 | grep -E "adopted|Error"
# demo buyers: the fund is well funded, the bluffer is nearly empty, the outside wallet posts by hand
bal $FUND_PK 0x56BC75E2D63100000; bal $BLUFFER_PK 0x470DE4DF820000; bal $MANIP_PK 0xB1A2BC2EC50000; bal $OUTSIDE_PK 0x2C68AF0BB140000
W=0x4200000000000000000000000000000000000006
cast send $W "deposit()" --value 3000000000000000 --private-key $OWNER_PK --rpc-url $R >/dev/null
cast send $W "transfer(address,uint256)" $(cast wallet address $BLUFFER_PK) 3000000000000000 --private-key $OWNER_PK --rpc-url $R >/dev/null
echo "buyers funded; the founder sent the bluffer 0.003 WETH"
