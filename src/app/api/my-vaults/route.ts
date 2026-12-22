import type { Address } from "viem";
import { guarded } from "@/server/errors";
import { serverClient } from "@/server/chain";
import { allVaults } from "@/server/vaultList";
import { readMany, readTokens } from "@/lib/reader";
import { vaultV2Abi } from "@/lib/abis/vaultV2Abi";
import { isListedRole, isListedVault } from "@/lib/listing";
import { isAddr, json } from "@/server/http";

export const maxDuration = 60;

/** Every Vault V2 on RISE where `account` is owner, curator, allocator or sentinel, checked on chain now. */
export const GET = guarded("api_my_vaults", async (req: Request) => {
  const account = new URL(req.url).searchParams.get("account") ?? "";
  if (!isAddr(account)) return Response.json({ error: "bad_account" }, { status: 400 });
  const client = serverClient();
  const vaults = await allVaults();
  const v = (address: Address, functionName: string, args?: readonly unknown[]) => ({ address, abi: vaultV2Abi, functionName, args });
  const N = 8;
  const res = await readMany(client, vaults.flatMap((a) => [
    v(a, "owner"), v(a, "curator"), v(a, "isAllocator", [account]), v(a, "isSentinel", [account]),
    v(a, "name"), v(a, "symbol"), v(a, "asset"), v(a, "totalAssets"),
  ]));
  const me = account.toLowerCase();
  const mine = vaults.map((address, i) => {
    const r = res.slice(i * N, i * N + N);
    const roles = [
      String(r[0] ?? "").toLowerCase() === me && "Owner",
      String(r[1] ?? "").toLowerCase() === me && "Curator",
      r[2] === true && "Allocator",
      r[3] === true && "Sentinel",
    ].filter(Boolean) as string[];
    return { address, roles, name: r[4] as string, symbol: r[5] as string, asset: r[6] as Address, totalAssets: r[7] as bigint | undefined, listed: isListedVault(address) || isListedRole(r[0], r[1]) };
  }).filter((x) => x.roles.length > 0 && x.asset);
  const tokens = await readTokens(client, mine.map((m) => m.asset));
  const out = mine
    .map((m) => ({ ...m, assetSymbol: tokens[m.asset.toLowerCase()]?.symbol ?? "?", decimals: tokens[m.asset.toLowerCase()]?.decimals ?? 18 }))
    .sort((a, b) => Number(b.roles.includes("Owner")) - Number(a.roles.includes("Owner")) || Number(b.listed) - Number(a.listed));
  return json({ account, scanned: vaults.length, vaults: out }, 10);
});
