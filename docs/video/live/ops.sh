#!/bin/zsh
# Operator steps of the live take, each recorded in its own pty (rec-term.py) and run by hand in this order:
#   team    test accounts 2-4 post offers, labelled "a team test wallet" (founder-side money, never outside buyers)
#   book    the public book of tranche 1, read back from the chain
#   desk    what the desk read about each wallet and how it labelled it (its saved transcript), and its decision
#   halt    the founder calls halt() on the plan
#   refuse  after halt, a valid agent-signed tranche 2 is sent through the plan and reverts OffPlan("halted") (operator-run)
#   bid     a team test wallet bids in tranche 1's auction (only after both outside buyers have bid)
set -e
step=${1:?team|book|desk|halt|refuse|bid}
ROOT=${0:A:h}/../../..; A=$ROOT/agent
export PATH=$HOME/.nvm/versions/node/v22.23.5/bin:$HOME/.foundry/bin:$PATH
set -a; . ~/projects/.cache/test-accounts.env; . ~/projects/.cache/keys/pp-side.env; set +a
export DEPLOY_NAME=base-sepolia-demo RPC_URL=https://sepolia.base.org LOG_RPC_URL=https://base-sepolia-rpc.publicnode.com BIDDER_WHO="a team test wallet"
P=$(python3 -c "import json;print(json.load(open('$ROOT/deployments/base-sepolia-demo.json'))['plan'])")
NAMES="0x5A0C5fC0Ae8133496f6b1d2c2fd73F8B16F1415d=Outside-A,0x8025d7a4F9F2Dc559013ee876Ac463c7B97f3bF5=Outside-B,$TEST_ACCOUNT_2_ADDRESS=Team-2,$TEST_ACCOUNT_3_ADDRESS=Team-3,$TEST_ACCOUNT_4_ADDRESS=Team-4"
c(){ print -P "%F{244}# $1%f"; }
cd $A
case $step in
team)
  c "three team test wallets post offers (founder-side money, labelled as team in every post)"
  PP_BIDDER_PK=$TEST_ACCOUNT_2_KEY npx tsx scripts/testnet-bidder.ts offer 0.0004 0.084 "team test wallet: 0.0004 ETH for tranche 1"
  PP_BIDDER_PK=$TEST_ACCOUNT_3_KEY npx tsx scripts/testnet-bidder.ts offer 0.0003 0.086 "team test wallet: 0.0003 ETH for tranche 1"
  PP_BIDDER_PK=$TEST_ACCOUNT_4_KEY npx tsx scripts/testnet-bidder.ts offer 0.0005 0.085 "team test wallet: 0.0005 ETH for tranche 1" ;;
book)
  c "the public book for tranche 1, read back from the chain"
  AGENT_PK=$SIDE_AGENT_PK BOOK_NAMES=$NAMES npx tsx ../docs/video/print-book.mts 0 ;;
desk)
  c "the desk's own record: what it read on-chain about each wallet, its label, and its decision"
  BOOK_NAMES=$NAMES python3 ../docs/video/live/print-labels.py $(ls -t ../web/public/data/books/base-sepolia-demo-t0-r*.json | head -1) ;;
halt)
  c "the founder (the account's owner) stops the plan: halt()"
  cd $ROOT; RPC=$RPC_URL TEST_PK=$TEST_ACCOUNT_1_KEY SIDE_NAME=base-sepolia-demo zsh scripts/testnet/halt-demo.sh halt
  echo "halted() = $(cast call $P 'halted()(bool)' --rpc-url $RPC_URL)" ;;
refuse)
  c "after halt(): the agent key's valid tranche-2 transfer sent through the plan (operator-run)"
  cd $ROOT; RPC=$RPC_URL TEST_PK=$TEST_ACCOUNT_1_KEY SIDE_NAME=base-sepolia-demo zsh scripts/testnet/halt-demo.sh refuse
  tail -1 deployments/base-sepolia-demo.links.md ;;
bid)
  c "a team test wallet bids in the tranche 1 auction, after the outside buyers"
  PP_BIDDER_PK=$TEST_ACCOUNT_2_KEY npx tsx scripts/testnet-bidder.ts bid 0.0002 3 0 ;;
esac
