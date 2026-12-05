#!/bin/zsh
# The terminal take: one negotiated tranche on the Base mainnet fork (tranche.sh), then the book read back from the chain.
# Run after agent/scripts/fork/setup.sh. Keys stay in the env files; nothing here prints them.
export PATH=$HOME/.foundry/bin:$PATH
TR=${1:-0}
A=${0:A:h}/../../agent
print -P "%F{244}# recorded on a Base mainnet fork (anvil, chain id $(cast chain-id --rpc-url http://127.0.0.1:8545)); seller: ${SELLER_MODEL:-gpt-5.4}%f"
print -P "%F{244}# agent/scripts/fork/tranche.sh $TR%f"
zsh $A/scripts/fork/tranche.sh $TR
echo
print -P "%F{244}# the public book for this tranche, read back from the chain%f"
cd $A
NAMES=$(set -a; . ./.env.forklive; set +a; echo "$(cast wallet address $FUND_PK)=Fund,$(cast wallet address $BLUFFER_PK)=Bluffer,$(cast wallet address $MANIP_PK)=Manipulator,$(cast wallet address $OUTSIDE_PK)=Outside")
BOOK_NAMES=$NAMES npx tsx --env-file=.env.forklive ../docs/video/print-book.mts $TR
