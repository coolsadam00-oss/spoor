// Example backend: accounts, profile, sync of the travel diary, leaderboard, favourite routes, courier shifts.
// Runs on Bun. PostgreSQL via Bun.sql (DATABASE_URL). Needs JWT_SECRET.
import { sql } from "bun";

const SECRET = Bun.env.JWT_SECRET || "";
if (SECRET.length < 32) throw new Error("JWT_SECRET must be set (32+ chars)");

await sql`
  create table if not exists users (
    id uuid primary key default gen_random_uuid(),
    email text unique not null,
    pass text not null,
    name text not null,
    role text, vehicles jsonb default '[]'::jsonb,
    created_at timestamptz default now()
  )`;
await sql`
  create table if not exists episodes (
    id text not null, user_id uuid not null references users(id) on delete cascade,
    kind text not null, start_ms bigint not null, end_ms bigint not null,
    activity text, modes text[], distance_m integer, co2_g integer,
    edited boolean default false, validated boolean default false, deleted boolean default false,
    data jsonb not null, updated_at timestamptz default now(),
    primary key (user_id, id)
  )`;
await sql`
  create table if not exists edits (
    id text primary key, user_id uuid not null references users(id) on delete cascade,
    episode_id text not null, op text not null, before jsonb, after jsonb, at_ms bigint not null
  )`;
await sql`
  create table if not exists points (
    user_id uuid not null references users(id) on delete cascade,
    t bigint not null, lat double precision not null, lon double precision not null, acc real, spd real,
    primary key (user_id, t)
  )`;
await sql`
  create table if not exists scores (
    user_id uuid not null references users(id) on delete cascade,
    week text not null, points integer not null, green_km real default 0, co2_kg real default 0,
    updated_at timestamptz default now(), primary key (user_id, week)
  )`;
await sql`
  create table if not exists favorites (
    id text not null, user_id uuid not null references users(id) on delete cascade,
    name text not null, data jsonb not null, best_s integer, updated_at timestamptz default now(),
    primary key (user_id, id)
  )`;
await sql`
  create table if not exists shifts (
    id text not null, user_id uuid not null references users(id) on delete cascade,
    start_ms bigint not null, end_ms bigint, vehicle text, deliveries integer default 0,
    km real default 0, earnings real default 0, co2_kg real default 0, data jsonb not null,
    primary key (user_id, id)
  )`;

// ---------- helpers
const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,PUT,DELETE,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type,Authorization",
  "Access-Control-Max-Age": "86400",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const err = (status: number, message: string) => json({ error: message }, status);

