#!/bin/zsh
# SIDE DEMO on Base Sepolia: a fresh governed account from the official BasicFactory, separate from the live plan's
# account, run with the current, unchanged contracts/src. Two things the live plan has not shown on chain:
#   1. review before settle: a side agent key may only FILE a token transfer through the account's timelock
#      (executeWithTimeLock), so the transfer is held. A direct approveTimeLockExecution before the release time is
#      refused (BeforeReleaseTime). A separate reviewer key signs a meta-approval and the setup broadcaster relays it
#      (approveTimeLockExecutionWithMetaTx): the transfer settles at once. Bloxchain's meta-tx approval path does not
#      check the release time, by design (EngineBlox._txApprovalWithMetaTx); the direct path does (txDelayedApproval).
#   2. a Uniswap CCA auction on the current PublicPlan: the plan is deployed and adopted as the account's only
#      broadcaster, the side agent key sells tranche 1 by sellByAuction at a floor above the limit (operator-run, not a
#      model decision), the founder's bidder wallet bids above the floor, anyone settles, the bidder exits and claims.
# Run one step at a time, in this order:
#   setup  held  refuse  approve  plan  auction  bid  settle  claim  summary
# Env: RPC; TEST_PK (the founder) and SIDE_{AGENT,REVIEWER,SETUP}_PK/_ADDR, SIDE_RECOVERY_ADDR
# (~/projects/.cache/keys/pp-side.env); PP_BIDDER_PK (pp-bidder.env) for bid and claim.
# SIDE_NAME (default base-sepolia-side) and OUT_DIR (default deployments) name the record:
# $OUT_DIR/$SIDE_NAME.{json,txs,links.md}. A fork run must use its own OUT_DIR (it refuses to write deployments/).
# Fork proof:  anvil --fork-url https://sepolia.base.org --port 8564 --no-storage-caching
#              RPC=http://127.0.0.1:8564 OUT_DIR=<scratch> scripts/testnet/side-demo.sh setup   (and so on;
#              before settle: cast rpc anvil_mine 5001 --rpc-url http://127.0.0.1:8564)
set -e
setopt pipefail
export PATH=$HOME/.foundry/bin:$PATH
R=${RPC:?set RPC}
[[ $(cast chain-id --rpc-url $R) == 84532 ]] || { echo "RPC is not Base Sepolia (84532)"; exit 1; }
here=${0:A:h}
NAME=${SIDE_NAME:-base-sepolia-side}
DEP=${here:h:h}/deployments; DEP=${DEP:A}
OUT=${OUT_DIR:-$DEP}; OUT=${OUT:A}
# stop before a step if the disk is nearly full: a half-written record would lose tx hashes
(( $(df -k ${OUT:h} | awk 'NR==2{print $4}') > 204800 )) || { echo "less than 200 MB free; free space first"; exit 1; }
[[ ( $R == *127.0.0.1* || $R == *localhost* ) && $OUT == $DEP ]] && { echo "a fork run must not write deployments/; set OUT_DIR"; exit 1; }
js=$OUT/$NAME.json txs=$OUT/$NAME.txs md=$OUT/$NAME.links.md
EX=https://sepolia.basescan.org
FACTORY=0xd0B7fb73518a6F02A06213c909EcB9F410C48Da8 QUOTER=0xC5290058841028F1614F3A6F0F5816cAd0df5E27
W=0x4200000000000000000000000000000000000006
LIVE_AGENT=0x4a9b1E16f794b581527BB8D2E4974560D3e12fD4
# forge loads contracts/.env (the live plan's keys) for any variable not set here; the side scripts read only these names
unset AGENT_PK SETUP_PK OWNER_PK DEPLOY_NAME
: ${TEST_PK:?} ${SIDE_AGENT_PK:?} ${SIDE_REVIEWER_PK:?} ${SIDE_SETUP_PK:?} ${SIDE_RECOVERY_ADDR:?}
owner=$(cast wallet address $TEST_PK) agent=$(cast wallet address $SIDE_AGENT_PK)
reviewer=$(cast wallet address $SIDE_REVIEWER_PK) setup=$(cast wallet address $SIDE_SETUP_PK)
[[ $owner == 0x5298057429611Bf5606dda6FbF07Cc7B73e602Bc ]] || { echo "TEST_PK is not the founder"; exit 1; }
[[ ${(L)agent} != ${(L)LIVE_AGENT} ]] || { echo "the live agent key must not be used"; exit 1; }
export SIDE_AGENT_ADDR=$agent SIDE_REVIEWER_ADDR=$reviewer SIDE_SETUP_ADDR=$setup
cd $here/../../contracts

