import { duration, short, when } from "../lib/format";
import type { Governance, Role } from "../lib/governance";
import { explorer, type PlanData } from "../lib/planData";

function Addr({ d, id, name }: { d: PlanData; id: string; name?: string }) {
  const text = name ? <>{name} <span className="dim">{short(id)}</span></> : short(id);
  const x = explorer(d);
  if (!x) return <span className="addr" title={id}>{text}</span>;
  return <a className="addr" href={`${x}/address/${id}`} target="_blank" rel="noreferrer" title={id}>{text}</a>;
}

/** What each role is for in this plan, in the holder's words. */
const PURPOSE: Record<string, string> = {
  OWNER_ROLE: "The founder. May propose a new plan, which then waits out the timelock in public. Where listed below, may also take sale proceeds out, each time only after the same timelock; never the plan token.",
  BROADCASTER_ROLE: "The only address that may submit the account's signed requests. Here it is the plan contract itself.",
  RECOVERY_ROLE: "The key that can recover ownership if the owner key is lost. It holds no permission on token transfers.",
  PLAN_AGENT: "The selling agent. A role made for this plan: it may sign one kind of request and nothing else.",
};
const ORDER = ["OWNER_ROLE", "BROADCASTER_ROLE", "PLAN_AGENT", "RECOVERY_ROLE"];
const VERB: Record<string, string> = {
  SIGN_META_REQUEST_AND_APPROVE: "sign",
  EXECUTE_META_REQUEST_AND_APPROVE: "relay",
  EXECUTE_TIME_DELAY_REQUEST: "request, timelocked",
  EXECUTE_TIME_DELAY_APPROVE: "approve after the timelock",
};
const fnName = (sig: string) => sig.split("(")[0];
/** Which labelled transactions in deployments/<run>.links.md are about governing the account (not selling):
 *  its minting, roles, guard, the plan's adoption, plan changes, ownership and recovery requests, cancellations and
 *  timelock refusals. */
export const GOVERNANCE_TX = /governed account minted|role config|guard whitelist|guard:|adoption|adopted|plan change|broadcaster|ownership|recovery|cancel|timelock|BeforeReleaseTime|RestrictedOwner|RestrictedRecovery|NoPermission/i;
/** A countdown that shows its seconds, so a live one visibly ticks. */
function hms(sec: number) {
  const t = Math.max(0, Math.floor(sec)), p = (n: number) => String(n).padStart(2, "0");
  const d = Math.floor(t / 86400), h = Math.floor((t % 86400) / 3600), m = Math.floor((t % 3600) / 60);
  return `${d ? `${d}d ` : ""}${p(h)}h ${p(m)}m ${p(t % 60)}s`;
}

function RoleCard({ d, r, names }: { d: PlanData; r: Role; names: Record<string, string> }) {
  const custom = !r.isProtected;
  return (
    <article className={`role ${custom ? "custom" : ""}`}>
      <header>
        <span className="role-name">{r.name.replace(/_ROLE$/, "").replace(/_/g, " ")}</span>
        <span className="label">{custom ? "custom role" : "system role"} · {r.functions} function{r.functions === 1 ? "" : "s"}</span>
      </header>
      <p className="muted">{PURPOSE[r.name] ?? ""}</p>
      <ul className="wallets">
        {r.wallets.map((w) => <li key={w}><Addr d={d} id={w} name={names[w.toLowerCase()]} /></li>)}
        {!r.wallets.length && <li className="dim">no wallet</li>}
      </ul>
      {r.permissions.length > 0 && (
        <ul className="perms">
          {r.permissions.map((p) => (
            <li key={p.selector}>
              {p.actions.map((a) => <span key={a} className="verb" title={a}>{VERB[a] ?? a.toLowerCase()}</span>)}
              <code>{fnName(p.fn)}</code>
              {p.handlers.length > 0 && <span className="dim"> → only {p.handlers.map(fnName).join(", ")}</span>}
            </li>
          ))}
        </ul>
      )}
    </article>
  );
}

const OP_NAMES: Record<string, string> = {
  BROADCASTER_UPDATE: "Plan change",
  WETH_WITHDRAW: "Owner withdraw: unwrap the account's WETH proceeds",
  NATIVE_TRANSFER: "Owner withdraw: send the account's ETH",
};

