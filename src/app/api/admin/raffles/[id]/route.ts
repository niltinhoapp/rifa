import { NextResponse } from "next/server";
import { supabaseSSR } from "@/lib/supabase/ssr";

export const runtime = "nodejs";

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  if (!id || id === "undefined") {
    return NextResponse.json({ ok: false, message: "id inválido" }, { status: 400 });
  }

  // ✅ sessão via cookie do request
  const sb = await supabaseSSR(req);

  const { data: auth, error: aErr } = await sb.auth.getUser();
  if (aErr || !auth.user) {
    return NextResponse.json({ ok: false, message: "Não autenticado" }, { status: 401 });
  }

  const { data: raffle, error: rErr } = await sb
    .from("raffles")
    .select("id,slug,status,total_numbers,reserve_unit,reserve_value,draw_date")
    .eq("id", id)
    .single();

  if (rErr || !raffle) {
    return NextResponse.json(
      { ok: false, message: rErr?.message ?? "Rifa não encontrada" },
      { status: 404 }
    );
  }

  const { data: numbers, error: nErr } = await sb
    .from("raffle_numbers")
    .select("number,status,locked_until,buyer_name,buyer_phone,confirmed_at,order_id")
    .eq("raffle_id", raffle.id)
    .order("number", { ascending: true });

  if (nErr) {
    return NextResponse.json({ ok: false, message: nErr.message }, { status: 400 });
  }

  return NextResponse.json({ ok: true, raffle, numbers: numbers ?? [] });
}

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;

  if (!id || id === "undefined") {
    return NextResponse.json({ ok: false, message: "id inválido" }, { status: 400 });
  }

  const sb = await supabaseSSR(req);
  const { data: auth, error: aErr } = await sb.auth.getUser();
  if (aErr || !auth.user) {
    return NextResponse.json({ ok: false, message: "Não autenticado" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ ok: false, message: "Payload inválido" }, { status: 400 });
  }

  const reserveUnit = String(body.reserve_unit ?? "hours");
  if (!["minutes", "hours", "days", "until_draw"].includes(reserveUnit)) {
    return NextResponse.json({ ok: false, message: "Unidade de reserva inválida" }, { status: 400 });
  }

  const patch: Record<string, any> = {
    title: typeof body.title === "string" ? body.title.trim() : undefined,
    description: typeof body.description === "string" ? body.description.trim() || null : null,
    prize_title: typeof body.prize_title === "string" ? body.prize_title.trim() || null : null,
    pix_key: typeof body.pix_key === "string" ? body.pix_key.trim() || null : undefined,
    draw_date: body.draw_date ?? null,
    payment_mode: body.payment_mode ?? "pix_manual",
    payment_instructions: typeof body.payment_instructions === "string" ? body.payment_instructions.trim() || null : null,
    reserve_unit: reserveUnit,
    reserve_value: reserveUnit === "until_draw" ? 0 : Math.max(1, Number(body.reserve_value ?? 24)),
  };

  if (typeof body.price_cents === "number" && Number.isInteger(body.price_cents) && body.price_cents > 0) {
    patch.price_cents = body.price_cents;
  }

  if (body.total_numbers != null) {
    const n = Number(body.total_numbers);
    if (Number.isInteger(n) && n > 0) {
      patch.total_numbers = n;
    }
  }

  Object.keys(patch).forEach((k) => patch[k] === undefined && delete patch[k]);

  const { error } = await sb.from("raffles").update(patch).eq("id", id);
  if (error) {
    return NextResponse.json({ ok: false, message: error.message }, { status: 400 });
  }

  return NextResponse.json({ ok: true });
}