# ---- the record ----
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
bnote(){ # broadcast record (Pool.s.sol/run or SideDemo.s.sol/<step>), then one "label|description" per transaction, in order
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
fs(){ # forge script SideDemo.s.sol with a step, full output kept in the log; stop on failure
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
# a refused move: eth_call first and check the error, then send it for real at a fixed gas limit
refuse(){ # label description pk to calldata expected-error-signature
  local sel=$(cast sig "$6") err h used from=$(cast wallet address $3)
  err=$(cast call $4 $5 --from $from --rpc-url $R 2>&1) && { echo "$1 would succeed; stopping"; exit 1; }
  echo "$err" | grep -q "${sel#0x}" || { echo "$1 reverted for another reason: $err"; exit 1; }
  local data=$(echo "$err" | grep -oE 'data: "0x[0-9a-fA-F]+' | head -1 | grep -oE '0x[0-9a-fA-F]+')
  h=$(cast send $4 $5 --gas-limit 300000 --private-key $3 --rpc-url $R --async)
  [[ $(cast receipt $h status --rpc-url $R) == 0* ]] || { echo "$1 did not revert"; exit 1; }
  used=$(cast receipt $h gasUsed --rpc-url $R)
  (( used < 300000 )) || { echo "$1 ran out of gas instead of being refused"; exit 1; }
  local args=$(cast decode-error --sig "$6" $data 2>/dev/null | sed 's/ \[[^]]*\]//g' | tr '\n' ' ')
  note "REFUSED:$1" $h "REFUSED: $2 ($6: ${args% }; gas used $used of 300000)"
  echo "  $1 reverted on chain with $6 [$args]"
}
tok(){ cast call $1 "balanceOf(address)(uint256)" $2 --rpc-url $R | cut -d' ' -f1; }
step=${1:?step: setup held refuse approve plan auction bid settle claim summary}

case $step in
setup)
  mkdir -p $OUT
  for f in $js $txs $md; do [[ -e $f ]] && { echo "$f exists; this record is already started"; exit 1; }; done
  : > $txs
  cat > $md <<EOF
# SIDE DEMO on Base Sepolia (chain 84532): review before settle, and a CCA auction on the current PublicPlan

A side demo on its own governed account, NOT the live plan's account (deployments/base-sepolia-2.*). Fresh keys:
a side agent key, a reviewer key, a setup broadcaster key and a recovery address. The founder is the same test wallet.
Contracts: the current contracts/src/PublicPlan.sol, unchanged. Base Sepolia makes a block every 0.2 s, so a 5000-block
auction runs about 17 minutes.
EOF
  put chainId=84532 sideDemo=true owner=$owner agent=$agent reviewer=$reviewer setup=$setup recovery=$SIDE_RECOVERY_ADDR
  section "Funding (the founder sends small test ETH to the side keys)"
  send fundSetup "founder funds the side setup broadcaster $setup with 0.005 test ETH" $TEST_PK $setup "" 5000000000000000
  send fundAgent "founder funds the side agent key $agent with 0.005 test ETH" $TEST_PK $agent "" 5000000000000000
  send fundReviewer "founder funds the side reviewer key $reviewer with 0.002 test ETH" $TEST_PK $reviewer "" 2000000000000000

  section "Setup: a fresh test token and its Uniswap v3 pool (founder)"
  o=$(OWNER_PK=$TEST_PK forge script script/testnet/Pool.s.sol --rpc-url $R --broadcast --slow 2>&1) || { echo "$o" | tail -5; exit 1; }
  echo "$o" >> $OUT/$NAME.forge.log
  token=$(echo "$o" | awk '$1=="token"{print $2}') pool=$(echo "$o" | awk '$1=="pool"{print $2}')
  [[ -n $token && -n $pool ]] || { echo "pool step failed"; exit 1; }
  put token=$token pool=$pool
  bnote Pool.s.sol/run "tokenDeployed|side test token deployed (PPTEST, new contract)" "poolWrap|founder wraps ETH for the pool" \
    "poolCreated|Uniswap v3 pool created (0.3%)" "poolApprove|founder approves the position manager" \
    "poolApprove2|founder approves the position manager" "poolLiquidity|liquidity added (full range)"

  section "Setup: the side account"
  h=$(cast send $FACTORY "cloneBlox(address,address,address,uint256)" $owner $setup $SIDE_RECOVERY_ADDR 86400 \
    --gas-limit 16777216 --private-key $TEST_PK --rpc-url $R --async)
  account=$(cast receipt $h --json --rpc-url $R | python3 -I -c "
import json,sys
r=json.load(sys.stdin); assert int(r['status'],16)==1, 'cloneBlox failed'
t='$(cast keccak 'BloxCloned(address,address,address)')'
print(next('0x'+l['topics'][2][-40:] for l in r['logs'] if l['topics'][0]==t))")
  account=$(cast to-check-sum-address $account)
  put account=$account deployBlock=$(cast receipt $h blockNumber --rpc-url $R)
  note cloneBlox $h "side governed account $account minted by the official BasicFactory (cloneBlox): owner the founder, broadcaster the side setup key, recovery $SIDE_RECOVERY_ADDR, timelock 86400 s"
  SIDE_ACCOUNT=$account SIDE_TOKEN=$token DEPOSIT=61000000000000000000000 fs "setup()" | grep -E "setup done"
  bnote SideDemo.s.sol/setup "deposit|founder deposits 61,000 test tokens in the side account" \
    "roleConfigSide|role config: SIDE_HELD_AGENT (side agent key: may only file a token transfer through the timelock, executeWithTimeLock) and SIDE_REVIEWER (reviewer key: may sign the meta-approval of a held transfer, or approve it directly after the timelock); the broadcaster may relay both" \
    "guardWhitelist|guard whitelist: transfer may reach the side token only" \
    "guardWithdraw|guard: WETH.withdraw registered as time-delayed, WETH its only target" \
    "roleConfigWithdraw|role config: owner may withdraw proceeds (WETH unwrap, ETH transfer), only through the timelock"
  ;;

held)
  account=$(get account) token=$(get token)
  amt=1000000000000000000000 to=${HELD_TO:-$(cast wallet address ${PP_BIDDER_PK:?PP_BIDDER_PK names the recipient})}
  section "1. Review before settle"
  o=$(SIDE_ACCOUNT=$account SIDE_TOKEN=$token HELD_TO=$to HELD_AMOUNT=$amt fs "held()")
  id=$(echo "$o" | awk '/held txId/{print $NF}') rel=$(echo "$o" | awk '/releaseTime/{print $NF}')
  [[ -n $id ]] || { echo "no txId"; exit 1; }
  put heldTxId=$id heldReleaseTime=$rel heldTo=$to heldAmount=$amt
  bnote SideDemo.s.sol/held "agentHeld|HELD: the side agent key files a transfer of 1,000 side tokens to $to (the founder's bidder wallet) with executeWithTimeLock; Bloxchain holds it as txId $id, PENDING until releaseTime $rel (unix), 86400 s later"
  ;;

refuse)
  account=$(get account) id=$(get heldTxId)
  refuse approveEarly "the reviewer key approves held txId $id directly (approveTimeLockExecution) before its release time" \
    $SIDE_REVIEWER_PK $account $(cast calldata "approveTimeLockExecution(uint256)" $id) "BeforeReleaseTime(uint256,uint256)"
  ;;

