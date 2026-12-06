#!/bin/zsh
# SIDE DEMO 3 on Base Sepolia: the emergency stop. A fresh governed account from the official BasicFactory, a PublicPlan
# built from the current contracts/src (with halt()) adopted as its only broadcaster, then:
#   sell     the side agent key sells tranche 1 through the plan by a swap (operator-run, not a model decision)
#   halt     the founder (the account's owner) calls halt(): Halted(by)
#   refuse   the side agent key tries the next tranche, after its interval: refused, OffPlan("halted")
#   notowner the side agent key calls halt(): refused, OffPlan("only the owner or recovery")
# Run in order: setup plan sell halt refuse notowner summary
# Env: RPC; TEST_PK (the founder) and SIDE_{AGENT,REVIEWER,SETUP}_PK, SIDE_RECOVERY_ADDR (~/projects/.cache/keys/pp-side.env).
# PLAN_INTERVAL (default 60 s) and START (unix time of the first tranche, default now) shape the plan.
# Reuses the first side demo's test token and Uniswap v3 pool. SIDE_NAME (default base-sepolia-halt), OUT_DIR as in side-demo.sh.
set -e
setopt pipefail
export PATH=$HOME/.foundry/bin:$HOME/.nvm/versions/node/v22.23.5/bin:$PATH
R=${RPC:?set RPC}
[[ $(cast chain-id --rpc-url $R) == 84532 ]] || { echo "RPC is not Base Sepolia (84532)"; exit 1; }
here=${0:A:h}
NAME=${SIDE_NAME:-base-sepolia-halt}
DEP=${here:h:h}/deployments; DEP=${DEP:A}
OUT=${OUT_DIR:-$DEP}; OUT=${OUT:A}
(( $(df -k ${OUT:h} | awk 'NR==2{print $4}') > 204800 )) || { echo "less than 200 MB free; free space first"; exit 1; }
[[ ( $R == *127.0.0.1* || $R == *localhost* ) && $OUT == $DEP ]] && { echo "a fork run must not write deployments/; set OUT_DIR"; exit 1; }
js=$OUT/$NAME.json txs=$OUT/$NAME.txs md=$OUT/$NAME.links.md
EX=https://sepolia.basescan.org
FACTORY=0xd0B7fb73518a6F02A06213c909EcB9F410C48Da8 QUOTER=0xC5290058841028F1614F3A6F0F5816cAd0df5E27
W=0x4200000000000000000000000000000000000006
LIVE_AGENT=0x4a9b1E16f794b581527BB8D2E4974560D3e12fD4
unset AGENT_PK SETUP_PK OWNER_PK DEPLOY_NAME
: ${TEST_PK:?} ${SIDE_AGENT_PK:?} ${SIDE_REVIEWER_PK:?} ${SIDE_SETUP_PK:?} ${SIDE_RECOVERY_ADDR:?}
owner=$(cast wallet address $TEST_PK) agent=$(cast wallet address $SIDE_AGENT_PK)
reviewer=$(cast wallet address $SIDE_REVIEWER_PK) setup=$(cast wallet address $SIDE_SETUP_PK)
[[ $owner == 0x5298057429611Bf5606dda6FbF07Cc7B73e602Bc ]] || { echo "TEST_PK is not the founder"; exit 1; }
[[ ${(L)agent} != ${(L)LIVE_AGENT} ]] || { echo "the live agent key must not be used"; exit 1; }
export SIDE_AGENT_ADDR=$agent SIDE_REVIEWER_ADDR=$reviewer SIDE_SETUP_ADDR=$setup
cd $here/../../contracts

