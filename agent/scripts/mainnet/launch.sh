#!/bin/zsh
# Base mainnet launch sized for about 0.0016 ETH in the owner's wallet (Twisha's). Every step is a plain transaction.
# Dry run on a fork first:  anvil --fork-url https://base-rpc.publicnode.com --port 8547 --chain-id 8453 &
#                           RPC=http://127.0.0.1:8547 DEPLOY_NAME=dryrun agent/scripts/mainnet/launch.sh
# Real run (only when the user says so):  RPC=https://mainnet.base.org agent/scripts/mainnet/launch.sh
set -e
export PATH=$HOME/.foundry/bin:$PATH
R=${RPC:?set RPC}
here=${0:A:h}
cd $here/../../../contracts
name=${DEPLOY_NAME:-base} # read before the env files, which set their own DEPLOY_NAME
set -a; . ./.env; . ../agent/.env; . ~/projects/.cache/keys/twisha-base.env; set +a
export OWNER_PK=$TWISHA_PK DEPLOY_NAME=$name
echo "deployment name: $DEPLOY_NAME"
owner=$(cast wallet address $OWNER_PK)
# recovery must be its own key, held apart from the owner (Deploy.s.sol refuses the owner, setup or agent key)
export RECOVERY=${RECOVERY:?set RECOVERY to the recovery address}
eth(){ cast balance $1 --ether --rpc-url $R; }
echo "owner $owner holds $(eth $owner) ETH"

# who gets what (wei): the seller agent pays for posts and swaps, the broadcaster relays the account's meta-transactions,
# the fund must hold what it offers (its coverage is checked on chain), the others only post
send(){ cast send $1 --value $2 --private-key $OWNER_PK --rpc-url $R >/dev/null && echo "  sent $2 wei to $1"; }
send $(cast wallet address $SETUP_PK) ${SETUP_WEI:-60000000000000}
send $(cast wallet address $AGENT_PK) ${AGENT_WEI:-200000000000000}
send $(cast wallet address $FUND_PK) ${FUND_WEI:-150000000000000}
send $(cast wallet address $BLUFFER_PK) ${BLUFFER_WEI:-40000000000000}
send $(cast wallet address $MANIP_PK) ${MANIP_WEI:-25000000000000}

# the limit price: 85% of the pool's spot price right now (quote 1000 DEGEN on the 0.3% pool)
D=0x4ed4E862860beD51a9570b96d89aF5E1B0Efefed W=0x4200000000000000000000000000000000000006
out=$(cast call 0x3d4e44Eb1374240CE5F1B871ab261CD16335B76a "quoteExactInputSingle((address,address,uint256,uint24,uint160))(uint256,uint160,uint32,uint256)" \
  "($D,$W,1000000000000000000000,3000,0)" --rpc-url $R | head -1 | cut -d' ' -f1)
min=$(python3 -c "print(int($out) // 1000 * 85 // 100)")
echo "spot $(python3 -c "print($out/1e3/1e18*1e6)") ETH per 1M DEGEN; limit $(python3 -c "print($min/1e12)") per 1M"

# buy the tokens to sell, deploy the account and the plan, adopt it: 3 hourly tranches starting in 2 hours
START=$(( $(cast block latest -f timestamp --rpc-url $R) + ${LEAD:-7200} )) BUY_WEI=${BUY_WEI:-340000000000000} TRANCHES=3 \
  INTERVAL_SEC=${INTERVAL_SEC:-3600} TRANCHE_BPS=3334 MIN_PRICE_WAD=$min \
  forge script script/Deploy.s.sol --rpc-url $R --broadcast --slow 2>&1 | grep -E "^  (account|plan)|Error|error"
forge script script/Adopt.s.sol --rpc-url $R --broadcast --slow 2>&1 | grep -E "adopted|Error|error"

# the founder funds the bluffer a little WETH, which the seller can see in the logs
cast send $W "deposit()" --value 10000000000000 --private-key $OWNER_PK --rpc-url $R >/dev/null
cast send $W "transfer(address,uint256)" $(cast wallet address $BLUFFER_PK) 10000000000000 --private-key $OWNER_PK --rpc-url $R >/dev/null
echo "founder sent the bluffer 0.00001 WETH"
echo "owner left with $(eth $owner) ETH"
echo "next: ProposeChange (cooling-off starts), commit .github/workflows/agent.yml, set repo secrets, switch web/public/data/site.json to live"
