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

function mapRpcErrorStatus(message: string): number {
  const lower = message.toLowerCase();
  if (lower.includes("não autorizado")) return 403;
  if (lower.includes("não encontrado")) return 404;
  if (
    lower.includes("recusada") ||
    lower.includes("expirou") ||
    lower.includes("liberada") ||
    lower.includes("reatribuída") ||
    lower.includes("divergência") ||
    lower.includes("inconsistência") ||
    lower.includes("cancelado")
  ) {
    return 409;
  }
  return 400;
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
    .select("id, workspace_id")
    .eq("id", id)
    .single();

  if (raffleError || !raffle) {
    return NextResponse.json(
      { ok: false, message: "Rifa não encontrada ou acesso não autorizado" },
      { status: 404 }
    );
  }

  // Validação explícita de papel administrativo no workspace da rifa
  const { data: membership } = await sb
    .from("workspace_members")
    .select("role")
    .eq("workspace_id", raffle.workspace_id)
    .eq("user_id", auth.user.id)
    .maybeSingle();

  if (!membership || !["owner", "admin"].includes(membership.role)) {
    return NextResponse.json(
      { ok: false, message: "Acesso não autorizado: usuário não possui papel administrativo nesta organização." },
      { status: 403 }
    );
  }

  const nowIso = new Date().toISOString();
  const expires24hIso = new Date(Date.now() + TWENTY_FOUR_HOURS_MS).toISOString();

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
    .select("number,status,locked_until,buyer_name,buyer_phone,order_id,reservation_version")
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
    // REGRA DE NEGÓCIO: Se o número pertence a um pedido, confirma o PEDIDO INTEIRO
    // em uma única operação transacional (`confirm_order_manual`), sem fallback parcial.
    if (body.expected_order_id !== current.order_id ||
        (current.order_id === null && body.reservation_version !== current.reservation_version)) {
      return NextResponse.json({ ok: false, message: "A reserva mudou. Confira novamente antes de confirmar." }, { status: 409 });
    }
    if (current.order_id) {
      const allowExpired = Boolean(body?.force ?? body?.allow_expired);
      const { data: rpcRows, error: rpcErr } = await sb.rpc("confirm_order_manual", {
        p_order_id: current.order_id,
        p_admin_id: auth.user.id,
        p_allow_expired: allowExpired,
      });

      if (rpcErr) {
        const message = rpcErr.message || "Falha ao confirmar pagamento do pedido.";
        return NextResponse.json(
          { ok: false, message },
          { status: mapRpcErrorStatus(message) }
        );
      }

      const result = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;
      return NextResponse.json({
        ok: true,
        confirmed_via_order: true,
        order_id: result?.order_id ?? current.order_id,
        numbers_confirmed: result?.numbers_confirmed ?? 0,
        already_confirmed: Boolean(result?.already_confirmed),
      });
    }

    // RESERVA MANUAL AVULSA (sem pedido vinculado): preserva confirmação individual idempotente
    if (current.status === "paid") {
      return NextResponse.json({
        ok: true,
        confirmed_via_order: false,
        numbers_confirmed: 1,
        already_confirmed: true,
      });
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
      .is("order_id", null)
      .eq("reservation_version", current.reservation_version)
      .neq("status", "paid")
      .select("number")
      .maybeSingle();

    if (error) {
      return NextResponse.json({ ok: false, message: error.message }, { status: 400 });
    }

    if (!data) {
      return NextResponse.json(
        { ok: false, message: "Não foi possível confirmar o pagamento desta cota avulsa." },
        { status: 409 }
      );
    }

    return NextResponse.json({
      ok: true,
      confirmed_via_order: false,
      numbers_confirmed: 1,
      already_confirmed: false,
    });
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
