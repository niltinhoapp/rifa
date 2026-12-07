import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const MIGRATIONS_DIR = path.resolve(__dirname, "../../src/supabase/migrations");

const JWT_SECRET = "local-homolog-jwt-secret-not-for-prod";
export const LOCAL_ANON_KEY = signJwt({ role: "anon", iss: "local-homolog" });

function base64UrlEncode(input) {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((str.length + 3) % 4);
  return Buffer.from(padded, "base64").toString("utf8");
}

function signJwt(payload) {
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const now = Math.floor(Date.now() / 1000);
  const body = base64UrlEncode(
    JSON.stringify({ iat: now, exp: now + 86400, ...payload })
  );
  const sig = crypto
    .createHmac("sha256", JWT_SECRET)
    .update(`${header}.${body}`)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
  return `${header}.${body}.${sig}`;
}

function verifyJwt(token) {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  const expected = crypto
    .createHmac("sha256", JWT_SECRET)
    .update(`${header}.${body}`)
    .digest("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
  if (sig !== expected) return null;
  try {
    return JSON.parse(base64UrlDecode(body));
  } catch {
    return null;
  }
}

function sanitizeIdent(name) {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)) {
    throw new Error(`Identificador inválido: ${name}`);
  }
  return `"${name}"`;
}

async function readJsonBody(req) {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return null;
  return JSON.parse(raw);
}

function sendJson(res, status, data, extraHeaders = {}) {
  const body = data === null ? "" : JSON.stringify(data);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    ...extraHeaders,
  });
  res.end(body);
}

function parseTopLevelSelect(selectStr) {
  const tokens = [];
  let depth = 0;
  let current = "";
  for (const ch of selectStr) {
    if (ch === "(") depth++;
    else if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      if (current.trim()) tokens.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) tokens.push(current.trim());

  const columns = [];
  const embeds = [];
  for (const tok of tokens) {
    const embedMatch = tok.match(/^([a-zA-Z0-9_]+)(?::([a-zA-Z0-9_]+))?\s*\((.+)\)$/);
    if (embedMatch) {
      const alias = embedMatch[1];
      const table = embedMatch[2] || embedMatch[1];
      const cols = embedMatch[3]
        .split(",")
        .map((c) => c.trim())
        .filter(Boolean);
      embeds.push({ alias, table, cols });
    } else if (tok === "*") {
      columns.push("*");
    } else {
      columns.push(tok.trim());
    }
  }
  return { columns, embeds };
}

function buildWhereClause(searchParams, paramsOut) {
  const clauses = [];
  for (const [key, val] of searchParams.entries()) {
    if (["select", "order", "limit", "offset"].includes(key)) continue;
    const col = sanitizeIdent(key);

    if (val.startsWith("eq.")) {
      paramsOut.push(val.slice(3));
      clauses.push(`${col} = $${paramsOut.length}`);
    } else if (val.startsWith("neq.")) {
      paramsOut.push(val.slice(4));
      clauses.push(`${col} <> $${paramsOut.length}`);
    } else if (val.startsWith("lte.")) {
      paramsOut.push(val.slice(4));
      clauses.push(`${col} <= $${paramsOut.length}`);
    } else if (val.startsWith("gte.")) {
      paramsOut.push(val.slice(4));
      clauses.push(`${col} >= $${paramsOut.length}`);
    } else if (val.startsWith("gt.")) {
      paramsOut.push(val.slice(3));
      clauses.push(`${col} > $${paramsOut.length}`);
    } else if (val === "is.null") {
      clauses.push(`${col} is null`);
    } else if (val === "not.is.null") {
      clauses.push(`${col} is not null`);
    } else if (val.startsWith("in.(") && val.endsWith(")")) {
      const inner = val.slice(4, -1);
      const items = inner
        .split(",")
        .map((s) => s.trim().replace(/^"|"$/g, ""))
        .filter((s) => s.length > 0);
      const placeholders = items.map((it) => {
        paramsOut.push(it);
        return `$${paramsOut.length}`;
      });
      clauses.push(`${col} in (${placeholders.join(", ")})`);
    }
  }
  return clauses.length ? `where ${clauses.join(" and ")}` : "";
}

