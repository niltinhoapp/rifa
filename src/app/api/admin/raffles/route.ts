import { NextResponse } from "next/server";
import { supabaseSSR } from "@/lib/supabase/ssr";
import { parseBRLToCents } from "@/lib/raffles/money";

export const runtime = "nodejs";

export async function POST(req: Request) {
  const sb = await supabaseSSR(req);

  const { data: auth, error: authErr } = await sb.auth.getUser();
  if (authErr || !auth?.user) {
    return NextResponse.json({ ok: false, message: "Não autenticado" }, { status: 401 });
  }

  const { data: memberships, error: memErr } = await sb
    .from("workspace_members")
    .select("workspace_id, role")
    .eq("user_id", auth.user.id)
    .order("created_at", { ascending: true })
    .limit(1);

  if (memErr || !memberships?.length) {
    return NextResponse.json(
      { ok: false, message: "Organização não encontrada para este usuário." },
      { status: 403 }
    );
  }

  const membership = memberships[0];
  if (!["owner", "admin"].includes(membership.role)) {
    return NextResponse.json(
      { ok: false, message: "Sem permissão para criar rifas nesta organização." },
      { status: 403 }
    );
  }

  const body = await req.json().catch(() => null);
  const title = String(body?.title ?? "").trim();
  const prizeTitle = String(body?.prize_title ?? title).trim() || title;
  const description = String(body?.description ?? "").trim() || null;
  const pixKey = String(body?.pix_key ?? "").trim();
  const paymentInstructions = String(body?.payment_instructions ?? "").trim() || null;
  const creationKey = String(body?.creation_key ?? "").trim() || null;
  const totalNumbers = Number(body?.total_numbers);
  const priceCents =
    typeof body?.price_cents === "number" && Number.isInteger(body.price_cents)
      ? body.price_cents
      : parseBRLToCents(body?.price ?? "");

  if (title.length < 2) {
    return NextResponse.json(
      { ok: false, message: "Informe o título ou prêmio da rifa (mínimo 2 caracteres)." },
      { status: 400 }
    );
  }
  if (priceCents <= 0) {
    return NextResponse.json(
      { ok: false, message: "Informe um valor por número maior que zero." },
      { status: 400 }
    );
  }
  if (!Number.isInteger(totalNumbers) || totalNumbers < 1 || totalNumbers > 10000) {
    return NextResponse.json(
      { ok: false, message: "Informe uma quantidade válida de números (entre 1 e 10.000)." },
      { status: 400 }
    );
  }
  if (pixKey.length < 3) {
    return NextResponse.json(
      { ok: false, message: "Informe uma chave Pix válida para recebimento." },
      { status: 400 }
    );
  }

  const { data: rpcRows, error: rpcErr } = await sb.rpc("create_raffle_saas", {
    p_workspace_id: membership.workspace_id,
    p_title: title,
    p_prize_title: prizeTitle,
    p_price_cents: priceCents,
    p_total_numbers: totalNumbers,
    p_pix_key: pixKey,
    p_description: description,
    p_payment_instructions: paymentInstructions,
    p_creation_key: creationKey,
  });

  if (rpcErr) {
    return NextResponse.json({ ok: false, message: rpcErr.message }, { status: 400 });
  }

  const created = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;
  if (!created?.raffle_id) {
    return NextResponse.json(
      { ok: false, message: "Falha inesperada ao criar a rifa." },
      { status: 500 }
    );
  }

  return NextResponse.json({
    ok: true,
    raffle: {
      id: created.raffle_id,
      slug: created.slug,
      title,
      prize_title: prizeTitle,
      price_cents: priceCents,
      total_numbers: created.total_numbers,
      pix_key: pixKey,
      already_existed: Boolean(created.already_existed),
    },
  });
}