get(){ python3 -I -c "import json,sys;print(json.load(open(sys.argv[1]))[sys.argv[2]])" $js $1; }
put(){ python3 -I -c "
import json,os,sys
p=sys.argv[1]; d=json.load(open(p)) if os.path.exists(p) else {}
for kv in sys.argv[2:]:
    k,v=kv.split('=',1); d[k]=int(v) if v.isdigit() else v
t=p+'.tmp'; f=open(t,'w'); json.dump(d,f,indent=2,sort_keys=True); f.write('\n'); f.close(); os.replace(t,p)" $js "$@"; }
section(){ echo "\n### $1" >> $md; }
note(){ # label hash description
  echo "$1 $2" >> $txs
  echo "- $3: $EX/tx/$2" >> $md
  echo "  $1 $2"
}
bnote(){ # SideDemo.s.sol/<step>, then one "label|description" per transaction, in order
  local f=broadcast/${1%/*}/84532/${1##*/}-latest.json; shift
  python3 -I - $f "$@" <<'PY' | while read -r l h d; do note $l $h "$d"; done
import json, sys
f, want = sys.argv[1], sys.argv[2:]
b = json.load(open(f))
t, rc = b["transactions"], b["receipts"]
assert len(t) == len(want), f"{len(t)} transactions in {f}, expected {len(want)}"
st = {r["transactionHash"]: int(r["status"], 16) for r in rc}
for x, w in zip(t, want):
    assert st.get(x["hash"]) == 1, f"{x['hash']} did not succeed"
    label, desc = w.split("|", 1)
    print(label, x["hash"], desc)
PY
}
fs(){ # forge script SideDemo.s.sol with a step; stop on failure
  local o; o=$(forge script script/testnet/SideDemo.s.sol --sig "$@" --rpc-url $R --broadcast --slow 2>&1) && local ok=1 || local ok=0
  echo "$o" >> $OUT/$NAME.forge.log
  (( ok )) || { echo "$o" | grep -E "Error|error|revert" | head -5; echo "SideDemo $1 failed; see $OUT/$NAME.forge.log" >&2; exit 1; }
  echo "$o"
}
send(){ # label description pk to calldata [value]: send, wait, require success, note
  local h a=($4); [[ -n $5 ]] && a+=($5); [[ -n $6 ]] && a+=(--value $6)
  h=$(cast send $a --private-key $3 --rpc-url $R --async)
  [[ $(cast receipt $h status --rpc-url $R) == 1* ]] || { echo "$1 failed: $h"; exit 1; }
  note $1 $h "$2"
}
refuse(){ # label description pk to calldata expected-error-signature
  local sel=$(cast sig "$6") err h used
  err=$(cast call $4 $5 --from $(cast wallet address $3) --rpc-url $R 2>&1) && { echo "$1 would succeed; stopping"; exit 1; }
  echo "$err" | grep -q "${sel#0x}" || { echo "$1 reverted for another reason: $err"; exit 1; }
  local data=$(echo "$err" | grep -oE 'data: "0x[0-9a-fA-F]+' | head -1 | grep -oE '0x[0-9a-fA-F]+')
  h=$(cast send $4 $5 --gas-limit 300000 --private-key $3 --rpc-url $R --async)
  [[ $(cast receipt $h status --rpc-url $R) == 0* ]] || { echo "$1 did not revert"; exit 1; }
  used=$(cast receipt $h gasUsed --rpc-url $R)
  (( used < 300000 )) || { echo "$1 ran out of gas instead of being refused"; exit 1; }
  local args=$(cast decode-error --sig "$6" $data 2>/dev/null | sed 's/ \[[^]]*\]//g' | tr '\n' ' ')
  note "REFUSED:$1" $h "REFUSED: $2 ($6: ${args% }; gas used $used of 300000)"
}
tok(){ cast call $1 "balanceOf(address)(uint256)" $2 --rpc-url $R | cut -d' ' -f1; }

step=${1:?step: setup plan sell halt refuse notowner summary}
TRANCHE=1000000000000000000000 # 1,000 tokens
calldata(){ # reason: sellBySwap calldata for one tranche, signed by the side agent key now (not broadcast)
  local o; o=$(SIDE_ACCOUNT=$(get account) SIDE_TOKEN=$(get token) SIDE_PLAN=$(get plan) REASON=$1 \
    forge script script/testnet/SideDemo.s.sol --sig "swapCalldata()" --rpc-url $R 2>&1) || { echo "$o" | tail -5 >&2; exit 1; }
  echo "$o" | awk '$1=="calldata"{print $2}'
}

case $step in
setup)
  mkdir -p $OUT
  for f in $js $txs $md; do [[ -e $f ]] && { echo "$f exists; this record is already started"; exit 1; }; done
  side=$DEP/base-sepolia-side.json
  token=$(python3 -I -c "import json,sys;print(json.load(open(sys.argv[1]))['token'])" $side)
  pool=$(python3 -I -c "import json,sys;print(json.load(open(sys.argv[1]))['pool'])" $side)
  : > $txs
  cat > $md <<EOF
