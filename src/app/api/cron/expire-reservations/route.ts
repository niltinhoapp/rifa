import "server-only";
import { NextResponse } from "next/server";
import crypto from "crypto";
import { getSupabaseAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

/**
 * Comparação em tempo constante para mitigar ataques de temporização (Timing Attacks).
 */
function timingSafeEqualStr(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a, "utf-8");
  const bufB = Buffer.from(b, "utf-8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Autenticação estrita do Cron Job via Authorization: Bearer <CRON_SECRET>.
 */
function authenticateCronRequest(req: Request): {
  authorized: boolean;
  status: number;
  message: string;
} {
  const serverSecret = process.env.CRON_SECRET?.trim();
  if (!serverSecret) {
    return {
      authorized: false,
      status: 500,
      message: "CRON_SECRET não configurado no servidor",
    };
  }

  const url = new URL(req.url);
  if (url.searchParams.has("secret")) {
    return {
      authorized: false,
      status: 401,
      message: "Autenticação por query string descontinuada. Utilize Authorization: Bearer <CRON_SECRET>",
    };
  }

  const authHeader = req.headers.get("authorization");
  if (!authHeader) {
    return {
      authorized: false,
      status: 401,
      message: "Cabeçalho Authorization ausente",
    };
  }

  if (!authHeader.startsWith("Bearer ")) {
    return {
      authorized: false,
      status: 401,
      message: "Formato de autorização inválido. Esperado: Bearer <CRON_SECRET>",
    };
  }

  const token = authHeader.slice(7).trim();
  if (!token) {
    return {
      authorized: false,
      status: 401,
      message: "Token Bearer vazio ou malformado",
    };
  }

  if (!timingSafeEqualStr(token, serverSecret)) {
    return {
      authorized: false,
      status: 401,
      message: "Acesso não autorizado: token inválido",
    };
  }

  return { authorized: true, status: 200, message: "OK" };
}

async function handleCron(req: Request): Promise<NextResponse> {
  const auth = authenticateCronRequest(req);
  if (!auth.authorized) {
    return NextResponse.json(
      { ok: false, message: auth.message },
      { status: auth.status }
    );
  }

  let sbAdmin;
  try {
    sbAdmin = getSupabaseAdminClient();
  } catch {
    return NextResponse.json(
      { ok: false, message: "Falha na inicialização do cliente administrativo" },
      { status: 500 }
    );
  }

  const PAGE_SIZE = 500;
  let lastSeenId: string | null = null;
  const allRaffles: Array<{ id: string; status: string; slug: string }> = [];

  while (true) {
    let query = sbAdmin
      .from("raffles")
      .select("id, status, slug")
      .in("status", ["draft", "active", "paused", "ended"])
      .order("id", { ascending: true })
      .limit(PAGE_SIZE);

    if (lastSeenId) {
      query = query.gt("id", lastSeenId);
    }

    const { data: pageData, error: pageErr } = await query;

    if (pageErr) {
      return NextResponse.json(
        {
          ok: false,
          message: "Falha ao consultar rifas elegíveis no banco",
          detail: pageErr.message,
        },
        { status: 500 }
      );
    }

    if (!pageData || pageData.length === 0) {
      break;
    }

    allRaffles.push(...pageData);
    lastSeenId = pageData[pageData.length - 1].id;

    if (pageData.length < PAGE_SIZE) {
      break;
    }
  }

  if (allRaffles.length === 0) {
    return NextResponse.json({
      ok: true,
      raffles_checked: 0,
      totals: {
        orders_expired: 0,
        numbers_released: 0,
      },
      processed_raffles: [],
      has_more_pending: false,
    });
  }

  let totalOrdersExpired = 0;
  let totalNumbersReleased = 0;
  let hasMorePending = false;
  const nowIso = new Date().toISOString();

  const processedRaffles: Array<{
    raffle_id: string;
    slug: string;
    orders_expired: number;
    numbers_released: number;
    has_more: boolean;
  }> = [];

  const failedRaffles: Array<{
    raffle_id: string;
    slug: string;
    error: string;
  }> = [];

  for (const raffle of allRaffles) {
    try {
      const { data, error } = await sbAdmin.rpc("cleanup_expired_reservations_24h", {
        p_raffle_id: raffle.id,
        p_batch_size: 200,
      });

      if (error) {
        failedRaffles.push({
          raffle_id: raffle.id,
          slug: raffle.slug,
          error: error.message,
        });
        continue;
      }

      // Libera também reservas manuais (sem order_id) cujo prazo de 24h tenha expirado
      const { data: manualReleased } = await sbAdmin
        .from("raffle_numbers")
        .update({
          status: "free",
          locked_until: null,
          buyer_name: null,
          buyer_phone: null,
          confirmed_at: null,
          updated_at: nowIso,
        })
        .eq("raffle_id", raffle.id)
        .eq("status", "reserved")
        .is("order_id", null)
        .not("locked_until", "is", null)
        .lte("locked_until", nowIso)
        .select("number");

      const res = Array.isArray(data) ? data[0] : data;
      const exp = res?.orders_expired ?? 0;
      const rel = (res?.numbers_released ?? 0) + (manualReleased?.length ?? 0);
      const more = Boolean(res?.has_more);

      totalOrdersExpired += exp;
      totalNumbersReleased += rel;
      if (more) {
        hasMorePending = true;
      }

      processedRaffles.push({
        raffle_id: raffle.id,
        slug: raffle.slug,
        orders_expired: exp,
        numbers_released: rel,
        has_more: more,
      });
    } catch (err: any) {
      failedRaffles.push({
        raffle_id: raffle.id,
        slug: raffle.slug,
        error: err?.message ?? "Exceção inesperada na execução da rifa",
      });
    }
  }

  if (failedRaffles.length > 0) {
    return NextResponse.json(
      {
        ok: false,
        message: `Aviso operacional: falha ao processar ${failedRaffles.length} de ${allRaffles.length} rifas`,
        partial_success: processedRaffles.length > 0,
        totals: {
          orders_expired: totalOrdersExpired,
          numbers_released: totalNumbersReleased,
        },
        processed_raffles: processedRaffles,
        failed_raffles: failedRaffles,
        has_more_pending: hasMorePending,
      },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    raffles_checked: allRaffles.length,
    totals: {
      orders_expired: totalOrdersExpired,
      numbers_released: totalNumbersReleased,
    },
    processed_raffles: processedRaffles,
    has_more_pending: hasMorePending,
  });
}

export async function GET(req: Request) {
  return handleCron(req);
}

export async function POST(req: Request) {
  return handleCron(req);
}
