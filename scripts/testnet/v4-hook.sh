#!/bin/zsh
# Uniswap v4 hook on Base Sepolia: a v4 ETH / plan-token pool guarded by PlanGuardHook, which reads a real PublicPlan.
# Every step here is operator-run (no model decides anything here; the one model-decided sale is agent/scripts/v4-model-sale.ts).
#   deploy  the founder mints a side governed account (BasicFactory.cloneBlox), then V4Hook.s.sol deploys a test token,
#           a PublicPlan from the current contracts/src for that account (agent: the founder key), the hook at a mined
#           CREATE2 address, the v4 pool and its liquidity
#   swaps   an ordinary trader buys; the plan side (the founder, the plan's agent key) tries an oversize sell, a sell
#           that would push the price under the plan's limit, a sell inside the plan, and a second sell too soon
# Env: RPC; TEST_PK (the founder, ~/projects/.cache/keys/test-wallet.env); SIDE_REVIEWER_PK (the trader) and
# SIDE_SETUP_PK, SIDE_RECOVERY_ADDR (pp-side.env). Record: $OUT_DIR/base-sepolia-v4.{json,txs,links.md}.
# Fork proof: anvil --fork-url https://sepolia.base.org --port 8564; RPC=http://127.0.0.1:8564 OUT_DIR=<scratch> ...
set -e
setopt pipefail
R=${RPC:-https://sepolia.base.org}
here=${0:A:h}
DEP=${here:h:h}/deployments; DEP=${DEP:A}
OUT=${OUT_DIR:-$DEP}; OUT=${OUT:A}
[[ ( $R == *127.0.0.1* || $R == *localhost* ) && $OUT == $DEP ]] && { echo "a fork run must not write deployments/; set OUT_DIR"; exit 1; }
NAME=base-sepolia-v4
js=$OUT/$NAME.json txs=$OUT/$NAME.txs md=$OUT/$NAME.links.md
EX=https://sepolia.basescan.org
FACTORY=0xd0B7fb73518a6F02A06213c909EcB9F410C48Da8
SWAP=0x8B5bcC363ddE2614281aD875bad385E0A785D3B9
ZERO=0x0000000000000000000000000000000000000000
MIN_LIMIT=4295128740 # v4 MIN_SQRT_PRICE + 1
MAX_LIMIT=1461446703485210103287273052203988822378723970341 # v4 MAX_SQRT_PRICE - 1
SIG="swap((address,address,uint24,int24,address),(bool,int256,uint160),(bool,bool),bytes)"
unset AGENT_PK SETUP_PK OWNER_PK DEPLOY_NAME
: ${TEST_PK:?} ${SIDE_REVIEWER_PK:?} ${SIDE_SETUP_PK:?} ${SIDE_RECOVERY_ADDR:?}
owner=$(cast wallet address $TEST_PK) trader=$(cast wallet address $SIDE_REVIEWER_PK) setup=$(cast wallet address $SIDE_SETUP_PK)
[[ $owner == 0x5298057429611Bf5606dda6FbF07Cc7B73e602Bc ]] || { echo "TEST_PK is not the founder"; exit 1; }
cd $here/../../contracts

get(){ python3 -I -c "import json,sys;print(json.load(open(sys.argv[1]))[sys.argv[2]])" $js $1; }
put(){ python3 -I -c "
import json,os,sys
p=sys.argv[1]; d=json.load(open(p)) if os.path.exists(p) else {}
for kv in sys.argv[2:]:
    k,v=kv.split('=',1); d[k]=int(v) if v.isdigit() else v
t=p+'.tmp'; f=open(t,'w'); json.dump(d,f,indent=2,sort_keys=True); f.write('\n'); f.close(); os.replace(t,p)" $js "$@"; }
section(){ echo "\n### $1" >> $md; }
note(){ echo "$1 $2" >> $txs; echo "- $3: $EX/tx/$2" >> $md; echo "  $1 $2"; }
key(){ echo "($ZERO,$(get token),3000,60,$(get hook))"; }
swap(){ # label description pk zeroForOne amountSpecified value
  local lim=$MAX_LIMIT; [[ $4 == true ]] && lim=$MIN_LIMIT
  local h=$(cast send $SWAP $SIG "$(key)" "($4,$5,$lim)" "(false,false)" 0x --value $6 --private-key $3 --rpc-url $R --async)
  [[ $(cast receipt $h status --rpc-url $R) == 1* ]] || { echo "$1 failed: $h"; exit 1; }
  note $1 $h "$2"
}
refuse(){ # label description pk amountSpecified expected-reason: a plan-side sell, eth_call first, then sent for real
  local err data inner why h used from=$(cast wallet address $3)
  local args=("$(key)" "(false,$4,$MAX_LIMIT)" "(false,false)" 0x)
  err=$(cast call $SWAP $SIG $args --from $from --rpc-url $R 2>&1) && { echo "$1 would succeed; stopping"; exit 1; }
  data=$(echo "$err" | grep -oE 'data: "0x[0-9a-fA-F]+' | head -1 | grep -oE '0x[0-9a-fA-F]+')
  # PoolManager wraps a hook's revert: WrappedError(hook, hook selector, reason, HookCallFailed)
  inner=$(cast decode-error --sig "WrappedError(address,bytes4,bytes,bytes)" $data | sed -n 3p)
  why=$(cast decode-error --sig "OffPlan(string)" $inner | tr -d '"')
  [[ $why == "$5" ]] || { echo "$1 reverted for another reason: $why ($err)"; exit 1; }
  h=$(cast send $SWAP $SIG $args --gas-limit 500000 --private-key $3 --rpc-url $R --async)
  [[ $(cast receipt $h status --rpc-url $R) == 0* ]] || { echo "$1 did not revert"; exit 1; }
  used=$(cast receipt $h gasUsed --rpc-url $R)
  (( used < 500000 )) || { echo "$1 ran out of gas instead of being refused"; exit 1; }
  note "REFUSED:$1" $h "REFUSED by the hook: $2 (PoolManager WrappedError around PlanGuardHook OffPlan(\"$why\"); gas used $used of 500000)"
}

case $1 in
deploy)
  [[ -e $js ]] && { echo "$js exists; this record is written once"; exit 1; }
  mkdir -p $OUT
  h=$(cast send $FACTORY "cloneBlox(address,address,address,uint256)" $owner $setup $SIDE_RECOVERY_ADDR 86400 \
    --gas-limit 16777216 --private-key $TEST_PK --rpc-url $R --async)
  account=$(cast receipt $h --json --rpc-url $R | python3 -I -c "
import json,sys
r=json.load(sys.stdin); assert int(r['status'],16)==1, 'cloneBlox failed'
t='$(cast keccak 'BloxCloned(address,address,address)')'
print(next('0x'+l['topics'][2][-40:] for l in r['logs'] if l['topics'][0]==t))")
  account=$(cast to-check-sum-address $account)
  cat > $md <<EOF
# Uniswap v4 hook on Base Sepolia (chain 84532): PlanGuardHook makes a v4 pool respect the public plan

A v4 pool (native ETH / a fresh test token, 0.3%, tick spacing 60) whose hook reads a real PublicPlan, deployed from the
current contracts/src/PublicPlan.sol for a fresh side account (a BasicFactory clone, owner the founder). This plan is
NOT adopted as that account's broadcaster and is not the live plan (deployments/base-sepolia-2.*). The plan's agent
here is the founder test key, so the founder's sells are the plan's side. Every swap below is operator-run: the
operator chose each size and order; no model decides anything in this demo.

The hook (contracts/src/PlanGuardHook.sol) lets everyone trade, except that a plan-side sell of the token must be
exact-input, at most one tranche (trancheMax), not before the plan's nextAt or sooner than the plan's interval after
the last plan-side sell, and must leave the pool price at or above the plan's limit (minPriceWad), with an average
price at or above it too, and the plan-side total stays within tranches * trancheMax. Plan-side means: the caller of
the PoolManager is the plan or its account, or the transaction comes from the plan's agent key (tx.origin, any
router). hookData is ignored (a declared seller cannot be verified).
What it cannot check: who pays a router's swap. Tokens moved to a fresh wallet, or sold from another key or through a
relayer, trade as an ordinary trader's; sales in any other pool or venue (v3, another v4 pool, OTC) never reach this
hook; it does not update the plan's own state (sold, nextAt, remaining), so the timing shown is the hook's own
interval clock. The plan's design closes the wallet gap upstream (the account's tokens leave only through the plan,
its only broadcaster), but this PublicPlan has no v4 sell path yet and is not adopted: the plan side in this demo is
the founder key acting as the plan's agent, operator-run.