# SIDE DEMO 3 on Base Sepolia (chain 84532): the emergency stop, halt()

A third side account, NOT the live plan's account (deployments/base-sepolia-2.*). Same side keys (side agent, reviewer,
setup broadcaster, recovery) and the same founder test wallet, which is the account's owner. It reuses the first side
demo's test token and Uniswap v3 pool. The plan is built from the current contracts/src/PublicPlan.sol, which has
halt(); the live plan 0xE5F73123DCeEA89280eBB4157f553c0E1C4E73Ca predates it (its source is at git tag v2-base-sepolia-2).
Every step here is operator-run: no model decision.
EOF
  put chainId=84532 sideDemo=true owner=$owner agent=$agent reviewer=$reviewer setup=$setup recovery=$SIDE_RECOVERY_ADDR token=$token pool=$pool
  section "Setup: the side-3 account"
  h=$(cast send $FACTORY "cloneBlox(address,address,address,uint256)" $owner $setup $SIDE_RECOVERY_ADDR 86400 \
    --gas-limit 16777216 --private-key $TEST_PK --rpc-url $R --async)
  account=$(cast receipt $h --json --rpc-url $R | python3 -I -c "
import json,sys
r=json.load(sys.stdin); assert int(r['status'],16)==1, 'cloneBlox failed'
t='$(cast keccak 'BloxCloned(address,address,address)')'
print(next('0x'+l['topics'][2][-40:] for l in r['logs'] if l['topics'][0]==t))")
  account=$(cast to-check-sum-address $account)
  put account=$account deployBlock=$(cast receipt $h blockNumber --rpc-url $R)
  note cloneBlox $h "side-3 governed account $account minted by the official BasicFactory (cloneBlox): owner the founder, broadcaster the side setup key, recovery $SIDE_RECOVERY_ADDR, timelock 86400 s"
  SIDE_ACCOUNT=$account SIDE_TOKEN=$token DEPOSIT=5000000000000000000000 fs "setup()" | grep -E "setup done"
  bnote SideDemo.s.sol/setup "deposit|founder deposits 5,000 side test tokens in the side-3 account" \
    "roleConfigSide|role config (the side demos' shared setup): SIDE_HELD_AGENT and SIDE_REVIEWER roles, and the broadcaster may relay token transfers" \
    "guardWhitelist|guard whitelist: transfer may reach the side token only" \
    "guardWithdraw|guard: WETH.withdraw registered as time-delayed, WETH its only target" \
    "roleConfigWithdraw|role config: owner may withdraw proceeds (WETH unwrap, ETH transfer), only through the timelock"
  ;;

plan)
  account=$(get account) token=$(get token)
  q=$(cast call $QUOTER "quoteExactInputSingle((address,address,uint256,uint24,uint160))(uint256,uint160,uint32,uint256)" \
    "($token,$W,$TRANCHE,3000,0)" --rpc-url $R | head -1 | cut -d' ' -f1)
  limit=$(python3 -c "print(int($q) * 80 // 100 // 1000)")
  section "The plan, with halt()"
  o=$(SIDE_ACCOUNT=$account SIDE_TOKEN=$token TRANCHE_MAX=$TRANCHE TRANCHES=3 INTERVAL_SEC=${PLAN_INTERVAL:-60} MIN_PRICE_WAD=$limit fs "plan()")
  plan=$(echo "$o" | awk '$1=="plan"{print $2}') ad=$(echo "$o" | awk '/adoption txId/{print $NF}')
  [[ -n $plan && -n $ad ]] || { echo "plan step failed"; exit 1; }
  plan=$(cast to-check-sum-address $plan)
  put plan=$plan adoptionTx=$ad minPriceWad=$limit
  bnote SideDemo.s.sol/plan "roleConfigPlanAgent|role config: PLAN_AGENT for the side agent key (sign one-shot token transfers, which only the plan can relay once adopted)" \
    "planDeployed|side-3 PublicPlan $plan deployed from the current contracts/src/PublicPlan.sol (with halt()): 3 tranches of 1,000 tokens, at least ${PLAN_INTERVAL:-60} s apart${START:+, the first not before $START}, limit $(python3 -c "print($limit/1e12)") ETH per 1M (80% of spot)" \
    "adoptionRequested|adoption requested (txId $ad)"
  SIDE_ACCOUNT=$account SIDE_TOKEN=$token SIDE_PLAN=$plan fs "adopt(uint256)" $ad | grep -E "adopted"
  bnote SideDemo.s.sol/adopt "planAdopted|plan adopted as the side-3 account's only broadcaster: the owner signs the meta-approval and the setup key relays it (the immediate meta-tx path)"
  [[ $(cast call $account "getBroadcasters()(address[])" --rpc-url $R) == "[$plan]" ]] || { echo "plan is not the only broadcaster"; exit 1; }
  ;;

