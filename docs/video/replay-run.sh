#!/bin/zsh
# The stability take: re-ask the seller's final decision for this run's book N times (agent/scripts/replay-desk.ts, no cache).
export PATH=$HOME/.foundry/bin:$PATH
cd ${0:A:h}/../../agent
export SELLER_PROVIDER=${SELLER_PROVIDER:-openai} SELLER_MODEL=${SELLER_MODEL:-gpt-5.4} SELLER_EFFORT=${SELLER_EFFORT:-low} LLM_CACHE=off
print -P "%F{244}# recorded on a Base mainnet fork: re-ask the seller ($SELLER_MODEL) its final decision on the same book, ${2:-5} times, nothing sold%f"
print -P "%F{244}# npx tsx scripts/replay-desk.ts ${1:-0} ${2:-5}%f"
npx tsx --env-file=.env.forklive scripts/replay-desk.ts ${1:-0} ${2:-5} 2>&1 | grep -v "^   0x\|^   step" 
