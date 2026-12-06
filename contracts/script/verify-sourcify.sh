#!/usr/bin/env bash
# Verifies a deployed PublicPlan (or, with CONTRACT=src/<File>.sol:<Name>, another contract of src/) on Sourcify
# (API v2) from this repo's source and foundry.toml settings.
# Blockscout picks the match up from Sourcify on its own.
#
#   script/verify-sourcify.sh <plan address> [creation tx hash] [chain id, default 84532]
#
# forge 1.2.x still calls Sourcify's removed v1 API, so this posts the standard JSON input to v2 itself.
set -euo pipefail
cd "$(dirname "$0")/.."

addr=${1:?plan address}
creation=${2:-}
chain=${3:-84532}
contract=${CONTRACT:-src/PublicPlan.sol:PublicPlan}
file=${contract%%:*}; name=${contract##*:}
ua="public-plan-verify/1.0"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

forge verify-contract "$addr" "$contract" --chain "$chain" --show-standard-json-input > "$tmp/input.json"
compiler=$(python3 -c "import json;print(json.load(open('out/${file##*/}/$name.json'))['metadata']['compiler']['version'])")
python3 - "$tmp/input.json" "$compiler" "$creation" "$contract" > "$tmp/body.json" <<'PY'
import json, sys
body = {"stdJsonInput": json.load(open(sys.argv[1])), "compilerVersion": sys.argv[2],
        "contractIdentifier": sys.argv[4]}
if sys.argv[3]:
    body["creationTransactionHash"] = sys.argv[3]
print(json.dumps(body))
PY

resp=$(curl -s -A "$ua" -X POST -H 'Content-Type: application/json' --data @"$tmp/body.json" \
  "https://sourcify.dev/server/v2/verify/$chain/$addr")
job=$(echo "$resp" | python3 -c "import json,sys;print(json.load(sys.stdin).get('verificationId',''))")
if [ -z "$job" ]; then
  echo "$resp" # e.g. already_verified
else
  echo "sourcify job $job"
  for _ in $(seq 1 30); do
    out=$(curl -s -A "$ua" "https://sourcify.dev/server/v2/verify/$job")
    if echo "$out" | grep -q '"isJobCompleted":true'; then break; fi
    sleep 5
  done
  echo "$out" | python3 -c "import json,sys;d=json.load(sys.stdin);c=d.get('contract') or {};print('match:',c.get('match'),'creation:',c.get('creationMatch'),'runtime:',c.get('runtimeMatch'),'error:',d.get('error'))"
fi
curl -s -A "$ua" "https://sourcify.dev/server/v2/contract/$chain/$addr"; echo
echo "https://repo.sourcify.dev/$chain/$addr"