/** The Bloxchain account behind the plan, as the account itself reports it: roles, guard whitelist, waiting operations. */
export default function Governed({ d, g, now }: { d: PlanData; g: Governance; now: number }) {
  const names: Record<string, string> = {
    [d.owner.toLowerCase()]: "founder",
    [d.plan.toLowerCase()]: "this plan",
    [d.agent.toLowerCase()]: "selling agent",
    [d.token.toLowerCase()]: d.symbol,
    [d.account.toLowerCase()]: "the account",
  };
  const roles = [...g.roles].sort((a, b) => (ORDER.indexOf(a.name) + 99) % 99 - (ORDER.indexOf(b.name) + 99) % 99);
  const live = d.source !== "recorded";
  const x = explorer(d);
  const record = (d.links ?? []).filter((t) => GOVERNANCE_TX.test(t.label));
  return (
    <section className="governed panel reveal" aria-labelledby="governed-h">
      <div className="gov-head">
        <div>
          <span className="label">The governed account</span>
          <h2 id="governed-h">Who may do what, as the account reports it</h2>
        </div>
        <div className="gov-chips">
          <span className="chip">Bloxchain BasicAccount · engine {g.protocolVersion}</span>
          <span className={`chip ${g.mintedByOfficialFactory ? "ok" : "warn"}`}>
            {g.mintedByOfficialFactory ? "minted by the official BasicFactory" : "not minted by the official BasicFactory"} {short(g.factory)}
          </span>
        </div>
      </div>

      <div className="gov-grid">
        <div className="roles">{roles.map((r) => <RoleCard key={r.hash} d={d} r={r} names={names} />)}</div>

        <div className="gov-side">
          <article className="guard">
            <span className="label">Guard whitelist</span>
            {g.whitelist.map((w) => (
              <div key={w.selector}>
                <p><code>{fnName(w.fn)}</code> may only reach:</p>
                <ul className="wallets">{w.targets.map((t) => <li key={t}><Addr d={d} id={t} name={names[t.toLowerCase()]} /></li>)}</ul>
              </div>
            ))}
            <p className="muted small">Any other token or contract is refused by the account before the plan's own checks run.</p>
          </article>

          <article className="pending">
            <span className="label">Timelocked operations waiting · {duration(g.timelockSec)} lock</span>
            {g.pending.length === 0 && <p className="muted">None. The plan in force is the only one.</p>}
            {g.pending.map((p) => {
              const left = p.releaseTime - now;
              const k = Math.min(1, Math.max(0, 1 - left / g.timelockSec));
              return (
                <div key={p.txId} className="op">
                  <div className="count brass">{left > 0 ? hms(left) : "released"}</div>
                  <div className="bar" aria-hidden="true"><i style={{ width: `${k * 100}%` }} /></div>
                  <p>
                    <b>{OP_NAMES[p.operation] ?? p.operation}</b> #{p.txId}
                    {p.newBroadcaster && <> to <Addr d={d} id={p.newBroadcaster} /></>}
                  </p>
                  <p className="muted small">
                    {left > 0
                      ? `Cannot take effect before ${when(p.releaseTime)}${live ? "" : " (counted from the time of recording)"}.`
                      : "The timelock has passed; the owner may approve it."}
                  </p>
                </div>
              );
            })}
          </article>
        </div>
      </div>

      {record.length > 0 && (
        <article className="record">
          <span className="label">Governance on the record · {record.length} transactions</span>
          <ol>
            {record.map((t) => {
              const said = d.refused?.find((r) => r.tx.toLowerCase() === t.hash.toLowerCase())?.says;
              return (
                <li key={t.hash} className={t.kind}>
                  <span className={`kind ${t.kind}`}>{t.kind === "refused" ? "refused" : t.kind === "allowed" ? "allowed" : "done"}</span>
                  <span className="what">{t.label}{said && <code>{said}</code>}</span>
                  {x ? <a className="addr" href={`${x}/tx/${t.hash}`} target="_blank" rel="noreferrer" title={t.hash}>{short(t.hash)}</a> : <span className="addr">{short(t.hash)}</span>}
                </li>
              );
            })}
          </ol>
          <p className="muted small">Sent by the team on Base Sepolia, in order, from deployments/{d.run ?? "base-sepolia"}.links.md; refused ones reverted on-chain with the error shown.</p>
        </article>
      )}

      <p className="note muted">
        Read with @bloxchain/sdk {g.sdk} at block {g.block.toLocaleString("en-US")}, as the owner (the account answers its role views only to a member).{" "}
        {g.note ?? ""}
      </p>
    </section>
  );
}