approve)
  account=$(get account) token=$(get token) id=$(get heldTxId)
  o=$(SIDE_ACCOUNT=$account SIDE_TOKEN=$token HELD_TO=$(get heldTo) HELD_AMOUNT=$(get heldAmount) fs "approve(uint256)" $id)
  early=$(echo "$o" | awk '/seconds before releaseTime/{print $NF}')
  put heldSettledEarlySec=$early
  bnote SideDemo.s.sol/approve "reviewerMetaApprove|SETTLED: the reviewer key signs the meta-approval of txId $id and the side setup broadcaster relays it (approveTimeLockExecutionWithMetaTx); status COMPLETED and the 1,000 tokens arrived, $early s before the release time. The meta-tx approval path skips the release time by design (EngineBlox _txApprovalWithMetaTx); the direct path above enforces it"
  ;;

plan)
  account=$(get account) token=$(get token)
  q=$(cast call $QUOTER "quoteExactInputSingle((address,address,uint256,uint24,uint160))(uint256,uint160,uint32,uint256)" \
    "($token,$W,1000000000000000000000,3000,0)" --rpc-url $R | head -1 | cut -d' ' -f1)
  limit=$(python3 -c "print(int($q) // 1000 * 85 // 100)")
  echo "spot $(python3 -c "print(int($q)/1e3/1e18*1e6)") ETH per 1M; limit (85% of spot) $(python3 -c "print($limit/1e12)") ETH per 1M"
  section "2. A CCA auction on the current PublicPlan: setup"
  o=$(SIDE_ACCOUNT=$account SIDE_TOKEN=$token TRANCHE_MAX=10000000000000000000000 TRANCHES=6 INTERVAL_SEC=7200 MIN_PRICE_WAD=$limit fs "plan()")
  plan=$(echo "$o" | awk '$1=="plan"{print $2}') ad=$(echo "$o" | awk '/adoption txId/{print $NF}')
  [[ -n $plan && -n $ad ]] || { echo "plan step failed"; exit 1; }
  put plan=$(cast to-check-sum-address $plan) adoptionTx=$ad minPriceWad=$limit
  bnote SideDemo.s.sol/plan "roleConfigPlanAgent|role config: PLAN_AGENT for the side agent key (sign one-shot token transfers, which only the plan can relay once adopted)" \
    "planDeployed|side PublicPlan deployed from the current contracts/src/PublicPlan.sol: 6 tranches of 10,000 tokens, one every 2 h from now, limit $(python3 -c "print($limit/1e12)") ETH per 1M (85% of spot)" \
    "adoptionRequested|adoption requested (txId $ad)"
  SIDE_ACCOUNT=$account SIDE_TOKEN=$token SIDE_PLAN=$plan fs "adopt(uint256)" $ad | grep -E "adopted"
  bnote SideDemo.s.sol/adopt "planAdopted|plan adopted as the side account's only broadcaster (from here no meta-approval can be relayed on this account: the plan relays only tranche transfers)"
  [[ $(cast call $account "getBroadcasters()(address[])" --rpc-url $R) == "[$plan]" ]] || { echo "plan is not the only broadcaster"; exit 1; }
  ;;

