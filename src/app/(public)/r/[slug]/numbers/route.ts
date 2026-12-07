import { NextResponse } from "next/server";
import { supabasePublic } from "@/lib/supabase/public";
import { normalizePublicRaffleNumbers } from "@/lib/raffles/public-numbers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string }> }
) {
  const { slug } = await params;

  if (!slug || slug === "undefined") {
    return NextResponse.json({ ok: false, message: "slug inválido" }, { status: 400 });
  }

  const sb = supabasePublic();

  const { data: raffle, error: rErr } = await sb
    .from("raffles")
    .select("slug,status")
    .eq("slug", slug)
    .eq("status", "active")
    .single();

  if (rErr || !raffle) {
    return NextResponse.json(
      { ok: false, message: "Rifa não encontrada" },
      { status: 404 }
    );
  }

  const { data: numbers, error: nErr } = await sb.rpc("get_public_raffle_numbers", {
    p_raffle_slug: raffle.slug,
  });

  if (nErr) {
    return NextResponse.json({ ok: false, message: nErr.message }, { status: 400 });
  }

  return NextResponse.json(
    { ok: true, numbers: normalizePublicRaffleNumbers(numbers ?? []) },
    {
      headers: {
        "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0",
        Pragma: "no-cache",
        Expires: "0",
      },
    }
  );
}
