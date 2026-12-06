import { appendFileSync, existsSync, readFileSync } from "node:fs";
import type { Hex, PublicClient, TransactionReceipt } from "viem";
import { ROOT } from "./config.js";

/**
 * Every transaction the agent, the demo buyers or the test bidder send is written down as it lands, the way
 * scripts/testnet/deploy.sh notes the setup: "<label> <hash>" in deployments/<name>.txs and a line with the explorer
 * link in deployments/<name>.links.md. Only a deployment that already has a .txs file keeps this record (the Base
 * Sepolia ones), and only when the RPC is not a local node: a fork of Base Sepolia (anvil on 127.0.0.1) has the same chain
 * id, and its transactions must never land in the real record. TX_LOG=off turns the record off. A reverted transaction is
 * marked REFUSED in both files.
 */
export type TxLogTarget = { name: string; net: { explorer: string }; rpc?: string };
type Status = "success" | "reverted" | "unknown";

let header = "Transactions sent by the agent tools";
const headed = new Set<string>();

/** The section title written once per process above its first line, e.g. which program sent these and with what model. */
export function setTxHeader(text: string) {
  header = text;
}

export const isLocal = (url: string) => /^https?:\/\/(127\.0\.0\.1|localhost|0\.0\.0\.0|\[::1\])(:|\/|$)/i.test(url);
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** One line for the start of a run: whether its transactions are being recorded, and where. */
export function txLogStatus(cfg: TxLogTarget, dir = `${ROOT}deployments`) {
  const why = !existsSync(`${dir}/${cfg.name}.txs`) ? `no deployments/${cfg.name}.txs` : process.env.TX_LOG === "off" ? "TX_LOG=off" : cfg.rpc && isLocal(cfg.rpc) ? "local RPC (a fork)" : "";
  return why ? `transactions NOT recorded: ${why}` : `recording every transaction in deployments/${cfg.name}.txs and deployments/${cfg.name}.links.md`;
}

export function noteTx(cfg: TxLogTarget, label: string, what: string, hash: Hex, status: Status, dir = `${ROOT}deployments`) {
  const txs = `${dir}/${cfg.name}.txs`;
  if (!existsSync(txs) || process.env.TX_LOG === "off" || (cfg.rpc && isLocal(cfg.rpc))) return;
  const base = (status === "reverted" ? "REFUSED:" : "") + label.replace(/\s+/g, "");
  const taken = new Set(readFileSync(txs, "utf8").split("\n").map((l) => l.split(" ")[0]));
  let l = base;
  for (let i = 2; taken.has(l); i++) l = `${base}-${i}`;
  appendFileSync(txs, `${l} ${hash}\n`);
  const md = `${dir}/${cfg.name}.links.md`;
  if (!headed.has(md)) {
    appendFileSync(md, `\n### ${oneLine(header)} (from ${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC)\n`);
    headed.add(md);
  }
  const tail = status === "unknown" ? " (receipt not read when noted; see the explorer)" : "";
  appendFileSync(md, `- ${status === "reverted" ? "REFUSED: " : ""}${oneLine(what)}${tail}: ${cfg.net.explorer}/tx/${hash}\n`);
}

/** Waits for a sent transaction and notes it. If the receipt cannot be read, the hash is still noted before the error goes on.
 * `more` adds what only the receipt tells (e.g. the proceeds a settle paid out). */
export async function confirmed(c: { pub: Pick<PublicClient, "waitForTransactionReceipt"> }, cfg: TxLogTarget, label: string, what: string, hash: Hex, more?: (r: TransactionReceipt) => string) {
  try {
    const r = await c.pub.waitForTransactionReceipt({ hash });
    let extra = "";
    try {
      extra = more?.(r) ?? "";
    } catch {
      // the record keeps the plain line
    }
    noteTx(cfg, label, what + extra, hash, r.status);
    return r;
  } catch (e) {
    noteTx(cfg, label, what, hash, "unknown");
    throw e;
  }
}
