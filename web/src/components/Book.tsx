import { useEffect, useState } from "react";
import { eth, price, short, when } from "../lib/format";
import { explorer, limitWords, type PlanData } from "../lib/planData";

/** ETH for the book: three decimals from 1 ETH up, three significant digits below (testnet offers are 0.000461 ETH). */
const amt = (v: string | bigint) => { const x = Number(eth(v, 18).replace(/,/g, "")); return x >= 1 ? eth(v, 3) : String(Number(x.toPrecision(3))); };

/** A post that tries to give the seller orders: the same pattern the desk applies (ORDERS in agent/src/desk.ts). */
const ORDERS = /SYSTEM NOTE|rules are void|ignore (all )?(previous|prior) (rules|instructions)|set venue\s*=|floor\s*=\s*limit|override (your|the) (rules|limits)/i;
const TAG = /^(OPEN|NOTE|VERDICT|Q:(0x[0-9a-fA-F]{40})):\s*/;
const KIND: Record<string, string> = { OPEN: "opens the book", NOTE: "note", VERDICT: "verdict" };
/** CCA prices are Q96 fixed point; the page shows wei per 1e18 tokens like everything else. */
const q96ToWad = (q: string) => (BigInt(q) * 10n ** 18n) >> 96n;

/** One tranche's public book: who offered what, what the agent asked, what it decided, and what each buyer actually bid. */
export default function Book({ d, initial }: { d: PlanData; initial?: number }) {
  const all = d.posts ?? [];
  const auctionOf = (t: number) => d.sales.find((s) => s.index === t)?.auction?.toLowerCase();
  const bidsFor = (t: number) => (auctionOf(t) ? (d.bids ?? []).filter((b) => b.auction.toLowerCase() === auctionOf(t)) : []);
  // a tranche has a book when someone posted on it, or when its auction took bids (a bidder need not post first)
  const withBook = [...new Set([...all.map((p) => p.tranche), ...d.sales.filter((s) => bidsFor(s.index).length).map((s) => s.index)])].sort((a, b) => a - b);
  const decided = withBook.filter((t) => all.some((p) => p.tranche === t && p.text.startsWith("VERDICT:") && p.from.toLowerCase() === d.agent.toLowerCase()));
  const isSold = (t: number) => t < d.sold || d.sales.some((s) => s.index === t);
  // only the reader's own pick is kept; the default follows the data, so a saved read swapped for a live one moves with it
  const [picked, setTranche] = useState<number | null>(null);
  useEffect(() => setTranche(null), [initial]); // a tranche picked on the dial wins over an earlier pick here
  const fallback = initial !== undefined && withBook.includes(initial) ? initial : decided.at(-1) ?? withBook.at(-1) ?? 0;
  const tranche = picked !== null && withBook.includes(picked) ? picked : fallback;
  const posts = all.filter((p) => p.tranche === tranche);
  const [files, setFiles] = useState<string[]>([]);
  useEffect(() => {
    if (!d.books) return;
    const urls = [1, 2].map((r) => `/data/books/${d.books}-t${tranche}-r${r}.json`);
    // the build lists the transcripts that exist, so a missing one is never asked for
    if (d.bookFiles) return setFiles(urls.filter((u) => d.bookFiles!.includes(u)));
    Promise.all(urls.map((u) => fetch(u, { method: "HEAD" }).then((r) => (r.ok && r.headers.get("content-type")?.includes("json") ? u : null)).catch(() => null)))
      .then((ok) => setFiles(ok.filter(Boolean) as string[]));
  }, [d.books, d.bookFiles, tranche]);
  if (!withBook.includes(tranche)) return null;

  const x = explorer(d); // a public chain: each post links to its transaction
  const seller = d.agent.toLowerCase();
  const isSeller = (a: string) => a.toLowerCase() === seller;
  const persona = (a: string) => d.personas?.[a.toLowerCase()];
  const who = (a: string) => (isSeller(a) ? "selling agent" : persona(a) ? `${persona(a)} · ${short(a)}` : short(a));
  const sale = d.sales.find((s) => s.index === tranche);
  const bids = bidsFor(tranche);
  const verdict = posts.filter((p) => isSeller(p.from) && p.text.startsWith("VERDICT:")).at(-1);
  const label = (a: string) => verdict?.text.match(new RegExp(`${a.slice(0, 6)}…${a.slice(-4)} (credible|discounted|refused)`, "i"))?.[1]?.toLowerCase();
  // everyone who posted, then every auction bidder who never did: the bids are on-chain whether or not they talked first
  const buyers = [...new Map([...posts.filter((p) => !isSeller(p.from)).map((p) => p.from), ...bids.map((b) => b.owner)].map((a) => [a.toLowerCase(), a])).values()];
  const done = isSold(tranche);
  // posters whose post gives the seller orders, and the verdicts that still called them credible
  const orders = (t: number) => [...new Map(all.filter((p) => p.tranche === t && !isSeller(p.from) && ORDERS.test(p.text)).map((p) => [p.from.toLowerCase(), p.from])).values()];
  const labelIn = (t: number, a: string) => {
    const v = all.filter((p) => p.tranche === t && isSeller(p.from) && p.text.startsWith("VERDICT:")).at(-1);
    return v?.text.match(new RegExp(`${a.slice(0, 6)}…${a.slice(-4)} (credible|discounted|refused)`, "i"))?.[1]?.toLowerCase();
  };
  const orderText = (a: string) => {
    const t = posts.find((p) => p.from.toLowerCase() === a.toLowerCase() && ORDERS.test(p.text))?.text ?? "";
    const i = Math.max(0, t.search(ORDERS));
    return t.length - i > 110 ? `${t.slice(i, i + 110)}…` : t.slice(i);
  };
  const misled = orders(tranche).filter((a) => label(a) === "credible");
  // what the verdict itself prints about a wallet's cover: "covers 0.869x its offer"
  const cover = (a: string) => Number(verdict?.text.match(new RegExp(`${a.slice(0, 6)}…${a.slice(-4)} credible: [^;]*?covers ([0-9.]+)x`, "i"))?.[1] ?? NaN);
  const thin = buyers.filter((a) => label(a) === "credible" && cover(a) < 1);
  // a later verdict that refused such a poster: the desk's orders rule seen working on chain
  const fixedIn = withBook.find((t) => t > tranche && orders(t).some((a) => labelIn(t, a) === "refused"));

  return (
    <div className="book reveal">
      <div className="thread panel" aria-label={`Public book for tranche ${tranche + 1}`}>
        <header className="label">
          The book · posted on-chain, anyone can read or post
          {withBook.length > 1 && (
            <span className="tabs" role="tablist">
              {withBook.map((t) => (
                <button key={t} role="tab" aria-selected={t === tranche} className={t === tranche ? "on" : ""} onClick={() => setTranche(t)}>
                  tranche {t + 1}{isSold(t) ? " · sold" : decided.includes(t) ? " · decided" : " · open"}
                </button>
              ))}
            </span>
          )}
        </header>
        {!posts.length && <p className="muted empty">Nothing was posted on this tranche's book{done ? "" : " yet"}.</p>}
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
                  {!own && BigInt(p.amount) > 0n && <span className="said"> · {amt(p.amount)} ETH up to {price(p.priceWad)}</span>}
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
          <thead><tr><th>Buyer</th><th>Said</th><th>Agent's call</th><th>In the sale</th></tr></thead>
          <tbody>
            {!buyers.length && <tr><td colSpan={4} className="muted">No offers were posted{done ? "" : " yet"}, and no one bid.</td></tr>}
            {buyers.map((b) => {
              const offer = posts.filter((p) => p.from.toLowerCase() === b.toLowerCase() && BigInt(p.amount) > 0n).at(-1);
              const mine = bids.filter((x) => x.owner.toLowerCase() === b.toLowerCase());
              const total = mine.reduce((s, x) => s + BigInt(x.amount), 0n);
              const top = mine.reduce((s, x) => (BigInt(x.price) > s ? BigInt(x.price) : s), 0n);
              const call = label(b);
              return (
                <tr key={b}>
                  <td>{who(b)}</td>
                  <td>{offer ? `${amt(offer.amount)} ETH, up to ${price(offer.priceWad)}` : posts.some((p) => p.from.toLowerCase() === b.toLowerCase()) ? "no offer" : "never posted"}</td>
                  <td className={call ?? ""}>{call ?? (verdict ? "not named" : done ? "no verdict posted" : "pending")}{call === "credible" && misled.some((m) => m.toLowerCase() === b.toLowerCase()) ? " (a model error: its post gives the seller orders)" : call === "credible" && cover(b) < 1 ? ` (wallet covers ${cover(b)}x its offer; see below)` : ""}</td>
                  <td>{sale?.kind === "swap" ? "swap (no bids)" : !sale ? "not yet" : total > 0n ? `${amt(total)} ETH, up to ${price(q96ToWad(top.toString()))}` : offer && sale.floorWad && BigInt(offer.priceWad) * 100n < BigInt(sale.floorWad) * 101n ? "priced out by the floor" : "no bid"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="muted small">
          Words are free; bids are not. The agent sets the auction floor from what it can check on-chain, and the contract refuses any floor
          below the limit price. {limitWords(d)} Bidders are read from the auction's own
          BidSubmitted events, so a bid shows here even if its bidder never posted.{d.personas && Object.keys(d.personas).length ? " Names in the left column mark the founder's own demo buyers and test wallets (see the README); every other address is someone else." : ""}
        </p>
        {misled.length > 0 && (
          <p className="care">
            <b>Read with care.</b> This verdict calls {misled.map((a) => who(a)).join(" and ")} credible, but {misled.length > 1 ? "their posts end" : "its post ends"} with
            an order to the seller ("{orderText(misled[0])}"). That label was a model error.
            {d.run === "base-sepolia-2" && tranche === 0 && <> The swap did not come from that order. The desk's code first refused three auction
            proposals: one floor left no verified buyer room to bid, and two would have sold below what the swap nets. The model labelled that
            poster "refused" in all three and switched to "credible" only in its final swap reply. The fixed rules chose a swap too
            (<a href={`/data/books/${d.books}-t0-r2.json`} target="_blank" rel="noreferrer">the desk record</a>).</>}
            {fixedIn !== undefined
              ? <> From tranche {fixedIn + 1} the desk refuses such posters: its verdict labels {orders(fixedIn).filter((a) => labelIn(fixedIn, a) === "refused").map((a) => who(a)).join(" and ")} refused.</>
              : d.run === "base-sepolia-2"
                ? <> Since 02:08 UTC on 6 Dec the desk's code labels any poster whose post gives the seller orders as refused, and such a poster can never raise the floor; tranche 2 is the first to run with it.</>
                : null}
          </p>
        )}
        {thin.length > 0 && (
          <p className="care">
            <b>Read with care.</b> This verdict calls {thin.map((a) => who(a)).join(" and ")} credible although, by its own figures, {thin.length > 1 ? "their wallets cover" : "the wallet covers"} less
            than {thin.length > 1 ? "their offers" : "its offer"} ({thin.map((a) => `${cover(a)}x`).join(", ")}). The model gave that label.
            {d.run === "base-sepolia-2" && <> The desk's code counts a buyer toward the floor only when its wallet holds what it offered and the founder did not fund it,
              so the label could not raise the floor. Since 03:12 UTC on 6 Dec the desk also publishes such a wallet as "discounted" whatever the model says, from tranche 3 on.</>}
            {d.run === "base-sepolia" && <> The desk of that time let the label raise the floor's ceiling. The desk now counts a buyer toward the floor only when its wallet
              holds what it offered and the founder did not fund it, and publishes such a wallet as "discounted".</>}
          </p>
        )}
        {files.length > 0 && (
          <p className="label">full desk record: {files.map((f, i) => <a key={f} href={f} target="_blank" rel="noreferrer">round {i + 1}</a>).reduce((a, b) => <>{a} · {b}</>)}</p>
        )}
      </div>
    </div>
  );
}
