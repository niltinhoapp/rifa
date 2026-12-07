"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { supabaseSSR } from "@/lib/supabase/ssr";
import { getActiveWorkspace } from "@/lib/workspace";
import { parseBRLToCents } from "@/lib/raffles/money";

export async function createRaffleAction(formData: FormData) {
  const title = String(formData.get("title") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim() || null;
  const prizeTitle = String(formData.get("prize_title") ?? formData.get("prize") ?? title).trim() || title;
  const pixKey = String(formData.get("pix_key") ?? "").trim();
  const creationKey = String(formData.get("creation_key") ?? "").trim() || null;

  const priceStr = String(formData.get("price") ?? "0");
  const totalNumbers = Number(formData.get("total_numbers") ?? 100);
  const priceCents = parseBRLToCents(priceStr);

  if (title.length < 2) throw new Error("Título inválido");
  if (priceCents <= 0) throw new Error("Valor por número inválido");
  if (!Number.isInteger(totalNumbers) || totalNumbers < 1 || totalNumbers > 10000) {
    throw new Error("Quantidade de números inválida");
  }
  if (pixKey.length < 3) throw new Error("Chave Pix inválida");

  const sb = await supabaseSSR();
  const { user, workspace } = await getActiveWorkspace();
  if (!user) redirect("/app/login");
  if (!workspace) redirect("/app/onboarding");

  const { data: rpcRows, error: rErr } = await sb.rpc("create_raffle_saas", {
    p_workspace_id: workspace.id,
    p_title: title,
    p_prize_title: prizeTitle,
    p_price_cents: priceCents,
    p_total_numbers: totalNumbers,
    p_pix_key: pixKey,
    p_description: description,
    p_payment_instructions: null,
    p_creation_key: creationKey,
  });

  const created = Array.isArray(rpcRows) ? rpcRows[0] : rpcRows;
  if (rErr || !created?.raffle_id) {
    throw new Error(rErr?.message ?? "Falha ao criar rifa");
  }

  revalidatePath("/app/raffles");
  redirect(`/app/raffles/${created.raffle_id}`);
}
