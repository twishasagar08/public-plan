#!/bin/zsh
# Public Plan on Base Sepolia, end to end: a test token and its Uniswap v3 pool, a governed BasicAccount from the
# official Bloxchain factory, the plan adopted as its only broadcaster, then on chain:
#   allowed  the agent-signed transfer of one tranche to the plan, sold in one swap, WETH paid to the account
#            (skipped with SKIP_SELL=1: the agent decides tranche 1 itself)
#   refused  the founder moving the tokens out of the account to their own wallet (NoPermission), sent as a real transaction
#   pending  a plan change filed by the founder, waiting out the account's timelock
#   refused  the founder approving that change before the timelock ends (BeforeReleaseTime), sent as a real transaction
# Env: OWNER_PK (the founder; pays for the pool and funds the others), SETUP_PK, AGENT_PK, RECOVERY (an address that is
# none of those three), TESTNET_NAME (the record: deployments/$TESTNET_NAME.{json,txs,links.md}; an existing record is
# never overwritten). Optional: SKIP_SELL=1, COOLING_OFF_SEC (1 day), SETUP_WEI, AGENT_WEI, and the knobs of Pool.s.sol
# and DeployTestnet.s.sol. Plan defaults: 6 tranches of 10,000 tokens (DEPOSIT 60,000, TRANCHE_MAX 10,000), one every
# 2 hours (INTERVAL_SEC 7200), starting now. Against the default pool (1M tokens and 0.1 WETH, full range) one
# whole-tranche swap moves the price about 1%, under the agent's 1.5% swap rule and well under its 4.5% swap ceiling.
# Fork proof:  anvil --fork-url https://sepolia.base.org --port 8562
#              RPC=http://127.0.0.1:8562 TESTNET_NAME=base-sepolia-fork SKIP_SELL=1 scripts/testnet/deploy.sh
# Real run:    RPC=https://sepolia.base.org TESTNET_NAME=base-sepolia-2 SKIP_SELL=1 scripts/testnet/deploy.sh
set -e
export PATH=$HOME/.foundry/bin:$PATH
R=${RPC:?set RPC}
[[ $(cast chain-id --rpc-url $R) == 84532 ]] || { echo "RPC is not Base Sepolia (84532)"; exit 1; }
: ${OWNER_PK:?} ${SETUP_PK:?} ${AGENT_PK:?} ${RECOVERY:?}
# TESTNET_NAME, not DEPLOY_NAME: the repo's env files set DEPLOY_NAME for Base, and that record must not be overwritten
export DEPLOY_NAME=${TESTNET_NAME:?set TESTNET_NAME, e.g. base-sepolia-2} RPC=$R
unset START # the plan starts now; a START left over from a Base run would hold the first tranche back
for v in SUPPLY POOL_TOKENS POOL_WETH DEPOSIT TRANCHES TRANCHE_MAX INTERVAL_SEC COOLING_OFF_SEC; do
  [[ -n ${(P)v} ]] && echo "note: $v=${(P)v} from the environment overrides the default"
done
export TRANCHES=${TRANCHES:-6} INTERVAL_SEC=${INTERVAL_SEC:-7200} DEPOSIT=${DEPOSIT:-60000000000000000000000}
export TRANCHE_MAX=${TRANCHE_MAX:-10000000000000000000000}
here=${0:A:h}
for f in json txs links.md; do # an earlier deployment stays as recorded evidence
  [[ -e $here/../../deployments/$DEPLOY_NAME.$f ]] && { echo "deployments/$DEPLOY_NAME.$f exists; pick another TESTNET_NAME"; exit 1; }
