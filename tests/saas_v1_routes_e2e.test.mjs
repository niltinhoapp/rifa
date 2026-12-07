import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startLocalHomologSupabase } from "./helpers/local-supabase-server.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on("error", reject);
  });
}

async function waitForServer(url, timeoutMs = 25000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.status < 500) return;
    } catch (error) {
      if (error.cause?.code === "EACCES") throw error;
      // aguardando boot
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Servidor Next.js não respondeu em ${url} dentro de ${timeoutMs}ms`);
}

function buildSupabaseSessionCookie(supabaseUrl, session) {
  const host = new URL(supabaseUrl).hostname;
  const projectRef = host.split(".")[0];
  const cookieName = `sb-${projectRef}-auth-token`;
  const encoded = `base64-${Buffer.from(JSON.stringify(session), "utf8").toString("base64url")}`;
  return `${cookieName}=${encoded}`;
}

describe("E2E ROTAS DO PAINEL (CONFIRMAÇÃO TRANSACIONAL PIX MANUAL)", () => {
  let supa;
  let nextProc;
  let appUrl;

  let org1Session;
  let org2Session;
  let org1Cookie;
  let org2Cookie;
  let raffle;

  before(async () => {
    supa = await startLocalHomologSupabase();
    const appPort = await getFreePort();
    appUrl = `http://127.0.0.1:${appPort}`;

    const nextBin = path.join(ROOT_DIR, "node_modules", "next", "dist", "bin", "next");
    nextProc = spawn(process.execPath, [nextBin, "start", "-H", "127.0.0.1", "-p", String(appPort)], {
      cwd: ROOT_DIR,
      env: {
        ...process.env,
        NODE_ENV: "production",
        NEXT_PUBLIC_SUPABASE_URL: supa.baseUrl,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: supa.anonKey,
      },
      stdio: ["ignore", "inherit", "inherit"],
    });

    await waitForServer(`${appUrl}/app/login`);

    // Cria Organizador 1 e Organizador 2 via Auth local + create_workspace
    const s1 = await fetch(`${supa.baseUrl}/auth/v1/signup`, {
      method: "POST",
      headers: { "content-type": "application/json", apikey: supa.anonKey },
      body: JSON.stringify({
        email: "org1-e2e@homolog.local",
        password: "Password123!",
        data: { workspace_name: "Org Um E2E" },
      }),
    });
    org1Session = await s1.json();
    org1Cookie = buildSupabaseSessionCookie(supa.baseUrl, org1Session);

    await fetch(`${supa.baseUrl}/rest/v1/rpc/create_workspace`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        apikey: supa.anonKey,
        authorization: `Bearer ${org1Session.access_token}`,
      },
      body: JSON.stringify({ p_name: "Org Um E2E" }),
    });

    const s2 = await fetch(`${supa.baseUrl}/auth/v1/signup`, {
      method: "POST",
      headers: { "content-type": "application/json", apikey: supa.anonKey },
      body: JSON.stringify({
        email: "org2-e2e@homolog.local",
        password: "Password123!",
        data: { workspace_name: "Org Dois E2E" },
      }),
    });
    org2Session = await s2.json();
    org2Cookie = buildSupabaseSessionCookie(supa.baseUrl, org2Session);

    await fetch(`${supa.baseUrl}/rest/v1/rpc/create_workspace`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        apikey: supa.anonKey,
        authorization: `Bearer ${org2Session.access_token}`,
      },
      body: JSON.stringify({ p_name: "Org Dois E2E" }),
    });

    // Organizador 1 cria rifa de 50 números pela rota real POST /api/admin/raffles
    const createRes = await fetch(`${appUrl}/api/admin/raffles`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: org1Cookie,
      },
      body: JSON.stringify({
        title: "Rifa Aceite E2E",
        prize_title: "Fone Studio E2E",
        price_cents: 1000,
        total_numbers: 50,
        pix_key: "pix-e2e@homolog.local",
        creation_key: "ck-e2e-50",
      }),
    });
    const createJson = await createRes.json();
    assert.equal(createRes.status, 200);
    assert.equal(createJson.ok, true);
    raffle = createJson.raffle;
  });

  after(async () => {
    if (nextProc && !nextProc.killed) {
      nextProc.kill("SIGTERM");
    }
    if (supa) {
      await supa.close();
    }
  });

  test("1. Pedido de 3 números confirmado pela aba Pedidos + clique repetido idempotente", async () => {
    const reserveRes = await fetch(`${appUrl}/api/reserve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        slug: raffle.slug,
        name: "Comprador Pedido Aba Pedidos",
        phone: "11988880001",
        numbers: [1, 2, 3],
      }),
    });
    const reserveJson = await reserveRes.json();
    assert.equal(reserveRes.status, 200);
    assert.equal(reserveJson.total_cents, 3000);
    assert.equal(reserveJson.pix_key, "pix-e2e@homolog.local");

    // Confirma via POST /api/admin/orders/confirm
    const confRes = await fetch(`${appUrl}/api/admin/orders/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: org1Cookie },
      body: JSON.stringify({ order_id: reserveJson.order_id, force: false }),
    });
    const confJson = await confRes.json();
    assert.equal(confRes.status, 200);
    assert.equal(confJson.ok, true);
    assert.equal(confJson.numbers_confirmed, 3);
    assert.equal(confJson.already_confirmed, false);

    // Verifica no banco: pedido pago, pagamento confirmado + admin registrado, 3 números pagos
    const dbCheck = await supa.db.query(
      `select o.status as order_status, p.status as payment_status, p.confirmed_by, p.confirmed_at
       from public.orders o
       join public.payments p on p.order_id = o.id
       where o.id = $1;`,
      [reserveJson.order_id]
    );
    assert.equal(dbCheck.rows[0].order_status, "paid");
    assert.equal(dbCheck.rows[0].payment_status, "confirmed");
    assert.equal(dbCheck.rows[0].confirmed_by, org1Session.user.id);

    const numsCheck = await supa.db.query(
      `select number, status from public.raffle_numbers where order_id = $1 order by number asc;`,
      [reserveJson.order_id]
    );
    assert.deepEqual(numsCheck.rows, [
      { number: 1, status: "paid" },
      { number: 2, status: "paid" },
      { number: 3, status: "paid" },
    ]);

    // Clique repetido: idempotente sem alterar confirmed_at nem duplicar baixa
    const confRepeat = await fetch(`${appUrl}/api/admin/orders/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: org1Cookie },
      body: JSON.stringify({ order_id: reserveJson.order_id, force: false }),
    });
    const confRepeatJson = await confRepeat.json();
    assert.equal(confRepeat.status, 200);
    assert.equal(confRepeatJson.ok, true);
    assert.equal(confRepeatJson.already_confirmed, true);
    assert.equal(confRepeatJson.numbers_confirmed, 3);
  });

  test("2. Pedido de 3 números confirmado pela aba Números confirma o pedido inteiro + clique repetido", async () => {
    const reserveRes = await fetch(`${appUrl}/api/reserve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        slug: raffle.slug,
        name: "Comprador Pedido Aba Numeros",
        phone: "11988880002",
        numbers: [10, 11, 12],
      }),
    });
    const reserveJson = await reserveRes.json();
    assert.equal(reserveRes.status, 200);

    // Verifica que GET /api/admin/raffles/[id]/numbers entrega total e os 3 números do pedido para exibir antes da confirmação
    const listNumsRes = await fetch(`${appUrl}/api/admin/raffles/${raffle.id}/numbers`, {
      headers: { cookie: org1Cookie },
    });
    const listNumsJson = await listNumsRes.json();
    assert.equal(listNumsRes.status, 200);
    const orderSummary = listNumsJson.orders_by_id[reserveJson.order_id];
    assert.ok(orderSummary);
    assert.equal(orderSummary.total_cents, 3000);
    assert.deepEqual(orderSummary.numbers, [10, 11, 12]);

    // Confirma clicando apenas no número 10 pela rota da aba Números
    const confNumRes = await fetch(`${appUrl}/api/admin/raffles/${raffle.id}/numbers/update`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: org1Cookie },
      body: JSON.stringify({ action: "confirm", number: 10, expected_order_id: reserveJson.order_id }),
    });
    const confNumJson = await confNumRes.json();
    assert.equal(confNumRes.status, 200);
    assert.equal(confNumJson.ok, true);
    assert.equal(confNumJson.confirmed_via_order, true);
    assert.equal(confNumJson.numbers_confirmed, 3);
    assert.equal(confNumJson.already_confirmed, false);

    // Verifica no banco: pedido inteiro pago, pagamento confirmado + admin, e todos os 3 números pagos
    const dbCheck = await supa.db.query(
      `select o.status as order_status, p.status as payment_status, p.confirmed_by
       from public.orders o
       join public.payments p on p.order_id = o.id
       where o.id = $1;`,
      [reserveJson.order_id]
    );
    assert.equal(dbCheck.rows[0].order_status, "paid");
    assert.equal(dbCheck.rows[0].payment_status, "confirmed");
    assert.equal(dbCheck.rows[0].confirmed_by, org1Session.user.id);

    const numsCheck = await supa.db.query(
      `select number, status from public.raffle_numbers where order_id = $1 order by number asc;`,
      [reserveJson.order_id]
    );
    assert.deepEqual(numsCheck.rows, [
      { number: 10, status: "paid" },
      { number: 11, status: "paid" },
      { number: 12, status: "paid" },
    ]);

    // Clique repetido na aba Números sobre outro número do mesmo pedido (nº 11): idempotente
    const confNumRepeat = await fetch(`${appUrl}/api/admin/raffles/${raffle.id}/numbers/update`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: org1Cookie },
      body: JSON.stringify({ action: "confirm", number: 11, expected_order_id: reserveJson.order_id }),
    });
    const confNumRepeatJson = await confNumRepeat.json();
    assert.equal(confNumRepeat.status, 200);
    assert.equal(confNumRepeatJson.ok, true);
    assert.equal(confNumRepeatJson.already_confirmed, true);
    assert.equal(confNumRepeatJson.numbers_confirmed, 3);
  });

  test("3. Pedido vencido com 1 número reatribuído é recusado integralmente nas duas entradas", async () => {
    const r1 = await fetch(`${appUrl}/api/reserve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        slug: raffle.slug,
        name: "Comprador Vencido",
        phone: "11988880003",
        numbers: [20, 21, 22],
      }),
    });
    const expiredOrder = await r1.json();
    assert.equal(r1.status, 200);

    // Simula vencimento do pedido (> 24h)
    await supa.db.query(
      `update public.orders set expires_at = now() - interval '2 hours' where id = $1;`,
      [expiredOrder.order_id]
    );
    await supa.db.query(
      `update public.raffle_numbers set locked_until = now() - interval '2 hours' where order_id = $1;`,
      [expiredOrder.order_id]
    );

    // Outra pessoa reserva o número 22 (que venceu e ficou disponível)
    const r2 = await fetch(`${appUrl}/api/reserve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        slug: raffle.slug,
        name: "Novo Comprador Numero 22",
        phone: "11988880004",
        numbers: [22],
      }),
    });
    assert.equal(r2.status, 200);

    const replacement = await r2.json();
    const stale = await fetch(`${appUrl}/api/admin/raffles/${raffle.id}/numbers/update`, {
      method: "POST", headers: { "content-type": "application/json", cookie: org1Cookie },
      body: JSON.stringify({ action: "confirm", number: 22, expected_order_id: expiredOrder.order_id }),
    });
    assert.equal(stale.status, 409);
    const replacementState = await supa.db.query(
      "select o.status, p.status as payment, rn.status as number from orders o join payments p on p.order_id=o.id join raffle_numbers rn on rn.order_id=o.id where o.id=$1",
      [replacement.order_id]
    );
    assert.deepEqual(replacementState.rows, [{ status: "pending", payment: "pending", number: "reserved" }]);

    // Tentativa 1: confirmar pedido vencido pela aba Pedidos (force: true) -> RECUSADA (HTTP 409)
    const failOrderRes = await fetch(`${appUrl}/api/admin/orders/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: org1Cookie },
      body: JSON.stringify({ order_id: expiredOrder.order_id, force: true }),
    });
    const failOrderJson = await failOrderRes.json();
    assert.equal(failOrderRes.status, 409);
    assert.equal(failOrderJson.ok, false);
    assert.match(failOrderJson.message, /liberada ou reatribuída/i);

    // Tentativa 2: confirmar pedido vencido pela aba Números (nº 20, allow_expired: true) -> RECUSADA (HTTP 409)
    const failNumRes = await fetch(`${appUrl}/api/admin/raffles/${raffle.id}/numbers/update`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: org1Cookie },
      body: JSON.stringify({ action: "confirm", number: 20, expected_order_id: expiredOrder.order_id, allow_expired: true }),
    });
    const failNumJson = await failNumRes.json();
    assert.equal(failNumRes.status, 409);
    assert.equal(failNumJson.ok, false);
    assert.match(failNumJson.message, /liberada ou reatribuída/i);

    // Integridade preservada: pedido continua pending, pagamento pending, 20 e 21 continuam reserved (nada parcialmente pago!)
    const afterFail = await supa.db.query(
      `select o.status as order_status, p.status as payment_status
       from public.orders o join public.payments p on p.order_id = o.id
       where o.id = $1;`,
      [expiredOrder.order_id]
    );
    assert.equal(afterFail.rows[0].order_status, "pending");
    assert.equal(afterFail.rows[0].payment_status, "pending");

    const numsAfterFail = await supa.db.query(
      `select number, status from public.raffle_numbers where raffle_id = $1 and number in (20, 21) order by number asc;`,
      [raffle.id]
    );
    assert.deepEqual(numsAfterFail.rows, [
      { number: 20, status: "reserved" },
      { number: 21, status: "reserved" },
    ]);
  });

  test("4. Tentativa de outro organizador é recusada como erro nas duas rotas", async () => {
    const r = await fetch(`${appUrl}/api/reserve`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        slug: raffle.slug,
        name: "Comprador Protegido",
        phone: "11988880005",
        numbers: [30, 31, 32],
      }),
    });
    const order = await r.json();
    assert.equal(r.status, 200);

    // Org 2 tenta confirmar pela aba Pedidos -> HTTP 403
    const org2OrderTry = await fetch(`${appUrl}/api/admin/orders/confirm`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: org2Cookie },
      body: JSON.stringify({ order_id: order.order_id }),
    });
    const org2OrderJson = await org2OrderTry.json();
    assert.equal(org2OrderTry.status, 403);
    assert.equal(org2OrderJson.ok, false);
    assert.match(org2OrderJson.message, /não autorizado/i);

    // Org 2 tenta confirmar pela aba Números -> HTTP 404 (RLS oculta a rifa) ou 403
    const org2NumTry = await fetch(`${appUrl}/api/admin/raffles/${raffle.id}/numbers/update`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: org2Cookie },
      body: JSON.stringify({ action: "confirm", number: 30, expected_order_id: order.order_id }),
    });
    const org2NumJson = await org2NumTry.json();
    assert.ok([403, 404].includes(org2NumTry.status));
    assert.equal(org2NumJson.ok, false);
  });

  test("5. Reserva manual avulsa (sem pedido) preserva confirmação individual e grade pública só expõe { number, status }", async () => {
    // Reserva avulsa pela aba Números (order_id = null)
    const resAvulsa = await fetch(`${appUrl}/api/admin/raffles/${raffle.id}/numbers/update`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: org1Cookie },
      body: JSON.stringify({
        action: "reserve",
        number: 35,
        buyer_name: "Reserva Avulsa Ficticia",
        buyer_phone: "11988880009",
      }),
    });
    assert.equal(resAvulsa.status, 200);

    // Confirmação individual da reserva avulsa
    const readVersion = async () => (await supa.db.query(
      "select reservation_version from raffle_numbers where raffle_id=$1 and number=35", [raffle.id]
    )).rows[0].reservation_version;
    const oldVersion = await readVersion();
    await supa.db.query("update raffle_numbers set status='free' where raffle_id=$1 and number=35", [raffle.id]);
    await supa.db.query("update raffle_numbers set status='reserved' where raffle_id=$1 and number=35", [raffle.id]);
    const version = await readVersion();
    assert.notEqual(oldVersion, version);
    const stale = await fetch(`${appUrl}/api/admin/raffles/${raffle.id}/numbers/update`, {
      method: "POST", headers: { "content-type": "application/json", cookie: org1Cookie },
      body: JSON.stringify({ action: "confirm", number: 35, expected_order_id: null, reservation_version: oldVersion }),
    });
    assert.equal(stale.status, 409);
    const confAvulsa = await fetch(`${appUrl}/api/admin/raffles/${raffle.id}/numbers/update`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: org1Cookie },
      body: JSON.stringify({ action: "confirm", number: 35, expected_order_id: null, reservation_version: version }),
    });
    const confAvulsaJson = await confAvulsa.json();
    assert.equal(confAvulsa.status, 200);
    assert.equal(confAvulsaJson.ok, true);
    assert.equal(confAvulsaJson.confirmed_via_order, false);
    assert.equal(confAvulsaJson.numbers_confirmed, 1);
    assert.equal(confAvulsaJson.already_confirmed, false);

    // Repetição na reserva avulsa -> idempotente
    const confAvulsaRepeat = await fetch(`${appUrl}/api/admin/raffles/${raffle.id}/numbers/update`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: org1Cookie },
      body: JSON.stringify({ action: "confirm", number: 35, expected_order_id: null, reservation_version: version }),
    });
    const confAvulsaRepeatJson = await confAvulsaRepeat.json();
    assert.equal(confAvulsaRepeat.status, 200);
    assert.equal(confAvulsaRepeatJson.already_confirmed, true);

    // Grade pública via rota real GET /api/raffles/[slug]/numbers -> somente { number, status }
    const pubRes = await fetch(`${appUrl}/api/raffles/${raffle.slug}/numbers`);
    const pubJson = await pubRes.json();
    assert.equal(pubRes.status, 200);
    assert.equal(pubJson.ok, true);
    assert.equal(pubJson.numbers.length, 50);
    for (const item of pubJson.numbers) {
      assert.deepEqual(Object.keys(item), ["number", "status"]);
    }
    const n35 = pubJson.numbers.find((x) => x.number === 35);
    assert.equal(n35.status, "paid");
  });
});
