import Link from "next/link";
import { redirect } from "next/navigation";
import { getActiveWorkspace } from "@/lib/workspace";
import { supabaseServer } from "@/lib/supabase/server";
import { logoutAction } from "../../login/actions";
import { CopyPublicLinkButton } from "../copy-link-button";
import RaffleEditForm from "./raffle-edit-form";
import NumbersAdmin from "./numbers-admin";
import OrdersAdmin from "./orders-admin";

export const dynamic = "force-dynamic";

type PageProps = {
  params: Promise<{ id: string }>;
};

export default async function RaffleAdminPage({ params }: PageProps) {
  const { id } = await params;

  const { user, workspace } = await getActiveWorkspace();
  if (!user) redirect("/app/login");
  if (!workspace) redirect("/app/onboarding");

  const sb = await supabaseServer();

  // RLS + filtro explícito de workspace garantem isolamento entre organizadores
  const { data: raffle, error } = await sb
    .from("raffles")
    .select(
      "id,workspace_id,title,description,slug,status,total_numbers,price_cents,draw_date,payment_mode,payment_instructions,prize_title,pix_key,reserve_unit,reserve_value,created_at"
    )
    .eq("id", id)
    .eq("workspace_id", workspace.id)
    .single();

  if (error || !raffle) {
    return (
      <main className="min-h-screen bg-zinc-950 text-zinc-100 p-6">
        <div className="max-w-4xl mx-auto rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
          <div className="flex items-center justify-between gap-3">
            <h1 className="text-xl font-bold">Rifa não encontrada</h1>
            <Link
              href="/app/raffles"
              className="rounded-xl border border-zinc-800 bg-white/5 px-3 py-2 text-sm hover:bg-white/10"
            >
              Voltar às minhas rifas
            </Link>
          </div>
          <div className="mt-3 text-sm text-zinc-400">
            Você não tem permissão para acessar esta campanha ou ela não existe.
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 p-6">
      <div className="max-w-6xl mx-auto space-y-4">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-zinc-800 pb-4">
          <div>
            <div className="text-xs uppercase tracking-wider text-emerald-400 font-bold">
              {workspace.name}
            </div>
            <h1 className="text-2xl font-bold">{raffle.prize_title || raffle.title}</h1>
            <p className="text-xs text-zinc-400 mt-1 font-mono">
              Link público: <span className="text-zinc-200">/r/{raffle.slug}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <CopyPublicLinkButton slug={raffle.slug} />

            <Link
              href={`/r/${raffle.slug}`}
              className="rounded-xl border border-zinc-800 bg-zinc-950/40 px-3 py-2 text-xs font-semibold hover:bg-white/10"
              target="_blank"
            >
              Abrir página pública ↗
            </Link>

            <Link
              href="/app/raffles"
              className="rounded-xl border border-zinc-800 bg-white/5 px-3 py-2 text-xs font-semibold hover:bg-white/10"
            >
              ← Minhas rifas
            </Link>

            <form action={logoutAction}>
              <button
                type="submit"
                className="rounded-xl border border-zinc-800 bg-white/5 px-3 py-2 text-xs text-zinc-400 hover:text-white hover:bg-white/10"
              >
                Sair
              </button>
            </form>
          </div>
        </div>

        {/* Configuração da rifa */}
        <RaffleEditForm raffle={raffle as any} />

        {/* Gestão de Pedidos e Confirmação Manual de Pix */}
        <OrdersAdmin raffleId={raffle.id} totalNumbers={raffle.total_numbers} />

        {/* Grade visual de números */}
        <NumbersAdmin raffleId={raffle.id} />
      </div>
    </main>
  );
}