done
cd $here/../../contracts
FACTORY=0xd0B7fb73518a6F02A06213c909EcB9F410C48Da8 QUOTER=0xC5290058841028F1614F3A6F0F5816cAd0df5E27
W=0x4200000000000000000000000000000000000006
owner=$(cast wallet address $OWNER_PK) setup=$(cast wallet address $SETUP_PK) agent=$(cast wallet address $AGENT_PK)
[[ ${(L)RECOVERY} != ${(L)owner} && ${(L)RECOVERY} != ${(L)setup} && ${(L)RECOVERY} != ${(L)agent} ]] || { echo "RECOVERY must be its own key"; exit 1; }
txs=../deployments/$DEPLOY_NAME.txs
: > $txs; mkdir -p broadcast
# forget an earlier run on this chain, so the links below come from this one only
rm -f broadcast/{Pool,DeployTestnet,Adopt,SellTranche,ProposeChange}.s.sol/84532/run-latest.json
note(){ echo "$1 $2" >> $txs; }
fs(){ # run a forge script, keep its full output in the log, show the lines that matter, stop on failure
  local o; o=$(forge script $1 --rpc-url $R --broadcast --slow 2>&1) && local ok=1 || local ok=0
  echo "$o" >> broadcast/$DEPLOY_NAME.log
  echo "$o" | grep -E "$2|Error|error" || true
  (( ok )) || { echo "$1 failed; see contracts/broadcast/$DEPLOY_NAME.log" >&2; exit 1; }
}
eth(){ cast balance $1 --ether --rpc-url $R; }
echo "founder $owner holds $(eth $owner) ETH"

# the setup key relays the account's setup; the agent pays for its own sale
top(){ python3 -c "import sys; sys.exit(int('$(cast balance $1 --rpc-url $R)') < $2)" || { cast send $1 --value $2 --private-key $OWNER_PK --rpc-url $R >/dev/null; echo "  funded $1 with $2 wei"; }; }
top $setup ${SETUP_WEI:-5000000000000000}
top $agent ${AGENT_WEI:-5000000000000000}

echo "== 1. test token and its Uniswap v3 pool"
out=$(fs script/testnet/Pool.s.sol "^  (token|pool|position)"); echo "$out"
export TOKEN=$(echo "$out" | awk '$1=="token"{print $2}') POOL=$(echo "$out" | awk '$1=="pool"{print $2}')
[[ -n $TOKEN && -n $POOL ]] || { echo "pool step failed; see contracts/broadcast/$DEPLOY_NAME.log"; exit 1; }

# limit price: 85% of spot, quoted on 1000 tokens
q=$(cast call $QUOTER "quoteExactInputSingle((address,address,uint256,uint24,uint160))(uint256,uint160,uint32,uint256)" \
  "($TOKEN,$W,1000000000000000000000,3000,0)" --rpc-url $R | head -1 | cut -d' ' -f1)
export MIN_PRICE_WAD=$(python3 -c "print(int($q) // 1000 * 85 // 100)")
echo "spot $(python3 -c "print(int($q)/1e3/1e18*1e6)") ETH per 1M; limit $(python3 -c "print($MIN_PRICE_WAD/1e12)") ETH per 1M"
# one whole tranche by swap, measured as the agent's impact gate does (agent/src/market.ts): a 1/1000 quote is spot
qt(){ cast call $QUOTER "quoteExactInputSingle((address,address,uint256,uint24,uint160))(uint256,uint160,uint32,uint256)" \
  "($TOKEN,$W,$1,3000,0)" --rpc-url $R | head -1 | cut -d' ' -f1; }
full=$(qt $TRANCHE_MAX) ref=$(qt $(python3 -c "print($TRANCHE_MAX // 1000)"))
impact=$(python3 -c "s=$ref*10**18//($TRANCHE_MAX//1000); f=$full*10**18//$TRANCHE_MAX; print((s-f)*10000//s)")
echo "one whole tranche ($(python3 -c "print($TRANCHE_MAX / 1e18)") tokens) by swap: $full WETH wei, price impact $impact bps (agent: 150 rule, 450 ceiling)"
(( impact < 150 )) || { echo "tranche too big for this pool: lower TRANCHE_MAX or deepen the pool"; exit 1; }

echo "== 2. governed account from the official BasicFactory"
# sent at the catalog's own limit (2^24, its sendWithGasLimit); forge would set its own limit from an estimate
h=$(cast send $FACTORY "cloneBlox(address,address,address,uint256)" $owner $setup $RECOVERY ${COOLING_OFF_SEC:-86400} \
  --gas-limit 16777216 --private-key $OWNER_PK --rpc-url $R --async)