auction)
  account=$(get account) token=$(get token) plan=$(get plan) limit=$(get minPriceWad)
  floor=$(python3 -c "print($limit * 106 // 100)") blocks=5000
  reason="Side demo, operator-run, not a model decision: tranche 1 through a Uniswap CCA auction, floor 6% above the plan's limit, 5000 blocks (about 17 min at 0.2 s blocks)."
  section "2. A CCA auction on the current PublicPlan: the sale"
  o=$(SIDE_ACCOUNT=$account SIDE_TOKEN=$token SIDE_PLAN=$plan FLOOR_WAD=$floor AUCTION_BLOCKS=$blocks REASON=$reason fs "auction()")
  # the auction address comes from the mined TrancheAuctioned event: forge's simulated address can differ
  h=$(python3 -I -c "import json;print(json.load(open('broadcast/SideDemo.s.sol/84532/auction-latest.json'))['transactions'][0]['hash'])")
  ev=$(cast receipt $h --json --rpc-url $R | python3 -I -c "
import json,sys
r=json.load(sys.stdin); t='$(cast keccak 'TrancheAuctioned(uint16,uint256,address,uint256,uint64,string)')'
l=next(l for l in r['logs'] if l['topics'][0]==t); d=l['data'][2:]
w=[int(d[i:i+64],16) for i in range(0,256,64)]
print(w[0], '0x%040x' % w[1], w[2], w[3])")
  read amount auction fq end <<< "$ev"
  [[ $(cast code $auction --rpc-url $R) != 0x ]] || { echo "no auction contract at $auction"; exit 1; }
  put auction=$(cast to-check-sum-address $auction) auctionAmount=$amount floorWad=$floor floorQ96=$fq auctionEndBlock=$end
  bnote SideDemo.s.sol/auction "agentAuction1|operator-run, not a model decision: the side agent key sells tranche 1 (10,000 tokens) through the plan by a 5000-block Uniswap CCA auction $auction, floor $(python3 -c "print($floor/1e12)") ETH per 1M (6% above the limit), ends at block $end (TrancheAuctioned)"
  echo "auction $auction ends at block $end (now $(cast block-number --rpc-url $R))"
  ;;

bid)
  : ${PP_BIDDER_PK:?}
  auction=$(get auction) fq=$(get floorQ96) bidder=$(cast wallet address $PP_BIDDER_PK)
  ticks=${BID_TICKS:-50} wei=${BID_WEI:-600000000000000}
  price=$(python3 -c "print($fq + $fq // 100 * $ticks)")
  [[ $(cast code $auction --rpc-url $R) != 0x ]] || { echo "no auction contract at $auction"; exit 1; }
  cast call $auction "submitBid(uint256,uint128,address,bytes)(uint256)" $price $wei $bidder 0x --value $wei --from $bidder --rpc-url $R >/dev/null
  section "2. The founder's bidder wallet bids"
  send bidderBid1 "BID (the founder's own bidder wallet $bidder, a founder's test wallet, not an outside buyer): $(python3 -c "print($wei/1e18)") ETH in the side plan's CCA auction, $ticks ticks over the floor (max $(python3 -c "print(($price*10**18>>96)/1e12)") ETH per 1M)" \
    $PP_BIDDER_PK $auction $(cast calldata "submitBid(uint256,uint128,address,bytes)" $price $wei $bidder 0x) $wei
  h=$(tail -1 $txs | cut -d' ' -f2)
  id=$(cast receipt $h --json --rpc-url $R | python3 -I -c "
import json,sys
r=json.load(sys.stdin); t='$(cast keccak 'BidSubmitted(uint256,address,uint256,uint128)')'
print(int(next(l for l in r['logs'] if l['topics'][0]==t)['topics'][1],16))")
  put bidder=$bidder bidId=$id bidWei=$wei
  ;;

settle)
  auction=$(get auction) plan=$(get plan) end=$(get auctionEndBlock) account=$(get account) token=$(get token)
  now=$(cast block-number --rpc-url $R)
  (( now > end )) || { echo "auction ends at block $end; now $now ($(( (end - now) / 5 )) s to go)"; exit 1; }
  section "2. Settlement"
  cast call $plan "settle(address)" $auction --rpc-url $R >/dev/null 2>&1 || \
    send auctionCheckpoint "checkpoint of the ended auction (anyone may send it)" $TEST_PK $auction $(cast calldata "checkpoint()")
  before=$(cast balance $account --rpc-url $R)
  h=$(cast send $plan "settle(address)" $auction --private-key $TEST_PK --rpc-url $R --async)
  [[ $(cast receipt $h status --rpc-url $R) == 1* ]] || { echo "settle failed: $h"; exit 1; }
  ev=$(cast receipt $h --json --rpc-url $R | python3 -I -c "
import json,sys
r=json.load(sys.stdin); t='$(cast keccak 'AuctionSettled(address,uint256,uint256)')'
d=next(l for l in r['logs'] if l['topics'][0]==t)['data'][2:]; print(int(d[:64],16), int(d[64:128],16))")
  read proceeds unsold <<< "$ev"
  amount=$(get auctionAmount) limit=$(get minPriceWad)
  sold=$(python3 -c "print($amount - $unsold)")
  got=$(python3 -c "print($(cast balance $account --rpc-url $R) - $before)")
  ok=$(python3 -c "print('yes' if $proceeds * 10**18 >= $sold * $limit else 'NO')")
  put auctionProceeds=$proceeds auctionUnsold=$unsold auctionSold=$sold limitCheck=$ok
  note auctionSettled1 $h "auction for tranche 1 settled through the plan by the founder wallet (anyone may settle; AuctionSettled): $proceeds wei ($(python3 -c "print($proceeds/1e18)") ETH) to the account, $unsold token units unsold and returned; tokens sold x limit = $(python3 -c "print(($sold*$limit+10**18-1)//10**18)") wei, proceeds >= that: $ok"
  echo "account ETH +$got wei; proceeds $proceeds; sold $sold; limit check $ok"
  [[ $ok == yes ]] || exit 1
  ;;

claim)
  : ${PP_BIDDER_PK:?}
  auction=$(get auction) id=$(get bidId) token=$(get token) bidder=$(get bidder)
  b0=$(tok $token $bidder)
  section "2. The bidder exits and claims"
  send bidderExit1 "the founder's bidder wallet exits its bid $id (exitBid): unspent ETH back" $PP_BIDDER_PK $auction $(cast calldata "exitBid(uint256)" $id)
  send bidderClaim1 "the founder's bidder wallet claims its tokens for bid $id (claimTokens)" $PP_BIDDER_PK $auction $(cast calldata "claimTokens(uint256)" $id)
  got=$(python3 -c "print($(tok $token $bidder) - $b0)")
  [[ $got != 0 && $got != -* ]] || { echo "claimTokens paid nothing"; exit 1; }
  put bidderTokens=$got
  echo "bidder received $got token units"
  ;;

summary)
  python3 -I - $js $EX <<'PY' >> $md
import json, sys
d, ex = json.load(open(sys.argv[1])), sys.argv[2]
print("\n### Addresses (chain 84532, side demo)")
for k, what in [("account", "side governed account (BasicFactory clone)"), ("plan", "side PublicPlan (current source)"),
                ("token", "side test token"), ("pool", "side Uniswap v3 pool"), ("auction", "CCA auction for tranche 1"),
                ("owner", "founder (the same test wallet as the other deployments)"), ("agent", "side agent key"),
                ("reviewer", "side reviewer key"), ("setup", "side setup broadcaster"), ("recovery", "side recovery"),
                ("bidder", "the founder's bidder wallet (a founder's test wallet)")]:
    if d.get(k):
        print(f"- {what}: {ex}/address/{d[k]}")
PY
  cat $md
  ;;
*) echo "unknown step $step"; exit 1 ;;
esac
