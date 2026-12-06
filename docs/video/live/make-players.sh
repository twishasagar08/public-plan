#!/bin/zsh
# Builds the terminal player pages from the live take's casts: make-players.sh TAKE_DIR (holds seller.cast team.cast book.cast desk.cast)
set -e
D=${1:?take dir}; H=${0:A:h}; M=$H/../make-term.py
NOTE="Live on Base Sepolia testnet, 6 Dec 2026. Real run at normal speed; long waits cut and marked."
python3 $M $D/seller.cast $D/seller.html ${MARKERS:-$H/seller-markers.json} "agent: npm run watch (base-sepolia-demo)" "$NOTE"
for s in team book desk; do python3 $M $D/$s.cast $D/$s.html - "docs/video/live/ops.sh $s" "$NOTE"; done
python3 $H/restyle-term.py $D/seller.html "Exhibit A. The seller agent's terminal"
python3 $H/restyle-term.py $D/team.html "Exhibit B. Team test wallets post offers"
python3 $H/restyle-term.py $D/book.html "Exhibit C. The public book, read from the chain"
python3 $H/restyle-term.py $D/desk.html "Exhibit D. The desk's record of each wallet"
