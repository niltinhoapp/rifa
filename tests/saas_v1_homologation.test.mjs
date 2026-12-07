import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { normalizePublicRaffleNumbers } from "../src/lib/raffles/public-numbers.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const MIGRATIONS_DIR = path.resolve(ROOT_DIR, "src/supabase/migrations");

async function queryAsUser(db, userId, sql, params = []) {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role authenticated;`);
    await tx.query(`select set_config('request.jwt.claim.sub', $1, true);`, [userId]);
    await tx.query(`select set_config('request.jwt.claim.role', 'authenticated', true);`);
    return tx.query(sql, params);
  });
}

async function queryAsAnon(db, sql, params = []) {
  return db.transaction(async (tx) => {
    await tx.exec(`set local role anon;`);
    await tx.query(`select set_config('request.jwt.claim.sub', '', true);`);
    await tx.query(`select set_config('request.jwt.claim.role', 'anon', true);`);
    return tx.query(sql, params);
  });
}

describe("HOMOLOGAÇÃO MVP SAAS (VISITANTE, DONO DA RIFA E SEGUNDO ORGANIZADOR)", () => {
  let db;

  const ORG_1_ID = "11111111-1111-4111-8111-111111111111";
  const ORG_2_ID = "22222222-2222-4222-8222-222222222222";

  let org1WorkspaceId;
  let org2WorkspaceId;
  let raffle50;
  let raffle100;
  let raffle1000;
  let reservedOrder;

  before(async () => {
    db = new PGlite({
      extensions: { pgcrypto },
    });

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

    const migrationFiles = [
      "0001_init.sql",
      "0002_fase1_atomic_operations.sql",
      "0003_manual_24h_flow.sql",
      "0004_saas_v1.sql",
    ];

    for (const file of migrationFiles) {
      const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
      await db.exec(sql);
    }
  });

  after(async () => {
    if (db) await db.close();
  });

  test("1. Organizadores fictícios criam conta e organização idempotente", async () => {
    await db.query(
      `insert into auth.users (id, email, raw_user_meta_data)
       values
         ($1, 'organizador1@homolog.ficticio', '{"workspace_name":"Rifas Alfa Homolog"}'::jsonb),
         ($2, 'organizador2@homolog.ficticio', '{"workspace_name":"Rifas Beta Homolog"}'::jsonb);`,
      [ORG_1_ID, ORG_2_ID]
    );

    const ws1 = await queryAsUser(db, ORG_1_ID, `select * from public.create_workspace($1);`, [
      "Rifas Alfa Homolog",
    ]);
    assert.equal(ws1.rows[0].already_existed, false);
    org1WorkspaceId = ws1.rows[0].workspace_id;

    const ws1Repeat = await queryAsUser(db, ORG_1_ID, `select * from public.create_workspace($1);`, [
      "Duplicado",
    ]);
    assert.equal(ws1Repeat.rows[0].workspace_id, org1WorkspaceId);
    assert.equal(ws1Repeat.rows[0].already_existed, true);

    const ws2 = await queryAsUser(db, ORG_2_ID, `select * from public.create_workspace($1);`, [
      "Rifas Beta Homolog",
    ]);
    assert.equal(ws2.rows[0].already_existed, false);
    org2WorkspaceId = ws2.rows[0].workspace_id;
    assert.notEqual(org1WorkspaceId, org2WorkspaceId);
  });

  test("2. Dono 1 cria rifas de 50 e 100 números (com trava de clique duplo); Dono 2 cria rifa de 1.000", async () => {
    const r50 = await queryAsUser(
      db,
      ORG_1_ID,
      `select * from public.create_raffle_saas($1, $2, $3, $4, $5, $6, $7, $8, $9);`,
      [
        org1WorkspaceId,
        "Caixa de Som Portátil",
        "Caixa de Som Portátil",
        1000,
        50,
        "pix-org1-50@homolog.ficticio",
        "Campanha fictícia 50 cotas",
        null,
        "ck-org1-50",
      ]
    );
    raffle50 = r50.rows[0];
    assert.equal(raffle50.total_numbers, 50);
    assert.equal(raffle50.already_existed, false);

    // Clique duplo em salvar não duplica campanha
    const r50Dup = await queryAsUser(
      db,
      ORG_1_ID,
      `select * from public.create_raffle_saas($1, $2, $3, $4, $5, $6, $7, $8, $9);`,
      [
        org1WorkspaceId,
        "Caixa de Som Portátil",
        "Caixa de Som Portátil",
        1000,
        50,
        "pix-org1-50@homolog.ficticio",
        "Campanha fictícia 50 cotas",
        null,
        "ck-org1-50",
      ]
    );
    assert.equal(r50Dup.rows[0].raffle_id, raffle50.raffle_id);
    assert.equal(r50Dup.rows[0].already_existed, true);

    const r100 = await queryAsUser(
      db,
      ORG_1_ID,
      `select * from public.create_raffle_saas($1, $2, $3, $4, $5, $6, $7, $8, $9);`,
      [
        org1WorkspaceId,
        "Relógio Inteligente",
        "Relógio Inteligente",
        1500,
        100,
        "pix-org1-100@homolog.ficticio",
        "Campanha fictícia 100 cotas",
        null,
        "ck-org1-100",
      ]
    );
    raffle100 = r100.rows[0];
    assert.equal(raffle100.total_numbers, 100);

    const r1000 = await queryAsUser(
      db,
      ORG_2_ID,
      `select * from public.create_raffle_saas($1, $2, $3, $4, $5, $6, $7, $8, $9);`,
      [
        org2WorkspaceId,
        "Patinete Elétrico 1000",
        "Patinete Elétrico 1000",
        2500,
        1000,
        "11977770000",
        "Campanha fictícia 1000 cotas",
        null,
        "ck-org2-1000",
      ]
    );
    raffle1000 = r1000.rows[0];
    assert.equal(raffle1000.total_numbers, 1000);
  });

  test("3. Grade pública entrega SOMENTE { number, status } e Pix correto nas campanhas de 50, 100 e 1.000", async () => {
    const campaigns = [
      { slug: raffle50.slug, total: 50, pix: "pix-org1-50@homolog.ficticio", price: 1000 },
      { slug: raffle100.slug, total: 100, pix: "pix-org1-100@homolog.ficticio", price: 1500 },
      { slug: raffle1000.slug, total: 1000, pix: "11977770000", price: 2500 },
    ];

    for (const c of campaigns) {
      const pubMeta = await queryAsAnon(
        db,
        `select slug, title, prize_title, price_cents, total_numbers, pix_key
         from public.raffles
         where slug = $1 and status = 'active';`,
        [c.slug]
      );
      assert.equal(pubMeta.rows.length, 1);
      assert.equal(pubMeta.rows[0].total_numbers, c.total);
      assert.equal(pubMeta.rows[0].pix_key, c.pix);
      assert.equal(pubMeta.rows[0].price_cents, c.price);

      const pubGrid = await queryAsAnon(
        db,
        `select * from public.get_public_raffle_numbers($1);`,
        [c.slug]
      );
      assert.equal(pubGrid.rows.length, c.total);
      assert.equal(pubGrid.rows[0].number, 1);
      assert.equal(pubGrid.rows[pubGrid.rows.length - 1].number, c.total);

      // Verifica no retorno direto do banco E após o normalizador da aplicação: SOMENTE ["number", "status"]
      assert.deepEqual(Object.keys(pubGrid.rows[0]), ["number", "status"]);
      const apiPayload = normalizePublicRaffleNumbers(pubGrid.rows);
      assert.deepEqual(Object.keys(apiPayload[0]), ["number", "status"]);
    }
  });

  test("4. Validação de privacidade e permissões com Visitante, Dono da rifa e Segundo Organizador", async () => {
    // Visitante faz reserva fictícia de [7, 25, 50] na rifa de 50 números do Organizador 1
    const res = await queryAsAnon(
      db,
      `select * from public.reserve_numbers_manual_24h($1, $2, $3, $4::int[]);`,
      [raffle50.slug, "Compradora Fictícia Homolog", "(11) 98888-1234", "{7,25,50}"]
    );
    reservedOrder = res.rows[0];
    assert.equal(reservedOrder.total_cents, 3000);

    // =========================================================================
    // PERFIL A: VISITANTE PÚBLICO (ROLE anon)
    // =========================================================================
    // A.1) Recebe somente (number, status) pela RPC pública da grade
    const visitorGrid = await queryAsAnon(
      db,
      `select * from public.get_public_raffle_numbers($1);`,
      [raffle50.slug]
    );
    assert.equal(visitorGrid.rows.length, 50);
    for (const row of visitorGrid.rows) {
      assert.deepEqual(Object.keys(row), ["number", "status"]);
    }
    assert.deepEqual(
      visitorGrid.rows.filter((r) => r.status === "reserved").map((r) => r.number),
      [7, 25, 50]
    );

    // A.2) Bloqueado de ler qualquer coluna direta de raffle_numbers (inclusive number, locked_until, buyer_name, buyer_phone, order_id)
    for (const col of ["number", "locked_until", "buyer_name", "buyer_phone", "order_id"]) {
      await assert.rejects(
        () => queryAsAnon(db, `select ${col} from public.raffle_numbers;`),
        /permission denied/
      );
    }

    // A.3) Bloqueado de ler orders, order_items, payments, workspaces, workspace_members e colunas internas de raffles
    for (const tbl of ["orders", "order_items", "payments", "workspaces", "workspace_members"]) {
      await assert.rejects(
        () => queryAsAnon(db, `select * from public.${tbl};`),
        /permission denied/
      );
    }
    await assert.rejects(
      () => queryAsAnon(db, `select workspace_id from public.raffles;`),
      /permission denied/
    );

    // =========================================================================
    // PERFIL B: SEGUNDO ORGANIZADOR (Organizador 2 autenticado)
    // =========================================================================
    // B.1) Não enxerga a rifa, os números, o nome/telefone nem os pedidos do Organizador 1 no painel
    const org2RafflesOfOrg1 = await queryAsUser(
      db,
      ORG_2_ID,
      `select id from public.raffles where id = $1;`,
      [raffle50.raffle_id]
    );
    assert.equal(org2RafflesOfOrg1.rows.length, 0);

    const org2NumbersOfOrg1 = await queryAsUser(
      db,
      ORG_2_ID,
      `select number, buyer_name, buyer_phone, order_id from public.raffle_numbers where raffle_id = $1;`,
      [raffle50.raffle_id]
    );
    assert.equal(org2NumbersOfOrg1.rows.length, 0);

    const org2OrdersOfOrg1 = await queryAsUser(
      db,
      ORG_2_ID,
      `select id, buyer_name, buyer_phone from public.orders where raffle_id = $1;`,
      [raffle50.raffle_id]
    );
    assert.equal(org2OrdersOfOrg1.rows.length, 0);

    // B.2) Não consegue alterar cotas nem confirmar pagamento do pedido do Organizador 1
    const org2MutateAttempt = await queryAsUser(
      db,
      ORG_2_ID,
      `update public.raffle_numbers set status = 'free' where raffle_id = $1 and number = 7 returning number;`,
      [raffle50.raffle_id]
    );
    assert.equal(org2MutateAttempt.rows.length, 0);

    await assert.rejects(
      () =>
        queryAsUser(db, ORG_2_ID, `select * from public.confirm_order_manual($1, $2);`, [
          reservedOrder.order_id,
          ORG_2_ID,
        ]),
      /Acesso não autorizado/
    );

    // B.3) Pela função pública da grade, Organizador 2 vê somente (number, status) igual a um visitante
    const org2PublicView = await queryAsUser(
      db,
      ORG_2_ID,
      `select * from public.get_public_raffle_numbers($1);`,
      [raffle50.slug]
    );
    assert.deepEqual(Object.keys(org2PublicView.rows[0]), ["number", "status"]);

    // =========================================================================
    // PERFIL C: DONO DA RIFA (Organizador 1 autenticado no painel privado)
    // =========================================================================
    // C.1) Visualiza nome, telefone e vínculo com o pedido (order_id) no painel privado
    const ownerReservedRows = await queryAsUser(
      db,
      ORG_1_ID,
      `select number, status, buyer_name, buyer_phone, order_id
       from public.raffle_numbers
       where raffle_id = $1 and status = 'reserved'
       order by number asc;`,
      [raffle50.raffle_id]
    );
    assert.equal(ownerReservedRows.rows.length, 3);
    assert.equal(ownerReservedRows.rows[0].buyer_name, "Compradora Fictícia Homolog");
    assert.equal(ownerReservedRows.rows[0].buyer_phone, "11988881234");
    assert.equal(ownerReservedRows.rows[0].order_id, reservedOrder.order_id);

    // C.2) Confirma manualmente o pagamento Pix uma única vez (idempotente)
    const confirmFirst = await queryAsUser(
      db,
      ORG_1_ID,
      `select * from public.confirm_order_manual($1, $2);`,
      [reservedOrder.order_id, ORG_1_ID]
    );
    assert.equal(confirmFirst.rows[0].status, "paid");
    assert.equal(confirmFirst.rows[0].numbers_confirmed, 3);
    assert.equal(confirmFirst.rows[0].already_confirmed, false);

    const confirmRepeat = await queryAsUser(
      db,
      ORG_1_ID,
      `select * from public.confirm_order_manual($1, $2);`,
      [reservedOrder.order_id, ORG_1_ID]
    );
    assert.equal(confirmRepeat.rows[0].already_confirmed, true);

    // C.3) Grade pública reflete imediatamente (47 free, 0 reserved, 3 paid) contendo apenas { number, status }
    const visitorAfterPaid = await queryAsAnon(
      db,
      `select * from public.get_public_raffle_numbers($1);`,
      [raffle50.slug]
    );
    const publicPayloadAfterPaid = normalizePublicRaffleNumbers(visitorAfterPaid.rows);
    assert.equal(publicPayloadAfterPaid.length, 50);
    assert.equal(publicPayloadAfterPaid.filter((n) => n.status === "free").length, 47);
    assert.equal(publicPayloadAfterPaid.filter((n) => n.status === "reserved").length, 0);
    assert.deepEqual(
      publicPayloadAfterPaid.filter((n) => n.status === "paid").map((n) => n.number),
      [7, 25, 50]
    );
    for (const item of publicPayloadAfterPaid) {
      assert.deepEqual(Object.keys(item), ["number", "status"]);
    }
  });

  test("Reserva avulsa reaberta exige a nova versão mesmo com o mesmo comprador", async () => {
    const params = [raffle50.raffle_id];
    const reserve = () => db.query(
      "update raffle_numbers set status='reserved', buyer_name='Comprador fictício' where raffle_id=$1 and number=40 returning reservation_version",
      params
    );
    const [first] = (await reserve()).rows;
    await db.query("update raffle_numbers set status='free' where raffle_id=$1 and number=40", params);
    const [second] = (await reserve()).rows;
    assert.notEqual(first.reservation_version, second.reservation_version);
    const confirm = (version) => db.query(
      "update raffle_numbers set status='paid' where raffle_id=$1 and number=40 and order_id is null and reservation_version=$2 and status<>'paid' returning reservation_version",
      [...params, version]
    );
    assert.equal((await confirm(first.reservation_version)).rows.length, 0);
    assert.deepEqual((await confirm(second.reservation_version)).rows, [second]);
  });

  test("5. Contrato das rotas e página pública do Next.js não consulta nem serializa PII ou order_id", () => {
    const publicFiles = [
      "src/app/(public)/r/[slug]/page.tsx",
      "src/app/(public)/r/[slug]/raffle-client.tsx",
      "src/app/(public)/r/[slug]/numbers/route.ts",
      "src/app/api/raffles/[slug]/numbers/route.ts",
    ];

    for (const relPath of publicFiles) {
      const content = fs.readFileSync(path.join(ROOT_DIR, relPath), "utf8");
      assert.equal(
        content.includes(".from(\"raffle_numbers\")"),
        false,
        `${relPath} não deve acessar a tabela raffle_numbers diretamente`
      );
      assert.equal(
        /\bbuyer_name\b/.test(content),
        false,
        `${relPath} não deve referenciar buyer_name`
      );
      assert.equal(
        /\bbuyer_phone\b/.test(content),
        false,
        `${relPath} não deve referenciar buyer_phone`
      );
      assert.equal(
        /\blocked_until\b/.test(content),
        false,
        `${relPath} não deve expor locked_until na grade pública`
      );
    }
  });
});
