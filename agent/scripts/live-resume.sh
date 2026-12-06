#!/bin/bash
# Restarts the live second plan's seller agent and the three demo buyers on Base Sepolia (after a reboot). Sends nothing itself:
# each agent rebuilds its state from the chain on every tick, so a restart mid-book is safe. Logs: ~/projects/.cache/pp-live/.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH=$HOME/.nvm/versions/node/v22.23.5/bin:$PATH
pgrep -f "src/cli.ts watch|buyers-run" >/dev/null && { echo "already running: $(pgrep -f 'src/cli.ts watch|buyers-run' | tr '\n' ' ')"; exit 1; }
L=${LIVE_LOGS:-$HOME/projects/.cache/pp-live}; mkdir -p "$L"
set -a; . "$HOME/projects/.cache/keys/openai.env"; set +a
export DEPLOY_NAME=base-sepolia-2 RPC_URL=https://sepolia.base.org LOG_RPC_URL=https://base-sepolia-rpc.publicnode.com LLM_PROVIDER=openai \
  REQUIRE_MODEL=1 LLM_CACHE=off BOOK_SECONDS=600 REPLY_SECONDS=600
SELLER_PROVIDER=openai SELLER_MODEL=gpt-5.4-mini nohup caffeinate -is npm run -s watch >> "$L/seller.log" 2>&1 &
BUYER_PROVIDER=openai BUYER_MODEL=gpt-5.4-mini nohup caffeinate -is npm run -s buyers watch >> "$L/buyers.log" 2>&1 &
sleep 5; echo "seller + buyers: $(pgrep -f 'src/cli.ts watch|buyers-run' | tr '\n' ' '); logs in $L"
