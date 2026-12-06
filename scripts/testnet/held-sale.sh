#!/bin/zsh
# HELD SALE on Base Sepolia (side-2): a second fresh governed account from the official BasicFactory whose broadcaster
# stays the side setup key (no plan is adopted here, so the reviewer's meta-approval can still be relayed). It reuses
# the first side demo's test token and Uniswap v3 pool (deployments/base-sepolia-side.json).
#   The model decides a sale; a fixed "sensitive sale" rule in agent/src/held.ts holds it: the side agent key files the
#   tranche's token transfer through executeWithTimeLock and writes the model's reason on chain (a memo transaction).
#   Case A: the reviewer's direct early approval is refused (BeforeReleaseTime), then the reviewer signs a meta-approval
#   and the setup broadcaster relays it: it settles at once, because Bloxchain 2.0.0's meta-tx approval path skips the
#   release time by design (EngineBlox._txApprovalWithMetaTx).
#   Case B: the reviewer cancels the held transfer during the hold (cancelTimeLockExecution); the tokens stay put.
# Run one step at a time, in this order:
#   setup  sell A  refuse A  approve A  sell B  cancel B  summary
# Env: RPC; TEST_PK (the founder), SIDE_{AGENT,REVIEWER,SETUP}_PK, SIDE_RECOVERY_ADDR (~/projects/.cache/keys/pp-side.env);
# OPENAI_API_KEY (openai.env) for sell. A sell step takes AMOUNT (whole tokens), POST_TX (a buyer's Posted offer in the
# live plan's book: held.ts reads the buyer and price from it), HELD_DEPTH_PCT and HELD_MARGIN_PCT (the rule's thresholds).
# (Cases A and B ran before POST_TX existed: their buyer and price were operator inputs.)
# SIDE_NAME (default base-sepolia-side2) and OUT_DIR (default deployments) name the record; a fork run sets OUT_DIR.
set -e
setopt pipefail
export PATH=$HOME/.foundry/bin:$HOME/.nvm/versions/node/v22.23.5/bin:$PATH
R=${RPC:?set RPC}
[[ $(cast chain-id --rpc-url $R) == 84532 ]] || { echo "RPC is not Base Sepolia (84532)"; exit 1; }
here=${0:A:h}
NAME=${SIDE_NAME:-base-sepolia-side2}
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
step=${1:?step: setup sell refuse approve cancel summary}
case_=${2:-A}

case $step in
setup)
  mkdir -p $OUT
  for f in $js $txs $md; do [[ -e $f ]] && { echo "$f exists; this record is already started"; exit 1; }; done
  side=$DEP/base-sepolia-side.json
  token=$(python3 -I -c "import json,sys;print(json.load(open(sys.argv[1]))['token'])" $side)
  pool=$(python3 -I -c "import json,sys;print(json.load(open(sys.argv[1]))['pool'])" $side)
  : > $txs
  cat > $md <<EOF
# SIDE DEMO 2 on Base Sepolia (chain 84532): a model-decided sale held for review, then approved or cancelled

