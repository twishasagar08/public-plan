# Prints the testnet deployment as a Markdown list of explorer links: addresses from deployments/<name>.json,
# transactions from forge's broadcast records and the hashes deploy.sh noted for the cast-sent ones.
# Usage: links.py <deployment.json> <txs file> <contracts/broadcast dir> <explorer>
import json, os, sys

dep_path, txs_path, bdir, ex = sys.argv[1:5]
d = json.load(open(dep_path))
chain = str(d["chainId"])
print(f"\n### Addresses (chain {chain})")
for k in ["account", "plan", "token", "pool", "owner", "agent", "recovery"]:
    if d.get(k):
        print(f"- {k}: {ex}/address/{d[k]}")

noted = dict(l.split() for l in open(txs_path) if l.strip())
labels = {
    ("Pool.s.sol", "CREATE"): "test token deployed",
    ("Pool.s.sol", "deposit()"): "founder wraps ETH for the pool",
    ("Pool.s.sol", "createAndInitializePoolIfNecessary(address,address,uint24,uint160)"): "Uniswap v3 pool created",
    ("Pool.s.sol", "approve(address,uint256)"): "founder approves the position manager",
    ("Pool.s.sol", "mint((address,address,uint24,int24,int24,uint256,uint256,uint256,uint256,address,uint256))"): "liquidity added",
    ("DeployTestnet.s.sol", "transfer(address,uint256)"): "founder deposits tokens in the account",
    ("DeployTestnet.s.sol", "roleConfigBatchRequestAndApprove(((uint256,uint256,uint8,(address,address,uint256,uint256,bytes32,bytes4,bytes),bytes32,bytes32,(address,uint256,address,uint256)),(uint256,uint256,address,bytes4,uint8,uint256,uint256,address),bytes32,bytes,bytes))"): "role config: PLAN_AGENT created and scoped",
    ("DeployTestnet.s.sol", "guardConfigBatchRequestAndApprove(((uint256,uint256,uint8,(address,address,uint256,uint256,bytes32,bytes4,bytes),bytes32,bytes32,(address,uint256,address,uint256)),(uint256,uint256,address,bytes4,uint8,uint256,uint256,address),bytes32,bytes,bytes))"): "guard whitelist: transfer may reach the token only",
    ("DeployTestnet.s.sol", "CREATE"): "plan contract deployed",
    ("DeployTestnet.s.sol", "updateBroadcasterRequest(address,address)"): "adoption requested",
    ("Adopt.s.sol", None): "plan adopted as the only broadcaster",
    ("SellTranche.s.sol", None): "ALLOWED: agent-signed tranche sold through the plan",
    ("ProposeChange.s.sol", "CREATE"): "proposed new plan deployed",
    ("ProposeChange.s.sol", "updateBroadcasterRequest(address,address)"): "plan change filed (pending on the timelock)",
}
cast_labels = {
    "cloneBlox": "governed account minted by the official BasicFactory (cloneBlox)",
    "founderDrain": "REFUSED: founder tries to move the account's tokens to their own wallet (NoPermission)",
    "changeNow": "REFUSED: founder approves the plan change before the timelock (BeforeReleaseTime)",
}

print("\n### Transactions")
def show(label, h):
    print(f"- {label}: {ex}/tx/{h}")

# in the order deploy.sh sends them
for s in ["Pool.s.sol", "cloneBlox", "DeployTestnet.s.sol", "Adopt.s.sol", "SellTranche.s.sol", "founderDrain",
          "ProposeChange.s.sol", "changeNow"]:
    if s in cast_labels:
        if s in noted:
            show(cast_labels[s], noted[s])
        continue
    p = os.path.join(bdir, s, chain, "run-latest.json")
    if not os.path.exists(p):
        continue
    for t in json.load(open(p))["transactions"]:
        kind = "CREATE" if t["transactionType"] == "CREATE" else t.get("function")
        show(labels.get((s, kind)) or labels.get((s, None)) or f"{s} {kind}", t["hash"])