const enc = new TextEncoder();
const b64u = (b: ArrayBuffer | Uint8Array) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString("base64url");
const key = await crypto.subtle.importKey("raw", enc.encode(SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
async function signToken(uid: string) {
  const head = b64u(enc.encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const body = b64u(enc.encode(JSON.stringify({ sub: uid, exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24 * 90 })));
  const sig = b64u(await crypto.subtle.sign("HMAC", key, enc.encode(`${head}.${body}`)));
  return `${head}.${body}.${sig}`;
}
async function auth(req: Request): Promise<string | null> {
  const t = (req.headers.get("authorization") || "").replace(/^Bearer /, "");
  const [h, b, s] = t.split(".");
  if (!h || !b || !s) return null;
  const ok = await crypto.subtle.verify("HMAC", key, Buffer.from(s, "base64url"), enc.encode(`${h}.${b}`));
  if (!ok) return null;
  try {
    const p = JSON.parse(Buffer.from(b, "base64url").toString());
    return p.exp > Date.now() / 1000 ? p.sub : null;
  } catch { return null; }
}
const clean = (v: unknown, max = 60) => String(v ?? "").trim().slice(0, max);
const publicUser = (u: any) => ({ id: u.id, email: u.email, name: u.name, role: u.role, vehicles: u.vehicles });

// crude per-IP limiter for auth endpoints
const hits = new Map<string, number[]>();
function limited(ip: string, max = 20) {
  const now = Date.now(), arr = (hits.get(ip) || []).filter(x => now - x < 60_000);
  arr.push(now); hits.set(ip, arr);
  return arr.length > max;
}

async function body(req: Request, maxBytes = 8_000_000) {
  const len = Number(req.headers.get("content-length") || 0);
  if (len > maxBytes) throw new Error("too large");
  return await req.json();
}

// ---------- routes
async function handle(req: Request, server: any): Promise<Response> {
  const url = new URL(req.url), path = url.pathname, m = req.method;
  if (m === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (path === "/" || path === "/health") return json({ ok: true, service: "co2-api", version: 1 });

  if (path === "/auth/register" || path === "/auth/login") {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0] || server?.requestIP?.(req)?.address || "?";
    if (limited(ip)) return err(429, "Too many attempts, wait a minute");
    const b = await body(req, 10_000);
    const email = clean(b.email, 120).toLowerCase(), password = String(b.password || "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return err(400, "Enter a valid email");
    if (password.length < 8) return err(400, "Password needs at least 8 characters");
    if (path === "/auth/register") {
      const name = clean(b.name, 40) || email.split("@")[0];
      const exists = await sql`select 1 from users where email = ${email}`;
      if (exists.length) return err(409, "An account with this email already exists");
      const pass = await Bun.password.hash(password);
      const [u] = await sql`insert into users (email, pass, name, role, vehicles)
        values (${email}, ${pass}, ${name}, ${clean(b.role, 12) || null}, ${JSON.stringify(b.vehicles || [])}::text::jsonb)
        returning *`;
      return json({ token: await signToken(u.id), user: publicUser(u) }, 201);
    }
    const [u] = await sql`select * from users where email = ${email}`;
    if (!u || !(await Bun.password.verify(password, u.pass))) return err(401, "Wrong email or password");
    return json({ token: await signToken(u.id), user: publicUser(u) });
  }

  // leaderboard is public (names + points only)
  if (path === "/leaderboard" && m === "GET") {
    const week = clean(url.searchParams.get("week"), 10);
    const rows = await sql`select u.name, s.points, s.green_km, s.co2_kg from scores s join users u on u.id = s.user_id
      where s.week = ${week} order by s.points desc limit 25`;
    return json({ week, rows });
  }

  const uid = await auth(req);
  if (!uid) return err(401, "Please log in");

  if (path === "/me" && m === "GET") {
    const [u] = await sql`select * from users where id = ${uid}`;
    return u ? json({ user: publicUser(u) }) : err(404, "User not found");
  }
  if (path === "/me" && m === "PUT") {
    const b = await body(req, 10_000);
    const [u] = await sql`update users set name = coalesce(${clean(b.name, 40) || null}, name),
      role = coalesce(${clean(b.role, 12) || null}, role),
      vehicles = coalesce(${b.vehicles ? JSON.stringify(b.vehicles) : null}::text::jsonb, vehicles)
      where id = ${uid} returning *`;
    return json({ user: publicUser(u) });
  }
  if (path === "/me" && m === "DELETE") {
    await sql`delete from users where id = ${uid}`;
    return json({ deleted: true });
  }

  if (path === "/sync" && m === "POST") {
    const b = await body(req);
    const eps = Array.isArray(b.episodes) ? b.episodes.slice(0, 5000) : [];
    const edits = Array.isArray(b.edits) ? b.edits.slice(0, 20000) : [];
    const pts = Array.isArray(b.points) ? b.points.slice(0, 50000) : [];
    const tombs = Array.isArray(b.deleted) ? b.deleted.slice(0, 5000).map((x: unknown) => clean(x, 80)) : [];
    if (eps.length) await sql`
      insert into episodes (user_id, id, kind, start_ms, end_ms, activity, modes, distance_m, co2_g, edited, validated, data, updated_at)
      select ${uid}::uuid, x.id, x.kind, x.start_ms, x.end_ms, x.activity,
        array(select jsonb_array_elements_text(coalesce(x.modes, '[]'::jsonb))), x.distance_m, x.co2_g, x.edited, x.validated, x.data, now()
      from jsonb_to_recordset(${JSON.stringify(eps)}::text::jsonb) as x(id text, kind text, start_ms bigint, end_ms bigint, activity text,
        modes jsonb, distance_m integer, co2_g integer, edited boolean, validated boolean, data jsonb)
      on conflict (user_id, id) do update set kind = excluded.kind, start_ms = excluded.start_ms, end_ms = excluded.end_ms,
        activity = excluded.activity, modes = excluded.modes, distance_m = excluded.distance_m, co2_g = excluded.co2_g,
        edited = excluded.edited, validated = excluded.validated, data = excluded.data, deleted = false, updated_at = now()`;
    if (tombs.length) await sql`update episodes set deleted = true, updated_at = now() where user_id = ${uid} and id = any(${tombs})`;
    if (edits.length) await sql`
      insert into edits (id, user_id, episode_id, op, before, after, at_ms)
      select x.id, ${uid}::uuid, x.episode_id, x.op, x.before, x.after, x.at_ms
      from jsonb_to_recordset(${JSON.stringify(edits)}::text::jsonb) as x(id text, episode_id text, op text, before jsonb, after jsonb, at_ms bigint)
      on conflict (id) do nothing`;
    if (pts.length) await sql`
      insert into points (user_id, t, lat, lon, acc, spd)
      select ${uid}::uuid, x.t, x.lat, x.lon, x.acc, x.spd
      from jsonb_to_recordset(${JSON.stringify(pts)}::text::jsonb) as x(t bigint, lat float8, lon float8, acc real, spd real)
      on conflict do nothing`;
    return json({ episodes: eps.length, edits: edits.length, points: pts.length, deleted: tombs.length });
  }

  if (path === "/score" && m === "POST") {
    const b = await body(req, 10_000);
    const week = clean(b.week, 10), pointsN = Math.max(0, Math.min(1e6, Math.round(+b.points || 0)));
    await sql`insert into scores (user_id, week, points, green_km, co2_kg) values (${uid}, ${week}, ${pointsN}, ${+b.green_km || 0}, ${+b.co2_kg || 0})
      on conflict (user_id, week) do update set points = excluded.points, green_km = excluded.green_km, co2_kg = excluded.co2_kg, updated_at = now()`;
    const [best] = await sql`select max(points)::int as best from scores where user_id = ${uid}`;
    const [rank] = await sql`select count(*)::int + 1 as rank from scores where week = ${week} and points > ${pointsN}`;
    return json({ best: best.best, rank: rank.rank });
  }

  if (path === "/favorites") {
    if (m === "GET") return json({ rows: await sql`select id, name, data, best_s from favorites where user_id = ${uid} order by updated_at desc` });
    const b = await body(req, 500_000);
    if (m === "POST") {
      await sql`insert into favorites (user_id, id, name, data, best_s) values (${uid}, ${clean(b.id, 80)}, ${clean(b.name, 60)}, ${JSON.stringify(b.data || {})}::text::jsonb, ${b.best_s ?? null})
        on conflict (user_id, id) do update set name = excluded.name, data = excluded.data, best_s = least(coalesce(favorites.best_s, excluded.best_s), excluded.best_s), updated_at = now()`;
      return json({ saved: true });
    }
    if (m === "DELETE") { await sql`delete from favorites where user_id = ${uid} and id = ${clean(b.id, 80)}`; return json({ deleted: true }); }
  }

  if (path === "/shifts") {
    if (m === "GET") return json({ rows: await sql`select data from shifts where user_id = ${uid} order by start_ms desc limit 100` });
    if (m === "POST") {
      const s = await body(req, 1_000_000);
      await sql`insert into shifts (user_id, id, start_ms, end_ms, vehicle, deliveries, km, earnings, co2_kg, data)
        values (${uid}, ${clean(s.id, 80)}, ${+s.start || 0}, ${s.end ? +s.end : null}, ${clean(s.vehicle, 20)}, ${s.deliveries?.length || 0},
          ${+s.km || 0}, ${+s.earnings || 0}, ${+s.co2_kg || 0}, ${JSON.stringify(s)}::text::jsonb)
        on conflict (user_id, id) do update set end_ms = excluded.end_ms, vehicle = excluded.vehicle, deliveries = excluded.deliveries,
          km = excluded.km, earnings = excluded.earnings, co2_kg = excluded.co2_kg, data = excluded.data`;
      return json({ saved: true });
    }
  }

  return err(404, "Not found");
}

Bun.serve({
  port: Number(Bun.env.PORT || 3000),
  async fetch(req, server) {
    try { return await handle(req, server); }
    catch (e: any) {
      console.error(e);
      return err(e?.message === "too large" ? 413 : 500, e?.message === "too large" ? "Request too large" : "Server error");
    }
  },
});
console.log("co2-api listening");
