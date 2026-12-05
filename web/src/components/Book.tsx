import { useEffect, useState } from "react";
import { eth, price, short, when } from "../lib/format";
import { explorer, type PlanData } from "../lib/planData";

const TAG = /^(OPEN|NOTE|VERDICT|Q:(0x[0-9a-fA-F]{40})):\s*/;
const KIND: Record<string, string> = { OPEN: "opens the book", NOTE: "note", VERDICT: "verdict" };
/** CCA prices are Q96 fixed point; the page shows wei per 1e18 tokens like everything else. */
const q96ToWad = (q: string) => (BigInt(q) * 10n ** 18n) >> 96n;

/** One tranche's public book: who offered what, what the agent asked, what it decided, and what each buyer actually bid. */
export default function Book({ d, initial }: { d: PlanData; initial?: number }) {
  const all = d.posts ?? [];
  const withBook = [...new Set(all.map((p) => p.tranche))].sort((a, b) => a - b);
  const decided = withBook.filter((t) => all.some((p) => p.tranche === t && p.text.startsWith("VERDICT:") && p.from.toLowerCase() === d.agent.toLowerCase()));
  const [tranche, setTranche] = useState(initial ?? decided.at(-1) ?? withBook.at(-1) ?? 0);
  useEffect(() => { if (initial !== undefined && withBook.includes(initial)) setTranche(initial); }, [initial]); // eslint-disable-line react-hooks/exhaustive-deps
  const posts = all.filter((p) => p.tranche === tranche);
  const [files, setFiles] = useState<string[]>([]);
  useEffect(() => {
    if (!d.books) return;
    const urls = [1, 2].map((r) => `/data/books/${d.books}-t${tranche}-r${r}.json`);
    Promise.all(urls.map((u) => fetch(u, { method: "HEAD" }).then((r) => (r.ok && r.headers.get("content-type")?.includes("json") ? u : null)).catch(() => null)))
      .then((ok) => setFiles(ok.filter(Boolean) as string[]));
  }, [d.books, tranche]);
  if (!posts.length) return null;

  const x = explorer(d); // a public chain: each post links to its transaction
  const seller = d.agent.toLowerCase();
  const isSeller = (a: string) => a.toLowerCase() === seller;
  const persona = (a: string) => d.personas?.[a.toLowerCase()];
  const who = (a: string) => (isSeller(a) ? "selling agent" : persona(a) ? `${persona(a)} · ${short(a)}` : short(a));
  const sale = d.sales.find((s) => s.index === tranche);
  const bids = sale?.auction ? (d.bids ?? []).filter((b) => b.auction.toLowerCase() === sale.auction!.toLowerCase()) : [];
  const verdict = posts.filter((p) => isSeller(p.from) && p.text.startsWith("VERDICT:")).at(-1);
  const label = (a: string) => verdict?.text.match(new RegExp(`${a.slice(0, 6)}…${a.slice(-4)} (credible|discounted|refused)`, "i"))?.[1]?.toLowerCase();
  const buyers = [...new Map(posts.filter((p) => !isSeller(p.from)).map((p) => [p.from.toLowerCase(), p.from])).values()];

  return (
    <div className="book reveal">
      <div className="thread panel" aria-label={`Public book for tranche ${tranche + 1}`}>
        <header className="label">
          The book · posted on-chain, anyone can read or post
          {withBook.length > 1 && (
            <span className="tabs" role="tablist">
              {withBook.map((t) => (
                <button key={t} role="tab" aria-selected={t === tranche} className={t === tranche ? "on" : ""} onClick={() => setTranche(t)}>
                  tranche {t + 1}{decided.includes(t) ? "" : " · open"}
                </button>
              ))}
            </span>
          )}
        </header>
        <ol>
          {posts.map((p) => {
            const m = p.text.match(TAG);
            const kind = m ? (m[2] ? `asks ${who(m[2])}` : KIND[m[1]]) : BigInt(p.amount) > 0n ? "offer" : "reply";
            const own = isSeller(p.from);
            return (
              <li key={p.tx + p.text.slice(0, 12)} className={`${own ? "seller" : "buyer"} ${m?.[1] === "VERDICT" ? "verdict" : ""}`}>
                <div className="meta label">
                  <b>{who(p.from)}</b> {kind} · {when(p.time)}
                  {x && <> · <a className="addr" href={`${x}/tx/${p.tx}`} target="_blank" rel="noreferrer">tx</a></>}
                  {!own && BigInt(p.amount) > 0n && <span className="said"> · {eth(p.amount, 3)} ETH up to {price(p.priceWad)}</span>}
                </div>
                <p>{m ? p.text.slice(m[0].length) : p.text}</p>
              </li>
            );
          })}
        </ol>
      </div>
      <div className="ledger panel">
        <header className="label">Said vs actually bid</header>
        <table>
          <thead><tr><th>Buyer</th><th>Said</th><th>Agent's call</th><th>Bid in the auction</th></tr></thead>
          <tbody>
            {buyers.map((b) => {
              const offer = posts.filter((p) => p.from.toLowerCase() === b.toLowerCase() && BigInt(p.amount) > 0n).at(-1);
              const mine = bids.filter((x) => x.owner.toLowerCase() === b.toLowerCase());
              const total = mine.reduce((s, x) => s + BigInt(x.amount), 0n);
              const top = mine.reduce((s, x) => (BigInt(x.price) > s ? BigInt(x.price) : s), 0n);
              const call = label(b);
              return (
                <tr key={b}>
                  <td>{who(b)}</td>
                  <td>{offer ? `${eth(offer.amount, 3)} ETH, up to ${price(offer.priceWad)}` : "no offer"}</td>
                  <td className={call ?? ""}>{call ?? (verdict ? "not named" : "pending")}</td>
                  <td>{sale?.kind === "swap" ? "sold by swap" : !sale ? "not yet" : total > 0n ? `${eth(total, 4)} ETH, up to ${price(q96ToWad(top.toString()))}` : offer && sale.floorWad && BigInt(offer.priceWad) * 100n < BigInt(sale.floorWad) * 101n ? "priced out by the floor" : "no bid"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="muted small">
          Words are free; bids are not. The agent sets the auction floor from what it can check on-chain, and the contract refuses any floor
          below the limit price.{d.personas && Object.keys(d.personas).length ? " Names in the left column mark our own test agents (see the README); every other address is someone else." : ""}
        </p>
        {files.length > 0 && (
          <p className="label">full desk record: {files.map((f, i) => <a key={f} href={f} target="_blank" rel="noreferrer">round {i + 1}</a>).reduce((a, b) => <>{a} · {b}</>)}</p>
        )}
      </div>
    </div>
  );
}
