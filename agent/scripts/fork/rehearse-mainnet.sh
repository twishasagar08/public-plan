#!/bin/zsh
# Rehearses the mainnet setup on a fork: a tiny plan (about $1 of DEGEN, so a swap is allowed), Groq as the seller,
# 30-minute book windows, and one tick plus one buyers run per simulated hour, exactly as the hourly workflow runs.
set -e
export PATH=$HOME/.foundry/bin:$PATH
R=http://127.0.0.1:8545
HERE=${0:A:h}
cd $HERE/../../../contracts
cast rpc anvil_reset '{"forking":{"jsonRpcUrl":"https://base-rpc.publicnode.com"}}' --rpc-url $R >/dev/null
set -a; . ./.env.forklive; . ../agent/.env.forklive; set +a
export DEPLOY_NAME=rehearse
bal(){ cast rpc anvil_setBalance $(cast wallet address $1) $2 --rpc-url $R >/dev/null; }
for k in $OWNER_PK $SETUP_PK $AGENT_PK $BIDDER_PK; do bal $k 0x56BC75E2D63100000; done
# fork only: recovery goes to anvil's well-known test account 9, a key distinct from every plan key
export RECOVERY=${RECOVERY:-0xa0Ee7A142d267C1f36714E4a8F75612F20a79720}
D=0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed
cast rpc anvil_setStorageAt $D $(cast index address $(cast wallet address $OWNER_PK) 0) 0x$(python3 -c 'print(format(2000*10**18,"064x"))') --rpc-url $R >/dev/null
START=$(( $(cast block latest -f timestamp --rpc-url $R) + 10800 )) BUY_WEI=0 TRANCHES=4 INTERVAL_SEC=10800 TRANCHE_BPS=2500 MIN_PRICE_WAD=314000000000 \
  forge script script/Deploy.s.sol --rpc-url $R --broadcast --slow 2>&1 | grep -E "^  plan|Error"
forge script script/Adopt.s.sol --rpc-url $R --broadcast --slow 2>&1 | grep -E "adopted|Error"
# the fork charges ~1 gwei against Base's ~0.006, so these are mainnet balances scaled up for gas only
bal $FUND_PK 0x16345785D8A0000; bal $BLUFFER_PK 0x2386F26FC10000; bal $MANIP_PK 0x2386F26FC10000
W=0x4200000000000000000000000000000000000006
cast send $W "deposit()" --value 10000000000000 --private-key $OWNER_PK --rpc-url $R >/dev/null
cast send $W "transfer(address,uint256)" $(cast wallet address $BLUFFER_PK) 10000000000000 --private-key $OWNER_PK --rpc-url $R >/dev/null
cd ../agent
export LLM_CACHE=off SELLER_PROVIDER=groq SELLER_MODEL=openai/gpt-oss-120b BUYER_PROVIDER=groq BUYER_MODEL=openai/gpt-oss-120b BOOK_SECONDS=1800 REPLY_SECONDS=1800
unset SELLER_EFFORT
for h in {1..5}; do
  echo "== hour $h"
  npx tsx --env-file=.env.forklive src/cli.ts tick 2>&1 | tail -4
  npx tsx --env-file=.env.forklive src/buyers-run.ts 2>&1 | cut -c1-260 | tail -8
  cast rpc evm_increaseTime 3600 --rpc-url $R >/dev/null; cast rpc anvil_mine 1 --rpc-url $R >/dev/null
done
npx tsx --env-file=.env.forklive src/cli.ts status 2>&1 | tail -4