/**
 * Inicializa um gateway HTTP local compatível com Supabase Auth + PostgREST,
 * respaldado por um banco PostgreSQL 16 real (PGlite) com todas as migrations 0001..0004.
 */
export async function startLocalHomologSupabase() {
  const db = new PGlite({ extensions: { pgcrypto } });

  await db.exec(`
    create schema if not exists extensions;
    create schema if not exists auth;

    do $$
    begin
      if not exists (select 1 from pg_roles where rolname = 'anon') then
        create role anon nologin;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'authenticated') then
        create role authenticated nologin;
      end if;
      if not exists (select 1 from pg_roles where rolname = 'service_role') then
        create role service_role nologin bypassrls;
      end if;
    end $$;

    grant usage on schema public to anon, authenticated, service_role;
    grant usage on schema extensions to anon, authenticated, service_role;
    grant usage on schema auth to anon, authenticated, service_role;

    create table if not exists auth.users (
      id uuid primary key default gen_random_uuid(),
      email text unique not null,
      raw_user_meta_data jsonb not null default '{}'::jsonb,
      created_at timestamptz not null default now()
    );

    create or replace function auth.uid()
    returns uuid
    language sql
    stable
    as $fn$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
    $fn$;

    grant execute on function auth.uid() to anon, authenticated, service_role;
  `);

  for (const file of [
    "0001_init.sql",
    "0002_fase1_atomic_operations.sql",
    "0003_manual_24h_flow.sql",
    "0004_saas_v1.sql",
  ]) {
    const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
    await db.exec(sql);
  }

  const passwords = new Map();
  const refreshTokens = new Map();

  function buildSession(user) {
    const accessToken = signJwt({
      sub: user.id,
      email: user.email,
      role: "authenticated",
      aud: "authenticated",
    });
    const refreshToken = `rt-${crypto.randomUUID()}`;
    refreshTokens.set(refreshToken, user.id);
    const now = Math.floor(Date.now() / 1000);
    return {
      access_token: accessToken,
      token_type: "bearer",
      expires_in: 86400,
      expires_at: now + 86400,
      refresh_token: refreshToken,
      user: {
        id: user.id,
        aud: "authenticated",
        role: "authenticated",
        email: user.email,
        user_metadata: user.raw_user_meta_data ?? {},
        app_metadata: { provider: "email", providers: ["email"] },
        created_at: user.created_at,
      },
    };
  }

  function extractAuthContext(req) {
    const authHeader = req.headers.authorization || "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const decoded = verifyJwt(token);
    if (decoded && decoded.role === "authenticated" && decoded.sub) {
      return { role: "authenticated", sub: decoded.sub };
    }
    return { role: "anon", sub: "" };
  }

  async function runAsRole(ctx, fn) {
    return db.transaction(async (tx) => {
      await tx.exec(`set local role ${ctx.role};`);
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true);`, [ctx.sub]);
      await tx.query(`select set_config('request.jwt.claim.role', $1, true);`, [ctx.role]);
      return fn(tx);
    });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || "/", "http://127.0.0.1");
      const pathname = url.pathname;

      // ---- AUTH ENDPOINTS ----
      if (pathname === "/auth/v1/signup" && req.method === "POST") {
        const body = await readJsonBody(req);
        const email = String(body?.email ?? "").trim().toLowerCase();
        const password = String(body?.password ?? "");
        const meta = body?.data ?? body?.options?.data ?? {};

        if (!email || password.length < 6) {
          return sendJson(res, 400, { msg: "E-mail ou senha inválidos", error_description: "E-mail ou senha inválidos" });
        }

        const existing = await db.query(`select id from auth.users where email = $1;`, [email]);
        if (existing.rows.length > 0) {
          return sendJson(res, 422, { msg: "User already registered", error_description: "User already registered" });
        }

        const inserted = await db.query(
          `insert into auth.users (email, raw_user_meta_data) values ($1, $2::jsonb) returning id, email, raw_user_meta_data, created_at;`,
          [email, JSON.stringify(meta)]
        );
        const user = inserted.rows[0];
        passwords.set(user.id, password);
        return sendJson(res, 200, buildSession(user));
      }

      if (pathname === "/auth/v1/token" && req.method === "POST") {
        const grantType = url.searchParams.get("grant_type");
        const body = await readJsonBody(req);

        if (grantType === "password") {
          const email = String(body?.email ?? "").trim().toLowerCase();
          const password = String(body?.password ?? "");
          const found = await db.query(
            `select id, email, raw_user_meta_data, created_at from auth.users where email = $1;`,
            [email]
          );
          if (!found.rows.length || passwords.get(found.rows[0].id) !== password) {
            return sendJson(res, 400, { error: "invalid_grant", error_description: "Invalid login credentials" });
          }
          return sendJson(res, 200, buildSession(found.rows[0]));
        }

        if (grantType === "refresh_token") {
          const rt = String(body?.refresh_token ?? "");
          const uid = refreshTokens.get(rt);
          if (!uid) {
            return sendJson(res, 400, { error: "invalid_grant", error_description: "Invalid Refresh Token" });
          }
          const found = await db.query(
            `select id, email, raw_user_meta_data, created_at from auth.users where id = $1;`,
            [uid]
          );
          if (!found.rows.length) {
            return sendJson(res, 400, { error: "invalid_grant", error_description: "User not found" });
          }
          return sendJson(res, 200, buildSession(found.rows[0]));
        }

        return sendJson(res, 400, { error: "unsupported_grant_type" });
      }

      if (pathname === "/auth/v1/user" && req.method === "GET") {
        const ctx = extractAuthContext(req);
        if (ctx.role !== "authenticated" || !ctx.sub) {
          return sendJson(res, 401, { msg: "Invalid JWT", message: "Auth session missing!" });
        }
        const found = await db.query(
          `select id, email, raw_user_meta_data, created_at from auth.users where id = $1;`,
          [ctx.sub]
        );
        if (!found.rows.length) {
          return sendJson(res, 401, { msg: "User not found" });
        }
        const user = found.rows[0];
        return sendJson(res, 200, {
          id: user.id,
          aud: "authenticated",
          role: "authenticated",
          email: user.email,
          user_metadata: user.raw_user_meta_data ?? {},
          app_metadata: { provider: "email", providers: ["email"] },
          created_at: user.created_at,
        });
      }

      if (pathname === "/auth/v1/logout" && req.method === "POST") {
        res.writeHead(204);
        return res.end();
      }

      // ---- POSTGREST RPC ENDPOINTS ----
      if (pathname.startsWith("/rest/v1/rpc/") && req.method === "POST") {
        const fnName = pathname.slice("/rest/v1/rpc/".length);
        const safeFn = sanitizeIdent(fnName);
        const body = (await readJsonBody(req)) ?? {};
        const ctx = extractAuthContext(req);

        const entries = Object.entries(body);
        const params = [];
        const argParts = entries.map(([k, v]) => {
          const safeArg = sanitizeIdent(k);
          if (Array.isArray(v)) {
            params.push(`{${v.join(",")}}`);
            return `${safeArg} => $${params.length}::int[]`;
          }
          params.push(v);
          return `${safeArg} => $${params.length}`;
        });

        try {
          const result = await runAsRole(ctx, (tx) =>
            tx.query(`select * from public.${safeFn}(${argParts.join(", ")});`, params)
          );
          return sendJson(res, 200, result.rows);
        } catch (err) {
          return sendJson(res, 400, {
            code: err?.code ?? "P0001",
            message: err?.message ?? "RPC error",
            details: err?.detail ?? null,
            hint: err?.hint ?? null,
          });
        }
      }

      // ---- POSTGREST TABLE ENDPOINTS ----
      if (pathname.startsWith("/rest/v1/")) {
        const tableName = pathname.slice("/rest/v1/".length);
        const safeTable = sanitizeIdent(tableName);
        const ctx = extractAuthContext(req);
        const accept = String(req.headers.accept ?? "");
        const wantsObject = accept.includes("application/vnd.pgrst.object+json");

        if (req.method === "GET") {
          const selectParam = url.searchParams.get("select") || "*";
          const { columns, embeds } = parseTopLevelSelect(selectParam);
          const extraCols = [];

          for (const emb of embeds) {
            if (tableName === "workspace_members" && emb.table === "workspaces" && !columns.includes("workspace_id") && !columns.includes("*")) {
              extraCols.push("workspace_id");
            }
            if (tableName === "orders" && emb.table === "order_items" && !columns.includes("id") && !columns.includes("*")) {
              extraCols.push("id");
            }
          }

          const sqlCols = [...columns, ...extraCols]
            .map((c) => (c === "*" ? "*" : sanitizeIdent(c)))
            .join(", ");

          const params = [];
          const whereSql = buildWhereClause(url.searchParams, params);

          let orderSql = "";
          const orderParam = url.searchParams.get("order");
          if (orderParam) {
            const parts = orderParam.split(",").map((p) => {
              const [c, dir] = p.split(".");
              return `${sanitizeIdent(c)} ${dir === "desc" ? "desc" : "asc"}`;
            });
            orderSql = `order by ${parts.join(", ")}`;
          }

          let limitSql = "";
          const limitParam = url.searchParams.get("limit");
          if (limitParam && /^\d+$/.test(limitParam)) {
            limitSql = `limit ${limitParam}`;
          }

          try {
            const rows = await runAsRole(ctx, async (tx) => {
              const base = await tx.query(
                `select ${sqlCols} from public.${safeTable} ${whereSql} ${orderSql} ${limitSql};`,
                params
              );
              const out = base.rows.map((r) => ({ ...r }));

              for (const emb of embeds) {
                const embColsSql = emb.cols.map((c) => sanitizeIdent(c)).join(", ");
                if (tableName === "workspace_members" && emb.table === "workspaces") {
                  for (const row of out) {
                    const rel = await tx.query(
                      `select ${embColsSql} from public."workspaces" where "id" = $1 limit 1;`,
                      [row.workspace_id]
                    );
                    row[emb.alias] = rel.rows[0] ?? null;
                  }
                } else if (tableName === "orders" && emb.table === "order_items") {
                  for (const row of out) {
                    const rel = await tx.query(
                      `select ${embColsSql} from public."order_items" where "order_id" = $1;`,
                      [row.id]
                    );
                    row[emb.alias] = rel.rows;
                  }
                }
              }

              return out;
            });

            if (wantsObject) {
              if (rows.length !== 1) {
                return sendJson(res, 406, {
                  code: "PGRST116",
                  details: `The result contains ${rows.length} rows`,
                  message: "Cannot coerce the result to a single JSON object",
                });
              }
              return sendJson(res, 200, rows[0]);
            }

            return sendJson(res, 200, rows);
          } catch (err) {
            return sendJson(res, 400, {
              code: err?.code ?? "40000",
              message: err?.message ?? "Query error",
            });
          }
        }

        if (req.method === "PATCH") {
          const body = (await readJsonBody(req)) ?? {};
          const entries = Object.entries(body);
          const params = [];
          const setSql = entries
            .map(([k, v]) => {
              params.push(v);
              return `${sanitizeIdent(k)} = $${params.length}`;
            })
            .join(", ");

          const whereSql = buildWhereClause(url.searchParams, params);
          const selectParam = url.searchParams.get("select");
          const returningSql = selectParam
            ? `returning ${selectParam.split(",").map((c) => sanitizeIdent(c.trim())).join(", ")}`
            : "returning *";

          try {
            const result = await runAsRole(ctx, (tx) =>
              tx.query(`update public.${safeTable} set ${setSql} ${whereSql} ${returningSql};`, params)
            );
            if (wantsObject) {
              if (result.rows.length !== 1) {
                return sendJson(res, 406, {
                  code: "PGRST116",
                  details: `The result contains ${result.rows.length} rows`,
                  message: "Cannot coerce the result to a single JSON object",
                });
              }
              return sendJson(res, 200, result.rows[0]);
            }
            return sendJson(res, 200, result.rows);
          } catch (err) {
            return sendJson(res, 400, {
              code: err?.code ?? "40000",
              message: err?.message ?? "Update error",
            });
          }
        }
      }

      return sendJson(res, 404, { message: `Route not handled: ${req.method} ${pathname}` });
    } catch (err) {
      return sendJson(res, 500, { message: err?.message ?? "Internal homologation server error" });
    }
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    db,
    baseUrl,
    anonKey: LOCAL_ANON_KEY,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      await db.close();
    },
  };
}
