import { NextResponse } from "next/server";
import { supabaseSSR } from "@/lib/supabase/ssr";

export const runtime = "nodejs";

/**
 * Confirmação Manual de Pedido pelo Administrador
 *
 * Regras Obrigatórias:
 * 1. Verifica autenticação de administrador via cookie SSR.
 * 2. Tenta a RPC transacional `confirm_order_manual` (prazo de 24h, tri-pilar atômico).
 * 3. Caso `force: true` seja enviado explicitamente para um pedido com prazo vencido cujas
 *    cotas ainda estejam reservadas para esse pedido, permite confirmar as cotas manualmente.
 */
export async function POST(req: Request) {
  const sb = await supabaseSSR(req);

  const { data: auth, error: authErr } = await sb.auth.getUser();
  if (authErr || !auth?.user) {
    return NextResponse.json(
      { ok: false, message: "Não autenticado" },
      { status: 401 }
    );
  }

  const body = await req.json().catch(() => null);
  const orderId = body?.order_id;
  const force = Boolean(body?.force);

  if (!orderId || typeof orderId !== "string") {
    return NextResponse.json(
      { ok: false, message: "order_id ausente ou inválido" },
      { status: 400 }
    );
  }

  // Invoca a RPC transacional com identidade do administrador autenticado
  const { data: rpcRows, error: rpcErr } = await sb.rpc("confirm_order_manual", {
    p_order_id: orderId,
    p_admin_id: auth.user.id,
  });

  if (!rpcErr) {
    const result = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;
    return NextResponse.json({
      ok: true,
      order_id: result?.order_id,
      numbers_confirmed: result?.numbers_confirmed ?? 0,
      already_confirmed: Boolean(result?.already_confirmed),
    });
  }

  // Se o admin confirmou explicitamente um pedido cujo prazo de 24h já venceu,
  // confirma as cotas vinculadas que ainda estejam reservadas para este pedido.
  if (force) {
    const { data: orderRow, error: orderErr } = await sb
      .from("orders")
      .select("id, raffle_id, status, buyer_name, buyer_phone")
      .eq("id", orderId)
      .single();

    if (orderErr || !orderRow) {
      return NextResponse.json(
        { ok: false, message: rpcErr.message },
        { status: 400 }
      );
    }

    if (orderRow.status === "cancelled") {
      return NextResponse.json(
        { ok: false, message: "Pedido cancelado não pode ser confirmado." },
        { status: 400 }
      );
    }

    const { data: linkedNums, error: numsErr } = await sb
      .from("raffle_numbers")
      .select("number, status")
      .eq("raffle_id", orderRow.raffle_id)
      .eq("order_id", orderRow.id);

    if (numsErr || !linkedNums || linkedNums.length === 0) {
      return NextResponse.json(
        { ok: false, message: "As cotas deste pedido já foram liberadas ou vinculadas a outro pedido." },
        { status: 409 }
      );
    }

    const reservedNums = linkedNums.filter((n) => n.status === "reserved").map((n) => n.number);
    if (reservedNums.length === 0) {
      const paidCount = linkedNums.filter((n) => n.status === "paid").length;
      if (paidCount === linkedNums.length) {
        return NextResponse.json({
          ok: true,
          order_id: orderRow.id,
          numbers_confirmed: paidCount,
          already_confirmed: true,
        });
      }
      return NextResponse.json(
        { ok: false, message: rpcErr.message },
        { status: 400 }
      );
    }

    const nowIso = new Date().toISOString();
    const { data: updated, error: updErr } = await sb
      .from("raffle_numbers")
      .update({
        status: "paid",
        confirmed_at: nowIso,
        locked_until: null,
        updated_at: nowIso,
      })
      .eq("raffle_id", orderRow.raffle_id)
      .eq("order_id", orderRow.id)
      .eq("status", "reserved")
      .select("number");

    if (updErr) {
      return NextResponse.json(
        { ok: false, message: updErr.message },
        { status: 400 }
      );
    }

    return NextResponse.json({
      ok: true,
      order_id: orderRow.id,
      numbers_confirmed: updated?.length ?? 0,
      already_confirmed: false,
      forced_after_expiry: true,
    });
  }

  return NextResponse.json(
    { ok: false, message: rpcErr.message },
    { status: 400 }
  );
}
