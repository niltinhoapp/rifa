import { NextResponse } from "next/server";
import { supabaseSSR } from "@/lib/supabase/ssr";

export const runtime = "nodejs";

type Ctx = { params: Promise<{ id: string }> };

const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;

function isUuid(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function isFutureIso(iso: string | null | undefined): boolean {
  if (!iso) return false;
  const ts = new Date(iso).getTime();
  return Number.isFinite(ts) && ts > Date.now();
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

  if (!["reserve", "confirm", "free", "apply_24h_all", "release_expired"].includes(action)) {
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

  const nowIso = new Date().toISOString();
  const expires24hIso = new Date(Date.now() + TWENTY_FOUR_HOURS_MS).toISOString();

  // Aplica o prazo padrão de 24 horas a todas as cotas reservadas que estejam sem locked_until
  if (action === "apply_24h_all") {
    const { data, error } = await sb
      .from("raffle_numbers")
      .update({
        locked_until: expires24hIso,
        updated_at: nowIso,
      })
      .eq("raffle_id", raffle.id)
      .eq("status", "reserved")
      .is("locked_until", null)
      .select("number");

    if (error) {
      return NextResponse.json({ ok: false, message: error.message }, { status: 400 });
    }

    return NextResponse.json({
      ok: true,
      updated_count: data?.length ?? 0,
      locked_until: expires24hIso,
    });
  }

  // Libera todas as reservas vencidas (> 24 horas) de volta para livre
  if (action === "release_expired") {
    const { data, error } = await sb
      .from("raffle_numbers")
      .update({
        status: "free",
        locked_until: null,
        buyer_name: null,
        buyer_phone: null,
        confirmed_at: null,
        order_id: null,
        updated_at: nowIso,
      })
      .eq("raffle_id", raffle.id)
      .eq("status", "reserved")
      .not("locked_until", "is", null)
      .lte("locked_until", nowIso)
      .select("number");

    if (error) {
      return NextResponse.json({ ok: false, message: error.message }, { status: 400 });
    }

    return NextResponse.json({
      ok: true,
      released_count: data?.length ?? 0,
    });
  }

  const number = Number(body?.number);
  if (!Number.isInteger(number) || number <= 0) {
    return NextResponse.json(
      { ok: false, message: "Número inválido" },
      { status: 400 }
    );
  }

  const { data: current, error: currentErr } = await sb
    .from("raffle_numbers")
    .select("number,status,locked_until,buyer_name,buyer_phone,order_id")
    .eq("raffle_id", raffle.id)
    .eq("number", number)
    .maybeSingle();

  if (currentErr) {
    return NextResponse.json({ ok: false, message: currentErr.message }, { status: 400 });
  }

  if (!current) {
    return NextResponse.json({ ok: false, message: "Número não encontrado nesta rifa." }, { status: 404 });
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

    if (current.status === "paid") {
      return NextResponse.json(
        { ok: false, message: "Cota já está paga e não pode ser reservada." },
        { status: 409 }
      );
    }

    const activeReserve =
      current.status === "reserved" &&
      (current.locked_until === null || isFutureIso(current.locked_until));

    if (activeReserve) {
      return NextResponse.json(
        { ok: false, message: "Cota já está reservada dentro do prazo. Libere antes se desejar trocar." },
        { status: 409 }
      );
    }

    const { data, error } = await sb
      .from("raffle_numbers")
      .update({
        status: "reserved",
        buyer_name,
        buyer_phone,
        locked_until: expires24hIso,
        confirmed_at: null,
        order_id: null,
        updated_at: nowIso,
      })
      .eq("raffle_id", raffle.id)
      .eq("number", number)
      .select("number")
      .maybeSingle();

    if (error) {
      return NextResponse.json({ ok: false, message: error.message }, { status: 400 });
    }
    if (!data) {
      return NextResponse.json({ ok: false, message: "Não foi possível reservar a cota." }, { status: 409 });
    }

    return NextResponse.json({ ok: true, locked_until: expires24hIso });
  }

  if (action === "confirm") {
    if (current.status === "paid") {
      return NextResponse.json({ ok: true, already_confirmed: true });
    }

    const inputName = String(body?.buyer_name ?? "").trim();
    const inputPhone = String(body?.buyer_phone ?? "").trim();
    const finalName = inputName || current.buyer_name?.trim() || "";
    const finalPhone = inputPhone || current.buyer_phone?.trim() || null;

    if (!finalName) {
      return NextResponse.json(
        { ok: false, message: "Informe o nome do comprador para confirmar o pagamento." },
        { status: 400 }
      );
    }

    // Se a cota está vinculada a um pedido único, tenta confirmar atomicamente pela RPC
    if (current.order_id) {
      const { data: siblings } = await sb
        .from("raffle_numbers")
        .select("number")
        .eq("raffle_id", raffle.id)
        .eq("order_id", current.order_id);

      if (siblings && siblings.length === 1) {
        const { error: rpcErr } = await sb.rpc("confirm_order_manual", {
          p_order_id: current.order_id,
          p_admin_id: auth.user.id,
        });

        if (!rpcErr) {
          return NextResponse.json({ ok: true, confirmed_via_order: true });
        }
      }
    }

    // Confirma diretamente a cota (reservas manuais sem order_id, pedidos expirados ou cota individual)
    const { data, error } = await sb
      .from("raffle_numbers")
      .update({
        status: "paid",
        confirmed_at: nowIso,
        locked_until: null,
        buyer_name: finalName,
        buyer_phone: finalPhone,
        updated_at: nowIso,
      })
      .eq("raffle_id", raffle.id)
      .eq("number", number)
      .neq("status", "paid")
      .select("number")
      .maybeSingle();

    if (error) {
      return NextResponse.json({ ok: false, message: error.message }, { status: 400 });
    }

    if (!data) {
      return NextResponse.json(
        { ok: false, message: "Não foi possível confirmar o pagamento desta cota." },
        { status: 409 }
      );
    }

    return NextResponse.json({ ok: true });
  }

  // action === "free"
  if (current.status === "paid") {
    return NextResponse.json(
      { ok: false, message: "Cota já está paga e não pode ser liberada por aqui." },
      { status: 409 }
    );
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
      updated_at: nowIso,
    })
    .eq("raffle_id", raffle.id)
    .eq("number", number)
    .neq("status", "paid")
    .select("number")
    .maybeSingle();

  if (error) {
    return NextResponse.json({ ok: false, message: error.message }, { status: 400 });
  }

  if (!data) {
    return NextResponse.json(
      { ok: false, message: "Cota não está reservada. Nenhuma alteração foi feita." },
      { status: 409 }
    );
  }

  return NextResponse.json({ ok: true });
}
