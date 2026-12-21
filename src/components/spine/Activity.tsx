"use client";
import type { ApiEvent } from "@/lib/api";
import { ago } from "@/lib/api";
import { EXPLORER } from "@/lib/config";
import { Empty, fmt, shortAddr, tok } from "./kit";

const LABEL: Record<string, string> = {
  deposit: "Deposit", withdraw: "Withdraw", supply: "Supply", borrow: "Borrow", repay: "Repay",
  supply_collateral: "Add collateral", withdraw_collateral: "Remove collateral", liquidate: "Liquidation",
  submit: "Change proposed", revoke: "Proposal revoked", abdicate: "Function abdicated", set_owner: "Owner changed",
  set_curator: "Curator changed", set_is_allocator: "Allocator updated", set_is_sentinel: "Sentinel updated",
  increase_absolute_cap: "Cap raised", decrease_absolute_cap: "Cap lowered", increase_relative_cap: "Relative cap raised",
  decrease_relative_cap: "Relative cap lowered", set_performance_fee: "Performance fee set", set_management_fee: "Management fee set",
  set_performance_fee_recipient: "Fee recipient set", set_management_fee_recipient: "Fee recipient set",
  set_liquidity_adapter_and_data: "Liquidity market set", add_adapter: "Adapter added", remove_adapter: "Adapter removed",
  set_max_rate: "Max rate set", allocate: "Allocated to market", deallocate: "Pulled from market", force_deallocate: "Forced withdrawal",
  set_name: "Renamed", set_symbol: "Symbol changed", increase_timelock: "Timelock raised", decrease_timelock: "Timelock lowered",
  set_adapter_registry: "Adapter registry set", set_force_deallocate_penalty: "Penalty set",
};

/** One table for vault and market activity. `unit` says how to read `assets` for each kind. */
export function ActivityTable({ events, unit, unavailable, empty }: { events?: ApiEvent[]; unit: (e: ApiEvent) => { decimals: number; symbol: string } | undefined; unavailable?: boolean; empty: string }) {
  if (unavailable) return <Empty><b>History isn&apos;t connected yet.</b>It appears once the site&apos;s database is set up.</Empty>;
  if (!events) return <Empty><b>Loading…</b></Empty>;
  if (!events.length) return <Empty><b>Nothing yet.</b>{empty}</Empty>;
  return (
    <table className="tb stack">
      <thead>
        <tr>{["Action", "Account", "Amount", "When", "Tx"].map((h) => <th key={h}>{h}</th>)}</tr>
      </thead>
      <tbody>
        {events.map((e) => {
          const u = unit(e);
          const who = e.account ?? e.caller;
          const bad = e.kind === "liquidate" || e.kind === "force_deallocate";
          return (
            <tr key={`${e.tx}-${e.log_index}`}>
              <td data-l="Action">{bad ? <span className="tag r">{LABEL[e.kind] ?? e.kind}</span> : (LABEL[e.kind] ?? e.kind)}</td>
              <td data-l="Account">{who ? <a href={`${EXPLORER}/address/${who}`} target="_blank" rel="noreferrer"><code>{shortAddr(who)}</code></a> : "—"}</td>
              <td data-l="Amount">{e.assets && u ? `${fmt(tok(BigInt(e.assets), u.decimals))} ${u.symbol}` : "—"}</td>
              <td data-l="When" className="mute">{ago(e.ts)}</td>
              <td data-l="Tx">
                <a href={`${EXPLORER}/tx/${e.tx}`} target="_blank" rel="noreferrer" className="mute">↗</a>
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
