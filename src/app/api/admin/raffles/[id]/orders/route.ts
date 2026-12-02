import { NextResponse } from "next/server";
import { supabaseSSR } from "@/lib/supabase/ssr";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

type Ctx = { params: Promise<{ id: string }> };

/**
 * Listagem de Pedidos de uma Rifa para o Painel Administrativo
 * Retorna pedidos com cotas agrupadas, prazo de 24h restante e status efetivo.
 */
export async function GET(req: Request, { params }: Ctx) {
  const { id } = await params;

  if (!id || id === "undefined") {
    return NextResponse.json({ ok: false, message: "id inválido" }, { status: 400 });
  }

  const sb = await supabaseSSR(req);
  const { data: auth, error: aErr } = await sb.auth.getUser();
  if (aErr || !auth?.user) {
    return NextResponse.json({ ok: false, message: "Não autenticado" }, { status: 401 });
  }

  // 1. Busca a rifa (RLS valida workspace)
  const { data: raffle, error: rErr } = await sb
    .from("raffles")
    .select("id, title, slug, price_cents")
    .eq("id", id)
    .single();

  if (rErr || !raffle) {
    return NextResponse.json({ ok: false, message: "Rifa não encontrada" }, { status: 404 });
  }

  // 2. Busca pedidos ordenados por data e cotas vinculadas em raffle_numbers (fallback caso RLS bloqueie order_items)
  const [{ data: orders, error: oErr }, { data: linkedNumbers }] = await Promise.all([
    sb
      .from("orders")
      .select(`
        id,
        public_token,
        buyer_name,
        buyer_phone,
        total_cents,
        status,
        expires_at,
        created_at,
        reserved_at,
        order_items ( number )
      `)
      .eq("raffle_id", id)
      .order("created_at", { ascending: false })
      .limit(500),
    sb
      .from("raffle_numbers")
      .select("number, order_id, status")
      .eq("raffle_id", id)
      .not("order_id", "is", null)
      .limit(5000),
  ]);

  if (oErr) {
    return NextResponse.json({ ok: false, message: oErr.message }, { status: 400 });
  }

  const byOrder = new Map<string, Array<{ number: number; status: string }>>();
  for (const row of linkedNumbers ?? []) {
    if (!row.order_id) continue;
    const list = byOrder.get(row.order_id) ?? [];
    list.push({ number: row.number, status: row.status });
    byOrder.set(row.order_id, list);
  }

  const formattedOrders = (orders ?? []).map((ord: any) => {
    const linked = byOrder.get(ord.id) ?? [];
    const itemNumbers = (ord.order_items ?? [])
      .map((it: any) => it.number)
      .filter((n: any) => Number.isInteger(n));
    const fallbackNumbers = linked.map((it) => it.number);
    const mergedNumbers = (itemNumbers.length > 0 ? itemNumbers : fallbackNumbers).sort(
      (a: number, b: number) => a - b
    );

    const allNumbersPaid =
      linked.length > 0 && linked.every((n) => n.status === "paid");
    const hasReservedNumbers = linked.some((n) => n.status === "reserved");
    const effectiveStatus =
      ord.status === "pending" && allNumbersPaid ? "paid" : ord.status;

    return {
      id: ord.id,
      public_token: ord.public_token,
      buyer_name: ord.buyer_name,
      buyer_phone: ord.buyer_phone,
      total_cents: ord.total_cents,
      status: effectiveStatus,
      expires_at: ord.expires_at,
      created_at: ord.created_at,
      reserved_at: ord.reserved_at ?? ord.created_at,
      numbers: mergedNumbers,
      has_reserved_numbers: hasReservedNumbers,
    };
  });

  return NextResponse.json(
    { ok: true, orders: formattedOrders },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
        Pragma: "no-cache",
        Expires: "0",
      },
    }
  );
}
