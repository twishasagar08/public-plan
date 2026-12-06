"""print-labels.py DESK.json: the desk's record of one round (agent/src/desk.ts saveTranscript): each wallet's on-chain facts, label and why, then the decision."""
import json, os, sys
d = json.load(open(sys.argv[1])); o = d["out"]
names = dict(kv.split("=") for kv in os.environ.get("BOOK_NAMES", "").split(",") if kv)
names = {k.lower(): v for k, v in names.items()}
dim, off = "\x1b[2m", "\x1b[0m"
col = {"credible": "\x1b[38;5;114m", "discounted": "\x1b[38;5;214m", "refused": "\x1b[38;5;204m"}
print(f"{dim}seller: {d['llm']['provider']} {d['llm']['model']}; record {os.path.basename(sys.argv[1])}{off}")
for b in o.get("bidders") or []:
    who = names.get(b["addr"].lower(), b["addr"][:10])
    funded = "; ".join(b.get("fundedByFounder") or []) or "nothing from the founder's side"
    print(f"{who:<10} holds {b['eth'] + b['weth']:.4f} ETH, offers {b['offersEth']:.4f} at max {b['maxPricePer1M']:.4f}/1M, coverage {b['coverage']}, funded: {funded}")
    print(f"           {col.get(b.get('label'), '')}{b.get('label', '?').upper()}{off}: {b.get('why', '')}")
dec = o.get("decision")
if dec:
    fl = f", floor {int(dec['floorWad']) / 1e12:.4f}/1M, {dec['blocks']} blocks" if dec.get("venue") == "auction" else ""
    print(f"\nDECISION ({dec.get('by')}): {dec['venue'].upper()}{fl}\n  {dec.get('reason', '')}")