sell)
  plan=$(get plan) account=$(get account)
  cd=$(calldata "Side demo 3, operator-run, not a model decision: tranche 1 by a 0.3% swap before the halt.")
  b=$(tok $W $account)
  section "Before the stop: one tranche sold"
  send agentSwap1 "operator-run, not a model decision: the side agent key sells tranche 1 (1,000 tokens) through the plan by a Uniswap v3 swap (sellBySwap, TrancheSwapped); WETH to the account" \
    $SIDE_AGENT_PK $plan $cd
  put swap1Proceeds=$(python3 -c "print($(tok $W $account) - $b)")
  ;;

halt)
  plan=$(get plan)
  section "The emergency stop"
  send ownerHalt "HALTED: the founder, the account's owner (read from the account at call time), calls halt() on the plan (Halted(by))" \
    $TEST_PK $plan $(cast calldata "halt()")
  [[ $(cast call $plan "halted()(bool)" --rpc-url $R) == true ]] || { echo "not halted"; exit 1; }
  ;;

refuse)
  plan=$(get plan)
  na=$(cast call $plan "nextAt()(uint64)" --rpc-url $R | cut -d' ' -f1)
  (( $(date +%s) > na + 5 )) || { echo "wait until the next tranche is due ($na)"; exit 1; }
  cd=$(calldata "Side demo 3, operator-run: the side agent key tries tranche 2 after halt().")
  refuse agentAfterHalt "the side agent key tries tranche 2 through the plan after halt(), with tranche 2 due (nextAt $na) and a valid agent-signed transfer" \
    $SIDE_AGENT_PK $plan $cd "OffPlan(string)"
  ;;

notowner)
  plan=$(get plan)
  refuse agentHalt "the side agent key, not the owner or recovery, calls halt()" $SIDE_AGENT_PK $plan $(cast calldata "halt()") "OffPlan(string)"
  ;;

summary)
  python3 -I - $js $EX <<'PYEOF' >> $md
import json, sys
d, ex = json.load(open(sys.argv[1])), sys.argv[2]
print("\n### Addresses (chain 84532, side demo 3)")
for k, what in [("account", "side-3 governed account (BasicFactory clone)"), ("plan", "side-3 PublicPlan (current source, with halt())"),
                ("token", "side test token"), ("pool", "side Uniswap v3 pool"),
                ("owner", "founder, the account's owner (the same test wallet as the other deployments)"), ("agent", "side agent key"),
                ("setup", "side setup broadcaster"), ("recovery", "side recovery")]:
    if d.get(k):
        print(f"- {what}: {ex}/address/{d[k]}")
PYEOF
  cat $md
  ;;
*) echo "unknown step $step"; exit 1 ;;
esac