A second side account, NOT the live plan's account (deployments/base-sepolia-2.*) and not the first side account
(deployments/base-sepolia-side.*). Its broadcaster stays the side setup key: no plan is adopted here. Same side keys
(side agent, reviewer, setup broadcaster, recovery) and the same founder test wallet; it reuses the first side demo's
test token and Uniswap v3 pool. The sale decision is the model's (OpenAI gpt-5.4-mini, agent/src/held.ts); the hold is
a fixed rule in code; the operator chose the buyer (the founder's own bidder wallet), the tranche sizes, the offered prices,
the rule's thresholds, and which case the reviewer approves and which it cancels. The buyer's "offer" is an operator
input written into the prompt: that wallet posted no offer on chain and paid nothing. The reviewer key is a team key.
This is the token leg only: no payment is part of it.
EOF
  put chainId=84532 sideDemo=true owner=$owner agent=$agent reviewer=$reviewer setup=$setup recovery=$SIDE_RECOVERY_ADDR token=$token pool=$pool
  section "Setup: the side-2 account"
  h=$(cast send $FACTORY "cloneBlox(address,address,address,uint256)" $owner $setup $SIDE_RECOVERY_ADDR 86400 \
    --gas-limit 16777216 --private-key $TEST_PK --rpc-url $R --async)
  account=$(cast receipt $h --json --rpc-url $R | python3 -I -c "
import json,sys
r=json.load(sys.stdin); assert int(r['status'],16)==1, 'cloneBlox failed'
t='$(cast keccak 'BloxCloned(address,address,address)')'
print(next('0x'+l['topics'][2][-40:] for l in r['logs'] if l['topics'][0]==t))")
  account=$(cast to-check-sum-address $account)
  put account=$account deployBlock=$(cast receipt $h blockNumber --rpc-url $R)
  note cloneBlox $h "side-2 governed account $account minted by the official BasicFactory (cloneBlox): owner the founder, broadcaster the side setup key, recovery $SIDE_RECOVERY_ADDR, timelock 86400 s"
  SIDE_ACCOUNT=$account SIDE_TOKEN=$token DEPOSIT=30000000000000000000000 fs "setup()" | grep -E "setup done"
  bnote SideDemo.s.sol/setup "deposit|founder deposits 30,000 side test tokens in the side-2 account" \
    "roleConfigSide|role config: SIDE_HELD_AGENT (side agent key: may only file a token transfer through the timelock, executeWithTimeLock) and SIDE_REVIEWER (reviewer key: may sign the meta-approval of a held transfer, or approve it directly after the timelock); the broadcaster may relay both" \
    "guardWhitelist|guard whitelist: transfer may reach the side token only" \
    "guardWithdraw|guard: WETH.withdraw registered as time-delayed, WETH its only target" \
    "roleConfigWithdraw|role config: owner may withdraw proceeds (WETH unwrap, ETH transfer), only through the timelock"
  SIDE_ACCOUNT=$account SIDE_TOKEN=$token fs "cancelRights()" | grep -E "may cancel"
  bnote SideDemo.s.sol/cancelRights "roleConfigCancel|role config, signed by the founder (owner): new role SIDE_REVIEW_CANCEL for the reviewer key, which may cancel a held token transfer during its hold (cancelTimeLockExecution; EXECUTE_TIME_DELAY_CANCEL on transfer and on the cancel handler)"
  q=$(cast call $QUOTER "quoteExactInputSingle((address,address,uint256,uint24,uint160))(uint256,uint160,uint32,uint256)" \
    "($token,$W,1000000000000000000000,3000,0)" --rpc-url $R | head -1 | cut -d' ' -f1)
  limit=$(python3 -c "print(int($q) // 1000 * 95 // 100)")
  put minPriceWad=$limit
  echo "spot $(python3 -c "print(int($q)/1e3/1e18*1e6)") ETH per 1M; limit for this account (95% of spot) $(python3 -c "print($limit/1e12)") ETH per 1M"
  echo "\nThe limit the agent applies on this account (operator-set, 95% of the spot price at setup): $(python3 -c "print($limit/1e12)") ETH per 1M tokens." >> $md
  ;;

sell)
  : ${OPENAI_API_KEY:?} ${AMOUNT:?} ${POST_TX:?}
  o=$(cd ../agent && RPC_URL=$R SIDE_NAME=$NAME OUT_DIR=$OUT CASE=$case_ npx tsx src/held.ts)
  echo "$o"
  line=$(echo "$o" | tail -1)
  read held id rel htx mtx dec b px <<< $(python3 -I -c "
import json,sys; d=json.loads(sys.argv[1])
print(d['held'], d.get('txId','-'), d.get('releaseTime','-'), d.get('heldTx','-'), d.get('memoTx','-'), d['decision'], d['buyer'], d['offerPer1M'])" "$line")
  section "Case $case_: the model decides, the rule holds it"
  if [[ $held != True ]]; then
    echo "- not held: model decision \"$dec\" on the offer in $EX/tx/$POST_TX (see $NAME.agent.json); nothing sent" >> $md
    put case${case_}Held=no case${case_}Decision=$dec
    exit 0
  fi
  reason=$(python3 -I -c "import json,sys;print(json.loads(sys.argv[1])['reason'])" "$line")
  rule=$(python3 -I -c "import json,sys;print('; '.join(json.loads(sys.argv[1])['sensitive']))" "$line")
  amt=$(python3 -I -c "import json,sys;print(json.loads(sys.argv[1])['amount'])" "$line")
  put case${case_}Held=yes case${case_}TxId=$id case${case_}ReleaseTime=$rel case${case_}To=$b case${case_}Amount=$amt case${case_}Decision=$dec
  note case${case_}Held $htx "MODEL-DECIDED SALE, HELD: OpenAI gpt-5.4-mini decided to sell $(python3 -c "print(f'{$amt/1e18:,.0f}')") tokens to $b at $px ETH per 1M (buyer and price read by held.ts from that wallet's Posted offer in the live plan's book, $EX/tx/$POST_TX); the rule held it (${rule}); the side agent key filed the transfer with executeWithTimeLock, PENDING as txId $id until releaseTime $rel (unix)"
  note case${case_}Reason $mtx "the model's reason on chain (UTF-8 calldata of a memo from the side agent key to itself, naming txId $id): \"$reason\""
  ;;

refuse)
  account=$(get account) id=$(get case${case_}TxId)
  section "Case $case_: the reviewer tries to approve directly before the release"
  refuse case${case_}ApproveEarly "the reviewer key approves held txId $id directly (approveTimeLockExecution) before its release time" \
    $SIDE_REVIEWER_PK $account $(cast calldata "approveTimeLockExecution(uint256)" $id) "BeforeReleaseTime(uint256,uint256)"
  ;;

approve)
  account=$(get account) token=$(get token) id=$(get case${case_}TxId)
  o=$(SIDE_ACCOUNT=$account SIDE_TOKEN=$token HELD_TO=$(get case${case_}To) HELD_AMOUNT=$(get case${case_}Amount) fs "approve(uint256)" $id)
  early=$(echo "$o" | awk '/seconds before releaseTime/{print $NF}')
  put case${case_}SettledEarlySec=$early
  section "Case $case_: the reviewer approves"
  bnote SideDemo.s.sol/approve "case${case_}ReviewerApproved|REVIEWER APPROVED: the reviewer key signs the meta-approval of txId $id and the side setup broadcaster relays it (approveTimeLockExecutionWithMetaTx); COMPLETED and the tokens arrived, $early s before the release time. Bloxchain 2.0.0's meta-tx approval path skips the release time by design (EngineBlox _txApprovalWithMetaTx); the direct early approval above was refused"
  ;;

