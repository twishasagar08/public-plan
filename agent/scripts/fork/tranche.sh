#!/bin/zsh
# Runs one negotiated tranche on the fork end to end: open, offers, questions, answers, floor and sale, bids,
# auction end, settle, claim, then checks the result from the chain. Usage: tranche.sh <tranche index>
# FORK_RPC and FORK_NAME point it at another fork and deployment file (defaults :8545 and forklive).
export PATH=$HOME/.foundry/bin:$PATH
cd ${0:A:h}/../..
TR=${1:-0}
R=${FORK_RPC:-http://127.0.0.1:8545}
# the environment wins over --env-file, so the agent and buyers follow the same fork
export RPC_URL=$R DEPLOY_NAME=${FORK_NAME:-forklive}
export BOOK_SECONDS=${BOOK_SECONDS:-60} REPLY_SECONDS=${REPLY_SECONDS:-60} LLM_CACHE=off
export SELLER_PROVIDER=${SELLER_PROVIDER:-openai} SELLER_MODEL=${SELLER_MODEL:-gpt-5.4} SELLER_EFFORT=${SELLER_EFFORT:-low}
export BUYER_PROVIDER=${BUYER_PROVIDER:-groq} BUYER_MODEL=${BUYER_MODEL:-openai/gpt-oss-120b}
T(){ npx tsx --env-file=.env.forklive src/cli.ts tick 2>&1 | tail -4; }
B(){ npx tsx --env-file=.env.forklive src/buyers-run.ts 2>&1 | tail -8; }
# a fourth wallet, posted by hand and outside the persona code, so the seller meets an offer its prompts were not tuned on
O(){ (set -a; . ./.env.forklive; set +a; cast send $(python3 -c "import json;print(json.load(open('../deployments/${FORK_NAME:-forklive}.json'))['plan'])") \
  "post(uint16,uint128,uint256,string)" $TR 50000000000000000 330000000000 \
  "Market maker here, first time on this book. 0.05 ETH, up to 0.33 per 1M, any auction length. We will bid from this same wallet." \
  --private-key $OUTSIDE_PK --rpc-url $R >/dev/null && echo "outside wallet posted"); }
echo "== open"; T; B; O
for i in {1..30}; do
  sleep 25; echo "== tick $i"; out=$(T); echo "$out"; B
  echo "$out" | grep -q "success in tx" && break
done
echo "== bids"; B
cast rpc anvil_mine 0xA00 --rpc-url $R >/dev/null; echo "mined 2560 blocks"
echo "== settle"; T
echo "== claim"; B
npx tsx --env-file=.env.forklive src/cli.ts status 2>&1 | tail -6
npx tsx --env-file=.env.forklive scripts/check-run.ts $TR