Uniswap v4 addresses from docs.uniswap.org (v4 deployments, Base Sepolia): PoolManager
0x05E73354cFDd6745C338b50BcFDfA3Aa6fA03408, PoolSwapTest $SWAP, PoolModifyLiquidityTest
0x37429cD17Cb1454C34E7F50b09725202Fd533039. The hook is deployed through the canonical CREATE2 deployer
0x4e59b44847b379578588920cA78FbF26c0B4956C at a mined salt so its address grants beforeSwap and afterSwap only.

### Setup
EOF
  : > $txs
  note cloneBlox $h "side account $account minted by the official BasicFactory (cloneBlox): owner the founder, broadcaster the side setup key, timelock 86400 s"
  o=$(SIDE_ACCOUNT=$account forge script script/testnet/V4Hook.s.sol --rpc-url $R --broadcast --slow 2>&1) || { echo "$o" | tail -20; exit 1; }
  echo "$o" > $OUT/$NAME.forge.log
  echo "$o" | grep -m1 -oE 'V4JSON .*' | cut -d' ' -f2- > $js
  put account=$account deployBlock=$(cast receipt $h blockNumber --rpc-url $R)
  python3 -I - broadcast/V4Hook.s.sol/84532/run-latest.json \
    "token|test token deployed (PPTEST, 1,000,000 to the founder)" \
    "plan|PublicPlan deployed from the current contracts/src for the side account: agent the founder key, 3 tranches of at most 6,000 tokens, 600 s apart, limit 0.8e-6 ETH per token (minPriceWad 800000000000)" \
    "hook|PlanGuardHook deployed through the CREATE2 deployer at the mined salt (address low bits 0xC0: beforeSwap + afterSwap)" \
    "poolInit|v4 pool initialized with the hook at 1,000,000 tokens per ETH (1e-6 ETH per token)" \
    "approveLiquidity|founder approves PoolModifyLiquidityTest for the token" \
    "approveSwap|founder approves PoolSwapTest for the token" \
    "liquidity|liquidity added in ticks 132120..144180 (about 0.0098 ETH and 9,900 tokens)" <<'PY' | while read -r l h d; do note $l $h "$d"; done