cancel)
  account=$(get account) token=$(get token) id=$(get case${case_}TxId)
  o=$(SIDE_ACCOUNT=$account SIDE_TOKEN=$token HELD_TO=$(get case${case_}To) fs "cancel(uint256)" $id)
  left=$(echo "$o" | awk '/seconds before releaseTime/{print $NF}') kept=$(echo "$o" | awk '/account still holds/{print $NF}')
  put case${case_}CancelledEarlySec=$left case${case_}AccountKept=$kept
  section "Case $case_: the reviewer cancels"
  bnote SideDemo.s.sol/cancel "case${case_}ReviewerCancelled|REVIEWER CANCELLED: the reviewer key cancels held txId $id during its hold (cancelTimeLockExecution), $left s before the release time; status CANCELLED, the account still holds $(python3 -c "print(f'{$kept/1e18:,.0f}')") tokens and the buyer received nothing"
  ;;

summary)
  python3 -I - $js $EX <<'PY' >> $md
import json, sys
d, ex = json.load(open(sys.argv[1])), sys.argv[2]
print("\n### Addresses (chain 84532, side demo 2)")
for k, what in [("account", "side-2 governed account (BasicFactory clone)"), ("token", "side test token (from the first side demo)"),
                ("pool", "side Uniswap v3 pool (from the first side demo)"), ("owner", "founder (the same test wallet as the other deployments)"),
                ("agent", "side agent key"), ("reviewer", "side reviewer key (a founder's key)"), ("setup", "side setup broadcaster"),
                ("recovery", "side recovery"), ("caseATo", "named buyer: the founder's bidder wallet (a founder's test wallet)")]:
    if d.get(k):
        print(f"- {what}: {ex}/address/{d[k]}")
PY
  cat $md
  ;;
*) echo "unknown step $step"; exit 1 ;;
esac
