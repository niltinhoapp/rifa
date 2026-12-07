import { NextResponse } from "next/server";
import { supabaseSSR } from "@/lib/supabase/ssr";

export const runtime = "nodejs";

function mapConfirmErrorStatus(message: string): number {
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

/**
 * Confirmação Manual Transacional de Pedido pelo Administrador.
 *
 * Sempre executa a operação única `confirm_order_manual` no PostgreSQL:
 * - Valida papel administrativo (`owner` ou `admin`) no workspace do pedido.
 * - Atualiza atomicamente `payments` (`confirmed` + `confirmed_by`), `orders` (`paid`)
 *   e todos os números vinculados em `raffle_numbers` (`paid`).
 * - Idempotente em cliques repetidos (`already_confirmed: true`).
 * - Quando `force: true` (confirmação pós-vencimento), valida na mesma transação que
 *   todos os números originais ainda pertencem ao pedido e estão em status `reserved`.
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
  const allowExpired = Boolean(body?.force ?? body?.allow_expired);

  if (!orderId || typeof orderId !== "string") {
    return NextResponse.json(
      { ok: false, message: "order_id ausente ou inválido" },
      { status: 400 }
    );
  }

  const { data: rpcRows, error: rpcErr } = await sb.rpc("confirm_order_manual", {
    p_order_id: orderId,
    p_admin_id: auth.user.id,
    p_allow_expired: allowExpired,
  });

  if (rpcErr) {
    const message = rpcErr.message || "Falha ao confirmar pedido.";
    return NextResponse.json(
      { ok: false, message },
      { status: mapConfirmErrorStatus(message) }
    );
  }

  const result = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;
  if (!result?.order_id) {
    return NextResponse.json(
      { ok: false, message: "Resposta inesperada ao confirmar pedido." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    order_id: result.order_id,
    numbers_confirmed: result.numbers_confirmed ?? 0,
    already_confirmed: Boolean(result.already_confirmed),
  });
}
