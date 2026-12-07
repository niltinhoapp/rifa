import { NextResponse } from "next/server";
import { supabaseSSR } from "@/lib/supabase/ssr";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

function isUuid(v: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v);
}

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  if (!id || id === "undefined" || !isUuid(id)) {
    return NextResponse.json({ ok: false, message: "id inválido" }, { status: 400 });
  }

  const sb = await supabaseSSR(req);

  const { data: auth, error: aErr } = await sb.auth.getUser();
  if (aErr || !auth.user) {
    return NextResponse.json({ ok: false, message: "Não autenticado" }, { status: 401 });
  }

  // 1) Busca a rifa (RLS protege)
  const { data: raffle, error: rErr } = await sb
    .from("raffles")
    .select("id,slug,status,total_numbers,price_cents,reserve_unit,reserve_value,draw_date")
    .eq("id", id)
    .single();

  if (rErr || !raffle) {
    return NextResponse.json(
      { ok: false, message: rErr?.message ?? "Rifa não encontrada" },
      { status: 404 }
    );
  }

  // 2) Busca números e resumo dos pedidos vinculados para exibir total e todas as cotas do pedido na aba Números
  const [{ data: numbers, error: nErr }, { data: orders }, { data: orderItems }] = await Promise.all([
    sb
      .from("raffle_numbers")
      .select("number,status,locked_until,buyer_name,buyer_phone,confirmed_at,order_id,reservation_version")
      .eq("raffle_id", raffle.id)
      .order("number", { ascending: true })
      .limit(5000),
    sb
      .from("orders")
      .select("id,public_token,total_cents,status,expires_at")
      .eq("raffle_id", raffle.id)
      .limit(500),
    sb
      .from("order_items")
      .select("order_id,number")
      .eq("raffle_id", raffle.id)
      .limit(5000),
  ]);

  if (nErr) {
    return NextResponse.json({ ok: false, message: nErr.message }, { status: 400 });
  }

  const itemsByOrder = new Map<string, number[]>();
  for (const it of orderItems ?? []) {
    const arr = itemsByOrder.get(it.order_id) ?? [];
    arr.push(it.number);
    itemsByOrder.set(it.order_id, arr);
  }

  const ordersById: Record<
    string,
    {
      id: string;
      public_token: string;
      total_cents: number;
      status: string;
      expires_at: string;
      numbers: number[];
    }
  > = {};

  for (const ord of orders ?? []) {
    const nums = (itemsByOrder.get(ord.id) ?? []).sort((a, b) => a - b);
    ordersById[ord.id] = {
      id: ord.id,
      public_token: ord.public_token,
      total_cents: ord.total_cents,
      status: ord.status,
      expires_at: ord.expires_at,
      numbers: nums,
    };
  }

  return NextResponse.json(
    { ok: true, raffle, numbers: numbers ?? [], orders_by_id: ordersById },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
        Pragma: "no-cache",
        Expires: "0",
      },
    }
  );
}
