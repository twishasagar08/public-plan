#!/bin/zsh
# The whole mainnet launch on a Base fork priced like Base (0.006 gwei), with the owner's real balance:
#   anvil --fork-url https://base-rpc.publicnode.com --port 8547 --chain-id 8453 --base-fee 6000000 --gas-price 6000000 --disable-min-priority-fee
#   agent/scripts/mainnet/dryrun.sh
# launch.sh, ProposeChange, then all three tranches with the seller and the buyers on Groq, and every wallet's balance after.
set -e
export PATH=$HOME/.foundry/bin:$PATH
R=${RPC:-http://127.0.0.1:8547}
here=${0:A:h}
[[ $(cast chain-id --rpc-url $R) == 8453 ]] || { echo "need a Base fork on $R"; exit 1; }
start=$(cast block-number --rpc-url $R)
# fork only: recovery goes to anvil's well-known test account 9; the real launch must name its own
RPC=$R DEPLOY_NAME=dryrun RECOVERY=${RECOVERY:-0xa0Ee7A142d267C1f36714E4a8F75612F20a79720} $here/launch.sh
cd $here/../../../contracts
set -a; . ./.env; . ~/projects/.cache/keys/twisha-base.env; set +a
OWNER_PK=$TWISHA_PK DEPLOY_NAME=dryrun forge script script/ProposeChange.s.sol --rpc-url $R --broadcast --slow 2>&1 | grep -E "proposed|Error"
cd $here/../..
set -a; . ~/projects/.cache/keys/free.env; set +a
export DEPLOY_NAME=dryrun RPC_URL=$R LLM_CACHE=off SELLER_PROVIDER=groq SELLER_MODEL=${DRY_MODEL:-openai/gpt-oss-120b} BUYER_PROVIDER=groq \
  BUYER_MODEL=${DRY_MODEL:-openai/gpt-oss-120b} BOOK_SECONDS=1200 REPLY_SECONDS=1200
skip(){ cast rpc evm_increaseTime $1 --rpc-url $R >/dev/null; cast rpc evm_mine --rpc-url $R >/dev/null; }
# anvil suggests a 1 gwei priority fee (Base suggests ~0.001), which small wallets cannot cover on the fork,
# so top them up here and price the gas they really used at Base's rates at the end (gas-report.ts)
set -a; . ./.env; set +a
export DEPLOY_NAME=dryrun RPC_URL=$R # agent/.env points at real Base; keep the fork
for k in AGENT_PK FUND_PK BLUFFER_PK MANIP_PK SETUP_PK; do cast rpc anvil_setBalance $(cast wallet address $(eval echo \$$k)) 0xDE0B6B3A7640000 --rpc-url $R >/dev/null; done
skip 7300 # to the first tranche
for step in {1..12}; do
  echo "== step $step"
  npx tsx --env-file=.env src/cli.ts tick 2>&1 | grep -vE "^\s+at " | tail -3 | cut -c1-220
  npx tsx --env-file=.env src/buyers-run.ts 2>&1 | grep -vE "offered:|answered:" | cut -c1-200 | tail -4
  skip 1300
done
npx tsx --env-file=.env src/cli.ts status 2>&1 | tail -6
set -a; . ./.env; set +a
for k in TWISHA_PK SETUP_PK AGENT_PK FUND_PK BLUFFER_PK MANIP_PK; do
  a=$(cast wallet address $(eval echo \$$k)); echo "$k $a $(cast balance $a --ether --rpc-url $R) ETH"
done
WALLETS=$(for k in TWISHA_PK SETUP_PK AGENT_PK FUND_PK BLUFFER_PK MANIP_PK; do echo -n "$k=$(cast wallet address $(eval echo \$$k)),"; done) npx tsx scripts/mainnet/gas-report.ts $start $R
