#!/bin/zsh
# The refused-action take: who may do what on the Bloxchain account, then off-plan moves sent to the fork's deployed
# contracts as real transactions. Each one is mined and reverts; the reason is the contracts' own (eth_call first).
# Run after a fork run (setup.sh + tranche.sh). Keys stay in the env files; nothing here prints them.
export PATH=$HOME/.foundry/bin:$PATH
R=http://127.0.0.1:8545
A=${0:A:h}/../../agent; cd $A
set -a; . ./.env.forklive; . ../contracts/.env.forklive; set +a
D=../deployments/forklive.json
PLAN=$(python3 -c "import json;print(json.load(open('$D'))['plan'])"); ACCT=$(python3 -c "import json;print(json.load(open('$D'))['account'])")
BLK=$(python3 -c "import json;print(json.load(open('$D'))['deployBlock'])")
OWNER=$(cast wallet address $OWNER_PK); AGENT=$(cast wallet address $AGENT_PK); ROLE=$(cast keccak PLAN_AGENT)
g(){ print -P "%F{244}$1%f"; }
g "# recorded on a Base mainnet fork (anvil, chain id $(cast chain-id --rpc-url $R)): the Bloxchain account and its roles, read from the chain"
echo "account     $ACCT"
echo "owner       $(cast call $ACCT 'owner()(address)' --rpc-url $R)   (the founder)"
echo "broadcaster $(cast call $ACCT 'getBroadcasters()(address[])' --rpc-url $R)   (the plan contract, the only one)"
echo "recovery    $(cast call $ACCT 'getRecovery()(address)' --rpc-url $R)"
echo "timelock    $(cast call $ACCT 'getTimeLockPeriodSec()(uint256)' --rpc-url $R | cut -d' ' -f1) s (1 day): a new broadcaster, so a new plan, waits this long"
echo "PLAN_AGENT  agent $AGENT: $(cast call $ACCT 'hasRole(bytes32,address)(bool)' $ROLE $AGENT --rpc-url $R)   founder: $(cast call $ACCT 'hasRole(bytes32,address)(bool)' $ROLE $OWNER --rpc-url $R)"
echo
g "# off-plan moves, each sent as a real transaction to the deployed contracts"
typeset -A WHAT=(talkedDown "agent sells by auction with a floor 1 wei under the limit (a buyer talked it down)"
  founderRelays "the founder calls the plan to sell a tranche itself"
  drain "the founder asks the account to send every DEGEN to themselves")
npx tsx ../docs/video/break-it.mts $PLAN $BLK talkedDown founderRelays drain 2>/dev/null | while read -r line; do
  mv=$(print -r -- $line | python3 -c "import json,sys;print(json.load(sys.stdin)['move'])")
  fr=$(print -r -- $line | python3 -c "import json,sys;print(json.load(sys.stdin)['from'])")
  to=$(print -r -- $line | python3 -c "import json,sys;print(json.load(sys.stdin)['to'])")
  da=$(print -r -- $line | python3 -c "import json,sys;print(json.load(sys.stdin)['data'])")
  says=$(print -r -- $line | python3 -c "import json,sys;print(json.load(sys.stdin)['says'])")
  [[ ${fr:l} == ${OWNER:l} ]] && K=$OWNER_PK || K=$AGENT_PK
  echo "> ${WHAT[$mv]}"
  out=$(cast send $to $da --private-key $K --gas-limit 900000 --rpc-url $R --json 2>&1)
  h=$(print -r -- $out | python3 -c "import json,sys
try: r=json.load(sys.stdin); print(r['transactionHash'], 'status', 'reverted' if r['status'] in ('0x0',0) else 'success')
except Exception: print('not sent')")
  echo "  tx $h"
  print -P "  %F{203}refused: $says%f"
done
