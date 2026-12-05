"""print-desk.py ROUND1.json: prints the market inputs the seller was given in round 1 of a desk record (agent/src/desk.ts saveTranscript)."""
import json, re, sys
d = json.load(open(sys.argv[1]))
llm = d["llm"]
p = d["out"]["steps"][0]["prompt"]
print("\x1b[38;5;244m# the desk record of this run, round 1: what the seller was told about Uniswap\x1b[0m")
print(f"\x1b[2mseller: {llm['provider']} {llm['model']} (effort {llm['effort']})\x1b[0m")
for line in p.split("\n"):
    for s in re.split(r"(?<=\.) (?=[A-Z])", line):
        if re.search(r"Limit price|Uniswap spot|Selling the whole tranche|Venues allowed", s):
            print("  " + s.strip())
