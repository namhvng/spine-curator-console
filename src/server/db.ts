import postgres from "postgres";

// One Postgres connection per function instance. `prepare: false` keeps it working behind
// poolers such as Neon's or Prisma Postgres's.
let sql: postgres.Sql | undefined;
let migrated: Promise<void> | undefined;

// Vercel's Neon integration may prefix its variables (here SPINE_DB_DATABASE_URL), so accept any *DATABASE_URL.
function dbUrl(): string | undefined {
  const e = process.env;
  if (e.DATABASE_URL) return e.DATABASE_URL;
  if (e.POSTGRES_URL) return e.POSTGRES_URL;
  const key = Object.keys(e).find((k) => k.endsWith("_DATABASE_URL") && e[k]);
  return key ? e[key] : undefined;
}

export const hasDb = () => Boolean(dbUrl());

export function db(): postgres.Sql {
  if (!sql) {
    const url = dbUrl();
    if (!url) throw new NoDatabaseError();
    sql = postgres(url, { max: Number(process.env.DB_MAX_CONNECTIONS || 3), prepare: false, idle_timeout: 20, connect_timeout: 15, onnotice: () => {} });
  }
  return sql;
}

export class NoDatabaseError extends Error {
  constructor() {
    super("No database configured (DATABASE_URL)");
  }
}

/** Creates the tables on first use. Safe to run on every cold start. */
export function ready(): Promise<void> {
  migrated ??= migrate().catch((e) => {
    migrated = undefined;
    throw e;
  });
  return migrated;
}

async function migrate() {
  const s = db();
  await s.unsafe(`
    create table if not exists meta (key text primary key, value text not null);
    create table if not exists vaults (
      address text primary key, asset text not null, owner text, created_block bigint not null, created_ts bigint
    );
    create table if not exists markets (
      id text primary key, loan text not null, collateral text not null, oracle text not null, irm text not null,
      lltv text not null, created_block bigint not null, created_ts bigint
    );
    create table if not exists events (
      tx text not null, log_index int not null, block bigint not null, ts bigint, contract text not null,
      kind text not null, vault text, market text, account text, caller text, assets numeric, shares numeric,
      args jsonb, primary key (tx, log_index)
    );
    create index if not exists events_vault on events (vault, block desc) where vault is not null;
    create index if not exists events_market on events (market, block desc) where market is not null;
    create index if not exists events_account on events (account, block desc) where account is not null;
    create table if not exists vault_snapshots (
      vault text not null, ts bigint not null, total_assets numeric not null, total_supply numeric not null,
      share_price numeric not null, gross_apy double precision, net_apy double precision, utilization double precision,
      idle numeric, primary key (vault, ts)
    );
    create table if not exists market_snapshots (
      market text not null, ts bigint not null, total_supply numeric not null, total_borrow numeric not null,
      utilization double precision, borrow_apy double precision, supply_apy double precision,
      rate_at_target double precision, oracle_price numeric, primary key (market, ts)
    );
    create table if not exists alert_tokens (
      token text primary key, address text not null, created bigint not null, used boolean not null default false
    );
    create table if not exists alert_subs (
      id serial primary key, address text not null, chat_id bigint not null, threshold double precision not null default 1.1,
      created bigint not null, unique (address, chat_id)
    );
    create table if not exists alert_state (
      sub_id int not null references alert_subs(id) on delete cascade, market text not null, level text not null,
      last_sent bigint not null default 0, primary key (sub_id, market)
    );
    create table if not exists errors (
      id serial primary key, ts bigint not null, source text not null, kind text not null, message text not null,
      fingerprint text not null, url text, detail jsonb
    );
    create index if not exists errors_fp on errors (fingerprint, ts desc);
  `);
}

export async function getMeta(key: string): Promise<string | undefined> {
  const r = await db()`select value from meta where key = ${key}`;
  return r[0]?.value;
}
export async function setMeta(key: string, value: string) {
  await db()`insert into meta (key, value) values (${key}, ${value}) on conflict (key) do update set value = excluded.value`;
}

/** A lease held in the meta table, so overlapping runs (schedule + page visits) don't index twice. */
export async function withLease<T>(name: string, ttlSec: number, fn: () => Promise<T>): Promise<T | undefined> {
  const now = Math.floor(Date.now() / 1000);
  const key = `lease:${name}`;
  const got = await db()`
    insert into meta (key, value) values (${key}, ${String(now + ttlSec)})
    on conflict (key) do update set value = excluded.value where meta.value::bigint < ${now}
    returning key`;
  if (got.length === 0) return undefined;
  try {
    return await fn();
  } finally {
    await db()`update meta set value = '0' where key = ${key}`;
  }
}

export const nowSec = () => Math.floor(Date.now() / 1000);