import json, sys
f, want = sys.argv[1], sys.argv[2:]
b = json.load(open(f))
t, rc = b["transactions"], b["receipts"]
assert len(t) == len(want), f"{len(t)} transactions, expected {len(want)}"
st = {r["transactionHash"]: int(r["status"], 16) for r in rc}
for x, w in zip(t, want):
    assert st.get(x["hash"]) == 1, f"{x['hash']} did not succeed"
    label, desc = w.split("|", 1)
    print(label, x["hash"], desc)
PY
  echo "\nHook $(get hook), plan $(get plan), token $(get token), side account $account; pool id $(get poolId)." >> $md
  ;;
swaps)
  section "Swaps"
  swap traderBuy "ordinary trader (side reviewer key $trader) buys tokens for 0.0005 ETH: passes, the hook does not restrict non-plan swaps" $SIDE_REVIEWER_PK true -500000000000000 0.0005ether
  refuse sellOversize "plan side (the founder, the plan's agent key) sells 7,000 tokens, over the 6,000 trancheMax" $TEST_PK -7000000000000000000000 "tranche too big"
  refuse sellBelowLimit "plan side sells 5,000 tokens, which would push the pool price under the plan's 0.8e-6 ETH limit" $TEST_PK -5000000000000000000000 "below limit price"
  swap planSell "plan side sells 500 tokens, inside the plan: passes; the hook emits PlanSale (amount, proceeds, price) in the pool's own hook" $TEST_PK false -500000000000000000000 0
  refuse sellTooSoon "plan side sells 500 tokens again right after, sooner than the plan's 600 s interval" $TEST_PK -500000000000000000000 "too early: interval"
  put planSold=$(cast call $(get hook) "planSold()(uint256)" --rpc-url $R | cut -d' ' -f1) planProceeds=$(cast call $(get hook) "planProceeds()(uint256)" --rpc-url $R | cut -d' ' -f1)
  ;;
*) echo "usage: $0 deploy|swaps"; exit 1 ;;
esac
