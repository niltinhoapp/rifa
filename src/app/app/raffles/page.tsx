import Link from "next/link";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { getActiveWorkspace } from "@/lib/workspace";
import { formatBRL } from "@/lib/raffles/money";
import { logoutAction } from "../login/actions";
import CreateRaffleForm from "./create-raffle-form";
import { CopyPublicLinkButton } from "./copy-link-button";

export const dynamic = "force-dynamic";

export default async function RafflesPage() {
  const { user, workspace } = await getActiveWorkspace();
  if (!user) redirect("/app/login");
  if (!workspace) redirect("/app/onboarding");

  const sb = await supabaseServer();

  const { data: raffles } = await sb
    .from("raffles")
    .select("id,title,prize_title,slug,status,total_numbers,price_cents,pix_key,created_at")
    .eq("workspace_id", workspace.id)
    .order("created_at", { ascending: false });

  return (
    <main className="min-h-screen bg-zinc-950 text-zinc-100 p-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-4">
          <div>
            <div className="text-xs uppercase tracking-wider text-emerald-400 font-bold">
              {workspace.name}
            </div>
            <h1 className="text-2xl font-bold">Minhas Rifas</h1>
            <p className="text-zinc-400 text-xs mt-0.5">{user.email}</p>
          </div>

          <form action={logoutAction}>
            <button
              type="submit"
              className="rounded-xl border border-zinc-800 bg-white/5 px-4 py-2 text-xs font-semibold text-zinc-300 hover:bg-white/10 transition"
            >
              Sair
            </button>
          </form>
        </header>

        {/* Formulário sempre disponível, mesmo quando já há rifas ativas */}
        <CreateRaffleForm />

        {/* Listagem das rifas da organização */}
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-bold">Campanhas criadas ({(raffles ?? []).length})</h2>
          </div>

          <div className="mt-4 grid gap-3">
            {(raffles ?? []).length === 0 ? (
              <p className="text-zinc-400 text-sm">
                Nenhuma rifa criada ainda. Preencha o formulário acima para publicar sua primeira campanha.
              </p>
            ) : (
              (raffles ?? []).map((r) => (
                <div
                  key={r.id}
                  className="rounded-xl border border-zinc-800 bg-zinc-950/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-base text-white">
                        {r.prize_title || r.title}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          r.status === "active"
                            ? "bg-emerald-950/70 border border-emerald-700/60 text-emerald-300"
                            : "bg-zinc-800 border border-zinc-700 text-zinc-400"
                        }`}
                      >
                        {r.status === "active" ? "Ativa" : r.status}
                      </span>
                    </div>

                    <div className="text-xs text-zinc-300">
                      <b>{r.total_numbers}</b> números •{" "}
                      <b className="text-emerald-400">{formatBRL(r.price_cents)}</b> por número
                      {r.pix_key ? (
                        <>
                          {" "}• Pix: <span className="font-mono text-zinc-200">{r.pix_key}</span>
                        </>
                      ) : null}
                    </div>

                    <div className="text-xs text-zinc-500 font-mono">/r/{r.slug}</div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <CopyPublicLinkButton slug={r.slug} />

                    <Link
                      href={`/app/raffles/${r.id}`}
                      className="rounded-xl bg-emerald-500 hover:bg-emerald-400 px-3.5 py-2 text-xs font-bold text-zinc-950 transition"
                    >
                      Abrir painel da rifa
                    </Link>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
