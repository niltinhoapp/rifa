
import { NextResponse } from "next/server";
import { supabaseSSR } from "@/lib/supabase/ssr";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

export async function POST(req: Request, { params }: Ctx) {
  const { id } = await params;

  if (!id || !isUuid(id)) {
    return NextResponse.json(
      { ok: false, message: "ID da rifa inválido" },
      { status: 400 }
    );
  }

  const body = await req.json().catch(() => null);
  const action = String(body?.action ?? "");
  const number = Number(body?.number);

  if (!Number.isInteger(number) || number <= 0) {
    return NextResponse.json(
      { ok: false, message: "Número inválido" },
      { status: 400 }
    );
  }

  if (action === "confirm") {
    return NextResponse.json(
      { ok: false, message: "Confirme o pagamento pela tela de pedidos." },
      { status: 400 }
    );
  }

  if (!["reserve", "free"].includes(action)) {
    return NextResponse.json(
      { ok: false, message: "Ação inválida" },
      { status: 400 }
    );
  }

  const sb = await supabaseSSR(req);

  const { data: auth, error: authError } = await sb.auth.getUser();

  if (authError || !auth.user) {
    return NextResponse.json(
      { ok: false, message: "Não autenticado" },
      { status: 401 }
    );
  }

  const { data: raffle, error: raffleError } = await sb
    .from("raffles")
    .select("id")
    .eq("id", id)
    .single();

  if (raffleError || !raffle) {
    return NextResponse.json(
      { ok: false, message: "Rifa não encontrada" },
      { status: 404 }
    );
  }

  if (action === "reserve") {
    const buyer_name = String(body?.buyer_name ?? "").trim();
    const buyer_phone = String(body?.buyer_phone ?? "").trim();

    if (!buyer_name || !buyer_phone) {
      return NextResponse.json(
        { ok: false, message: "Nome e telefone são obrigatórios para reservar." },
        { status: 400 }
      );
    }

    const { data, error } = await sb
      .from("raffle_numbers")
      .update({
        status: "reserved",
        buyer_name,
        buyer_phone,
        locked_until: null,
        confirmed_at: null,
        order_id: null,
      })
      .eq("raffle_id", raffle.id)
      .eq("number", number)
      .eq("status", "free")
      .select("number")
      .maybeSingle();

    if (error) {
      return NextResponse.json(
        { ok: false, message: error.message },
        { status: 400 }
      );
    }

    if (!data) {
      return NextResponse.json(
        { ok: false, message: "Cota não está livre. Nenhuma alteração foi feita." },
        { status: 409 }
      );
    }

    return NextResponse.json({ ok: true });
  }

  const { data, error } = await sb
    .from("raffle_numbers")
    .update({
      status: "free",
      locked_until: null,
      buyer_name: null,
      buyer_phone: null,
      confirmed_at: null,
      order_id: null,
    })
    .eq("raffle_id", raffle.id)
    .eq("number", number)
    .eq("status", "reserved")
    .is("order_id", null)
    .select("number")
    .maybeSingle();

  if (error) {
    return NextResponse.json(
      { ok: false, message: error.message },
      { status: 400 }
    );
  }

  if (!data) {
    return NextResponse.json(
      { ok: false, message: "Cota paga, livre ou vinculada a pedido. Nenhuma alteração foi feita." },
      { status: 409 }
    );
  }

  return NextResponse.json({ ok: true });
}
