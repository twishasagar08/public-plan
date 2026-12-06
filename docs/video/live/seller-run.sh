#!/bin/zsh
# The live take's seller: the real agent on the base-sepolia-demo plan (Base Sepolia testnet), recorded in a pty by rec-term.py.
# Keys stay in the env files; nothing here prints them. Stop it (Ctrl-C / kill) once the refusal is shown.
cd ${0:A:h}/../../../agent
export PATH=$HOME/.nvm/versions/node/v22.23.5/bin:$HOME/.foundry/bin:$PATH
set -a; . ~/projects/.cache/keys/openai.env; . ~/projects/.cache/keys/pp-side.env; set +a
export AGENT_PK=$SIDE_AGENT_PK DEPLOY_NAME=base-sepolia-demo RPC_URL=https://sepolia.base.org \
  LOG_RPC_URL=https://base-sepolia-rpc.publicnode.com LLM_PROVIDER=openai REQUIRE_MODEL=1 LLM_CACHE=off \
  BOOK_SECONDS=${BOOK_SECONDS:-240} REPLY_SECONDS=${REPLY_SECONDS:-90} TICK_SECONDS=${TICK_SECONDS:-20} \
  SELLER_PROVIDER=openai SELLER_MODEL=gpt-5.4-mini
unset SIDE_AGENT_PK SIDE_REVIEWER_PK SIDE_SETUP_PK SIDE_RECOVERY_PK
print -P "%F{244}# LIVE on Base Sepolia testnet (chain $(cast chain-id --rpc-url $RPC_URL)), $(date '+%d %b %Y %H:%M IST'); seller model: $SELLER_MODEL%f"
print -P "%F{244}# plan $(python3 -c "import json;print(json.load(open('../deployments/base-sepolia-demo.json'))['plan'])"): the founder's fixed terms, read from the chain%f"
npm run -s status
echo
print -P "%F{244}# the seller agent: npm run watch (book open ${BOOK_SECONDS} s, answers ${REPLY_SECONDS} s)%f"
# repeated tick lines (same text but for the numbers) are shown once, so the take has no screens of identical waits
npm run -s watch 2>&1 | awk '{k=$0; gsub(/[0-9]+/,"#",k)} k!=last {print; fflush()} {last=k}'
