// A plain test bidder for the Base Sepolia run: one wallet, funded by the founder, that posts in the plan's public book
// and bids in the plan's Uniswap CCA auction like any outside buyer. Its posts say who funded it. No model writes them.
// Key: PP_BIDDER_PK (from ~/projects/.cache/keys/pp-bidder.env). Chain: DEPLOY_NAME's deployment; the RPC must serve it.
//   offer <ethCommit> <maxPricePer1M> <text>   post an offer for the next tranche
//   say <text>                                 post an answer in the book for the next tranche
//   unwrap <eth>                               WETH -> ETH (CCA bids pay native ETH)
//   bid <eth> <ticksAboveFloor> [tranche]      wait for that tranche's auction, then bid (simulated first)
//   claim [tranche]                            after the auction: exitBid and claimTokens for every bid of this wallet
import { getAddress, parseAbi, parseAbiItem, parseEther, type Address, type Hex } from "viem";
import { per1M, post, wadFrom1M } from "../src/book.js";
import { assertChain, logsInChunks } from "../src/chain.js";
import { personaChain } from "../src/buyers.js";
import { loadConfig } from "../src/config.js";
import { readPlan } from "../src/plan.js";
import { confirmed, setTxHeader } from "../src/txlog.js";

const ccaAbi = parseAbi([
  "function submitBid(uint256 maxPrice, uint128 amount, address owner, bytes hookData) payable returns (uint256)",
  "function exitBid(uint256 bidId)",
  "function claimTokens(uint256 bidId)",
  "function clearingPrice() view returns (uint256)",
]);
const bidSubmitted = parseAbiItem("event BidSubmitted(uint256 indexed id, address indexed owner, uint256 price, uint128 amount)");
const auctioned = parseAbiItem("event TrancheAuctioned(uint16 indexed index, uint256 amount, address auction, uint256 floorPriceQ96, uint64 endBlock, string reason)");
const wethAbi = parseAbi(["function withdraw(uint256)"]);

const cfg = loadConfig();
if (!process.env.PP_BIDDER_PK) throw new Error("PP_BIDDER_PK not set");
const c = personaChain(cfg, process.env.PP_BIDDER_PK as Hex);
setTxHeader(`Test bidder on ${cfg.name}: the team's own wallet, funded by the founder`);
await assertChain(c, cfg);
const me = c.signer.address;
const link = (h: string) => `${cfg.net.explorer}/tx/${h}`;
const [cmd, ...args] = process.argv.slice(2);

async function send(address: Address, abi: typeof ccaAbi | typeof wethAbi, functionName: string, a: unknown[], value: bigint | undefined, label: string, what: string) {
  const { request } = await c.pub.simulateContract({ address, abi, functionName, args: a, value, account: c.signer } as never);
  const hash = await c.wallet.writeContract(request as never);
  const r = await confirmed(c, cfg, label, what, hash);
  console.log(`${functionName}: ${r.status} ${link(hash)}`);
  if (r.status !== "success") process.exit(1);
  return r;
}

/** The plan's auction for a tranche, from its TrancheAuctioned event; polls until it exists. A tranche already sold is
 * searched from the plan's deploy block; one still to come only in the last 3000 blocks (about 10 min on Base Sepolia). */
async function auctionFor(tranche: number) {
  const sold = (await readPlan(c as never, cfg)).sold > tranche;
  for (;;) {
    const latest = await c.pub.getBlockNumber();
    const logs = await logsInChunks(
      (fromBlock, toBlock) => c.pub.getLogs({ address: cfg.deployment.plan, event: auctioned, args: { index: tranche }, fromBlock, toBlock }),
      sold ? BigInt(cfg.deployment.deployBlock) : latest > 3000n ? latest - 3000n : 0n,
      latest,
    );
    if (!logs.length && sold) throw new Error(`tranche ${tranche + 1} was not sold by auction`);
    if (logs.length) return logs[0];
    await new Promise((r) => setTimeout(r, 3000));
  }
}

if (cmd === "offer" || cmd === "say") {
  const p = await readPlan(c as never, cfg);
  const [eth, price, ...rest] = cmd === "offer" ? args : ["0", "0", ...args];
  const text = rest.join(" ");
  const what = cmd === "offer" ? `OFFER (test bidder, the team's own wallet funded by the founder) for tranche ${p.sold + 1}: commits ${eth} ETH at up to ${price} per 1M; "${text.slice(0, 140)}"`
    : `the test bidder (the team's own wallet funded by the founder) posts in the book for tranche ${p.sold + 1}: "${text.slice(0, 140)}"`;
  const r = await post(c as never, cfg, p.sold, text, parseEther(eth), price === "0" ? 0n : wadFrom1M(Number(price)), { label: `bidder${cmd === "offer" ? "Offer" : "Say"}${p.sold + 1}`, what });
  console.log(`posted for tranche ${p.sold + 1}: ${r.status} ${link(r.transactionHash)}`);
} else if (cmd === "unwrap") {
  await send(cfg.net.weth, wethAbi, "withdraw", [parseEther(args[0])], undefined, "bidderUnwrap", `the test bidder unwraps ${args[0]} WETH to ETH`);
} else if (cmd === "bid") {
  const value = parseEther(args[0]);
  const ticks = BigInt(args[1] ?? 2);
  const tranche = Number(args[2] ?? (await readPlan(c as never, cfg)).sold);
  console.log(`waiting for the auction of tranche ${tranche + 1}`);
  const e = await auctionFor(tranche);
  const auction = getAddress(e.args.auction!);
  const floor = e.args.floorPriceQ96!;
  const price = floor + (floor / 100n) * ticks; // the plan sets tickSpacing = floor / 100; a bid must clear the floor by a tick
  console.log(`auction ${auction}, floor ${per1M((floor * 10n ** 18n) >> 96n).toPrecision(4)} per 1M, ends block ${e.args.endBlock}; bidding ${args[0]} ETH at ${per1M((price * 10n ** 18n) >> 96n).toPrecision(4)} per 1M`);
  await send(auction, ccaAbi, "submitBid", [price, value, me, "0x"], value, `bidderBid${tranche + 1}`,
    `BID (test bidder, the team's own wallet funded by the founder): ${args[0]} ETH in the CCA auction for tranche ${tranche + 1}, ${ticks} tick(s) over the floor`);
} else if (cmd === "claim") {
  const tranche = Number(args[0] ?? (await readPlan(c as never, cfg)).sold - 1);
  const e = await auctionFor(tranche);
  const auction = getAddress(e.args.auction!);
  const latest = await c.pub.getBlockNumber();
  const bids = await logsInChunks((fromBlock, toBlock) => c.pub.getLogs({ address: auction, event: bidSubmitted, args: { owner: me }, fromBlock, toBlock }), e.blockNumber, latest);
  for (const b of bids) {
    for (const fn of ["exitBid", "claimTokens"]) {
      try {
        await send(auction, ccaAbi, fn, [b.args.id!], undefined, `bidder${fn === "exitBid" ? "Exit" : "Claim"}${tranche + 1}`,
          fn === "exitBid" ? `the test bidder exits its bid in the auction for tranche ${tranche + 1}` : `the test bidder claims its tokens from the auction for tranche ${tranche + 1}`);
      } catch (err) {
        console.log(`${fn} bid ${b.args.id}: not sent (${(err as Error).message.split("\n")[0]})`);
      }
    }
  }
} else {
  console.error("usage: offer <eth> <maxPer1M> <text> | say <text> | unwrap <eth> | bid <eth> <ticks> [tranche] | claim [tranche]");
  process.exit(1);
}