note cloneBlox $h
export ACCOUNT=$(cast receipt $h --json --rpc-url $R | python3 -I -c "
import json,sys
r=json.load(sys.stdin); assert int(r['status'],16)==1, 'cloneBlox failed'
t='$(cast keccak 'BloxCloned(address,address,address)')'
print(next('0x'+l['topics'][2][-40:] for l in r['logs'] if l['topics'][0]==t))")
echo "account $ACCOUNT (gas used $(cast receipt $h gasUsed --rpc-url $R))"

echo "== 3. deposit, PLAN_AGENT role, token whitelist, plan, adoption request"
fs script/testnet/DeployTestnet.s.sol "^  (account|plan)"
fs script/Adopt.s.sol "adopted"
plan=$(python3 -I -c "import json;print(json.load(open('../deployments/$DEPLOY_NAME.json'))['plan'])")
[[ $(cast call $ACCOUNT "getBroadcasters()(address[])" --rpc-url $R) == "[$plan]" ]] || { echo "plan is not the only broadcaster"; exit 1; }

if [[ -n $SKIP_SELL ]]; then
  echo "== 4. skipped (SKIP_SELL): the agent decides tranche 1"
else
  echo "== 4. allowed: the agent sells one tranche through the plan"
  fs script/testnet/SellTranche.s.sol "^  (tranche|proceeds|tranches)"
fi

# a refused move: check the revert reason with eth_call first, then send it for real at a fixed gas limit
refuse(){ # label from to calldata expected-error-signature
  local sel=$(cast sig "$5") err
  err=$(cast call $3 $4 --from $2 --rpc-url $R 2>&1) && { echo "$1 would succeed; stopping"; exit 1; }
  echo "$err" | grep -q "${sel#0x}" || { echo "$1 reverted for another reason: $err"; exit 1; }
  local pk=$OWNER_PK h
  h=$(cast send $3 $4 --gas-limit 300000 --private-key $pk --rpc-url $R --async)
  [[ $(cast receipt $h status --rpc-url $R) == 0* ]] || { echo "$1 did not revert"; exit 1; }
  local used=$(cast receipt $h gasUsed --rpc-url $R)
  (( used < 300000 )) || { echo "$1 ran out of gas instead of being refused"; exit 1; }
  note $1 $h
  echo "  $1 reverted on chain with $5 (gas used $used of 300000)"
}

echo "== 5. refused: the founder moves the account's tokens to their own wallet"
held=$(cast call $TOKEN "balanceOf(address)(uint256)" $ACCOUNT --rpc-url $R | cut -d' ' -f1)
refuse founderDrain $owner $ACCOUNT $(cast calldata "executeWithTimeLock(address,uint256,bytes4,bytes,uint256,bytes32)" \
  $TOKEN 0 0xa9059cbb $(cast abi-encode "f(address,uint256)" $owner $held) 200000 $(cast keccak ERC20_TRANSFER)) "NoPermission(address)"

echo "== 6. a plan change, filed and left to wait out the timelock"
out=$(fs script/ProposeChange.s.sol "proposed plan|change request txId"); echo "$out"
id=$(echo "$out" | awk '/change request txId/{print $NF}')
refuse changeNow $owner $ACCOUNT $(cast calldata "updateBroadcasterDelayedApproval(uint256)" $id) "BeforeReleaseTime(uint256,uint256)"
rec=$(cast call $ACCOUNT "getTransaction(uint256)((uint256,uint256,uint8,(address,address,uint256,uint256,bytes32,bytes4,bytes),bytes32,bytes32,(address,uint256,address,uint256)))" \
  $id --from $owner --rpc-url $R)
echo "  change $id pending; releases at $(echo $rec | python3 -I -c "import re,sys;print(re.findall(r'\d+',sys.stdin.read())[1])") (unix time)"

echo "== state"
echo "account holds $(cast call $TOKEN "balanceOf(address)(uint256)" $ACCOUNT --rpc-url $R | cut -d' ' -f1) tokens and $(cast call $W "balanceOf(address)(uint256)" $ACCOUNT --rpc-url $R | cut -d' ' -f1) WETH wei"
echo "plan sold $(cast call $plan "sold()(uint16)" --rpc-url $R) of $(cast call $plan "tranches()(uint16)" --rpc-url $R) tranches; $(cast call $plan "remaining()(uint256)" --rpc-url $R | cut -d' ' -f1) tokens (wei units) left to sell; next sale at $(cast call $plan "nextAt()(uint64)" --rpc-url $R | cut -d' ' -f1) (unix time)"
python3 -I $here/links.py ../deployments/$DEPLOY_NAME.json $txs broadcast ${EXPLORER:-https://sepolia.basescan.org} | tee ../deployments/$DEPLOY_NAME.links.md
